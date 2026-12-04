import { expect, test, chromium, type BrowserContext } from '@playwright/test';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const BUILT_EXT_DIR = path.resolve(import.meta.dirname, '../../.output/chrome-mv3');

async function startTestServer(port = 0): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer((req, res) => {
    if (req.url === '/strict-csp') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy':
          "default-src 'none'; script-src 'self'; style-src 'self'; frame-src 'none'; connect-src 'none';",
      });
      res.end(`<!doctype html>
<html>
  <head><title>Strict CSP Page</title></head>
  <body>
    <h1>Strict CSP</h1>
    <p id="csp-text">Selectable text on a strict CSP page for typing isolation test.</p>
    <input id="csp-input" type="text" />
  </body>
</html>`);
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html>
  <head><title>Spike Test Page ${req.url ?? '/'}</title></head>
  <body>
    <h1>Test Page ${req.url ?? '/'}</h1>
    <p id="target-text">This is selectable text for Spike 2 overlay placement and typing isolation.</p>
    <input id="page-input" type="text" placeholder="Host input" />
    <script>
      window.__capturedKeys = [];
      for (const target of [window, document]) {
        for (const evtName of ['keydown', 'keypress', 'keyup']) {
          target.addEventListener(evtName, (e) => {
            window.__capturedKeys.push({ target: target === window ? 'window' : 'document', type: evtName, key: e.key });
          }, true);
        }
      }
    </script>
  </body>
</html>`);
  });

  await new Promise<void>((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      resolve();
    });
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to resolve test server address');
  }
  return {
    url: `http://127.0.0.1:${String(addr.port)}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}

