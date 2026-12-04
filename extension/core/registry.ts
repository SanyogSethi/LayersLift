import { dummyModule } from '../modules/_dummy';
import { dummyTwoModule } from '../modules/_dummy-two';
import { assistantModule } from '../modules/assistant';
import { colourModule } from '../modules/colour';
import { fontIdModule } from '../modules/font-id';
import { jsonFormatModule } from '../modules/json-format';
import { notesModule } from '../modules/notes';
import { pomodoroModule } from '../modules/pomodoro';
import { qrModule } from '../modules/qr';
import { readAloudModule } from '../modules/read-aloud';
import { readabilityModule } from '../modules/readability';
import { readerModule } from '../modules/reader';
import { techStackModule } from '../modules/tech-stack';
import { translatorModule } from '../modules/translator';
import { typingTestModule } from '../modules/typing-test';
import {
  isTestModuleId,
  parseBuildProfile,
  profileIncludesModule,
  type BuildProfile,
} from './profiles';
import type { ModuleDef, RegisteredModule } from './types';

declare const __LAYERSLIFT_PROFILE__: string | undefined;
declare const __LAYERSLIFT_INCLUDE_TEST_MODULES__: string | undefined;

const BUNDLE_IS_LOCKED = typeof __LAYERSLIFT_PROFILE__ === 'string';
const BUNDLE_PROFILE = BUNDLE_IS_LOCKED ? __LAYERSLIFT_PROFILE__ : null;

const INCLUDE_READING =
  BUNDLE_PROFILE === null || BUNDLE_PROFILE === 'all' || BUNDLE_PROFILE === 'reading';
const INCLUDE_DEVELOPER =
  BUNDLE_PROFILE === null || BUNDLE_PROFILE === 'all' || BUNDLE_PROFILE === 'developer';
const INCLUDE_ALL_ONLY = BUNDLE_PROFILE === null || BUNDLE_PROFILE === 'all';
const ALLOW_DEV_TEST_MODULES =
  typeof __LAYERSLIFT_INCLUDE_TEST_MODULES__ === 'string'
    ? __LAYERSLIFT_INCLUDE_TEST_MODULES__ === 'true'
    : true;

export interface RegistryOptions {
  profile?: BuildProfile;
  includeTestModules?: boolean;
}

export function getActiveBuildProfile(): BuildProfile {
  const buildVal =
    typeof __LAYERSLIFT_PROFILE__ === 'string'
      ? __LAYERSLIFT_PROFILE__
      : typeof process !== 'undefined'
        ? process.env['LAYERSLIFT_PROFILE']
        : undefined;
  return parseBuildProfile(buildVal);
}

export function areTestModulesIncluded(): boolean {
  if (!ALLOW_DEV_TEST_MODULES) {
    return false;
  }
  const flag =
    typeof __LAYERSLIFT_INCLUDE_TEST_MODULES__ === 'string'
      ? __LAYERSLIFT_INCLUDE_TEST_MODULES__
      : typeof process !== 'undefined'
        ? process.env['LAYERSLIFT_INCLUDE_TEST_MODULES']
        : undefined;
  return flag === 'true';
}

const BUILTIN_MODULES: readonly RegisteredModule[] = [
  ...(INCLUDE_READING
    ? [
        notesModule,
        readabilityModule,
        readAloudModule,
        translatorModule,
        readerModule,
        assistantModule,
      ]
    : []),
  ...(INCLUDE_DEVELOPER ? [colourModule, fontIdModule, jsonFormatModule, techStackModule] : []),
  ...(INCLUDE_ALL_ONLY ? [qrModule, pomodoroModule, typingTestModule] : []),
];

const DEV_TEST_MODULES: readonly RegisteredModule[] = ALLOW_DEV_TEST_MODULES
  ? [dummyModule, dummyTwoModule]
  : [];

export function getRegisteredModules(options?: RegistryOptions): readonly RegisteredModule[] {
  const profile = options?.profile ?? getActiveBuildProfile();
  const includeTestModules =
    ALLOW_DEV_TEST_MODULES && (options?.includeTestModules ?? areTestModulesIncluded());

  const pool: readonly RegisteredModule[] = includeTestModules
    ? [...BUILTIN_MODULES, ...DEV_TEST_MODULES]
    : BUILTIN_MODULES;

  return pool.filter((entry) => {
    if (isTestModuleId(entry.def.id)) {
      return includeTestModules;
    }
    return profileIncludesModule(profile, entry.def.id);
  });
}

export function getModuleById(
  moduleId: string,
  options?: RegistryOptions,
): RegisteredModule | undefined {
  return getRegisteredModules(options).find((m) => m.def.id === moduleId);
}

export interface PrivacyReportEntry {
  id: string;
  name: string;
  mark: string;
  level: ModuleDef['level'];
  reads: string;
  stores: string;
  sends: string;
  addsToChrome: {
    sidePanel: boolean;
    contextMenu: boolean;
    badge?: boolean;
  };
}

export function getPrivacyReportEntries(options?: RegistryOptions): PrivacyReportEntry[] {
  return getRegisteredModules(options).map((entry) => ({
    id: entry.def.id,
    name: entry.def.name,
    mark: entry.def.mark,
    level: entry.def.level,
    reads: entry.def.privacy?.reads ?? 'Only when opened',
    stores: entry.def.privacy?.stores ?? `Local settings under mod:${entry.def.id}:*`,
    sends: entry.def.privacy?.sends ?? 'Nothing leaves your device',
    addsToChrome: entry.def.privacy?.addsToChrome ?? {
      sidePanel: entry.def.surfaces.includes('sidepanel'),
      contextMenu: (entry.def.contextMenus?.length ?? 0) > 0,
    },
  }));
}
