import { useEffect, useState } from 'react';
import { MISSING_ACTIVE_TAB_MESSAGE, RESTRICTED_PAGE_MESSAGE } from '../../../core/restricted';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';

export default function DummyPopupView({ ctx, activeTab }: ModuleUiProps) {
  const [counter, setCounter] = useState<number>(0);
  const [enableCount, setEnableCount] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    void ctx.messaging
      .sendToBackground('getStats')
      .then((raw) => {
        const res = raw as { ok?: boolean; counter?: number; enableCount?: number };
        if (res.ok) {
          setCounter(res.counter ?? 0);
          setEnableCount(res.enableCount ?? 0);
        }
      })
      .catch((err: unknown) => {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      });
  }, [ctx]);

  return (
    <Card>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <p style={{ margin: 0 }}>
          Enable count: <strong className="ll-mono">{enableCount}</strong> | Counter:{' '}
          <strong className="ll-mono">{counter}</strong>
        </p>
        {activeTab.isRestricted ? (
          <Notice>{RESTRICTED_PAGE_MESSAGE}</Notice>
        ) : (
          <p style={{ margin: 0, color: 'var(--ink-muted)', fontSize: '12px' }}>
            Tab ready ({activeTab.url ?? MISSING_ACTIVE_TAB_MESSAGE})
          </p>
        )}
        {errorMsg ? <Notice tone="danger">{errorMsg}</Notice> : null}
        <Button
          variant="primary"
          onClick={() => {
            void ctx.messaging.sendToBackground('increment').then((raw) => {
              const res = raw as { ok?: boolean; counter?: number };
              if (res.ok && res.counter !== undefined) {
                setCounter(res.counter);
              }
            });
          }}
        >
          Increment dummy counter
        </Button>
      </div>
    </Card>
  );
}
