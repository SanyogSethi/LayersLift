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

const s3Output = document.getElementById('s3-output') as HTMLPreElement;
const s3Preview = document.getElementById('s3-preview') as HTMLImageElement;
const s3Notice = document.getElementById('s3-reinvoke-notice') as HTMLDivElement;
const sp4Output = document.getElementById('sp4-output') as HTMLPreElement;
const sp4Help = document.getElementById('sp4-help') as HTMLPreElement;
const sp4Progress = document.getElementById('sp4-progress') as HTMLProgressElement;
const sp4Retry = document.getElementById('sp4-retry') as HTMLButtonElement;
const sp4Detected = document.getElementById('sp4-detected') as HTMLDivElement;
const sp4Text = document.getElementById('sp4-text') as HTMLInputElement;
const sp4Source = document.getElementById('sp4-source') as HTMLSelectElement;
const sp4Target = document.getElementById('sp4-target') as HTMLSelectElement;
const sp5Output = document.getElementById('sp5-output') as HTMLPreElement;

function updateReinvokeNotice(errorMessage: string | undefined): void {
  const needsInvoke =
    errorMessage !== undefined &&
    (errorMessage.includes('activeTab') ||
      errorMessage.includes('Cannot access') ||
      errorMessage.includes('permission'));
  s3Notice.style.display = needsInvoke ? 'block' : 'none';
}

document.getElementById('s3-tab-info')?.addEventListener('click', () => {
  void chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
    s3Output.textContent = JSON.stringify(
      {
        id: tab?.id ?? null,
        windowId: tab?.windowId ?? null,
        urlVisibleWithoutTabsPerm: tab?.url ?? null,
        titleVisibleWithoutTabsPerm: tab?.title ?? null,
      },
      null,
      2,
    );
  });
});

