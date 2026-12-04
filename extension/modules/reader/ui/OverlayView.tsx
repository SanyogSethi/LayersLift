import { createElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { closeOverlayFrame, requestOverlayFrameSession } from '../../../core/messaging';
import { subscribeModuleStorage } from '../../../core/storage';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Notice } from '../../../ui/components';
import {
  DEFAULT_READER_SETTINGS,
  lineWidthToCss,
  sanitizeHttpUrl,
  sanitizeReaderSettings,
  type ReaderArticlePayload,
  type ReaderBlock,
  type ReaderInlineNode,
  type ReaderSettings,
} from '../model';

function renderInlineRuns(
  runs: ReaderInlineNode[],
  keepLinks: boolean,
  prefix: string,
): ReactNode[] {
  return runs.map((run, idx) => {
    const key = `${prefix}-${String(idx)}`;
    switch (run.type) {
      case 'text':
        return run.text;
      case 'code':
        return <code key={key}>{run.text}</code>;
      case 'strong':
        return <strong key={key}>{renderInlineRuns(run.children, keepLinks, key)}</strong>;
      case 'em':
        return <em key={key}>{renderInlineRuns(run.children, keepLinks, key)}</em>;
      case 'link': {
        const safeHref = keepLinks ? sanitizeHttpUrl(run.href) : null;
        const inner = renderInlineRuns(run.children, keepLinks, key);
        if (!safeHref) return <span key={key}>{inner}</span>;
        return (
          <a key={key} href={safeHref} target="_blank" rel="noopener noreferrer">
            {inner}
          </a>
        );
      }
    }
  });
}

function renderReaderBlock(
  block: ReaderBlock,
  idx: number,
  options: { keepImages: boolean; keepLinks: boolean },
): ReactNode {
  const key = `blk-${String(idx)}`;
  switch (block.type) {
    case 'hr':
      return <hr key={key} style={{ border: 0, borderTop: '1px solid var(--beige)' }} />;
    case 'pre':
      return (
        <pre
          key={key}
          style={{
            background: 'var(--beige)',
            padding: '10px',
            borderRadius: '8px',
            overflow: 'auto',
            fontFamily: 'var(--font-mono)',
            fontSize: '0.9em',
          }}
        >
          {block.text}
        </pre>
      );
    case 'image': {
      if (!options.keepImages) return null;
      const safeSrc = sanitizeHttpUrl(block.src);
      if (!safeSrc) return null;
      return (
        <figure key={key} style={{ margin: '12px 0' }}>
          <img
            src={safeSrc}
            alt={block.alt}
            style={{ maxWidth: '100%', height: 'auto', borderRadius: '8px' }}
          />
        </figure>
      );
    }
    case 'heading': {
      const tagName = `h${String(block.level)}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
      return createElement(tagName, { key }, renderInlineRuns(block.runs, options.keepLinks, key));
    }
    case 'blockquote':
      return (
        <blockquote
          key={key}
          style={{
            margin: '12px 0',
            paddingLeft: '12px',
            borderLeft: '3px solid var(--tan)',
            color: 'var(--ink-muted)',
          }}
        >
          {renderInlineRuns(block.runs, options.keepLinks, key)}
        </blockquote>
      );
    case 'list':
      return createElement(
        block.ordered ? 'ol' : 'ul',
        { key },
        block.items.map((itemRuns, itemIdx) => (
          <li key={`${key}-li-${String(itemIdx)}`}>
            {renderInlineRuns(itemRuns, options.keepLinks, `${key}-li-${String(itemIdx)}`)}
          </li>
        )),
      );
    case 'paragraph':
      return <p key={key}>{renderInlineRuns(block.runs, options.keepLinks, key)}</p>;
  }
}

export default function ReaderOverlayView({ ctx }: ModuleUiProps) {
  const [payload, setPayload] = useState<ReaderArticlePayload | null>(null);
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_READER_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!loading) {
      rootRef.current?.focus();
    }
  }, [loading]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      requestOverlayFrameSession('reader'),
      ctx.storage.get<ReaderSettings>('settings', DEFAULT_READER_SETTINGS),
    ]).then(([sessionRes, savedSettings]) => {
      if (cancelled) return;
      if (savedSettings.rememberStyle) {
        setSettings(sanitizeReaderSettings(savedSettings));
      }
      if (!sessionRes.ok || !sessionRes.selectionText) {
        setErrorMsg('Could not load sanitized article content.');
      } else {
        try {
          const parsed = JSON.parse(sessionRes.selectionText) as ReaderArticlePayload;
          setPayload(parsed);
        } catch {
          setErrorMsg('Invalid article payload.');
        }
      }
      setLoading(false);
    });

    const unsub = subscribeModuleStorage('reader', () => {
      void ctx.storage.get<ReaderSettings>('settings', DEFAULT_READER_SETTINGS).then((saved) => {
        if (!cancelled) {
          setSettings(sanitizeReaderSettings(saved));
        }
      });
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [ctx]);

  function adjustSize(delta: number): void {
    const next = sanitizeReaderSettings({ ...settings, fontSizePx: settings.fontSizePx + delta });
    setSettings(next);
    if (next.rememberStyle) {
      void ctx.storage.set('settings', next);
    }
  }

  function close(): void {
    void closeOverlayFrame('reader');
  }

  if (loading) {
    return (
      <div style={{ padding: '16px' }}>
        <p style={{ margin: 0 }}>Loading reader view...</p>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      style={{
        outline: 'none',
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        background: 'var(--paper)',
        color: 'var(--ink)',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '10px 14px',
          background: 'var(--surface)',
          borderBottom: '1px solid var(--beige)',
          gap: '8px',
        }}
      >
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <Button onClick={close}>Close</Button>
          <Button
            aria-label="Decrease text size"
            onClick={() => {
              adjustSize(-2);
            }}
          >
            Aa&minus;
          </Button>
          <Button
            aria-label="Increase text size"
            onClick={() => {
              adjustSize(2);
            }}
          >
            Aa+
          </Button>
        </div>
        <span style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>
          {payload ? `${String(payload.readingMinutes)} min read` : ''}
        </span>
      </div>

      <div style={{ flex: 1, overflow: 'auto', padding: '20px 16px 36px' }}>
        {errorMsg ? <Notice tone="danger">{errorMsg}</Notice> : null}
        {payload ? (
          <article
            className="ll-reader-article"
            style={{
              margin: '0 auto',
              maxWidth: lineWidthToCss(settings.lineWidth),
              fontSize: `${String(settings.fontSizePx)}px`,
              lineHeight: 1.65,
            }}
          >
            <h1>{payload.title}</h1>
            {payload.blocks.map((blk, i) =>
              renderReaderBlock(blk, i, {
                keepImages: settings.keepImages,
                keepLinks: settings.keepLinks,
              }),
            )}
          </article>
        ) : null}
      </div>
    </div>
  );
}
