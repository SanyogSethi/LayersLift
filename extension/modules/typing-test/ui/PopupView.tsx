import { useEffect, useState } from 'react';
import { RESTRICTED_PAGE_MESSAGE } from '../../../core/restricted';
import type { ModuleUiProps } from '../../../core/types';
import { Card, Notice } from '../../../ui/components';

interface LastTypingSummary {
  netWpm: number;
  rawWpm: number;
  accuracy: number | null;
  finishedAt: number;
}

export default function TypingTestPopupView({ ctx, activeTab }: ModuleUiProps) {
  const [lastResult, setLastResult] = useState<LastTypingSummary | null>(null);

  useEffect(() => {
    void ctx.storage.get<LastTypingSummary | null>('lastResult', null).then((saved) => {
      setLastResult(saved);
    });
  }, [ctx]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {activeTab.isRestricted ? (
        <Notice tone="danger">
          <strong>Typing test is not available on this page.</strong>
          <div style={{ fontSize: '12px', marginTop: '4px' }}>{RESTRICTED_PAGE_MESSAGE}</div>
        </Notice>
      ) : (
        <Notice>
          Select at least 20 characters on a webpage, right-click, and choose{' '}
          <strong>Typing test</strong>.
        </Notice>
      )}
      {lastResult ? (
        <Card>
          <strong style={{ display: 'block', marginBottom: '4px' }}>Last test</strong>
          <div style={{ fontSize: '13px' }}>
            Net WPM: <strong className="ll-mono">{lastResult.netWpm}</strong> · Raw WPM:{' '}
            <strong className="ll-mono">{lastResult.rawWpm}</strong> · Accuracy:{' '}
            <strong className="ll-mono">
              {lastResult.accuracy === null ? '-' : `${String(lastResult.accuracy)}%`}
            </strong>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
