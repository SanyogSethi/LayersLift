import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { ModuleLevel, ModuleLifecycleStatus } from '../core/types';

export function Button({
  variant = 'default',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'danger';
}) {
  const variantClass =
    variant === 'primary'
      ? 'll-btn ll-btn-primary'
      : variant === 'danger'
        ? 'll-btn ll-btn-danger'
        : 'll-btn';
  return (
    <button
      type={rest.type ?? 'button'}
      className={`${variantClass} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Switch({
  id,
  checked,
  disabled = false,
  label,
  onChange,
}: {
  id?: string;
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className="ll-switch"
      onClick={() => {
        onChange(!checked);
      }}
    >
      <span className="ll-switch-track" aria-hidden="true">
        <span className="ll-switch-thumb" />
      </span>
    </button>
  );
}

export function levelLabel(level: ModuleLevel): string {
  switch (level) {
    case 0:
      return 'L0 Storage';
    case 1:
      return 'L1 Active tab';
    case 2:
      return 'L2 Page changes';
    case 3:
      return 'L3 Background';
  }
}

export function statusLabel(status: ModuleLifecycleStatus): string {
  switch (status) {
    case 'on':
      return 'On';
    case 'off':
      return 'Off';
    case 'paused':
      return 'Paused';
    case 'permission_denied':
      return 'Needs access';
    case 'error':
      return 'Error';
    case 'reload_required':
      return 'Reload tabs to finish turning off';
  }
}

export function StatusBadge({ status }: { status: ModuleLifecycleStatus }) {
  const cls =
    status === 'on'
      ? 'll-badge ll-badge-on'
      : status === 'error' || status === 'permission_denied'
        ? 'll-badge ll-badge-danger'
        : 'll-badge';
  return <span className={cls}>{statusLabel(status)}</span>;
}

export function Card({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div className={`ll-card ${className}`.trim()}>{children}</div>;
}

export function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'danger';
  children: ReactNode;
}) {
  const cls = tone === 'danger' ? 'll-notice ll-notice-danger' : 'll-notice';
  return (
    <div className={cls} role={tone === 'danger' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export function ModuleMark({ mark }: { mark: string }) {
  return (
    <span className="ll-mark" aria-hidden="true">
      {mark}
    </span>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  confirmVariant = 'primary',
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  confirmVariant?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, onCancel]);

  if (!open) {
    return null;
  }
  return (
    <div className="ll-dialog-backdrop" role="presentation">
      <div className="ll-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} style={{ marginTop: 0, marginBottom: '8px', fontSize: '18px' }}>
          {title}
        </h2>
        {description ? (
          <p style={{ marginTop: 0, color: 'var(--ink-muted)' }}>{description}</p>
        ) : null}
        {children}
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '8px',
            marginTop: '16px',
          }}
        >
          <button ref={cancelRef} type="button" className="ll-btn" onClick={onCancel}>
            Cancel
          </button>
          <Button variant={confirmVariant} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
