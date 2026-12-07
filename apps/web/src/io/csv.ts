/** CSV / tab-separated text (Excel "Save as CSV", or rows copied from Excel) → rows keyed by column. */
export interface Col { key: string; label: string; required?: boolean; hint?: string }

export function parseTable(text: string): string[][] {
  const t = text.replace(/^﻿/, '');
  const firstLine = t.split(/\r?\n/, 1)[0] ?? '';
  const sep = firstLine.includes('\t') ? '\t' : firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9%]/g, '');

/** Maps the header row to the known columns (by key or label, ignoring case and punctuation). */
export function toRows(table: string[][], cols: Col[]) {
  if (!table.length) return { rows: [] as Record<string, string>[], mapped: [] as string[], unknown: [] as string[] };
  const header = table[0];
  const index = header.map((h) => {
    const k = norm(h);
    return cols.find((c) => norm(c.key) === k || norm(c.label) === k || norm(c.label).startsWith(k) && k.length > 3)?.key ?? null;
  });
  const rows = table.slice(1).map((r) => {
    const o: Record<string, string> = {};
    index.forEach((k, i) => { if (k) o[k] = (r[i] ?? '').trim(); });
    return o;
  });
  return { rows, mapped: index.filter((x): x is string => !!x), unknown: header.filter((_, i) => !index[i]) };
}

const esc = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Downloads rows as a CSV file that Excel opens (UTF-8 with BOM). */
export function downloadCsv(file: string, cols: Col[], rows: Record<string, unknown>[]) {
  const text = [cols.map((c) => esc(c.label)).join(','), ...rows.map((r) => cols.map((c) => esc(r[c.key])).join(','))].join('\r\n');
  downloadText(file, `﻿${text}`, 'text/csv;charset=utf-8');
}

export function downloadText(file: string, text: string, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
