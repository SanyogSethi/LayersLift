import { createElement, useEffect, useMemo, useState, type ComponentType } from 'react';
import { createModuleContext } from '../../core/context';
import { PENDING_SIDEPANEL_MODULE_KEY } from '../../core/pip';
import { getRegisteredModules } from '../../core/registry';
import {
  isRestrictedUrl,
  MISSING_ACTIVE_TAB_MESSAGE,
  RESTRICTED_PAGE_MESSAGE,
} from '../../core/restricted';
import type { ModuleUiProps, ShellPersistedState } from '../../core/types';
import { Button, Card, Notice } from '../../ui/components';
import { ErrorBoundary } from '../../ui/ErrorBoundary';
import { sendShellMessage } from '../../ui/shellClient';

export function SidePanelApp() {
  const modules = useMemo(() => getRegisteredModules(), []);
  const [state, setState] = useState<ShellPersistedState | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    const hash = typeof window !== 'undefined' ? window.location.hash.slice(1).trim() : '';
    return hash || null;
  });
  const [activeTab, setActiveTab] = useState<{
    id?: number;
    url?: string;
    title?: string;
    isRestricted: boolean;
  }>({ isRestricted: false });

  useEffect(() => {
    const applyPendingTarget = () => {
      void chrome.storage.local.get([PENDING_SIDEPANEL_MODULE_KEY]).then((data) => {
        const pending = data[PENDING_SIDEPANEL_MODULE_KEY] as
          { moduleId?: unknown; createdAt?: unknown } | undefined;
        if (
          pending &&
          typeof pending.moduleId === 'string' &&
          typeof pending.createdAt === 'number' &&
          Date.now() - pending.createdAt < 30_000
        ) {
          setSelectedId(pending.moduleId);
          void chrome.storage.local.remove(PENDING_SIDEPANEL_MODULE_KEY);
        }
      });
    };

    const targetWinRaw =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('targetWindowId')
        : null;
    const targetWindowId = targetWinRaw ? Number.parseInt(targetWinRaw, 10) : NaN;
    const tabQuery = Number.isFinite(targetWindowId)
      ? { active: true, windowId: targetWindowId }
      : { active: true, currentWindow: true };

    const syncActiveTab = () => {
      void chrome.tabs.query(tabQuery).then((tabs) => {
        const tab = tabs[0];
        setActiveTab({
          ...(tab?.id !== undefined ? { id: tab.id } : {}),
          ...(tab?.url !== undefined ? { url: tab.url } : {}),
          ...(tab?.title !== undefined ? { title: tab.title } : {}),
          isRestricted: isRestrictedUrl(tab?.url),
        });
      });
    };

    void sendShellMessage({ type: 'shell:getState' }).then((shellRes) => {
      if (shellRes.ok && shellRes.state) {
        setState(shellRes.state);
      }
    });
    syncActiveTab();

    const onTabActivated = () => {
      syncActiveTab();
    };
    const onTabUpdated = (_tabId: number, changeInfo: { status?: string; url?: string }) => {
      if (changeInfo.status === 'complete' || changeInfo.url !== undefined) {
        syncActiveTab();
      }
    };
    chrome.tabs.onActivated.addListener(onTabActivated);
    chrome.tabs.onUpdated.addListener(onTabUpdated);

    applyPendingTarget();
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ): void => {
      if (areaName === 'local' && PENDING_SIDEPANEL_MODULE_KEY in changes) {
        applyPendingTarget();
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => {
      chrome.tabs.onActivated.removeListener(onTabActivated);
      chrome.tabs.onUpdated.removeListener(onTabUpdated);
      chrome.storage.onChanged.removeListener(listener);
    };
  }, []);

  const sidePanelModules = useMemo(() => {
    if (!state) return [];
    return modules.filter((m) => {
      const s = state.modules[m.def.id];
      return s?.added && s.enabled && s.status === 'on' && m.loadSidePanelUi !== undefined;
    });
  }, [modules, state]);

  const activeEntry = useMemo(() => {
    if (sidePanelModules.length === 0) return null;
    return sidePanelModules.find((m) => m.def.id === selectedId) ?? sidePanelModules[0] ?? null;
  }, [sidePanelModules, selectedId]);

  const activeContext = useMemo(
    () => (activeEntry ? createModuleContext(activeEntry.def) : null),
    [activeEntry],
  );

  const showPageAccessNotice = !activeEntry || activeEntry.def.level >= 1;

  const [LoadedSidePanelComponent, setLoadedSidePanelComponent] =
    useState<ComponentType<ModuleUiProps> | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!activeEntry?.loadSidePanelUi) {
      return;
    }
    void activeEntry.loadSidePanelUi().then((mod) => {
      if (!cancelled) {
        setLoadedSidePanelComponent(() => mod.default);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeEntry]);

  if (!state) {
    return (
      <main className="ll-sidepanel">
        <p>Loading side panel...</p>
      </main>
    );
  }

  return (
    <main className="ll-sidepanel">
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <img src="/icon-32.png" alt="" width={20} height={20} />
          <strong style={{ fontSize: '18px' }}>LayersLift</strong>
        </div>
        <Button
          onClick={() => {
            void chrome.tabs.create({ url: chrome.runtime.getURL('/dashboard.html') });
          }}
        >
          Dashboard
        </Button>
      </header>

      {showPageAccessNotice && activeTab.isRestricted ? (
        <Notice>{RESTRICTED_PAGE_MESSAGE}</Notice>
      ) : showPageAccessNotice && activeTab.url === undefined ? (
        <Notice>{MISSING_ACTIVE_TAB_MESSAGE}</Notice>
      ) : null}

      {sidePanelModules.length > 1 ? (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {sidePanelModules.map((m) => (
            <Button
              key={m.def.id}
              variant={activeEntry?.def.id === m.def.id ? 'primary' : 'default'}
              onClick={() => {
                setSelectedId(m.def.id);
              }}
            >
              {m.def.name}
            </Button>
          ))}
        </div>
      ) : null}

      {activeEntry && activeContext ? (
        <ErrorBoundary label={activeEntry.def.name}>
          {LoadedSidePanelComponent ? (
            createElement(LoadedSidePanelComponent, {
              ctx: activeContext,
              surface: 'sidepanel',
              activeTab,
            })
          ) : (
            <p>Loading module...</p>
          )}
        </ErrorBoundary>
      ) : (
        <Card>
          <p style={{ margin: '0 0 12px' }}>
            No side-panel module is switched on yet. Add and enable a module from the dashboard.
          </p>
          <Button
            variant="primary"
            onClick={() => {
              void chrome.tabs.create({ url: chrome.runtime.getURL('/dashboard.html') });
            }}
          >
            Open dashboard
          </Button>
        </Card>
      )}
    </main>
  );
}
