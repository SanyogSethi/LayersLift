import { isLockResource, type LockResource } from './locks';

export type ShellMessage =
  | { type: 'shell:getState' }
  | { type: 'shell:addModule'; moduleId: string; origin?: string }
  | { type: 'shell:enableModule'; moduleId: string }
  | { type: 'shell:disableModule'; moduleId: string }
  | { type: 'shell:removeModule'; moduleId: string }
  | { type: 'shell:restartModule'; moduleId: string }
  | { type: 'shell:pauseAll' }
  | { type: 'shell:resumeAll' }
  | { type: 'shell:reconcilePermissions' }
  | { type: 'shell:settlePermission'; moduleId: string; granted: boolean }
  | { type: 'shell:revokeOrigin'; moduleId: string; origin: string }
  | { type: 'shell:revokePermission'; permission: string }
  | { type: 'shell:completeOnboarding' }
  | { type: 'shell:applyStarterPack'; moduleIds: string[] }
  | {
      type: 'shell:updateSettings';
      patch: {
        showBadge?: boolean;
        disabledMenuItems?: string[];
        aiServerUrl?: string;
        previewBeforeSend?: boolean;
      };
    }
  | { type: 'shell:deleteAllData' }
  | { type: 'shell:importData'; payload: unknown }
  | { type: 'shell:openOverlay'; moduleId: string; selectionText?: string }
  | { type: 'shell:openModuleOverlay'; tabId: number; moduleId: string; selectionText: string }
  | { type: 'shell:reloadTabs'; tabIds: number[] }
  | { type: 'shell:cleanupModule'; moduleId: string }
  | { type: 'shell:closeOverlay'; moduleId: string }
  | { type: 'shell:overlayPing'; moduleId: string }
  | { type: 'shell:frameInit'; moduleId: string }
  | { type: 'shell:frameReady'; moduleId: string; ok: boolean; error?: string }
  | { type: 'shell:frameClose'; moduleId: string }
  | {
      type: 'shell:lockAcquire';
      moduleId: string;
      resource: LockResource;
      allowDuringTypingTest?: boolean;
      queued?: boolean;
    }
  | { type: 'shell:lockRelease'; moduleId: string; resource: LockResource }
  | { type: 'shell:lockStatus'; resource: LockResource; moduleId?: string }
  | { type: 'shell:lockRevoked'; resource: LockResource; moduleId: string }
  | { type: 'shell:setTypingTestRunning'; moduleId: string; running: boolean }
  | { type: 'shell:setOverlaysHidden'; hidden: boolean }
  | { type: 'shell:offscreenPlayChime' };

export interface ModuleScopedMessage {
  type: `mod:${string}:${string}`;
  payload?: unknown;
}

export type RuntimeMessage = ShellMessage | ModuleScopedMessage;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function moduleMessageType(moduleId: string, action: string): `mod:${string}:${string}` {
  if (!action || action.includes(':')) {
    throw new Error(`Invalid module message action "${action}" for "${moduleId}".`);
  }
  return `mod:${moduleId}:${action}`;
}

export function parseModuleMessageType(type: string): { moduleId: string; action: string } | null {
  if (!type.startsWith('mod:')) {
    return null;
  }
  const rest = type.slice(4);
  const sep = rest.indexOf(':');
  if (sep <= 0 || sep === rest.length - 1) {
    return null;
  }
  return {
    moduleId: rest.slice(0, sep),
    action: rest.slice(sep + 1),
  };
}

