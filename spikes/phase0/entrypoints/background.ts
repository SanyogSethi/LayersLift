import { CaptureQueue } from '../src/shared/capture';
import { isBackgroundRequest } from '../src/shared/messages';
import {
  completePendingPermissionGrants,
  createChromePermissionsAdapter,
  createChromeStorageAdapter,
  pendingKeyForModule,
  reconcileModulePermissionState,
  type PendingPermissionAction,
} from '../src/shared/permissions';
import { isRestrictedUrl } from '../src/shared/restricted';
import { probeBuiltInAi } from '../src/shared/translator';

const SPIKE1_SCRIPT_ID = 'spike1-dynamic';
const SPIKE1_ALARM_NAME = 'spike1-alarm';
const MENU_SPIKE2_OVERLAY = 'spike2-open-overlay';
const MENU_SPIKE3_SIDEPANEL = 'spike3-open-sidepanel';
const MODULE_STATES_KEY = 'spike1ModuleStates';

const captureQueue = new CaptureQueue();
const permStorage = createChromeStorageAdapter();
const chromePerms = createChromePermissionsAdapter();

function spike2SessionKey(tabId: number): string {
  return `spike2Session:${String(tabId)}`;
}

function ensureContextMenus(): void {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_SPIKE2_OVERLAY,
      title: 'Spike 2: Open isolated overlay',
      contexts: ['selection'],
    });
    chrome.contextMenus.create({
      id: MENU_SPIKE3_SIDEPANEL,
      title: 'Spike 3: Open side panel',
      contexts: ['page', 'selection'],
    });
  });
}

function isTrustedExtensionPageSender(sender: chrome.runtime.MessageSender): boolean {
  if (sender.id !== chrome.runtime.id) {
    return false;
  }
  const staticOrigin = `chrome-extension://${chrome.runtime.id}`;
  return typeof sender.url === 'string' && sender.url.startsWith(`${staticOrigin}/`);
}

function isTrustedSpike2FrameSender(sender: chrome.runtime.MessageSender): boolean {
  if (sender.id !== chrome.runtime.id) {
    return false;
  }
  // Resources listed in web_accessible_resources with use_dynamic_url: true return a UUID from
  // chrome.runtime.getURL(), while runtime.MessageSender reports the static chrome-extension://<id> origin.
  const expectedFrameUrl = `chrome-extension://${chrome.runtime.id}/spike-frame.html`;
  return typeof sender.url === 'string' && sender.url.startsWith(expectedFrameUrl);
}

async function enableDynamicScriptForOrigins(origins: string[]): Promise<void> {
  const existing = await chrome.scripting.getRegisteredContentScripts({
    ids: [SPIKE1_SCRIPT_ID],
  });
  if (existing.length > 0) {
    await chrome.scripting.unregisterContentScripts({ ids: [SPIKE1_SCRIPT_ID] });
  }
  await chrome.scripting.registerContentScripts([
    {
      id: SPIKE1_SCRIPT_ID,
      matches: origins,
      js: ['spike1-dynamic.js'],
      runAt: 'document_idle',
    },
  ]);
}

async function enableModuleFromPendingGrant(
  action: PendingPermissionAction,
  source: 'onAdded' | 'inContext' | 'reconcile',
): Promise<void> {
  if (action.origins.length > 0) {
    await enableDynamicScriptForOrigins(action.origins);
  }
  const stored = await chrome.storage.local.get([MODULE_STATES_KEY]);
  const prev =
    typeof stored[MODULE_STATES_KEY] === 'object' && stored[MODULE_STATES_KEY] !== null
      ? (stored[MODULE_STATES_KEY] as Record<string, unknown>)
      : {};
  await chrome.storage.local.set({
    [MODULE_STATES_KEY]: {
      ...prev,
      [action.moduleId]: {
        enabled: true,
        completedVia: source,
        completedAt: Date.now(),
        permissions: action.permissions,
        origins: action.origins,
      },
    },
  });
}

async function openSpike2ForTab(tabId: number, selectionText: string): Promise<void> {
  await chrome.storage.session.set({
    [spike2SessionKey(tabId)]: {
      selectionText,
      createdAt: Date.now(),
    },
  });
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['/spike2-overlay.js'],
  });
  await chrome.tabs.sendMessage(tabId, {
    type: 'SPIKE2_MOUNT',
  });
  await chrome.storage.local.set({
    spike2LastStatus: `Mounted overlay on tab ${String(tabId)}`,
  });
}

