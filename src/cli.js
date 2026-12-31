import { writeFileSync } from 'node:fs';
import {
  clearConfig,
  loadConfig,
  maskKey,
  resolveApiKey,
  resolveBaseUrl,
  resolveConfigPath,
  saveConfig,
} from './config.js';
import { findEndpoint, loadEndpoints, searchEndpoints } from './endpoints.js';
import { formatData, formatTable } from './format.js';
import { apiRequest, CLI_VERSION } from './http.js';

const ROOT_HELP = `scrapercompany (sc) v${CLI_VERSION} — Official CLI for the ScraperCompany API (639 endpoints)

Usage:
  scrapercompany <command> [options]
  sc <command> [options]

Commands:
  scrape <url>                   Scrape any URL to markdown, html, or text
  serp <query>                   Search Google SERP (POST /v1/google/search)
  hotels search <name>           Find a Google Hotels property token
  hotels calendar <token>        Fetch live Google Hotels rate calendar
  call <METHOD> <PATH>           Call any of the 639 API endpoints directly
  endpoints search <query>       Search all 639 endpoints offline
  endpoints info <slug>          Show schema, parameters & examples for an endpoint
  endpoints list                 List endpoints (filter with --group)
  credits                        Show remaining credit balance & recent usage
  config set-key <key>           Save API key to ~/.config/scrapercompany/config.json (0600)
  config get-key                 Show configured API key (masked)
  config set-base-url <url>      Save custom API base URL
  config path                    Print config file path
  config clear                   Remove saved config file

Global Options:
  --api-key <key>                API key (overrides SCRAPERCOMPANY_API_KEY & config)
  --base-url <url>               API origin (overrides SCRAPERCOMPANY_BASE_URL & config)
  --quiet                        Suppress credit/status notices on stderr
  -v, --version                  Print CLI version
  -h, --help                     Show help
`;

function parseArgs(argv, { valueFlags = new Set(), boolFlags = new Set(), multiFlags = new Set() } = {}) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (!arg.startsWith('-') || arg === '-') {
      positionals.push(arg);
      continue;
    }
    let key;
    let inlineVal;
    const eqIdx = arg.indexOf('=');
    if (eqIdx !== -1) {
      key = arg.slice(0, eqIdx);
      inlineVal = arg.slice(eqIdx + 1);
    } else {
      key = arg;
    }

    if (boolFlags.has(key)) {
      flags[key] = inlineVal !== undefined ? inlineVal !== 'false' && inlineVal !== '0' : true;
    } else if (multiFlags.has(key)) {
      const val = inlineVal !== undefined ? inlineVal : argv[++i];
      if (val === undefined) throw new Error(`Missing value for ${key}`);
      if (!flags[key]) flags[key] = [];
      flags[key].push(val);
    } else if (valueFlags.has(key)) {
      const val = inlineVal !== undefined ? inlineVal : argv[++i];
      if (val === undefined) throw new Error(`Missing value for ${key}`);
      flags[key] = val;
    } else {
      throw new Error(`Unknown option: ${key}`);
    }
  }
  return { positionals, flags };
}

const GLOBAL_VALUE_FLAGS = new Set(['--api-key', '--base-url']);
const GLOBAL_BOOL_FLAGS = new Set(['-h', '--help', '-v', '--version', '--quiet']);

function emitOutput(content, outPath, stdout) {
  if (outPath) {
    writeFileSync(outPath, content, 'utf8');
  } else {
    stdout.write(content);
  }
}

function logCredits(res, stderr, quiet) {
  if (quiet) return;
  if (res.creditsCharged !== null || res.creditsRemaining !== null) {
    const parts = [];
    if (res.creditsCharged !== null) parts.push(`charged=${res.creditsCharged}`);
    if (res.creditsRemaining !== null) parts.push(`remaining=${res.creditsRemaining}`);
    if (res.requestId) parts.push(`request=${res.requestId}`);
    stderr.write(`[scrapercompany] ${parts.join(' ')}\n`);
  }
}

function requireKey(flags, ctx, { allowMissing = false } = {}) {
  const key = resolveApiKey({ flagKey: flags['--api-key'], env: ctx.env, configPath: ctx.configPath });
  if (!key && !allowMissing) {
    throw new Error(
      'No API key configured. Run `scrapercompany config set-key sk_...`, set SCRAPERCOMPANY_API_KEY, or pass --api-key.',
    );
  }
  return key;
}

