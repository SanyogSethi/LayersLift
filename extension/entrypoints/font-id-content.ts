import { CleanupScope } from '../core/cleanup';
import { sharedLocks } from '../core/locks';
import { HOST_ATTR } from '../core/overlay';
import {
  cssColorToHex,
  normalizeLineHeight,
  parseFontStack,
  type InspectedFontInfo,
  type PageFontSummary,
} from '../modules/font-id/model';

const BANNER_HOST_ID = 'layerslift-host-font-id';

function readElementFontInfo(el: HTMLElement): InspectedFontInfo {
  const cs = getComputedStyle(el);
  const { likelyPrimary } = parseFontStack(cs.fontFamily);
  return {
    fontStack: cs.fontFamily || 'system-ui',
    likelyFamily: likelyPrimary,
    fontSize: cs.fontSize || '16px',
    fontWeight: cs.fontWeight || '400',
    lineHeight: normalizeLineHeight(cs.lineHeight, cs.fontSize),
    colourHex: cssColorToHex(cs.color),
    tagName: el.tagName.toLowerCase(),
  };
}

function scanVisiblePageFonts(): { summary: PageFontSummary; sample: InspectedFontInfo } {
  const headings = new Set<string>();
  const body = new Set<string>();
  const code = new Set<string>();

  const collect = (selector: string, bucket: Set<string>): void => {
    const els = document.querySelectorAll(selector);
    let inspectedCount = 0;
    for (const node of els) {
      if (!(node instanceof HTMLElement)) continue;
      if (node.closest(`[${HOST_ATTR}]`)) continue;
      if (!node.textContent || !node.textContent.trim()) continue;
      const { likelyPrimary } = parseFontStack(getComputedStyle(node).fontFamily);
      if (likelyPrimary) {
        bucket.add(likelyPrimary);
      }
      inspectedCount += 1;
      if (inspectedCount >= 40) break;
    }
  };

  collect('h1, h2, h3, h4, h5, h6', headings);
  collect('p, li, article, main, blockquote', body);
  collect('pre, code, kbd, samp', code);

  if (body.size === 0) {
    const cs = getComputedStyle(document.body);
    body.add(parseFontStack(cs.fontFamily).likelyPrimary);
  }

  return {
    summary: {
      headings: [...headings].slice(0, 6),
      body: [...body].slice(0, 6),
      code: [...code].slice(0, 6),
    },
    sample: readElementFontInfo(document.body),
  };
}