async function getSpike1State(): Promise<{
  registeredScripts: string[];
  permissions: chrome.permissions.Permissions;
  alarmScheduledTime: number | null;
  lastAlarmFiredAt: number | null;
  moduleStates: Record<string, unknown>;
}> {
  const [scripts, permissions, alarm, stored] = await Promise.all([
    chrome.scripting.getRegisteredContentScripts({ ids: [SPIKE1_SCRIPT_ID] }),
    chrome.permissions.getAll(),
    chrome.alarms.get(SPIKE1_ALARM_NAME),
    chrome.storage.local.get(['spike1LastAlarmFiredAt', MODULE_STATES_KEY]),
  ]);
  const lastAlarmFiredAt =
    typeof stored['spike1LastAlarmFiredAt'] === 'number' ? stored['spike1LastAlarmFiredAt'] : null;
  const moduleStates =
    typeof stored[MODULE_STATES_KEY] === 'object' && stored[MODULE_STATES_KEY] !== null
      ? (stored[MODULE_STATES_KEY] as Record<string, unknown>)
      : {};
  return {
    registeredScripts: scripts.map((s) => s.id),
    permissions,
    alarmScheduledTime: alarm?.scheduledTime ?? null,
    lastAlarmFiredAt,
    moduleStates,
  };
}

async function cleanupOpenTabsForSpike1(): Promise<{ cleanedTabs: number; failedTabs: number }> {
  const tabs = await chrome.tabs.query({});
  let cleanedTabs = 0;
  let failedTabs = 0;

  await Promise.all(
    tabs.map(async (tab) => {
      if (tab.id === undefined || isRestrictedUrl(tab.url)) {
        return;
      }
      try {
        const res: unknown = await chrome.tabs.sendMessage(tab.id, { type: 'SPIKE1_CLEANUP' });
        if (
          typeof res === 'object' &&
          res !== null &&
          (res as Record<string, unknown>)['cleaned'] === true
        ) {
          cleanedTabs += 1;
        }
      } catch {
        // Tab did not have the dynamic script injected or could not receive messages.
        failedTabs += 1;
      }
    }),
  );

  return { cleanedTabs, failedTabs };
}

