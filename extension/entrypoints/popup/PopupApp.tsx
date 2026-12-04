import { createElement, useEffect, useMemo, useState, type ComponentType } from 'react';
import { createModuleContext } from '../../core/context';
import {
  POPUP_CATEGORY_STORAGE_KEY,
  filterAddedModules,
  getAvailablePopupCategories,
  resolvePopupCategory,
  type PopupCategoryFilter,
} from '../../core/popupFilter';
import { getRegisteredModules } from '../../core/registry';
import {
  extractOriginPattern,
  isRestrictedUrl,
  RESTRICTED_PAGE_MESSAGE,
} from '../../core/restricted';
import type { ModuleUiProps, RegisteredModule, ShellPersistedState } from '../../core/types';
import { Button, Card, ModuleMark, Notice, StatusBadge, Switch } from '../../ui/components';
import { ErrorBoundary } from '../../ui/ErrorBoundary';
import { requestPermissionWithShellSync, sendShellMessage } from '../../ui/shellClient';

export function PopupApp() {
  const modules = useMemo(() => getRegisteredModules(), []);
  const [state, setState] = useState<ShellPersistedState | null>(null);
  const [lastOverlayError, setLastOverlayError] = useState<{
    moduleId: string;
    message: string;
  } | null>(null);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<PopupCategoryFilter>('All');
  const [activeModuleId, setActiveModuleId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<{
    id?: number;
    url?: string;
    title?: string;
    hostLabel: string;
    originPattern: string | null;
    isRestricted: boolean;
  }>({
    hostLabel: 'Current tab',
    originPattern: null,
    isRestricted: false,
  });

  useEffect(() => {
    const targetWinRaw =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('targetWindowId')
        : null;
    const targetWindowId = targetWinRaw ? Number.parseInt(targetWinRaw, 10) : NaN;
    const tabQuery = Number.isFinite(targetWindowId)
      ? { active: true, windowId: targetWindowId }
      : { active: true, currentWindow: true };

    void Promise.all([
      sendShellMessage({ type: 'shell:reconcilePermissions' }),
      chrome.tabs.query(tabQuery),
      chrome.storage.local.get<Record<string, unknown>>([
        'shell:lastOverlayError',
        POPUP_CATEGORY_STORAGE_KEY,
      ]),
    ]).then(([shellRes, tabs, localData]) => {
      if (shellRes.ok && shellRes.state) {
        setState(shellRes.state);
        const added = modules.filter((m) => shellRes.state?.modules[m.def.id]?.added);
        const avail = getAvailablePopupCategories(added);
        const resolved = resolvePopupCategory(localData[POPUP_CATEGORY_STORAGE_KEY], avail);
        setSelectedCategory(resolved);
        if (
          localData[POPUP_CATEGORY_STORAGE_KEY] !== undefined &&
          localData[POPUP_CATEGORY_STORAGE_KEY] !== resolved
        ) {
          void chrome.storage.local.set({ [POPUP_CATEGORY_STORAGE_KEY]: resolved });
        }
      }
      const rawErr = localData['shell:lastOverlayError'] as
        { moduleId?: unknown; message?: unknown } | undefined;
      if (rawErr && typeof rawErr.moduleId === 'string' && typeof rawErr.message === 'string') {
        setLastOverlayError({ moduleId: rawErr.moduleId, message: rawErr.message });
      }
      const tab = tabs[0];
      const restricted = isRestrictedUrl(tab?.url);
      const originPattern = extractOriginPattern(tab?.url);
      let hostLabel = 'Restricted page';
      if (!restricted && tab?.url) {
        try {
          hostLabel = new URL(tab.url).hostname || tab.url;
        } catch {
          hostLabel = tab.url;
        }
      }
      setActiveTab({
        ...(tab?.id !== undefined ? { id: tab.id } : {}),
        ...(tab?.url !== undefined ? { url: tab.url } : {}),
        ...(tab?.title !== undefined ? { title: tab.title } : {}),
        hostLabel,
        originPattern,
        isRestricted: restricted,
      });
    });
  }, [modules]);

  const allAddedModules = useMemo(() => {
    if (!state) return [];
    return modules.filter((m) => Boolean(state.modules[m.def.id]?.added));
  }, [modules, state]);

  const availableCategories = useMemo(
    () => getAvailablePopupCategories(allAddedModules),
    [allAddedModules],
  );

  const effectiveCategory = useMemo(
    () => resolvePopupCategory(selectedCategory, availableCategories),
    [selectedCategory, availableCategories],
  );

  const addedModules = useMemo(
    () => filterAddedModules(allAddedModules, effectiveCategory, search),
    [allAddedModules, effectiveCategory, search],
  );

  const totalAddedCount = allAddedModules.length;

  const onCount = useMemo(() => {
    if (!state) return 0;
    return modules.filter((m) => {
      const s = state.modules[m.def.id];
      return s?.added && s.enabled && s.status === 'on';
    }).length;
  }, [modules, state]);

  const activeEntry: RegisteredModule | null = useMemo(() => {
    if (!activeModuleId) return null;
    return modules.find((m) => m.def.id === activeModuleId) ?? null;
  }, [modules, activeModuleId]);

  const activeModuleContext = useMemo(
    () => (activeEntry ? createModuleContext(activeEntry.def) : null),
    [activeEntry],
  );

  const [LoadedPopupComponent, setLoadedPopupComponent] =
    useState<ComponentType<ModuleUiProps> | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!activeEntry?.loadPopupUi) {
      return;
    }
    void activeEntry.loadPopupUi().then((mod) => {
      if (!cancelled) {
        setLoadedPopupComponent(() => mod.default);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeEntry]);

  if (!state) {
    return (
      <main className="ll-popup">
        <p>Loading...</p>
      </main>
    );
  }

  return (
    <main className="ll-popup">
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <img src="/icon-32.png" alt="" width={20} height={20} />
          <strong style={{ fontSize: '18px' }}>LayersLift</strong>
        </div>
        {state.pausedSnapshot && state.pausedSnapshot.length > 0 ? (
          <Button
            variant="primary"
            onClick={() => {
              void sendShellMessage({ type: 'shell:resumeAll' }).then((res) => {
                if (res.ok && res.state) setState(res.state);
              });
            }}
          >
            Resume all
          </Button>
        ) : (
          <Button
            disabled={onCount === 0}
            onClick={() => {
              void sendShellMessage({ type: 'shell:pauseAll' }).then((res) => {
                if (res.ok && res.state) setState(res.state);
              });
            }}
          >
            Pause all
          </Button>
        )}
      </header>

      <div className="ll-notice" style={{ padding: '8px 12px' }}>
        <div style={{ fontWeight: 600 }}>This tab: {activeTab.hostLabel}</div>
        <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
          {onCount} of {totalAddedCount} modules switched on
        </div>
        {activeTab.isRestricted ? (
          <div style={{ fontSize: '12px', marginTop: '4px' }}>{RESTRICTED_PAGE_MESSAGE}</div>
        ) : null}
      </div>

      {lastOverlayError ? (
        <Notice tone="danger">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: '8px',
              alignItems: 'center',
            }}
          >
            <span>
              Last overlay error ({lastOverlayError.moduleId}): {lastOverlayError.message}
            </span>
            <Button
              onClick={() => {
                setLastOverlayError(null);
                void chrome.storage.local.remove('shell:lastOverlayError');
              }}
            >
              Dismiss
            </Button>
          </div>
        </Notice>
      ) : null}

      {activeEntry && state.modules[activeEntry.def.id]?.enabled ? (
        <section aria-label={activeEntry.def.name}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '8px',
            }}
          >
            <strong>{activeEntry.def.name}</strong>
            <Button
              onClick={() => {
                setLoadedPopupComponent(null);
                setActiveModuleId(null);
              }}
            >
              Back
            </Button>
          </div>
          <ErrorBoundary label={activeEntry.def.name}>
            {LoadedPopupComponent && activeModuleContext ? (
              createElement(LoadedPopupComponent, {
                ctx: activeModuleContext,
                surface: 'popup',
                activeTab: {
                  ...(activeTab.id !== undefined ? { id: activeTab.id } : {}),
                  ...(activeTab.url !== undefined ? { url: activeTab.url } : {}),
                  ...(activeTab.title !== undefined ? { title: activeTab.title } : {}),
                  isRestricted: activeTab.isRestricted,
                },
              })
            ) : (
              <p>Loading module...</p>
            )}
          </ErrorBoundary>
        </section>
      ) : (
        <>
          <div>
            <label htmlFor="popup-search" className="ll-sr-only">
              Search your modules
            </label>
            <input
              id="popup-search"
              className="ll-input"
              type="search"
              placeholder="Search your modules"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
              }}
            />
          </div>

          {availableCategories.length > 0 ? (
            <div role="group" aria-label="Filter modules by category" className="ll-filter-bar">
              {availableCategories.map((cat) => {
                const isSelected = effectiveCategory === cat;
                return (
                  <Button
                    key={cat}
                    className="ll-filter-btn"
                    variant={isSelected ? 'primary' : 'default'}
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedCategory(cat);
                      void chrome.storage.local.set({ [POPUP_CATEGORY_STORAGE_KEY]: cat });
                    }}
                  >
                    {cat}
                  </Button>
                );
              })}
            </div>
          ) : null}

          {totalAddedCount === 0 ? (
            <Card>
              <p style={{ margin: 0, color: 'var(--ink-muted)' }}>
                No modules added yet. Open the dashboard to add your first module.
              </p>
            </Card>
          ) : addedModules.length === 0 ? (
            <Card>
              <p style={{ margin: 0, color: 'var(--ink-muted)' }}>
                {search.trim()
                  ? 'No matching modules for your search or category filter.'
                  : 'No modules match this category.'}
              </p>
            </Card>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {addedModules.map((entry) => {
                const modState = state.modules[entry.def.id];
                if (!modState) return null;
                const needsSiteForTab =
                  (entry.def.requiresSiteAccess || entry.def.level === 2) &&
                  activeTab.originPattern !== null &&
                  !modState.grantedOrigins.includes(activeTab.originPattern);

                return (
                  <Card key={entry.def.id} className="ll-popup-row">
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '8px',
                      }}
                    >
                      <div
                        style={{ display: 'flex', gap: '10px', alignItems: 'center', minWidth: 0 }}
                      >
                        <ModuleMark mark={entry.def.mark} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: '13px' }}>{entry.def.name}</div>
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                            <StatusBadge status={modState.status} />
                            {(entry.def.requiresSiteAccess || entry.def.level === 2) &&
                            modState.grantedOrigins.length === 0 ? (
                              <span className="ll-badge">Allow on a site</span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                      <Switch
                        checked={modState.enabled}
                        label={`Switch ${entry.def.name}`}
                        onChange={(next) => {
                          void sendShellMessage({
                            type: next ? 'shell:enableModule' : 'shell:disableModule',
                            moduleId: entry.def.id,
                          }).then((res) => {
                            if (res.ok && res.state) setState(res.state);
                          });
                        }}
                      />
                    </div>

                    <div
                      style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}
                    >
                      {modState.enabled && entry.loadPopupUi ? (
                        <Button
                          onClick={() => {
                            setActiveModuleId(entry.def.id);
                          }}
                        >
                          Open
                        </Button>
                      ) : null}
                      {modState.enabled && entry.def.surfaces.includes('sidepanel') ? (
                        <Button
                          onClick={() => {
                            void chrome.windows.getCurrent().then((win) => {
                              if (win.id !== undefined) {
                                return chrome.sidePanel.open({ windowId: win.id });
                              }
                              return undefined;
                            });
                          }}
                        >
                          Side panel
                        </Button>
                      ) : null}
                      {needsSiteForTab && activeTab.originPattern ? (
                        <Button
                          onClick={() => {
                            const origin = activeTab.originPattern;
                            if (!origin) return;
                            void requestPermissionWithShellSync({
                              moduleId: entry.def.id,
                              origins: [origin],
                              onUpdated: (nextState) => {
                                setState(nextState);
                              },
                            });
                          }}
                        >
                          Allow on {activeTab.hostLabel}
                        </Button>
                      ) : null}
                      {modState.status === 'error' ? (
                        <Notice tone="danger">
                          Error starting module.{' '}
                          <Button
                            onClick={() => {
                              void sendShellMessage({
                                type: 'shell:restartModule',
                                moduleId: entry.def.id,
                              }).then((res) => {
                                if (res.ok && res.state) setState(res.state);
                              });
                            }}
                          >
                            Restart module
                          </Button>
                        </Notice>
                      ) : null}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      <Button
        variant="primary"
        onClick={() => {
          void chrome.tabs.create({ url: chrome.runtime.getURL('/dashboard.html') });
        }}
      >
        Open dashboard
      </Button>
    </main>
  );
}
