import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

import {
  ensureConfigDir,
  getConfigPath,
  getRuntimeDir,
  loadConfig,
  resolveRuntimeConfig,
} from '../../../minecraft-cli/src/config.js';
import { getPaths } from '../../../minecraft-cli/src/runtime-paths.js';
import {
  appendCommand,
  isProcessRunning,
  readJson,
  readPid,
  removeFile,
  waitForFile,
  writePid,
} from '../../../minecraft-cli/src/runtime-state.js';
import {
  deriveLatestDemoHeuristics,
  readLatestDemoHeuristics,
} from './demo-heuristics';
import {
  getTelemetryOverview,
  ingestTelemetryBatch,
  listTelemetrySessions,
  readTelemetrySession,
} from './telemetry';

type RuntimeContext = {
  runtimeConfig: Awaited<ReturnType<typeof resolveRuntimeConfig>>;
  paths: ReturnType<typeof getPaths>;
};

type CommandPayload = {
  type: string;
  [key: string]: unknown;
};

const LONG_RUNNING_COMMANDS = new Set(['gather', 'build-basic-shelter', 'deposit-items']);

export async function getMinecraftOverview(env = process.env) {
  const context = await getRuntimeContext(env);
  const [bot, server, observation, autonomy, posture, civic, memory, logs, telemetry] = await Promise.all([
    summarizeBot(context.paths),
    summarizeServer(context.paths),
    readObservation(context.paths),
    readAutonomyStatus(context.runtimeConfig, env),
    readPosture(context.runtimeConfig, env),
    readTownStatus(context.runtimeConfig, env),
    readMemory(context.runtimeConfig, env),
    readRecentLogs(context.paths),
    getTelemetryOverview(context.paths),
  ]);

  const warnings = [
    !bot.running ? 'Bot daemon is not running.' : null,
    bot.running && !bot.connected ? 'Bot daemon is running but not connected to the server.' : null,
    !server.running ? 'Minecraft server is not running.' : null,
    !autonomy.available ? `Autonomy bridge unavailable: ${autonomy.error}` : null,
  ].filter(Boolean);

  return {
    ok: true,
    runtime: {
      workspacePath: context.runtimeConfig.workspacePath,
      runtimeDir: getRuntimeDir(env),
      configPath: getConfigPath(env),
      host: context.runtimeConfig.host,
      port: context.runtimeConfig.port,
      botUsername: context.runtimeConfig.botUsername,
    },
    server,
    bot,
    observation,
    autonomy,
    posture,
    civic,
    memory,
    telemetry,
    logs,
    warnings,
  };
}

export async function ingestMinecraftTelemetry(
  payload: {
    sessionId?: string;
    source?: string;
    player?: string | null;
    events?: Array<Record<string, unknown>>;
  },
  env = process.env,
) {
  const context = await getRuntimeContext(env);
  return ingestTelemetryBatch(context.paths, payload);
}

export async function getMinecraftTelemetry(env = process.env) {
  const context = await getRuntimeContext(env);
  return getTelemetryOverview(context.paths);
}

export async function getMinecraftTelemetrySessions(limit = 8, env = process.env) {
  const context = await getRuntimeContext(env);
  return listTelemetrySessions(context.paths, limit);
}

export async function getMinecraftTelemetrySession(sessionId: string, limit = 30, env = process.env) {
  const context = await getRuntimeContext(env);
  return readTelemetrySession(context.paths, sessionId, limit);
}

export async function deriveMinecraftDemoHeuristics(limit = 3, env = process.env) {
  const context = await getRuntimeContext(env);
  return deriveLatestDemoHeuristics(context.paths, limit);
}

export async function getMinecraftDemoHeuristics(env = process.env) {
  const context = await getRuntimeContext(env);
  return readLatestDemoHeuristics(context.paths);
}

