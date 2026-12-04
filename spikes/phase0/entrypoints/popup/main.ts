import {
  createChromePermissionsAdapter,
  createChromeStorageAdapter,
  requestModulePermission,
} from '../../src/shared/permissions';
import {
  detectLanguageBeforeClick,
  formatErrorDetails,
  LANGUAGE_PACK_INSTALL_HELP,
  probeBuiltInAi,
  runDirectGestureTranslate,
} from '../../src/shared/translator';

interface EyeDropperResult {
  sRGBHex: string;
}

interface EyeDropperConstructor {
  new (): { open(): Promise<EyeDropperResult> };
}

const s1Output = document.getElementById('s1-output') as HTMLPreElement;
const s4Output = document.getElementById('s4-output') as HTMLPreElement;
const s4Help = document.getElementById('s4-help') as HTMLPreElement;
const s4Progress = document.getElementById('s4-progress') as HTMLProgressElement;
const s4Retry = document.getElementById('s4-retry') as HTMLButtonElement;
const s4Detected = document.getElementById('s4-detected') as HTMLDivElement;
const s5Output = document.getElementById('s5-output') as HTMLPreElement;
const s4Text = document.getElementById('s4-text') as HTMLInputElement;
const s4Source = document.getElementById('s4-source') as HTMLSelectElement;
const s4Target = document.getElementById('s4-target') as HTMLSelectElement;

const permStorage = createChromeStorageAdapter();
const chromePerms = createChromePermissionsAdapter();

let preDetectedSourceLang: string | null = null;
let detectTimer: ReturnType<typeof setTimeout> | undefined;

async function refreshSpike1(): Promise<void> {
  const [reconcileResp, s2Status] = await Promise.all([
    chrome.runtime.sendMessage<unknown, unknown>({ type: 'SPIKE1_RECONCILE_PERMISSIONS' }),
    chrome.storage.local.get(['spike2LastStatus']),
  ]);
  s1Output.textContent = JSON.stringify({ reconcileResp, s2Status }, null, 2);
}

async function refreshSpike5(): Promise<void> {
  const stored = await chrome.storage.local.get([
    'spike5PopupLog',
    'spike5SidePanelLog',
    'spike5DetachedLog',
  ]);
  s5Output.textContent = JSON.stringify(stored, null, 2);
}

function triggerPermissionFromClick(options: {
  moduleId: string;
  permissions?: string[];
  origins?: string[];
}): void {
  // No await before chrome.permissions.request(); pending state write starts immediately.
  void requestModulePermission({
    moduleId: options.moduleId,
    ...(options.permissions ? { permissions: options.permissions } : {}),
    ...(options.origins ? { origins: options.origins } : {}),
    storage: permStorage,
    chromePermissions: chromePerms,
    onInContextSettled: async ({ action, granted }) => {
      await chrome.runtime.sendMessage({
        type: 'SPIKE1_SETTLE_PERMISSION',
        moduleId: action.moduleId,
        granted,
      });
      await refreshSpike1();
    },
  }).catch(async (err: unknown) => {
    s1Output.textContent = formatErrorDetails(err).formatted;
    await refreshSpike1();
  });
}

document.getElementById('s1-req-notif')?.addEventListener('click', () => {
  triggerPermissionFromClick({
    moduleId: 'spike1-notif',
    permissions: ['notifications'],
  });
});

document.getElementById('s1-req-site')?.addEventListener('click', () => {
  triggerPermissionFromClick({
    moduleId: 'spike1-site',
    origins: ['https://example.com/*'],
  });
});

document.getElementById('s1-revoke-notif')?.addEventListener('click', () => {
  void (async () => {
    const removed = await chrome.permissions.remove({
      permissions: ['notifications'],
      origins: ['https://example.com/*'],
    });
    await chrome.runtime.sendMessage({ type: 'SPIKE1_DISABLE_DYNAMIC_SCRIPT' });
    s1Output.textContent = JSON.stringify({ removed }, null, 2);
    await refreshSpike1();
  })();
});

document.getElementById('s1-enable-script')?.addEventListener('click', () => {
  triggerPermissionFromClick({
    moduleId: 'spike1-site',
    origins: ['https://example.com/*'],
  });
});

document.getElementById('s1-disable-script')?.addEventListener('click', () => {
  void (async () => {
    const res: unknown = await chrome.runtime.sendMessage({
      type: 'SPIKE1_DISABLE_DYNAMIC_SCRIPT',
    });
    s1Output.textContent = JSON.stringify(res, null, 2);
  })();
});

document.getElementById('s1-sched-alarm')?.addEventListener('click', () => {
  void (async () => {
    await chrome.runtime.sendMessage({ type: 'SPIKE1_SCHEDULE_ALARM', delayInMinutes: 0.1 });
    await refreshSpike1();
  })();
});

document.getElementById('s1-clear-alarm')?.addEventListener('click', () => {
  void (async () => {
    await chrome.runtime.sendMessage({ type: 'SPIKE1_CLEAR_ALARM' });
    await refreshSpike1();
  })();
});