export default defineBackground(() => {
  chrome.runtime.onInstalled.addListener(() => {
    ensureContextMenus();
  });

  chrome.runtime.onStartup.addListener(() => {
    ensureContextMenus();
  });

  chrome.permissions.onAdded.addListener(() => {
    void completePendingPermissionGrants({
      storage: permStorage,
      chromePermissions: chromePerms,
      enableModule: (action) => enableModuleFromPendingGrant(action, 'onAdded'),
    });
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === SPIKE1_ALARM_NAME) {
      void chrome.storage.local.set({ spike1LastAlarmFiredAt: Date.now() });
    }
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === MENU_SPIKE3_SIDEPANEL && tab?.windowId !== undefined) {
      // Must be called immediately inside the user gesture before awaiting anything.
      void chrome.sidePanel.open({ windowId: tab.windowId });
      return;
    }

    if (info.menuItemId === MENU_SPIKE2_OVERLAY && tab?.id !== undefined) {
      const tabId = tab.id;
      if (isRestrictedUrl(tab.url)) {
        void chrome.storage.local.set({
          spike2LastStatus: `Blocked on restricted page: ${tab.url ?? 'unknown'}`,
        });
        return;
      }

      const selectionText = info.selectionText ?? '';
      void openSpike2ForTab(tabId, selectionText).catch(async (err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        await chrome.storage.local.set({
          spike2LastStatus: `Spike 2 mount error: ${message}`,
        });
      });
    }
  });

  chrome.runtime.onMessage.addListener((rawMessage: unknown, sender, sendResponse) => {
    if (!isBackgroundRequest(rawMessage)) {
      return false;
    }

    if (rawMessage.type === 'SPIKE2_FRAME_INIT' || rawMessage.type === 'SPIKE2_FRAME_CLOSE') {
      if (!isTrustedSpike2FrameSender(sender) || sender.tab?.id === undefined) {
        sendResponse({ ok: false, error: 'Untrusted caller: Spike 2 extension frame required.' });
        return false;
      }
      const tabId = sender.tab.id;
      void (async () => {
        try {
          if (rawMessage.type === 'SPIKE2_FRAME_INIT') {
            const key = spike2SessionKey(tabId);
            const data = await chrome.storage.session.get([key]);
            const session = data[key] as { selectionText?: unknown } | undefined;
            const selectionText =
              typeof session?.selectionText === 'string' ? session.selectionText : '';
            sendResponse({ ok: true, selectionText });
          } else {
            await chrome.storage.session.remove(spike2SessionKey(tabId));
            await chrome.tabs.sendMessage(tabId, { type: 'SPIKE2_CLOSE' });
            sendResponse({ ok: true });
          }
        } catch (err) {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      })();
      return true;
    }

    if (!isTrustedExtensionPageSender(sender)) {
      sendResponse({ ok: false, error: 'Untrusted caller: extension context required.' });
      return false;
    }

    void (async () => {
      try {
        switch (rawMessage.type) {
          case 'SPIKE1_GET_STATE': {
            const state = await getSpike1State();
            sendResponse({ ok: true, state });
            break;
          }
          case 'SPIKE1_ENABLE_DYNAMIC_SCRIPT': {
            await enableDynamicScriptForOrigins(rawMessage.origins);
            const state = await getSpike1State();
            sendResponse({ ok: true, state });
            break;
          }
          case 'SPIKE1_DISABLE_DYNAMIC_SCRIPT': {
            const existing = await chrome.scripting.getRegisteredContentScripts({
              ids: [SPIKE1_SCRIPT_ID],
            });
            if (existing.length > 0) {
              await chrome.scripting.unregisterContentScripts({ ids: [SPIKE1_SCRIPT_ID] });
            }
            const cleanup = await cleanupOpenTabsForSpike1();
            const state = await getSpike1State();
            sendResponse({ ok: true, cleanup, state });
            break;
          }
          case 'SPIKE1_SETTLE_PERMISSION': {
            if (rawMessage.granted) {
              await completePendingPermissionGrants({
                storage: permStorage,
                chromePermissions: chromePerms,
                targetModuleId: rawMessage.moduleId,
                enableModule: (action) => enableModuleFromPendingGrant(action, 'inContext'),
              });
            } else {
              await chrome.storage.local.remove([pendingKeyForModule(rawMessage.moduleId)]);
            }
            const state = await getSpike1State();
            sendResponse({ ok: true, state });
            break;
          }
          case 'SPIKE1_RECONCILE_PERMISSIONS': {
            const [siteReconcile, notifReconcile] = await Promise.all([
              reconcileModulePermissionState({
                moduleId: 'spike1-site',
                origins: ['https://example.com/*'],
                storage: permStorage,
                chromePermissions: chromePerms,
                enableModule: (action) => enableModuleFromPendingGrant(action, 'reconcile'),
              }),
              reconcileModulePermissionState({
                moduleId: 'spike1-notif',
                permissions: ['notifications'],
                storage: permStorage,
                chromePermissions: chromePerms,
                enableModule: (action) => enableModuleFromPendingGrant(action, 'reconcile'),
              }),
            ]);
            const state = await getSpike1State();
            sendResponse({ ok: true, siteReconcile, notifReconcile, state });
            break;
          }
          case 'SPIKE1_SCHEDULE_ALARM': {
            await chrome.alarms.create(SPIKE1_ALARM_NAME, {
              delayInMinutes: rawMessage.delayInMinutes,
            });
            const state = await getSpike1State();
            sendResponse({ ok: true, state });
            break;
          }
          case 'SPIKE1_CLEAR_ALARM': {
            await chrome.alarms.clear(SPIKE1_ALARM_NAME);
            const state = await getSpike1State();
            sendResponse({ ok: true, state });
            break;
          }
          case 'SPIKE2_OPEN_FOR_TAB': {
            await openSpike2ForTab(rawMessage.tabId, rawMessage.selectionText);
            sendResponse({ ok: true });
            break;
          }
          case 'SPIKE3_CAPTURE_VISIBLE': {
            const result = await captureQueue.enqueue(async () => {
              const windowId = rawMessage.windowId ?? chrome.windows.WINDOW_ID_CURRENT;
              const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
              return { dataUrl, capturedAt: Date.now() };
            });
            sendResponse({ ok: true, ...result });
            break;
          }
          case 'SPIKE3_READ_ACTIVE_TAB': {
            const [activeTab] =
              rawMessage.tabId !== undefined
                ? await chrome.tabs
                    .query({})
                    .then((all) => all.filter((t) => t.id === rawMessage.tabId))
                : await chrome.tabs.query({ active: true, currentWindow: true });

            if (!activeTab?.id) {
              sendResponse({ ok: false, error: 'No active tab found.' });
              break;
            }
            if (isRestrictedUrl(activeTab.url) && activeTab.url !== undefined) {
              sendResponse({
                ok: false,
                error: `Restricted page cannot be read: ${activeTab.url}`,
              });
              break;
            }
            const results = await chrome.scripting.executeScript({
              target: { tabId: activeTab.id },
              func: () => ({
                title: document.title,
                href: location.href,
                textSample: (document.body.innerText || '').trim().slice(0, 160),
                dpr: window.devicePixelRatio,
              }),
            });
            sendResponse({ ok: true, tabId: activeTab.id, data: results[0]?.result ?? null });
            break;
          }
          case 'SPIKE4_PROBE_SW': {
            const probe = await probeBuiltInAi('service-worker');
            sendResponse({ ok: true, probe });
            break;
          }
          default: {
            sendResponse({ ok: false, error: 'Unhandled message type.' });
          }
        }
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        sendResponse({ ok: false, error });
      }
    })();

    return true;
  });
});
