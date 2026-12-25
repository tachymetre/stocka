export type Cell = string | number | null;

export function toCsv(rows: readonly (readonly Cell[])[]): string {
  return rows.map((row) => row.map(quote).join(',')).join('\r\n');
}

function quote(cell: Cell): string {
  if (cell === null) return '';
  if (typeof cell === 'number') return String(cell);
  // Spreadsheets run text that starts like a formula, and company names come from outside.
  const safe = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function download(fileName: string, text: string): void {
  // The byte order mark tells Excel that this is UTF-8.
  const url = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  // Some browsers cancel the download when the URL disappears right away.
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
