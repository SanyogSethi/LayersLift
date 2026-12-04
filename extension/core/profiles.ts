export type BuildProfile = 'all' | 'reading' | 'developer';

export const READING_PROFILE_MODULES: readonly string[] = [
  'assistant',
  'shot-explain',
  'reader',
  'readability',
  'translator',
  'read-aloud',
  'highlighter',
  'notes',
  'citation',
  'annotate',
];

export const DEVELOPER_PROFILE_MODULES: readonly string[] = [
  'colour',
  'font-id',
  'json-format',
  'tech-stack',
  'links',
];

export const ALL_PROFILE_MODULES: readonly string[] = [
  'notes',
  'translator',
  'read-aloud',
  'annotate',
  'qr',
  'pomodoro',
  'blocker',
  'usage',
  'typing-test',
  'reader',
  'readability',
  'highlighter',
  'citation',
  'assistant',
  'shot-explain',
  'colour',
  'font-id',
  'json-format',
  'tech-stack',
  'links',
];

const SHELL_REQUIRED_PERMISSIONS = [
  'storage',
  'activeTab',
  'scripting',
  'contextMenus',
  'alarms',
  'sidePanel',
] as const;

export function parseBuildProfile(raw: string | undefined): BuildProfile {
  if (raw === 'reading' || raw === 'developer' || raw === 'all') {
    return raw;
  }
  return 'all';
}

export function getProfileModuleIds(profile: BuildProfile): readonly string[] {
  switch (profile) {
    case 'reading':
      return READING_PROFILE_MODULES;
    case 'developer':
      return DEVELOPER_PROFILE_MODULES;
    case 'all':
      return ALL_PROFILE_MODULES;
  }
}

export const TEST_MODULE_IDS: readonly string[] = ['dummy', 'dummy-two'];

export function isTestModuleId(moduleId: string): boolean {
  return TEST_MODULE_IDS.includes(moduleId);
}

export function profileIncludesModule(profile: BuildProfile, moduleId: string): boolean {
  return getProfileModuleIds(profile).includes(moduleId);
}

export type RequiredProfilePermission =
  | 'storage'
  | 'activeTab'
  | 'scripting'
  | 'contextMenus'
  | 'alarms'
  | 'sidePanel'
  | 'tts'
  | 'offscreen';

export type OptionalProfilePermission = 'tabs' | 'idle' | 'downloads' | 'notifications';

export function getRequiredPermissionsForProfile(
  profile: BuildProfile,
): RequiredProfilePermission[] {
  const perms: RequiredProfilePermission[] = [...SHELL_REQUIRED_PERMISSIONS];
  // tts cannot be optional in MV3 and is required only in profiles containing read-aloud.
  if (profileIncludesModule(profile, 'read-aloud')) {
    perms.push('tts');
  }
  // offscreen is required only in profiles containing pomodoro.
  if (profileIncludesModule(profile, 'pomodoro')) {
    perms.push('offscreen');
  }
  return perms;
}

export function buildManifestForProfile(profile: BuildProfile): {
  minimum_chrome_version: string;
  permissions: RequiredProfilePermission[];
  optional_permissions: OptionalProfilePermission[];
  optional_host_permissions: string[];
} {
  return {
    minimum_chrome_version: '138',
    permissions: getRequiredPermissionsForProfile(profile),
    optional_permissions: ['tabs', 'idle', 'downloads', 'notifications'],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
  };
}
