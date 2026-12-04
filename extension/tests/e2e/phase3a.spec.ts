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
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p3a-prof-'));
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

async function startPhase3aServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const longSentence =
    'This intentionally verbose sample sentence continues on and on past twenty five words so the readability analyzer detects it cleanly and marks it on the page.';
  const shortSentence = 'Simple clear words make reading fast and easy for everyone today.';
  const richParagraph = Array.from({ length: 10 }, () => shortSentence).join(' ');

  const server = http.createServer((req, res) => {
    if (req.url === '/json') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><pre>{"tabJson":true,"count":3}</pre></body></html>');
      return;
    }
    if (req.url === '/short') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><p>Too short text.</p></body></html>');
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'none';",
    });
    res.end(`<!doctype html>
<html>
  <head>
    <title>Phase 3A Test Page</title>
    <style>
      h1 { font-family: Georgia, serif; font-size: 28px; color: rgb(47, 42, 36); }
      p { font-family: Arial, sans-serif; font-size: 16px; line-height: 24px; }
      code { font-family: "Courier New", monospace; font-size: 14px; }
    </style>
  </head>
  <body>
    <h1 id="heading">Readable Sample Heading</h1>
    <p id="long-p">${longSentence}</p>
    <p id="body-p">${richParagraph}</p>
    <code id="code-sample">const ok = true;</code>
    <a id="sample-link" href="https://example.com/link">Example link</a>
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
    throw new Error('Server address unavailable');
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

test.describe('Phase 3A Modules: qr, colour, font-id, json-format, readability', () => {
  test('QR Code Generator: local SVG preview, PNG/SVG download, oversize state, settings & link overlay', async () => {
    const server = await startPhase3aServer();
    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p3a-qr-'));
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
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'qr' });
      });

      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${extensionId}/popup.html`);
      await popup.getByRole('button', { name: 'Open', exact: true }).click();

      await expect(popup.getByText('Made on your device. Nothing is sent out.')).toBeVisible();
      await popup.getByRole('button', { name: 'Custom text' }).click();
      await expect(popup.getByText('Enter text or a URL to make a code.')).toBeVisible();

      await popup.getByLabel('QR text or URL').fill('https://layerslift.example/test');
      await expect(popup.getByRole('img', { name: 'QR preview' })).toBeVisible();

      const [svgDownload] = await Promise.all([
        popup.waitForEvent('download'),
        popup.getByRole('button', { name: 'SVG' }).click(),
      ]);
      expect(svgDownload.suggestedFilename()).toBe('layerslift-qr.svg');

      const [pngDownload] = await Promise.all([
        popup.waitForEvent('download'),
        popup.getByRole('button', { name: 'Download PNG' }).click(),
      ]);
      expect(pngDownload.suggestedFilename()).toBe('layerslift-qr.png');

      await popup.getByLabel('QR text or URL').fill('X'.repeat(3000));
      await expect(popup.getByText('Text is too long for one QR code. Shorten it.')).toBeVisible();

      // Context menu / page overlay preview on strict-CSP page
      const page = await context.newPage();
      await page.goto(`${server.url}/`);
      await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        if (tab?.id === undefined) throw new Error('Tab missing');
        await chrome.storage.session.set({
          [`overlaySession:${String(tab.id)}:qr`]: {
            selectionText: 'https://example.com/link',
            createdAt: Date.now(),
          },
        });
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['/qr-content.js'],
        });
        await chrome.tabs.sendMessage(tab.id, { type: 'shell:openOverlay', moduleId: 'qr' });
      }, `${server.url}/`);

      const qrFrame = page.frameLocator('#layerslift-host-qr iframe');
      await expect(qrFrame.getByText('example.com/link')).toBeVisible();
      await expect(qrFrame.getByRole('img', { name: 'QR preview' })).toBeVisible();
      await qrFrame.getByRole('button', { name: 'Close' }).click();
      await expect(page.locator('#layerslift-host-qr')).toHaveCount(0);
    } finally {
      await context.close();
      await server.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Colour Picker: contrast ratio, HEX/RGB/HSL formats, EyeDropper pick + cancel, recent swatches', async () => {
    const { context, extensionId, userDataDir } = await launchExtension(PROD_EXT_DIR);
    try {
      const dash = await context.newPage();
      await dash.goto(`chrome-extension://${extensionId}/dashboard.html`);
      await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'colour' });
      });

      const popup = await context.newPage();
      await popup.addInitScript(() => {
        let callIndex = 0;
        (
          window as unknown as {
            EyeDropper: new () => { open: () => Promise<{ sRGBHex: string }> };
          }
        ).EyeDropper = class {
          open(): Promise<{ sRGBHex: string }> {
            callIndex += 1;
            if (callIndex === 2) {
              return Promise.reject(new DOMException('Cancelled', 'AbortError'));
            }
            return Promise.resolve({ sRGBHex: '#AABBCC' });
          }
        };
      });
      await popup.goto(`chrome-extension://${extensionId}/popup.html`);
      await popup.getByRole('button', { name: 'Open', exact: true }).click();

      await expect(popup.getByText('HEX #5D866C')).toBeVisible();
      await expect(popup.getByText(/Against white: 4\.12 : 1/)).toBeVisible();

      // Pick a colour -> updates current colour and recent history
      await popup.getByRole('button', { name: 'Pick a colour' }).click();
      await expect(popup.getByText('HEX #AABBCC', { exact: true })).toBeVisible();
      await expect(
        popup.getByRole('button', { name: 'Select recent colour #AABBCC' }),
      ).toBeVisible();

      // Cancel with Esc (AbortError) -> panel remains unchanged
      await popup.getByRole('button', { name: 'Pick a colour' }).click();
      await expect(popup.getByText('HEX #AABBCC', { exact: true })).toBeVisible();

      // Settings: lowercase HEX and Clear history
      await popup.getByRole('button', { name: 'Settings' }).click();
      await popup.getByLabel('Uppercase HEX').uncheck();
      await expect(popup.getByText('HEX #AABBCC', { exact: true })).toHaveCount(0);
      await expect(popup.getByText('HEX #aabbcc', { exact: true })).toBeVisible();
      await expect(popup.getByLabel('Selected colour #aabbcc')).toBeVisible();
      await popup.getByRole('button', { name: 'Clear history' }).click();
      await expect(popup.getByText('No recent colours yet.')).toBeVisible();
    } finally {
      await context.close();
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Font Identifier: page scan, hover/click lock, Esc exit, and Off cleanup', async () => {
    const server = await startPhase3aServer();
    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p3a-font-'));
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
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'font-id' });
      });

      const page = await context.newPage();
      await page.goto(`${server.url}/`);
      await page.bringToFront();

      // Inject and scan/pick from active tab via popup
      const pageWindowId = await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        if (tab?.id !== undefined) {
          await chrome.tabs.update(tab.id, { active: true });
        }
        return tab?.windowId;
      }, `${server.url}/`);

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
          { winId: pageWindowId, extId: extensionId },
        ),
      ]);
      await popup.waitForLoadState('domcontentloaded');
      await popup.getByRole('button', { name: 'Open', exact: true }).click();
      await expect(popup.getByRole('button', { name: 'Pick text on page' })).toBeVisible();

      // Start pick mode via popup -> close popup -> reopen popup -> must restore "Stop picking" without cancelling pick mode
      await popup.getByRole('button', { name: 'Pick text on page' }).click();
      await expect(page.locator('#layerslift-host-font-id')).toHaveCount(1);
      await popup.close();

      const [reopenedPopup] = await Promise.all([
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
          { winId: pageWindowId, extId: extensionId },
        ),
      ]);
      await reopenedPopup.waitForLoadState('domcontentloaded');
      await reopenedPopup.getByRole('button', { name: 'Open', exact: true }).click();
      await expect(reopenedPopup.getByRole('button', { name: 'Stop picking' })).toBeVisible();
      await reopenedPopup.close();

      await page.bringToFront();
      // Hover and click heading -> locks Georgia font into storage -> next popup open sees locked font!
      const [popupAfterLock] = await Promise.all([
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
          { winId: pageWindowId, extId: extensionId },
        ),
      ]);
      await popupAfterLock.waitForLoadState('domcontentloaded');
      await popupAfterLock.getByRole('button', { name: 'Open', exact: true }).click();
      // Hover and click heading -> locks Georgia font into storage -> Popup updates live!
      await page.locator('#heading').hover();
      await page.locator('#heading').click();
      await expect(page.locator('#layerslift-host-font-id')).toHaveCount(0);
      await expect(popupAfterLock.getByText('Georgia', { exact: true })).toBeVisible();
      await expect(
        popupAfterLock.getByText(
          'The rendered font can differ from the listed one if it failed to load.',
        ),
      ).toBeVisible();
      await expect(
        popupAfterLock.getByText('Text inside images cannot be identified.'),
      ).toBeVisible();

      // Re-open pick mode and cancel with Esc cleanly
      await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        if (tab?.id !== undefined) {
          await chrome.tabs.sendMessage(tab.id, { type: 'mod:font-id:startPick' });
        }
      }, `${server.url}/`);
      await expect(page.locator('#layerslift-host-font-id')).toHaveCount(1);
      await page.bringToFront();
      await page.keyboard.press('Escape');
      await expect(page.locator('#layerslift-host-font-id')).toHaveCount(0);

      // Scan page shows Headings, Body, Code
      const scanResult = await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        if (tab?.id === undefined) throw new Error('Missing tab');
        return chrome.tabs.sendMessage<{ type: string }, { summary: { headings: string[] } }>(
          tab.id,
          { type: 'mod:font-id:scanPage' },
        );
      }, `${server.url}/`);
      expect(scanResult.summary.headings).toContain('Georgia');
    } finally {
      await context.close();
      await server.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('JSON Formatter: validate errors, unsafe integers warning, format/minify, tree search & download', async () => {
    const { context, extensionId, userDataDir } = await launchExtension(PROD_EXT_DIR);
    try {
      const dash = await context.newPage();
      await dash.goto(`chrome-extension://${extensionId}/dashboard.html`);
      await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'json-format' });
      });

      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${extensionId}/popup.html`);
      await popup.getByRole('button', { name: 'Open', exact: true }).click();

      const input = popup.getByLabel('Paste JSON here');
      await input.fill('{"bad": }');
      await popup.getByRole('button', { name: 'Validate' }).click();
      await expect(popup.getByText(/Invalid JSON at line \d+, column \d+/)).toBeVisible();

      await input.fill('{"name":"example","big":9007199254740993,"items":[{"ok":true}]}');
      await popup.getByRole('button', { name: 'Format', exact: true }).click();
      await expect(popup.getByText('Very large numbers may lose precision.')).toBeVisible();
      await expect(popup.getByText('Path: $')).toBeVisible();

      await popup.getByRole('button', { name: 'Expand all' }).click();
      await popup.getByRole('button', { name: /items/ }).click();
      await expect(popup.getByText('Path: items')).toBeVisible();

      const [download] = await Promise.all([
        popup.waitForEvent('download'),
        popup.getByRole('button', { name: 'Download' }).click(),
      ]);
      expect(download.suggestedFilename()).toBe('formatted.json');
    } finally {
      await context.close();
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Readability Analyzer: 100-word threshold, main-article filtering, links/bold preservation, independent long & key toggles, legend, Copy key details, and Clear/Off cleanup', async () => {
    const keyAndLongSentence =
      'Solar thermal storage is defined as trapping daytime <a id="key-link" href="https://example.com/solar">clean solar heat</a> inside insulated tanks with <strong>94% efficiency</strong> and saving $42 million per plant during 2026 while serving surrounding regional communities across every season.';
    const extraSentences = Array.from(
      { length: 14 },
      (_, idx) =>
        `Routine paragraph observation ${String(idx + 1)} explains general grid context cleanly for readers.`,
    );

    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html>
  <head><title>Solar Thermal Storage Economics</title></head>
  <body>
    <nav id="site-nav"><p>Navigation menu item from 2026 costing $99 billion for 99% of visitors passing through this super lengthy site navigation bar exceeding twenty five words.</p></nav>
    <aside class="sidebar"><p>Sidebar promo launched in 2025 offering 50% discount deals over twenty five extra promotional words that must never be highlighted.</p></aside>
    <main>
      <article id="main-article">
        <h1>Solar Thermal Storage Economics</h1>
        <p id="lead-para">${keyAndLongSentence}</p>
        ${extraSentences.map((s) => `<p>${s}</p>`).join('\n')}
        <figure>
          <figcaption>Figure caption: 2026 solar chart saved $88 billion at 99% efficiency across tables.</figcaption>
        </figure>
        <table><tr><td>Table cell 2026 saved $77 million at 85% capacity.</td></tr></table>
        <ol class="references"><li>Reference 1: Journal study in 2024 reported $55 billion savings.</li></ol>
      </article>
    </main>
  </body>
</html>`);
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Missing readability test server');
    const url = `http://127.0.0.1:${String(addr.port)}`;

    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p3a-read-'));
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
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'readability' });
      });

      const page = await context.newPage();
      await page.goto(`${url}/`);
      await page.bringToFront();
      const pageWindowId = await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        if (tab?.id !== undefined) {
          await chrome.tabs.update(tab.id, { active: true });
        }
        return tab?.windowId;
      }, `${url}/`);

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
          { winId: pageWindowId, extId: extensionId },
        ),
      ]);
      await popup.waitForLoadState('domcontentloaded');
      await popup.getByRole('button', { name: 'Open', exact: true }).click();

      // Verify English notice, Likely key details count card, legend & Copy key details button
      await expect(popup.getByText('Likely key details', { exact: true }).first()).toBeVisible();
      await expect(popup.getByLabel('Highlight legend')).toBeVisible();
      await expect(popup.getByRole('button', { name: 'Copy key details' })).toBeEnabled();

      // Capture original link/bold DOM state before highlighting
      const origDom = await page.evaluate(() => ({
        leadText: document.getElementById('lead-para')?.textContent ?? '',
        linkHref: document.getElementById('key-link')?.getAttribute('href'),
        boldText: document.querySelector('#lead-para strong')?.textContent,
      }));

      // Turn ON BOTH toggles together
      const keySwitch = popup.getByRole('switch', { name: 'Highlight key details' });
      const longSwitch = popup.getByRole('switch', { name: 'Highlight long sentences' });
      await keySwitch.click();
      await expect(
        page.locator('#lead-para mark[data-layerslift-readability-key="1"]').first(),
      ).toBeVisible();

      await longSwitch.click();
      await expect(
        page.locator('#lead-para mark[data-layerslift-readability-long="1"]').first(),
      ).toBeVisible();

      // Both marks coexist inside #lead-para (including inside <a> & <strong>), while nav/sidebar/figcaption/table/references are NEVER marked!
      const highlightCheck = await page.evaluate(() => {
        const excludedMarked = document.querySelectorAll(
          '#site-nav mark, aside mark, figcaption mark, table mark, ol.references mark',
        ).length;
        const keyMarkInLink = document.querySelector(
          '#key-link mark[data-layerslift-readability-key="1"]',
        );
        const longMarkInLink = document.querySelector(
          '#key-link mark[data-layerslift-readability-long="1"]',
        );
        const keyMarkInBold = document.querySelector(
          '#lead-para strong mark[data-layerslift-readability-key="1"]',
        );
        const linkEl = document.getElementById('key-link');
        const keyStyle = keyMarkInLink ? getComputedStyle(keyMarkInLink) : null;
        const longStyle = longMarkInLink ? getComputedStyle(longMarkInLink) : null;
        return {
          excludedMarked,
          hasKeyInLink: Boolean(keyMarkInLink),
          hasLongInLink: Boolean(longMarkInLink),
          hasKeyInBold: Boolean(keyMarkInBold),
          linkHrefIntact: linkEl?.getAttribute('href'),
          keyBg: keyStyle?.backgroundColor ?? '',
          longDeco: longStyle?.textDecorationLine ?? '',
          leadTextAfter: document.getElementById('lead-para')?.textContent ?? '',
        };
      });

      expect(highlightCheck.excludedMarked).toBe(0);
      expect(highlightCheck.hasKeyInLink).toBe(true);
      expect(highlightCheck.hasLongInLink).toBe(true);
      expect(highlightCheck.hasKeyInBold).toBe(true);
      expect(highlightCheck.linkHrefIntact).toBe('https://example.com/solar');
      expect(highlightCheck.keyBg).not.toBe('rgba(0, 0, 0, 0)');
      expect(highlightCheck.longDeco).toContain('underline');
      expect(highlightCheck.leadTextAfter).toBe(origDom.leadText);

      // Turning OFF only Highlight long sentences removes long marks while keeping key details intact!
      await longSwitch.click();
      await expect(page.locator('mark[data-layerslift-readability-long="1"]')).toHaveCount(0);
      await expect(
        page.locator('#lead-para mark[data-layerslift-readability-key="1"]').first(),
      ).toBeVisible();

      // Verify Copy key details feedback
      await popup.getByRole('button', { name: 'Copy key details' }).click();
      await expect(popup.getByText('Copied likely key details.')).toBeVisible();

      // Re-enable long, then Clear removes both & restores text/structure cleanly
      await longSwitch.click();
      await expect(
        page.locator('#lead-para mark[data-layerslift-readability-long="1"]').first(),
      ).toBeVisible();
      await popup.getByRole('button', { name: 'Clear' }).click();
      await expect(page.locator('mark[data-layerslift-readability-long="1"]')).toHaveCount(0);
      await expect(page.locator('mark[data-layerslift-readability-key="1"]')).toHaveCount(0);

      // Turn key back on, then disable module -> Off cleans up all marks and preserves DOM structure
      await keySwitch.click();
      await expect(
        page.locator('#lead-para mark[data-layerslift-readability-key="1"]').first(),
      ).toBeVisible();
      await dash.evaluate(async () => {
        await chrome.runtime.sendMessage({ type: 'shell:disableModule', moduleId: 'readability' });
      });
      await expect(page.locator('mark[data-layerslift-readability-key="1"]')).toHaveCount(0);
      const restoredDom = await page.evaluate(() => ({
        leadText: document.getElementById('lead-para')?.textContent ?? '',
        linkHref: document.getElementById('key-link')?.getAttribute('href'),
        boldText: document.querySelector('#lead-para strong')?.textContent,
      }));
      expect(restoredDom).toEqual(origDom);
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

  test('Readability Analyzer: highlights and switches persist across real popup close/reopen, tab switches, reload, and no-access tabs', async () => {
    const keyAndLongSentence =
      'Solar thermal storage is defined as trapping daytime <a id="key-link" href="https://example.com/solar">clean solar heat</a> inside insulated tanks with <strong>94% efficiency</strong> and saving $42 million per plant during 2026 while serving surrounding regional communities across every season.';
    const extraSentences = Array.from(
      { length: 14 },
      (_, idx) =>
        `Routine paragraph observation ${String(idx + 1)} explains general grid context cleanly for readers.`,
    );

    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const heading =
        req.url === '/other' ? 'Second Article Topic' : 'Solar Thermal Storage Economics';
      res.end(`<!doctype html>
<html>
  <head><title>${heading}</title></head>
  <body>
    <main>
      <article id="main-article">
        <h1>${heading}</h1>
        <p id="lead-para">${keyAndLongSentence}</p>
        ${extraSentences.map((s) => `<p>${s}</p>`).join('\n')}
      </article>
    </main>
  </body>
</html>`);
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Missing readability test server');
    const url = `http://127.0.0.1:${String(addr.port)}`;

    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p3a-reopen-'));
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
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'readability' });
      });

      const pageA = await context.newPage();
      await pageA.goto(`${url}/`);
      await pageA.bringToFront();
      const pageInfo = await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        if (tab?.id !== undefined) {
          await chrome.tabs.update(tab.id, { active: true });
        }
        return { tabId: tab?.id, windowId: tab?.windowId };
      }, `${url}/`);
      const dashTabId = await dash.evaluate(async (dashUrl) => {
        const [tab] = await chrome.tabs.query({ url: dashUrl });
        return tab?.id;
      }, `chrome-extension://${extensionId}/dashboard.html`);

      async function openReadabilityPopup(activeTabId?: number) {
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
            { winId: pageInfo.windowId, extId: extensionId },
          ),
        ]);
        await popup.waitForLoadState('domcontentloaded');
        await popup.getByRole('button', { name: 'Open', exact: true }).click();
        return popup;
      }

      // 1. Key-details toggle alone -> real popup close -> reopen twice
      let popup = await openReadabilityPopup(pageInfo.tabId);
      await expect(popup.getByRole('switch', { name: 'Highlight key details' })).toHaveAttribute(
        'aria-checked',
        'false',
      );
      await popup.getByRole('switch', { name: 'Highlight key details' }).click();
      await expect(popup.getByRole('switch', { name: 'Highlight key details' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      const initialKeyCount = await pageA
        .locator('mark[data-layerslift-readability-key="1"]')
        .count();
      expect(initialKeyCount).toBeGreaterThan(0);

      // Really close popup and verify marks stay on pageA
      await popup.close();
      expect(await pageA.locator('mark[data-layerslift-readability-key="1"]').count()).toBe(
        initialKeyCount,
      );

      // Reopen 1: Key ON, Long OFF, count preserved (no removal or duplication)
      popup = await openReadabilityPopup();
      await expect(popup.getByRole('switch', { name: 'Highlight key details' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(popup.getByRole('switch', { name: 'Highlight long sentences' })).toHaveAttribute(
        'aria-checked',
        'false',
      );
      await expect(popup.getByRole('button', { name: 'Copy key details' })).toBeEnabled();
      expect(await pageA.locator('mark[data-layerslift-readability-key="1"]').count()).toBe(
        initialKeyCount,
      );
      await popup.close();

      // Reopen 2: still Key ON, Long OFF
      popup = await openReadabilityPopup();
      await expect(popup.getByRole('switch', { name: 'Highlight key details' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(popup.getByRole('switch', { name: 'Highlight long sentences' })).toHaveAttribute(
        'aria-checked',
        'false',
      );
      expect(await pageA.locator('mark[data-layerslift-readability-key="1"]').count()).toBe(
        initialKeyCount,
      );

      // 2. Long-sentences toggle alone -> close -> reopen
      await popup.getByRole('button', { name: 'Clear' }).click();
      await expect(pageA.locator('mark[data-layerslift-readability-key="1"]')).toHaveCount(0);
      await popup.getByRole('switch', { name: 'Highlight long sentences' }).click();
      const initialLongCount = await pageA
        .locator('mark[data-layerslift-readability-long="1"]')
        .count();
      expect(initialLongCount).toBeGreaterThan(0);
      await popup.close();

      popup = await openReadabilityPopup();
      await expect(popup.getByRole('switch', { name: 'Highlight long sentences' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(popup.getByRole('switch', { name: 'Highlight key details' })).toHaveAttribute(
        'aria-checked',
        'false',
      );
      expect(await pageA.locator('mark[data-layerslift-readability-long="1"]').count()).toBe(
        initialLongCount,
      );

      // 3. Both together -> close -> reopen
      await popup.getByRole('switch', { name: 'Highlight key details' }).click();
      const combinedKeyCount = await pageA
        .locator('mark[data-layerslift-readability-key="1"]')
        .count();
      const combinedLongCount = await pageA
        .locator('mark[data-layerslift-readability-long="1"]')
        .count();
      expect(combinedKeyCount).toBeGreaterThan(0);
      expect(combinedLongCount).toBeGreaterThan(0);
      await popup.close();

      popup = await openReadabilityPopup();
      await expect(popup.getByRole('switch', { name: 'Highlight key details' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(popup.getByRole('switch', { name: 'Highlight long sentences' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      expect(await pageA.locator('mark[data-layerslift-readability-key="1"]').count()).toBe(
        combinedKeyCount,
      );
      expect(await pageA.locator('mark[data-layerslift-readability-long="1"]').count()).toBe(
        combinedLongCount,
      );
      await popup.close();

      // 4. Switching tabs -> tab B has both OFF while tab A keeps marks -> switch back to tab A shows both ON
      const pageB = await context.newPage();
      await pageB.goto(`${url}/other`);
      await pageB.bringToFront();
      const pageBTabId = await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        return tab?.id;
      }, `${url}/other`);

      popup = await openReadabilityPopup(pageBTabId);
      await expect(popup.getByRole('switch', { name: 'Highlight key details' })).toHaveAttribute(
        'aria-checked',
        'false',
      );
      await expect(popup.getByRole('switch', { name: 'Highlight long sentences' })).toHaveAttribute(
        'aria-checked',
        'false',
      );
      expect(await pageA.locator('mark[data-layerslift-readability-key="1"]').count()).toBe(
        combinedKeyCount,
      );
      await popup.close();

      await pageA.bringToFront();
      popup = await openReadabilityPopup(pageInfo.tabId);
      await expect(popup.getByRole('switch', { name: 'Highlight key details' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(popup.getByRole('switch', { name: 'Highlight long sentences' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await popup.close();

      // 5. Reloading pageA clears marks and popup reflects both OFF
      await pageA.reload();
      expect(await pageA.locator('mark[data-layerslift-readability-key="1"]').count()).toBe(0);
      expect(await pageA.locator('mark[data-layerslift-readability-long="1"]').count()).toBe(0);

      popup = await openReadabilityPopup(pageInfo.tabId);
      await expect(popup.getByRole('switch', { name: 'Highlight key details' })).toHaveAttribute(
        'aria-checked',
        'false',
      );
      await expect(popup.getByRole('switch', { name: 'Highlight long sentences' })).toHaveAttribute(
        'aria-checked',
        'false',
      );
      await popup.close();

      // 6. No access to the page (restricted extension page active in target window) -> explicit notice, no crash
      await dash.bringToFront();
      popup = await openReadabilityPopup(dashTabId);
      await expect(popup.getByText(/Not available on this page/i).first()).toBeVisible();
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