export function isRuntimeMessage(value: unknown): value is RuntimeMessage {
  if (!isRecord(value) || typeof value['type'] !== 'string') {
    return false;
  }
  const type = value['type'];
  if (type.startsWith('mod:')) {
    return parseModuleMessageType(type) !== null;
  }
  switch (type) {
    case 'shell:getState':
    case 'shell:pauseAll':
    case 'shell:resumeAll':
    case 'shell:reconcilePermissions':
    case 'shell:completeOnboarding':
    case 'shell:deleteAllData':
      return true;
    case 'shell:addModule':
      return (
        typeof value['moduleId'] === 'string' &&
        (value['origin'] === undefined || typeof value['origin'] === 'string')
      );
    case 'shell:enableModule':
    case 'shell:disableModule':
    case 'shell:removeModule':
    case 'shell:restartModule':
    case 'shell:cleanupModule':
    case 'shell:closeOverlay':
    case 'shell:overlayPing':
    case 'shell:frameInit':
    case 'shell:frameClose':
      return typeof value['moduleId'] === 'string' && value['moduleId'].length > 0;
    case 'shell:frameReady':
      return (
        typeof value['moduleId'] === 'string' &&
        value['moduleId'].length > 0 &&
        typeof value['ok'] === 'boolean' &&
        (value['error'] === undefined || typeof value['error'] === 'string')
      );
    case 'shell:settlePermission':
      return typeof value['moduleId'] === 'string' && typeof value['granted'] === 'boolean';
    case 'shell:revokeOrigin':
      return typeof value['moduleId'] === 'string' && typeof value['origin'] === 'string';
    case 'shell:revokePermission':
      return typeof value['permission'] === 'string';
    case 'shell:applyStarterPack':
      return (
        Array.isArray(value['moduleIds']) &&
        value['moduleIds'].every((id) => typeof id === 'string')
      );
    case 'shell:updateSettings':
      return isRecord(value['patch']);
    case 'shell:importData':
      return 'payload' in value;
    case 'shell:openOverlay':
      return (
        typeof value['moduleId'] === 'string' &&
        (value['selectionText'] === undefined || typeof value['selectionText'] === 'string')
      );
    case 'shell:reloadTabs':
      return (
        Array.isArray(value['tabIds']) &&
        value['tabIds'].every((id) => typeof id === 'number' && Number.isInteger(id))
      );
    case 'shell:lockAcquire':
      return (
        typeof value['moduleId'] === 'string' &&
        value['moduleId'].length > 0 &&
        isLockResource(value['resource']) &&
        (value['allowDuringTypingTest'] === undefined ||
          typeof value['allowDuringTypingTest'] === 'boolean') &&
        (value['queued'] === undefined || typeof value['queued'] === 'boolean')
      );
    case 'shell:lockRelease':
    case 'shell:lockRevoked':
      return (
        typeof value['moduleId'] === 'string' &&
        value['moduleId'].length > 0 &&
        isLockResource(value['resource'])
      );
    case 'shell:lockStatus':
      return (
        isLockResource(value['resource']) &&
        (value['moduleId'] === undefined || typeof value['moduleId'] === 'string')
      );
    case 'shell:setTypingTestRunning':
      return (
        typeof value['moduleId'] === 'string' &&
        value['moduleId'].length > 0 &&
        typeof value['running'] === 'boolean'
      );
    case 'shell:setOverlaysHidden':
      return typeof value['hidden'] === 'boolean';
    case 'shell:openModuleOverlay':
      return (
        typeof value['tabId'] === 'number' &&
        Number.isInteger(value['tabId']) &&
        typeof value['moduleId'] === 'string' &&
        value['moduleId'].length > 0 &&
        typeof value['selectionText'] === 'string'
      );
    case 'shell:offscreenPlayChime':
      return true;
    default:
      return false;
  }
}

export function isTrustedExtensionPageSender(
  sender: chrome.runtime.MessageSender,
  runtimeId: string = chrome.runtime.id,
): boolean {
  if (sender.id !== runtimeId) {
    return false;
  }
  const staticOrigin = `chrome-extension://${runtimeId}`;
  return typeof sender.url === 'string' && sender.url.startsWith(`${staticOrigin}/`);
}

export function isTrustedOverlayFrameSender(
  sender: chrome.runtime.MessageSender,
  expectedFramePath: string,
  runtimeId: string = chrome.runtime.id,
): boolean {
  if (sender.id !== runtimeId) {
    return false;
  }
  const normalizedPath = expectedFramePath.startsWith('/')
    ? expectedFramePath
    : `/${expectedFramePath}`;
  const expectedUrl = `chrome-extension://${runtimeId}${normalizedPath}`;
  return typeof sender.url === 'string' && sender.url.startsWith(expectedUrl);
}

export async function requestOverlayFrameSession(moduleId: string): Promise<{
  ok: boolean;
  selectionText?: string;
  error?: string;
}> {
  return chrome.runtime.sendMessage<
    { type: 'shell:frameInit'; moduleId: string },
    { ok: boolean; selectionText?: string; error?: string }
  >({
    type: 'shell:frameInit',
    moduleId,
  });
}

export async function reportOverlayReady(
  moduleId: string,
  ok: boolean,
  error?: string,
): Promise<void> {
  try {
    await chrome.runtime.sendMessage({
      type: 'shell:frameReady',
      moduleId,
      ok,
      ...(error !== undefined ? { error } : {}),
    });
  } catch {
    // Frame may have closed before SW ack
  }
}

export async function closeOverlayFrame(moduleId: string): Promise<void> {
  await chrome.runtime.sendMessage({
    type: 'shell:frameClose',
    moduleId,
  });
}

export async function setTypingTestRunningRemote(
  moduleId: string,
  running: boolean,
): Promise<void> {
  await chrome.runtime.sendMessage({
    type: 'shell:setTypingTestRunning',
    moduleId,
    running,
  });
}
