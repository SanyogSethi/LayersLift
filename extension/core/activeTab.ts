import { isRestrictedUrl, MISSING_ACTIVE_TAB_MESSAGE, RESTRICTED_PAGE_MESSAGE } from './restricted';

export interface InjectResult {
  ok: boolean;
  accessError: boolean;
  message?: string;
}

/**
 * Injects a module's unlisted content script into an active tab inside `/core`
 * so modules never call `chrome.scripting` directly. Returns explicit user-facing
 * errors when the page is restricted or lacks `activeTab` access.
 */
export async function injectModuleContentScript(
  tabId: number | undefined,
  tabUrl: string | undefined,
  scriptFile: string,
): Promise<InjectResult> {
  if (tabId === undefined) {
    return { ok: false, accessError: true, message: MISSING_ACTIVE_TAB_MESSAGE };
  }
  if (isRestrictedUrl(tabUrl)) {
    return { ok: false, accessError: true, message: RESTRICTED_PAGE_MESSAGE };
  }

  const normalized = scriptFile.startsWith('/') ? scriptFile : `/${scriptFile}`;
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  if (!chromeGlobal?.scripting) {
    return { ok: false, accessError: true, message: MISSING_ACTIVE_TAB_MESSAGE };
  }

  try {
    await chromeGlobal.scripting.executeScript({
      target: { tabId },
      files: [normalized],
    });
    return { ok: true, accessError: false };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const missingAccess =
      raw.includes('activeTab') ||
      raw.includes('<all_urls>') ||
      raw.includes('Cannot access') ||
      raw.includes('ExtensionsSettings');
    return {
      ok: false,
      accessError: missingAccess,
      message: missingAccess ? MISSING_ACTIVE_TAB_MESSAGE : raw,
    };
  }
}

export async function openModuleOverlayFromUi(
  tabId: number,
  moduleId: string,
  selectionText: string,
): Promise<{ ok: boolean; error?: string }> {
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  if (!chromeGlobal?.runtime.sendMessage) {
    return { ok: false, error: 'Extension runtime unavailable.' };
  }
  const res = await chromeGlobal.runtime.sendMessage<
    { type: 'shell:openModuleOverlay'; tabId: number; moduleId: string; selectionText: string },
    { ok?: boolean; error?: string } | undefined
  >({
    type: 'shell:openModuleOverlay',
    tabId,
    moduleId,
    selectionText,
  });
  return { ok: Boolean(res?.ok), ...(res?.error ? { error: res.error } : {}) };
}

/**
 * Runs a self-contained read-only probe function in the active tab's MAIN world
 * inside `/core` so modules never call `chrome.scripting` directly.
 */
export async function executeMainWorldScript<TArgs extends unknown[], TResult>(
  tabId: number | undefined,
  tabUrl: string | undefined,
  func: (...args: TArgs) => TResult,
  args: TArgs,
): Promise<{ ok: true; result: TResult } | { ok: false; accessError: boolean; message: string }> {
  if (tabId === undefined) {
    return { ok: false, accessError: true, message: MISSING_ACTIVE_TAB_MESSAGE };
  }
  if (isRestrictedUrl(tabUrl)) {
    return { ok: false, accessError: true, message: RESTRICTED_PAGE_MESSAGE };
  }

  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  if (!chromeGlobal?.scripting) {
    return { ok: false, accessError: true, message: MISSING_ACTIVE_TAB_MESSAGE };
  }

  try {
    const results = await chromeGlobal.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func,
      args,
    });
    const first = results[0];
    if (!first || first.result === undefined) {
      return {
        ok: false,
        accessError: false,
        message: 'Could not read signals from this page.',
      };
    }
    return { ok: true, result: first.result };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const missingAccess =
      raw.includes('activeTab') ||
      raw.includes('<all_urls>') ||
      raw.includes('Cannot access') ||
      raw.includes('ExtensionsSettings');
    return {
      ok: false,
      accessError: missingAccess,
      message: missingAccess ? MISSING_ACTIVE_TAB_MESSAGE : raw,
    };
  }
}