async function cmdScrape(rest, ctx) {
  const { positionals, flags } = parseArgs(rest, {
    valueFlags: new Set([
      ...GLOBAL_VALUE_FLAGS,
      '--format',
      '-f',
      '--country',
      '--wait-for',
      '--wait-ms',
      '--timeout',
      '--out',
      '-o',
    ]),
    boolFlags: new Set([...GLOBAL_BOOL_FLAGS, '--render', '--premium', '--screenshot', '--full-page', '--raw']),
  });
  if (flags['-h'] || flags['--help'] || positionals.length === 0) {
    ctx.stdout.write(
      `Usage: scrapercompany scrape <url> [options]

Options:
  --format, -f <markdown|html|text>  Output format (default: markdown)
  --render                           Run the page's JavaScript first (5 credits)
  --premium                          Use the premium network (10 credits, 75 with --render)
  --country <ISO2>                   Country code (e.g. US, GB, DE)
  --wait-for <selector>              CSS selector to wait for (implies --render)
  --wait-ms <ms>                     Extra wait time in milliseconds
  --screenshot                       Capture screenshot
  --full-page                        Capture full-page screenshot
  --raw                              Print full JSON API response instead of page content
  --out, -o <file>                   Write output to file
`,
    );
    return positionals.length === 0 && !flags['-h'] && !flags['--help'] ? 2 : 0;
  }

  const url = positionals[0];
  const fmt = (flags['--format'] || flags['-f'] || 'markdown').toLowerCase();
  if (!['markdown', 'html', 'text'].includes(fmt)) {
    throw new Error(`Invalid --format "${fmt}". Expected markdown, html, or text.`);
  }
  const body = { url, format: fmt };
  if (flags['--render'] || flags['--wait-for'] || flags['--screenshot']) body.render = true;
  if (flags['--premium']) body.premium = true;
  if (flags['--country']) body.country = flags['--country'].toUpperCase();
  if (flags['--wait-for']) body.wait_for = flags['--wait-for'];
  if (flags['--wait-ms']) body.wait_ms = Number(flags['--wait-ms']);
  if (flags['--timeout']) body.timeout_s = Number(flags['--timeout']);
  if (flags['--screenshot']) body.screenshot = true;
  if (flags['--full-page']) body.full_page = true;

  const apiKey = requireKey(flags, ctx);
  const baseUrl = resolveBaseUrl({ flagBaseUrl: flags['--base-url'], env: ctx.env, configPath: ctx.configPath });
  const res = await apiRequest({
    method: 'POST',
    path: '/v1/scrape',
    baseUrl,
    apiKey,
    body,
    fetchImpl: ctx.fetch,
  });
  logCredits(res, ctx.stderr, flags['--quiet']);
  const outPath = flags['--out'] || flags['-o'];
  if (flags['--raw']) {
    emitOutput(`${JSON.stringify(res.data, null, 2)}\n`, outPath, ctx.stdout);
  } else {
    const content =
      res.data && typeof res.data === 'object' && typeof res.data.content === 'string'
        ? res.data.content
        : JSON.stringify(res.data, null, 2);
    emitOutput(content.endsWith('\n') ? content : `${content}\n`, outPath, ctx.stdout);
  }
  return 0;
}

async function cmdSerp(rest, ctx) {
  const { positionals, flags } = parseArgs(rest, {
    valueFlags: new Set([
      ...GLOBAL_VALUE_FLAGS,
      '--market',
      '--gl',
      '--hl',
      '--location',
      '--num',
      '--page',
      '--format',
      '-f',
      '--out',
      '-o',
    ]),
    boolFlags: new Set([...GLOBAL_BOOL_FLAGS]),
  });
  if (flags['-h'] || flags['--help'] || positionals.length === 0) {
    ctx.stdout.write(
      `Usage: scrapercompany serp <query> [options]

Options:
  --market, --gl <CODE>        Country/market code (default: US)
  --hl <lang>                  Interface language (e.g. en)
  --location <text>            Geographic location string
  --num <n>                    Number of results per page
  --page <n>                   Page number (1-indexed)
  --format, -f <json|jsonl|csv> Output format (default: json)
  --out, -o <file>             Write output to file
`,
    );
    return positionals.length === 0 && !flags['-h'] && !flags['--help'] ? 2 : 0;
  }

  const q = positionals.join(' ');
  const body = { q };
  const market = flags['--market'] || flags['--gl'];
  if (market) body.gl = market.toLowerCase();
  if (flags['--hl']) body.hl = flags['--hl'];
  if (flags['--location']) body.location = flags['--location'];
  if (flags['--num']) body.num = Number(flags['--num']);
  if (flags['--page']) body.page = Number(flags['--page']);

  const apiKey = requireKey(flags, ctx);
  const baseUrl = resolveBaseUrl({ flagBaseUrl: flags['--base-url'], env: ctx.env, configPath: ctx.configPath });
  const res = await apiRequest({
    method: 'POST',
    path: '/v1/google/search',
    baseUrl,
    apiKey,
    body,
    fetchImpl: ctx.fetch,
  });
  logCredits(res, ctx.stderr, flags['--quiet']);
  const out = formatData(res.data, flags['--format'] || flags['-f'] || 'json');
  emitOutput(out, flags['--out'] || flags['-o'], ctx.stdout);
  return 0;
}

