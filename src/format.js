/** Zero-dependency output formatters: JSON, JSONL, CSV, and aligned terminal tables. */

function stringifyCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function escapeCsvCell(text) {
  if (text.includes('"') || text.includes(',') || text.includes('\n') || text.includes('\r')) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function toCsv(rows, columns) {
  const list = Array.isArray(rows) ? rows : Array.from(rows);
  if (list.length === 0 && !columns?.length) return '';
  let cols = columns;
  if (!cols) {
    const seen = new Set();
    for (const row of list) {
      if (row && typeof row === 'object') {
        for (const k of Object.keys(row)) seen.add(k);
      }
    }
    cols = [...seen];
  }
  if (cols.length === 0) return '';
  const lines = [cols.map(escapeCsvCell).join(',')];
  for (const row of list) {
    const rec = row && typeof row === 'object' ? row : { value: row };
    lines.push(cols.map((c) => escapeCsvCell(stringifyCell(rec[c]))).join(','));
  }
  return `${lines.join('\n')}\n`;
}

export function toJsonl(rows) {
  const list = Array.isArray(rows) ? rows : Array.from(rows);
  if (list.length === 0) return '';
  return `${list.map((r) => JSON.stringify(r)).join('\n')}\n`;
}

/**
 * Extract tabular rows from a ScraperCompany response object for `--format csv|jsonl`.
 * Looks for the primary array field (e.g. `organic_results`, `rates`, `matches`, `items`, etc.),
 * falling back to wrapping the top-level object as a single-row array.
 */
const PREFERRED_ARRAY_KEYS = [
  'organic_results',
  'rates',
  'matches',
  'results',
  'items',
  'places',
  'products',
  'jobs',
  'reviews',
  'videos',
  'images',
  'news_results',
  'shopping_results',
  'hotels',
  'flights',
  'datasets',
  'endpoints',
  'data',
];

export function extractRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    for (const key of PREFERRED_ARRAY_KEYS) {
      if (Array.isArray(payload[key])) return payload[key];
    }
    for (const value of Object.values(payload)) {
      if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'object') {
        return value;
      }
    }
    return [payload];
  }
  return [{ value: payload }];
}

export function formatData(payload, format = 'json') {
  const fmt = String(format || 'json').toLowerCase();
  if (fmt === 'json') {
    return `${JSON.stringify(payload, null, 2)}\n`;
  }
  if (fmt === 'jsonl') {
    return toJsonl(extractRows(payload));
  }
  if (fmt === 'csv') {
    return toCsv(extractRows(payload));
  }
  throw new Error(`Unsupported output format "${format}". Expected json, jsonl, or csv.`);
}

export function formatTable(headers, rows) {
  const strRows = rows.map((r) => r.map((cell) => String(cell ?? '')));
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...strRows.map((r) => (r[i] ?? '').length)),
  );
  const pad = (row) => row.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd();
  const sep = widths.map((w) => '-'.repeat(w)).join('  ');
  return `${[pad(headers), sep, ...strRows.map(pad)].join('\n')}\n`;
}
