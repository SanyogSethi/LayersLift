export function escapeCsvCell(raw: string): string {
  const needsFormulaEscape = /^[=+\-@]/.test(raw);
  const safe = needsFormulaEscape ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export async function copyText(text: string): Promise<boolean> {
  const nav = (
    globalThis as { navigator?: { clipboard?: { writeText?: (t: string) => Promise<void> } } }
  ).navigator;
  if (nav?.clipboard?.writeText) {
    await nav.clipboard.writeText(text);
    return true;
  }
  return false;
}

export function triggerBlobDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