function getTargetWindowId(currentWindowId: number | undefined): number | undefined {
  const param = new URLSearchParams(window.location.search).get('targetWindowId');
  if (param) {
    const parsed = Number(param);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return currentWindowId;
}

document.getElementById('s3-capture')?.addEventListener('click', () => {
  void (async () => {
    const win = await chrome.windows.getCurrent();
    const res = await chrome.runtime.sendMessage<
      unknown,
      { ok: boolean; dataUrl?: string; capturedAt?: number; error?: string }
    >({
      type: 'SPIKE3_CAPTURE_VISIBLE',
      windowId: getTargetWindowId(win.id),
    });

    updateReinvokeNotice(res.error);
    if (res.ok && res.dataUrl) {
      s3Preview.src = res.dataUrl;
      s3Preview.style.display = 'block';
      s3Output.textContent = JSON.stringify(
        { ok: true, capturedAt: res.capturedAt, bytes: res.dataUrl.length },
        null,
        2,
      );
    } else {
      s3Preview.style.display = 'none';
      s3Output.textContent = JSON.stringify(res, null, 2);
    }
  })();
});

document.getElementById('s3-capture-twice')?.addEventListener('click', () => {
  void (async () => {
    const win = await chrome.windows.getCurrent();
    const targetWindowId = getTargetWindowId(win.id);
    const p1 = chrome.runtime.sendMessage<
      unknown,
      { ok: boolean; capturedAt?: number; error?: string }
    >({
      type: 'SPIKE3_CAPTURE_VISIBLE',
      windowId: targetWindowId,
    });
    const p2 = chrome.runtime.sendMessage<
      unknown,
      { ok: boolean; capturedAt?: number; error?: string }
    >({
      type: 'SPIKE3_CAPTURE_VISIBLE',
      windowId: targetWindowId,
    });
    const [r1, r2] = await Promise.all([p1, p2]);
    updateReinvokeNotice(r1.error ?? r2.error);
    const deltaMs =
      r1.capturedAt !== undefined && r2.capturedAt !== undefined
        ? r2.capturedAt - r1.capturedAt
        : null;
    s3Output.textContent = JSON.stringify(
      {
        firstOk: r1.ok,
        secondOk: r2.ok,
        deltaMs,
        firstError: r1.error ?? null,
        secondError: r2.error ?? null,
      },
      null,
      2,
    );
  })();
});

document.getElementById('s3-read-text')?.addEventListener('click', () => {
  void (async () => {
    const res = await chrome.runtime.sendMessage<
      unknown,
      { ok: boolean; error?: string; data?: unknown }
    >({
      type: 'SPIKE3_READ_ACTIVE_TAB',
    });
    updateReinvokeNotice(res.error);
    s3Output.textContent = JSON.stringify(res, null, 2);
  })();
});

document.getElementById('sp4-probe')?.addEventListener('click', () => {
  void probeBuiltInAi('sidepanel').then((result) => {
    sp4Output.textContent = JSON.stringify(result, null, 2);
  });
});

let spPreDetectedSourceLang: string | null = null;
let spDetectTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleSidePanelDetection(): void {
  if (spDetectTimer !== undefined) {
    clearTimeout(spDetectTimer);
  }
  if (sp4Source.value !== 'auto') {
    sp4Detected.textContent = '';
    return;
  }
  sp4Detected.textContent = 'Detecting language before click...';
  spDetectTimer = setTimeout(() => {
    void detectLanguageBeforeClick(sp4Text.value)
      .then((detected) => {
        spPreDetectedSourceLang = detected;
        sp4Detected.textContent = detected
          ? `Detected before click: ${detected}`
          : 'Auto-detect unavailable or undetermined (fallback: en)';
      })
      .catch((err: unknown) => {
        spPreDetectedSourceLang = null;
        sp4Detected.textContent = `Auto-detect failed: ${formatErrorDetails(err).formatted}`;
      });
  }, 150);
}

sp4Source.addEventListener('change', scheduleSidePanelDetection);
sp4Text.addEventListener('input', scheduleSidePanelDetection);

function handleSidePanelTranslateClick(): void {
  const effectiveSource =
    sp4Source.value === 'auto' ? (spPreDetectedSourceLang ?? 'en') : sp4Source.value;

  sp4Retry.hidden = true;
  sp4Help.hidden = true;
  sp4Progress.hidden = false;
  sp4Progress.value = 0;
  sp4Output.textContent = `Calling Translator.create(${effectiveSource} -> ${sp4Target.value}) directly from click...`;

  void runDirectGestureTranslate({
    sourceLanguage: effectiveSource,
    targetLanguage: sp4Target.value,
    text: sp4Text.value,
    onProgress(info) {
      sp4Progress.hidden = false;
      sp4Progress.value = info.percent;
      sp4Output.textContent = `Downloading language pack: ${String(info.percent)}% (loaded=${String(info.loaded)}, total=${String(info.total)})`;
    },
  })
    .then((result) => {
      sp4Progress.hidden = true;
      sp4Retry.hidden = true;
      sp4Help.hidden = true;
      sp4Output.textContent = JSON.stringify(result, null, 2);
    })
    .catch((err: unknown) => {
      sp4Progress.hidden = true;
      sp4Retry.hidden = false;
      const details = formatErrorDetails(err);
      console.error('[LayersLift Spike4 SidePanel]', details.name, details.message, err);
      sp4Output.textContent = `Translation failed (${effectiveSource} -> ${sp4Target.value})\nName: ${details.name}\nMessage: ${details.message}`;
      sp4Help.textContent = LANGUAGE_PACK_INSTALL_HELP;
      sp4Help.hidden = false;
    });
}

document.getElementById('sp4-translate')?.addEventListener('click', handleSidePanelTranslateClick);
sp4Retry.addEventListener('click', handleSidePanelTranslateClick);

document.getElementById('sp5-pick')?.addEventListener('click', () => {
  void (async () => {
    const EyeDropperApi = (window as unknown as { EyeDropper?: EyeDropperConstructor }).EyeDropper;
    if (!EyeDropperApi) {
      sp5Output.textContent = 'EyeDropper API not supported.';
      return;
    }
    try {
      const picker = new EyeDropperApi();
      const result = await picker.open();
      const log = { status: 'resolved', sRGBHex: result.sRGBHex, resolvedAt: Date.now() };
      await chrome.storage.local.set({ spike5SidePanelLog: log });
      sp5Output.textContent = JSON.stringify(log, null, 2);
    } catch (err) {
      const log = {
        status: 'error',
        message: err instanceof Error ? err.message : String(err),
      };
      await chrome.storage.local.set({ spike5SidePanelLog: log });
      sp5Output.textContent = JSON.stringify(log, null, 2);
    }
  })();
});
