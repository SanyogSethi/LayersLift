import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { copyText, triggerBlobDownload } from '../../../core/clipboard';
import {
  formatPipError,
  isPopoutTabMode,
  openDocumentPipWindow,
  openPinnedExtensionTab,
} from '../../../core/pip';
import { StorageQuotaError, subscribeModuleStorage } from '../../../core/storage';
import type { ModuleUiProps } from '../../../core/types';
import { Button, Card, Notice } from '../../../ui/components';
import {
  createNoteItem,
  DEFAULT_NOTES_SETTINGS,
  exportNotesAsMarkdown,
  filterNotes,
  formatNoteDateLabel,
  getFirstLinePreview,
  sortNotes,
  type NoteItem,
  type NotesSettings,
} from '../model';

interface NoteEditorPanelProps {
  note: NoteItem;
  inPip: boolean;
  isPopoutTab: boolean;
  isPipOpen: boolean;
  saveState: 'Saved' | 'Saving...';
  copiedBanner: boolean;
  quotaError: string | null;
  pipNotice: string | null;
  pipError: string | null;
  onBack: () => void;
  onDockBack: () => void;
  onPopOutToPinnedTab: () => void;
  onFloatNote: () => void;
  onChangeTitle: (value: string) => void;
  onChangeBody: (value: string) => void;
  onTogglePin: () => void;
  onCopy: () => void;
  onDelete: () => void;
}

