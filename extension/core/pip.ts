/**
 * Document Picture-in-Picture and pinned-tab navigation helpers inside `/core`
 * so feature modules never import or call `chrome.*` APIs directly.
 */

interface DocumentPictureInPictureApi {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
  readonly window?: Window | null;
}

function getDocumentPipApi(): DocumentPictureInPictureApi | null {
  const candidate = (window as Window & { documentPictureInPicture?: DocumentPictureInPictureApi })
    .documentPictureInPicture;
  if (!candidate || typeof candidate.requestWindow !== 'function') {
    return null;
  }
  return candidate;
}

export function isDocumentPipSupported(): boolean {
  return getDocumentPipApi() !== null;
}

export function isPopoutTabMode(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  return new URLSearchParams(window.location.search).get('popout') === '1';
}

export function formatPipError(err: unknown): string {
  if (err instanceof Error) {
    return err.message ? `${err.name}: ${err.message}` : err.name;
  }
  return String(err);
}

export interface OpenPipOptions {
  width?: number;
  height?: number;
  title?: string;
}

/**
 * Copies loaded stylesheets and inline `<style>` tags from the opener document
 * into the Document Picture-in-Picture window so UI tokens render identically.
 */
function copyStylesToWindow(targetDoc: Document): void {
  const nodes = document.querySelectorAll('style, link[rel="stylesheet"]');
  for (const node of nodes) {
    if (node instanceof HTMLLinkElement && node.href) {
      const link = targetDoc.createElement('link');
      link.rel = 'stylesheet';
      link.href = node.href;
      targetDoc.head.appendChild(link);
    } else if (node instanceof HTMLStyleElement) {
      const style = targetDoc.createElement('style');
      style.textContent = node.textContent;
      targetDoc.head.appendChild(style);
    }
  }
}

/**
 * Requests a Document Picture-in-Picture window synchronously from a user click.
 * Callers must NOT `await` anything before calling this helper so transient user
 * activation stays intact.
 */
export async function openDocumentPipWindow(options: OpenPipOptions = {}): Promise<Window> {
  const api = getDocumentPipApi();
  if (!api) {
    const err = new Error('Document Picture-in-Picture API is not available in this browser.');
    err.name = 'NotSupportedError';
    throw err;
  }

  const pipWin = await api.requestWindow({
    width: options.width ?? 360,
    height: options.height ?? 420,
  });

  if (options.title) {
    pipWin.document.title = options.title;
  }
  pipWin.document.documentElement.className = document.documentElement.className;
  copyStylesToWindow(pipWin.document);
  pipWin.document.body.style.margin = '0';
  pipWin.document.body.style.background = 'var(--paper, #f5f5f0)';
  pipWin.document.body.style.color = 'var(--ink, #2f2a24)';
  pipWin.document.body.style.fontFamily =
    "var(--font-sans, system-ui, -apple-system, 'Segoe UI', sans-serif)";

  return pipWin;
}

/**
 * Opens an extension page in a pinned browser tab (e.g., `/sidepanel.html?popout=1#notes`).
 */
export async function openPinnedExtensionTab(path: string): Promise<void> {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  if (chromeGlobal) {
    await chromeGlobal.tabs.create({
      url: chromeGlobal.runtime.getURL(normalized),
      pinned: true,
    });
    return;
  }
  window.open(normalized, '_blank', 'noopener');
}

export async function getCurrentWindowId(): Promise<number | undefined> {
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  try {
    if (chromeGlobal?.windows.getCurrent) {
      const win = await chromeGlobal.windows.getCurrent();
      return typeof win.id === 'number' ? win.id : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export const PENDING_SIDEPANEL_MODULE_KEY = 'shell:pendingSidePanelModule';

export async function setPendingSidePanelModule(moduleId: string): Promise<void> {
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  if (!chromeGlobal?.storage.local) return;
  try {
    await chromeGlobal.storage.local.set({
      [PENDING_SIDEPANEL_MODULE_KEY]: { moduleId, createdAt: Date.now() },
    });
  } catch {
    // Ignore storage errors when panel handoff cannot persist
  }
}

export async function openSidePanelSync(windowId: number | undefined): Promise<boolean> {
  if (typeof windowId !== 'number') return false;
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  try {
    if (chromeGlobal?.sidePanel.open) {
      await chromeGlobal.sidePanel.open({ windowId });
      return true;
    }
  } catch {
    return false;
  }
  return false;
}