async function cmdHotels(rest, ctx) {
  const sub = rest[0];
  if (!sub || sub === '-h' || sub === '--help') {
    ctx.stdout.write(
      `Usage:
  scrapercompany hotels search <name> [--city <city>] [--market US] [--format json|jsonl|csv]
  scrapercompany hotels calendar <token> [--days 90] [--market US] [--currency USD] [--format json|jsonl|csv]
`,
    );
    return sub ? 0 : 2;
  }

  if (sub === 'search') {
    const { positionals, flags } = parseArgs(rest.slice(1), {
      valueFlags: new Set([
        ...GLOBAL_VALUE_FLAGS,
        '--city',
        '--market',
        '--currency',
        '--limit',
        '--format',
        '-f',
        '--out',
        '-o',
      ]),
      boolFlags: new Set([...GLOBAL_BOOL_FLAGS]),
    });
    if (flags['-h'] || flags['--help'] || positionals.length === 0) {
      ctx.stdout.write(
        'Usage: scrapercompany hotels search <name> [--city <city>] [--market US] [--format json|jsonl|csv]\n',
      );
      return positionals.length === 0 && !flags['-h'] && !flags['--help'] ? 2 : 0;
    }
    const body = { name: positionals.join(' ') };
    if (flags['--city']) body.city = flags['--city'];
    if (flags['--market']) body.market = flags['--market'];
    if (flags['--currency']) body.currency = flags['--currency'];
    if (flags['--limit']) body.limit = Number(flags['--limit']);

    const apiKey = requireKey(flags, ctx);
    const baseUrl = resolveBaseUrl({ flagBaseUrl: flags['--base-url'], env: ctx.env, configPath: ctx.configPath });
    const res = await apiRequest({
      method: 'POST',
      path: '/v1/search',
      baseUrl,
      apiKey,
      body,
      fetchImpl: ctx.fetch,
    });
    logCredits(res, ctx.stderr, flags['--quiet']);
    emitOutput(formatData(res.data, flags['--format'] || flags['-f'] || 'json'), flags['--out'] || flags['-o'], ctx.stdout);
    return 0;
  }

  if (sub === 'calendar') {
    const { positionals, flags } = parseArgs(rest.slice(1), {
      valueFlags: new Set([
        ...GLOBAL_VALUE_FLAGS,
        '--days',
        '--market',
        '--currency',
        '--adults',
        '--los',
        '--start',
        '--format',
        '-f',
        '--out',
        '-o',
      ]),
      boolFlags: new Set([...GLOBAL_BOOL_FLAGS]),
    });
    if (flags['-h'] || flags['--help'] || positionals.length === 0) {
      ctx.stdout.write(
        'Usage: scrapercompany hotels calendar <token> [--days 90] [--market US] [--currency USD] [--format json|jsonl|csv]\n',
      );
      return positionals.length === 0 && !flags['-h'] && !flags['--help'] ? 2 : 0;
    }
    const body = { token: positionals[0] };
    if (flags['--days']) body.days = Number(flags['--days']);
    if (flags['--market']) body.market = flags['--market'];
    if (flags['--currency']) body.currency = flags['--currency'];
    if (flags['--adults']) body.adults = Number(flags['--adults']);
    if (flags['--los']) body.los = Number(flags['--los']);
    if (flags['--start']) body.start = flags['--start'];

    const apiKey = requireKey(flags, ctx);
    const baseUrl = resolveBaseUrl({ flagBaseUrl: flags['--base-url'], env: ctx.env, configPath: ctx.configPath });
    const res = await apiRequest({
      method: 'POST',
      path: '/v1/calendar',
      baseUrl,
      apiKey,
      body,
      fetchImpl: ctx.fetch,
    });
    logCredits(res, ctx.stderr, flags['--quiet']);
    emitOutput(formatData(res.data, flags['--format'] || flags['-f'] || 'json'), flags['--out'] || flags['-o'], ctx.stdout);
    return 0;
  }

  throw new Error(`Unknown hotels subcommand "${sub}". Expected "search" or "calendar".`);
}

