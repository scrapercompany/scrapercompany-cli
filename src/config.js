import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const DEFAULT_BASE_URL = 'https://api.scrapercompany.com';

export function resolveConfigPath(env = process.env, explicitPath) {
  if (explicitPath) return explicitPath;
  if (env.SCRAPERCOMPANY_CONFIG_PATH) return env.SCRAPERCOMPANY_CONFIG_PATH;
  const xdg = env.XDG_CONFIG_HOME;
  const base = xdg ? xdg : join(homedir(), '.config');
  return join(base, 'scrapercompany', 'config.json');
}

export function loadConfig(configPath) {
  if (!existsSync(configPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveConfig(configPath, data) {
  const dir = dirname(configPath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const body = `${JSON.stringify(data, null, 2)}\n`;
  writeFileSync(configPath, body, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(configPath, 0o600);
  } catch {
    // Non-POSIX filesystems may ignore chmod.
  }
}

export function clearConfig(configPath) {
  if (existsSync(configPath)) {
    rmSync(configPath, { force: true });
    return true;
  }
  return false;
}

export function resolveApiKey({ flagKey, env = process.env, configPath } = {}) {
  if (flagKey) return flagKey;
  if (env.SCRAPERCOMPANY_API_KEY) return env.SCRAPERCOMPANY_API_KEY;
  const cfg = loadConfig(resolveConfigPath(env, configPath));
  return cfg.apiKey || cfg.api_key || undefined;
}

export function resolveBaseUrl({ flagBaseUrl, env = process.env, configPath } = {}) {
  if (flagBaseUrl) return flagBaseUrl.replace(/\/+$/, '');
  if (env.SCRAPERCOMPANY_BASE_URL) return env.SCRAPERCOMPANY_BASE_URL.replace(/\/+$/, '');
  const cfg = loadConfig(resolveConfigPath(env, configPath));
  const raw = cfg.baseUrl || cfg.base_url || DEFAULT_BASE_URL;
  return String(raw).replace(/\/+$/, '');
}

export function maskKey(key) {
  if (!key) return '(not set)';
  if (key.length <= 10) return `${key.slice(0, 3)}***`;
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}
