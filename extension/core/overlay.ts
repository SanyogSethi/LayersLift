import { CleanupScope } from './cleanup';
import { sharedLocks } from './locks';

export interface OverlayRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

export interface OverlayPosition {
  left: number;
  top: number;
  placement: 'below' | 'above';
}

const GAP_PX = 8;
const EDGE_MARGIN_PX = 8;
export const HOST_ATTR = 'data-layerslift-host';

export function computeOverlayPosition(
  selectionRect: OverlayRect,
  overlaySize: { width: number; height: number },
  viewport: ViewportSize,
): OverlayPosition {
  const maxLeft = Math.max(EDGE_MARGIN_PX, viewport.width - overlaySize.width - EDGE_MARGIN_PX);
  const left = Math.min(Math.max(EDGE_MARGIN_PX, selectionRect.left), maxLeft);

  const selectionBottom = selectionRect.top + selectionRect.height;
  const spaceBelow = viewport.height - selectionBottom - EDGE_MARGIN_PX;
  const spaceAbove = selectionRect.top - EDGE_MARGIN_PX;

  let placement: 'below' | 'above' = 'below';
  let top = selectionBottom + GAP_PX;

  if (spaceBelow < overlaySize.height + GAP_PX && spaceAbove > spaceBelow) {
    placement = 'above';
    top = selectionRect.top - overlaySize.height - GAP_PX;
  }

  const maxTop = Math.max(EDGE_MARGIN_PX, viewport.height - overlaySize.height - EDGE_MARGIN_PX);
  top = Math.min(Math.max(EDGE_MARGIN_PX, top), maxTop);

  return { left: Math.round(left), top: Math.round(top), placement };
}

export function overlayHostId(moduleId: string): string {
  return `layerslift-host-${moduleId}`;
}

export function isInsideLayersLiftHost(node: Node | null): boolean {
  if (!node) {
    return false;
  }
  const el = node instanceof Element ? node : node.parentElement;
  return el?.closest(`[${HOST_ATTR}]`) !== null;
}

export interface MountedOverlayHandle {
  host: HTMLDivElement;
  shadow: ShadowRoot;
  scope: CleanupScope;
  close: () => void;
}

const ACTIVE_OVERLAYS_SYM = Symbol.for('layerslift.activeOverlays');
const OVERLAY_STACK_SYM = Symbol.for('layerslift.overlayStack');
const globalOverlayState = globalThis as unknown as Record<symbol, unknown>;

const activeOverlays: Map<string, MountedOverlayHandle> =
  (globalOverlayState[ACTIVE_OVERLAYS_SYM] as Map<string, MountedOverlayHandle> | undefined) ??
  (() => {
    const map = new Map<string, MountedOverlayHandle>();
    globalOverlayState[ACTIVE_OVERLAYS_SYM] = map;
    return map;
  })();

const overlayStack: string[] =
  (globalOverlayState[OVERLAY_STACK_SYM] as string[] | undefined) ??
  (() => {
    const stack: string[] = [];
    globalOverlayState[OVERLAY_STACK_SYM] = stack;
    return stack;
  })();

export function getMountedOverlayIds(): string[] {
  return [...overlayStack];
}

export function unmountModuleOverlay(moduleId: string): void {
  activeOverlays.get(moduleId)?.close();
  // Remove stale orphaned hosts left behind in an already-open tab before extension reload
  const staleNodes = document.querySelectorAll(
    `#${CSS.escape(overlayHostId(moduleId))}, [${HOST_ATTR}="${CSS.escape(moduleId)}"]`,
  );
  for (const node of staleNodes) {
    node.remove();
  }
}

export function unmountAllOverlays(): void {
  for (const handle of [...activeOverlays.values()]) {
    handle.close();
  }
}

export function setAllOverlayHostsHidden(hidden: boolean): void {
  const hosts = document.querySelectorAll<HTMLElement>(`[${HOST_ATTR}]`);
  for (const host of hosts) {
    host.style.visibility = hidden ? 'hidden' : 'visible';
  }
}

export function bindOverlayEscapeHandler(options: {
  target: EventTarget;
  signal: AbortSignal;
  onClose: () => void;
  shouldHandle?: () => boolean;
}): void {
  let pendingEscapeClose = false;
  const shouldHandle = options.shouldHandle ?? (() => true);

  options.target.addEventListener(
    'keydown',
    (rawEvent) => {
      const event = rawEvent as KeyboardEvent;
      if (event.key !== 'Escape' || !shouldHandle()) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      pendingEscapeClose = true;
    },
    { signal: options.signal, capture: true },
  );

  options.target.addEventListener(
    'keyup',
    (rawEvent) => {
      const event = rawEvent as KeyboardEvent;
      if (event.key !== 'Escape' || !pendingEscapeClose) {
        return;
      }
      pendingEscapeClose = false;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      options.onClose();
    },
    { signal: options.signal, capture: true },
  );

  options.target.addEventListener(
    'blur',
    () => {
      pendingEscapeClose = false;
    },
    { signal: options.signal },
  );
}

