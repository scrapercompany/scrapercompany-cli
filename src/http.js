import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8'));
export const CLI_VERSION = pkg.version;

function parseIntHeader(headers, name) {
  const raw = headers.get(name);
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

export class CliApiError extends Error {
  constructor(message, { status, body, requestId } = {}) {
    super(message);
    this.name = 'CliApiError';
    this.status = status;
    this.body = body;
    this.requestId = requestId ?? null;
  }
}

/** `/v1/calendar` -> `/v1/sandbox/calendar`: free sample data. A header cannot do this, only the path. */
export function sandboxPath(path) {
  const p = path.startsWith('/') ? path : `/${path}`;
  if (p === '/v1/sandbox' || p.startsWith('/v1/sandbox/')) return p;
  if (!p.startsWith('/v1/')) throw new Error(`--sandbox works with /v1/ endpoints, not "${path}".`);
  return `/v1/sandbox/${p.slice('/v1/'.length)}`;
}

export async function apiRequest({
  method,
  path,
  baseUrl,
  apiKey,
  body,
  query,
  headers: extraHeaders,
  sandbox = false,
  fetchImpl = globalThis.fetch,
}) {
  if (!fetchImpl) {
    throw new Error('Global fetch is unavailable. Node.js 18 or newer is required.');
  }
  const cleanPath = sandbox ? sandboxPath(path) : path.startsWith('/') ? path : `/${path}`;
  const url = new URL(baseUrl.replace(/\/+$/, '') + cleanPath);
  if (query && typeof query === 'object') {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) {
        for (const item of v) url.searchParams.append(k, String(item));
      } else {
        url.searchParams.append(k, String(v));
      }
    }
  }

  const headers = new Headers({
    accept: 'application/json',
    'user-agent': `scrapercompany-cli/${CLI_VERSION} (node/${process.versions.node})`,
  });
  // The sandbox needs no key, so none is sent there.
  if (apiKey && !sandbox) headers.set('x-api-key', apiKey);
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) headers.set(k, v);
  }

  let encodedBody;
  if (body !== undefined) {
    encodedBody = typeof body === 'string' ? body : JSON.stringify(body);
    if (!headers.has('content-type')) headers.set('content-type', 'application/json');
  }

  const response = await fetchImpl(url.toString(), {
    method: method.toUpperCase(),
    headers,
    body: encodedBody,
    redirect: 'manual',
  });

  const text = await response.text();
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  const requestId = response.headers.get('x-request-id');
  const creditsCharged = parseIntHeader(response.headers, 'x-credits-charged');
  const creditsRemaining = parseIntHeader(response.headers, 'x-credits-remaining');

  if (!response.ok) {
    const detail =
      parsed && typeof parsed === 'object' && 'detail' in parsed
        ? typeof parsed.detail === 'string'
          ? parsed.detail
          : JSON.stringify(parsed.detail)
        : typeof parsed === 'string' && parsed
          ? parsed
          : response.statusText || `HTTP ${response.status}`;
    throw new CliApiError(
      `HTTP ${response.status}: ${detail}${requestId ? ` (request ${requestId})` : ''}`,
      { status: response.status, body: parsed, requestId },
    );
  }

  return {
    status: response.status,
    data: parsed,
    headers: response.headers,
    requestId,
    creditsCharged,
    creditsRemaining,
  };
}
