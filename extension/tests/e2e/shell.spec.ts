import { expect, test, chromium, type BrowserContext } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const EXT_ROOT = path.resolve(import.meta.dirname, '../..');
const DEV_EXT_DIR = path.join(EXT_ROOT, '.output/chrome-mv3-dev');
const PROD_EXT_DIR = path.join(EXT_ROOT, '.output/chrome-mv3');

async function launchExtension(extDir: string): Promise<{
  context: BrowserContext;
  extensionId: string;
  userDataDir: string;
}> {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p1-prof-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, '--no-sandbox'],
  });

  let [sw] = context.serviceWorkers();
  if (!sw) {
    sw = await context.waitForEvent('serviceworker', { timeout: 10_000 });
  }
  const extensionId = new URL(sw.url()).host;
  return { context, extensionId, userDataDir };
}

async function collectFilesRecursive(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFilesRecursive(full)));
    } else {
      files.push(full);
    }
  }
  return files;
}

async function startTestServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'none';",
    });
    res.end(`<!doctype html>
<html>
  <head><title>Isolation Page</title></head>
  <body>
    <p id="sel">Selectable text for LayersLift isolated overlay test.</p>
    <input id="host-input" type="text" />
    <script>
      window.__captured = [];
      for (const target of [window, document]) {
        for (const evt of ['keydown', 'keypress', 'keyup']) {
          target.addEventListener(evt, (e) => window.__captured.push(evt + ':' + e.key), true);
        }
      }
    </script>
  </body>
</html>`);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Missing test server address');
  }
  return {
    url: `http://127.0.0.1:${String(addr.port)}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}

test.describe('Phase 1 Build Separation, Shell Screens, Multi-Module Isolation & Cleanup', () => {
  test('1. Test modules appear ONLY in development builds, never in all, reading, or developer', async () => {
    // Development build contains both dummy verification modules and their content scripts.
    const devFiles = await collectFilesRecursive(DEV_EXT_DIR);
    expect(devFiles.some((f) => f.endsWith('dummy-content.js'))).toBe(true);
    expect(devFiles.some((f) => f.endsWith('dummy-two-content.js'))).toBe(true);

    const devSession = await launchExtension(DEV_EXT_DIR);
    try {
      const page = await devSession.context.newPage();
      await page.goto(`chrome-extension://${devSession.extensionId}/dashboard.html`);
      await expect(page.getByText('Dummy Verification Module')).toBeVisible();
      await expect(page.getByText('Dummy Two Verification Module')).toBeVisible();
    } finally {
      await devSession.context.close();
      await fs.rm(devSession.userDataDir, { recursive: true, force: true });
    }

    // All three production profiles (reading, developer, all) must exclude test modules and test scripts.
    try {
      for (const profile of ['reading', 'developer', 'all'] as const) {
        execFileSync('pnpm', [`build:${profile}`], { cwd: EXT_ROOT, stdio: 'pipe' });
        const manifestRaw = await fs.readFile(path.join(PROD_EXT_DIR, 'manifest.json'), 'utf8');
        const manifest = JSON.parse(manifestRaw) as {
          minimum_chrome_version?: string;
          permissions?: string[];
          host_permissions?: string[];
          web_accessible_resources?: { use_dynamic_url?: boolean }[];
        };
        expect(manifest.minimum_chrome_version).toBe('138');
        expect(manifest.host_permissions ?? []).toEqual([]);
        expect(manifest.permissions ?? []).not.toContain('<all_urls>');
        expect(manifest.web_accessible_resources?.[0]?.use_dynamic_url).toBe(true);
        if (profile === 'developer') {
          expect(manifest.permissions ?? []).not.toContain('tts');
        } else {
          expect(manifest.permissions ?? []).toContain('tts');
        }

        const prodFiles = await collectFilesRecursive(PROD_EXT_DIR);
        expect(prodFiles.some((f) => f.endsWith('dummy-content.js'))).toBe(false);
        expect(prodFiles.some((f) => f.endsWith('dummy-two-content.js'))).toBe(false);

        for (const file of prodFiles) {
          if (file.endsWith('.js')) {
            const content = await fs.readFile(file, 'utf8');
            expect(content).not.toContain('Dummy Verification Module');
            expect(content).not.toContain('Dummy Two Verification Module');
          }
        }
      }
    } finally {
      // Always restore default `all` production build when done.
      execFileSync('pnpm', ['build:all'], { cwd: EXT_ROOT, stdio: 'pipe' });
    }

    // Boot default `all` production build and verify zero test modules appear in Marketplace.
    const prodSession = await launchExtension(PROD_EXT_DIR);
    try {
      const page = await prodSession.context.newPage();
      await page.goto(`chrome-extension://${prodSession.extensionId}/dashboard.html`);
      await expect(page.getByRole('heading', { name: 'Marketplace' })).toBeVisible();
      await expect(page.getByText('Dummy Verification Module')).toHaveCount(0);
      await expect(page.getByText('Dummy Two Verification Module')).toHaveCount(0);
    } finally {
      await prodSession.context.close();
      await fs.rm(prodSession.userDataDir, { recursive: true, force: true });
    }
  });

  test('2. Exercises all shell screens and every Section 7 Settings control', async () => {
    const server = await startTestServer();
    const { context, extensionId, userDataDir } = await launchExtension(DEV_EXT_DIR);
    try {
      const dashPage = await context.newPage();
      await dashPage.goto(`chrome-extension://${extensionId}/dashboard.html#onboarding`);

      // Onboarding flow -> nothing enabled yet
      await expect(dashPage.getByRole('heading', { name: 'Welcome to LayersLift' })).toBeVisible();
      await dashPage.getByRole('button', { name: 'Get started' }).click();
      await dashPage.getByRole('button', { name: 'I will choose myself' }).click();
      await dashPage.getByRole('button', { name: 'Add selected' }).click();
      await expect(dashPage.getByText('Modules added:')).toContainText('0');
      await dashPage.getByRole('button', { name: 'Open dashboard' }).click();

      // Marketplace search + empty search + details
      await expect(dashPage.getByRole('heading', { name: 'Marketplace' })).toBeVisible();
      await dashPage.getByLabel('Search modules').fill('nonexistent-xyz');
      await expect(dashPage.getByText(/No modules match/)).toBeVisible();
      await dashPage.getByRole('button', { name: 'Clear filters' }).click();

      await dashPage.getByRole('button', { name: 'Details' }).first().click();
      await expect(dashPage.getByText('What it can do and see')).toBeVisible();
      await dashPage.getByRole('button', { name: 'Back to Marketplace' }).click();

      // Add Dummy Module
      const dummyMarketCard = dashPage.locator('.ll-card', {
        hasText: 'Dummy Verification Module',
      });
      await dummyMarketCard.getByRole('button', { name: 'Add module' }).click();
      const dialog = dashPage.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Add module' }).click();
      await expect(dummyMarketCard.getByRole('button', { name: 'Added · Manage' })).toBeVisible();

      // My modules: On, Pause all, Resume all
      await dashPage.getByRole('button', { name: /My modules/ }).click();
      await expect(dashPage.getByText('1 of 1 added modules switched on')).toBeVisible();
      await dashPage.getByRole('button', { name: 'Pause all' }).click();
      await expect(dashPage.getByText('Paused')).toBeVisible();
      await dashPage.getByRole('button', { name: 'Resume all' }).click();
      await expect(dashPage.getByText('1 of 1 added modules switched on')).toBeVisible();

      // Toolbar Popup + Side Panel
      const popupPage = await context.newPage();
      await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
      await expect(popupPage.getByText('1 of 1 modules switched on')).toBeVisible();
      await popupPage.getByRole('button', { name: 'Open', exact: true }).click();
      await popupPage.getByRole('button', { name: 'Increment dummy counter' }).click();
      await expect(popupPage.locator('strong.ll-mono').nth(1)).toHaveText('1');

      const sidePanelPage = await context.newPage();
      await sidePanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);
      await expect(sidePanelPage.getByRole('heading', { name: 'Dummy Side Panel' })).toBeVisible();
      await expect(sidePanelPage.locator('strong.ll-mono')).toHaveText('1');

      // Error isolation & Restart module
      await dashPage.bringToFront();
      await dashPage.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'mod:dummy:setSimulateError', payload: true });
      });
      const dummySwitch = dashPage.getByRole('switch', {
        name: 'Switch Dummy Verification Module',
      });
      await dummySwitch.click();
      await dummySwitch.click();
      await expect(dashPage.getByText(/Error\./)).toBeVisible();
      await dashPage.getByRole('button', { name: 'Restart module' }).click();
      await expect(dashPage.getByText('On', { exact: true })).toBeVisible();

      // Privacy view
      await dashPage.getByRole('button', { name: 'Privacy' }).click();
      await expect(dashPage.getByRole('heading', { name: 'Privacy overview' })).toBeVisible();
      await expect(dashPage.getByText('Dummy Verification Module')).toBeVisible();

      // Settings: verify every Section 7 item + Phase 0 removals (no Theme/Language)
      await dashPage.getByRole('button', { name: 'Settings' }).click();
      await expect(dashPage.getByRole('heading', { name: 'Settings' })).toBeVisible();
      await expect(dashPage.getByText('Theme')).toHaveCount(0);
      await expect(dashPage.getByText('Language')).toHaveCount(0);

      // General badge toggle
      const badgeSwitch = dashPage.getByRole('switch', {
        name: 'Show a badge on the toolbar icon',
      });
      await expect(badgeSwitch).toHaveAttribute('aria-checked', 'true');
      await badgeSwitch.click();
      await expect(badgeSwitch).toHaveAttribute('aria-checked', 'false');

      // Right-click menu item checkbox toggles and uses sage accent token
      const menuCheckbox = dashPage.getByLabel(
        'Dummy: Open isolated overlay (Dummy Verification Module)',
      );
      const accentColor = await menuCheckbox.evaluate((el) => getComputedStyle(el).accentColor);
      expect(accentColor).toBe('rgb(93, 134, 108)');
      await expect(menuCheckbox).toBeChecked();
      await menuCheckbox.click();
      await expect(menuCheckbox).not.toBeChecked();

      // Shortcuts link button
      const shortcutsBtn = dashPage.getByRole('button', {
        name: 'Open Chrome shortcut settings',
      });
      await expect(shortcutsBtn).toBeVisible();
      await shortcutsBtn.click();

      // Permissions sections (Site access & Extra permissions)
      await expect(dashPage.getByRole('heading', { name: 'Site access' })).toBeVisible();
      await expect(dashPage.getByRole('heading', { name: 'Extra permissions' })).toBeVisible();
      await expect(
        dashPage.getByText('Revoking switches off the features that need it.'),
      ).toBeVisible();

      // Data: storage used, export, import
      await expect(dashPage.getByText(/Storage used:/)).toBeVisible();
      const [download] = await Promise.all([
        dashPage.waitForEvent('download'),
        dashPage.getByRole('button', { name: 'Export all data' }).click(),
      ]);
      expect(download.suggestedFilename()).toBe('layerslift-backup.json');

      await dashPage.locator('#import-json').setInputFiles({
        name: 'backup.json',
        mimeType: 'application/json',
        buffer: Buffer.from(
          JSON.stringify({ version: 1, data: { 'mod:dummy:importedKey': 'ok' } }),
        ),
      });
      await expect(dashPage.getByText('Imported backup data.')).toBeVisible();

      // AI server: offline plain-language status first, then address + Save & check -> Connected
      await dashPage.getByLabel('AI server address').fill('http://127.0.0.1:9');
      await dashPage.getByRole('button', { name: /Save & check/ }).click();
      await expect(dashPage.getByText("Status: Offline: can't reach the server")).toBeVisible();

      await dashPage.getByLabel('AI server address').fill(server.url);
      await dashPage.getByRole('button', { name: /Save & check/ }).click();
      await expect(dashPage.getByText('Status: Connected')).toBeVisible();
      await expect(
        dashPage.getByRole('switch', { name: 'Preview before anything is sent' }),
      ).toBeVisible();
      await expect(dashPage.getByText('Leaves your device')).toBeVisible();

      // Delete all data
      await dashPage.getByRole('button', { name: 'Delete all data' }).click();
      await dashPage.getByRole('dialog').getByRole('button', { name: 'Delete all' }).click();
      await expect(dashPage.getByText('All LayersLift data deleted.')).toBeVisible();
      const afterDeleteAll = await dashPage.evaluate(async () => chrome.storage.local.get(null));
      expect(Object.keys(afterDeleteAll).filter((k) => k.startsWith('mod:'))).toEqual([]);
    } finally {
      await context.close();
      await server.close();
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('3. Dual-module browser isolation across storage, messages, menus, alarms, overlays, capture-phase shortcuts, and all 4 shared locks', async () => {
    const server = await startTestServer();
    const pageUrl = `${server.url}/test`;

    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p1-dual-'));
    await fs.cp(DEV_EXT_DIR, tmpExt, { recursive: true });
    const mPath = path.join(tmpExt, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(mPath, 'utf8')) as Record<string, unknown>;
    manifest['host_permissions'] = ['http://127.0.0.1/*'];
    await fs.writeFile(mPath, JSON.stringify(manifest, null, 2));

    const { context, extensionId, userDataDir } = await launchExtension(tmpExt);
    try {
      const dash = await context.newPage();
      await dash.goto(`chrome-extension://${extensionId}/dashboard.html`);

      // Add both verification modules
      await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'dummy' });
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'dummy-two' });
      });

      // --- Storage & Messages isolation ---
      const msgResults = await dash.evaluate(async () => {
        const send = (msg: Record<string, unknown>) =>
          chrome.runtime.sendMessage<Record<string, unknown>, Record<string, unknown>>(msg);
        await send({ type: 'mod:dummy:increment' });
        await send({ type: 'mod:dummy:increment' });
        await send({ type: 'mod:dummy:setNote', payload: 'alpha' });
        await send({ type: 'mod:dummy-two:increment' });
        await send({ type: 'mod:dummy-two:setNote', payload: 'beta' });

        await send({ type: 'shell:disableModule', moduleId: 'dummy' });
        const blockedDummy = await send({ type: 'mod:dummy:increment' });
        const workingTwo = await send({ type: 'mod:dummy-two:increment' });
        await send({ type: 'shell:enableModule', moduleId: 'dummy' });

        const s1 = await send({ type: 'mod:dummy:getStats' });
        const s2 = await send({ type: 'mod:dummy-two:getStats' });
        const raw = await chrome.storage.local.get(null);
        return { blockedDummy, workingTwo, s1, s2, raw };
      });
      expect(msgResults.blockedDummy).toMatchObject({ ok: false });
      expect(msgResults.workingTwo).toMatchObject({ ok: true, counter: 2 });
      expect(msgResults.s1).toMatchObject({ counter: 2, note: 'alpha' });
      expect(msgResults.s2).toMatchObject({ counter: 2, note: 'beta' });
      expect(msgResults.raw['mod:dummy:counter']).toBe(2);
      expect(msgResults.raw['mod:dummy:note']).toBe('alpha');
      expect(msgResults.raw['mod:dummy-two:counter']).toBe(2);
      expect(msgResults.raw['mod:dummy-two:note']).toBe('beta');

      // --- Context Menus isolation ---
      const bothMenusRegistered = await dash.evaluate(async () => {
        await chrome.contextMenus.update('mod:dummy:open-overlay', { enabled: true });
        await chrome.contextMenus.update('mod:dummy-two:open-overlay', { enabled: true });
        return true;
      });
      expect(bothMenusRegistered).toBe(true);

      // Disabling dummy removes ONLY dummy's menu from Chrome, keeping dummy-two's menu intact
      const menuAfterDummyOff = await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:disableModule', moduleId: 'dummy' });
        let dummyExists = true;
        try {
          await chrome.contextMenus.update('mod:dummy:open-overlay', { enabled: true });
        } catch {
          dummyExists = false;
        }
        await chrome.contextMenus.update('mod:dummy-two:open-overlay', { enabled: true });
        await chrome.runtime.sendMessage({ type: 'shell:enableModule', moduleId: 'dummy' });
        return { dummyExists };
      });
      expect(menuAfterDummyOff.dummyExists).toBe(false);

      // --- Alarms isolation ---
      await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({
          type: 'mod:dummy:scheduleAlarm',
          payload: { name: 'heartbeat', delayMs: 30 },
        });
        await chrome.runtime.sendMessage({
          type: 'mod:dummy-two:scheduleAlarm',
          payload: { name: 'heartbeat', delayMs: 30 },
        });
      });
      await expect
        .poll(async () => {
          return dash.evaluate(async () => {
            const a = await chrome.runtime.sendMessage<{ type: string }, { alarmTicks: number }>({
              type: 'mod:dummy:getStats',
            });
            const b = await chrome.runtime.sendMessage<{ type: string }, { alarmTicks: number }>({
              type: 'mod:dummy-two:getStats',
            });
            return a.alarmTicks >= 1 && b.alarmTicks >= 1;
          });
        })
        .toBe(true);

      // Disabling dummy clears its scheduled alarm without clearing dummy-two's alarm
      const alarmCleanupResult = await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({
          type: 'mod:dummy:scheduleAlarm',
          payload: { name: 'heartbeat', delayMs: 30_000 },
        });
        await chrome.runtime.sendMessage({
          type: 'mod:dummy-two:scheduleAlarm',
          payload: { name: 'heartbeat', delayMs: 30_000 },
        });
        await chrome.runtime.sendMessage({ type: 'shell:disableModule', moduleId: 'dummy' });
        const a = await chrome.runtime.sendMessage<
          { type: string; payload: string },
          { ok: boolean }
        >({
          type: 'mod:dummy:hasAlarm',
          payload: 'heartbeat',
        });
        const b = await chrome.runtime.sendMessage<
          { type: string; payload: string },
          { ok: boolean; exists?: boolean }
        >({
          type: 'mod:dummy-two:hasAlarm',
          payload: 'heartbeat',
        });
        await chrome.runtime.sendMessage({ type: 'shell:enableModule', moduleId: 'dummy' });
        return { dummyBlockedWhenOff: a.ok, twoStillHasAlarm: b.exists };
      });
      expect(alarmCleanupResult).toEqual({
        dummyBlockedWhenOff: false,
        twoStillHasAlarm: true,
      });

      // --- Shared Locks (pick-mode, speech, capture queue & typing-test gate) ---
      const lockResults = await dash.evaluate(async () => {
        const send = (msg: Record<string, unknown>) =>
          chrome.runtime.sendMessage<Record<string, unknown>, Record<string, unknown>>(msg);
        // 1. pick-mode: dummy-two steals cleanly and increments dummy's revoke counter
        const p1 = await send({
          type: 'mod:dummy:lockAcquire',
          payload: { resource: 'pick-mode' },
        });
        const p2 = await send({
          type: 'mod:dummy-two:lockAcquire',
          payload: { resource: 'pick-mode' },
        });
        const pStatus = await send({
          type: 'mod:dummy:lockStatus',
          payload: { resource: 'pick-mode' },
        });
        await send({
          type: 'mod:dummy-two:lockRelease',
          payload: { resource: 'pick-mode' },
        });

        // 2. speech: one voice session; dummy-two cannot steal, chime alarm does not break it
        const s1 = await send({
          type: 'mod:dummy:lockAcquire',
          payload: { resource: 'speech' },
        });
        const s2Blocked = await send({
          type: 'mod:dummy-two:lockAcquire',
          payload: { resource: 'speech' },
        });
        await send({
          type: 'mod:dummy-two:scheduleAlarm',
          payload: { name: 'chime', delayMs: 20 },
        });
        await new Promise((r) => setTimeout(r, 80));
        const sHeldStill = await send({
          type: 'mod:dummy:lockStatus',
          payload: { resource: 'speech' },
        });
        await send({
          type: 'mod:dummy:lockRelease',
          payload: { resource: 'speech' },
        });
        const s2AfterRelease = await send({
          type: 'mod:dummy-two:lockAcquire',
          payload: { resource: 'speech' },
        });
        await send({
          type: 'mod:dummy-two:lockRelease',
          payload: { resource: 'speech' },
        });

        // 3. capture: typing-test active asks/cancels when confirmProceed=false, succeeds when true
        await send({ type: 'mod:dummy:setTypingTestActive', payload: true });
        const capDeclined = await send({
          type: 'mod:dummy-two:runCapture',
          payload: { confirmProceed: false },
        });
        const capApproved = await send({
          type: 'mod:dummy-two:runCapture',
          payload: { confirmProceed: true },
        });
        await send({ type: 'mod:dummy:setTypingTestActive', payload: false });

        return {
          p1,
          p2,
          pStatus,
          s1,
          s2Blocked,
          sHeldStill,
          s2AfterRelease,
          capDeclined,
          capApproved,
        };
      });

      expect(lockResults.p1).toMatchObject({ ok: true, acquired: true, holder: 'dummy' });
      expect(lockResults.p2).toMatchObject({ ok: true, acquired: true, holder: 'dummy-two' });
      expect(lockResults.pStatus).toMatchObject({ revokedCount: 1, heldByOther: true });
      expect(lockResults.s1).toMatchObject({ acquired: true, holder: 'dummy' });
      expect(lockResults.s2Blocked).toMatchObject({
        acquired: false,
        heldByOther: true,
        holder: 'dummy',
      });
      expect(lockResults.sHeldStill).toMatchObject({ holder: 'dummy' });
      expect(lockResults.s2AfterRelease).toMatchObject({ acquired: true, holder: 'dummy-two' });
      expect(lockResults.capDeclined).toMatchObject({ ok: false });
      expect(lockResults.capApproved).toMatchObject({ ok: true, hiddenStates: [true, false] });

      // --- Dual Overlays + Capture-phase Keyboard Isolation + Keyboard-focus stack + Capture hiding ---
      const page = await context.newPage();
      await page.goto(pageUrl);
      await page.locator('#host-input').focus();

      await dash.evaluate(async (targetUrl) => {
        const tabs = await chrome.tabs.query({ url: targetUrl });
        const tabId = tabs[0]?.id;
        if (tabId === undefined) throw new Error('Tab missing');
        await chrome.storage.session.set({
          [`overlaySession:${String(tabId)}:dummy`]: {
            selectionText: 'Overlay 1 selection text',
            createdAt: Date.now(),
          },
          [`overlaySession:${String(tabId)}:dummy-two`]: {
            selectionText: 'Overlay 2 selection text',
            createdAt: Date.now(),
          },
        });
        await chrome.scripting.executeScript({ target: { tabId }, files: ['/dummy-content.js'] });
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['/dummy-two-content.js'],
        });
        await chrome.tabs.sendMessage(tabId, {
          type: 'shell:openOverlay',
          moduleId: 'dummy',
          leftOffset: -220,
        });
        await chrome.tabs.sendMessage(tabId, {
          type: 'shell:openOverlay',
          moduleId: 'dummy-two',
          leftOffset: 220,
          topOffset: 40,
        });
      }, pageUrl);

      const host1 = page.locator('#layerslift-host-dummy');
      const host2 = page.locator('#layerslift-host-dummy-two');
      await expect(host1).toBeVisible();
      await expect(host2).toBeVisible();

      const frame1 = page.frameLocator('#layerslift-host-dummy iframe');
      const frame2 = page.frameLocator('#layerslift-host-dummy-two iframe');
      await expect(frame1.locator('#selection-preview')).toContainText('Overlay 1 selection text');
      await expect(frame2.locator('#selection-preview')).toContainText('Overlay 2 selection text');

      // Type inside BOTH extension-origin iframes -> capture-phase page listeners must receive ZERO keys
      await frame1.locator('#frame-input').click();
      await page.keyboard.type('one123');
      await frame2.locator('#frame-input').click();
      await page.keyboard.type('two456');
      await expect(frame1.locator('#frame-input')).toHaveValue('one123');
      await expect(frame2.locator('#frame-input')).toHaveValue('two456');

      const capturedKeys = await page.evaluate(
        () => (window as unknown as { __captured: string[] }).__captured,
      );
      expect(capturedKeys).toEqual([]);

      // Capture lock hides BOTH mounted overlay hosts during capture and restores both afterwards
      const captureHideProbe = await dash.evaluate(async (targetUrl) => {
        const tabs = await chrome.tabs.query({ url: targetUrl });
        const tabId = tabs[0]?.id;
        if (tabId === undefined) throw new Error('Tab missing');
        return chrome.tabs.sendMessage<Record<string, unknown>, Record<string, unknown>>(tabId, {
          type: 'mod:dummy:probeCaptureHide',
        });
      }, pageUrl);
      expect(captureHideProbe).toEqual({
        ok: true,
        during: [
          { id: 'layerslift-host-dummy', visibility: 'hidden' },
          { id: 'layerslift-host-dummy-two', visibility: 'hidden' },
        ],
        after: [
          { id: 'layerslift-host-dummy', visibility: 'visible' },
          { id: 'layerslift-host-dummy-two', visibility: 'visible' },
        ],
      });

      // Escape closes ONLY top overlay (dummy-two) while dummy remains mounted; second Escape restores page focus
      await page.keyboard.press('Escape');
      await expect(host2).toHaveCount(0);
      await expect(host1).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(host1).toHaveCount(0);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('host-input');
    } finally {
      await context.close();
      await server.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('4. Off cleans up already-open tab DOM/styles/listeners without affecting sibling module, reload_required works, and Remove deletes data', async () => {
    const server = await startTestServer();
    const pageUrl = `${server.url}/open-tab`;

    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p1-cleanup-'));
    await fs.cp(DEV_EXT_DIR, tmpExt, { recursive: true });
    const mPath = path.join(tmpExt, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(mPath, 'utf8')) as Record<string, unknown>;
    manifest['host_permissions'] = ['http://127.0.0.1/*'];
    await fs.writeFile(mPath, JSON.stringify(manifest, null, 2));

    const { context, extensionId, userDataDir } = await launchExtension(tmpExt);
    try {
      const dash = await context.newPage();
      await dash.goto(`chrome-extension://${extensionId}/dashboard.html`);
      await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'dummy' });
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'dummy-two' });
        await chrome.runtime.sendMessage({ type: 'mod:dummy:increment' });
        await chrome.runtime.sendMessage({ type: 'mod:dummy-two:increment' });
      });
      await dash.reload();

      // Open page and inject both modules onto the already-open tab
      const openTab = await context.newPage();
      await openTab.goto(pageUrl);
      await dash.evaluate(async (targetUrl) => {
        const tabs = await chrome.tabs.query({ url: targetUrl });
        const tabId = tabs[0]?.id;
        if (tabId === undefined) throw new Error('Tab missing');
        await chrome.scripting.executeScript({ target: { tabId }, files: ['/dummy-content.js'] });
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['/dummy-two-content.js'],
        });
        await chrome.tabs.sendMessage(tabId, {
          type: 'shell:openOverlay',
          moduleId: 'dummy',
          leftOffset: -220,
        });
        await chrome.tabs.sendMessage(tabId, {
          type: 'shell:openOverlay',
          moduleId: 'dummy-two',
          leftOffset: 220,
          topOffset: 40,
        });
      }, pageUrl);

      // Dispatch window events -> verify listeners for both modules respond on open tab
      const ticksBefore = await openTab.evaluate(() => {
        window.dispatchEvent(new CustomEvent('layerslift:ping:dummy'));
        window.dispatchEvent(new CustomEvent('layerslift:ping:dummy-two'));
        return {
          dummy: document.documentElement.getAttribute('data-ll-ping-dummy'),
          two: document.documentElement.getAttribute('data-ll-ping-dummy-two'),
        };
      });
      expect(ticksBefore).toEqual({ dummy: '1', two: '1' });
      await expect(openTab.locator('#layerslift-host-dummy')).toHaveCount(1);
      await expect(openTab.locator('[data-layerslift-mod-style="dummy"]')).toHaveCount(1);
      await expect(openTab.locator('[data-layerslift-mod-marker="dummy"]')).toHaveCount(1);

      // Turn `dummy` OFF in Dashboard while openTab remains open
      await dash.bringToFront();
      await dash.getByRole('button', { name: /My modules/ }).click();
      await dash.getByRole('switch', { name: 'Switch Dummy Verification Module' }).click();
      await expect(dash.getByText('Off', { exact: true })).toBeVisible();

      // Already-open tab is cleaned up for `dummy` ONLY: host, style, marker, AND window listener gone;
      // `dummy-two` overlay, style, marker, and window listener continue working!
      await expect(openTab.locator('#layerslift-host-dummy')).toHaveCount(0);
      await expect(openTab.locator('[data-layerslift-mod-style="dummy"]')).toHaveCount(0);
      await expect(openTab.locator('[data-layerslift-mod-marker="dummy"]')).toHaveCount(0);
      await expect(openTab.locator('#layerslift-host-dummy-two')).toHaveCount(1);
      await expect(openTab.locator('[data-layerslift-mod-style="dummy-two"]')).toHaveCount(1);
      await expect(openTab.locator('[data-layerslift-mod-marker="dummy-two"]')).toHaveCount(1);

      const ticksAfterOff = await openTab.evaluate(() => {
        window.dispatchEvent(new CustomEvent('layerslift:ping:dummy'));
        window.dispatchEvent(new CustomEvent('layerslift:ping:dummy-two'));
        return {
          dummy: document.documentElement.getAttribute('data-ll-ping-dummy'),
          two: document.documentElement.getAttribute('data-ll-ping-dummy-two'),
        };
      });
      expect(ticksAfterOff).toEqual({ dummy: '1', two: '2' });

      // If open-tab cleanup fails, Dashboard shows "Reload open tabs to finish turning off"
      await dash.getByRole('switch', { name: 'Switch Dummy Verification Module' }).click();
      await expect(dash.getByText('On', { exact: true })).toHaveCount(2);
      await openTab.evaluate(() => {
        document.documentElement.setAttribute('data-layerslift-fail-cleanup', 'dummy');
      });
      await dash.getByRole('switch', { name: 'Switch Dummy Verification Module' }).click();
      await expect(
        dash.getByText('Reload open tabs to finish turning off Dummy Verification Module.'),
      ).toBeVisible();
      await openTab.evaluate(() => {
        document.documentElement.removeAttribute('data-layerslift-fail-cleanup');
      });

      // Remove `dummy` -> deletes all mod:dummy:* storage while leaving mod:dummy-two:* intact
      const dummyCard = dash.locator('.ll-card', { hasText: 'Dummy Verification Module' });
      await dummyCard.getByRole('button', { name: 'Remove' }).click();
      await dash.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
      await expect(dash.getByText('Dummy Verification Module')).toHaveCount(0);
      await expect(dash.getByText('Dummy Two Verification Module')).toBeVisible();

      const remainingKeys = await dash.evaluate(async () => chrome.storage.local.get(null));
      expect(Object.keys(remainingKeys).filter((k) => k.startsWith('mod:dummy:'))).toEqual([]);
      expect(remainingKeys['mod:dummy-two:counter']).toBe(1);
    } finally {
      await context.close();
      await server.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('5. Service-worker session locks arbitrate across two tabs and between content script and extension page, releasing on tab close and navigation', async () => {
    const server = await startTestServer();
    const urlA = `${server.url}/tab-a`;
    const urlB = `${server.url}/tab-b`;
    const urlBNext = `${server.url}/tab-b-navigated`;

    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p1-swlocks-'));
    await fs.cp(DEV_EXT_DIR, tmpExt, { recursive: true });
    const mPath = path.join(tmpExt, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(mPath, 'utf8')) as Record<string, unknown>;
    manifest['host_permissions'] = ['http://127.0.0.1/*'];
    await fs.writeFile(mPath, JSON.stringify(manifest, null, 2));

    const { context, extensionId, userDataDir } = await launchExtension(tmpExt);
    try {
      const dash = await context.newPage();
      await dash.goto(`chrome-extension://${extensionId}/dashboard.html`);
      await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'dummy' });
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'dummy-two' });
      });

      const tabA = await context.newPage();
      await tabA.goto(urlA);
      const tabB = await context.newPage();
      await tabB.goto(urlB);

      const tabIds = await dash.evaluate(
        async ({ uA, uB }) => {
          const [tA] = await chrome.tabs.query({ url: uA });
          const [tB] = await chrome.tabs.query({ url: uB });
          if (tA?.id === undefined || tB?.id === undefined) {
            throw new Error('Tabs missing');
          }
          await chrome.scripting.executeScript({
            target: { tabId: tA.id },
            files: ['/dummy-content.js'],
          });
          await chrome.scripting.executeScript({
            target: { tabId: tB.id },
            files: ['/dummy-two-content.js'],
          });
          return { tabAId: tA.id, tabBId: tB.id };
        },
        { uA: urlA, uB: urlB },
      );

      // Tab A content script acquires speech -> persisted in chrome.storage.session; Tab B AND extension page are blocked
      const round1 = await dash.evaluate(async ({ tabAId, tabBId }) => {
        const aSpeech = await chrome.tabs.sendMessage<
          Record<string, unknown>,
          Record<string, unknown>
        >(tabAId, {
          type: 'mod:dummy:csAcquireLock',
          resource: 'speech',
        });
        const bSpeechBlocked = await chrome.tabs.sendMessage<
          Record<string, unknown>,
          Record<string, unknown>
        >(tabBId, {
          type: 'mod:dummy-two:csAcquireLock',
          resource: 'speech',
        });
        const extSpeechBlocked = await chrome.runtime.sendMessage<
          Record<string, unknown>,
          Record<string, unknown>
        >({
          type: 'shell:lockAcquire',
          moduleId: 'dummy-two',
          resource: 'speech',
        });
        const sessionLocks = await chrome.storage.session.get(['shell:locks']);
        return { aSpeech, bSpeechBlocked, extSpeechBlocked, sessionLocks };
      }, tabIds);

      expect(round1.aSpeech).toMatchObject({ acquired: true, ownerTabId: tabIds.tabAId });
      expect(round1.bSpeechBlocked).toMatchObject({
        acquired: false,
        holderModuleId: 'dummy',
        ownerTabId: tabIds.tabAId,
      });
      expect(round1.extSpeechBlocked).toMatchObject({
        acquired: false,
        holderModuleId: 'dummy',
        ownerTabId: tabIds.tabAId,
      });
      expect(round1.sessionLocks['shell:locks']).toMatchObject({
        holders: { speech: { holderModuleId: 'dummy', ownerTabId: tabIds.tabAId } },
      });

      // Closing Tab A automatically releases its speech lock so Tab B can acquire it
      await tabA.close();
      await expect
        .poll(async () => {
          return dash.evaluate(async (tabBId) => {
            const res = await chrome.tabs.sendMessage<
              Record<string, unknown>,
              { acquired?: boolean }
            >(tabBId, {
              type: 'mod:dummy-two:csAcquireLock',
              resource: 'speech',
            });
            return res.acquired === true;
          }, tabIds.tabBId);
        })
        .toBe(true);

      // Tab B sets typing test running + pick-mode; extension page sees typing-test capture block & steals pick-mode
      const round2 = await dash.evaluate(async (tabBId) => {
        await chrome.tabs.sendMessage(tabBId, {
          type: 'mod:dummy-two:csSetTypingTest',
          running: true,
        });
        const extCaptureBlocked = await chrome.runtime.sendMessage<
          Record<string, unknown>,
          Record<string, unknown>
        >({
          type: 'shell:lockAcquire',
          moduleId: 'dummy',
          resource: 'capture',
        });

        await chrome.tabs.sendMessage(tabBId, {
          type: 'mod:dummy-two:csAcquireLock',
          resource: 'pick-mode',
        });
        const extPickSteal = await chrome.runtime.sendMessage<
          Record<string, unknown>,
          Record<string, unknown>
        >({
          type: 'shell:lockAcquire',
          moduleId: 'dummy',
          resource: 'pick-mode',
        });
        const tabRevoked = await chrome.tabs.sendMessage<
          Record<string, unknown>,
          Record<string, unknown>
        >(tabBId, {
          type: 'mod:dummy-two:csGetRevokedCount',
        });
        return { extCaptureBlocked, extPickSteal, tabRevoked };
      }, tabIds.tabBId);

      expect(round2.extCaptureBlocked).toMatchObject({
        acquired: false,
        typingTestRunning: true,
      });
      expect(round2.extPickSteal).toMatchObject({ acquired: true, holderModuleId: 'dummy' });
      expect(round2.tabRevoked).toMatchObject({ ok: true, count: 1 });

      // Navigating Tab B automatically releases Tab B's speech lock AND typing-test running flag
      await tabB.goto(urlBNext);
      await expect
        .poll(async () => {
          return dash.evaluate(async () => {
            const status = await chrome.runtime.sendMessage<
              Record<string, unknown>,
              { holder?: string | null; typingTestRunning?: boolean }
            >({
              type: 'shell:lockStatus',
              resource: 'speech',
            });
            return status.holder === null && status.typingTestRunning === false;
          });
        })
        .toBe(true);

      // Now extension page can acquire speech and capture cleanly
      const extAfterNav = await dash.evaluate(async () => {
        const speechRes = await chrome.runtime.sendMessage<
          Record<string, unknown>,
          Record<string, unknown>
        >({
          type: 'shell:lockAcquire',
          moduleId: 'dummy',
          resource: 'speech',
        });
        const captureRes = await chrome.runtime.sendMessage<
          Record<string, unknown>,
          Record<string, unknown>
        >({
          type: 'shell:lockAcquire',
          moduleId: 'dummy',
          resource: 'capture',
        });
        await chrome.runtime.sendMessage({
          type: 'shell:lockRelease',
          moduleId: 'dummy',
          resource: 'speech',
        });
        await chrome.runtime.sendMessage({
          type: 'shell:lockRelease',
          moduleId: 'dummy',
          resource: 'capture',
        });
        return { speechRes, captureRes };
      });
      expect(extAfterNav.speechRes).toMatchObject({ acquired: true });
      expect(extAfterNav.captureRes).toMatchObject({ acquired: true });
    } finally {
      await context.close();
      await server.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Popup category filter: dynamic categories, persistence across reopen, fallback on removal, combined search, keyboard/width, and Pause all scope', async () => {
    const { context, extensionId, userDataDir } = await launchExtension(DEV_EXT_DIR);
    try {
      const dash = await context.newPage();
      await dash.goto(`chrome-extension://${extensionId}/dashboard.html`);
      await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'notes' });
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'pomodoro' });
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'readability' });
        // Turn Pomodoro off while Notes and Readability stay on
        await chrome.runtime.sendMessage({ type: 'shell:disableModule', moduleId: 'pomodoro' });
      });

      const openPopup = async () => {
        const page = await context.newPage();
        await page.setViewportSize({ width: 360, height: 600 });
        await page.goto(`chrome-extension://${extensionId}/popup.html`);
        return page;
      };

      let popup = await openPopup();
      const filterGroup = popup.getByRole('group', { name: 'Filter modules by category' });
      await expect(filterGroup).toBeVisible();

      // Only All + categories with >= 1 added module are shown (AI and Developer must NOT appear)
      await expect(filterGroup.getByRole('button', { name: 'All', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(
        filterGroup.getByRole('button', { name: 'Daily Use', exact: true }),
      ).toHaveAttribute('aria-pressed', 'false');
      await expect(
        filterGroup.getByRole('button', { name: 'Productivity', exact: true }),
      ).toBeVisible();
      await expect(filterGroup.getByRole('button', { name: 'Reading', exact: true })).toBeVisible();
      await expect(filterGroup.getByRole('button', { name: 'AI', exact: true })).toHaveCount(0);
      await expect(filterGroup.getByRole('button', { name: 'Developer', exact: true })).toHaveCount(
        0,
      );

      // Fits cleanly inside 360px popup width without horizontal scroll
      const fitsWidth = await popup.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      );
      expect(fitsWidth).toBe(true);

      // Select Productivity via keyboard focus + Enter
      const prodBtn = filterGroup.getByRole('button', { name: 'Productivity' });
      await prodBtn.focus();
      await expect(prodBtn).toBeFocused();
      await popup.keyboard.press('Enter');
      await expect(prodBtn).toHaveAttribute('aria-pressed', 'true');

      // Only Pomodoro card is shown, while header count and Pause all STILL cover all 3 added modules (2 on)
      await expect(popup.getByText('Pomodoro Timer')).toBeVisible();
      await expect(popup.getByText('Quick Notes')).toHaveCount(0);
      await expect(popup.getByText('Readability Analyzer')).toHaveCount(0);
      await expect(popup.getByText('2 of 3 modules switched on')).toBeVisible();

      // Combined search + category filter -> empty message when nothing matches
      await popup.getByPlaceholder('Search your modules').fill('Notes');
      await expect(
        popup.getByText('No matching modules for your search or category filter.'),
      ).toBeVisible();
      await popup.getByPlaceholder('Search your modules').fill('Pomodoro');
      await expect(popup.getByText('Pomodoro Timer')).toBeVisible();
      await popup.getByPlaceholder('Search your modules').fill('');

      // Pause all pauses even hidden modules (notes & readability), keeping count global
      await popup.getByRole('button', { name: 'Pause all' }).click();
      await expect(popup.getByText('0 of 3 modules switched on')).toBeVisible();
      await expect(popup.getByRole('button', { name: 'Resume all' })).toBeVisible();
      await popup.getByRole('button', { name: 'Resume all' }).click();
      await expect(popup.getByText('2 of 3 modules switched on')).toBeVisible();

      // Reopen popup -> remembers Productivity filter and still preserves module states
      await popup.close();
      popup = await openPopup();
      const groupAfterReopen = popup.getByRole('group', { name: 'Filter modules by category' });
      await expect(groupAfterReopen.getByRole('button', { name: 'Productivity' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(popup.getByText('Pomodoro Timer')).toBeVisible();
      await expect(popup.getByText('Quick Notes')).toHaveCount(0);
      await popup.close();

      // Remove Pomodoro -> reopen popup -> Productivity button disappears & filter falls back to All
      await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:removeModule', moduleId: 'pomodoro' });
      });
      popup = await openPopup();
      const groupAfterRemove = popup.getByRole('group', { name: 'Filter modules by category' });
      await expect(groupAfterRemove.getByRole('button', { name: 'Productivity' })).toHaveCount(0);
      await expect(groupAfterRemove.getByRole('button', { name: 'All' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(popup.getByText('Quick Notes')).toBeVisible();
      await expect(popup.getByText('Readability Analyzer')).toBeVisible();
      await popup.close();
    } finally {
      await context.close();
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });
});