export default defineUnlistedScript(() => {
  const globalKey = Symbol.for('layerslift.contentRegistered.font-id');
  const g = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (g[globalKey]) {
    return;
  }
  g[globalKey] = true;

  let pickScope: CleanupScope | null = null;
  let lastHighlightedEl: HTMLElement | null = null;
  let prevOutline = '';

  const clearHighlight = (): void => {
    if (lastHighlightedEl && lastHighlightedEl.isConnected) {
      lastHighlightedEl.style.outline = prevOutline;
    }
    lastHighlightedEl = null;
    prevOutline = '';
  };

  const stopPickMode = (): void => {
    clearHighlight();
    pickScope?.dispose();
    pickScope = null;
    sharedLocks.release('pick-mode', 'font-id');
    void chrome.runtime
      .sendMessage({ type: 'shell:lockRelease', moduleId: 'font-id', resource: 'pick-mode' })
      .catch(() => undefined);
  };

  const startPickMode = (): void => {
    stopPickMode();
    const scope = new CleanupScope();
    pickScope = scope;

    const host = scope.trackNode(document.createElement('div'));
    host.id = BANNER_HOST_ID;
    host.setAttribute(HOST_ATTR, 'font-id');
    Object.assign(host.style, {
      position: 'fixed',
      top: '0',
      left: '0',
      width: '0',
      height: '0',
      overflow: 'visible',
      pointerEvents: 'none',
      zIndex: '2147483645',
    });

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .ll-font-banner {
        position: fixed;
        top: 10px;
        right: 12px;
        background: #2F2A24;
        color: #FDFCF9;
        padding: 8px 14px;
        border-radius: 8px;
        font-family: system-ui, sans-serif;
        font-size: 13px;
        font-weight: 500;
        box-shadow: 0 4px 16px rgba(0,0,0,0.24);
        pointer-events: auto;
        display: flex;
        gap: 10px;
        align-items: center;
      }
      .ll-font-tooltip {
        position: fixed;
        background: #FDFCF9;
        color: #2F2A24;
        border: 1.5px solid #5D866C;
        border-radius: 8px;
        padding: 8px 10px;
        font-family: system-ui, sans-serif;
        font-size: 12px;
        box-shadow: 0 4px 12px rgba(47, 42, 36, 0.16);
        max-width: 280px;
        pointer-events: none;
        display: none;
      }
      .ll-font-exit {
        background: #5D866C;
        color: #FFFFFF;
        border: 0;
        border-radius: 6px;
        padding: 4px 10px;
        cursor: pointer;
        font-size: 12px;
      }
    `;
    shadow.appendChild(style);

    const banner = document.createElement('div');
    banner.className = 'll-font-banner';
    const bannerText = document.createElement('span');
    bannerText.textContent = 'Hover over text. Click to lock. Esc exits.';
    const exitBtn = document.createElement('button');
    exitBtn.className = 'll-font-exit';
    exitBtn.type = 'button';
    exitBtn.textContent = 'Esc';
    exitBtn.addEventListener(
      'click',
      () => {
        stopPickMode();
      },
      { signal: scope.signal },
    );
    banner.append(bannerText, exitBtn);
    shadow.appendChild(banner);

    const tooltip = document.createElement('div');
    tooltip.className = 'll-font-tooltip';
    const tooltipFamily = document.createElement('div');
    tooltipFamily.style.fontWeight = '700';
    const tooltipMetrics = document.createElement('div');
    tooltipMetrics.style.color = '#5C5246';
    tooltip.append(tooltipFamily, tooltipMetrics);
    shadow.appendChild(tooltip);

    document.documentElement.appendChild(host);

    const updateTooltip = (el: HTMLElement, x: number, y: number): InspectedFontInfo => {
      const info = readElementFontInfo(el);
      tooltipFamily.textContent = info.likelyFamily;
      tooltipMetrics.textContent = `${info.fontSize} · ${info.fontWeight} · line height ${info.lineHeight}`;
      tooltip.style.display = 'block';
      const maxX = Math.max(8, window.innerWidth - 290);
      const maxY = Math.max(8, window.innerHeight - 64);
      tooltip.style.left = `${String(Math.min(maxX, x + 14))}px`;
      tooltip.style.top = `${String(Math.min(maxY, y + 18))}px`;
      return info;
    };

    document.addEventListener(
      'mousemove',
      (e) => {
        const target = e.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.closest(`[${HOST_ATTR}]`)) return;

        if (lastHighlightedEl !== target) {
          clearHighlight();
          lastHighlightedEl = target;
          prevOutline = target.style.outline;
          target.style.outline = '2px dashed #5D866C';
        }
        updateTooltip(target, e.clientX, e.clientY);
      },
      { capture: true, signal: scope.signal },
    );

    document.addEventListener(
      'click',
      (e) => {
        const target = e.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.closest(`[${HOST_ATTR}]`)) return;

        e.preventDefault();
        e.stopPropagation();
        const info = readElementFontInfo(target);
        void chrome.storage.local.set({ 'mod:font-id:lastInspected': info });
        bannerText.textContent = `Locked: ${info.likelyFamily} (${info.fontSize} · ${info.fontWeight})`;
        stopPickMode();
      },
      { capture: true, signal: scope.signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      { capture: true, signal: scope.signal },
    );

    window.addEventListener(
      'keyup',
      (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          stopPickMode();
        }
      },
      { capture: true, signal: scope.signal },
    );

    sharedLocks.acquire('pick-mode', 'font-id', () => {
      stopPickMode();
    });
  };

  chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || typeof raw !== 'object' || raw === null) {
      return false;
    }
    const msg = raw as { type?: unknown; moduleId?: unknown };

    if (msg.type === 'shell:cleanupModule' && msg.moduleId === 'font-id') {
      stopPickMode();
      sendResponse({ ok: true, cleaned: true });
      return false;
    }

    if (msg.type === 'shell:lockRevoked' && msg.moduleId === 'font-id') {
      stopPickMode();
      return false;
    }

    if (msg.type === 'mod:font-id:startPick') {
      startPickMode();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'mod:font-id:stopPick') {
      stopPickMode();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'mod:font-id:getPickState') {
      sendResponse({ ok: true, picking: pickScope !== null });
      return false;
    }

    if (msg.type === 'mod:font-id:scanPage') {
      const scanned = scanVisiblePageFonts();
      void chrome.storage.local.set({ 'mod:font-id:lastInspected': scanned.sample });
      sendResponse({
        ok: true,
        summary: scanned.summary,
        inspectedSample: scanned.sample,
      });
      return false;
    }

    return false;
  });
});
