import { useEffect, useMemo, useState } from 'react';
import { postAiJson } from '../../core/aiClient';
import {
  getActiveBuildProfile,
  getPrivacyReportEntries,
  getRegisteredModules,
} from '../../core/registry';
import { estimateStorageBytes, exportAllStorageData } from '../../core/storage';
import type { ModuleCategory, RegisteredModule, ShellPersistedState } from '../../core/types';
import {
  Button,
  Card,
  ConfirmDialog,
  ModuleMark,
  Notice,
  StatusBadge,
  Switch,
  levelLabel,
} from '../../ui/components';
import { ErrorBoundary } from '../../ui/ErrorBoundary';
import { requestPermissionWithShellSync, sendShellMessage } from '../../ui/shellClient';

type DashboardTab = 'marketplace' | 'my-modules' | 'settings' | 'privacy' | 'onboarding' | 'detail';

const OPTIONAL_PERMISSION_LABELS: Record<string, string> = {
  downloads: 'Downloads',
  tabs: 'Browsing activity (Usage Tracker)',
  idle: 'Idle detection',
  notifications: 'Notifications',
};

function formatOptionalPermission(perm: string): string {
  return OPTIONAL_PERMISSION_LABELS[perm] ?? perm;
}

function formatServerStatus(res: Awaited<ReturnType<typeof postAiJson>>): string {
  if (res.ok) {
    return 'Connected';
  }
  switch (res.error.code) {
    case 'NETWORK':
      return "Offline: can't reach the server";
    case 'TIMEOUT':
      return 'Offline: server timed out';
    case 'SERVER_ERROR':
      return 'Offline: server error';
    case 'RATE_LIMITED':
      return 'Offline: rate limited';
    case 'BAD_REQUEST':
      return 'Offline: server rejected check';
    case 'ABORTED':
      return 'Offline: check cancelled';
    case 'MISSING_KEY':
      return 'Connected, missing GEMINI_API_KEY in server/.env';
    case 'FORBIDDEN_ORIGIN':
      return 'Offline: extension origin blocked by server CORS';
    case 'EMPTY_RESPONSE':
    case 'TRUNCATED_EMPTY':
    case 'BLOCKED_RESPONSE':
    case 'PAYLOAD_TOO_LARGE':
      return res.error.message;
  }
}

const CATEGORIES: ('All' | ModuleCategory)[] = [
  'All',
  'Daily Use',
  'Productivity',
  'Reading',
  'AI',
  'Developer',
];

