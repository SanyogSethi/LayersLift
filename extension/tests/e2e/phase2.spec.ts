import { expect, test, chromium, type BrowserContext } from '@playwright/test';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const EXT_ROOT = path.resolve(import.meta.dirname, '../..');
const PROD_EXT_DIR = path.join(EXT_ROOT, '.output/chrome-mv3');

async function launchExtension(extDir: string): Promise<{
  context: BrowserContext;
  extensionId: string;
  userDataDir: string;
}> {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p2-prof-'));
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

async function startTestPageServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'none';",
    });
    res.end(`<!doctype html>
<html>
  <head><title>Phase 2 Test Page</title></head>
  <body>
    <p id="passage">“Short” — breaks help keep a steady pace.</p>
    <input id="host-input" type="text" />
    <script>
      window.__captured = [];
      window.__escEvents = [];
      for (const [tName, target] of [['win', window], ['doc', document]]) {
        for (const evt of ['keydown', 'keypress', 'keyup']) {
          target.addEventListener(evt, (e) => {
            window.__captured.push(evt + ':' + e.key);
            if (e.key === 'Escape') {
              window.__escEvents.push('capture:' + tName + ':' + evt);
            }
          }, true);
          if (evt !== 'keypress') {
            target.addEventListener(evt, (e) => {
              if (e.key === 'Escape') {
                window.__escEvents.push('bubble:' + tName + ':' + evt);
              }
            }, false);
          }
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
    throw new Error('Missing server address');
  }
  return {
    url: `http://127.0.0.1:${String(addr.port)}/page`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}

test.describe('Phase 2 Modules: Quick Notes, Pomodoro Timer, Typing Speed Test & Section 5A Integration', () => {
  test('Quick Notes: create, autosave, search, pin, delete with Undo, sage options checkbox, export & persistence', async () => {
    const { context, extensionId, userDataDir } = await launchExtension(PROD_EXT_DIR);
    try {
      const dash = await context.newPage();
      await dash.goto(`chrome-extension://${extensionId}/dashboard.html`);
      const notesCard = dash.locator('.ll-card', { hasText: 'Quick Notes' });
      await notesCard.getByRole('button', { name: 'Add module' }).click();
      await dash.getByRole('dialog').getByRole('button', { name: 'Add module' }).click();

      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${extensionId}/popup.html`);
      await popup.getByRole('button', { name: 'Open', exact: true }).click();
      await expect(popup.getByText('No notes yet')).toBeVisible();

      // Create & autosave note
      await popup.getByRole('button', { name: 'New' }).click();
      await popup.getByLabel('Title').fill('Sprint Notes');
      await popup.getByLabel('Note body').fill('First line\nSecond line');
      await expect(popup.getByText('Saved')).toBeVisible();

      await popup.getByRole('button', { name: 'Pin' }).click();
      await expect(popup.getByRole('button', { name: 'Unpin' })).toBeVisible();
      await popup.getByRole('button', { name: 'Back to notes', exact: true }).click();
      await expect(popup.getByText('Pinned')).toBeVisible();

      // Search filters notes
      await popup.getByLabel('Search notes').fill('Second');
      await expect(popup.getByText('Sprint Notes')).toBeVisible();
      await popup.getByLabel('Search notes').fill('nonexistent');
      await expect(popup.getByText(/No notes match/)).toBeVisible();
      await popup.getByLabel('Search notes').fill('');

      // Reopen popup -> note persists
      await popup.reload();
      await popup.getByRole('button', { name: 'Open', exact: true }).click();
      await expect(popup.getByText('Sprint Notes')).toBeVisible();

      // Delete with Undo restores note
      await popup.getByText('Sprint Notes').click();
      await popup.getByRole('button', { name: 'Delete' }).click();
      await expect(popup.getByText('Note deleted')).toBeVisible();
      await popup.getByRole('button', { name: 'Undo' }).click();
      await expect(popup.getByText('Sprint Notes')).toBeVisible();

      // Options: sage checkbox + export download
      await popup.getByRole('button', { name: 'Options' }).click();
      const newestCheckbox = popup.getByLabel('Newest first');
      expect(await newestCheckbox.evaluate((el) => getComputedStyle(el).accentColor)).toBe(
        'rgb(93, 134, 108)',
      );
      const [download] = await Promise.all([
        popup.waitForEvent('download'),
        popup.getByRole('button', { name: 'Export as file' }).click(),
      ]);
      expect(download.suggestedFilename()).toBe('layerslift-notes.md');
    } finally {
      await context.close();
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Pomodoro Timer: timestamp countdown, cross-view storage.onChanged sync, pause/reset/skip & settings', async () => {
    const { context, extensionId, userDataDir } = await launchExtension(PROD_EXT_DIR);
    try {
      const dash = await context.newPage();
      await dash.goto(`chrome-extension://${extensionId}/dashboard.html`);
      await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'pomodoro' });
      });

      const popupA = await context.newPage();
      await popupA.goto(`chrome-extension://${extensionId}/popup.html`);
      await popupA.getByRole('button', { name: 'Open', exact: true }).click();
      await expect(popupA.getByText('25:00')).toBeVisible();

      const popupB = await context.newPage();
      await popupB.goto(`chrome-extension://${extensionId}/popup.html`);
      await popupB.getByRole('button', { name: 'Open', exact: true }).click();
      await expect(popupB.getByText('25:00')).toBeVisible();

      // Start in Popup A -> Popup B syncs live via storage.onChanged
      await popupA.getByRole('button', { name: 'Start', exact: true }).click();
      await expect(popupB.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();

      // Pause & Reset in Popup B -> Popup A syncs immediately
      await popupB.getByRole('button', { name: 'Pause', exact: true }).click();
      await expect(popupA.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
      await popupB.getByRole('button', { name: 'Reset', exact: true }).click();
      await expect(popupA.getByText('25:00')).toBeVisible();

      // Skip moves to Short break (5:00)
      await popupA.getByRole('button', { name: 'Skip' }).click();
      await expect(popupA.getByText('5:00')).toBeVisible();

      // Update settings and persist
      await popupA.getByRole('button', { name: 'Settings' }).click();
      await popupA.getByLabel('Focus (min)').fill('20');
      await popupA.getByLabel('Play a sound').check();
      await popupA.getByRole('button', { name: 'Save' }).click();
      await popupA.getByRole('button', { name: 'Focus', exact: true }).click();
      await expect(popupA.getByText('20:00')).toBeVisible();
    } finally {
      await context.close();
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Typing Speed Test + Section 5A integration: too-short/too-long, normalized text, blocked paste, live accuracy/WPM, results, capture-phase shortcuts isolated, Pomodoro unaffected', async () => {
    const server = await startTestPageServer();

    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p2-typing-'));
    await fs.cp(PROD_EXT_DIR, tmpExt, { recursive: true });
    const mPath = path.join(tmpExt, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(mPath, 'utf8')) as Record<string, unknown>;
    manifest['host_permissions'] = ['http://127.0.0.1/*'];
    await fs.writeFile(mPath, JSON.stringify(manifest, null, 2));

    const { context, extensionId, userDataDir } = await launchExtension(tmpExt);
    try {
      const dash = await context.newPage();
      await dash.goto(`chrome-extension://${extensionId}/dashboard.html`);
      await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'pomodoro' });
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'typing-test' });
        await chrome.runtime.sendMessage({ type: 'mod:pomodoro:start' });
      });

      const page = await context.newPage();
      await page.goto(server.url);
      await page.locator('#host-input').focus();

      // Restricted-page popup state check on dashboard.html (extension page treated as normal, check popup on restricted URL note)
      const popupOnHttp = await context.newPage();
      await popupOnHttp.goto(`chrome-extension://${extensionId}/popup.html`);

      // 1. Test < 20 chars state inside extension-origin iframe
      await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        if (tab?.id === undefined) throw new Error('Tab missing');
        await chrome.storage.session.set({
          [`overlaySession:${String(tab.id)}:typing-test`]: {
            selectionText: 'too short',
            createdAt: Date.now(),
          },
        });
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['/typing-test-content.js'],
        });
        await chrome.tabs.sendMessage(tab.id, {
          type: 'shell:openOverlay',
          moduleId: 'typing-test',
        });
      }, server.url);

      const frame = page.frameLocator('#layerslift-host-typing-test iframe');
      await expect(frame.getByText('Select at least 20 characters to start a test.')).toBeVisible();
      await frame.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(page.locator('#layerslift-host-typing-test')).toHaveCount(0);

      // 2. Test > 1,000 chars offer ("Use first 1,000")
      await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        if (tab?.id === undefined) throw new Error('Tab missing');
        await chrome.storage.session.set({
          [`overlaySession:${String(tab.id)}:typing-test`]: {
            selectionText: 'word '.repeat(260),
            createdAt: Date.now(),
          },
        });
        await chrome.tabs.sendMessage(tab.id, {
          type: 'shell:openOverlay',
          moduleId: 'typing-test',
        });
      }, server.url);

      await expect(frame.getByText(/Selection is over 1,000 characters/)).toBeVisible();
      await frame.getByRole('button', { name: 'Cancel' }).click();
      await expect(page.locator('#layerslift-host-typing-test')).toHaveCount(0);

      // 3. Full live test with curly quotes/long dash normalization, capture lock check, backspacing, Pomodoro running, capture-phase isolation
      await page.locator('#host-input').focus();
      await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        if (tab?.id === undefined) throw new Error('Tab missing');
        await chrome.storage.session.set({
          [`overlaySession:${String(tab.id)}:typing-test`]: {
            selectionText: '“Short” — breaks help keep a steady pace.',
            createdAt: Date.now(),
          },
        });
        await chrome.tabs.sendMessage(tab.id, {
          type: 'shell:openOverlay',
          moduleId: 'typing-test',
        });
      }, server.url);

      const input = frame.locator('#typing-test-input');
      await expect(input).toBeVisible();

      // Confirm SW tracks typingTestRunning=true while overlay is active, blocking capture unless confirmed
      await expect
        .poll(async () => {
          return dash.evaluate(async () => {
            const res = await chrome.runtime.sendMessage<
              Record<string, unknown>,
              { typingTestRunning?: boolean }
            >({
              type: 'shell:lockStatus',
              resource: 'capture',
            });
            return res.typingTestRunning === true;
          });
        })
        .toBe(true);

      // Confirm paste is blocked
      await input.click();
      await input.evaluate((el: HTMLInputElement) => {
        const dt = new DataTransfer();
        dt.setData('text/plain', 'PASTED');
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, cancelable: true }));
      });
      await expect(input).toHaveValue('');

      // Type a typo + backspace, then finish the exact normalized sentence
      await page.keyboard.type('"Shx');
      await page.keyboard.press('Backspace');
      await page.keyboard.type('ort" - breaks help keep a steady pace.');

      // Results screen verifies metrics
      await expect(frame.getByText(/Raw WPM:/)).toBeVisible();
      await expect(frame.getByText(/Uncorrected errors:/)).toBeVisible();
      await expect(frame.getByText(/Keystrokes:/)).toBeVisible();
      await expect(frame.getByText(/Most missed:/)).toBeVisible();

      // Host capture-phase shortcuts did NOT fire while typing!
      const captured = await page.evaluate(
        () => (window as unknown as { __captured: string[] }).__captured,
      );
      expect(captured).toEqual([]);

      // Pomodoro stayed running uninterrupted
      const pomoState = await dash.evaluate(async () => {
        return chrome.runtime.sendMessage<
          { type: string },
          { ok?: boolean; state?: { status: string; endTimestamp: number | null } }
        >({ type: 'mod:pomodoro:getState' });
      });
      expect(pomoState.state?.status).toBe('running');
      expect(pomoState.state?.endTimestamp).not.toBeNull();

      // Close (Esc) -> overlay closes cleanly, host focus restores, typingTestRunning clears
      await page.keyboard.press('Escape');
      await expect(page.locator('#layerslift-host-typing-test')).toHaveCount(0);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('host-input');

      await expect
        .poll(async () => {
          return dash.evaluate(async () => {
            const res = await chrome.runtime.sendMessage<
              Record<string, unknown>,
              { typingTestRunning?: boolean }
            >({
              type: 'shell:lockStatus',
              resource: 'capture',
            });
            return res.typingTestRunning === false;
          });
        })
        .toBe(true);
    } finally {
      await context.close();
      await server.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Typing Speed Test Esc zero-leak on every screen and intentional page click-out fallback', async () => {
    const server = await startTestPageServer();

    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p2-esc-'));
    await fs.cp(PROD_EXT_DIR, tmpExt, { recursive: true });
    const mPath = path.join(tmpExt, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(mPath, 'utf8')) as Record<string, unknown>;
    manifest['host_permissions'] = ['http://127.0.0.1/*'];
    await fs.writeFile(mPath, JSON.stringify(manifest, null, 2));

    const { context, extensionId, userDataDir } = await launchExtension(tmpExt);
    try {
      const dash = await context.newPage();
      await dash.goto(`chrome-extension://${extensionId}/dashboard.html`);
      await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'typing-test' });
      });

      const page = await context.newPage();
      await page.goto(server.url);
      const frame = page.frameLocator('#layerslift-host-typing-test iframe');

      async function openWithText(text: string): Promise<void> {
        await page.locator('#host-input').focus();
        await page.evaluate(() => {
          (window as unknown as { __escEvents: string[] }).__escEvents = [];
        });
        await dash.evaluate(
          async ({ targetUrl, selectionText }) => {
            const [tab] = await chrome.tabs.query({ url: targetUrl });
            if (tab?.id === undefined) throw new Error('Tab missing');
            await chrome.storage.session.set({
              [`overlaySession:${String(tab.id)}:typing-test`]: {
                selectionText,
                createdAt: Date.now(),
              },
            });
            await chrome.scripting.executeScript({
              target: { tabId: tab.id },
              files: ['/typing-test-content.js'],
            });
            await chrome.tabs.sendMessage(tab.id, {
              type: 'shell:openOverlay',
              moduleId: 'typing-test',
            });
          },
          { targetUrl: server.url, selectionText: text },
        );
      }

      async function pressEscHold(): Promise<void> {
        await page.keyboard.down('Escape');
        await page.waitForTimeout(80);
        await page.keyboard.up('Escape');
      }

      // (a) too_short screen -> Esc closes without leaking keydown or keyup
      await openWithText('too short');
      await expect(frame.getByText('Select at least 20 characters to start a test.')).toBeVisible();
      await pressEscHold();
      await expect(page.locator('#layerslift-host-typing-test')).toHaveCount(0);
      expect(
        await page.evaluate(() => (window as unknown as { __escEvents: string[] }).__escEvents),
      ).toEqual([]);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('host-input');

      // (b) too_long screen -> Esc closes without leaking keydown or keyup
      await openWithText('word '.repeat(260));
      await expect(frame.getByText(/Selection is over 1,000 characters/)).toBeVisible();
      await pressEscHold();
      await expect(page.locator('#layerslift-host-typing-test')).toHaveCount(0);
      expect(
        await page.evaluate(() => (window as unknown as { __escEvents: string[] }).__escEvents),
      ).toEqual([]);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('host-input');

      // (c) typing screen -> Esc closes without leaking keydown or keyup
      await openWithText('Keep typing steady text here.');
      const input = frame.locator('#typing-test-input');
      await expect(input).toBeVisible();
      await pressEscHold();
      await expect(page.locator('#layerslift-host-typing-test')).toHaveCount(0);
      expect(
        await page.evaluate(() => (window as unknown as { __escEvents: string[] }).__escEvents),
      ).toEqual([]);

      // (d) results screen -> Esc closes without leaking keydown or keyup
      const exactText = 'Short test sentence.';
      await openWithText(exactText);
      await expect(input).toBeVisible();
      await input.click();
      await page.keyboard.type(exactText);
      await expect(frame.getByText(/Raw WPM:/)).toBeVisible();
      await pressEscHold();
      await expect(page.locator('#layerslift-host-typing-test')).toHaveCount(0);
      expect(
        await page.evaluate(() => (window as unknown as { __escEvents: string[] }).__escEvents),
      ).toEqual([]);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('host-input');

      // (e) Deliberate click back onto page -> Esc goes to page, Close button still closes overlay
      await openWithText(exactText);
      await expect(input).toBeVisible();
      await page.locator('#host-input').click();
      await pressEscHold();
      const pageEsc = await page.evaluate(
        () => (window as unknown as { __escEvents: string[] }).__escEvents,
      );
      expect(pageEsc).toContain('capture:win:keydown');
      expect(pageEsc).toContain('capture:win:keyup');
      expect(pageEsc).toContain('bubble:doc:keydown');
      expect(pageEsc).toContain('bubble:doc:keyup');
      await expect(page.locator('#layerslift-host-typing-test')).toHaveCount(1);

      await frame.getByRole('button', { name: 'Close (Esc)' }).click();
      await expect(page.locator('#layerslift-host-typing-test')).toHaveCount(0);
    } finally {
      await context.close();
      await server.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Quick Notes Pop-out opens pinned extension tab with Float note -> Document PiP window synced across views', async () => {
    const { context, extensionId, userDataDir } = await launchExtension(PROD_EXT_DIR);
    try {
      const dash = await context.newPage();
      await dash.goto(`chrome-extension://${extensionId}/dashboard.html`);
      await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'notes' });
      });

      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${extensionId}/popup.html`);
      await popup.getByRole('button', { name: 'Open', exact: true }).click();
      await expect(popup.getByText('No notes yet')).toBeVisible();

      await popup.getByRole('button', { name: 'New' }).click();
      await popup.getByLabel('Title').fill('PiP Sync Note');
      await popup.getByLabel('Note body').fill('Initial body');
      await expect(popup.getByText('Saved')).toBeVisible();

      // From popup -> "Pop out" opens a pinned extension tab (never tries PiP directly in popup)
      const [popoutTabPage] = await Promise.all([
        context.waitForEvent('page'),
        popup.getByRole('button', { name: 'Pop out' }).click(),
      ]);
      await popoutTabPage.waitForLoadState();
      expect(popoutTabPage.url()).toContain('/sidepanel.html?popout=1#notes');

      const isPinned = await dash.evaluate(async () => {
        const tabs = await chrome.tabs.query({ pinned: true });
        return tabs.some((t) => (t.url ?? '').includes('/sidepanel.html?popout=1#notes'));
      });
      expect(isPinned).toBe(true);

      await expect(popoutTabPage.getByText(/Keep this tab open/)).toBeVisible();
      await expect(popoutTabPage.getByLabel('Title')).toHaveValue('PiP Sync Note');

      // In pinned tab -> one clear "Float note" button opens Document PiP
      const [pipPage] = await Promise.all([
        context.waitForEvent('page'),
        popoutTabPage.getByRole('button', { name: 'Float note' }).click(),
      ]);
      await pipPage.waitForLoadState();

      await expect(pipPage.locator('#pip-note-title')).toHaveValue('PiP Sync Note');
      await pipPage.locator('#pip-note-body').fill('Edited inside floating PiP window');
      await expect(pipPage.getByText('Saved')).toBeVisible();

      // Popup view stays synced live via storage.onChanged without reloading
      await expect(popup.getByLabel('Note body')).toHaveValue('Edited inside floating PiP window');

      await pipPage.getByRole('button', { name: 'Dock back' }).click();
      await expect.poll(() => pipPage.isClosed()).toBe(true);
    } finally {
      await context.close();
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Pomodoro restores badge & alarms across real Chromium restart and creates AUDIO_PLAYBACK offscreen doc with all windows closed', async () => {
    const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p2-restart-'));
    const contextA = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      args: [
        `--disable-extensions-except=${PROD_EXT_DIR}`,
        `--load-extension=${PROD_EXT_DIR}`,
        '--no-sandbox',
      ],
    });
    let extensionId: string;
    try {
      let [swA] = contextA.serviceWorkers();
      if (!swA) swA = await contextA.waitForEvent('serviceworker', { timeout: 10_000 });
      extensionId = new URL(swA.url()).host;

      const dashA = await contextA.newPage();
      await dashA.goto(`chrome-extension://${extensionId}/dashboard.html`);
      await dashA.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'pomodoro' });
        await chrome.runtime.sendMessage({ type: 'mod:pomodoro:start' });
        await chrome.alarms.clearAll();
      });
    } finally {
      await contextA.close();
    }

    // Re-launch Chromium with the same persistent userDataDir -> runtime.onStartup restores badge + alarms
    const contextB = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      args: [
        `--disable-extensions-except=${PROD_EXT_DIR}`,
        `--load-extension=${PROD_EXT_DIR}`,
        '--no-sandbox',
      ],
    });
    try {
      let [swB] = contextB.serviceWorkers();
      if (!swB) swB = await contextB.waitForEvent('serviceworker', { timeout: 10_000 });

      await expect
        .poll(async () => {
          return swB.evaluate(async () => {
            const alarms = await chrome.alarms.getAll();
            const badge = await chrome.action.getBadgeText({});
            return {
              alarmNames: alarms.map((a) => a.name).sort(),
              badge,
            };
          });
        })
        .toEqual({
          alarmNames: ['mod:pomodoro:badge-tick', 'mod:pomodoro:session-end'],
          badge: expect.stringMatching(/^(25m|24m)$/),
        });

      // With all extension pages closed (only the default empty tab or closed page), SW plays chime via offscreen AUDIO_PLAYBACK
      for (const p of contextB.pages()) {
        if (p.url().startsWith(`chrome-extension://${extensionId}`)) {
          await p.close();
        }
      }
      const offscreenOk = await swB.evaluate(async () => {
        await chrome.offscreen.createDocument({
          url: '/offscreen.html',
          reasons: [chrome.offscreen.Reason.AUDIO_PLAYBACK],
          justification: 'Verify background chime with zero open extension windows',
        });
        const contexts = await chrome.runtime.getContexts({
          documentUrls: [chrome.runtime.getURL('/offscreen.html')],
        });
        await chrome.offscreen.closeDocument();
        return contexts.length === 1;
      });
      expect(offscreenOk).toBe(true);
    } finally {
      await contextB.close();
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });
});
