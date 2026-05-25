import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';

import { getOptionalInteger, getOptionalString, parseArgs, requireFlag } from './args.js';
import { ensureConfigDir, getConfigPath, getDefaultConfig, loadConfig, resolveRuntimeConfig, saveConfig } from './config.js';
import { printError, printJson, write } from './output.js';
import { getPaths } from './runtime-paths.js';
import { appendCommand, isProcessRunning, readJson, readPid, removeFile, waitForFile, writePid } from './runtime-state.js';

export async function runCli(argv, options = {}) {
  const env = options.env || process.env;
  const stdout = options.stdout || process.stdout;
  const stderr = options.stderr || process.stderr;
  const spawnImpl = options.spawnImpl || spawn;

  try {
    const { positionals, flags } = parseArgs(argv);
    const command = positionals[0];

    if (!command || command === 'help' || flags.help) {
      write(stdout, `${helpText()}\n`);
      return 0;
    }

    if (command === 'config') {
      await handleConfig(positionals.slice(1), { env, stdout }, flags);
      return 0;
    }

    if (command === 'doctor') {
      await handleDoctor({ env, stdout });
      return 0;
    }

    if (command === 'server') {
      await handleServer(positionals.slice(1), { env, stdout, spawnImpl }, flags);
      return 0;
    }

    if (command === 'bot') {
      await handleBot(positionals.slice(1), { env, stdout, spawnImpl }, flags);
      return 0;
    }

    throw new Error(`Unknown command "${command}"`);
  } catch (error) {
    printError(stderr, error.message);
    return 1;
  }
}

async function handleConfig(args, context, flags) {
  const action = args[0];

  if (!action || action === 'path') {
    printJson(context.stdout, {
      configPath: getConfigPath(context.env),
      defaults: getDefaultConfig()
    });
    return;
  }

  if (action === 'show') {
    const config = resolveRuntimeConfig(context.env, await loadConfig(context.env));
    printJson(context.stdout, config);
    return;
  }

  if (action === 'set') {
    const current = resolveRuntimeConfig(context.env, await loadConfig(context.env));
    const next = await saveConfig(
      {
        ...current,
        workspacePath: getOptionalString(flags, 'workspace-path') || current.workspacePath,
        host: getOptionalString(flags, 'host') || current.host,
        port: getOptionalInteger(flags, ['port'], current.port),
        botUsername: getOptionalString(flags, 'bot-username') || current.botUsername,
        javaBin: getOptionalString(flags, 'java-bin') || current.javaBin,
        startupMessage: getOptionalString(flags, 'startup-message') || current.startupMessage,
        updatedAt: new Date().toISOString()
      },
      context.env
    );

    printJson(context.stdout, next);
    return;
  }

  throw new Error('Usage: minecraft config [path|show|set]');
}

async function handleDoctor(context) {
  await ensureConfigDir(context.env);
  const runtimeConfig = resolveRuntimeConfig(context.env, await loadConfig(context.env));
  const paths = getPaths(context.env, runtimeConfig);
  const serverPid = await readPid(paths.serverPidPath);
  const botPid = await readPid(paths.botPidPath);

  printJson(context.stdout, {
    configPath: getConfigPath(context.env),
    workspacePath: runtimeConfig.workspacePath,
    host: runtimeConfig.host,
    port: runtimeConfig.port,
    botUsername: runtimeConfig.botUsername,
    javaBin: runtimeConfig.javaBin,
    serverJarPresent: await exists(paths.jarPath),
    worldPresent: await exists(path.join(paths.runDir, 'world')),
    serverRunning: isProcessRunning(serverPid),
    botRunning: isProcessRunning(botPid)
  });
}

