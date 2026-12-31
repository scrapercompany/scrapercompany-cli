import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const INDEX_PATH = join(dirname(fileURLToPath(import.meta.url)), 'generated', 'endpoints.json');

let cached;

export function loadEndpoints() {
  if (!cached) {
    cached = JSON.parse(readFileSync(INDEX_PATH, 'utf8'));
  }
  return cached.endpoints;
}

export function searchEndpoints(query, { group, tag, limit = 25 } = {}) {
  const all = loadEndpoints();
  const terms = String(query || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const groupLower = group ? String(group).toLowerCase() : null;
  const tagLower = tag ? String(tag).toLowerCase() : null;

  const scored = [];
  for (const ep of all) {
    if (groupLower && ep.group.toLowerCase() !== groupLower) continue;
    if (tagLower && !ep.tag.toLowerCase().includes(tagLower)) continue;

    if (terms.length === 0) {
      scored.push({ ep, score: 1 });
      continue;
    }

    const haySlug = ep.slug.toLowerCase();
    const hayOp = ep.op_id.toLowerCase();
    const hayPath = ep.path.toLowerCase();
    const hayRes = `${ep.resource}.${ep.py_method} ${ep.ts_resource}.${ep.ts_method}`.toLowerCase();
    const hayTag = `${ep.tag} ${ep.group}`.toLowerCase();
    const haySummary = (ep.summary || '').toLowerCase();

    let score = 0;
    let matchedAll = true;
    for (const term of terms) {
      let termScore = 0;
      if (haySlug === term || hayOp === term || ep.resource.toLowerCase() === term) termScore += 100;
      else if (haySlug.includes(term) || hayOp.includes(term)) termScore += 50;
      if (hayPath.includes(term)) termScore += 40;
      if (hayRes.includes(term)) termScore += 35;
      if (hayTag.includes(term)) termScore += 25;
      if (haySummary.includes(term)) termScore += 15;
      if (termScore === 0) {
        matchedAll = false;
        break;
      }
      score += termScore;
    }
    if (matchedAll) scored.push({ ep, score });
  }

  scored.sort((a, b) => b.score - a.score || a.ep.slug.localeCompare(b.ep.slug));
  return scored.slice(0, limit).map((s) => s.ep);
}

export function findEndpoint(slugOrId) {
  const needle = String(slugOrId || '').trim().toLowerCase();
  if (!needle) return null;
  const all = loadEndpoints();
  return (
    all.find((e) => e.slug.toLowerCase() === needle) ||
    all.find((e) => e.op_id.toLowerCase() === needle) ||
    all.find((e) => e.path.toLowerCase() === needle) ||
    all.find((e) => `${e.resource}.${e.py_method}`.toLowerCase() === needle) ||
    all.find((e) => `${e.ts_resource}.${e.ts_method}`.toLowerCase() === needle) ||
    null
  );
}
