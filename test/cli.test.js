import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { runCli } from '../src/cli.js';
import { findEndpoint, loadEndpoints, searchEndpoints } from '../src/endpoints.js';

const execFileAsync = promisify(execFile);

const here = dirname(fileURLToPath(import.meta.url));
const BIN = join(here, '..', 'bin', 'scrapercompany.js');

function capture(argv, opts = {}) {
  let out = '';
  let err = '';
  const stdout = { write: (s) => { out += String(s); } };
  const stderr = { write: (s) => { err += String(s); } };
  return runCli(argv, { stdout, stderr, env: {}, ...opts }).then((code) => ({
    code,
    stdout: out,
    stderr: err,
  }));
}

function makeMockFetch(handler) {
  const seen = [];
  const fetchImpl = async (url, init = {}) => {
    const req = {
      url: new URL(String(url)),
      method: init.method || 'GET',
      headers: new Headers(init.headers),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    seen.push(req);
    return handler(req);
  };
  return { fetchImpl, seen };
}

function jsonResp(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

const tempDirs = [];
function makeTempDir() {
  const d = mkdtempSync(join(tmpdir(), 'sc-cli-test-'));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('endpoints offline index', () => {
  it('bundles all 639 endpoints and supports search + info', async () => {
    const all = loadEndpoints();
    assert.equal(all.length, 639);

    const zillow = searchEndpoints('zillow');
    assert.ok(zillow.length >= 2);
    assert.ok(zillow.some((e) => e.path === '/v1/zillow/search'));

    const info = findEndpoint('scrape');
    assert.ok(info);
    assert.equal(info.path, '/v1/scrape');
    assert.equal(info.resource, 'web_scraping');

    const resSearch = await capture(['endpoints', 'search', 'google hotels', '--limit', '5']);
    assert.equal(resSearch.code, 0);
    assert.match(resSearch.stdout, /SLUG/);
    assert.match(resSearch.stdout, /google-hotels|calendar|search/);

    const resInfo = await capture(['endpoints', 'info', 'scrape']);
    assert.equal(resInfo.code, 0);
    assert.match(resInfo.stdout, /POST \/v1\/scrape/);
    assert.match(resInfo.stdout, /client\.web_scraping\.scrape/);
    assert.match(resInfo.stdout, /client\.webScraping\.scrape/);
  });
});

describe('config set-key and permissions', () => {
  it('saves API key with 0600 permissions and reads it back', async () => {
    const dir = makeTempDir();
    const cfgPath = join(dir, 'scrapercompany', 'config.json');

    const res = await capture(['config', 'set-key', 'sk_live_1234567890abcdef'], { configPath: cfgPath });
    assert.equal(res.code, 0);
    assert.match(res.stdout, /mode 0600/);

    const mode = statSync(cfgPath).mode & 0o777;
    assert.equal(mode, 0o600);
    const saved = JSON.parse(readFileSync(cfgPath, 'utf8'));
    assert.equal(saved.apiKey, 'sk_live_1234567890abcdef');

    const getRes = await capture(['config', 'get-key'], { configPath: cfgPath });
    assert.equal(getRes.code, 0);
    assert.equal(getRes.stdout.trim(), 'sk_liv...cdef');
  });
});

describe('scrape, serp, hotels, call, credits commands', () => {
  it('scrape sends /v1/scrape options and writes --out file', async () => {
    const dir = makeTempDir();
    const outFile = join(dir, 'page.md');
    const { fetchImpl, seen } = makeMockFetch(() =>
      jsonResp(
        { url: 'https://example.com', format: 'markdown', content: '# Example Domain' },
        200,
        { 'x-credits-charged': '5', 'x-credits-remaining': '995', 'x-request-id': 'req_s1' },
      ),
    );
    const res = await capture(
      ['scrape', 'https://example.com', '--format', 'markdown', '--render', '--premium', '--out', outFile],
      { env: { SCRAPERCOMPANY_API_KEY: 'sk_test' }, fetchImpl },
    );
    assert.equal(res.code, 0);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url.pathname, '/v1/scrape');
    assert.deepEqual(seen[0].body, {
      url: 'https://example.com',
      format: 'markdown',
      render: true,
      premium: true,
    });
    assert.equal(readFileSync(outFile, 'utf8'), '# Example Domain\n');
    assert.match(res.stderr, /charged=5 remaining=995/);
  });

  it('serp supports --market and --format csv/jsonl', async () => {
    const { fetchImpl, seen } = makeMockFetch(() =>
      jsonResp({
        organic_results: [
          { position: 1, title: 'Coffee, Best', link: 'https://a.test' },
          { position: 2, title: 'Cafe Two', link: 'https://b.test' },
        ],
      }),
    );

    const csvRes = await capture(['serp', 'best coffee', '--market', 'US', '--format', 'csv'], {
      env: { SCRAPERCOMPANY_API_KEY: 'sk_test' },
      fetchImpl,
    });
    assert.equal(csvRes.code, 0);
    assert.equal(seen[0].url.pathname, '/v1/google/search');
    assert.deepEqual(seen[0].body, { q: 'best coffee', gl: 'us' });
    const lines = csvRes.stdout.trimEnd().split('\n');
    assert.equal(lines[0], 'position,title,link');
    assert.equal(lines[1], '1,"Coffee, Best",https://a.test');

    const jsonlRes = await capture(['serp', 'best coffee', '--format', 'jsonl'], {
      env: { SCRAPERCOMPANY_API_KEY: 'sk_test' },
      fetchImpl,
    });
    assert.equal(jsonlRes.code, 0);
    const parsed = jsonlRes.stdout.trimEnd().split('\n').map((l) => JSON.parse(l));
    assert.equal(parsed.length, 2);
    assert.equal(parsed[1].title, 'Cafe Two');
  });

  it('hotels search and hotels calendar hit the right endpoints', async () => {
    const { fetchImpl, seen } = makeMockFetch((req) => {
      if (req.url.pathname === '/v1/search') {
        return jsonResp({ matches: [{ name: 'Hilton Chicago', token: 'tok_hilton' }] });
      }
      return jsonResp({ token: 'tok_hilton', rates: [{ stay_date: '2027-01-01', rate: 199 }] });
    });

    const s = await capture(['hotels', 'search', 'Hilton Chicago', '--city', 'Chicago'], {
      env: { SCRAPERCOMPANY_API_KEY: 'sk_test' },
      fetchImpl,
    });
    assert.equal(s.code, 0);
    assert.deepEqual(seen[0].body, { name: 'Hilton Chicago', city: 'Chicago' });
    assert.equal(JSON.parse(s.stdout).matches[0].token, 'tok_hilton');

    const c = await capture(['hotels', 'calendar', 'tok_hilton', '--days', '90', '--format', 'csv'], {
      env: { SCRAPERCOMPANY_API_KEY: 'sk_test' },
      fetchImpl,
    });
    assert.equal(c.code, 0);
    assert.deepEqual(seen[1].body, { token: 'tok_hilton', days: 90 });
    assert.match(c.stdout, /stay_date,rate\n2027-01-01,199/);
  });

  it('call sends custom method, path, JSON body, query params, and --sandbox path', async () => {
    const { fetchImpl, seen } = makeMockFetch(() => jsonResp({ items: [{ id: 1, name: 'Test' }] }));
    const res = await capture(
      [
        'call',
        'POST',
        '/v1/zillow/search',
        '-d',
        '{"location":"Austin, TX"}',
        '--query',
        'limit=5',
        '--sandbox',
        '--format',
        'jsonl',
      ],
      { fetchImpl },
    );
    assert.equal(res.code, 0);
    assert.equal(seen[0].method, 'POST');
    assert.equal(seen[0].url.pathname, '/v1/sandbox/zillow/search');
    assert.equal(seen[0].url.searchParams.get('limit'), '5');
    assert.deepEqual(seen[0].body, { location: 'Austin, TX' });
    assert.deepEqual(JSON.parse(res.stdout.trim()), { id: 1, name: 'Test' });
  });

  it('--sandbox never sends the API key or reaches a paid endpoint', async () => {
    const { fetchImpl, seen } = makeMockFetch(() => jsonResp({ sandbox: true }));
    for (const path of ['/v1/calendar', 'v1/calendar', '/v1/sandbox/calendar']) {
      const res = await capture(['call', 'POST', path, '-d', '{}', '--sandbox', '--api-key', 'sk_test'], { fetchImpl });
      assert.equal(res.code, 0);
    }
    const outside = await capture(['call', 'GET', '/health', '--sandbox'], { fetchImpl });
    assert.notEqual(outside.code, 0);
    assert.equal(seen.length, 3);
    for (const call of seen) {
      assert.equal(call.url.pathname, '/v1/sandbox/calendar');
      assert.equal(call.headers.get('x-api-key'), null);
    }
  });

  it('credits fetches /v1/billing and displays balance summary', async () => {
    const { fetchImpl } = makeMockFetch(() =>
      jsonResp({
        mode: 'enforce',
        plan: { name: 'Starter', code: 'starter' },
        credits: { balance: 45710, reserved: 20, available: 45690, credits_used: 1790, billable_requests: 312 },
        period: { start: '2026-10-01', end: '2026-11-01' },
      }),
    );
    const res = await capture(['credits'], { env: { SCRAPERCOMPANY_API_KEY: 'sk_test' }, fetchImpl });
    assert.equal(res.code, 0);
    assert.match(res.stdout, /Starter/);
    assert.match(res.stdout, /45690/);
  });

  it('works end-to-end against a real local HTTP server via bin entrypoint', async () => {
    const server = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json', 'x-credits-charged': '0' });
      res.end(JSON.stringify({ markets: ['US', 'GB'], seenKey: req.headers['x-api-key'] }));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
      const { stdout: out } = await execFileAsync(
        process.execPath,
        [BIN, 'call', 'GET', '/v1/markets', '--base-url', `http://127.0.0.1:${port}`, '--api-key', 'sk_e2e'],
        { encoding: 'utf8' },
      );
      const parsed = JSON.parse(out);
      assert.deepEqual(parsed.markets, ['US', 'GB']);
      assert.equal(parsed.seenKey, 'sk_e2e');
    } finally {
      server.close();
    }
  });
});