async function cmdCall(rest, ctx) {
  const { positionals, flags } = parseArgs(rest, {
    valueFlags: new Set([...GLOBAL_VALUE_FLAGS, '-d', '--data', '--format', '-f', '--out', '-o']),
    boolFlags: new Set([...GLOBAL_BOOL_FLAGS, '--sandbox']),
    multiFlags: new Set(['--query', '-q', '--header', '-H']),
  });
  if (flags['-h'] || flags['--help'] || positionals.length < 2) {
    ctx.stdout.write(
      `Usage: scrapercompany call <METHOD> <PATH> [options]

Options:
  -d, --data '<json>'            JSON request body
  -q, --query <k=v>              Query parameter (repeatable)
  -H, --header <Key: Value>      Extra HTTP header (repeatable)
  --sandbox                      Free sample data from /v1/sandbox, no key needed
  --format, -f <json|jsonl|csv>  Output format (default: json)
  --out, -o <file>               Write output to file
`,
    );
    return positionals.length < 2 && !flags['-h'] && !flags['--help'] ? 2 : 0;
  }

  const method = positionals[0].toUpperCase();
  const path = positionals[1];
  const rawData = flags['-d'] ?? flags['--data'];
  let body;
  if (rawData !== undefined) {
    try {
      body = JSON.parse(rawData);
    } catch (err) {
      throw new Error(`Invalid JSON passed to --data: ${err.message}`);
    }
  }

  const query = {};
  for (const pair of [...(flags['--query'] || []), ...(flags['-q'] || [])]) {
    const idx = pair.indexOf('=');
    if (idx === -1) throw new Error(`Invalid --query "${pair}". Expected k=v.`);
    const k = pair.slice(0, idx);
    const v = pair.slice(idx + 1);
    if (k in query) {
      query[k] = Array.isArray(query[k]) ? [...query[k], v] : [query[k], v];
    } else {
      query[k] = v;
    }
  }

  const headers = {};
  for (const rawHeader of [...(flags['--header'] || []), ...(flags['-H'] || [])]) {
    const idx = rawHeader.indexOf(':');
    if (idx === -1) throw new Error(`Invalid --header "${rawHeader}". Expected "Name: Value".`);
    headers[rawHeader.slice(0, idx).trim()] = rawHeader.slice(idx + 1).trim();
  }

  const sandbox = Boolean(flags['--sandbox']);
  const apiKey = requireKey(flags, ctx, { allowMissing: sandbox });
  const baseUrl = resolveBaseUrl({ flagBaseUrl: flags['--base-url'], env: ctx.env, configPath: ctx.configPath });

  const res = await apiRequest({
    method,
    path,
    baseUrl,
    apiKey,
    body,
    query: Object.keys(query).length ? query : undefined,
    headers: Object.keys(headers).length ? headers : undefined,
    sandbox,
    fetchImpl: ctx.fetch,
  });
  logCredits(res, ctx.stderr, flags['--quiet']);
  emitOutput(formatData(res.data, flags['--format'] || flags['-f'] || 'json'), flags['--out'] || flags['-o'], ctx.stdout);
  return 0;
}