export function DashboardApp() {
  const modules = useMemo(() => getRegisteredModules(), []);
  const profile = useMemo(() => getActiveBuildProfile(), []);
  const privacyEntries = useMemo(() => getPrivacyReportEntries(), []);

  const [state, setState] = useState<ShellPersistedState | null>(null);
  const [tab, setTab] = useState<DashboardTab>(() =>
    window.location.hash === '#onboarding' ? 'onboarding' : 'marketplace',
  );
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'All' | ModuleCategory>('All');
  const [addConfirmTarget, setAddConfirmTarget] = useState<RegisteredModule | null>(null);
  const [removeConfirmTarget, setRemoveConfirmTarget] = useState<RegisteredModule | null>(null);
  const [deleteAllConfirm, setDeleteAllConfirm] = useState(false);

  // Onboarding state
  const [onboardingStep, setOnboardingStep] = useState<1 | 2 | 3>(1);
  const [selectedPack, setSelectedPack] = useState<
    'Daily Use' | 'Productivity' | 'Reading' | 'Developer' | 'custom'
  >('Daily Use');

  // Settings state
  const [storageBytes, setStorageBytes] = useState<number>(0);
  const [grantedExtras, setGrantedExtras] = useState<string[]>([]);
  const [serverInput, setServerInput] = useState('');
  const [serverStatus, setServerStatus] = useState<string>('Not checked');
  const [settingsMessage, setSettingsMessage] = useState<string | null>(null);

  async function refreshAll(): Promise<void> {
    const [shellRes, bytes, perms] = await Promise.all([
      sendShellMessage({ type: 'shell:reconcilePermissions' }),
      estimateStorageBytes(),
      chrome.permissions.getAll(),
    ]);
    if (shellRes.ok && shellRes.state) {
      setState(shellRes.state);
      setServerInput(shellRes.state.aiServerUrl);
    }
    setStorageBytes(bytes);
    const optionalSet = new Set(['tabs', 'idle', 'downloads', 'notifications']);
    setGrantedExtras((perms.permissions ?? []).filter((p) => optionalSet.has(p)));
  }

  useEffect(() => {
    void Promise.all([
      sendShellMessage({ type: 'shell:reconcilePermissions' }),
      estimateStorageBytes(),
      chrome.permissions.getAll(),
    ]).then(([shellRes, bytes, perms]) => {
      if (shellRes.ok && shellRes.state) {
        setState(shellRes.state);
        setServerInput(shellRes.state.aiServerUrl);
      }
      setStorageBytes(bytes);
      const optionalSet = new Set(['tabs', 'idle', 'downloads', 'notifications']);
      setGrantedExtras((perms.permissions ?? []).filter((p) => optionalSet.has(p)));
    });
  }, []);

  const addedModules = useMemo(() => {
    if (!state) {
      return [];
    }
    return modules.filter((m) => state.modules[m.def.id]?.added);
  }, [modules, state]);

  const onCount = useMemo(() => {
    if (!state) {
      return 0;
    }
    return addedModules.filter((m) => {
      const s = state.modules[m.def.id];
      return s?.enabled && s.status === 'on';
    }).length;
  }, [addedModules, state]);

  const filteredMarketplace = useMemo(() => {
    const q = search.trim().toLowerCase();
    return modules.filter((m) => {
      if (category !== 'All' && m.def.category !== category) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        m.def.name.toLowerCase().includes(q) ||
        m.def.description.toLowerCase().includes(q) ||
        m.def.category.toLowerCase().includes(q)
      );
    });
  }, [modules, search, category]);

  const selectedModule = useMemo(
    () => modules.find((m) => m.def.id === selectedModuleId) ?? null,
    [modules, selectedModuleId],
  );

  async function handleConfirmAdd(entry: RegisteredModule): Promise<void> {
    setAddConfirmTarget(null);
    if (entry.def.permissions.length > 0 && !entry.def.requiresSiteAccess) {
      await requestPermissionWithShellSync({
        moduleId: entry.def.id,
        permissions: entry.def.permissions,
        onUpdated: (nextState) => {
          setState(nextState);
        },
      });
      await refreshAll();
      return;
    }
    const res = await sendShellMessage({ type: 'shell:addModule', moduleId: entry.def.id });
    if (res.ok && res.state) {
      setState(res.state);
    }
    await refreshAll();
  }

  async function handleToggleModule(moduleId: string, nextOn: boolean): Promise<void> {
    const res = await sendShellMessage({
      type: nextOn ? 'shell:enableModule' : 'shell:disableModule',
      moduleId,
    });
    if (res.ok && res.state) {
      setState(res.state);
    }
    await refreshAll();
  }

  async function handleConfirmRemove(entry: RegisteredModule): Promise<void> {
    setRemoveConfirmTarget(null);
    const res = await sendShellMessage({ type: 'shell:removeModule', moduleId: entry.def.id });
    if (res.ok && res.state) {
      setState(res.state);
    }
    await refreshAll();
  }

  async function handleExportData(): Promise<void> {
    const data = await exportAllStorageData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'layerslift-backup.json';
    link.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
    setSettingsMessage('Exported LayersLift data.');
  }

  async function handleImportFile(file: File): Promise<void> {
    try {
      const text = await file.text();
      const payload: unknown = JSON.parse(text);
      const res = await sendShellMessage({ type: 'shell:importData', payload });
      if (res.ok && res.state) {
        setState(res.state);
        setSettingsMessage('Imported backup data.');
      } else {
        setSettingsMessage(res.error ?? 'Import failed.');
      }
    } catch (err) {
      setSettingsMessage(err instanceof Error ? err.message : 'Invalid JSON file.');
    }
    await refreshAll();
  }

  const enabledMenuItems = useMemo(() => {
    if (!state) {
      return [];
    }
    const list: { key: string; moduleName: string; title: string }[] = [];
    for (const m of modules) {
      const s = state.modules[m.def.id];
      if (s?.enabled && s.status === 'on' && m.def.contextMenus) {
        for (const item of m.def.contextMenus) {
          list.push({
            key: `${m.def.id}:${item.id}`,
            moduleName: m.def.name,
            title: item.title,
          });
        }
      }
    }
    return list;
  }, [modules, state]);

  useEffect(() => {
    if (tab !== 'settings' || !serverInput) {
      return;
    }
    let cancelled = false;
    void postAiJson({ baseUrl: serverInput, path: '/health', timeoutMs: 2500 }).then((health) => {
      if (!cancelled) {
        setServerStatus(formatServerStatus(health));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [tab, serverInput]);

  const grantedSites = useMemo(() => {
    if (!state) {
      return [];
    }
    const items: { moduleId: string; moduleName: string; origin: string }[] = [];
    for (const m of modules) {
      const s = state.modules[m.def.id];
      for (const origin of s?.grantedOrigins ?? []) {
        items.push({ moduleId: m.def.id, moduleName: m.def.name, origin });
      }
    }
    return items;
  }, [modules, state]);

  if (!state) {
    return (
      <main className="ll-main">
        <p>Loading LayersLift...</p>
      </main>
    );
  }

  return (
    <div className="ll-dashboard">
      <aside className="ll-sidebar" aria-label="Dashboard navigation">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <img src="/icon-32.png" alt="" width={22} height={22} />
            <strong style={{ fontSize: '18px' }}>LayersLift</strong>
          </div>
          <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>Profile: {profile}</div>
        </div>
        <nav className="ll-nav">
          <Button
            className="ll-nav-btn"
            aria-current={tab === 'marketplace' || tab === 'detail' ? 'page' : undefined}
            onClick={() => {
              setTab('marketplace');
            }}
          >
            Marketplace
          </Button>
          <Button
            className="ll-nav-btn"
            aria-current={tab === 'my-modules' ? 'page' : undefined}
            onClick={() => {
              setTab('my-modules');
            }}
          >
            My modules ({addedModules.length})
          </Button>
          <Button
            className="ll-nav-btn"
            aria-current={tab === 'settings' ? 'page' : undefined}
            onClick={() => {
              setTab('settings');
            }}
          >
            Settings
          </Button>
          <Button
            className="ll-nav-btn"
            aria-current={tab === 'privacy' ? 'page' : undefined}
            onClick={() => {
              setTab('privacy');
            }}
          >
            Privacy
          </Button>
          <Button
            className="ll-nav-btn"
            aria-current={tab === 'onboarding' ? 'page' : undefined}
            onClick={() => {
              setOnboardingStep(1);
              setTab('onboarding');
            }}
          >
            Onboarding
          </Button>
        </nav>
        <Card>
          <strong style={{ display: 'block', marginBottom: '6px', fontSize: '13px' }}>
            Access levels
          </strong>
          <ul
            style={{ margin: 0, paddingLeft: '16px', fontSize: '12px', color: 'var(--ink-muted)' }}
          >
            <li>L0 · Storage only</li>
            <li>L1 · Current tab, when you click</li>
            <li>L2 · Changes pages on allowed sites</li>
            <li>L3 · Background activity, opt-in</li>
          </ul>
        </Card>
      </aside>

      <main className="ll-main">
        <ErrorBoundary label="Dashboard">
          {tab === 'marketplace' ? (
            <section aria-labelledby="mp-heading">
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'flex-end',
                  gap: '12px',
                  marginBottom: '16px',
                }}
              >
                <div>
                  <h1 id="mp-heading" style={{ margin: '0 0 4px', fontSize: '24px' }}>
                    Marketplace
                  </h1>
                  <p style={{ margin: 0, color: 'var(--ink-muted)' }}>
                    Every module ships inside LayersLift. Adding one switches it on; nothing is
                    downloaded.
                  </p>
                </div>
                <div style={{ minWidth: '240px' }}>
                  <label
                    htmlFor="mp-search"
                    style={{ display: 'block', fontSize: '12px', marginBottom: '4px' }}
                  >
                    Search modules
                  </label>
                  <input
                    id="mp-search"
                    className="ll-input"
                    type="search"
                    placeholder="Name or task"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                    }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
                {CATEGORIES.map((cat) => (
                  <Button
                    key={cat}
                    variant={category === cat ? 'primary' : 'default'}
                    aria-pressed={category === cat}
                    onClick={() => {
                      setCategory(cat);
                    }}
                  >
                    {cat}
                  </Button>
                ))}
              </div>

              {filteredMarketplace.length === 0 ? (
                <Card>
                  <p style={{ margin: '0 0 8px' }}>
                    No modules match &ldquo;{search || category}&rdquo;.
                  </p>
                  <Button
                    onClick={() => {
                      setSearch('');
                      setCategory('All');
                    }}
                  >
                    Clear filters
                  </Button>
                </Card>
              ) : (
                <div className="ll-grid-3">
                  {filteredMarketplace.map((entry) => {
                    const modState = state.modules[entry.def.id];
                    const isAdded = Boolean(modState?.added);
                    return (
                      <Card key={entry.def.id}>
                        <div
                          style={{
                            display: 'flex',
                            gap: '12px',
                            alignItems: 'center',
                            marginBottom: '8px',
                          }}
                        >
                          <ModuleMark mark={entry.def.mark} />
                          <div>
                            <div style={{ fontWeight: 600 }}>{entry.def.name}</div>
                            <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                              {entry.def.category} · {levelLabel(entry.def.level)}
                            </div>
                          </div>
                        </div>
                        <p style={{ margin: '0 0 12px', fontSize: '13px', minHeight: '38px' }}>
                          {entry.def.description}
                        </p>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          {isAdded ? (
                            <Button
                              style={{ flex: 1 }}
                              onClick={() => {
                                setTab('my-modules');
                              }}
                            >
                              Added · Manage
                            </Button>
                          ) : (
                            <Button
                              variant="primary"
                              style={{ flex: 1 }}
                              onClick={() => {
                                setAddConfirmTarget(entry);
                              }}
                            >
                              Add module
                            </Button>
                          )}
                          <Button
                            onClick={() => {
                              setSelectedModuleId(entry.def.id);
                              setTab('detail');
                            }}
                          >
                            Details
                          </Button>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              )}
            </section>
          ) : null}

          {tab === 'detail' && selectedModule ? (
            <section aria-labelledby="detail-heading">
              <Button
                style={{ marginBottom: '16px' }}
                onClick={() => {
                  setTab('marketplace');
                }}
              >
                Back to Marketplace
              </Button>
              <div className="ll-grid-3">
                <Card>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                      <ModuleMark mark={selectedModule.def.mark} />
                      <div>
                        <h1 id="detail-heading" style={{ margin: 0, fontSize: '18px' }}>
                          {selectedModule.def.name}
                        </h1>
                        <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                          {selectedModule.def.category} · {levelLabel(selectedModule.def.level)}
                        </div>
                      </div>
                    </div>
                    {state.modules[selectedModule.def.id]?.added ? (
                      <Switch
                        checked={Boolean(state.modules[selectedModule.def.id]?.enabled)}
                        label={`Toggle ${selectedModule.def.name}`}
                        onChange={(next) => {
                          void handleToggleModule(selectedModule.def.id, next);
                        }}
                      />
                    ) : null}
                  </div>
                  <p style={{ marginTop: '12px' }}>{selectedModule.def.description}</p>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {state.modules[selectedModule.def.id]?.added ? (
                      <Button
                        variant="danger"
                        onClick={() => {
                          setRemoveConfirmTarget(selectedModule);
                        }}
                      >
                        Remove module
                      </Button>
                    ) : (
                      <Button
                        variant="primary"
                        onClick={() => {
                          setAddConfirmTarget(selectedModule);
                        }}
                      >
                        Add module
                      </Button>
                    )}
                  </div>
                </Card>

                <Card>
                  <h2 style={{ marginTop: 0, fontSize: '16px' }}>What it can do and see</h2>
                  <dl style={{ margin: 0, fontSize: '13px' }}>
                    <dt style={{ fontWeight: 600 }}>Reads</dt>
                    <dd style={{ margin: '0 0 8px', color: 'var(--ink-muted)' }}>
                      {selectedModule.def.privacy?.reads ?? 'Only when you use it'}
                    </dd>
                    <dt style={{ fontWeight: 600 }}>Stored on device</dt>
                    <dd style={{ margin: '0 0 8px', color: 'var(--ink-muted)' }}>
                      {selectedModule.def.privacy?.stores ?? `mod:${selectedModule.def.id}:*`}
                    </dd>
                    <dt style={{ fontWeight: 600 }}>Sent off device</dt>
                    <dd style={{ margin: '0 0 8px', color: 'var(--ink-muted)' }}>
                      {selectedModule.def.privacy?.sends ?? 'Nothing leaves your device'}
                    </dd>
                    <dt style={{ fontWeight: 600 }}>Adds to Chrome</dt>
                    <dd style={{ margin: 0, color: 'var(--ink-muted)' }}>
                      Side panel: {selectedModule.def.surfaces.includes('sidepanel') ? 'Yes' : 'No'}{' '}
                      · Right-click item:{' '}
                      {(selectedModule.def.contextMenus?.length ?? 0) > 0 ? 'Yes' : 'No'}
                    </dd>
                  </dl>
                </Card>

                <Card>
                  <h2 style={{ marginTop: 0, fontSize: '16px' }}>Works with</h2>
                  {selectedModule.def.privacy?.worksWith &&
                  selectedModule.def.privacy.worksWith.length > 0 ? (
                    <ul style={{ paddingLeft: '18px', margin: 0 }}>
                      {selectedModule.def.privacy.worksWith.map((w) => (
                        <li key={w.moduleId}>{w.label}</li>
                      ))}
                    </ul>
                  ) : (
                    <p style={{ margin: 0, color: 'var(--ink-muted)' }}>
                      Standalone module. Does not require other modules.
                    </p>
                  )}
                </Card>
              </div>
            </section>
          ) : null}

          {tab === 'my-modules' ? (
            <section aria-labelledby="mm-heading">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '12px',
                  marginBottom: '16px',
                }}
              >
                <div>
                  <h1 id="mm-heading" style={{ margin: '0 0 4px', fontSize: '24px' }}>
                    My modules
                  </h1>
                  <p style={{ margin: 0, color: 'var(--ink-muted)' }}>
                    {onCount} of {addedModules.length} added modules switched on
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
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
                </div>
              </div>

              {addedModules.length === 0 ? (
                <Card>
                  <p style={{ margin: '0 0 12px' }}>
                    You have not added any modules yet. Nothing runs until you add one.
                  </p>
                  <Button
                    variant="primary"
                    onClick={() => {
                      setTab('marketplace');
                    }}
                  >
                    Browse Marketplace
                  </Button>
                </Card>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {addedModules.map((entry) => {
                    const modState = state.modules[entry.def.id];
                    if (!modState) return null;
                    return (
                      <Card key={entry.def.id}>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '12px',
                          }}
                        >
                          <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                            <ModuleMark mark={entry.def.mark} />
                            <div>
                              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                <strong>{entry.def.name}</strong>
                                <StatusBadge status={modState.status} />
                                {(entry.def.requiresSiteAccess || entry.def.level === 2) &&
                                modState.grantedOrigins.length === 0 ? (
                                  <span className="ll-badge">Allow on a site</span>
                                ) : null}
                              </div>
                              <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                                {entry.def.category} · {levelLabel(entry.def.level)}
                              </div>
                            </div>
                          </div>

                          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                            <Switch
                              checked={modState.enabled}
                              label={`Switch ${entry.def.name}`}
                              onChange={(next) => {
                                void handleToggleModule(entry.def.id, next);
                              }}
                            />
                            <Button
                              variant="danger"
                              onClick={() => {
                                setRemoveConfirmTarget(entry);
                              }}
                            >
                              Remove
                            </Button>
                          </div>
                        </div>

                        {modState.status === 'permission_denied' ? (
                          <div style={{ marginTop: '12px' }}>
                            <Notice tone="danger">
                              {entry.def.name} needs access before it can turn on.
                              <div style={{ marginTop: '8px' }}>
                                <Button
                                  onClick={() => {
                                    void handleConfirmAdd(entry);
                                  }}
                                >
                                  Try again
                                </Button>
                              </div>
                            </Notice>
                          </div>
                        ) : null}

                        {(entry.def.requiresSiteAccess || entry.def.level === 2) &&
                        modState.grantedOrigins.length === 0 &&
                        modState.status !== 'permission_denied' ? (
                          <div style={{ marginTop: '12px' }}>
                            <Notice>
                              Allow on a site: open the toolbar popup on a webpage to allow this
                              module on that site.
                            </Notice>
                          </div>
                        ) : null}

                        {modState.status === 'error' ? (
                          <div style={{ marginTop: '12px' }}>
                            <Notice tone="danger">
                              <strong>{entry.def.name} · Error.</strong> Other modules are not
                              affected.
                              {modState.errorMessage ? (
                                <div
                                  className="ll-mono"
                                  style={{ fontSize: '12px', marginTop: '4px' }}
                                >
                                  {modState.errorMessage}
                                </div>
                              ) : null}
                              <div style={{ marginTop: '8px' }}>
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
                              </div>
                            </Notice>
                          </div>
                        ) : null}

                        {modState.status === 'reload_required' ? (
                          <div style={{ marginTop: '12px' }}>
                            <Notice>
                              Reload open tabs to finish turning off {entry.def.name}.
                            </Notice>
                          </div>
                        ) : null}
                      </Card>
                    );
                  })}
                </div>
              )}
            </section>
          ) : null}

          {tab === 'settings' ? (
            <section aria-labelledby="settings-heading">
              <h1 id="settings-heading" style={{ marginTop: 0, fontSize: '24px' }}>
                Settings
              </h1>
              {settingsMessage ? (
                <div style={{ marginBottom: '12px' }}>
                  <Notice>{settingsMessage}</Notice>
                </div>
              ) : null}
              <div className="ll-grid-3">
                <Card>
                  <h2 style={{ marginTop: 0, fontSize: '16px' }}>General and menus</h2>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: '12px',
                    }}
                  >
                    <label htmlFor="badge-toggle">Show a badge on the toolbar icon</label>
                    <Switch
                      id="badge-toggle"
                      checked={state.showBadge}
                      label="Show a badge on the toolbar icon"
                      onChange={(next) => {
                        void sendShellMessage({
                          type: 'shell:updateSettings',
                          patch: { showBadge: next },
                        }).then((res) => {
                          if (res.ok && res.state) setState(res.state);
                        });
                      }}
                    />
                  </div>
                  <h3 style={{ fontSize: '14px', marginBottom: '6px' }}>Right-click menu</h3>
                  {enabledMenuItems.length === 0 ? (
                    <p style={{ margin: '0 0 12px', color: 'var(--ink-muted)', fontSize: '13px' }}>
                      No right-click items active. Items for modules that are off are hidden.
                    </p>
                  ) : (
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        marginBottom: '12px',
                      }}
                    >
                      {enabledMenuItems.map((item) => {
                        const checked = !state.disabledMenuItems.includes(item.key);
                        const inputId = `menu-toggle-${item.key}`;
                        return (
                          <label
                            key={item.key}
                            htmlFor={inputId}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '8px',
                              minHeight: '44px',
                              fontSize: '13px',
                              cursor: 'pointer',
                            }}
                          >
                            <input
                              id={inputId}
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const nextDisabled = e.target.checked
                                  ? state.disabledMenuItems.filter((k) => k !== item.key)
                                  : [...state.disabledMenuItems, item.key];
                                void sendShellMessage({
                                  type: 'shell:updateSettings',
                                  patch: { disabledMenuItems: nextDisabled },
                                }).then((res) => {
                                  if (res.ok && res.state) setState(res.state);
                                });
                              }}
                            />
                            <span>
                              {item.title} ({item.moduleName})
                            </span>
                          </label>
                        );
                      })}
                      <p style={{ margin: 0, color: 'var(--ink-muted)', fontSize: '12px' }}>
                        Items for modules that are off are hidden.
                      </p>
                    </div>
                  )}
                  <h3 style={{ fontSize: '14px', marginBottom: '6px' }}>Shortcuts</h3>
                  <Button
                    onClick={() => {
                      void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
                    }}
                  >
                    Open Chrome shortcut settings
                  </Button>
                </Card>

                <Card>
                  <h2 style={{ marginTop: 0, fontSize: '16px' }}>Permissions</h2>
                  <h3 style={{ fontSize: '14px', marginBottom: '6px' }}>Site access</h3>
                  {grantedSites.length === 0 ? (
                    <p style={{ margin: '0 0 12px', color: 'var(--ink-muted)', fontSize: '13px' }}>
                      No per-site access granted.
                    </p>
                  ) : (
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        marginBottom: '12px',
                      }}
                    >
                      {grantedSites.map((s) => (
                        <div
                          key={`${s.moduleId}-${s.origin}`}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '8px',
                          }}
                        >
                          <span style={{ fontSize: '13px' }}>
                            {s.moduleName} · {s.origin}
                          </span>
                          <Button
                            onClick={() => {
                              void sendShellMessage({
                                type: 'shell:revokeOrigin',
                                moduleId: s.moduleId,
                                origin: s.origin,
                              }).then((res) => {
                                if (res.ok && res.state) setState(res.state);
                              });
                            }}
                          >
                            Revoke
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}

                  <h3 style={{ fontSize: '14px', marginBottom: '6px' }}>Extra permissions</h3>
                  {grantedExtras.length === 0 ? (
                    <p style={{ margin: '0 0 12px', color: 'var(--ink-muted)', fontSize: '13px' }}>
                      No optional permissions granted yet (Downloads, Browsing activity, Idle
                      detection, Notifications).
                    </p>
                  ) : (
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        marginBottom: '12px',
                      }}
                    >
                      {grantedExtras.map((perm) => (
                        <div
                          key={perm}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '8px',
                          }}
                        >
                          <span style={{ fontSize: '13px' }}>{formatOptionalPermission(perm)}</span>
                          <Button
                            onClick={() => {
                              void sendShellMessage({
                                type: 'shell:revokePermission',
                                permission: perm,
                              }).then(async (res) => {
                                if (res.ok && res.state) setState(res.state);
                                await refreshAll();
                              });
                            }}
                          >
                            Revoke
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                  <Notice>Revoking switches off the features that need it.</Notice>
                </Card>

                <Card>
                  <h2 style={{ marginTop: 0, fontSize: '16px' }}>Data and AI server</h2>
                  <p style={{ marginTop: 0, fontSize: '13px' }}>
                    Storage used:{' '}
                    <strong className="ll-mono">{(storageBytes / 1024).toFixed(1)} KB</strong>
                  </p>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                      marginBottom: '16px',
                    }}
                  >
                    <Button
                      onClick={() => {
                        void handleExportData();
                      }}
                    >
                      Export all data
                    </Button>
                    <label htmlFor="import-json" className="ll-btn" style={{ cursor: 'pointer' }}>
                      Import data
                      <input
                        id="import-json"
                        type="file"
                        accept="application/json"
                        className="ll-sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            void handleImportFile(file);
                          }
                        }}
                      />
                    </label>
                  </div>

                  <label
                    htmlFor="ai-server-url"
                    style={{ display: 'block', marginBottom: '4px', fontWeight: 500 }}
                  >
                    AI server address
                  </label>
                  <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                    <input
                      id="ai-server-url"
                      className="ll-input"
                      type="url"
                      value={serverInput}
                      onChange={(e) => {
                        setServerInput(e.target.value);
                      }}
                    />
                    <Button
                      onClick={() => {
                        void sendShellMessage({
                          type: 'shell:updateSettings',
                          patch: { aiServerUrl: serverInput },
                        }).then(async () => {
                          const health = await postAiJson({
                            baseUrl: serverInput,
                            path: '/health',
                            timeoutMs: 3000,
                          });
                          setServerStatus(formatServerStatus(health));
                        });
                      }}
                    >
                      Save &amp; check
                    </Button>
                  </div>
                  <p style={{ fontSize: '13px', margin: '0 0 8px' }}>Status: {serverStatus}</p>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: '12px',
                    }}
                  >
                    <label htmlFor="preview-before-send">Preview before anything is sent</label>
                    <Switch
                      id="preview-before-send"
                      checked={state.previewBeforeSend}
                      label="Preview before anything is sent"
                      onChange={(next) => {
                        void sendShellMessage({
                          type: 'shell:updateSettings',
                          patch: { previewBeforeSend: next },
                        }).then((res) => {
                          if (res.ok && res.state) setState(res.state);
                        });
                      }}
                    />
                  </div>
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: '1px solid var(--tan)',
                      marginBottom: '12px',
                      fontSize: '12px',
                    }}
                  >
                    <strong>Leaves your device</strong>
                    <div style={{ color: 'var(--ink-muted)' }}>AI Page Assistant only.</div>
                  </div>
                  <Button
                    variant="danger"
                    style={{ width: '100%' }}
                    onClick={() => {
                      setDeleteAllConfirm(true);
                    }}
                  >
                    Delete all data
                  </Button>
                </Card>
              </div>
            </section>
          ) : null}

          {tab === 'privacy' ? (
            <section aria-labelledby="privacy-heading">
              <h1 id="privacy-heading" style={{ marginTop: 0, fontSize: '24px' }}>
                Privacy overview
              </h1>
              <p style={{ color: 'var(--ink-muted)' }}>
                Generated directly from module definitions. Data stays on your device unless a
                module clearly states what it sends.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {privacyEntries.map((item) => (
                  <Card key={item.id}>
                    <div
                      style={{
                        display: 'flex',
                        gap: '12px',
                        alignItems: 'center',
                        marginBottom: '8px',
                      }}
                    >
                      <ModuleMark mark={item.mark} />
                      <div>
                        <strong>{item.name}</strong>
                        <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                          {levelLabel(item.level)}
                        </div>
                      </div>
                    </div>
                    <div className="ll-grid-3" style={{ fontSize: '13px' }}>
                      <div>
                        <strong>Reads:</strong> {item.reads}
                      </div>
                      <div>
                        <strong>Stores:</strong> {item.stores}
                      </div>
                      <div>
                        <strong>Sends:</strong> {item.sends}
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          ) : null}

          {tab === 'onboarding' ? (
            <section aria-labelledby="onb-heading" style={{ maxWidth: '560px' }}>
              <Card>
                {onboardingStep === 1 ? (
                  <>
                    <p style={{ marginTop: 0, fontSize: '12px', color: 'var(--ink-muted)' }}>
                      Step 1 of 3 · Welcome
                    </p>
                    <h1 id="onb-heading" style={{ marginTop: 0, fontSize: '24px' }}>
                      Welcome to LayersLift
                    </h1>
                    <p>One extension. Add only the modules you use.</p>
                    <ul>
                      <li>Nothing is on yet</li>
                      <li>Each module states what it can access</li>
                      <li>Remove any module at any time</li>
                    </ul>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <Button
                        variant="primary"
                        onClick={() => {
                          setOnboardingStep(2);
                        }}
                      >
                        Get started
                      </Button>
                      <Button
                        onClick={() => {
                          void sendShellMessage({ type: 'shell:completeOnboarding' }).then(
                            (res) => {
                              if (res.ok && res.state) setState(res.state);
                              setTab('marketplace');
                            },
                          );
                        }}
                      >
                        Skip
                      </Button>
                    </div>
                  </>
                ) : null}

                {onboardingStep === 2 ? (
                  <>
                    <p style={{ marginTop: 0, fontSize: '12px', color: 'var(--ink-muted)' }}>
                      Step 2 of 3 · Starter pack
                    </p>
                    <h1 id="onb-heading" style={{ marginTop: 0, fontSize: '22px' }}>
                      Pick a starting point
                    </h1>
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        marginBottom: '12px',
                      }}
                    >
                      {(
                        ['Daily Use', 'Productivity', 'Reading', 'Developer', 'custom'] as const
                      ).map((pack) => (
                        <Button
                          key={pack}
                          variant={selectedPack === pack ? 'primary' : 'default'}
                          onClick={() => {
                            setSelectedPack(pack);
                          }}
                        >
                          {pack === 'custom' ? 'I will choose myself' : pack}
                        </Button>
                      ))}
                    </div>
                    <p style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>
                      Modules needing extra permission ask when you first use them.
                    </p>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <Button
                        onClick={() => {
                          setOnboardingStep(1);
                        }}
                      >
                        Back
                      </Button>
                      <Button
                        variant="primary"
                        onClick={() => {
                          const packModuleIds =
                            selectedPack === 'custom'
                              ? []
                              : modules
                                  .filter(
                                    (m) => m.def.category === selectedPack && m.def.level <= 1,
                                  )
                                  .map((m) => m.def.id);
                          void sendShellMessage({
                            type: 'shell:applyStarterPack',
                            moduleIds: packModuleIds,
                          }).then((res) => {
                            if (res.ok && res.state) setState(res.state);
                            setOnboardingStep(3);
                          });
                        }}
                      >
                        Add selected
                      </Button>
                    </div>
                  </>
                ) : null}

                {onboardingStep === 3 ? (
                  <>
                    <p style={{ marginTop: 0, fontSize: '12px', color: 'var(--ink-muted)' }}>
                      Step 3 of 3 · Pin and try
                    </p>
                    <h1 id="onb-heading" style={{ marginTop: 0, fontSize: '22px' }}>
                      You are set
                    </h1>
                    <Notice>
                      Pin LayersLift from Chrome&apos;s Extensions toolbar menu for quick switches.
                    </Notice>
                    <p>
                      Modules added: <strong>{addedModules.length}</strong>
                    </p>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <Button
                        onClick={() => {
                          setOnboardingStep(2);
                        }}
                      >
                        Back
                      </Button>
                      <Button
                        variant="primary"
                        onClick={() => {
                          setTab('marketplace');
                        }}
                      >
                        Open dashboard
                      </Button>
                    </div>
                  </>
                ) : null}
              </Card>
            </section>
          ) : null}
        </ErrorBoundary>
      </main>

      <ConfirmDialog
        open={addConfirmTarget !== null}
        title={addConfirmTarget ? `Add ${addConfirmTarget.def.name}` : ''}
        {...(addConfirmTarget?.def.description
          ? { description: addConfirmTarget.def.description }
          : {})}
        confirmLabel={
          addConfirmTarget?.def.requiresSiteAccess ? 'Add (off until site allowed)' : 'Add module'
        }
        onCancel={() => {
          setAddConfirmTarget(null);
        }}
        onConfirm={() => {
          if (addConfirmTarget) {
            void handleConfirmAdd(addConfirmTarget);
          }
        }}
      >
        {addConfirmTarget ? (
          <Notice>
            <strong>Access:</strong> {levelLabel(addConfirmTarget.def.level)}.{' '}
            {addConfirmTarget.def.requiresSiteAccess
              ? 'Per-site only: this module starts off. Open the toolbar popup on a site you want to allow.'
              : (addConfirmTarget.def.privacy?.reads ?? 'Runs only when you use it.')}
          </Notice>
        ) : null}
      </ConfirmDialog>

      <ConfirmDialog
        open={removeConfirmTarget !== null}
        title={removeConfirmTarget ? `Remove ${removeConfirmTarget.def.name}?` : ''}
        description="This turns the module off, deletes all of its saved data, and revokes any permissions no other module uses."
        confirmLabel="Remove"
        confirmVariant="danger"
        onCancel={() => {
          setRemoveConfirmTarget(null);
        }}
        onConfirm={() => {
          if (removeConfirmTarget) {
            void handleConfirmRemove(removeConfirmTarget);
          }
        }}
      />

      <ConfirmDialog
        open={deleteAllConfirm}
        title="Delete all LayersLift data?"
        description="This removes every module, deletes all saved data, and resets settings."
        confirmLabel="Delete all"
        confirmVariant="danger"
        onCancel={() => {
          setDeleteAllConfirm(false);
        }}
        onConfirm={() => {
          setDeleteAllConfirm(false);
          void sendShellMessage({ type: 'shell:deleteAllData' }).then(async (res) => {
            if (res.ok && res.state) setState(res.state);
            setSettingsMessage('All LayersLift data deleted.');
            await refreshAll();
          });
        }}
      />
    </div>
  );
}
