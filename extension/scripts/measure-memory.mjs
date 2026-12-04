import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(__dirname, '..', '.output', 'chrome-mv3');

async function readCdpMetrics(client) {
  await client.send('Performance.enable');
  const [{ metrics }, domCounters, heap] = await Promise.all([
    client.send('Performance.getMetrics'),
    client.send('Memory.getDOMCounters'),
    client.send('Runtime.getHeapUsage'),
  ]);
  const map = new Map(metrics.map((m) => [m.name, m.value]));
  return {
    jsHeapUsedKb: Math.round((heap.usedSize / 1024) * 10) / 10,
    jsHeapTotalKb: Math.round((heap.totalSize / 1024) * 10) / 10,
    nodes: domCounters.nodes,
    documents: domCounters.documents,
    jsEventListeners: domCounters.jsEventListeners,
    layoutCount: map.get('LayoutCount') ?? 0,
  };
}

async function readWorkerHeap(context) {
  let [sw] = context.serviceWorkers();
  if (!sw) {
    sw = await context.waitForEvent('serviceworker', { timeout: 10_000 });
  }
  const browser = context.browser();
  if (!browser) {
    return { url: sw.url(), jsHeapUsedKb: null, jsHeapTotalKb: null };
  }
  const bCdp = await browser.newBrowserCDPSession();
  try {
    const { targetInfos } = await bCdp.send('Target.getTargets');
    const swTarget = targetInfos.find((t) => t.type === 'service_worker' && t.url === sw.url());
    if (!swTarget) {
      return { url: sw.url(), jsHeapUsedKb: null, jsHeapTotalKb: null };
    }
    const { sessionId } = await bCdp.send('Target.attachToTarget', {
      targetId: swTarget.targetId,
      flatten: true,
    });
    try {
      await bCdp.send('Runtime.enable', {}, sessionId);
      const heap = await bCdp.send('Runtime.getHeapUsage', {}, sessionId);
      return {
        url: sw.url(),
        jsHeapUsedKb: Math.round((heap.usedSize / 1024) * 10) / 10,
        jsHeapTotalKb: Math.round((heap.totalSize / 1024) * 10) / 10,
      };
    } catch {
      const mem = await sw.evaluate(() => {
        const perfMem = performance.memory;
        return perfMem ? { used: perfMem.usedJSHeapSize, total: perfMem.totalJSHeapSize } : null;
      });
      return {
        url: sw.url(),
        jsHeapUsedKb: mem ? Math.round((mem.used / 1024) * 10) / 10 : null,
        jsHeapTotalKb: mem ? Math.round((mem.total / 1024) * 10) / 10 : null,
      };
    }
  } finally {
    await bCdp.detach();
  }
}

async function main() {
  const manifestRaw = await fs.readFile(path.join(EXT_DIR, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    const paras = Array.from(
      { length: 16 },
      (_, idx) =>
        `<p>Paragraph ${String(idx + 1)}: Renewable grid batteries cut peak fuel costs by 35% during 2026.</p>`,
    ).join('\n');
    res.end(
      `<!doctype html><html><head><title>Memory Probe Page</title></head><body><main><article><h1>Solar Storage</h1>${paras}</article></main></body></html>`,
    );
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl =
    addr && typeof addr !== 'string' ? `http://127.0.0.1:${String(addr.port)}` : 'http://127.0.0.1';

  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'layerslift-mem-'));
  const tmpExt = await fs.mkdtemp(path.join(os.tmpdir(), 'layerslift-ext-'));
  await fs.cp(EXT_DIR, tmpExt, { recursive: true });
  const tmpManifest = { ...manifest, host_permissions: ['http://127.0.0.1/*'] };
  await fs.writeFile(
    path.join(tmpExt, 'manifest.json'),
    JSON.stringify(tmpManifest, null, 2),
    'utf8',
  );

  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${tmpExt}`, `--load-extension=${tmpExt}`],
  });

  try {
    const swBefore = await readWorkerHeap(context);
    const extensionId = new URL(swBefore.url).host;

    const dash = await context.newPage();
    await dash.goto(`chrome-extension://${extensionId}/dashboard.html`);
    const dashCdp = await context.newCDPSession(dash);

    const page = await context.newPage();
    await page.goto(`${baseUrl}/`);
    const pageCdp = await context.newCDPSession(page);

    const baseline = {
      serviceWorker: swBefore,
      dashboard: await readCdpMetrics(dashCdp),
      webPage: await readCdpMetrics(pageCdp),
    };

    // Add and enable all built modules listed in the registry state
    await dash.evaluate(async () => {
      const res = await chrome.runtime.sendMessage({ type: 'shell:getState' });
      const ids = Object.keys(res.state.modules);
      for (const moduleId of ids) {
        await chrome.runtime.sendMessage({ type: 'shell:addModule', moduleId });
      }
    });

    await dash.reload();
    await page.bringToFront();

    // Also open popup once while all modules are switched on
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    const popupCdp = await context.newCDPSession(popup);

    const active = {
      serviceWorker: await readWorkerHeap(context),
      dashboard: await readCdpMetrics(dashCdp),
      popup: await readCdpMetrics(popupCdp),
      webPage: await readCdpMetrics(pageCdp),
    };

    console.log(
      JSON.stringify(
        {
          extensionBuild: EXT_DIR,
          note: 'Measured via Playwright + Chrome DevTools Protocol (V8 JS heap & DOM counters; full OS process RSS requires Chrome Task Manager Shift+Esc).',
          baseline,
          allModulesOn: active,
        },
        null,
        2,
      ),
    );
  } finally {
    await context.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(userDataDir, { recursive: true, force: true });
    await fs.rm(tmpExt, { recursive: true, force: true });
  }
}

void main();
