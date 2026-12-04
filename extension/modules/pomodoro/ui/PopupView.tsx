import { useCallback, useEffect, useState } from 'react';
import {
  hasNotificationPermission,
  requestNotificationPermissionFromGesture,
} from '../../../core/notifications';
import { subscribeModuleStorage } from '../../../core/storage';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';
import {
  computeRemainingMs,
  createInitialPomodoroState,
  durationForModeMs,
  formatCountdown,
  type PomodoroMode,
  type PomodoroSettings,
  type PomodoroState,
} from '../model';

export default function PomodoroPopupView({ ctx }: ModuleUiProps) {
  const [state, setState] = useState<PomodoroState>(createInitialPomodoroState());
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [showSettings, setShowSettings] = useState(false);
  const [draft, setDraft] = useState<PomodoroSettings>(createInitialPomodoroState().settings);
  const [notifDeniedMsg, setNotifDeniedMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void ctx.messaging.sendToBackground('getState').then((raw) => {
      if (cancelled) {
        return;
      }
      const res = raw as { ok?: boolean; state?: PomodoroState };
      if (res.ok && res.state) {
        setState(res.state);
        setDraft(res.state.settings);
      }
      setLoading(false);
    });

    const unsubStorage = subscribeModuleStorage('pomodoro', () => {
      void ctx.storage.get<PomodoroState>('state', createInitialPomodoroState()).then((latest) => {
        if (!cancelled) {
          setState(latest);
        }
      });
    });

    return () => {
      cancelled = true;
      unsubStorage();
    };
  }, [ctx]);

  useEffect(() => {
    if (state.status !== 'running') {
      return;
    }
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (state.endTimestamp !== null && t >= state.endTimestamp) {
        void ctx.messaging.sendToBackground('getState').then((raw) => {
          const res = raw as { ok?: boolean; state?: PomodoroState };
          if (res.ok && res.state) {
            setState(res.state);
          }
        });
      }
    }, 250);
    return () => {
      clearInterval(id);
    };
  }, [ctx, state.endTimestamp, state.status]);

  const sendAction = useCallback(
    async (type: string, payload?: unknown): Promise<void> => {
      const raw = await ctx.messaging.sendToBackground(type, payload);
      const res = raw as { ok?: boolean; state?: PomodoroState };
      if (res.ok && res.state) {
        setState(res.state);
        setNow(Date.now());
      }
    },
    [ctx],
  );

  if (loading) {
    return (
      <Card>
        <p style={{ margin: 0 }}>Loading timer...</p>
      </Card>
    );
  }

  if (showSettings) {
    return (
      <Card>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '12px',
          }}
        >
          <strong style={{ fontSize: '15px' }}>Timer settings</strong>
          <Button
            onClick={() => {
              setShowSettings(false);
            }}
          >
            Back
          </Button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <label htmlFor="pomo-focus-min">Focus (min)</label>
            <input
              id="pomo-focus-min"
              className="ll-input"
              type="number"
              min={1}
              max={180}
              style={{ width: '90px' }}
              value={draft.focusMin}
              onChange={(e) => {
                setDraft({ ...draft, focusMin: Number(e.target.value) });
              }}
            />
          </div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <label htmlFor="pomo-short-min">Short break (min)</label>
            <input
              id="pomo-short-min"
              className="ll-input"
              type="number"
              min={1}
              max={60}
              style={{ width: '90px' }}
              value={draft.shortBreakMin}
              onChange={(e) => {
                setDraft({ ...draft, shortBreakMin: Number(e.target.value) });
              }}
            />
          </div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <label htmlFor="pomo-long-min">Long break (min)</label>
            <input
              id="pomo-long-min"
              className="ll-input"
              type="number"
              min={1}
              max={90}
              style={{ width: '90px' }}
              value={draft.longBreakMin}
              onChange={(e) => {
                setDraft({ ...draft, longBreakMin: Number(e.target.value) });
              }}
            />
          </div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <label htmlFor="pomo-cycle">Sessions per cycle</label>
            <input
              id="pomo-cycle"
              className="ll-input"
              type="number"
              min={1}
              max={12}
              style={{ width: '90px' }}
              value={draft.sessionsPerCycle}
              onChange={(e) => {
                setDraft({ ...draft, sessionsPerCycle: Number(e.target.value) });
              }}
            />
          </div>

          <label
            htmlFor="pomo-notify"
            style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
          >
            <input
              id="pomo-notify"
              type="checkbox"
              checked={draft.notifyOnEnd}
              onChange={(e) => {
                const checked = e.target.checked;
                setNotifDeniedMsg(null);
                if (!checked) {
                  setDraft({ ...draft, notifyOnEnd: false });
                  return;
                }
                // Synchronous user gesture request with zero awaits before permissions.request()
                void requestNotificationPermissionFromGesture().then(async (granted) => {
                  const hasIt = granted || (await hasNotificationPermission());
                  if (hasIt) {
                    setDraft((d) => ({ ...d, notifyOnEnd: true }));
                  } else {
                    setNotifDeniedMsg('Notification permission was not granted.');
                    setDraft((d) => ({ ...d, notifyOnEnd: false }));
                  }
                });
              }}
            />
            <span>Notify when a session ends</span>
          </label>
          {notifDeniedMsg ? <Notice tone="danger">{notifDeniedMsg}</Notice> : null}

          <label
            htmlFor="pomo-sound"
            style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
          >
            <input
              id="pomo-sound"
              type="checkbox"
              checked={draft.playSound}
              onChange={(e) => {
                setDraft({ ...draft, playSound: e.target.checked });
              }}
            />
            <span>Play a sound</span>
          </label>

          <label
            htmlFor="pomo-autostart"
            style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
          >
            <input
              id="pomo-autostart"
              type="checkbox"
              checked={draft.autoStartBreaks}
              onChange={(e) => {
                setDraft({ ...draft, autoStartBreaks: e.target.checked });
              }}
            />
            <span>Auto-start breaks</span>
          </label>

          <Button
            variant="primary"
            onClick={() => {
              void sendAction('saveSettings', draft).then(() => {
                setShowSettings(false);
              });
            }}
          >
            Save
          </Button>
        </div>
      </Card>
    );
  }

  const remainingMs = computeRemainingMs(state, now);
  const totalMs = Math.max(1000, durationForModeMs(state.settings, state.mode));
  const progress = Math.max(0, Math.min(1, remainingMs / totalMs));
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ display: 'flex', gap: '6px' }}>
        {(
          [
            ['focus', 'Focus'],
            ['short_break', 'Short break'],
            ['long_break', 'Long break'],
          ] as [PomodoroMode, string][]
        ).map(([modeKey, label]) => (
          <Button
            key={modeKey}
            variant={state.mode === modeKey ? 'primary' : 'default'}
            style={{ flex: 1, padding: '6px 8px', fontSize: '12px' }}
            onClick={() => {
              void sendAction('switchMode', modeKey);
            }}
          >
            {label}
          </Button>
        ))}
      </div>

      {state.status === 'missed_end' || state.status === 'done' ? (
        <Notice>
          {state.status === 'missed_end'
            ? 'Your session ended while you were away. Start the break when ready.'
            : `${state.lastEndedMode === 'focus' ? 'Focus session done.' : 'Break finished.'} Ready when you are.`}
          <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
            <Button
              variant="primary"
              onClick={() => {
                void sendAction('start');
              }}
            >
              {state.mode === 'focus' ? 'Start focus' : 'Start break'}
            </Button>
            <Button
              onClick={() => {
                void sendAction('snooze');
              }}
            >
              Snooze 5 min
            </Button>
          </div>
        </Notice>
      ) : null}

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
          <div style={{ position: 'relative', width: '136px', height: '136px' }}>
            <svg width="136" height="136" viewBox="0 0 136 136" aria-hidden="true">
              <circle cx="68" cy="68" r={radius} fill="none" stroke="#E6D8C3" strokeWidth="10" />
              <circle
                cx="68"
                cy="68"
                r={radius}
                fill="none"
                stroke="#5D866C"
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                transform="rotate(-90 68 68)"
              />
            </svg>
            <div
              className="ll-mono"
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '26px',
                fontWeight: 700,
              }}
            >
              {formatCountdown(remainingMs)}
            </div>
          </div>

          <div style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>
            Session {state.sessionNumber} of {state.settings.sessionsPerCycle}
          </div>

          <div style={{ display: 'flex', gap: '8px', width: '100%' }}>
            {state.status === 'running' ? (
              <Button
                variant="primary"
                style={{ flex: 1 }}
                onClick={() => {
                  void sendAction('pause');
                }}
              >
                Pause
              </Button>
            ) : (
              <Button
                variant="primary"
                style={{ flex: 1 }}
                onClick={() => {
                  void sendAction('start');
                }}
              >
                {state.status === 'paused' ? 'Resume' : 'Start'}
              </Button>
            )}
            <Button
              style={{ flex: 1 }}
              onClick={() => {
                void sendAction('reset');
              }}
            >
              Reset
            </Button>
            <Button
              style={{ flex: 1 }}
              onClick={() => {
                void sendAction('skip');
              }}
            >
              Skip
            </Button>
          </div>
        </div>
      </Card>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
          Same timer in every tab.
        </span>
        <Button
          onClick={() => {
            setDraft(state.settings);
            setShowSettings(true);
          }}
        >
          Settings
        </Button>
      </div>
    </div>
  );
}
