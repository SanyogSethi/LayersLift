import { describe, expect, it } from 'vitest';
import {
  createNoteItem,
  exportNotesAsMarkdown,
  filterNotes,
  formatNoteDateLabel,
  getFirstLinePreview,
  sortNotes,
} from '../model';

describe('Quick Notes logic', () => {
  it('sorts pinned notes first and orders by updatedAt according to newestFirst', () => {
    const older = createNoteItem(
      { id: '1', title: 'Older', body: 'first line', pinned: false },
      100,
    );
    const newer = createNoteItem(
      { id: '2', title: 'Newer', body: 'second line', pinned: false },
      200,
    );
    const pinnedOld = createNoteItem(
      { id: '3', title: 'Pinned', body: 'pinned', pinned: true },
      50,
    );

    expect(sortNotes([older, newer, pinnedOld], true).map((n) => n.id)).toEqual(['3', '2', '1']);
    expect(sortNotes([older, newer, pinnedOld], false).map((n) => n.id)).toEqual(['3', '1', '2']);
  });

  it('filters notes by title and body and formats previews and dates', () => {
    const now = new Date('2026-06-15T12:00:00Z').getTime();
    const todayNote = createNoteItem({ title: 'Groceries', body: 'Apples\nBananas' }, now);
    const yesterdayNote = createNoteItem(
      { title: 'Meeting', body: 'Roadmap notes' },
      now - 86_400_000,
    );

    expect(filterNotes([todayNote, yesterdayNote], 'banana').map((n) => n.title)).toEqual([
      'Groceries',
    ]);
    expect(getFirstLinePreview(todayNote.body)).toBe('Apples');
    expect(formatNoteDateLabel(now, now)).toBe('Today');
    expect(formatNoteDateLabel(now - 86_400_000, now)).toBe('Yesterday');
    expect(exportNotesAsMarkdown([todayNote])).toContain('## Groceries\n\nApples\nBananas');
  });
});
