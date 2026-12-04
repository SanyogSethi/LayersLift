import type { ShellMessage } from '../core/messaging';
import {
  createChromePermissionsAdapter,
  createChromeStorageAdapter,
  requestModulePermission,
} from '../core/permissions';
import type { ShellPersistedState } from '../core/types';

export interface ShellResponse {
  ok: boolean;
  state?: ShellPersistedState;
  error?: string;
}

export async function sendShellMessage<T extends ShellResponse = ShellResponse>(
  message: ShellMessage,
): Promise<T> {
  return chrome.runtime.sendMessage<ShellMessage, T>(message);
}

/**
 * Initiates a user-gesture permission request with zero awaits before chrome.permissions.request()
 * so popup teardown does not lose the grant, and settles in-context if already granted.
 */
export function requestPermissionWithShellSync(options: {
  moduleId: string;
  permissions?: string[];
  origins?: string[];
  onUpdated?: (state: ShellPersistedState) => void;
}): Promise<{ granted: boolean }> {
  return requestModulePermission({
    moduleId: options.moduleId,
    ...(options.permissions ? { permissions: options.permissions } : {}),
    ...(options.origins ? { origins: options.origins } : {}),
    storage: createChromeStorageAdapter(),
    chromePermissions: createChromePermissionsAdapter(),
    onInContextSettled: async ({ action, granted }) => {
      const res = await sendShellMessage({
        type: 'shell:settlePermission',
        moduleId: action.moduleId,
        granted,
      });
      if (res.ok && res.state && options.onUpdated) {
        options.onUpdated(res.state);
      }
    },
  }).then(({ granted }) => ({ granted }));
}
