import { useEffect, useState } from 'react';
import { RESTRICTED_PAGE_MESSAGE } from '../../../core/restricted';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';

export default function DummySidePanelView({ ctx, activeTab }: ModuleUiProps) {
  const [lastSelection, setLastSelection] = useState<string>('');
  const [counter, setCounter] = useState<number>(0);

  useEffect(() => {
    void ctx.messaging.sendToBackground('getStats').then((raw) => {
      const res = raw as { ok?: boolean; counter?: number; lastSelection?: string };
      if (res.ok) {
        setCounter(res.counter ?? 0);
        setLastSelection(res.lastSelection ?? '');
      }
    });
  }, [ctx]);

  return (
    <Card>
      <h3 style={{ marginTop: 0 }}>Dummy Side Panel</h3>
      {activeTab.isRestricted ? <Notice>{RESTRICTED_PAGE_MESSAGE}</Notice> : null}
      <p>
        Counter: <strong className="ll-mono">{counter}</strong>
      </p>
      <p>
        Last selection: <span className="ll-mono">{lastSelection || '(none yet)'}</span>
      </p>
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
        Increment from side panel
      </Button>
    </Card>
  );
}