export async function dispatchMinecraftCommand(payload: CommandPayload, env = process.env) {
  const context = await getRuntimeContext(env);

  if (payload.type === 'autonomy') {
    const action = typeof payload.action === 'string' ? payload.action : '';
    if (!['start', 'stop', 'status', 'tick'].includes(action)) {
      throw new Error('Unsupported autonomy action.');
    }
    return runAutonomyCommand(context.runtimeConfig, env, ['bot', 'autonomy', action]);
  }

  if (payload.type === 'build-shelter') {
    return issueBotCommand(context.paths, { type: 'build-basic-shelter' });
  }

  if (payload.type === 'say') {
    const message = typeof payload.message === 'string' ? payload.message.trim() : '';
    if (!message) {
      throw new Error('A chat message is required.');
    }
    return issueBotCommand(context.paths, { type: 'say', message });
  }

  if (payload.type === 'follow') {
    const player = typeof payload.player === 'string' ? payload.player.trim() : '';
    if (!player) {
      throw new Error('A player name is required for follow.');
    }
    const distance = normalizeNumber(payload.distance, 2);
    return issueBotCommand(context.paths, { type: 'follow', player, distance });
  }

  if (payload.type === 'goto') {
    return issueBotCommand(context.paths, {
      type: 'goto',
      x: requireWholeNumber(payload.x, 'x'),
      y: requireWholeNumber(payload.y, 'y'),
      z: requireWholeNumber(payload.z, 'z'),
    });
  }

  if (payload.type === 'gather') {
    const resource = typeof payload.resource === 'string' ? payload.resource.trim() : '';
    if (!['wood', 'stone', 'food', 'wool'].includes(resource)) {
      throw new Error('Unsupported gather resource.');
    }
    return issueBotCommand(context.paths, { type: 'gather', resource });
  }

  if (payload.type === 'stop-action') {
    return issueBotCommand(context.paths, { type: 'stop-action' });
  }

  if (payload.type === 'observe') {
    return issueBotCommand(context.paths, { type: 'observe' });
  }

  if (payload.type === 'control-pulse') {
    const controls = normalizeControls(payload.controls);
    if (Object.keys(controls).length === 0) {
      throw new Error('At least one control must be enabled.');
    }
    return issueBotCommand(context.paths, {
      type: 'control-pulse',
      controls,
      durationMs: Math.max(100, Math.min(normalizeNumber(payload.durationMs, 350), 2000)),
    });
  }

  if (payload.type === 'raw') {
    if (!payload.payload || typeof payload.payload !== 'object') {
      throw new Error('A raw payload object is required.');
    }
    return issueBotCommand(context.paths, { type: 'raw', payload: payload.payload });
  }

  throw new Error(`Unsupported command type "${payload.type}".`);
}

async function getRuntimeContext(env = process.env): Promise<RuntimeContext> {
  await ensureConfigDir(env);
  const runtimeConfig = resolveRuntimeConfig(env, await loadConfig(env));
  const paths = getPaths(env, runtimeConfig);
  return { runtimeConfig, paths };
}

async function summarizeServer(paths: RuntimeContext['paths']) {
  const pid = await resolveLiveServerPid(paths);
  const state = await readJson(paths.serverStatePath, {});
  return {
    running: isProcessRunning(pid),
    pid,
    ...state,
  };
}

async function summarizeBot(paths: RuntimeContext['paths']) {
  const pid = await resolveLiveBotPid(paths);
  const state = await readJson(paths.botStatePath, {});
  return {
    running: isProcessRunning(pid),
    pid,
    ...state,
  };
}

async function readObservation(paths: RuntimeContext['paths']) {
  const pid = await resolveLiveBotPid(paths);
  if (!isProcessRunning(pid)) {
    return { available: false, error: 'Bot daemon is not running.', data: null };
  }

  try {
    const result = await issueBotCommand(paths, { type: 'observe' });
    return {
      available: true,
      error: null,
      data: result?.observation ?? null,
    };
  } catch (error) {
    return {
      available: false,
      error: formatError(error),
      data: null,
    };
  }
}

async function readAutonomyStatus(runtimeConfig: RuntimeContext['runtimeConfig'], env: NodeJS.ProcessEnv) {
  try {
    const data = await runAutonomyCommand(runtimeConfig, env, ['bot', 'autonomy', 'status']);
    return {
      available: true,
      error: null,
      data,
    };
  } catch (error) {
    return {
      available: false,
      error: formatError(error),
      data: null,
    };
  }
}

async function readPosture(runtimeConfig: RuntimeContext['runtimeConfig'], env: NodeJS.ProcessEnv) {
  try {
    const data = await runAutonomyCommand(runtimeConfig, env, ['bot', 'posture', 'status']);
    return {
      available: true,
      error: null,
      posture: data?.posture ?? null,
    };
  } catch (error) {
    return {
      available: false,
      error: formatError(error),
      posture: null,
    };
  }
}

