import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium, expect, test, type BrowserContext } from '@playwright/test';

const PROD_EXT_DIR = path.resolve(import.meta.dirname, '../../.output/chrome-mv3');

async function launchExtension(extensionPath: string): Promise<{
  context: BrowserContext;
  extensionId: string;
  userDataDir: string;
}> {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'layerslift-tech-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });

  let [sw] = context.serviceWorkers();
  if (!sw) {
    sw = await context.waitForEvent('serviceworker', { timeout: 10_000 });
  }
  const extensionId = new URL(sw.url()).host;
  return { context, extensionId, userDataDir };
}

test.describe('Website Tech Stack Detector module (L1)', () => {
  test('scans ONLY on click via MAIN world (detecting React fiber without global), shows evidence & header note, handles untrusted strings cleanly, persists per tab/URL, and never leaks to another page', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/_next/static/chunk.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript' });
        res.end('window.__NEXT_DATA__ = window.__NEXT_DATA__ || { page: "/" };');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (req.url === '/other') {
        res.end(`<!doctype html>
<html>
  <head>
    <title>WordPress Plain Page</title>
    <meta name="generator" content="WordPress 6.6" />
  </head>
  <body>
    <main><h1>Blog Home</h1></main>
  </body>
</html>`);
        return;
      }
      res.end(`<!doctype html>
<html>
  <head>
    <title>React + Next App</title>
    <meta name="generator" content="Astro <img src=x onerror='window.__xssRan=true'>" />
    <script src="/_next/static/chunk.js"></script>
  </head>
  <body>
    <div id="__next">
      <div id="app-mount" class="svelte-abc123">Mounted React Tree</div>
    </div>
    <script>
      // Attach React Fiber internal property WITHOUT any window.React global
      window.__nextjsProbeRan = true;
      const mount = document.getElementById('app-mount');
      if (mount) {
        mount['__reactFiber$xyz987'] = { tag: 3 };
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
    if (!addr || typeof addr === 'string') throw new Error('Missing server address');
    const url = `http://127.0.0.1:${String(addr.port)}`;

    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-tech-ext-'));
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
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'tech-stack' });
      });

      const pageA = await context.newPage();
      await pageA.goto(`${url}/`);
      const tabAInfo = await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        if (tab?.id !== undefined) {
          await chrome.tabs.update(tab.id, { active: true });
        }
        return { tabId: tab?.id, windowId: tab?.windowId };
      }, `${url}/`);

      async function openTechPopup(activeTabId?: number) {
        if (activeTabId !== undefined) {
          await dash.evaluate(async (id) => {
            await chrome.tabs.update(id, { active: true });
          }, activeTabId);
        }
        const [popup] = await Promise.all([
          context.waitForEvent('page'),
          dash.evaluate(
            async ({ winId, extId }) => {
              await chrome.windows.create({
                url: `chrome-extension://${extId}/popup.html?targetWindowId=${String(winId ?? '')}`,
                type: 'popup',
                width: 400,
                height: 700,
              });
            },
            { winId: tabAInfo.windowId, extId: extensionId },
          ),
        ]);
        await popup.waitForLoadState('domcontentloaded');
        await popup.getByRole('button', { name: 'Open', exact: true }).click();
        return popup;
      }

      // 1. Before clicking Scan this page -> zero results shown (L1 scan-on-click only)
      let popup = await openTechPopup(tabAInfo.tabId);
      await expect(
        popup.getByText('Response headers are not checked during an on-click page scan.'),
      ).toBeVisible();
      await expect(popup.getByRole('button', { name: /React/ })).toHaveCount(0);

      // 2. Click Scan this page -> detects React (via DOM __reactFiber$ without global), Next.js, and Astro (with XSS escaped)
      await popup.getByRole('button', { name: 'Scan this page' }).click();
      await expect(popup.getByRole('button', { name: /React/ })).toBeVisible();
      await expect(popup.getByRole('button', { name: /Next\.js/ })).toBeVisible();
      await expect(popup.getByRole('button', { name: /Astro/ })).toBeVisible();
      // Low-confidence Svelte marker hidden by default
      await expect(popup.getByRole('button', { name: /Svelte/ })).toHaveCount(0);

      // Untrusted XSS string must never execute inside extension popup
      const xssTriggered = await popup.evaluate(() =>
        Boolean((window as unknown as { __xssRan?: boolean }).__xssRan),
      );
      expect(xssTriggered).toBe(false);

      // Open React evidence view
      await popup.getByRole('button', { name: /React/ }).click();
      await expect(popup.getByText('Why we think so')).toBeVisible();
      await expect(popup.getByText('DOM node property')).toBeVisible();
      await expect(popup.getByText(/__reactFiber\$\* on <div#app-mount>/)).toBeVisible();
      await expect(
        popup.getByText('An on-click scan does not see server response headers.'),
      ).toBeVisible();
      await popup.getByRole('button', { name: 'Back to results' }).click();

      // Enable Show low-confidence results in Settings -> reveals Svelte
      await popup.getByRole('button', { name: 'Settings' }).click();
      await popup.getByLabel('Show low-confidence results').check();
      await expect(popup.getByRole('button', { name: /Svelte/ })).toBeVisible();

      // Export JSON download works cleanly
      const [download] = await Promise.all([
        popup.waitForEvent('download'),
        popup.getByRole('button', { name: 'Export JSON' }).click(),
      ]);
      expect(download.suggestedFilename()).toBe('layerslift-tech-stack.json');

      await popup.close();

      // 3. Reopening popup on SAME page keeps scan result without needing rescan
      popup = await openTechPopup(tabAInfo.tabId);
      await expect(popup.getByRole('button', { name: /React/ })).toBeVisible();
      await expect(popup.getByRole('button', { name: /Next\.js/ })).toBeVisible();
      await popup.close();

      // 4. Switching to Tab B (/other) NEVER shows Tab A's React/Next.js results
      const pageB = await context.newPage();
      await pageB.goto(`${url}/other`);
      const tabBId = await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        return tab?.id;
      }, `${url}/other`);

      popup = await openTechPopup(tabBId);
      await expect(popup.getByRole('button', { name: /React/ })).toHaveCount(0);
      await expect(popup.getByRole('button', { name: /Next\.js/ })).toHaveCount(0);
      await popup.getByRole('button', { name: 'Scan this page' }).click();
      await expect(popup.getByRole('button', { name: /WordPress/ })).toBeVisible();
      await expect(popup.getByRole('button', { name: /React/ })).toHaveCount(0);
      await popup.close();

      // 5. Navigating Tab A to /other clears/ignores Tab A's old root scan (never shows stale React results)
      await pageA.goto(`${url}/other`);
      popup = await openTechPopup(tabAInfo.tabId);
      await expect(popup.getByRole('button', { name: /React/ })).toHaveCount(0);
      await popup.close();

      // 6. Restricted tab cannot be scanned
      const dashTabId = await dash.evaluate(async (dashUrl) => {
        const [tab] = await chrome.tabs.query({ url: dashUrl });
        return tab?.id;
      }, `chrome-extension://${extensionId}/dashboard.html`);
      popup = await openTechPopup(dashTabId);
      await expect(popup.getByText('This page cannot be scanned.')).toBeVisible();
      await expect(popup.getByRole('button', { name: 'Scan this page' })).toBeDisabled();
      await popup.close();
    } finally {
      await context.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });
});
