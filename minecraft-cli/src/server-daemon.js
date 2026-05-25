import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import process from 'node:process';
import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';

import { ensureConfigDir, loadConfig, resolveRuntimeConfig } from './config.js';
import { getPaths } from './runtime-paths.js';
import { ensureParentDir, isProcessRunning, removeFile, sleep, writeJson, writePid } from './runtime-state.js';

const state = {
  stopping: false,
  child: null,
  commandOffset: 0,
  latest: {},
  pendingQueries: []
};

await main();

async function main() {
  const env = process.env;
  await ensureConfigDir(env);
  const runtimeConfig = resolveRuntimeConfig(env, await loadConfig(env));
  const paths = getPaths(env, runtimeConfig);

  await prepareServerFiles(paths, runtimeConfig);
  await fs.mkdir(paths.botResultsDir, { recursive: true, mode: 0o700 });
  await fs.mkdir(paths.serverResultsDir, { recursive: true, mode: 0o700 });
  state.commandOffset = await getExistingSize(paths.serverCommandPath);
  await writePid(paths.serverPidPath, process.pid);

  const logStream = createWriteStream(paths.serverLogPath, { flags: 'a' });
  const child = spawn(runtimeConfig.javaBin, ['-Dterminal.jline=false', '-Dterminal.ansi=true', '-Xms1G', '-Xmx2G', '-jar', paths.jarPath, '--nogui'], {
    cwd: paths.runDir,
    stdio: ['pipe', 'pipe', 'pipe']
  });

  state.child = child;
  state.latest = {
    running: true,
    ready: false,
    stopping: false,
    daemonPid: process.pid,
    serverPid: child.pid,
    host: runtimeConfig.host,
    port: runtimeConfig.port,
    workspacePath: runtimeConfig.workspacePath,
    logPath: paths.serverLogPath,
    startedAt: new Date().toISOString(),
    lastLine: null
  };
  await writeJson(paths.serverStatePath, state.latest);

  const updateFromLine = async (line) => {
    state.latest = {
      ...state.latest,
      lastLine: line,
      updatedAt: new Date().toISOString(),
      ready: state.latest.ready === true || line.includes('Done (')
    };
    await resolvePendingQueries(line);
    await writeJson(paths.serverStatePath, state.latest);
  };

  child.stdout.on('data', (chunk) => {
    logStream.write(chunk);
  });
  child.stderr.on('data', (chunk) => {
    logStream.write(chunk);
  });

  const stdoutReader = readline.createInterface({ input: child.stdout });
  const stderrReader = readline.createInterface({ input: child.stderr });
  stdoutReader.on('line', (line) => void updateFromLine(line));
  stderrReader.on('line', (line) => void updateFromLine(line));

  child.on('exit', async (code, signal) => {
    state.latest = {
      ...state.latest,
      running: false,
      exitCode: code,
      signal,
      stoppedAt: new Date().toISOString()
    };
    await writeJson(paths.serverStatePath, state.latest);
    await removeFile(paths.serverPidPath);
    process.exit(code ?? 0);
  });

  process.on('SIGTERM', () => void requestStop(paths, 'SIGTERM'));
  process.on('SIGINT', () => void requestStop(paths, 'SIGINT'));

  while (true) {
    await pollCommands(paths);
    await sleep(250);
    if (!isProcessRunning(child.pid)) {
      break;
    }
  }
}

async function prepareServerFiles(paths, runtimeConfig) {
  await fs.mkdir(paths.runDir, { recursive: true, mode: 0o700 });

  try {
    await fs.access(paths.jarPath);
  } catch {
    throw new Error(`Missing Paper jar at ${paths.jarPath}`);
  }

  const eulaPath = path.join(paths.runDir, 'eula.txt');
  const serverPropertiesPath = path.join(paths.runDir, 'server.properties');

  try {
    await fs.access(eulaPath);
  } catch {
    await fs.writeFile(eulaPath, 'eula=true\n');
  }

  try {
    await fs.access(serverPropertiesPath);
  } catch {
    await fs.writeFile(
      serverPropertiesPath,
      [
        'motd=Local Codex Minecraft Lab',
        `server-port=${runtimeConfig.port}`,
        `server-ip=${runtimeConfig.host}`,
        'online-mode=false',
        'white-list=false',
        'spawn-protection=0',
        'difficulty=easy',
        'gamemode=survival',
        'allow-flight=true',
        'view-distance=8',
        'simulation-distance=6',
        'max-players=8',
        'enable-command-block=true',
        ''
      ].join('\n')
    );
  }
}

