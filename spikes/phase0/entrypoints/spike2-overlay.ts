import { CleanupScope } from '../src/shared/cleanup';
import { isBackgroundRequest } from '../src/shared/messages';
import { computeOverlayPosition, type OverlayRect } from '../src/shared/rect';

const HOST_ID = 'layerslift-spike2-host';
const OVERLAY_WIDTH = 360;
const OVERLAY_HEIGHT = 220;

interface GlobalMountState {
  close?: () => void;
}

const stateSymbol = Symbol.for('layerslift.spike2.mountState');

function getSelectionRect(): OverlayRect {
  const selection = window.getSelection();
  if (selection && selection.rangeCount > 0) {
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      };
    }
  }
  return {
    left: Math.max(16, (window.innerWidth - OVERLAY_WIDTH) / 2),
    top: Math.max(16, (window.innerHeight - OVERLAY_HEIGHT) / 2),
    width: 100,
    height: 24,
  };
}

function teardownExisting(): void {
  const holder = globalThis as unknown as Record<symbol, GlobalMountState | undefined>;
  holder[stateSymbol]?.close?.();
  document.getElementById(HOST_ID)?.remove();
}

function mountOverlay(): void {
  teardownExisting();

  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const scope = new CleanupScope();

  const rect = getSelectionRect();
  const pos = computeOverlayPosition(
    rect,
    { width: OVERLAY_WIDTH, height: OVERLAY_HEIGHT },
    { width: window.innerWidth, height: window.innerHeight },
  );

  const host = scope.trackNode(document.createElement('div'));
  host.id = HOST_ID;
  host.setAttribute('data-layerslift-host', 'spike2');
  host.setAttribute('data-placement', pos.placement);
  Object.assign(host.style, {
    position: 'fixed',
    left: `${String(pos.left)}px`,
    top: `${String(pos.top)}px`,
    width: `${String(OVERLAY_WIDTH)}px`,
    height: `${String(OVERLAY_HEIGHT)}px`,
    zIndex: '2147483647',
  });

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    .frame-wrap {
      width: 100%;
      height: 100%;
      border-radius: 12px;
      border: 1px solid #8F755C;
      background: #FDFCF9;
      box-shadow: 0 8px 24px rgba(47, 42, 36, 0.18);
      overflow: hidden;
      box-sizing: border-box;
    }
    iframe {
      width: 100%;
      height: 100%;
      border: 0;
      display: block;
    }
  `;

  const wrap = document.createElement('div');
  wrap.className = 'frame-wrap';

  const iframe = document.createElement('iframe');
  iframe.src = chrome.runtime.getURL('/spike-frame.html');
  iframe.title = 'LayersLift Spike 2 Isolated Frame';

  wrap.appendChild(iframe);
  shadow.append(style, wrap);
  document.documentElement.appendChild(host);

  const closeOverlay = (): void => {
    scope.dispose();
    if (previousFocus && previousFocus.isConnected) {
      previousFocus.focus();
    }
  };

  const holder = globalThis as unknown as Record<symbol, GlobalMountState | undefined>;
  holder[stateSymbol] = { close: closeOverlay };

  window.addEventListener(
    'keydown',
    (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeOverlay();
      }
    },
    { signal: scope.signal, capture: true },
  );
}

const listenerFlag = Symbol.for('layerslift.spike2.listenerRegistered');

export default defineUnlistedScript(() => {
  const holder = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (holder[listenerFlag]) {
    return;
  }
  holder[listenerFlag] = true;

  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || !isBackgroundRequest(message)) {
      return false;
    }
    if (message.type === 'SPIKE2_MOUNT') {
      mountOverlay();
      sendResponse({ mounted: true });
    } else if (message.type === 'SPIKE2_CLOSE') {
      const stateHolder = globalThis as unknown as Record<symbol, GlobalMountState | undefined>;
      stateHolder[stateSymbol]?.close?.();
      sendResponse({ closed: true });
    }
    return false;
  });
});