document.getElementById('s1-refresh')?.addEventListener('click', () => {
  void refreshSpike1();
});

document.getElementById('s3-open-panel')?.addEventListener('click', () => {
  void chrome.windows.getCurrent().then((win) => {
    if (win.id !== undefined) {
      return chrome.sidePanel.open({ windowId: win.id });
    }
    return undefined;
  });
});

document.getElementById('s4-probe')?.addEventListener('click', () => {
  void (async () => {
    const [popupProbe, swResp] = await Promise.all([
      probeBuiltInAi('popup'),
      chrome.runtime.sendMessage<unknown, unknown>({ type: 'SPIKE4_PROBE_SW' }),
    ]);
    s4Output.textContent = JSON.stringify({ popupProbe, swResp }, null, 2);
  })();
});

function getTranslateTimeoutMs(): number | undefined {
  const param = new URLSearchParams(window.location.search).get('translateTimeoutMs');
  if (param) {
    const parsed = Number(param);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return undefined;
}

function schedulePreClickDetection(): void {
  if (detectTimer !== undefined) {
    clearTimeout(detectTimer);
  }
  if (s4Source.value !== 'auto') {
    s4Detected.textContent = '';
    return;
  }
  s4Detected.textContent = 'Detecting language before click...';
  detectTimer = setTimeout(() => {
    void detectLanguageBeforeClick(s4Text.value)
      .then((detected) => {
        preDetectedSourceLang = detected;
        s4Detected.textContent = detected
          ? `Detected before click: ${detected}`
          : 'Auto-detect unavailable or undetermined (fallback: en)';
      })
      .catch((err: unknown) => {
        preDetectedSourceLang = null;
        s4Detected.textContent = `Auto-detect failed: ${formatErrorDetails(err).formatted}`;
      });
  }, 150);
}

s4Source.addEventListener('change', schedulePreClickDetection);
s4Text.addEventListener('input', schedulePreClickDetection);

function handleTranslateClick(): void {
  const effectiveSource =
    s4Source.value === 'auto' ? (preDetectedSourceLang ?? 'en') : s4Source.value;

  s4Retry.hidden = true;
  s4Help.hidden = true;
  s4Progress.hidden = false;
  s4Progress.value = 0;
  s4Output.textContent = `Calling Translator.create(${effectiveSource} -> ${s4Target.value}) directly from click...`;

  const timeoutMs = getTranslateTimeoutMs();
  void runDirectGestureTranslate({
    sourceLanguage: effectiveSource,
    targetLanguage: s4Target.value,
    text: s4Text.value,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    onProgress(info) {
      s4Progress.hidden = false;
      s4Progress.value = info.percent;
      s4Output.textContent = `Downloading language pack: ${String(info.percent)}% (loaded=${String(info.loaded)}, total=${String(info.total)})`;
    },
  })
    .then((result) => {
      s4Progress.hidden = true;
      s4Retry.hidden = true;
      s4Help.hidden = true;
      s4Output.textContent = JSON.stringify(result, null, 2);
    })
    .catch((err: unknown) => {
      s4Progress.hidden = true;
      s4Retry.hidden = false;
      const details = formatErrorDetails(err);
      console.error('[LayersLift Spike4 Popup]', details.name, details.message, err);
      s4Output.textContent = `Translation failed (${effectiveSource} -> ${s4Target.value})\nName: ${details.name}\nMessage: ${details.message}`;
      s4Help.textContent = LANGUAGE_PACK_INSTALL_HELP;
      s4Help.hidden = false;
    });
}

document.getElementById('s4-translate')?.addEventListener('click', handleTranslateClick);
s4Retry.addEventListener('click', handleTranslateClick);

document.getElementById('s5-pick-popup')?.addEventListener('click', () => {
  void (async () => {
    const EyeDropperApi = (window as unknown as { EyeDropper?: EyeDropperConstructor }).EyeDropper;
    if (!EyeDropperApi) {
      s5Output.textContent = 'EyeDropper API not supported.';
      return;
    }
    await chrome.storage.local.set({
      spike5PopupLog: { status: 'opened', startedAt: Date.now() },
    });
    try {
      const picker = new EyeDropperApi();
      const result = await picker.open();
      await chrome.storage.local.set({
        spike5PopupLog: { status: 'resolved', sRGBHex: result.sRGBHex, resolvedAt: Date.now() },
      });
    } catch (err) {
      await chrome.storage.local.set({
        spike5PopupLog: {
          status: 'error',
          message: err instanceof Error ? err.message : String(err),
        },
      });
    }
    await refreshSpike5();
  })();
});

document.getElementById('s5-open-detached')?.addEventListener('click', () => {
  void chrome.windows.create({
    type: 'popup',
    url: chrome.runtime.getURL('/detached-eyedropper.html'),
    width: 360,
    height: 340,
  });
});

void refreshSpike1();
void refreshSpike5();
