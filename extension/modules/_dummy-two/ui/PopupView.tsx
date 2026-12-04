import { useEffect, useState } from 'react';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';

export default function DummyTwoPopupView({ ctx }: ModuleUiProps) {
  const [counter, setCounter] = useState<number>(0);
  const [note, setNote] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    void ctx.messaging
      .sendToBackground('getStats')
      .then((raw) => {
        const res = raw as { ok?: boolean; counter?: number; note?: string };
        if (res.ok) {
          setCounter(res.counter ?? 0);
          setNote(res.note ?? '');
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
          Dummy Two counter: <strong className="ll-mono">{counter}</strong>
        </p>
        <p style={{ margin: 0, fontSize: '12px', color: 'var(--ink-muted)' }}>
          Note: <span className="ll-mono">{note || '(empty)'}</span>
        </p>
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
          Increment dummy-two counter
        </Button>
      </div>
    </Card>
  );
}