async function pollCommands(paths) {
  const raw = await fs.readFile(paths.serverCommandPath, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') {
      return '';
    }
    throw error;
  });

  if (raw.length <= state.commandOffset) {
    return;
  }

  const chunk = raw.slice(state.commandOffset);
  state.commandOffset = raw.length;
  const lines = chunk.split('\n').filter(Boolean);

  for (const line of lines) {
    const command = JSON.parse(line);
    if (command.type === 'console') {
      state.child?.stdin.write(`${command.command}\n`);
    } else if (command.type === 'query-player-position') {
      state.pendingQueries.push({
        type: 'player-position',
        username: command.username,
        responsePath: command.responsePath,
        createdAt: Date.now()
      });
      state.child?.stdin.write(`data get entity ${command.username} Pos\n`);
    } else if (command.type === 'stop') {
      await requestStop(paths, 'command');
    }
  }
}

async function resolvePendingQueries(line) {
  if (state.pendingQueries.length === 0) {
    return;
  }

  const now = Date.now();
  const survivors = [];
  for (const query of state.pendingQueries) {
    if (now - query.createdAt > 10000) {
      await writeQueryResponse(query.responsePath, {
        ok: false,
        error: `Timed out waiting for position of ${query.username}.`
      });
      continue;
    }

    if (query.type === 'player-position') {
      const result = parsePlayerPositionLine(line, query.username);
      if (result?.matched) {
        await writeQueryResponse(
          query.responsePath,
          result.position
            ? {
                ok: true,
                username: query.username,
                position: result.position
              }
            : {
                ok: false,
                error: `Unable to resolve position for ${query.username}.`
              }
        );
        continue;
      }
    }

    survivors.push(query);
  }

  state.pendingQueries = survivors;
}

function parsePlayerPositionLine(line, username) {
  if (line.includes(`No entity was found`) && line.includes(username)) {
    return { matched: true, position: null };
  }

  if (!line.includes(username) || !line.includes('has the following entity data')) {
    return null;
  }

  const match = line.match(/\[(-?\d+(?:\.\d+)?)d,\s*(-?\d+(?:\.\d+)?)d,\s*(-?\d+(?:\.\d+)?)d\]/);
  if (!match) {
    return { matched: true, position: null };
  }

  return {
    matched: true,
    position: {
      x: Number.parseFloat(match[1]),
      y: Number.parseFloat(match[2]),
      z: Number.parseFloat(match[3])
    }
  };
}

async function writeQueryResponse(responsePath, payload) {
  if (!responsePath) {
    return;
  }
  await ensureParentDir(responsePath);
  await writeJson(responsePath, payload);
}

async function getExistingSize(filePath) {
  try {
    const stat = await fs.stat(filePath);
    return stat.size;
  } catch (error) {
    if (error.code === 'ENOENT') {
      return 0;
    }
    throw error;
  }
}

async function requestStop(paths, reason) {
  if (state.stopping) {
    return;
  }

  state.stopping = true;
  state.latest = {
    ...state.latest,
    stopping: true,
    stopReason: reason,
    updatedAt: new Date().toISOString()
  };
  await writeJson(paths.serverStatePath, state.latest);

  if (state.child?.stdin.writable) {
    state.child.stdin.write('stop\n');
  }

  const deadline = Date.now() + 10000;
  while (Date.now() < deadline && isProcessRunning(state.child?.pid)) {
    await sleep(250);
  }

  if (isProcessRunning(state.child?.pid)) {
    state.child.kill('SIGTERM');
  }
}