async function cmdCredits(rest, ctx) {
  const { flags } = parseArgs(rest, {
    valueFlags: new Set([...GLOBAL_VALUE_FLAGS, '--format', '-f']),
    boolFlags: new Set([...GLOBAL_BOOL_FLAGS]),
  });
  if (flags['-h'] || flags['--help']) {
    ctx.stdout.write('Usage: scrapercompany credits [--format text|json]\n');
    return 0;
  }

  const apiKey = requireKey(flags, ctx);
  const baseUrl = resolveBaseUrl({ flagBaseUrl: flags['--base-url'], env: ctx.env, configPath: ctx.configPath });
  const billing = await apiRequest({
    method: 'GET',
    path: '/v1/billing',
    baseUrl,
    apiKey,
    fetchImpl: ctx.fetch,
  });

  const fmt = (flags['--format'] || flags['-f'] || 'text').toLowerCase();
  if (fmt === 'json') {
    ctx.stdout.write(`${JSON.stringify(billing.data, null, 2)}\n`);
    return 0;
  }

  const d = billing.data || {};
  const plan = d.plan || {};
  const credits = d.credits || {};
  const period = d.period || {};
  const lines = [
    `Plan:              ${plan.name || plan.code || 'unknown'} (mode: ${d.mode || 'unknown'})`,
    `Credits available: ${credits.available ?? credits.balance ?? 'n/a'}`,
    `Credits balance:   ${credits.balance ?? 'n/a'} (reserved: ${credits.reserved ?? 0})`,
    `Credits used:      ${credits.credits_used ?? 'n/a'} (${credits.billable_requests ?? 0} billable requests)`,
  ];
  if (period.start || period.end) {
    lines.push(`Billing period:    ${period.start || '?'} -> ${period.end || '?'}`);
  }
  ctx.stdout.write(`${lines.join('\n')}\n`);
  return 0;
}

function cmdEndpoints(rest, ctx) {
  const sub = rest[0];
  if (!sub || sub === '-h' || sub === '--help') {
    const total = loadEndpoints().length;
    ctx.stdout.write(
      `Offline index of all ${total} ScraperCompany API endpoints.

Usage:
  scrapercompany endpoints search <query> [--group <g>] [--tag <t>] [--limit 25] [--format table|json|jsonl|csv]
  scrapercompany endpoints info <slug> [--format text|json]
  scrapercompany endpoints list [--group <g>] [--limit 50] [--format table|json]
`,
    );
    return sub ? 0 : 2;
  }

  if (sub === 'search' || sub === 'list') {
    const { positionals, flags } = parseArgs(rest.slice(1), {
      valueFlags: new Set([...GLOBAL_VALUE_FLAGS, '--group', '--tag', '--limit', '--format', '-f']),
      boolFlags: new Set([...GLOBAL_BOOL_FLAGS]),
    });
    if (flags['-h'] || flags['--help']) {
      ctx.stdout.write(`Usage: scrapercompany endpoints ${sub} [query] [--group <g>] [--limit 25] [--format table|json]\n`);
      return 0;
    }
    const query = positionals.join(' ');
    const limit = flags['--limit'] ? Number(flags['--limit']) : sub === 'list' ? 50 : 25;
    const matches = searchEndpoints(query, { group: flags['--group'], tag: flags['--tag'], limit });
    const fmt = (flags['--format'] || flags['-f'] || 'table').toLowerCase();
    if (fmt !== 'table') {
      ctx.stdout.write(formatData(matches, fmt));
      return 0;
    }
    if (matches.length === 0) {
      ctx.stdout.write(`No endpoints matched "${query}".\n`);
      return 0;
    }
    const rows = matches.map((e) => [
      e.slug,
      `${e.method} ${e.path}`,
      e.credits ? `${e.credits}${e.variable ? '+' : ''}` : 'free',
      e.tag,
      e.summary.length > 56 ? `${e.summary.slice(0, 55)}…` : e.summary,
    ]);
    ctx.stdout.write(formatTable(['SLUG', 'ENDPOINT', 'CREDITS', 'TAG', 'SUMMARY'], rows));
    return 0;
  }

  if (sub === 'info') {
    const { positionals, flags } = parseArgs(rest.slice(1), {
      valueFlags: new Set([...GLOBAL_VALUE_FLAGS, '--format', '-f']),
      boolFlags: new Set([...GLOBAL_BOOL_FLAGS]),
    });
    if (flags['-h'] || flags['--help'] || positionals.length === 0) {
      ctx.stdout.write('Usage: scrapercompany endpoints info <slug|operationId|path|resource.method>\n');
      return positionals.length === 0 && !flags['-h'] && !flags['--help'] ? 2 : 0;
    }
    const ep = findEndpoint(positionals[0]);
    if (!ep) {
      throw new Error(
        `Endpoint "${positionals[0]}" not found. Try \`scrapercompany endpoints search ${positionals[0]}\`.`,
      );
    }
    const fmt = (flags['--format'] || flags['-f'] || 'text').toLowerCase();
    if (fmt === 'json') {
      ctx.stdout.write(`${JSON.stringify(ep, null, 2)}\n`);
      return 0;
    }
    const credits = ep.credits ? `${ep.credits}${ep.variable ? '+' : ''} credits` : 'free';
    const lines = [
      `${ep.method} ${ep.path}  (${credits})`,
      `Slug:        ${ep.slug}  (op: ${ep.op_id})`,
      `Tag / Group: ${ep.tag} / ${ep.group}`,
      `Python SDK:  client.${ep.resource}.${ep.py_method}(...)`,
      `TS SDK:      client.${ep.ts_resource}.${ep.ts_method}(...)`,
      `Docs:        ${ep.docs_url}`,
    ];
    if (ep.summary) lines.push(`Summary:     ${ep.summary}`);
    if (ep.params.length > 0) {
      lines.push('', 'Parameters:');
      const pRows = ep.params.map((p) => [
        p.name + (p.required ? '*' : ''),
        p.in,
        p.type,
        p.desc || '',
      ]);
      lines.push(formatTable(['NAME', 'IN', 'TYPE', 'DESCRIPTION'], pRows).trimEnd());
    }
    ctx.stdout.write(`${lines.join('\n')}\n`);
    return 0;
  }

  throw new Error(`Unknown endpoints subcommand "${sub}". Expected "search", "info", or "list".`);
}