/**
 * Shared Shadow DOM overlay host (one host per module per tab, created on open,
 * removed on close, AbortController cleanup, viewport clamping, Esc close, focus restore).
 */
export function mountModuleOverlay(options: {
  moduleId: string;
  width?: number;
  height?: number;
  selectionRect?: OverlayRect;
  frameSrc?: string;
  frameTitle?: string;
  onRenderContent?: (shadow: ShadowRoot, scope: CleanupScope, close: () => void) => void;
}): MountedOverlayHandle {
  unmountModuleOverlay(options.moduleId);

  const requestedWidth = options.width ?? 380;
  const requestedHeight = options.height ?? 260;
  const width = Math.min(requestedWidth, Math.max(240, window.innerWidth - 16));
  const height = Math.min(requestedHeight, Math.max(180, window.innerHeight - 16));
  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const scope = new CleanupScope();

  const rect = options.selectionRect ?? {
    left: Math.max(16, (window.innerWidth - width) / 2),
    top: Math.max(16, (window.innerHeight - height) / 2),
    width: 120,
    height: 24,
  };
  const pos = computeOverlayPosition(
    rect,
    { width, height },
    { width: window.innerWidth, height: window.innerHeight },
  );

  overlayStack.push(options.moduleId);
  const zIndex = 2147483640 + overlayStack.length;

  const host = scope.trackNode(document.createElement('div'));
  host.id = overlayHostId(options.moduleId);
  host.setAttribute(HOST_ATTR, options.moduleId);
  host.setAttribute('data-placement', pos.placement);
  Object.assign(host.style, {
    position: 'fixed',
    left: `${String(pos.left)}px`,
    top: `${String(pos.top)}px`,
    width: `${String(width)}px`,
    height: `${String(height)}px`,
    zIndex: String(zIndex),
  });

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    .ll-overlay-shell {
      width: 100%;
      height: 100%;
      border-radius: 12px;
      border: 1px solid #8F755C;
      background: #FDFCF9;
      color: #2F2A24;
      box-shadow: 0 8px 24px rgba(47, 42, 36, 0.18);
      overflow: hidden;
      box-sizing: border-box;
      font-family: system-ui, sans-serif;
    }
    iframe {
      width: 100%;
      height: 100%;
      border: 0;
      display: block;
    }
  `;
  shadow.appendChild(style);

  const close = (): void => {
    activeOverlays.delete(options.moduleId);
    const stackIdx = overlayStack.lastIndexOf(options.moduleId);
    if (stackIdx !== -1) {
      overlayStack.splice(stackIdx, 1);
    }
    sharedLocks.release('keyboard-focus', options.moduleId);
    const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
    if (chromeGlobal?.runtime.sendMessage) {
      void chromeGlobal.runtime
        .sendMessage({
          type: 'shell:lockRelease',
          moduleId: options.moduleId,
          resource: 'keyboard-focus',
        })
        .catch(() => undefined);
    }
    scope.dispose();

    const nextTop = overlayStack[overlayStack.length - 1];
    if (nextTop) {
      sharedLocks.acquire('keyboard-focus', nextTop);
      if (chromeGlobal?.runtime.sendMessage) {
        void chromeGlobal.runtime
          .sendMessage({
            type: 'shell:lockAcquire',
            moduleId: nextTop,
            resource: 'keyboard-focus',
          })
          .catch(() => undefined);
      }
      const nextHandle = activeOverlays.get(nextTop);
      const nextFrame = nextHandle?.shadow.querySelector('iframe');
      if (nextFrame instanceof HTMLIFrameElement) {
        nextFrame.focus();
      }
      return;
    }

    if (previousFocus && previousFocus.isConnected) {
      previousFocus.focus();
    }
  };

  let mountedIframe: HTMLIFrameElement | null = null;
  if (options.frameSrc) {
    const wrap = document.createElement('div');
    wrap.className = 'll-overlay-shell';
    const iframe = document.createElement('iframe');
    const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
    const allowOrigin = chromeGlobal?.runtime.id
      ? `chrome-extension://${chromeGlobal.runtime.id}`
      : "'src'";
    iframe.src = options.frameSrc;
    iframe.title = options.frameTitle ?? 'LayersLift Module Overlay';
    iframe.allow = `translator ${allowOrigin}; language-detector ${allowOrigin}`;
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.tabIndex = -1;
    wrap.appendChild(iframe);
    shadow.appendChild(wrap);
    mountedIframe = iframe;
  } else if (options.onRenderContent) {
    options.onRenderContent(shadow, scope, close);
  }

  document.documentElement.appendChild(host);
  if (mountedIframe) {
    mountedIframe.focus();
  } else {
    const focusTarget = shadow.querySelector<HTMLElement>(
      '[data-ll-autofocus], button, [tabindex]',
    );
    focusTarget?.focus();
  }
  sharedLocks.acquire('keyboard-focus', options.moduleId);
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  if (chromeGlobal?.runtime.sendMessage) {
    void chromeGlobal.runtime
      .sendMessage({
        type: 'shell:lockAcquire',
        moduleId: options.moduleId,
        resource: 'keyboard-focus',
      })
      .catch(() => undefined);
  }

  if (!mountedIframe) {
    bindOverlayEscapeHandler({
      target: window,
      signal: scope.signal,
      onClose: close,
      shouldHandle: () =>
        overlayStack[overlayStack.length - 1] === options.moduleId &&
        sharedLocks.getHolder('keyboard-focus') === options.moduleId &&
        (shadow.activeElement !== null || document.activeElement === host),
    });
  }

  const handle: MountedOverlayHandle = { host, shadow, scope, close };
  activeOverlays.set(options.moduleId, handle);
  return handle;
}

