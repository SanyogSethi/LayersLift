import type { ComponentType } from 'react';
import type { BuildProfile } from './profiles';

export type ModuleCategory = 'Daily Use' | 'Productivity' | 'Reading' | 'AI' | 'Developer';
export type ModuleLevel = 0 | 1 | 2 | 3;
export type ModuleSurface = 'popup' | 'page' | 'sidepanel' | 'overlay';

export type ModuleLifecycleStatus =
  'off' | 'on' | 'paused' | 'permission_denied' | 'error' | 'reload_required';

export interface ModuleContextMenuDef {
  id: string;
  title: string;
  contexts: ('selection' | 'page' | 'link')[];
}

export interface ModulePrivacyMeta {
  reads: string;
  stores: string;
  sends: string;
  addsToChrome: {
    sidePanel: boolean;
    contextMenu: boolean;
    badge?: boolean;
  };
  worksWith?: { moduleId: string; label: string }[];
}

export type ModulePermission =
  | 'storage'
  | 'activeTab'
  | 'scripting'
  | 'contextMenus'
  | 'alarms'
  | 'sidePanel'
  | 'tts'
  | 'offscreen'
  | 'tabs'
  | 'idle'
  | 'downloads'
  | 'notifications';

export interface ModuleStorageApi {
  get<T>(key: string, fallback: T): Promise<T>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  clearAll(): Promise<void>;
}

export interface ModuleAlarmsApi {
  create(
    name: string,
    alarmInfo:
      | { delayInMinutes: number; periodInMinutes?: number }
      | { when: number; periodInMinutes?: number }
      | { periodInMinutes: number },
  ): Promise<void>;
  clear(name: string): Promise<boolean>;
  clearAll(): Promise<void>;
  get(name: string): Promise<{ name: string; scheduledTime: number } | undefined>;
}

export interface ModuleMenusApi {
  sync(): Promise<void>;
}

export interface ModuleMessagingApi {
  sendToBackground(type: string, payload?: unknown): Promise<unknown>;
  sendToTab(tabId: number, type: string, payload?: unknown): Promise<unknown>;
}

export interface ModuleOverlayApi {
  mountFrame(options: {
    framePath: string;
    width?: number;
    height?: number;
    selectionRect?: { left: number; top: number; width: number; height: number };
    title: string;
  }): () => void;
  unmount(): void;
}

export interface ModulePermissionsApi {
  hasGranted(spec: { permissions?: string[]; origins?: string[] }): Promise<boolean>;
  requestFromGesture(spec: { permissions?: string[]; origins?: string[] }): Promise<{
    granted: boolean;
    pending: boolean;
  }>;
}

export interface ModuleLocksApi {
  acquire(
    resource: 'pick-mode' | 'keyboard-focus' | 'speech' | 'capture',
    onRevoke?: () => void,
  ): Promise<boolean>;
  release(resource: 'pick-mode' | 'keyboard-focus' | 'speech' | 'capture'): void;
  isHeldByOther(resource: 'pick-mode' | 'keyboard-focus' | 'speech' | 'capture'): boolean;
}

export interface ModuleEventsApi {
  emit(eventName: string, payload: unknown): Promise<void>;
  on(eventName: string, handler: (payload: unknown) => void | Promise<void>): () => void;
}

export interface ModuleContext {
  readonly moduleId: string;
  readonly storage: ModuleStorageApi;
  readonly alarms: ModuleAlarmsApi;
  readonly menus: ModuleMenusApi;
  readonly messaging: ModuleMessagingApi;
  readonly permissions: ModulePermissionsApi;
  readonly locks: ModuleLocksApi;
  readonly events: ModuleEventsApi;
  logError(err: unknown, context?: string): void;
}

/**
 * Frozen Module Contract (Section 3 of docs/MASTER_PROMPT.md).
 * The shell inspects only this definition and never branches on a module ID.
 */
export interface ModuleDef {
  id: string;
  name: string;
  mark: string;
  description: string;
  category: ModuleCategory;
  level: ModuleLevel;
  permissions: ModulePermission[];
  surfaces: ModuleSurface[];
  contextMenus?: ModuleContextMenuDef[];
  privacy?: ModulePrivacyMeta;
  profiles?: BuildProfile[];
  requiresSiteAccess?: boolean;
  enable(ctx: ModuleContext): Promise<void>;
  disable(ctx: ModuleContext): Promise<void>;
  remove(ctx: ModuleContext): Promise<void>;
}

export interface ModuleBackgroundHandlers {
  onContextMenuClick?(
    ctx: ModuleContext,
    info: { menuItemId: string; selectionText?: string; linkUrl?: string; pageUrl?: string },
    tab?: { id?: number; windowId?: number; url?: string },
  ): Promise<void>;
  onMessage?(
    ctx: ModuleContext,
    type: string,
    payload: unknown,
    sender: { tabId?: number; frameId?: number; url?: string; isExtensionPage: boolean },
  ): Promise<unknown>;
  onAlarm?(ctx: ModuleContext, alarmName: string): Promise<void>;
}

export interface ModuleUiProps {
  ctx: ModuleContext;
  surface: ModuleSurface;
  activeTab: { id?: number; url?: string; title?: string; isRestricted: boolean };
  onRequestEnableModule?: (moduleId: string) => void;
}

export interface RegisteredModule {
  def: ModuleDef;
  background?: ModuleBackgroundHandlers;
  contentScriptPath?: string;
  loadPopupUi?: () => Promise<{ default: ComponentType<ModuleUiProps> }>;
  loadSidePanelUi?: () => Promise<{ default: ComponentType<ModuleUiProps> }>;
  loadPageUi?: () => Promise<{ default: ComponentType<ModuleUiProps> }>;
  loadOverlayUi?: () => Promise<{ default: ComponentType<ModuleUiProps> }>;
}

export interface ModulePersistedState {
  added: boolean;
  enabled: boolean;
  status: ModuleLifecycleStatus;
  grantedOrigins: string[];
  errorMessage?: string;
}

export interface ShellPersistedState {
  onboardingCompleted: boolean;
  showBadge: boolean;
  disabledMenuItems: string[];
  aiServerUrl: string;
  previewBeforeSend: boolean;
  pausedSnapshot: string[] | null;
  modules: Record<string, ModulePersistedState>;
}
