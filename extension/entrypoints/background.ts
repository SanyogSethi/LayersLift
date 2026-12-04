import { parseModuleAlarmName } from '../core/alarms';
import { runModuleIsolated } from '../core/errors';
import { coreEvents } from '../core/events';
import { ShellLifecycleController } from '../core/lifecycle';
import { ServiceWorkerLockCoordinator, setActiveSwLockCoordinator } from '../core/locks';
import { parseModuleMenuId } from '../core/menus';
import {
  isRuntimeMessage,
  isTrustedExtensionPageSender,
  isTrustedOverlayFrameSender,
  parseModuleMessageType,
} from '../core/messaging';
import { parseModuleNotificationId, showModuleNotification } from '../core/notifications';
import { getActiveBuildProfile, getRegisteredModules } from '../core/registry';
import { isRestrictedUrl, RESTRICTED_PAGE_MESSAGE } from '../core/restricted';
import { importAllStorageData } from '../core/storage';

function overlaySessionKey(tabId: number, moduleId: string): string {
  return `overlaySession:${String(tabId)}:${moduleId}`;
}

export default defineBackground(() => {
  const profile = getActiveBuildProfile();
  const modules = getRegisteredModules({ profile });
  const lockCoordinator = new ServiceWorkerLockCoordinator({
    onRevokeOwner: (resource, previousOwner) => {
      const payload = {
        type: 'shell:lockRevoked',
        resource,
        moduleId: previousOwner.holderModuleId,
      };
      if (previousOwner.ownerTabId !== undefined) {
        void chrome.tabs.sendMessage(previousOwner.ownerTabId, payload).catch(() => undefined);
      }
      void chrome.runtime.sendMessage(payload).catch(() => undefined);
    },
  });
  setActiveSwLockCoordinator(lockCoordinator);

  const controller = new ShellLifecycleController({
    modules,
    profile,
    lockCoordinator,
    cleanupOpenTabs: async (moduleId) => {
      const tabs = await chrome.tabs.query({});
      let needsReload = false;
      await Promise.all(
        tabs.map(async (tab) => {
          if (tab.id === undefined || isRestrictedUrl(tab.url)) {
            return;
          }
          try {
            const res = await chrome.tabs.sendMessage<unknown, { cleaned?: boolean } | undefined>(
              tab.id,
              { type: 'shell:cleanupModule', moduleId },
            );
            if (res?.cleaned === false) {
              needsReload = true;
            }
          } catch {
            // Tab did not have this module's content script active.
          }
        }),
      );
      return { needsReload };
    },
  });

  const pendingFrameReady = new Map<string, (res: { ok: boolean; error?: string }) => void>();

  async function pingOverlayContentScript(tabId: number, moduleId: string): Promise<void> {
    const delays = [0, 40, 100];
    let lastErr: unknown;
    for (const ms of delays) {
      if (ms > 0) {
        await new Promise((r) => setTimeout(r, ms));
      }
      try {
        const pong = await chrome.tabs.sendMessage<
          { type: 'shell:overlayPing'; moduleId: string },
          { ok?: boolean; ready?: boolean } | undefined
        >(tabId, {
          type: 'shell:overlayPing',
          moduleId,
        });
        if (pong?.ready) {
          return;
        }
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr instanceof Error
      ? lastErr
      : new Error(`Overlay content script for "${moduleId}" did not answer ready ping.`);
  }

  function waitForFrameReady(
    tabId: number,
    moduleId: string,
    timeoutMs = 3_500,
  ): { promise: Promise<{ ok: boolean; error?: string }>; cancel: () => void } {
    const key = overlaySessionKey(tabId, moduleId);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cancel = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pendingFrameReady.delete(key);
    };
    const promise = new Promise<{ ok: boolean; error?: string }>((resolve) => {
      timer = setTimeout(() => {
        pendingFrameReady.delete(key);
        resolve({ ok: false, error: `Overlay frame for "${moduleId}" timed out waiting to load.` });
      }, timeoutMs);
      pendingFrameReady.set(key, (res) => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        pendingFrameReady.delete(key);
        resolve(res);
      });
    });
    return { promise, cancel };
  }

  async function openOverlayOnTab(
    tabId: number,
    moduleId: string,
    selectionText: string,
  ): Promise<void> {
    const entry = controller.getModuleEntry(moduleId);
    if (!entry?.contentScriptPath) {
      throw new Error(`Module "${moduleId}" has no registered overlay content script.`);
    }

    const waiter = waitForFrameReady(tabId, moduleId);
    try {
      await chrome.storage.session.set({
        [overlaySessionKey(tabId, moduleId)]: {
          selectionText,
          createdAt: Date.now(),
        },
      });
      await chrome.scripting.executeScript({
        target: { tabId },
        files: [entry.contentScriptPath],
      });
      await pingOverlayContentScript(tabId, moduleId);
      const mountRes = await chrome.tabs.sendMessage<
        { type: 'shell:openOverlay'; moduleId: string; selectionText: string },
        { mounted?: boolean } | undefined
      >(tabId, {
        type: 'shell:openOverlay',
        moduleId,
        selectionText,
      });
      if (!mountRes?.mounted) {
        throw new Error(`Overlay host for "${moduleId}" failed to mount in tab.`);
      }
      const readyRes = await waiter.promise;
      if (!readyRes.ok) {
        throw new Error(readyRes.error ?? `Overlay frame for "${moduleId}" failed to initialize.`);
      }
    } catch (err) {
      waiter.cancel();
      const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      console.error(`[LayersLift] Overlay "${moduleId}" failed on tab ${String(tabId)}:`, err);
      await chrome.storage.local.set({
        'shell:lastOverlayError': { moduleId, message, createdAt: Date.now() },
      });
      void showModuleNotification({
        moduleId: 'shell',
        tag: 'overlay-error',
        title: `${entry.def.name} overlay failed`,
        message,
      }).catch(() => undefined);
      await chrome.tabs
        .sendMessage(tabId, { type: 'shell:cleanupModule', moduleId })
        .catch(() => undefined);
      throw err;
    }
  }

  chrome.runtime.onInstalled.addListener((details) => {
    void (async () => {
      const state = await controller.restoreEnabledModules();
      if (details.reason === 'install' && !state.onboardingCompleted) {
        await chrome.tabs.create({
          url: chrome.runtime.getURL('/dashboard.html#onboarding'),
        });
      }
    })();
  });

  chrome.runtime.onStartup.addListener(() => {
    void controller.restoreEnabledModules();
  });

  chrome.permissions.onAdded.addListener(() => {
    void controller.handlePermissionsAdded();
  });

  chrome.permissions.onRemoved.addListener((removed) => {
    void controller.handlePermissionsRemoved({
      ...(removed.permissions ? { permissions: [...removed.permissions] } : {}),
      ...(removed.origins ? { origins: [...removed.origins] } : {}),
    });
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    void lockCoordinator.releaseForTab(tabId);
    void coreEvents.emit('tab:closedOrNavigated', { tabId, reason: 'closed' });
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.status === 'loading' || changeInfo.url !== undefined) {
      void lockCoordinator.releaseForTab(tabId);
      void coreEvents.emit('tab:closedOrNavigated', { tabId, reason: 'navigated' });
    }
  });

  const notifs = (chrome as unknown as { notifications?: typeof chrome.notifications })
    .notifications;
  if (notifs?.onButtonClicked) {
    notifs.onButtonClicked.addListener((notificationId, buttonIndex) => {
      const parsed = parseModuleNotificationId(notificationId);
      if (!parsed) {
        return;
      }
      void coreEvents.emit(`notification:${parsed.moduleId}:button`, {
        tag: parsed.tag,
        buttonIndex,
      });
    });
  }

  chrome.alarms.onAlarm.addListener((alarm) => {
    const parsed = parseModuleAlarmName(alarm.name);
    if (!parsed) {
      return;
    }
    void (async () => {
      const state = await controller.getState();
      const modState = state.modules[parsed.moduleId];
      if (!modState?.enabled || modState.status !== 'on') {
        return;
      }
      const entry = controller.getModuleEntry(parsed.moduleId);
      if (!entry?.background?.onAlarm) {
        return;
      }
      const ctx = controller.getContext(parsed.moduleId);
      await runModuleIsolated(
        parsed.moduleId,
        `alarm:${parsed.name}`,
        () => entry.background?.onAlarm?.(ctx, parsed.name) ?? Promise.resolve(),
      );
    })();
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (typeof info.menuItemId !== 'string') {
      return;
    }
    const parsed = parseModuleMenuId(info.menuItemId);
    if (!parsed) {
      return;
    }
    void (async () => {
      try {
        const state = await controller.getState();
        const modState = state.modules[parsed.moduleId];
        if (!modState?.enabled || modState.status !== 'on') {
          return;
        }
        const entry = controller.getModuleEntry(parsed.moduleId);
        if (!entry) {
          return;
        }
        if (tab?.id !== undefined && isRestrictedUrl(tab.url)) {
          await chrome.storage.local.set({
            'shell:lastRestrictedNotice': RESTRICTED_PAGE_MESSAGE,
          });
          return;
        }
        const ctx = controller.getContext(parsed.moduleId);
        if (entry.background?.onContextMenuClick) {
          await runModuleIsolated(
            parsed.moduleId,
            `menu:${parsed.itemId}`,
            () =>
              entry.background?.onContextMenuClick?.(
                ctx,
                {
                  menuItemId: parsed.itemId,
                  ...(info.selectionText !== undefined
                    ? { selectionText: info.selectionText }
                    : {}),
                  ...(info.linkUrl !== undefined ? { linkUrl: info.linkUrl } : {}),
                  ...(info.pageUrl !== undefined ? { pageUrl: info.pageUrl } : {}),
                },
                tab
                  ? {
                      ...(tab.id !== undefined ? { id: tab.id } : {}),
                      windowId: tab.windowId,
                      ...(tab.url !== undefined ? { url: tab.url } : {}),
                    }
                  : undefined,
              ) ?? Promise.resolve(),
          );
        }
        if (tab?.id !== undefined && entry.def.surfaces.includes('overlay')) {
          const initialText = info.linkUrl ?? info.selectionText ?? info.pageUrl ?? '';
          await openOverlayOnTab(tab.id, parsed.moduleId, initialText);
        }
      } catch (err) {
        console.error('[LayersLift] Context menu overlay launch failed:', err);
      }
    })();
  });

  chrome.runtime.onMessage.addListener((rawMessage: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || !isRuntimeMessage(rawMessage)) {
      return false;
    }

    if (
      rawMessage.type === 'shell:frameInit' ||
      rawMessage.type === 'shell:frameClose' ||
      rawMessage.type === 'shell:frameReady'
    ) {
      if (
        !isTrustedOverlayFrameSender(sender, '/overlay-frame.html') ||
        sender.tab?.id === undefined
      ) {
        sendResponse({ ok: false, error: 'Untrusted overlay frame sender.' });
        return false;
      }
      const tabId = sender.tab.id;
      const moduleId = rawMessage.moduleId;
      if (rawMessage.type === 'shell:frameReady') {
        const resolver = pendingFrameReady.get(overlaySessionKey(tabId, moduleId));
        resolver?.({
          ok: rawMessage.ok,
          ...(rawMessage.error !== undefined ? { error: rawMessage.error } : {}),
        });
        sendResponse({ ok: true });
        return false;
      }
      void (async () => {
        try {
          if (rawMessage.type === 'shell:frameInit') {
            const key = overlaySessionKey(tabId, moduleId);
            const data = await chrome.storage.session.get([key]);
            const session = data[key] as { selectionText?: unknown } | undefined;
            sendResponse({
              ok: true,
              selectionText:
                typeof session?.selectionText === 'string' ? session.selectionText : '',
            });
          } else {
            await chrome.storage.session.remove(overlaySessionKey(tabId, moduleId));
            await chrome.tabs.sendMessage(tabId, { type: 'shell:closeOverlay', moduleId });
            sendResponse({ ok: true });
          }
        } catch (err) {
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      })();
      return true;
    }

    if (
      rawMessage.type === 'shell:lockAcquire' ||
      rawMessage.type === 'shell:lockRelease' ||
      rawMessage.type === 'shell:lockStatus' ||
      rawMessage.type === 'shell:setTypingTestRunning'
    ) {
      const senderTabId = sender.tab?.id;
      const senderContext = isTrustedExtensionPageSender(sender)
        ? (sender.url ?? 'extension')
        : `tab:${String(senderTabId ?? 'unknown')}:${String(sender.frameId ?? 0)}`;
      void (async () => {
        try {
          if (rawMessage.type === 'shell:lockAcquire') {
            const owner = {
              holderModuleId: rawMessage.moduleId,
              ...(senderTabId !== undefined ? { ownerTabId: senderTabId } : {}),
              ownerContext: senderContext,
            };
            const res =
              rawMessage.resource === 'capture' && rawMessage.queued
                ? await lockCoordinator.waitAndAcquireCapture(owner, {
                    ...(rawMessage.allowDuringTypingTest !== undefined
                      ? { allowDuringTypingTest: rawMessage.allowDuringTypingTest }
                      : {}),
                  })
                : await lockCoordinator.acquire(rawMessage.resource, owner, {
                    ...(rawMessage.allowDuringTypingTest !== undefined
                      ? { allowDuringTypingTest: rawMessage.allowDuringTypingTest }
                      : {}),
                  });
            sendResponse({ ok: true, ...res });
          } else if (rawMessage.type === 'shell:lockRelease') {
            const released = await lockCoordinator.release(rawMessage.resource, {
              holderModuleId: rawMessage.moduleId,
              ...(senderTabId !== undefined ? { ownerTabId: senderTabId } : {}),
            });
            sendResponse({ ok: true, released });
          } else if (rawMessage.type === 'shell:lockStatus') {
            const state = await lockCoordinator.getState();
            const holder = state.holders[rawMessage.resource] ?? null;
            const heldByOther =
              holder !== null &&
              rawMessage.moduleId !== undefined &&
              (holder.holderModuleId !== rawMessage.moduleId ||
                (senderTabId !== undefined && holder.ownerTabId !== senderTabId));
            sendResponse({
              ok: true,
              holder: holder?.holderModuleId ?? null,
              holderOwner: holder,
              heldByOther,
              typingTestRunning: state.typingTestOwners.length > 0,
              typingTestOwners: state.typingTestOwners,
            });
          } else {
            const state = await lockCoordinator.setTypingTestRunning({
              moduleId: rawMessage.moduleId,
              ...(senderTabId !== undefined ? { tabId: senderTabId } : {}),
              running: rawMessage.running,
            });
            sendResponse({
              ok: true,
              typingTestRunning: state.typingTestOwners.length > 0,
              typingTestOwners: state.typingTestOwners,
            });
          }
        } catch (err) {
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      })();
      return true;
    }

    if (rawMessage.type.startsWith('mod:')) {
      const parsed = parseModuleMessageType(rawMessage.type);
      if (!parsed) {
        sendResponse({ ok: false, error: 'Invalid module message format.' });
        return false;
      }
      const isExtensionPage = isTrustedExtensionPageSender(sender);
      void (async () => {
        const state = await controller.getState();
        const modState = state.modules[parsed.moduleId];
        if (!modState?.enabled || modState.status !== 'on') {
          sendResponse({ ok: false, error: `Module "${parsed.moduleId}" is not enabled.` });
          return;
        }
        const entry = controller.getModuleEntry(parsed.moduleId);
        if (!entry?.background?.onMessage) {
          sendResponse({ ok: false, error: `Module "${parsed.moduleId}" has no handler.` });
          return;
        }
        const ctx = controller.getContext(
          parsed.moduleId,
          isExtensionPage ? undefined : sender.tab?.id,
        );
        const payload = 'payload' in rawMessage ? rawMessage.payload : undefined;
        const res = await runModuleIsolated(
          parsed.moduleId,
          `msg:${parsed.action}`,
          () =>
            entry.background?.onMessage?.(ctx, parsed.action, payload, {
              ...(sender.tab?.id !== undefined ? { tabId: sender.tab.id } : {}),
              ...(sender.frameId !== undefined ? { frameId: sender.frameId } : {}),
              ...(sender.url !== undefined ? { url: sender.url } : {}),
              isExtensionPage,
            }) ?? Promise.resolve(undefined),
        );
        await lockCoordinator.flush();
        if (res.ok) {
          sendResponse(res.value);
        } else {
          sendResponse({ ok: false, error: res.error });
        }
      })();
      return true;
    }

    if (!isTrustedExtensionPageSender(sender)) {
      sendResponse({ ok: false, error: 'Extension context required for shell control.' });
      return false;
    }

    void (async () => {
      try {
        switch (rawMessage.type) {
          case 'shell:getState': {
            const state = await controller.getState();
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:addModule': {
            const state = await controller.addModule(rawMessage.moduleId, rawMessage.origin);
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:enableModule': {
            const state = await controller.enableModule(rawMessage.moduleId);
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:disableModule': {
            const state = await controller.disableModule(rawMessage.moduleId);
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:removeModule': {
            const state = await controller.removeModule(rawMessage.moduleId);
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:restartModule': {
            const state = await controller.restartModule(rawMessage.moduleId);
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:pauseAll': {
            const state = await controller.pauseAll();
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:resumeAll': {
            const state = await controller.resumeAll();
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:reconcilePermissions': {
            const state = await controller.reconcilePermissions();
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:settlePermission': {
            const state = await controller.settlePermissionRequest(
              rawMessage.moduleId,
              rawMessage.granted,
            );
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:revokeOrigin': {
            const state = await controller.revokeSiteForModule(
              rawMessage.moduleId,
              rawMessage.origin,
            );
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:revokePermission': {
            const state = await controller.revokeExtraPermission(rawMessage.permission);
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:completeOnboarding': {
            const state = await controller.completeOnboarding();
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:applyStarterPack': {
            const state = await controller.applyStarterPack(rawMessage.moduleIds);
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:updateSettings': {
            const state = await controller.updateSettings(rawMessage.patch);
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:deleteAllData': {
            const state = await controller.deleteAllData();
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:importData': {
            await importAllStorageData(rawMessage.payload);
            const state = await controller.reconcilePermissions();
            sendResponse({ ok: true, state });
            break;
          }
          case 'shell:reloadTabs': {
            await Promise.all(rawMessage.tabIds.map((id) => chrome.tabs.reload(id)));
            sendResponse({ ok: true });
            break;
          }
          case 'shell:openModuleOverlay': {
            await openOverlayOnTab(rawMessage.tabId, rawMessage.moduleId, rawMessage.selectionText);
            sendResponse({ ok: true });
            break;
          }
          default: {
            sendResponse({ ok: false, error: 'Unsupported shell command.' });
          }
        }
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();

    return true;
  });
});