function NoteEditorPanel({
  note,
  inPip,
  isPopoutTab,
  isPipOpen,
  saveState,
  copiedBanner,
  quotaError,
  pipNotice,
  pipError,
  onBack,
  onDockBack,
  onPopOutToPinnedTab,
  onFloatNote,
  onChangeTitle,
  onChangeBody,
  onTogglePin,
  onCopy,
  onDelete,
}: NoteEditorPanelProps) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        padding: inPip ? '12px' : '0',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '8px',
        }}
      >
        {inPip ? (
          <Button onClick={onDockBack}>Dock back</Button>
        ) : (
          <Button onClick={onBack}>Back to notes</Button>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>{saveState}</span>
          {!inPip ? (
            isPopoutTab ? (
              <Button variant="primary" aria-pressed={isPipOpen} onClick={onFloatNote}>
                {isPipOpen ? 'Close float' : 'Float note'}
              </Button>
            ) : (
              <Button onClick={onPopOutToPinnedTab}>Pop out</Button>
            )
          ) : null}
        </div>
      </div>

      {!inPip && isPopoutTab ? (
        <Notice>Keep this tab open — closing it closes the floating window.</Notice>
      ) : null}
      {!inPip && pipNotice ? <Notice>{pipNotice}</Notice> : null}
      {!inPip && pipError ? <Notice tone="danger">{pipError}</Notice> : null}
      {quotaError ? <Notice tone="danger">{quotaError}</Notice> : null}

      <label htmlFor={inPip ? 'pip-note-title' : 'note-title'} className="ll-sr-only">
        Title
      </label>
      <input
        id={inPip ? 'pip-note-title' : 'note-title'}
        className="ll-input"
        type="text"
        placeholder="Title"
        value={note.title}
        onChange={(e) => {
          onChangeTitle(e.target.value);
        }}
      />

      <label htmlFor={inPip ? 'pip-note-body' : 'note-body'} className="ll-sr-only">
        Note body
      </label>
      <textarea
        id={inPip ? 'pip-note-body' : 'note-body'}
        className="ll-input"
        placeholder="Start typing"
        rows={inPip ? 10 : 9}
        style={{ minHeight: '210px', resize: 'vertical', fontFamily: 'var(--font-sans)' }}
        value={note.body}
        onChange={(e) => {
          onChangeBody(e.target.value);
        }}
      />

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
        <div style={{ display: 'flex', gap: '8px' }}>
          <Button aria-pressed={note.pinned} onClick={onTogglePin}>
            {note.pinned ? 'Unpin' : 'Pin'}
          </Button>
          <Button onClick={onCopy}>{copiedBanner ? 'Copied' : 'Copy'}</Button>
        </div>
        {!inPip ? (
          <Button variant="danger" onClick={onDelete}>
            Delete
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export default function QuickNotesPopupView({ ctx, surface }: ModuleUiProps) {
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [settings, setSettings] = useState<NotesSettings>(DEFAULT_NOTES_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'Saved' | 'Saving...'>('Saved');
  const [quotaError, setQuotaError] = useState<string | null>(null);
  const [deletedUndo, setDeletedUndo] = useState<NoteItem | null>(null);
  const [copiedBanner, setCopiedBanner] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

  const isPopoutTab = isPopoutTabMode();
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const [pipNotice, setPipNotice] = useState<string | null>(null);
  const [pipError, setPipError] = useState<string | null>(null);

  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingNotesRef = useRef<NoteItem[] | null>(null);
  const pipWindowRef = useRef<Window | null>(null);

  useEffect(() => {
    let cancelled = false;

    const refresh = (isInitial: boolean) => {
      void Promise.all([
        ctx.storage.get<NoteItem[]>('items', []),
        ctx.storage.get<NotesSettings>('settings', DEFAULT_NOTES_SETTINGS),
        ctx.storage.get<string | null>('popoutNoteId', null),
      ]).then(([savedNotes, savedSettings, popoutNoteId]) => {
        if (cancelled) {
          return;
        }
        const normalized = Array.isArray(savedNotes) ? savedNotes : [];
        if (isInitial || autosaveTimer.current === null) {
          setNotes(normalized);
        }
        setSettings(savedSettings);
        if (
          surface === 'sidepanel' &&
          typeof popoutNoteId === 'string' &&
          normalized.some((n) => n.id === popoutNoteId)
        ) {
          setActiveNoteId(popoutNoteId);
          void ctx.storage.remove('popoutNoteId');
        }
        if (isInitial) {
          setLoading(false);
        }
      });
    };

    refresh(true);
    const unsubscribe = subscribeModuleStorage('notes', () => {
      if (!cancelled) {
        refresh(false);
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
      if (autosaveTimer.current !== null) {
        clearTimeout(autosaveTimer.current);
        autosaveTimer.current = null;
        if (pendingNotesRef.current) {
          void ctx.storage.set('items', pendingNotesRef.current);
          pendingNotesRef.current = null;
        }
      }
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        pipWindowRef.current.close();
      }
      pipWindowRef.current = null;
    };
  }, [ctx, surface]);

  async function persistNotes(nextNotes: NoteItem[]): Promise<void> {
    pendingNotesRef.current = null;
    setNotes(nextNotes);
    try {
      setQuotaError(null);
      await ctx.storage.set('items', nextNotes);
      setSaveState('Saved');
    } catch (err) {
      if (err instanceof StorageQuotaError) {
        setQuotaError('Storage is almost full. Export or delete notes.');
      } else {
        setQuotaError(err instanceof Error ? err.message : 'Failed to save notes.');
      }
    }
  }

  function schedulePersist(nextNotes: NoteItem[]): void {
    pendingNotesRef.current = nextNotes;
    setNotes(nextNotes);
    setSaveState('Saving...');
    if (autosaveTimer.current !== null) {
      clearTimeout(autosaveTimer.current);
    }
    autosaveTimer.current = setTimeout(() => {
      autosaveTimer.current = null;
      void persistNotes(nextNotes);
    }, 220);
  }

  function flushPendingPersist(): void {
    if (autosaveTimer.current !== null) {
      clearTimeout(autosaveTimer.current);
      autosaveTimer.current = null;
      void persistNotes(pendingNotesRef.current ?? notes);
    }
  }

  function closePipWindow(): void {
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
    }
    pipWindowRef.current = null;
    setPipWindow(null);
  }

  async function handlePopOutToPinnedTab(note: NoteItem): Promise<void> {
    setPipNotice(null);
    setPipError(null);
    flushPendingPersist();
    await ctx.storage.set('popoutNoteId', note.id);
    await openPinnedExtensionTab('/sidepanel.html?popout=1#notes');
    setPipNotice('Opened in a pinned tab. Click Float note there to float above tabs.');
  }

  function handleFloatNoteFromTab(note: NoteItem): void {
    setPipNotice(null);
    setPipError(null);

    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      closePipWindow();
      return;
    }

    // Call documentPictureInPicture.requestWindow() directly from click with zero await before it
    void openDocumentPipWindow({
      width: 360,
      height: 420,
      title: note.title.trim() || 'Quick Note',
    })
      .then((win) => {
        pipWindowRef.current = win;
        setPipWindow(win);
        win.addEventListener('pagehide', () => {
          pipWindowRef.current = null;
          setPipWindow(null);
        });
      })
      .catch((err: unknown) => {
        setPipError(formatPipError(err));
      });
  }

  const visibleNotes = useMemo(() => {
    const sorted = sortNotes(notes, settings.newestFirst);
    return filterNotes(sorted, search);
  }, [notes, settings.newestFirst, search]);

  const activeNote = useMemo(
    () => notes.find((n) => n.id === activeNoteId) ?? null,
    [notes, activeNoteId],
  );

  if (loading) {
    return (
      <Card>
        <p style={{ margin: 0 }}>Loading notes...</p>
      </Card>
    );
  }

  if (activeNote) {
    const sharedProps = {
      note: activeNote,
      isPopoutTab,
      isPipOpen: pipWindow !== null,
      saveState,
      copiedBanner,
      quotaError,
      pipNotice,
      pipError,
      onBack: () => {
        flushPendingPersist();
        closePipWindow();
        setPipNotice(null);
        setPipError(null);
        setActiveNoteId(null);
      },
      onDockBack: () => {
        closePipWindow();
      },
      onPopOutToPinnedTab: () => {
        void handlePopOutToPinnedTab(activeNote);
      },
      onFloatNote: () => {
        handleFloatNoteFromTab(activeNote);
      },
      onChangeTitle: (val: string) => {
        const now = Date.now();
        schedulePersist(
          notes.map((n) => (n.id === activeNote.id ? { ...n, title: val, updatedAt: now } : n)),
        );
      },
      onChangeBody: (val: string) => {
        const now = Date.now();
        schedulePersist(
          notes.map((n) => (n.id === activeNote.id ? { ...n, body: val, updatedAt: now } : n)),
        );
      },
      onTogglePin: () => {
        const next = notes.map((n) => (n.id === activeNote.id ? { ...n, pinned: !n.pinned } : n));
        void persistNotes(next);
      },
      onCopy: () => {
        const text = activeNote.title
          ? `${activeNote.title}\n\n${activeNote.body}`
          : activeNote.body;
        void copyText(text).then((ok) => {
          if (ok) {
            setCopiedBanner(true);
            setTimeout(() => {
              setCopiedBanner(false);
            }, 1500);
          }
        });
      },
      onDelete: () => {
        const remaining = notes.filter((n) => n.id !== activeNote.id);
        closePipWindow();
        setDeletedUndo(activeNote);
        setActiveNoteId(null);
        void persistNotes(remaining);
      },
    };

    return (
      <>
        <NoteEditorPanel {...sharedProps} inPip={false} />
        {pipWindow && !pipWindow.closed
          ? createPortal(<NoteEditorPanel {...sharedProps} inPip={true} />, pipWindow.document.body)
          : null}
      </>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
        <label htmlFor="notes-search" className="ll-sr-only">
          Search notes
        </label>
        <input
          id="notes-search"
          className="ll-input"
          type="search"
          placeholder="Search notes"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
          }}
        />
        <Button
          variant="primary"
          onClick={() => {
            const created = createNoteItem();
            const next = [created, ...notes];
            setDeletedUndo(null);
            setActiveNoteId(created.id);
            void persistNotes(next);
          }}
        >
          New
        </Button>
      </div>

      {quotaError ? <Notice tone="danger">{quotaError}</Notice> : null}

      {deletedUndo ? (
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Note deleted</span>
            <Button
              onClick={() => {
                const restored = deletedUndo;
                setDeletedUndo(null);
                void persistNotes([restored, ...notes]);
              }}
            >
              Undo
            </Button>
          </div>
        </Card>
      ) : null}

      {notes.length === 0 ? (
        <Card>
          <div style={{ textAlign: 'center', padding: '12px 4px' }}>
            <strong style={{ display: 'block', marginBottom: '4px' }}>No notes yet</strong>
            <span style={{ color: 'var(--ink-muted)', fontSize: '13px' }}>
              Create your first one.
            </span>
          </div>
        </Card>
      ) : visibleNotes.length === 0 ? (
        <Card>
          <p style={{ margin: 0, color: 'var(--ink-muted)' }}>
            No notes match &ldquo;{search}&rdquo;.
          </p>
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {visibleNotes.map((note) => (
            <button
              key={note.id}
              type="button"
              className="ll-card"
              style={{
                textAlign: 'left',
                cursor: 'pointer',
                width: '100%',
                minHeight: '44px',
              }}
              onClick={() => {
                setActiveNoteId(note.id);
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <strong style={{ fontSize: '14px' }}>{note.title.trim() || 'Untitled note'}</strong>
                {note.pinned ? <span className="ll-badge ll-badge-on">Pinned</span> : null}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--ink-muted)', marginTop: '2px' }}>
                {getFirstLinePreview(note.body)} · {formatNoteDateLabel(note.updatedAt)}
              </div>
            </button>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
          Saved in this browser only.
        </span>
        <Button
          onClick={() => {
            setShowOptions((v) => !v);
          }}
        >
          {showOptions ? 'Hide options' : 'Options'}
        </Button>
      </div>

      {showOptions ? (
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label
              htmlFor="notes-newest-first"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}
            >
              <input
                id="notes-newest-first"
                type="checkbox"
                checked={settings.newestFirst}
                onChange={(e) => {
                  const next = { ...settings, newestFirst: e.target.checked };
                  setSettings(next);
                  void ctx.storage.set('settings', next);
                }}
              />
              <span>Newest first</span>
            </label>
            <Button
              disabled={notes.length === 0}
              onClick={() => {
                const md = exportNotesAsMarkdown(notes);
                triggerBlobDownload(
                  'layerslift-notes.md',
                  new Blob([md], { type: 'text/markdown' }),
                );
              }}
            >
              Export as file
            </Button>
            {confirmDeleteAll ? (
              <div style={{ display: 'flex', gap: '8px' }}>
                <Button
                  variant="danger"
                  style={{ flex: 1 }}
                  onClick={() => {
                    setConfirmDeleteAll(false);
                    setDeletedUndo(null);
                    void persistNotes([]);
                  }}
                >
                  Confirm delete all
                </Button>
                <Button
                  onClick={() => {
                    setConfirmDeleteAll(false);
                  }}
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                variant="danger"
                disabled={notes.length === 0}
                onClick={() => {
                  setConfirmDeleteAll(true);
                }}
              >
                Delete all notes
              </Button>
            )}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
