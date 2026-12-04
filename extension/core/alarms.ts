import type { ModuleAlarmsApi } from './types';

export const ALARM_PREFIX = 'mod:';

export function moduleAlarmName(moduleId: string, name: string): string {
  if (!name || name.includes(':')) {
    throw new Error(`Invalid alarm name "${name}" for module "${moduleId}".`);
  }
  return `${ALARM_PREFIX}${moduleId}:${name}`;
}

export function parseModuleAlarmName(fullName: string): { moduleId: string; name: string } | null {
  if (!fullName.startsWith(ALARM_PREFIX)) {
    return null;
  }
  const rest = fullName.slice(ALARM_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep <= 0 || sep === rest.length - 1) {
    return null;
  }
  return {
    moduleId: rest.slice(0, sep),
    name: rest.slice(sep + 1),
  };
}

export function createModuleAlarms(moduleId: string): ModuleAlarmsApi {
  return {
    async create(name, alarmInfo) {
      await chrome.alarms.create(moduleAlarmName(moduleId, name), alarmInfo);
    },
    async clear(name) {
      return chrome.alarms.clear(moduleAlarmName(moduleId, name));
    },
    async clearAll() {
      await clearAllModuleAlarms(moduleId);
    },
    async get(name) {
      const alarm = await chrome.alarms.get(moduleAlarmName(moduleId, name));
      if (!alarm) {
        return undefined;
      }
      return { name, scheduledTime: alarm.scheduledTime };
    },
  };
}

export async function clearAllModuleAlarms(moduleId: string): Promise<number> {
  const chromeGlobal = (globalThis as { chrome?: typeof chrome }).chrome;
  if (!chromeGlobal?.alarms) {
    return 0;
  }
  const prefix = `${ALARM_PREFIX}${moduleId}:`;
  const all = await chromeGlobal.alarms.getAll();
  let cleared = 0;
  for (const alarm of all) {
    if (alarm.name.startsWith(prefix)) {
      const ok = await chromeGlobal.alarms.clear(alarm.name);
      if (ok) {
        cleared += 1;
      }
    }
  }
  return cleared;
}