async function readTownStatus(runtimeConfig: RuntimeContext['runtimeConfig'], env: NodeJS.ProcessEnv) {
  try {
    const data = await runAutonomyCommand(runtimeConfig, env, ['bot', 'town', 'status']);
    return {
      available: true,
      error: null,
      town: data?.town ?? null,
    };
  } catch (error) {
    return {
      available: false,
      error: formatError(error),
      town: null,
    };
  }
}

async function readMemory(runtimeConfig: RuntimeContext['runtimeConfig'], env: NodeJS.ProcessEnv) {
  try {
    const data = await runAutonomyCommand(runtimeConfig, env, ['bot', 'memory', 'recent']);
    const events = Array.isArray(data) ? data.slice(-8) : [];
    return {
      available: true,
      error: null,
      recentCount: events.length,
      latestEvent: events.at(-1) ?? null,
      events,
    };
  } catch (error) {
    return {
      available: false,
      error: formatError(error),
      recentCount: 0,
      latestEvent: null,
      events: [],
    };
  }
}

async function readRecentLogs(paths: RuntimeContext['paths']) {
  const [botLines, serverLines] = await Promise.all([
    tailLines(paths.botLogPath, 10),
    tailLines(paths.serverLogPath, 10),
  ]);

  return {
    bot: botLines,
    server: serverLines,
  };
}

async function tailLines(filePath: string, count: number) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return raw
      .trim()
      .split('\n')
      .filter(Boolean)
      .slice(-count);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

async function resolveLiveServerPid(paths: RuntimeContext['paths']) {
  const pid = await readPid(paths.serverPidPath);
  if (isProcessRunning(pid)) {
    return pid;
  }

  const state = await readJson(paths.serverStatePath, {});
  const daemonPid = Number.isInteger(state?.daemonPid) ? state.daemonPid : null;
  if (isProcessRunning(daemonPid)) {
    await writePid(paths.serverPidPath, daemonPid);
    return daemonPid;
  }

  return null;
}

async function resolveLiveBotPid(paths: RuntimeContext['paths']) {
  const pid = await readPid(paths.botPidPath);
  if (isProcessRunning(pid)) {
    return pid;
  }

  const state = await readJson(paths.botStatePath, {});
  const daemonPid = Number.isInteger(state?.daemonPid) ? state.daemonPid : null;
  if (isProcessRunning(daemonPid)) {
    await writePid(paths.botPidPath, daemonPid);
    return daemonPid;
  }

  return null;
}

async function issueBotCommand(paths: RuntimeContext['paths'], payload: CommandPayload) {
  const pid = await resolveLiveBotPid(paths);
  if (!isProcessRunning(pid)) {
    throw new Error('Bot is not running. Start it with `minecraft bot start`.');
  }

  const responsePath = path.join(paths.botResultsDir, `${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  await appendCommand(paths.botCommandPath, {
    ...payload,
    responsePath,
  });

  const timeoutMs = LONG_RUNNING_COMMANDS.has(payload.type) ? 120000 : 30000;
  const result = await waitForFile(responsePath, timeoutMs);
  await removeFile(responsePath);
  return result;
}

async function runAutonomyCommand(
  runtimeConfig: RuntimeContext['runtimeConfig'],
  env: NodeJS.ProcessEnv,
  args: string[],
) {
  const autonomyCliPath = path.join(runtimeConfig.workspacePath, 'autonomy', 'src', 'cli.ts');
  const child = spawn('bun', ['run', autonomyCliPath, ...args], {
    cwd: path.join(runtimeConfig.workspacePath, 'autonomy'),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';

  child.stdout?.on('data', (chunk) => {
    stdout += String(chunk);
  });
  child.stderr?.on('data', (chunk) => {
    stderr += String(chunk);
  });

  const code = await new Promise<number>((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (nextCode) => resolve(nextCode ?? 1));
  });

  if (code !== 0) {
    throw new Error(stderr.trim() || stdout.trim() || 'Autonomy command failed.');
  }

  return stdout.trim() ? JSON.parse(stdout) : { ok: true };
}

function normalizeControls(value: unknown) {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const allowed = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak'] as const;
  const controls: Record<string, boolean> = {};
  for (const key of allowed) {
    if (record[key] === true) {
      controls[key] = true;
    }
  }
  return controls;
}

function requireWholeNumber(value: unknown, label: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`A numeric ${label} value is required.`);
  }
  return Math.round(parsed);
}

function normalizeNumber(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function formatError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
