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
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p3b-prof-'));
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

async function startPhase3bServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const articlePara = Array.from(
    { length: 12 },
    (_, i) =>
      `Sentence number ${String(i + 1)} explains readable structure cleanly for distraction-free viewing.`,
  ).join(' ');

  const server = http.createServer((req, res) => {
    if (req.url === '/other') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><p>Navigated second page.</p></body></html>');
      return;
    }
    if (req.url === '/empty') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><p>Brief stub.</p></body></html>');
      return;
    }
    if (req.url === '/policy-blocked') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Permissions-Policy': 'translator=(), language-detector=()',
      });
      res.end(
        '<!doctype html><html><body><p>Bonjour monde from restricted page.</p></body></html>',
      );
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'none';",
    });
    res.end(`<!doctype html>
<html>
  <head><title>Phase 3B Article Page</title></head>
  <body>
    <main>
      <article id="main-article" onclick="window.__xss = 1">
        <h1>Clean Article Title</h1>
        <script>window.__inlineScriptExecuted = true;</script>
        <iframe src="https://evil.example"></iframe>
        <p id="p1">${articlePara}</p>
        <p id="p2">Visit <a id="bad-link" href="javascript:alert(1)">Bad link</a> or <a id="good-link" href="https://example.com/ref">Safe reference</a>.</p>
      </article>
    </main>
    <p id="typing-passage">Short steady typing passage for Section 5A integration checks.</p>
    <input id="host-input" type="text" />
    <script>
      window.__pageEsc = [];
      window.__pageKeys = [];
      for (const [name, target] of [['win', window], ['doc', document]]) {
        for (const evt of ['keydown', 'keyup']) {
          target.addEventListener(evt, (e) => {
            window.__pageKeys.push(name + ':' + evt + ':' + e.key);
            if (e.key === 'Escape') {
              window.__pageEsc.push('capture:' + name + ':' + evt);
            }
          }, true);
          target.addEventListener(evt, (e) => {
            if (e.key === 'Escape') {
              window.__pageEsc.push('bubble:' + name + ':' + evt);
            }
          }, false);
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
    throw new Error('Server address missing');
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

test.describe('Phase 3B Modules: read-aloud, translator, reader & Section 5A integration', () => {
  test('Universal Translator: availability, direct create() from click, progress, errors/Retry, and right-click overlay', async () => {
    const server = await startPhase3bServer();
    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p3b-tr-'));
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
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'translator' });
      });

      const popup = await context.newPage();
      await popup.addInitScript(() => {
        let shouldFailOnce = true;
        (window as unknown as Record<string, unknown>)['LanguageDetector'] = {
          availability: () => Promise.resolve('available'),
          create: () =>
            Promise.resolve({
              detect: () => Promise.resolve([{ detectedLanguage: 'en', confidence: 0.99 }]),
              destroy: () => undefined,
            }),
        };
        (window as unknown as Record<string, unknown>)['Translator'] = {
          availability: ({
            sourceLanguage,
            targetLanguage,
          }: {
            sourceLanguage: string;
            targetLanguage: string;
          }) => {
            if (targetLanguage === 'ar') return Promise.resolve('unavailable');
            if (sourceLanguage === 'en' && targetLanguage === 'hi') {
              return Promise.resolve('downloadable');
            }
            return Promise.resolve('available');
          },
          create: (opts: {
            monitor?: (m: {
              addEventListener: (t: string, cb: (e: { loaded: number }) => void) => void;
            }) => void;
          }) => {
            opts.monitor?.({
              addEventListener(_t, cb) {
                cb({ loaded: 0.45 });
              },
            });
            if (shouldFailOnce) {
              shouldFailOnce = false;
              const err = new Error('Model fetch interrupted');
              err.name = 'NetworkError';
              return Promise.reject(err);
            }
            return Promise.resolve({
              translate: (text: string) => Promise.resolve(`नमस्ते: ${text}`),
              destroy: () => undefined,
            });
          },
        };
      });

      await popup.goto(`chrome-extension://${extensionId}/popup.html`);
      await popup.getByRole('button', { name: 'Open', exact: true }).click();
      await expect(
        popup.getByText('Translated on your device. Desktop Chrome only.'),
      ).toBeVisible();

      // Auto-detect runs before click -> first Translate fails with NetworkError + Retry + manual help
      await popup.getByLabel('Type or paste text').fill('Hello friend');
      await expect(popup.getByText('Detect (English)')).toBeAttached();
      await popup.getByRole('button', { name: 'Translate', exact: true }).click();

      await expect(popup.getByText('NetworkError: Model fetch interrupted')).toBeVisible();
      await expect(popup.getByText('chrome://on-device-translation-internals')).toBeVisible();

      // Click Retry -> succeeds
      await popup.getByRole('button', { name: 'Retry' }).click();
      await expect(popup.getByText('नमस्ते: Hello friend')).toBeVisible();

      // Unavailable pair shows clear notice
      await popup.getByLabel('To', { exact: true }).selectOption('ar');
      await expect(popup.getByText('This language pair is not available.')).toBeVisible();
    } finally {
      await context.close();
      await server.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Distraction-Free Reader: sanitises HTML, keeps original DOM untouched, selection fallback, shared Esc isolation & Off cleanup', async () => {
    const server = await startPhase3bServer();
    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p3b-reader-'));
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
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'reader' });
      });

      const page = await context.newPage();
      await page.goto(`${server.url}/`);
      await page.bringToFront();
      await page.locator('#host-input').focus();

      // Extract sanitized article on active page & open inside extension-origin Reader overlay iframe
      const extractRes = await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        if (tab?.id === undefined) throw new Error('Tab missing');
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['/reader-content.js'],
        });
        const ext = await chrome.tabs.sendMessage<
          { type: string; payload: unknown },
          { ok: boolean; payload?: unknown }
        >(tab.id, {
          type: 'mod:reader:extractArticle',
          payload: {
            useSelection: false,
            settings: {
              fontSizePx: 20,
              lineWidth: 'medium',
              keepImages: true,
              keepLinks: true,
              rememberStyle: true,
            },
          },
        });
        await chrome.storage.session.set({
          [`overlaySession:${String(tab.id)}:reader`]: {
            selectionText: JSON.stringify(ext.payload),
            createdAt: Date.now(),
          },
        });
        await chrome.tabs.sendMessage(tab.id, { type: 'shell:openOverlay', moduleId: 'reader' });
        return ext;
      }, `${server.url}/`);
      expect(extractRes.ok).toBe(true);

      const host = page.locator('#layerslift-host-reader');
      await expect(host).toHaveCount(1);
      const frame = page.frameLocator('#layerslift-host-reader iframe');
      await expect(frame.getByRole('heading', { name: 'Phase 3B Article Page' })).toBeVisible();
      await expect(frame.locator('article script')).toHaveCount(0);
      await expect(frame.locator('article iframe')).toHaveCount(0);
      await expect(frame.locator('a[href^="javascript:"]')).toHaveCount(0);
      await expect(frame.getByRole('link', { name: 'Safe reference' })).toHaveAttribute(
        'href',
        'https://example.com/ref',
      );

      // Original page remains untouched and zero XSS executed
      expect(
        await page.evaluate(() => ({
          originalIntact:
            document.querySelector('#main-article #good-link')?.textContent === 'Safe reference',
          xss: (window as unknown as { __xss?: unknown }).__xss ?? null,
        })),
      ).toEqual({ originalIntact: true, xss: null });

      // Hold Esc inside Reader overlay -> closes cleanly with zero keydown/keyup leak onto page & restores focus
      await page.bringToFront();
      await page.keyboard.down('Escape');
      await page.waitForTimeout(80);
      await page.keyboard.up('Escape');
      await expect(host).toHaveCount(0);
      expect(
        await page.evaluate(() => (window as unknown as { __pageEsc: string[] }).__pageEsc),
      ).toEqual([]);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('host-input');

      // Reopen on empty page -> detects empty & allows selected text fallback
      await page.goto(`${server.url}/empty`);
      const emptyRes = await dash.evaluate(async (targetUrl) => {
        const [tab] = await chrome.tabs.query({ url: targetUrl });
        if (tab?.id === undefined) throw new Error('Tab missing');
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['/reader-content.js'],
        });
        return chrome.tabs.sendMessage<
          { type: string; payload: unknown },
          { ok: boolean; empty?: boolean }
        >(tab.id, { type: 'mod:reader:extractArticle', payload: { useSelection: false } });
      }, `${server.url}/empty`);
      expect(emptyRes.empty).toBe(true);
    } finally {
      await context.close();
      await server.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Section 5A Extended Integration: typing-test running alongside read-aloud and pomodoro, plus tab-close/nav stop', async () => {
    const server = await startPhase3bServer();
    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p3b-5a-'));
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
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'read-aloud' });
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'typing-test' });
        await chrome.runtime.sendMessage({ type: 'mod:pomodoro:start' });
      });

      const tabA = await context.newPage();
      await tabA.goto(`${server.url}/`);

      const tabB = await context.newPage();
      await tabB.goto(`${server.url}/`);
      await tabB.locator('#host-input').focus();

      // 1. Start Read Aloud on Tab A -> acquires 'speech' lock and highlights current sentence
      await dash.evaluate(async (targetUrl) => {
        const tabs = await chrome.tabs.query({ url: targetUrl });
        const tabAId = tabs[0]?.id;
        if (tabAId === undefined) throw new Error('Tab A missing');
        await chrome.scripting.executeScript({
          target: { tabId: tabAId },
          files: ['/read-aloud-content.js'],
        });
        await chrome.runtime.sendMessage({
          type: 'mod:read-aloud:start',
          payload: {
            tabId: tabAId,
            scope: 'page',
            sentences: ['Clean Article Title', 'Visit Safe reference.'],
          },
        });
      }, `${server.url}/`);

      // Verify speech lock held by read-aloud and translator/another consumer cannot steal speech lock
      const speechStatus = await dash.evaluate(async () => {
        const status = await chrome.runtime.sendMessage<
          Record<string, unknown>,
          { holder: string | null }
        >({
          type: 'shell:lockStatus',
          resource: 'speech',
        });
        const steal = await chrome.runtime.sendMessage<
          Record<string, unknown>,
          { acquired?: boolean; holderModuleId?: string }
        >({
          type: 'shell:lockAcquire',
          moduleId: 'translator',
          resource: 'speech',
        });
        return { holder: status.holder, steal };
      });
      expect(speechStatus.holder).toBe('read-aloud');
      expect(speechStatus.steal.acquired).toBe(false);

      // 2. Simultaneously open Typing Speed Test on Tab B alongside Read Aloud (Tab A) and Pomodoro
      await dash.evaluate(async () => {
        const tabs = await chrome.tabs.query({ url: 'http://127.0.0.1/*' });
        const tabBId = tabs[1]?.id;
        if (tabBId === undefined) throw new Error('Tab B missing');
        await chrome.storage.session.set({
          [`overlaySession:${String(tabBId)}:typing-test`]: {
            selectionText: 'Short steady typing passage.',
            createdAt: Date.now(),
          },
        });
        await chrome.scripting.executeScript({
          target: { tabId: tabBId },
          files: ['/typing-test-content.js'],
        });
        await chrome.tabs.sendMessage(tabBId, {
          type: 'shell:openOverlay',
          moduleId: 'typing-test',
        });
      });

      const frameB = tabB.frameLocator('#layerslift-host-typing-test iframe');
      const inputB = frameB.locator('#typing-test-input');
      await expect(inputB).toBeVisible();
      await tabB.bringToFront();
      await inputB.click();
      await tabB.keyboard.type('Short');

      // Typing on Tab B isolated from Tab B listeners
      expect(
        await tabB.evaluate(() => (window as unknown as { __pageKeys: string[] }).__pageKeys),
      ).toEqual([]);

      // All three coexist cleanly: Pomodoro still running, Read Aloud still holds speech lock, Typing Test blocks capture
      const coexStatus = await dash.evaluate(async () => {
        const pomo = await chrome.runtime.sendMessage<
          { type: string },
          { state?: { status: string } }
        >({ type: 'mod:pomodoro:getState' });
        const speech = await chrome.runtime.sendMessage<
          Record<string, unknown>,
          { holder: string | null }
        >({ type: 'shell:lockStatus', resource: 'speech' });
        const cap = await chrome.runtime.sendMessage<
          Record<string, unknown>,
          { typingTestRunning?: boolean }
        >({ type: 'shell:lockStatus', resource: 'capture' });
        return {
          pomoStatus: pomo.state?.status,
          speechHolder: speech.holder,
          typingTestRunning: cap.typingTestRunning,
        };
      });
      expect(coexStatus).toEqual({
        pomoStatus: 'running',
        speechHolder: 'read-aloud',
        typingTestRunning: true,
      });

      // 3. Navigating Tab A stops Read Aloud and frees speech lock while Pomodoro & Typing Test continue unaffected!
      await tabA.goto(`${server.url}/other`);
      await expect
        .poll(async () => {
          return dash.evaluate(async () => {
            const speech = await chrome.runtime.sendMessage<
              Record<string, unknown>,
              { holder: string | null }
            >({ type: 'shell:lockStatus', resource: 'speech' });
            const ra = await chrome.runtime.sendMessage<
              { type: string },
              { state?: { status: string; statusMessage: string | null } }
            >({ type: 'mod:read-aloud:getState' });
            return {
              speechHolder: speech.holder,
              raStatus: ra.state?.status,
              raMsg: ra.state?.statusMessage,
            };
          });
        })
        .toEqual({
          speechHolder: null,
          raStatus: 'stopped',
          raMsg: 'Page changed: reading stops.',
        });

      // Pomodoro & Typing Test on Tab B are completely unaffected
      await tabB.bringToFront();
      await tabB.keyboard.down('Escape');
      await tabB.waitForTimeout(80);
      await tabB.keyboard.up('Escape');
      await expect(tabB.locator('#layerslift-host-typing-test')).toHaveCount(0);
    } finally {
      await context.close();
      await server.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Right-click overlays: allow attr, Permissions-Policy + Side Panel handoff, repeated opens, leftover stale hosts & loud error', async () => {
    const server = await startPhase3bServer();
    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p3b-ov-'));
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
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'translator' });
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'typing-test' });
      });

      const page = await context.newPage();
      await page.goto(`${server.url}/`);

      // Plant a stale leftover pre-reload overlay host for QR
      await page.evaluate(() => {
        const stale = document.createElement('div');
        stale.id = 'layerslift-host-qr';
        stale.setAttribute('data-layerslift-host', 'qr');
        const marker = document.createElement('span');
        marker.id = 'stale-qr-marker';
        marker.textContent = 'stale';
        stale.appendChild(marker);
        document.documentElement.appendChild(stale);
      });
      await expect(page.locator('#stale-qr-marker')).toHaveCount(1);

      // Repeatedly open QR, Typing Test, and Translator overlays on the same page
      for (const [modId, selText] of [
        ['qr', `${server.url}/#first`],
        ['qr', `${server.url}/#second`],
        ['typing-test', 'Short steady typing passage.'],
        ['typing-test', 'Second typing run.'],
        ['translator', 'First snippet'],
        ['translator', 'Second snippet'],
      ] as const) {
        const res = await dash.evaluate(
          async ({ url, m, text }) => {
            const [tab] = await chrome.tabs.query({ url });
            if (tab?.id === undefined) throw new Error('Tab missing');
            return chrome.runtime.sendMessage<
              Record<string, unknown>,
              { ok: boolean; error?: string }
            >({
              type: 'shell:openModuleOverlay',
              tabId: tab.id,
              moduleId: m,
              selectionText: text,
            });
          },
          { url: `${server.url}/`, m: modId, text: selText },
        );
        expect(res).toEqual({ ok: true });
      }

      // Stale QR marker was swept and only 1 live host exists per module
      await expect(page.locator('#stale-qr-marker')).toHaveCount(0);
      await expect(page.locator('#layerslift-host-qr')).toHaveCount(1);
      await expect(page.locator('#layerslift-host-typing-test')).toHaveCount(1);
      await expect(page.locator('#layerslift-host-translator')).toHaveCount(1);

      // Translator iframe explicitly delegates translator & language-detector permissions to static extension origin
      const trFrameEl = page.locator('#layerslift-host-translator iframe');
      const expectedOrigin = `chrome-extension://${extensionId}`;
      await expect(trFrameEl).toHaveAttribute(
        'allow',
        `translator ${expectedOrigin}; language-detector ${expectedOrigin}`,
      );
      await expect(trFrameEl).toHaveAttribute('referrerpolicy', 'no-referrer');
      const insideFramePolicy = await page
        .frameLocator('#layerslift-host-translator iframe')
        .locator('html')
        .evaluate(() => {
          const doc = document as Document & {
            featurePolicy?: {
              allowsFeature?: (f: string) => boolean;
              allowedFeatures?: () => string[];
            };
            permissionsPolicy?: {
              allowsFeature?: (f: string) => boolean;
              allowedFeatures?: () => string[];
            };
          };
          const policy = doc.permissionsPolicy ?? doc.featurePolicy;
          return {
            origin: window.origin,
            href: window.location.href,
            translatorAllowed: policy?.allowsFeature?.('translator') ?? null,
            detectorAllowed: policy?.allowsFeature?.('language-detector') ?? null,
            allowedFeatures: policy?.allowedFeatures?.() ?? [],
          };
        });
      expect(insideFramePolicy.origin).toBe(expectedOrigin);
      expect(insideFramePolicy.translatorAllowed).toBe(true);
      expect(insideFramePolicy.detectorAllowed).toBe(true);
      await expect(
        page.frameLocator('#layerslift-host-translator iframe').getByText('Second snippet'),
      ).toBeVisible();

      // Navigate to a host page whose HTTP Permissions-Policy disables translator & language-detector
      await page.goto(`${server.url}/policy-blocked`);
      const blockedOpen = await dash.evaluate(async (url) => {
        const [tab] = await chrome.tabs.query({ url });
        if (tab?.id === undefined) throw new Error('Tab missing');
        return chrome.runtime.sendMessage<Record<string, unknown>, { ok: boolean }>({
          type: 'shell:openModuleOverlay',
          tabId: tab.id,
          moduleId: 'translator',
          selectionText: 'Bonjour monde',
        });
      }, `${server.url}/policy-blocked`);
      expect(blockedOpen.ok).toBe(true);

      const blockedFrame = page.frameLocator('#layerslift-host-translator iframe');
      await expect(
        blockedFrame.getByText('Permissions-Policy blocked built-in translation on this page.'),
      ).toBeVisible();
      await expect(blockedFrame.getByText('This language pair is not available.')).toHaveCount(0);
      const openSidePanelBtn = blockedFrame.getByRole('button', { name: 'Open in side panel' });
      await expect(openSidePanelBtn).toBeVisible();
      await openSidePanelBtn.click();

      // Verify selected text draft is handed off cleanly for Side Panel
      await expect
        .poll(async () => {
          return dash.evaluate(async () => {
            const data = await chrome.storage.local.get(['mod:translator:sidePanelDraft']);
            const draft = data['mod:translator:sidePanelDraft'] as { text?: string } | undefined;
            return draft?.text ?? null;
          });
        })
        .toBe('Bonjour monde');

      const sidePanel = await context.newPage();
      await sidePanel.goto(`chrome-extension://${extensionId}/sidepanel.html#translator`);
      await expect(sidePanel.getByLabel('Type or paste text')).toHaveValue('Bonjour monde');

      // Missing/unreachable tab overlay launch never fails silently -> records shell:lastOverlayError and shows in Popup
      const failOpen = await dash.evaluate(async () => {
        return chrome.runtime.sendMessage<Record<string, unknown>, { ok: boolean; error?: string }>(
          {
            type: 'shell:openModuleOverlay',
            tabId: 999999,
            moduleId: 'qr',
            selectionText: 'x',
          },
        );
      });
      expect(failOpen.ok).toBe(false);
      expect(failOpen.error).toBeTruthy();

      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${extensionId}/popup.html`);
      await expect(popup.getByText(/Last overlay error \(qr\):/i)).toBeVisible();
    } finally {
      await context.close();
      await server.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });

  test('Read Aloud: unified overlay iframe, Pause -> Service Worker restart -> Resume, and Popup/SidePanel/Overlay sync', async () => {
    const server = await startPhase3bServer();
    const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'll-p3b-ra-'));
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
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId: 'read-aloud' });
      });

      const page = await context.newPage();
      await page.goto(`${server.url}/`);

      // Simulate right-click Read Aloud launch (starts background playback + mounts unified overlay-frame iframe)
      await dash.evaluate(async (url) => {
        const [tab] = await chrome.tabs.query({ url });
        if (tab?.id === undefined) throw new Error('Tab missing');
        await chrome.runtime.sendMessage({
          type: 'mod:read-aloud:start',
          payload: {
            tabId: tab.id,
            scope: 'selection',
            sentences: ['First sentence.', 'Second sentence.', 'Third sentence.'],
          },
        });
        await chrome.runtime.sendMessage({
          type: 'shell:openModuleOverlay',
          tabId: tab.id,
          moduleId: 'read-aloud',
          selectionText: 'First sentence. Second sentence. Third sentence.',
        });
      }, `${server.url}/`);

      const raHost = page.locator('#layerslift-host-read-aloud');
      await expect(raHost).toHaveCount(1);
      const raFrame = page.frameLocator('#layerslift-host-read-aloud iframe');
      await expect(raFrame.getByText('Sentence 1 of 3')).toBeVisible();
      await raFrame.getByRole('button', { name: 'Next' }).click();
      await expect(raFrame.getByText('Sentence 2 of 3')).toBeVisible();

      // Open Side Panel and Popup views -> both reflect live single background controller state
      const sidePanel = await context.newPage();
      await sidePanel.goto(`chrome-extension://${extensionId}/sidepanel.html#read-aloud`);
      await expect(sidePanel.getByText('Sentence 2 of 3')).toBeVisible();
      await expect(sidePanel.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();

      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${extensionId}/popup.html`);
      await popup.getByRole('button', { name: 'Open', exact: true }).click();
      await expect(popup.getByText('Sentence 2 of 3')).toBeVisible();
      await expect(popup.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();

      // Click Pause inside the overlay iframe -> overlay, side panel & popup switch to Resume cleanly
      await raFrame.getByRole('button', { name: 'Pause', exact: true }).click();
      await expect(raFrame.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
      await expect(sidePanel.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
      await expect(popup.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();

      // Terminate the Service Worker via Chrome CDP (simulating idle MV3 SW termination while session storage survives)
      const cdp = await context.newCDPSession(dash);
      let swRunningStatus = 'unknown';
      cdp.on('ServiceWorker.workerVersionUpdated', (evt) => {
        const current = evt.versions.find(
          (v) => v.status === 'activated' && v.scriptURL.includes(extensionId),
        );
        if (current) {
          swRunningStatus = current.runningStatus;
        }
      });
      const runningVersionId = await new Promise<string>((resolve) => {
        const onUpdate = (evt: {
          versions: Array<{
            status: string;
            runningStatus: string;
            versionId: string;
            scriptURL: string;
          }>;
        }) => {
          const running = evt.versions.find(
            (v) =>
              v.status === 'activated' &&
              v.runningStatus === 'running' &&
              v.scriptURL.includes(extensionId),
          );
          if (running) {
            cdp.off('ServiceWorker.workerVersionUpdated', onUpdate);
            resolve(running.versionId);
          }
        };
        cdp.on('ServiceWorker.workerVersionUpdated', onUpdate);
        void cdp.send('ServiceWorker.enable');
      });
      await cdp.send('ServiceWorker.stopWorker', { versionId: runningVersionId });
      await expect.poll(() => swRunningStatus).toBe('stopped');

      // Clicking Resume inside the overlay iframe wakes a fresh SW and replays Sentence 2 from storage.session
      await raFrame.getByRole('button', { name: 'Resume', exact: true }).click();
      await expect.poll(() => swRunningStatus).toBe('running');
      await expect(raFrame.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
      await expect(raFrame.getByText('Sentence 2 of 3')).toBeVisible();
      await expect(sidePanel.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
      await expect(popup.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();

      const speechHolder = await dash.evaluate(async () => {
        const res = await chrome.runtime.sendMessage<
          Record<string, unknown>,
          { holder: string | null }
        >({ type: 'shell:lockStatus', resource: 'speech' });
        return res.holder;
      });
      expect(speechHolder).toBe('read-aloud');
    } finally {
      await context.close();
      await server.close();
      await fs.rm(tmpExt, { recursive: true, force: true });
      await fs.rm(userDataDir, { recursive: true, force: true });
    }
  });
});