export interface ModuleOverlayScriptOptions {
  frameTitle: string;
  width?: number;
  height?: number;
  includeTestMarkers?: boolean;
  trackTypingTestLock?: boolean;
  onCleanup?: () => void;
}

/**
 * Shared content-script harness for overlay modules (verification modules & typing-test).
 * Uses Shadow DOM + extension-origin iframe and cleans up everything in CleanupScope on disable.
 */
export function registerModuleOverlayContentScript(
  moduleId: string,
  options: ModuleOverlayScriptOptions,
): void {
  const listenerFlag = Symbol.for(`layerslift.testContentListener.${moduleId}`);
  const holder = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (holder[listenerFlag]) {
    return;
  }
  holder[listenerFlag] = true;

  let activeScope: CleanupScope | null = null;
  let csRevokedCount = 0;

  const disposeModuleArtifacts = (): boolean => {
    const failTarget = document.documentElement.getAttribute('data-layerslift-fail-cleanup');
    if (failTarget === moduleId) {
      return false;
    }
    unmountModuleOverlay(moduleId);
    options.onCleanup?.();
    activeScope?.dispose();
    activeScope = null;
    if (options.trackTypingTestLock) {
      void chrome.runtime
        .sendMessage({
          type: 'shell:setTypingTestRunning',
          moduleId,
          running: false,
        })
        .catch(() => undefined);
    }
    return true;
  };

  chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || typeof raw !== 'object' || raw === null) {
      return false;
    }
    const msg = raw as {
      type?: string;
      moduleId?: string;
      resource?: string;
      running?: boolean;
      hidden?: boolean;
      allowDuringTypingTest?: boolean;
      topOffset?: number;
      leftOffset?: number;
    };

    if (msg.type === 'shell:setOverlaysHidden' && typeof msg.hidden === 'boolean') {
      setAllOverlayHostsHidden(msg.hidden);
      sendResponse({ ok: true });
      return false;
    }

    if (options.includeTestMarkers && msg.type === `mod:${moduleId}:probeCaptureHide`) {
      void (async () => {
        const acq = await chrome.runtime.sendMessage<
          Record<string, unknown>,
          { ok?: boolean; acquired?: boolean; typingTestRunning?: boolean }
        >({
          type: 'shell:lockAcquire',
          moduleId,
          resource: 'capture',
          queued: true,
          ...(msg.allowDuringTypingTest !== undefined
            ? { allowDuringTypingTest: msg.allowDuringTypingTest }
            : {}),
        });
        if (!acq.acquired) {
          sendResponse({
            ok: false,
            error: acq.typingTestRunning
              ? 'Capture cancelled because a typing test is running.'
              : 'Capture lock unavailable.',
          });
          return;
        }
        try {
          setAllOverlayHostsHidden(true);
          const hostsDuring = [...document.querySelectorAll<HTMLElement>(`[${HOST_ATTR}]`)];
          const during = hostsDuring.map((h) => ({
            id: h.id,
            visibility: h.style.visibility,
          }));
          setAllOverlayHostsHidden(false);
          const hostsAfter = [...document.querySelectorAll<HTMLElement>(`[${HOST_ATTR}]`)];
          const after = hostsAfter.map((h) => ({
            id: h.id,
            visibility: h.style.visibility,
          }));
          sendResponse({ ok: true, during, after });
        } finally {
          await chrome.runtime.sendMessage({
            type: 'shell:lockRelease',
            moduleId,
            resource: 'capture',
          });
        }
      })();
      return true;
    }

    if (
      options.includeTestMarkers &&
      msg.type === `mod:${moduleId}:csAcquireLock` &&
      typeof msg.resource === 'string'
    ) {
      void chrome.runtime
        .sendMessage({
          type: 'shell:lockAcquire',
          moduleId,
          resource: msg.resource,
          ...(msg.allowDuringTypingTest !== undefined
            ? { allowDuringTypingTest: msg.allowDuringTypingTest }
            : {}),
        })
        .then((res) => {
          sendResponse(res);
        });
      return true;
    }

    if (
      options.includeTestMarkers &&
      msg.type === `mod:${moduleId}:csReleaseLock` &&
      typeof msg.resource === 'string'
    ) {
      void chrome.runtime
        .sendMessage({
          type: 'shell:lockRelease',
          moduleId,
          resource: msg.resource,
        })
        .then((res) => {
          sendResponse(res);
        });
      return true;
    }

    if (
      options.includeTestMarkers &&
      msg.type === `mod:${moduleId}:csSetTypingTest` &&
      typeof msg.running === 'boolean'
    ) {
      void chrome.runtime
        .sendMessage({
          type: 'shell:setTypingTestRunning',
          moduleId,
          running: msg.running,
        })
        .then((res) => {
          sendResponse(res);
        });
      return true;
    }

    if (options.includeTestMarkers && msg.type === `mod:${moduleId}:csGetRevokedCount`) {
      sendResponse({ ok: true, count: csRevokedCount });
      return false;
    }

    if (msg.moduleId !== moduleId) {
      return false;
    }

    if (msg.type === 'shell:lockRevoked') {
      csRevokedCount += 1;
      return false;
    }

    if (msg.type === 'shell:overlayPing') {
      sendResponse({ ok: true, ready: true, moduleId });
      return false;
    }

    if (msg.type === 'shell:openOverlay') {
      disposeModuleArtifacts();
      const scope = new CleanupScope();
      activeScope = scope;

      if (options.includeTestMarkers) {
        const styleEl = scope.trackNode(document.createElement('style'));
        styleEl.setAttribute('data-layerslift-mod-style', moduleId);
        styleEl.textContent = `[data-layerslift-mod-marker="${moduleId}"] { outline: 2px solid #5D866C; }`;
        document.head.appendChild(styleEl);

        const markerEl = scope.trackNode(document.createElement('div'));
        markerEl.setAttribute('data-layerslift-mod-marker', moduleId);
        document.documentElement.setAttribute(`data-ll-ping-${moduleId}`, '0');
        markerEl.textContent = `${moduleId} active`;
        document.body.appendChild(markerEl);

        window.addEventListener(
          `layerslift:ping:${moduleId}`,
          () => {
            const attr = `data-ll-ping-${moduleId}`;
            const next = Number(document.documentElement.getAttribute(attr) ?? '0') + 1;
            document.documentElement.setAttribute(attr, String(next));
          },
          { signal: scope.signal },
        );
      }

      const selection = window.getSelection();
      const rect =
        selection && selection.rangeCount > 0
          ? selection.getRangeAt(0).getBoundingClientRect()
          : undefined;

      const overlayWidth = options.width ?? 360;
      const overlayHeight = options.height ?? 220;
      const baseRect =
        rect && (rect.width > 0 || rect.height > 0)
          ? {
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
            }
          : {
              left: Math.max(16, (window.innerWidth - overlayWidth) / 2),
              top: Math.max(16, (window.innerHeight - overlayHeight) / 2),
              width: 120,
              height: 24,
            };

      const handle = mountModuleOverlay({
        moduleId,
        width: overlayWidth,
        height: overlayHeight,
        selectionRect: {
          left: baseRect.left + (msg.leftOffset ?? 0),
          top: baseRect.top + (msg.topOffset ?? 0),
          width: baseRect.width,
          height: baseRect.height,
        },
        frameSrc: chrome.runtime.getURL(`/overlay-frame.html?moduleId=${moduleId}`),
        frameTitle: options.frameTitle,
      });

      if (options.trackTypingTestLock) {
        handle.scope.onCleanup(() => {
          void chrome.runtime
            .sendMessage({
              type: 'shell:setTypingTestRunning',
              moduleId,
              running: false,
            })
            .catch(() => undefined);
        });
      }

      sendResponse({ mounted: true });
    } else if (msg.type === 'shell:closeOverlay') {
      unmountModuleOverlay(moduleId);
      sendResponse({ closed: true });
    } else if (msg.type === 'shell:cleanupModule') {
      const cleaned = disposeModuleArtifacts();
      sendResponse({ cleaned });
    }
    return false;
  });
}

export function registerOverlayTestContentScript(moduleId: string, frameTitle: string): void {
  registerModuleOverlayContentScript(moduleId, {
    frameTitle,
    width: 360,
    height: 220,
    includeTestMarkers: true,
    trackTypingTestLock: false,
  });
}