function cmdConfig(rest, ctx) {
  const sub = rest[0];
  const cfgPath = resolveConfigPath(ctx.env, ctx.configPath);
  if (!sub || sub === '-h' || sub === '--help') {
    ctx.stdout.write(
      `Usage:
  scrapercompany config set-key <key>
  scrapercompany config get-key
  scrapercompany config set-base-url <url>
  scrapercompany config path
  scrapercompany config clear
`,
    );
    return sub ? 0 : 2;
  }
  if (sub === 'set-key') {
    const key = rest[1];
    if (!key) throw new Error('Usage: scrapercompany config set-key <key>');
    const existing = loadConfig(cfgPath);
    saveConfig(cfgPath, { ...existing, apiKey: key });
    ctx.stdout.write(`Saved API key (${maskKey(key)}) to ${cfgPath} (mode 0600).\n`);
    return 0;
  }
  if (sub === 'get-key') {
    const key = resolveApiKey({ env: ctx.env, configPath: ctx.configPath });
    ctx.stdout.write(`${maskKey(key)}\n`);
    return 0;
  }
  if (sub === 'set-base-url') {
    const url = rest[1];
    if (!url) throw new Error('Usage: scrapercompany config set-base-url <url>');
    const existing = loadConfig(cfgPath);
    saveConfig(cfgPath, { ...existing, baseUrl: url.replace(/\/+$/, '') });
    ctx.stdout.write(`Saved base URL (${url.replace(/\/+$/, '')}) to ${cfgPath}.\n`);
    return 0;
  }
  if (sub === 'path') {
    ctx.stdout.write(`${cfgPath}\n`);
    return 0;
  }
  if (sub === 'clear') {
    const removed = clearConfig(cfgPath);
    ctx.stdout.write(removed ? `Removed ${cfgPath}.\n` : `No config file at ${cfgPath}.\n`);
    return 0;
  }
  throw new Error(`Unknown config subcommand "${sub}".`);
}

export async function runCli(
  argv,
  {
    env = process.env,
    fetchImpl = globalThis.fetch,
    stdout = process.stdout,
    stderr = process.stderr,
    configPath,
  } = {},
) {
  const ctx = { env, fetch: fetchImpl, stdout, stderr, configPath };
  const cmd = argv[0];
  if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
    stdout.write(ROOT_HELP);
    return 0;
  }
  if (cmd === '-v' || cmd === '--version') {
    stdout.write(`${CLI_VERSION}\n`);
    return 0;
  }

  try {
    switch (cmd) {
      case 'scrape':
        return await cmdScrape(argv.slice(1), ctx);
      case 'serp':
        return await cmdSerp(argv.slice(1), ctx);
      case 'hotels':
        return await cmdHotels(argv.slice(1), ctx);
      case 'call':
        return await cmdCall(argv.slice(1), ctx);
      case 'credits':
        return await cmdCredits(argv.slice(1), ctx);
      case 'endpoints':
        return cmdEndpoints(argv.slice(1), ctx);
      case 'config':
        return cmdConfig(argv.slice(1), ctx);
      default:
        stderr.write(`Unknown command "${cmd}". Run \`scrapercompany --help\` for usage.\n`);
        return 2;
    }
  } catch (err) {
    stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}