async function launchExtensionContext(
  extDir: string,
): Promise<{ context: BrowserContext; extensionId: string; userDataDir: string }> {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p0-prof-'));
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

test.describe('Phase 0 Spikes', () => {
  test('Spike 1a: probes which required permissions Chromium allows in optional_permissions', async () => {
    const candidates = [
      'storage',
      'activeTab',
      'scripting',
      'contextMenus',
      'alarms',
      'sidePanel',
      'tts',
    ] as const;
    const results: Record<string, string> = {};

    for (const perm of candidates) {
      const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), `ll-perm-${perm}-`));
      const tmpProf = await fs.mkdtemp(path.join(os.tmpdir(), `ll-prof-${perm}-`));
      await fs.writeFile(
        path.join(tmpExt, 'manifest.json'),
        JSON.stringify({
          manifest_version: 3,
          name: `Perm probe ${perm}`,
          version: '0.0.1',
          optional_permissions: [perm],
          background: { service_worker: 'sw.js' },
        }),
      );
      await fs.writeFile(path.join(tmpExt, 'sw.js'), 'self.addEventListener("install", () => {});');

      let ctx: BrowserContext | undefined;
      try {
        ctx = await chromium.launchPersistentContext(tmpProf, {
          channel: 'chromium',
          headless: true,
          args: [
            `--disable-extensions-except=${tmpExt}`,
            `--load-extension=${tmpExt}`,
            '--no-sandbox',
          ],
        });
        const sw =
          ctx.serviceWorkers()[0] ??
          (await ctx.waitForEvent('serviceworker', { timeout: 2500 }).catch(() => null));
        if (!sw) {
          results[perm] = 'rejected-no-sw';
        } else {
          const check = await sw.evaluate(async () => {
            const manifest = chrome.runtime.getManifest();
            const granted = await chrome.permissions.getAll();
            return {
              optionalInManifest: manifest.optional_permissions ?? [],
              grantedPermissions: granted.permissions ?? [],
            };
          });
          results[perm] = JSON.stringify(check);
        }
      } catch (err) {
        results[perm] = `launch-error:${err instanceof Error ? err.message : String(err)}`;
      } finally {
        await ctx?.close().catch(() => undefined);
        await fs.rm(tmpExt, { recursive: true, force: true });
        await fs.rm(tmpProf, { recursive: true, force: true });
      }
    }

    console.log('SPIKE1_OPTIONAL_PERMS_RESULT', JSON.stringify(results, null, 2));
    expect(results['alarms']).toContain('optionalInManifest');
  });

  test('Unmodified build: Spike 1/3/4/5 baseline checks (no activeTab/host grants)', async () => {
    const manifestRaw = await fs.readFile(path.join(BUILT_EXT_DIR, 'manifest.json'), 'utf8');
    const builtManifest = JSON.parse(manifestRaw) as {
      minimum_chrome_version?: string;
      permissions?: string[];
      host_permissions?: string[];
    };
    expect(builtManifest.minimum_chrome_version).toBe('138');
    expect(builtManifest.host_permissions ?? []).toEqual([]);
    expect(builtManifest.permissions ?? []).not.toContain('<all_urls>');

    const { context, extensionId, userDataDir } = await launchExtensionContext(BUILT_EXT_DIR);
    try {
      const popupPage = await context.newPage();
      await popupPage.goto(`chrome-extension://${extensionId}/popup.html?translateTimeoutMs=1500`);

      // Spike 1: alarms work, real contains() state is shown, and expired pending actions prune cleanly
      await expect(popupPage.locator('#s1-output')).toContainText('"granted": false');
      await popupPage.evaluate(async () => {
        await chrome.storage.local.set({
          'pendingPerm:spike1-site': {
            id: 'expired-test',
            moduleId: 'spike1-site',
            permissions: [],
            origins: ['https://example.com/*'],
            createdAt: 1000,
            expiresAt: 2000,
          },
        });
      });
      await popupPage.click('#s1-refresh');
      await expect(popupPage.locator('#s1-output')).toContainText('"pendingExpired": true');
      await expect(popupPage.locator('#s1-output')).toContainText('"pendingActive": false');

      await popupPage.click('#s1-sched-alarm');
      await expect(popupPage.locator('#s1-output')).toContainText('"alarmScheduledTime"');

      // Test calling SPIKE1_ENABLE_DYNAMIC_SCRIPT without host permissions:
      // Chrome allows registering the rule, so verify it does NOT inject on an unpermitted page.
      const srvUnperm = await startTestServer();
      try {
        const regRes = await popupPage.evaluate(async () => {
          return await chrome.runtime.sendMessage<unknown, { ok: boolean; error?: string }>({
            type: 'SPIKE1_ENABLE_DYNAMIC_SCRIPT',
            origins: ['http://127.0.0.1/*'],
          });
        });
        expect(regRes.ok).toBe(true);
        const unpermPage = await context.newPage();
        await unpermPage.goto(`${srvUnperm.url}/no-perm`);
        await expect(unpermPage.locator('#layerslift-spike1-badge')).toHaveCount(0);
      } finally {
        await srvUnperm.close();
      }

      // Spike 4: probe SW + Popup Translator/LanguageDetector
      await popupPage.click('#s4-probe');
      await expect(popupPage.locator('#s4-output')).toContainText('"context": "popup"');
      const s4Json = await popupPage.locator('#s4-output').textContent();
      console.log('SPIKE4_CHROMIUM_PROBE', s4Json);

      // Spike 4b: clicking Translate calls Translator.create() directly; in Chrome for Testing
      // without language packs, Translator.create(en -> hi) stalls and must hit TimeoutError,
      // surfacing full error name/message, Retry button, and manual install help.
      await popupPage.click('#s4-translate');
      await expect(popupPage.locator('#s4-output')).toContainText('Name: TimeoutError');
      await expect(popupPage.locator('#s4-output')).toContainText('Message:');
      await expect(popupPage.locator('#s4-retry')).toBeVisible();
      await expect(popupPage.locator('#s4-help')).toContainText(
        'chrome://on-device-translation-internals',
      );
      await expect(popupPage.locator('#s4-help')).not.toContainText('Settings');

      // Spike 3: Side panel without activeTab invocation must refuse capture/read cleanly
      const sidePanelPage = await context.newPage();
      await sidePanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);
      await sidePanelPage.click('#s3-capture');
      await expect(sidePanelPage.locator('#s3-output')).toContainText('"ok": false');
      await expect(sidePanelPage.locator('#s3-reinvoke-notice')).toBeVisible();

      const sidePanelCaptureText = await sidePanelPage.locator('#s3-output').textContent();
      console.log('SPIKE3_NO_ACTIVETAB_RESULT', sidePanelCaptureText);

      // Spike 5: Verify EyeDropper API presence in popup, sidepanel, detached window
      const eyeDropperSupport = await popupPage.evaluate(() => 'EyeDropper' in window);
      const spEyeDropperSupport = await sidePanelPage.evaluate(() => 'EyeDropper' in window);
      console.log(
        'SPIKE5_API_PRESENCE',
        JSON.stringify({ popup: eyeDropperSupport, sidepanel: spEyeDropperSupport }),
      );
      expect(eyeDropperSupport).toBe(true);
      expect(spEyeDropperSupport).toBe(true);
    } finally {
      await context.close();
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Host-permitted test copy: Spike 1 dynamic cleanup, Spike 2 iframe isolation + strict CSP, Spike 3 capture queue', async () => {
    const srv1 = await startTestServer();
    const srv2 = await startTestServer();

    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-e2e-ext-'));
    await fs.cp(BUILT_EXT_DIR, tmpExt, { recursive: true });
    const manifestPath = path.join(tmpExt, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as Record<string, unknown>;
    manifest['host_permissions'] = ['http://127.0.0.1/*'];
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));

    const { context, extensionId, userDataDir } = await launchExtensionContext(tmpExt);

    try {
      const extPage = await context.newPage();
      await extPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);

      // Spike 1: Register dynamic script, load page A, verify badge, then disable and verify immediate cleanup
      const enableRes = await extPage.evaluate(async () => {
        return await chrome.runtime.sendMessage<
          unknown,
          { ok: boolean; state: { registeredScripts: string[] } }
        >({
          type: 'SPIKE1_ENABLE_DYNAMIC_SCRIPT',
          origins: ['http://127.0.0.1/*'],
        });
      });
      expect(enableRes.ok).toBe(true);
      expect(enableRes.state.registeredScripts).toEqual(['spike1-dynamic']);

      const pageA = await context.newPage();
      await pageA.goto(`${srv1.url}/page-a`);
      await expect(pageA.locator('#layerslift-spike1-badge')).toBeVisible();

      // Verify listener, MutationObserver, and timer are active before cleanup
      await pageA.evaluate(() => {
        window.dispatchEvent(new CustomEvent('layerslift-spike1-ping'));
        const marker = document.createElement('span');
        marker.id = 'pre-cleanup-mutation';
        document.body.appendChild(marker);
      });
      await expect
        .poll(async () =>
          pageA.evaluate(() => {
            const pings = Number(document.documentElement.getAttribute('data-spike1-pings') ?? '0');
            const mutations = Number(
              document.documentElement.getAttribute('data-spike1-mutations') ?? '0',
            );
            const ticks = Number(document.documentElement.getAttribute('data-spike1-ticks') ?? '0');
            return pings === 1 && mutations >= 1 && ticks >= 1;
          }),
        )
        .toBe(true);

      const disableRes = await extPage.evaluate(async () => {
        return await chrome.runtime.sendMessage<
          unknown,
          {
            ok: boolean;
            cleanup: { cleanedTabs: number; failedTabs: number };
            state: { registeredScripts: string[] };
          }
        >({
          type: 'SPIKE1_DISABLE_DYNAMIC_SCRIPT',
        });
      });
      expect(disableRes.ok).toBe(true);
      expect(disableRes.state.registeredScripts).toEqual([]);
      expect(disableRes.cleanup.cleanedTabs).toBeGreaterThanOrEqual(1);
      await expect(pageA.locator('#layerslift-spike1-badge')).toHaveCount(0);

      // Verify listener, MutationObserver, and timer are all stopped after cleanup
      const snapshotAfterDisable = await pageA.evaluate(() => {
        window.dispatchEvent(new CustomEvent('layerslift-spike1-ping'));
        const marker = document.createElement('span');
        marker.id = 'post-cleanup-mutation';
        document.body.appendChild(marker);
        return {
          pings: Number(document.documentElement.getAttribute('data-spike1-pings') ?? '0'),
          mutations: Number(document.documentElement.getAttribute('data-spike1-mutations') ?? '0'),
          ticks: Number(document.documentElement.getAttribute('data-spike1-ticks') ?? '0'),
        };
      });
      await pageA.waitForTimeout(160);
      const snapshotLater = await pageA.evaluate(() => ({
        pings: Number(document.documentElement.getAttribute('data-spike1-pings') ?? '0'),
        mutations: Number(document.documentElement.getAttribute('data-spike1-mutations') ?? '0'),
        ticks: Number(document.documentElement.getAttribute('data-spike1-ticks') ?? '0'),
      }));
      expect(snapshotLater.pings).toBe(1);
      expect(snapshotLater.mutations).toBe(snapshotAfterDisable.mutations);
      expect(snapshotLater.ticks).toBe(snapshotAfterDisable.ticks);

      // Spike 2: Normal page with capture-phase listeners + focus restoration + Esc close
      await pageA.bringToFront();
      await pageA.locator('#page-input').focus();
      await pageA.evaluate(() => {
        const p = document.getElementById('target-text');
        if (p?.firstChild) {
          const range = document.createRange();
          range.setStart(p.firstChild, 0);
          range.setEnd(p.firstChild, 25);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
        }
      });

      const pageATabId = await extPage.evaluate(async (targetUrl) => {
        const tabs = await chrome.tabs.query({ url: targetUrl });
        const tabId = tabs[0]?.id;
        if (tabId === undefined) throw new Error('Tab A not found');
        const res = await chrome.runtime.sendMessage<unknown, { ok: boolean }>({
          type: 'SPIKE2_OPEN_FOR_TAB',
          tabId,
          selectionText: 'This is selectable text f',
        });
        if (!res.ok) throw new Error('SPIKE2_OPEN_FOR_TAB failed');
        return tabId;
      }, `${srv1.url}/page-a`);

      expect(pageATabId).toBeGreaterThan(0);
      const host = pageA.locator('#layerslift-spike2-host');
      await expect(host).toBeVisible();

      const frame = pageA.frameLocator('#layerslift-spike2-host iframe');
      await expect(frame.locator('#selection-preview')).toContainText('This is selectable text');

      // Verify a spoofed window.postMessage from the page cannot alter iframe state
      await pageA.evaluate(() => {
        const iframeEl = document
          .querySelector('#layerslift-spike2-host')
          ?.shadowRoot?.querySelector('iframe');
        iframeEl?.contentWindow?.postMessage(
          { channel: 'layerslift-spike2', type: 'INIT', selectionText: 'SPOOFED_BY_PAGE' },
          '*',
        );
      });
      await expect(frame.locator('#selection-preview')).toContainText('This is selectable text');

      const isolatedInput = frame.locator('#isolated-input');
      await isolatedInput.click();
      await pageA.keyboard.type('abcXYZ');
      await expect(isolatedInput).toHaveValue('abcXYZ');

      // Host page capture-phase listeners MUST NOT have seen typed keys
      const capturedOnPage = await pageA.evaluate(
        () => (window as unknown as { __capturedKeys: unknown[] }).__capturedKeys,
      );
      expect(capturedOnPage).toEqual([]);

      // Pressing Escape inside the iframe closes overlay via background->tab extension messaging
      // and restores focus to #page-input
      await pageA.keyboard.press('Escape');
      await expect(host).toHaveCount(0);
      const activeId = await pageA.evaluate(() => document.activeElement?.id ?? null);
      expect(activeId).toBe('page-input');

      // Spike 2b: Strict CSP page (default-src 'none'; frame-src 'none') with use_dynamic_url: true
      const cspPage = await context.newPage();
      await cspPage.goto(`${srv1.url}/strict-csp`);
      await extPage.evaluate(async (targetUrl) => {
        const tabs = await chrome.tabs.query({ url: targetUrl });
        const tabId = tabs[0]?.id;
        if (tabId === undefined) throw new Error('CSP tab not found');
        const res = await chrome.runtime.sendMessage<unknown, { ok: boolean }>({
          type: 'SPIKE2_OPEN_FOR_TAB',
          tabId,
          selectionText: 'Selectable text on a strict CSP page',
        });
        if (!res.ok) throw new Error('SPIKE2_OPEN_FOR_TAB CSP failed');
      }, `${srv1.url}/strict-csp`);

      const cspHost = cspPage.locator('#layerslift-spike2-host');
      await expect(cspHost).toBeVisible();
      const cspFrame = cspPage.frameLocator('#layerslift-spike2-host iframe');
      await expect(cspFrame.locator('#selection-preview')).toContainText(
        'Selectable text on a strict CSP page',
      );
      await cspFrame.locator('#isolated-input').click();
      await cspPage.keyboard.type('csp-ok');
      await expect(cspFrame.locator('#isolated-input')).toHaveValue('csp-ok');

      // Spike 3a: Narrow host permission (http://127.0.0.1/*) allows executeScript,
      // but Chrome STILL blocks captureVisibleTab without <all_urls> or activeTab!
      const pageB = await context.newPage();
      await pageB.goto(`${srv2.url}/page-b`);
      await pageB.bringToFront();

      const pageBWindowId = await extPage.evaluate(async (targetUrl) => {
        const tabs = await chrome.tabs.query({ url: targetUrl });
        return tabs[0]?.windowId;
      }, `${srv2.url}/page-b`);

      const [sidePanelWinPage] = await Promise.all([
        context.waitForEvent('page'),
        extPage.evaluate(
          async (url) => {
            await chrome.windows.create({ url, type: 'popup', width: 400, height: 600 });
          },
          `chrome-extension://${extensionId}/sidepanel.html?targetWindowId=${String(pageBWindowId ?? '')}`,
        ),
      ]);
      await sidePanelWinPage.waitForLoadState('domcontentloaded');
      await sidePanelWinPage.click('#s3-capture');
      await expect(sidePanelWinPage.locator('#s3-output')).toContainText(
        "Either the '<all_urls>' or 'activeTab' permission is required.",
      );

      // Verify Read page text on pageB works cross-origin when host permission exists
      const readB = await sidePanelWinPage.evaluate(async (targetUrl) => {
        const tabs = await chrome.tabs.query({ url: targetUrl });
        const tabId = tabs[0]?.id;
        return await chrome.runtime.sendMessage<
          unknown,
          { ok: boolean; data?: { title: string; href: string } }
        >({
          type: 'SPIKE3_READ_ACTIVE_TAB',
          tabId,
        });
      }, `${srv2.url}/page-b`);
      expect(readB.ok).toBe(true);
      expect(readB.data?.title).toBe('Spike Test Page /page-b');

      // Spike 4 in iframe: probe Translator inside the extension-origin iframe
      await cspPage.bringToFront();
      await cspFrame.locator('#probe-ai-btn').click();
      await expect(cspFrame.locator('#ai-output')).toContainText('"context":"extension-iframe"');
    } finally {
      await context.close();
      await srv1.close();
      await srv2.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('CaptureQueue real captureVisibleTab rate limit test (temp E2E harness)', async () => {
    const srv = await startTestServer();
    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-e2e-cap-'));
    await fs.cp(BUILT_EXT_DIR, tmpExt, { recursive: true });
    const manifestPath = path.join(tmpExt, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as Record<string, unknown>;
    manifest['host_permissions'] = ['<all_urls>'];
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));

    const { context, extensionId, userDataDir } = await launchExtensionContext(tmpExt);
    try {
      const page = await context.newPage();
      await page.goto(`${srv.url}/capture`);
      await page.bringToFront();

      const helper = await context.newPage();
      await helper.goto(`chrome-extension://${extensionId}/popup.html`);
      const targetWindowId = await helper.evaluate(async (targetUrl) => {
        const tabs = await chrome.tabs.query({ url: targetUrl });
        return tabs[0]?.windowId;
      }, `${srv.url}/capture`);

      const [sidePanelWin] = await Promise.all([
        context.waitForEvent('page'),
        helper.evaluate(
          async (url) => {
            await chrome.windows.create({ url, type: 'popup', width: 400, height: 600 });
          },
          `chrome-extension://${extensionId}/sidepanel.html?targetWindowId=${String(targetWindowId ?? '')}`,
        ),
      ]);
      await sidePanelWin.waitForLoadState('domcontentloaded');
      await sidePanelWin.click('#s3-capture-twice');
      await expect(sidePanelWin.locator('#s3-output')).toContainText('"secondOk": true');
      const out = JSON.parse((await sidePanelWin.locator('#s3-output').textContent()) ?? '{}') as {
        firstOk: boolean;
        secondOk: boolean;
        deltaMs: number;
      };
      console.log('SPIKE3_CAPTURE_TWICE_RESULT', JSON.stringify(out));
      expect(out.firstOk).toBe(true);
      expect(out.secondOk).toBe(true);
      expect(out.deltaMs).toBeGreaterThanOrEqual(500);
    } finally {
      await context.close();
      await srv.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });
});
