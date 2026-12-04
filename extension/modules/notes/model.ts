export interface NoteItem {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface NotesSettings {
  newestFirst: boolean;
}

export const DEFAULT_NOTES_SETTINGS: NotesSettings = {
  newestFirst: true,
};

export function createNoteItem(
  partial?: { id?: string; title?: string; body?: string; pinned?: boolean },
  now: number = Date.now(),
): NoteItem {
  return {
    id: partial?.id ?? crypto.randomUUID(),
    title: partial?.title ?? '',
    body: partial?.body ?? '',
    pinned: partial?.pinned ?? false,
    createdAt: now,
    updatedAt: now,
  };
}

export function sortNotes(notes: readonly NoteItem[], newestFirst: boolean): NoteItem[] {
  return [...notes].sort((a, b) => {
    if (a.pinned !== b.pinned) {
      return a.pinned ? -1 : 1;
    }
    return newestFirst ? b.updatedAt - a.updatedAt : a.updatedAt - b.updatedAt;
  });
}

export function filterNotes(notes: readonly NoteItem[], query: string): NoteItem[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return [...notes];
  }
  return notes.filter((n) => n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q));
}

export function getFirstLinePreview(body: string): string {
  const firstLine = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) {
    return 'Empty note';
  }
  return firstLine.length > 64 ? `${firstLine.slice(0, 61)}...` : firstLine;
}

export function formatNoteDateLabel(timestamp: number, now: number = Date.now()): string {
  const dayMs = 86_400_000;
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfNoteDay = new Date(timestamp);
  startOfNoteDay.setHours(0, 0, 0, 0);
  const diffDays = Math.round((startOfToday.getTime() - startOfNoteDay.getTime()) / dayMs);

  if (diffDays <= 0) {
    return 'Today';
  }
  if (diffDays === 1) {
    return 'Yesterday';
  }
  if (diffDays <= 7) {
    return 'Last week';
  }
  return new Date(timestamp).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function exportNotesAsMarkdown(notes: readonly NoteItem[]): string {
  if (notes.length === 0) {
    return '# LayersLift Quick Notes\n\n(No notes)\n';
  }
  return notes
    .map((n) => {
      const heading = n.title.trim() || 'Untitled note';
      const pinTag = n.pinned ? ' [Pinned]' : '';
      return `## ${heading}${pinTag}\n\n${n.body.trim()}`;
    })
    .join('\n\n---\n\n');
}
