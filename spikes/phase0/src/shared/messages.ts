export type BackgroundRequest =
  | { type: 'SPIKE1_GET_STATE' }
  | { type: 'SPIKE1_ENABLE_DYNAMIC_SCRIPT'; origins: string[] }
  | { type: 'SPIKE1_DISABLE_DYNAMIC_SCRIPT' }
  | { type: 'SPIKE1_SETTLE_PERMISSION'; moduleId: string; granted: boolean }
  | { type: 'SPIKE1_RECONCILE_PERMISSIONS' }
  | { type: 'SPIKE1_SCHEDULE_ALARM'; delayInMinutes: number }
  | { type: 'SPIKE1_CLEAR_ALARM' }
  | { type: 'SPIKE2_OPEN_FOR_TAB'; tabId: number; selectionText: string }
  | { type: 'SPIKE2_MOUNT' }
  | { type: 'SPIKE2_CLOSE' }
  | { type: 'SPIKE2_FRAME_INIT' }
  | { type: 'SPIKE2_FRAME_CLOSE' }
  | { type: 'SPIKE3_CAPTURE_VISIBLE'; windowId?: number }
  | { type: 'SPIKE3_READ_ACTIVE_TAB'; tabId?: number }
  | { type: 'SPIKE4_PROBE_SW' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isBackgroundRequest(value: unknown): value is BackgroundRequest {
  if (!isRecord(value) || typeof value['type'] !== 'string') {
    return false;
  }
  switch (value['type']) {
    case 'SPIKE1_GET_STATE':
    case 'SPIKE1_DISABLE_DYNAMIC_SCRIPT':
    case 'SPIKE1_RECONCILE_PERMISSIONS':
    case 'SPIKE1_CLEAR_ALARM':
    case 'SPIKE2_MOUNT':
    case 'SPIKE2_CLOSE':
    case 'SPIKE2_FRAME_INIT':
    case 'SPIKE2_FRAME_CLOSE':
    case 'SPIKE4_PROBE_SW':
      return true;
    case 'SPIKE1_SETTLE_PERMISSION':
      return typeof value['moduleId'] === 'string' && typeof value['granted'] === 'boolean';
    case 'SPIKE1_ENABLE_DYNAMIC_SCRIPT':
      return (
        Array.isArray(value['origins']) &&
        value['origins'].every((item) => typeof item === 'string' && item.length > 0)
      );
    case 'SPIKE1_SCHEDULE_ALARM':
      return typeof value['delayInMinutes'] === 'number' && value['delayInMinutes'] > 0;
    case 'SPIKE2_OPEN_FOR_TAB':
      return (
        typeof value['tabId'] === 'number' &&
        Number.isInteger(value['tabId']) &&
        typeof value['selectionText'] === 'string'
      );
    case 'SPIKE3_CAPTURE_VISIBLE':
      return value['windowId'] === undefined || typeof value['windowId'] === 'number';
    case 'SPIKE3_READ_ACTIVE_TAB':
      return value['tabId'] === undefined || typeof value['tabId'] === 'number';
    default:
      return false;
  }
}
