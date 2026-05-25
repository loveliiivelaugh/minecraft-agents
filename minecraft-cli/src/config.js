import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_WORKSPACE_PATH = path.resolve(PACKAGE_ROOT, '..');
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 25565;
const DEFAULT_BOT_USERNAME = 'codex-bot';
const DEFAULT_JAVA_BIN = '/opt/homebrew/opt/openjdk@21/bin/java';

export function getConfigDir(env = process.env) {
  const explicitRuntimeHome = normalizePath(env.MINECRAFT_RUNTIME_HOME);
  if (explicitRuntimeHome) {
    return explicitRuntimeHome;
  }

  return path.join(getWorkspaceRoot(env), '.runtime', 'minecraft-cli');
}

export function getConfigPath(env = process.env) {
  return path.join(getConfigDir(env), 'config.json');
}

export function getRuntimeDir(env = process.env) {
  return path.join(getConfigDir(env), 'runtime');
}

export function getDefaultConfig() {
  return {
    workspacePath: DEFAULT_WORKSPACE_PATH,
    host: DEFAULT_HOST,
    port: DEFAULT_PORT,
    botUsername: DEFAULT_BOT_USERNAME,
    javaBin: DEFAULT_JAVA_BIN,
    startupMessage: 'codex-bot online',
    updatedAt: null
  };
}

export function getWorkspaceRoot(env = process.env) {
  return normalizePath(env.MINECRAFT_WORKSPACE_PATH) || DEFAULT_WORKSPACE_PATH;
}

export async function ensureConfigDir(env = process.env) {
  await fs.mkdir(getConfigDir(env), { recursive: true, mode: 0o700 });
  await fs.mkdir(getRuntimeDir(env), { recursive: true, mode: 0o700 });
}

export async function loadConfig(env = process.env) {
  try {
    const raw = await fs.readFile(getConfigPath(env), 'utf8');
    return sanitizeConfig(JSON.parse(raw));
  } catch (error) {
    if (error.code === 'ENOENT') {
      return sanitizeConfig({});
    }

    throw new Error(`Failed to read config at ${getConfigPath(env)}: ${error.message}`);
  }
}

export async function saveConfig(config, env = process.env) {
  await ensureConfigDir(env);
  const nextConfig = sanitizeConfig(config);
  const configPath = getConfigPath(env);
  await fs.writeFile(configPath, `${JSON.stringify(nextConfig, null, 2)}\n`, { mode: 0o600 });
  await fs.chmod(configPath, 0o600);
  return nextConfig;
}

export function resolveRuntimeConfig(env = process.env, config = {}) {
  const saved = sanitizeConfig(config);

  return {
    workspacePath: getWorkspaceRoot(env) || saved.workspacePath,
    host: normalizeString(env.MC_HOST) || saved.host,
    port: normalizePort(env.MC_PORT) || saved.port,
    botUsername: normalizeString(env.MC_USERNAME) || saved.botUsername,
    javaBin: normalizePath(env.JAVA_BIN) || saved.javaBin,
    startupMessage: normalizeString(env.MC_STARTUP_MESSAGE) || saved.startupMessage,
    updatedAt: saved.updatedAt
  };
}

function sanitizeConfig(config = {}) {
  const defaults = getDefaultConfig();
  return {
    workspacePath: normalizePath(config.workspacePath) || defaults.workspacePath,
    host: normalizeString(config.host) || defaults.host,
    port: normalizePort(config.port) || defaults.port,
    botUsername: normalizeString(config.botUsername) || defaults.botUsername,
    javaBin: normalizePath(config.javaBin) || defaults.javaBin,
    startupMessage: normalizeString(config.startupMessage) || defaults.startupMessage,
    updatedAt: normalizeString(config.updatedAt) || null
  };
}

function normalizeString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function normalizePath(value) {
  const normalized = normalizeString(value);
  return normalized ? path.resolve(normalized) : '';
}

function normalizePort(value) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}