async function handleServer(args, context, flags) {
  const action = args[0];
  const runtimeConfig = resolveRuntimeConfig(context.env, await loadConfig(context.env));
  const paths = getPaths(context.env, runtimeConfig);

  if (action === 'start') {
    const currentPid = await readPid(paths.serverPidPath);
    if (isProcessRunning(currentPid)) {
      printJson(context.stdout, await summarizeServer(context.env));
      return;
    }

    await ensureConfigDir(context.env);
    await removeFile(paths.serverPidPath);
    await removeFile(paths.serverStatePath);
    const child = context.spawnImpl(process.execPath, [path.join(runtimeConfig.workspacePath, 'minecraft-cli', 'src', 'server-daemon.js')], {
      cwd: path.join(runtimeConfig.workspacePath, 'minecraft-cli'),
      env: context.env,
      detached: true,
      stdio: 'ignore'
    });
    child.unref();

    const state = await waitForReady(paths.serverStatePath);
    printJson(context.stdout, state);
    return;
  }

  if (action === 'status') {
    printJson(context.stdout, await summarizeServer(context.env));
    return;
  }

  if (action === 'stop') {
    const pid = await readPid(paths.serverPidPath);
    if (!isProcessRunning(pid)) {
      printJson(context.stdout, { running: false });
      return;
    }

    await appendCommand(paths.serverCommandPath, { type: 'stop' });
    const wait = getOptionalInteger(flags, ['wait-ms'], 15000);
    const start = Date.now();
    while (Date.now() - start < wait) {
      const nextPid = await readPid(paths.serverPidPath);
      if (!isProcessRunning(nextPid)) {
        printJson(context.stdout, { running: false, stopped: true });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    throw new Error('Timed out waiting for server to stop.');
  }

  if (action === 'console') {
    const command = args[1] || getOptionalString(flags, 'command');
    if (!command) {
      throw new Error('Usage: minecraft server console <command>');
    }

    await appendCommand(paths.serverCommandPath, { type: 'console', command });
    printJson(context.stdout, { ok: true, command });
    return;
  }

  if (action === 'player-position') {
    const username = args[1] || getOptionalString(flags, 'player');
    if (!username) {
      throw new Error('Usage: minecraft server player-position <username>');
    }

    printJson(context.stdout, await issueServerCommand(paths, { type: 'query-player-position', username }));
    return;
  }

  if (action === 'backup') {
    const archivePath = await createWorldBackup(paths);
    printJson(context.stdout, { ok: true, archivePath });
    return;
  }

  throw new Error('Usage: minecraft server <start|status|stop|console|player-position|backup>');
}

async function handleBot(args, context, flags) {
  const action = args[0];
  const runtimeConfig = resolveRuntimeConfig(context.env, await loadConfig(context.env));
  const paths = getPaths(context.env, runtimeConfig);

  if (action === 'summary') {
    printJson(context.stdout, await summarizeBotBridge(runtimeConfig, context));
    return;
  }

  if (action === 'posture') {
    printJson(context.stdout, await readBotPosture(runtimeConfig, context));
    return;
  }

  if (['observe', 'inventory', 'nearby', 'deposit', 'escort', 'defend'].includes(action)) {
    printJson(context.stdout, await runAutonomyCommand(runtimeConfig, context, ['bot', action]));
    return;
  }

  if (action === 'gather') {
    const resource = args[1];
    if (!resource) {
      throw new Error('Usage: minecraft bot gather <wood|stone|food|wool>');
    }

    printJson(context.stdout, await runAutonomyCommand(runtimeConfig, context, ['bot', 'gather', resource]));
    return;
  }

  if (action === 'build' && args[1] === 'shelter') {
    printJson(context.stdout, await runAutonomyCommand(runtimeConfig, context, ['bot', 'build', 'shelter']));
    return;
  }

  if (action === 'base') {
    if (args[1] === 'status') {
      printJson(context.stdout, await runAutonomyCommand(runtimeConfig, context, ['bot', 'base', 'status']));
      return;
    }

    if (args[1] === 'set') {
      if (![args[2], args[3], args[4]].every((value) => value !== undefined)) {
        throw new Error('Usage: minecraft bot base set <x> <y> <z>');
      }

      printJson(context.stdout, await runAutonomyCommand(runtimeConfig, context, ['bot', 'base', 'set', args[2], args[3], args[4]]));
      return;
    }

    throw new Error('Usage: minecraft bot base <set|status>');
  }

  if (action === 'goal' && args[1] === 'set') {
    const goalText = args.slice(2).join(' ').trim();
    if (!goalText) {
      throw new Error('Usage: minecraft bot goal set "<goal text>"');
    }

    printJson(context.stdout, await runAutonomyCommand(runtimeConfig, context, ['bot', 'goal', 'set', goalText]));
    return;
  }

  if (action === 'memory') {
    if (args[1] === 'recent') {
      printJson(context.stdout, await readBotMemory(runtimeConfig, context, getOptionalInteger(flags, ['limit'], 20)));
      return;
    }

    if (args[1] === 'latest') {
      const memory = await readBotMemory(runtimeConfig, context, 1);
      printJson(context.stdout, {
        ...memory,
        event: memory.latestEvent ?? null
      });
      return;
    }

    throw new Error('Usage: minecraft bot memory <recent|latest> [--limit 20]');
  }

  if (action === 'town') {
    if (args[1] === 'status') {
      printJson(context.stdout, await readTownStatus(runtimeConfig, context));
      return;
    }

    if (args[1] === 'queue') {
      printJson(context.stdout, await readTownQueue(runtimeConfig, context));
      return;
    }

    throw new Error('Usage: minecraft bot town <status|queue>');
  }

  if (action === 'logistics') {
    if (args[1] === 'status') {
      printJson(context.stdout, await readLogisticsStatus(runtimeConfig, context));
      return;
    }

    throw new Error('Usage: minecraft bot logistics <status>');
  }

  if (action === 'inspiration') {
    const subaction = args[1];
    if (!subaction) {
      throw new Error('Usage: minecraft bot inspiration <status|add-source|add-search|web-search|discover|translate|project|site|reserve|route|corridor|stage|load|storage|foundation|build>');
    }

    printJson(context.stdout, await runAutonomyCommand(runtimeConfig, context, ['bot', 'inspiration', ...args.slice(1)]));
    return;
  }

  if (action === 'autonomy') {
    const subaction = args[1];
    if (!subaction || !['start', 'stop', 'status', 'tick'].includes(subaction)) {
      throw new Error('Usage: minecraft bot autonomy <start|stop|status|tick>');
    }

    printJson(context.stdout, await runAutonomyCommand(runtimeConfig, context, ['bot', 'autonomy', subaction]));
    return;
  }

  if (action === 'start') {
    const currentPid = await readPid(paths.botPidPath);
    if (isProcessRunning(currentPid)) {
      printJson(context.stdout, await summarizeBot(context.env));
      return;
    }

    await removeFile(paths.botPidPath);
    await removeFile(paths.botStatePath);
    const child = context.spawnImpl(process.execPath, [path.join(runtimeConfig.workspacePath, 'minecraft-cli', 'src', 'bot-daemon.js')], {
      cwd: path.join(runtimeConfig.workspacePath, 'minecraft-cli'),
      env: context.env,
      detached: true,
      stdio: 'ignore'
    });
    child.unref();

    const state = await waitForReady(paths.botStatePath);
    printJson(context.stdout, state);
    return;
  }

  if (action === 'status') {
    printJson(context.stdout, await summarizeBot(context.env));
    return;
  }

  if (action === 'stop') {
    const pid = await readPid(paths.botPidPath);
    if (!isProcessRunning(pid)) {
      printJson(context.stdout, { running: false });
      return;
    }

    await issueBotCommand(paths, { type: 'stop' }, false);
    const wait = getOptionalInteger(flags, ['wait-ms'], 10000);
    const start = Date.now();
    while (Date.now() - start < wait) {
      const nextPid = await readPid(paths.botPidPath);
      if (!isProcessRunning(nextPid)) {
        printJson(context.stdout, { running: false, stopped: true });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    throw new Error('Timed out waiting for bot to stop.');
  }

  if (action === 'say') {
    const message = args[1] || getOptionalString(flags, 'message');
    if (!message) {
      throw new Error('Usage: minecraft bot say <message>');
    }

    printJson(context.stdout, await issueBotCommand(paths, { type: 'say', message }));
    return;
  }

  if (action === 'players') {
    printJson(context.stdout, await issueBotCommand(paths, { type: 'players' }));
    return;
  }

  if (action === 'follow') {
    const player = args[1] || getOptionalString(flags, 'player');
    if (!player) {
      throw new Error('Usage: minecraft bot follow <player>');
    }

    printJson(
      context.stdout,
      await issueBotCommand(paths, {
        type: 'follow',
        player,
        distance: getOptionalInteger(flags, ['distance'], 2)
      })
    );
    return;
  }

  if (action === 'goto') {
    const x = Number.parseInt(args[1] ?? getOptionalString(flags, 'x') ?? '', 10);
    const y = Number.parseInt(args[2] ?? getOptionalString(flags, 'y') ?? '', 10);
    const z = Number.parseInt(args[3] ?? getOptionalString(flags, 'z') ?? '', 10);

    if (![x, y, z].every(Number.isInteger)) {
      throw new Error('Usage: minecraft bot goto <x> <y> <z>');
    }

    printJson(context.stdout, await issueBotCommand(paths, { type: 'goto', x, y, z }));
    return;
  }

  if (action === 'stop-action') {
    printJson(context.stdout, await issueBotCommand(paths, { type: 'stop-action' }));
    return;
  }

  if (action === 'raw') {
    const payloadJson = args[1] || requireFlag(flags, 'json', 'Provide --json with a bot command payload.');
    printJson(context.stdout, await issueBotCommand(paths, { type: 'raw', payload: JSON.parse(payloadJson) }));
    return;
  }

  throw new Error(
    'Usage: minecraft bot <start|status|summary|posture|stop|say|players|follow|goto|stop-action|observe|inventory|nearby|base|goal|gather|build|deposit|escort|defend|memory|town|logistics|autonomy|raw>'
  );
}

async function summarizeServer(env) {
  const runtimeConfig = resolveRuntimeConfig(env, await loadConfig(env));
  const paths = getPaths(env, runtimeConfig);
  const pid = await resolveLiveServerPid(paths);
  const state = await readJson(paths.serverStatePath, {});
  return {
    running: isProcessRunning(pid),
    pid,
    ...state
  };
}

async function resolveLiveServerPid(paths) {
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

async function resolveLiveBotPid(paths) {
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

async function summarizeBot(env) {
  const runtimeConfig = resolveRuntimeConfig(env, await loadConfig(env));
  const paths = getPaths(env, runtimeConfig);
  const pid = await resolveLiveBotPid(paths);
  const state = await readJson(paths.botStatePath, {});
  return {
    running: isProcessRunning(pid),
    pid,
    ...state
  };
}

async function summarizeBotBridge(runtimeConfig, context) {
  const [bot, autonomyStatus, memory, posture, townStatus, logisticsStatus] = await Promise.all([
    summarizeBot(context.env),
    tryAutonomyCommand(runtimeConfig, context, ['bot', 'autonomy', 'status']),
    readBotMemory(runtimeConfig, context, 1),
    readBotPosture(runtimeConfig, context),
    readTownStatus(runtimeConfig, context),
    readLogisticsStatus(runtimeConfig, context)
  ]);

  const warnings = [];
  if (!autonomyStatus.available) {
    warnings.push(`Autonomy status unavailable: ${autonomyStatus.error}`);
  }
  if (!memory.available) {
    warnings.push(`Autonomy memory unavailable: ${memory.error}`);
  }
  if (!posture.available) {
    warnings.push(`Threat posture unavailable: ${posture.error}`);
  }
  if (!townStatus.available) {
    warnings.push(`Town status unavailable: ${townStatus.error}`);
  }
  return {
    ok: true,
    bot: compactBotSummary(bot),
    autonomy: compactAutonomySummary(autonomyStatus),
    posture: compactPostureSummary(posture),
    civic: compactCivicSummary(townStatus),
    logistics: compactLogisticsSummary(logisticsStatus),
    memory: {
      available: memory.available,
      latestEvent: memory.latestEvent ?? null,
      recentCount: memory.recentCount ?? 0,
      error: memory.error ?? null
    },
    warnings
  };
}

function compactBotSummary(bot) {
  const players = Array.isArray(bot.players)
    ? bot.players
        .map((entry) => {
          if (typeof entry === 'string') {
            return entry;
          }
          return entry?.username ?? null;
        })
        .filter(Boolean)
    : [];

  return {
    running: Boolean(bot.running),
    connected: bot.connected ?? null,
    action: bot.currentAction ?? null,
    position: bot.position ?? bot.bot?.position ?? null,
    health: bot.health ?? bot.bot?.health ?? null,
    food: bot.food ?? bot.bot?.food ?? null,
    heldItem: bot.heldItem ?? bot.bot?.heldItem ?? null,
    players,
    nearbyHostiles: Array.isArray(bot.world?.nearbyHostiles) ? bot.world.nearbyHostiles : [],
    nearbyResources: Array.isArray(bot.world?.nearbyResources) ? bot.world.nearbyResources.slice(0, 5) : [],
    dimension: bot.world?.dimension ?? null
  };
}

function compactAutonomySummary(result) {
  if (!result.available) {
    return {
      available: false,
      error: result.error
    };
  }

  const payload = result.data ?? {};
  return {
    available: true,
    running: payload.autonomy?.running ?? null,
    lastDecisionAt: payload.autonomy?.lastDecisionAt ?? null,
    lastPlannerAt: payload.autonomy?.lastPlannerAt ?? null,
    lastSummary: payload.autonomy?.lastSummary ?? null,
    mainPlayer: payload.config?.mainPlayer ?? null,
    plannerIntervalSeconds: payload.config?.plannerIntervalSeconds ?? null
  };
}

function compactPostureSummary(result) {
  if (!result.available) {
    return {
      available: false,
      error: result.error
    };
  }

  return {
    available: true,
    ...(result.posture ?? {
      posture: 'stable',
      currentMode: null,
      hostileCount: 0,
      hostiles: [],
      hostileThreatLevel: 0,
      playerThreatProximity: 0,
      botHealth: null,
      botHunger: null,
      botArmor: null,
      hasBaseAnchor: false,
      hasSafeShelter: false,
      summary: 'No threat posture reported.'
    })
  };
}

function compactCivicSummary(result) {
  if (!result.available) {
    return {
      available: false,
      error: result.error
    };
  }

  const town = result.town ?? {};
  return {
    available: true,
    summary: town.summary ?? 'No town build status reported.',
    currentWork: town.currentWork ?? null,
    nextWork: town.nextWork ?? null,
    settlementStage: town.settlementStage ?? null,
    queueLength: town.queueLength ?? 0,
    translatedBriefCount: town.translatedBriefCount ?? 0,
    builtBriefCount: town.builtBriefCount ?? 0
  };
}

function compactLogisticsSummary(result) {
  if (!result.available) {
    return {
      available: false,
      error: result.error
    };
  }

  const logistics = result.logistics ?? {};
  return {
    available: true,
    summary: logistics.summary ?? 'No logistics status reported.',
    reservationCount: logistics.reservationCount ?? 0,
    shortfallCount: logistics.shortfallCount ?? 0,
    routeCount: logistics.routeCount ?? 0,
    finishedCorridorCount: Array.isArray(logistics.routes)
      ? logistics.routes.filter((route) => route?.corridorCompletedAt).length
      : 0,
    storageAnnexCount: logistics.storageAnnexCount ?? 0,
    storageLedger: Array.isArray(logistics.storageLedger) ? logistics.storageLedger : [],
    lastStorageExpansionAt: logistics.lastStorageExpansionAt ?? null
  };
}

async function readBotMemory(runtimeConfig, context, limit = 20) {
  const result = await tryAutonomyCommand(runtimeConfig, context, ['bot', 'memory', 'recent']);
  if (!result.available) {
    return {
      ok: false,
      available: false,
      bridge: 'autonomy',
      error: result.error,
      recentCount: 0,
      events: [],
      latestEvent: null
    };
  }

  const events = Array.isArray(result.data) ? result.data.slice(-Math.max(limit, 1)) : [];
  return {
    ok: true,
    available: true,
    bridge: 'autonomy',
    recentCount: events.length,
    events,
    latestEvent: events.at(-1) ?? null
  };
}

async function readBotPosture(runtimeConfig, context) {
  const result = await tryAutonomyCommand(runtimeConfig, context, ['bot', 'posture', 'status']);
  if (!result.available) {
    return {
      ok: false,
      available: false,
      bridge: 'autonomy',
      posture: {
        posture: 'stable',
        currentMode: null,
        hostileCount: 0,
        hostiles: [],
        hostileThreatLevel: 0,
        playerThreatProximity: 0,
        botHealth: null,
        botHunger: null,
        botArmor: null,
        hasBaseAnchor: false,
        hasSafeShelter: false,
        summary: 'Threat posture unavailable because the autonomy bridge is unavailable.'
      },
      error: result.error
    };
  }

  return {
    ok: true,
    available: true,
    bridge: 'autonomy',
    posture: result.data?.posture ?? {
      posture: 'stable',
      currentMode: null,
      hostileCount: 0,
      hostiles: [],
      hostileThreatLevel: 0,
      playerThreatProximity: 0,
      botHealth: null,
      botHunger: null,
      botArmor: null,
      hasBaseAnchor: false,
      hasSafeShelter: false,
      summary: 'No threat posture reported.'
    }
  };
}

async function readTownStatus(runtimeConfig, context) {
  const result = await tryAutonomyCommand(runtimeConfig, context, ['bot', 'town', 'status']);
  if (!result.available) {
    return {
      ok: false,
      available: false,
      bridge: 'autonomy',
      town: {
        activeProject: null,
        pendingBrief: null,
        nextQueuedBrief: null,
        currentWork: null,
        nextWork: null,
        settlementStage: null,
        queueLength: 0,
        translatedBriefCount: 0,
        builtBriefCount: 0,
        summary: 'Town status unavailable because the autonomy bridge is unavailable.'
      },
      error: result.error
    };
  }

  return {
    ok: true,
    available: true,
    bridge: 'autonomy',
    town: result.data?.town ?? {
      activeProject: null,
      pendingBrief: null,
      nextQueuedBrief: null,
      currentWork: null,
      nextWork: null,
      settlementStage: null,
      queueLength: 0,
      translatedBriefCount: 0,
      builtBriefCount: 0,
      summary: 'No town build status reported.'
    }
  };
}

async function readTownQueue(runtimeConfig, context) {
  const result = await tryAutonomyCommand(runtimeConfig, context, ['bot', 'town', 'queue']);
  if (!result.available) {
    return {
      ok: false,
      available: false,
      bridge: 'autonomy',
      town: {
        activeProject: null,
        queueLength: 0,
        empty: true,
        entries: []
      },
      error: result.error
    };
  }

  return {
    ok: true,
    available: true,
    bridge: 'autonomy',
    town: result.data?.town ?? {
      activeProject: null,
      queueLength: 0,
      empty: true,
      entries: []
    }
  };
}

async function readLogisticsStatus(runtimeConfig, context) {
  const result = await tryAutonomyCommand(runtimeConfig, context, ['bot', 'logistics', 'status']);
  if (!result.available) {
    return {
      ok: false,
      available: false,
      bridge: 'autonomy',
      logistics: {
        reservationCount: 0,
        shortfallCount: 0,
        activeReservations: [],
        routeCount: 0,
        routes: [],
        storageAnnexCount: 0,
        storageLedger: [],
        lastStorageExpansionAt: null,
        summary: 'Logistics status unavailable because the autonomy bridge is unavailable.'
      },
      error: result.error
    };
  }

  return {
    ok: true,
    available: true,
    bridge: 'autonomy',
    logistics: result.data?.logistics ?? {
      reservationCount: 0,
      shortfallCount: 0,
      activeReservations: [],
      routeCount: 0,
      routes: [],
      storageAnnexCount: 0,
      storageLedger: [],
      lastStorageExpansionAt: null,
      summary: 'No logistics status reported.'
    }
  };
}

async function issueBotCommand(paths, payload, waitForResponse = true) {
  const pid = await resolveLiveBotPid(paths);
  if (!isProcessRunning(pid)) {
    throw new Error('Bot is not running. Start it with `minecraft bot start`.');
  }

  let responsePath = null;
  if (waitForResponse) {
    responsePath = path.join(paths.botResultsDir, `${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  }

  await appendCommand(paths.botCommandPath, {
    ...payload,
    responsePath
  });

  if (!waitForResponse) {
    return { ok: true, queued: true };
  }

  const timeoutMs =
    payload.type === 'gather' || payload.type === 'build-basic-shelter' || payload.type === 'deposit-items'
      ? 120000
      : 30000;
  const result = await waitForFile(responsePath, timeoutMs);
  await removeFile(responsePath);
  return result;
}

async function issueServerCommand(paths, payload, waitForResponse = true) {
  const pid = await resolveLiveServerPid(paths);
  if (!isProcessRunning(pid)) {
    throw new Error('Server is not running. Start it with `minecraft server start`.');
  }

  let responsePath = null;
  if (waitForResponse) {
    responsePath = path.join(paths.serverResultsDir, `${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  }

  await appendCommand(paths.serverCommandPath, {
    ...payload,
    responsePath
  });

  if (!waitForResponse) {
    return { ok: true, queued: true };
  }

  const result = await waitForFile(responsePath, 10000);
  await removeFile(responsePath);
  return result;
}

async function createWorldBackup(paths) {
  const worldDir = path.join(paths.runDir, 'world');
  if (!(await exists(worldDir))) {
    throw new Error(`No world directory found at ${worldDir}`);
  }

  await fs.mkdir(paths.backupDir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  const archivePath = path.join(paths.backupDir, `world-${stamp}.tgz`);

  const tar = spawn('tar', ['-czf', archivePath, '-C', paths.runDir, 'world', 'world_nether', 'world_the_end']);
  const code = await new Promise((resolve) => tar.on('exit', resolve));
  if (code !== 0) {
    throw new Error('Failed to create world backup.');
  }

  return archivePath;
}

async function runAutonomyCommand(runtimeConfig, context, args) {
  const autonomyCliPath = path.join(runtimeConfig.workspacePath, 'autonomy', 'src', 'cli.ts');
  if (!(await exists(autonomyCliPath))) {
    throw new Error(`Autonomy CLI not found at ${autonomyCliPath}`);
  }

  const child = context.spawnImpl('bun', ['run', autonomyCliPath, ...args], {
    cwd: path.join(runtimeConfig.workspacePath, 'autonomy'),
    env: context.env,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stdout = '';
  let stderr = '';

  child.stdout?.on('data', (chunk) => {
    stdout += String(chunk);
  });
  child.stderr?.on('data', (chunk) => {
    stderr += String(chunk);
  });

  const code = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', resolve);
  });

  if (code !== 0) {
    throw new Error(stderr.trim() || stdout.trim() || 'Autonomy command failed.');
  }

  return stdout.trim() ? JSON.parse(stdout) : { ok: true };
}

async function tryAutonomyCommand(runtimeConfig, context, args) {
  try {
    return {
      ok: true,
      available: true,
      command: args,
      data: await runAutonomyCommand(runtimeConfig, context, args)
    };
  } catch (error) {
    return {
      ok: false,
      available: false,
      command: args,
      error: formatAutonomyError(error)
    };
  }
}

function formatAutonomyError(error) {
  const message = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(message);
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim();
    }
  } catch {}
  return message.trim();
}

async function waitForReady(statePath, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const state = await readJson(statePath, null);
    if (state?.running) {
      return state;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`Timed out waiting for state at ${statePath}`);
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function helpText() {
  return `
minecraft - local Minecraft server and bot control

Usage:
  minecraft config path
  minecraft config show
  minecraft config set --workspace-path <path> [--host 127.0.0.1] [--port 25565] [--bot-username codex-bot]
  minecraft doctor
  minecraft server start
  minecraft server status
  minecraft server stop
  minecraft server console "say hello"
  minecraft server backup
  minecraft bot start
  minecraft bot status
  minecraft bot summary
  minecraft bot posture
  minecraft bot stop
  minecraft bot say "hello world"
  minecraft bot players
  minecraft bot follow <player> [--distance 2]
  minecraft bot goto <x> <y> <z>
  minecraft bot stop-action
  minecraft bot observe
  minecraft bot inventory
  minecraft bot nearby
  minecraft bot base set <x> <y> <z>
  minecraft bot base status
  minecraft bot goal set "support mwoodward"
  minecraft bot gather <wood|stone|food|wool>
  minecraft bot build shelter
  minecraft bot deposit
  minecraft bot inspiration status
  minecraft bot inspiration add-source <url> [title]
  minecraft bot inspiration add-search <query> [title]
  minecraft bot inspiration web-search on|off
  minecraft bot inspiration discover|translate|project|site|foundation|build
  minecraft bot escort
  minecraft bot defend
  minecraft bot memory recent [--limit 20]
  minecraft bot memory latest
  minecraft bot posture
  minecraft bot town status
  minecraft bot town queue
  minecraft bot autonomy <start|stop|status|tick>
  minecraft bot raw --json '{"type":"status"}'
`.trim();
}
