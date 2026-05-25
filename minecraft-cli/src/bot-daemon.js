import fs from 'node:fs/promises';
import process from 'node:process';
import { createWriteStream } from 'node:fs';
import mineflayer from 'mineflayer';
import pathfinderPackage from 'mineflayer-pathfinder';
import vec3Package from 'vec3';

import { ensureConfigDir, loadConfig, resolveRuntimeConfig } from './config.js';
import { getPaths } from './runtime-paths.js';
import { isProcessRunning, removeFile, sleep, writeJson, writePid } from './runtime-state.js';

const { pathfinder, Movements, goals } = pathfinderPackage;
const { Vec3 } = vec3Package;

const state = {
  bot: null,
  connected: false,
  commandOffset: 0,
  currentAction: { type: 'idle' },
  latest: {}
};

const HOSTILE_MOBS = new Set([
  'zombie',
  'skeleton',
  'creeper',
  'spider',
  'enderman',
  'witch',
  'drowned',
  'husk',
  'stray',
  'slime'
]);

const PASSIVE_MOBS = new Set([
  'cow',
  'sheep',
  'pig',
  'chicken',
  'horse',
  'donkey',
  'villager'
]);

const RESOURCE_BLOCKS = {
  oak_log: ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log'],
  cobblestone: ['stone', 'cobblestone'],
  berry: ['sweet_berry_bush'],
  water: ['water']
};

const STRUCTURE_BLOCKS = {
  chest: ['chest', 'trapped_chest', 'barrel'],
  craftingTable: ['crafting_table'],
  furnace: ['furnace'],
  bed: ['white_bed', 'red_bed', 'blue_bed', 'green_bed', 'yellow_bed']
};

const PLACEABLE_MATERIAL_PREFERENCES = [
  'oak_planks',
  'birch_planks',
  'spruce_planks',
  'jungle_planks',
  'acacia_planks',
  'dark_oak_planks',
  'mangrove_planks',
  'cobblestone',
  'dirt',
  'oak_log',
  'birch_log',
  'spruce_log'
];

const FOOD_PRIORITY = [
  'bread',
  'cooked_beef',
  'cooked_porkchop',
  'cooked_mutton',
  'cooked_chicken',
  'baked_potato',
  'carrot',
  'apple',
  'sweet_berries'
];

const MOVEMENT_CLEAR_BLOCKS = new Set([
  'leaf_litter',
  'short_grass',
  'tall_grass',
  'fern',
  'large_fern',
  'dead_bush',
  'snow'
]);

await main();

async function main() {
  const env = process.env;
  await ensureConfigDir(env);
  const runtimeConfig = resolveRuntimeConfig(env, await loadConfig(env));
  const paths = getPaths(env, runtimeConfig);
  await fs.mkdir(paths.botResultsDir, { recursive: true, mode: 0o700 });
  state.commandOffset = await getExistingSize(paths.botCommandPath);
  await writePid(paths.botPidPath, process.pid);

  const logStream = createWriteStream(paths.botLogPath, { flags: 'a' });
  const bot = mineflayer.createBot({
    host: runtimeConfig.host,
    port: runtimeConfig.port,
    username: runtimeConfig.botUsername
  });
  state.bot = bot;
  bot.loadPlugin(pathfinder);

  state.latest = {
    running: true,
    ready: false,
    daemonPid: process.pid,
    host: runtimeConfig.host,
    port: runtimeConfig.port,
    username: runtimeConfig.botUsername,
    workspacePath: runtimeConfig.workspacePath,
    logPath: paths.botLogPath,
    connected: false,
    currentAction: state.currentAction,
    startedAt: new Date().toISOString()
  };
  await writeJson(paths.botStatePath, state.latest);

  const writeState = async (patch = {}) => {
    const position = bot.entity?.position
      ? {
          x: round(bot.entity.position.x),
          y: round(bot.entity.position.y),
          z: round(bot.entity.position.z)
        }
      : null;

    state.latest = {
      ...state.latest,
      connected: state.connected,
      health: bot.health ?? null,
      food: bot.food ?? null,
      position,
      controlState: bot.controlState
        ? {
            forward: bot.controlState.forward,
            back: bot.controlState.back,
            left: bot.controlState.left,
            right: bot.controlState.right,
            jump: bot.controlState.jump,
            sprint: bot.controlState.sprint,
            sneak: bot.controlState.sneak
          }
        : null,
      currentAction: state.currentAction,
      players: Object.keys(bot.players || {}).filter(Boolean),
      updatedAt: new Date().toISOString(),
      ...patch
    };
    await writeJson(paths.botStatePath, state.latest);
  };

  const writeLog = (message) => {
    logStream.write(`${new Date().toISOString()} ${message}\n`);
  };

  bot.once('spawn', async () => {
    state.connected = true;
    bot.physicsEnabled = true;
    const movements = new Movements(bot);
    bot.pathfinder.setMovements(movements);
    bot.chat(runtimeConfig.startupMessage);
    writeLog(`spawned as ${runtimeConfig.botUsername}`);
    await writeState({ ready: true });
  });

  bot.on('chat', async (username, message) => {
    writeLog(`<${username}> ${message}`);
    await writeState({ lastChat: { username, message } });
  });

  bot.on('goal_reached', async () => {
    state.currentAction = { type: 'idle' };
    await writeState();
  });

  bot.on('path_update', async (result) => {
    if (!result?.status) {
      return;
    }
    await writeState({
      lastPathStatus: result.status,
      lastPathLength: Array.isArray(result.path) ? result.path.length : null
    });
    if (result.status === 'noPath' || result.status === 'timeout' || result.status === 'partial') {
      writeLog(`path_update status=${result.status} pathLength=${Array.isArray(result.path) ? result.path.length : 0}`);
    }
  });

  bot.on('error', async (error) => {
    writeLog(`error ${error.message}`);
    await writeState({ lastError: error.message });
  });

  bot.on('end', async (reason) => {
    state.connected = false;
    writeLog(`disconnected ${reason ?? ''}`.trim());
    await writeState({ running: false, endReason: reason ?? null, stoppedAt: new Date().toISOString() });
    await removeFile(paths.botPidPath);
    process.exit(0);
  });

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  while (true) {
    await pollCommands(paths, writeState);
    await writeState();
    await sleep(500);
    if (!isProcessRunning(process.pid)) {
      break;
    }
  }

  async function shutdown(reason) {
    if (state.bot?.player) {
      state.bot.end(reason);
      return;
    }
    process.exit(0);
  }
}

async function pollCommands(paths, writeState) {
  const raw = await fs.readFile(paths.botCommandPath, 'utf8').catch((error) => {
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
    let result;
    try {
      result = await handleCommand(command, writeState);
    } catch (error) {
      result = {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      };
      state.currentAction = { type: 'idle' };
      await writeState({ lastError: result.error });
    }
    if (command.responsePath) {
      await writeJson(command.responsePath, result);
    }
  }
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

async function handleCommand(command, writeState) {
  const bot = state.bot;

  if (!bot) {
    return { ok: false, error: 'bot not initialized' };
  }

  if (command.type === 'stop') {
    bot.end('bot stop requested');
    return { ok: true, stopping: true };
  }

  if (!state.connected) {
    return { ok: false, error: 'bot is not connected' };
  }

  if (command.type === 'say') {
    bot.chat(command.message);
    return { ok: true, message: command.message };
  }

  if (command.type === 'players') {
    return {
      ok: true,
      players: Object.entries(bot.players || {}).map(([username, info]) => ({
        username,
        entityId: info.entity?.id ?? null
      }))
    };
  }

  if (command.type === 'observe') {
    return {
      ok: true,
      observation: collectObservation(bot)
    };
  }

  if (command.type === 'inspect-blocks') {
    const center = new Vec3(command.x, command.y, command.z);
    const radius = Math.max(1, Math.min(command.radius ?? 1, 2));
    const blocks = [];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          const position = center.offset(dx, dy, dz);
          const block = bot.blockAt(position);
          blocks.push({
            x: position.x,
            y: position.y,
            z: position.z,
            name: block?.name ?? null
          });
        }
      }
    }
    return { ok: true, center: { x: center.x, y: center.y, z: center.z }, blocks };
  }

  if (command.type === 'inspect-dig-target') {
    const target = bot.blockAt(new Vec3(command.x, command.y, command.z));
    if (!target) {
      return { ok: false, error: 'Target block not found' };
    }
    const approachPoints = [
      target.position.offset(1, 0, 0),
      target.position.offset(-1, 0, 0),
      target.position.offset(0, 0, 1),
      target.position.offset(0, 0, -1),
      target.position.offset(1, -1, 0),
      target.position.offset(-1, -1, 0),
      target.position.offset(0, -1, 1),
      target.position.offset(0, -1, -1)
    ].map((point) => ({
      x: point.x,
      y: point.y,
      z: point.z,
      viable: isViableStandPosition(bot, point),
      block: bot.blockAt(point)?.name ?? null,
      below: bot.blockAt(point.offset(0, -1, 0))?.name ?? null,
      distance: round(bot.entity.position.distanceTo(point))
    }));
    return {
      ok: true,
      target: {
        x: target.position.x,
        y: target.position.y,
        z: target.position.z,
        name: target.name,
        canDigNow: bot.canDigBlock(target)
      },
      approachPoints
    };
  }

  if (command.type === 'dev-reposition') {
    const destination = new Vec3(command.x, command.y, command.z);
    const reached = await moveNearTarget(bot, destination, writeState, command.timeoutMs ?? 5000);
    await writeState();
    if (!reached) {
      throw new Error(`Unable to move near ${command.x}, ${command.y}, ${command.z}.`);
    }
    return {
      ok: true,
      action: {
        type: 'dev-reposition',
        position: { x: round(bot.entity.position.x), y: round(bot.entity.position.y), z: round(bot.entity.position.z) }
      }
    };
  }

  if (command.type === 'scan-nearby') {
    return {
      ok: true,
      nearby: scanNearby(bot, {
        maxDistance: command.maxDistance ?? 24,
        resourceCount: command.resourceCount ?? 12
      })
    };
  }

  if (command.type === 'follow') {
    const player = bot.players[command.player];
    if (!player?.entity) {
      return { ok: false, error: `Player "${command.player}" is not visible` };
    }

    state.currentAction = { type: 'follow', player: command.player, distance: command.distance ?? 2 };
    bot.pathfinder.setGoal(new goals.GoalFollow(player.entity, command.distance ?? 2), true);
    await writeState();
    return { ok: true, action: state.currentAction };
  }

  if (command.type === 'goto') {
    state.currentAction = { type: 'goto', x: command.x, y: command.y, z: command.z };
    const reached = await moveNearTarget(bot, new Vec3(command.x, command.y, command.z), writeState, 12000);
    state.currentAction = { type: 'idle' };
    await writeState();
    if (!reached) {
      return { ok: false, error: `Unable to reach ${command.x}, ${command.y}, ${command.z}` };
    }
    return { ok: true, action: { type: 'goto', reached: true, x: command.x, y: command.y, z: command.z } };
  }

  if (command.type === 'pulse-forward') {
    const start = bot.entity?.position
      ? { x: round(bot.entity.position.x), y: round(bot.entity.position.y), z: round(bot.entity.position.z) }
      : null;
    bot.setControlState('forward', true);
    if (command.sprint !== false) {
      bot.setControlState('sprint', true);
    }
    await sleep(command.durationMs ?? 1200);
    bot.clearControlStates();
    await writeState();
    const end = bot.entity?.position
      ? { x: round(bot.entity.position.x), y: round(bot.entity.position.y), z: round(bot.entity.position.z) }
      : null;
    return { ok: true, action: { type: 'pulse-forward', start, end } };
  }

  if (command.type === 'control-pulse') {
    const controls = sanitizeControlState(command.controls);
    const start = bot.entity?.position
      ? { x: round(bot.entity.position.x), y: round(bot.entity.position.y), z: round(bot.entity.position.z) }
      : null;
    const durationMs = Math.max(100, Math.min(command.durationMs ?? 350, 2000));
    for (const [name, enabled] of Object.entries(controls)) {
      bot.setControlState(name, enabled);
    }
    await sleep(durationMs);
    bot.clearControlStates();
    await writeState();
    const end = bot.entity?.position
      ? { x: round(bot.entity.position.x), y: round(bot.entity.position.y), z: round(bot.entity.position.z) }
      : null;
    return {
      ok: true,
      action: {
        type: 'control-pulse',
        controls,
        durationMs,
        start,
        end
      }
    };
  }

  if (command.type === 'return-to-base') {
    state.currentAction = {
      type: 'return_to_base',
      x: command.x,
      y: command.y,
      z: command.z,
      reason: command.reason ?? 'return_to_base'
    };
    bot.pathfinder.setGoal(new goals.GoalNear(command.x, command.y, command.z, 2));
    await waitForGoalOrTimeout(15000);
    state.currentAction = { type: 'idle' };
    await writeState();
    return { ok: true, action: { type: 'returned', x: command.x, y: command.y, z: command.z } };
  }

  if (command.type === 'gather') {
    const gathered = await gatherNearbyResource(bot, command.resource, command.count ?? 1, writeState);
    await writeState();
    return {
      ok: true,
      gathered
    };
  }

  if (command.type === 'approach-dig-target') {
    const approached = await approachDigTarget(
      bot,
      new Vec3(command.x, command.y, command.z),
      writeState,
      command
    );
    await writeState();
    return { ok: true, approached };
  }

  if (command.type === 'diagnose-harvest-block') {
    const diagnosed = await diagnoseHarvestBlock(
      bot,
      new Vec3(command.x, command.y, command.z),
      writeState,
      command
    );
    await writeState();
    return { ok: true, diagnosed };
  }

  if (command.type === 'dig-block') {
    const dug = await digSpecificBlock(
      bot,
      new Vec3(command.x, command.y, command.z),
      writeState,
      command
    );
    await writeState();
    return { ok: true, dug };
  }

  if (command.type === 'collect-drops') {
    const collected = await collectNearbyDrops(
      bot,
      writeState,
      command.maxDistance ?? 10,
      command.maxItems ?? 8
    );
    await writeState();
    return { ok: true, collected };
  }

  if (command.type === 'deposit-items') {
    const deposited = await depositItems(bot, command.items ?? [], command.target ?? null, writeState);
    await writeState();
    return {
      ok: true,
      deposited
    };
  }

  if (command.type === 'withdraw-items') {
    const withdrawn = await withdrawItems(bot, command.items ?? [], command.target ?? null, writeState);
    await writeState();
    return {
      ok: true,
      withdrawn
    };
  }

  if (command.type === 'pickup-items') {
    const pickedUp = await pickupNearbyItems(
      bot,
      {
        maxItems: command.maxItems ?? 4,
        maxDistance: command.maxDistance ?? 12
      },
      writeState
    );
    await writeState();
    return {
      ok: true,
      pickedUp
    };
  }

  if (command.type === 'craft-item') {
    const crafted = await craftItem(bot, command.item, command.count ?? 1, writeState);
    await writeState();
    return {
      ok: true,
      crafted
    };
  }

  if (command.type === 'place-base-utility') {
    const placed = await placeBaseUtility(bot, command.item, command.at ?? null, writeState);
    await writeState();
    return {
      ok: true,
      placed
    };
  }

  if (command.type === 'dig-dugout-shelter') {
    const dug = await digDugoutShelter(bot, command.at ?? null, writeState);
    await writeState();
    return {
      ok: true,
      dug
    };
  }

  if (command.type === 'build-exit-stairs') {
    const dug = await buildExitStairs(bot, command.at ?? null, writeState);
    await writeState();
    return {
      ok: true,
      dug
    };
  }

  if (command.type === 'gather-wool') {
    const hunted = await gatherWoolFromSheep(bot, command.count ?? 3, writeState);
    await writeState();
    return {
      ok: true,
      hunted
    };
  }

  if (command.type === 'build-basic-shelter') {
    const built = await buildBasicShelter(bot, command.at ?? null, writeState);
    await writeState();
    return {
      ok: true,
      built
    };
  }

  if (command.type === 'build-storage-annex-phase') {
    const built = await buildStorageAnnexPhase(bot, command.at ?? null, command.phase ?? 'frame', writeState);
    await writeState();
    return {
      ok: true,
      built
    };
  }

  if (command.type === 'build-market-stall-phase') {
    const built = await buildMarketStallPhase(bot, command.at ?? null, command.phase ?? 'frame', writeState);
    await writeState();
    return {
      ok: true,
      built
    };
  }

  if (command.type === 'build-workshop-phase') {
    const built = await buildWorkshopPhase(bot, command.at ?? null, command.phase ?? 'frame', writeState);
    await writeState();
    return {
      ok: true,
      built
    };
  }

  if (command.type === 'build-smithy-phase') {
    const built = await buildSmithyPhase(bot, command.at ?? null, command.phase ?? 'frame', writeState);
    await writeState();
    return {
      ok: true,
      built
    };
  }

  if (command.type === 'build-bakery-phase') {
    const built = await buildBakeryPhase(bot, command.at ?? null, command.phase ?? 'frame', writeState);
    await writeState();
    return {
      ok: true,
      built
    };
  }

  if (command.type === 'build-garden-wall-phase') {
    const built = await buildGardenWallPhase(bot, command.at ?? null, command.phase ?? 'footing', writeState);
    await writeState();
    return {
      ok: true,
      built
    };
  }

  if (command.type === 'build-cottage-phase') {
    const built = await buildCottagePhase(bot, command.at ?? null, command.phase ?? 'frame', writeState);
    await writeState();
    return {
      ok: true,
      built
    };
  }

  if (command.type === 'build-town-house-phase') {
    const built = await buildTownHousePhase(bot, command.at ?? null, command.phase ?? 'frame', writeState);
    await writeState();
    return {
      ok: true,
      built
    };
  }

  if (command.type === 'eat-food') {
    const ate = await eatFood(bot, command.preferredItems ?? [], writeState);
    await writeState();
    return {
      ok: true,
      ate
    };
  }

  if (command.type === 'stop-action') {
    state.currentAction = { type: 'idle' };
    bot.pathfinder.setGoal(null);
    await writeState();
    return { ok: true, action: state.currentAction };
  }

  if (command.type === 'status') {
    return {
      ok: true,
      connected: state.connected,
      currentAction: state.currentAction,
      players: Object.keys(bot.players || {}).filter(Boolean)
    };
  }

  if (command.type === 'raw' && command.payload?.type) {
    return handleCommand(command.payload, writeState);
  }

  return { ok: false, error: `Unknown bot command "${command.type}"` };
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function collectObservation(bot) {
  const feetPosition = bot.entity?.position?.floored?.() ?? null;
  const feetBlock = feetPosition ? bot.blockAt(feetPosition) : null;
  const headBlock = feetPosition ? bot.blockAt(feetPosition.offset(0, 1, 0)) : null;
  const belowBlock = feetPosition ? bot.blockAt(feetPosition.offset(0, -1, 0)) : null;
  const position = bot.entity?.position
    ? {
        x: round(bot.entity.position.x),
        y: round(bot.entity.position.y),
        z: round(bot.entity.position.z)
      }
    : null;

  const equipped = {
    hand: bot.heldItem?.name ?? null,
    head: bot.inventory.slots[5]?.name ?? null,
    torso: bot.inventory.slots[6]?.name ?? null,
    legs: bot.inventory.slots[7]?.name ?? null,
    feet: bot.inventory.slots[8]?.name ?? null
  };

  return {
    connected: state.connected,
    currentAction: state.currentAction,
    bot: {
      health: bot.health ?? null,
      food: bot.food ?? null,
      oxygenLevel: bot.oxygenLevel ?? null,
      physicsEnabled: bot.physicsEnabled ?? null,
      gameMode: bot.game?.gameMode ?? null,
      onGround: bot.entity?.onGround ?? null,
      velocity: bot.entity?.velocity
        ? {
            x: round(bot.entity.velocity.x),
            y: round(bot.entity.velocity.y),
            z: round(bot.entity.velocity.z)
          }
        : null,
      position,
      feetBlock: feetBlock?.name ?? null,
      headBlock: headBlock?.name ?? null,
      belowBlock: belowBlock?.name ?? null,
      controlState: bot.controlState
        ? {
            forward: bot.controlState.forward,
            back: bot.controlState.back,
            left: bot.controlState.left,
            right: bot.controlState.right,
            jump: bot.controlState.jump,
            sprint: bot.controlState.sprint,
            sneak: bot.controlState.sneak
          }
        : null,
      heldItem: bot.heldItem?.name ?? null,
      inventory: summarizeInventory(bot),
      equipped
    },
    players: Object.entries(bot.players || {})
      .filter(([username]) => username)
      .map(([username, info]) => ({
        username,
        position: info.entity?.position
          ? {
              x: round(info.entity.position.x),
              y: round(info.entity.position.y),
              z: round(info.entity.position.z)
            }
          : null
      })),
    world: {
      timeOfDay: bot.time?.timeOfDay ?? null,
      isDay: bot.time?.isDay ?? null,
      dimension: bot.game?.dimension ?? null,
      biome: bot.blockAt(bot.entity?.position)?.biome?.name ?? null,
      isRaining: bot.isRaining ?? false,
      ...scanNearby(bot, { maxDistance: 24, resourceCount: 12 })
    }
  };
}

function summarizeInventory(bot) {
  const counts = new Map();
  for (const item of bot.inventory.items()) {
    const current = counts.get(item.name) ?? 0;
    counts.set(item.name, current + item.count);
  }

  return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
}

function inventorySnapshot(bot) {
  return new Map(summarizeInventory(bot).map((item) => [item.name, item.count]));
}

function diffInventory(before, after) {
  const changes = [];
  for (const [name, count] of after.entries()) {
    const prior = before.get(name) ?? 0;
    if (count > prior) {
      changes.push({ name, count: count - prior });
    }
  }
  return changes;
}

function scanNearby(bot, options = {}) {
  const maxDistance = options.maxDistance ?? 24;
  const resourceCount = options.resourceCount ?? 12;
  const hostileDistance = options.hostileDistance ?? 12;
  const passiveDistance = options.passiveDistance ?? maxDistance;
  const verticalTolerance = options.verticalTolerance ?? 6;
  const nearbyResources = [];
  const nearbyResourceNodes = [];

  for (const resourceName of Object.keys(RESOURCE_BLOCKS)) {
    const found = findResourceBlocks(bot, resourceName, Math.max(1, Math.min(resourceCount, 6)), maxDistance);
    for (const block of found) {
      nearbyResources.push(block.name);
      nearbyResourceNodes.push({
        resource: resourceName,
        position: {
          x: round(block.position.x),
          y: round(block.position.y),
          z: round(block.position.z)
        }
      });
    }
  }

  const nearbyHostiles = [];
  const nearbyHostileEntities = [];
  const nearbyPassives = [];
  const nearbyPassiveEntities = [];
  const playerThreats = {};
  const botPosition = bot.entity?.position ?? null;
  const playerPositions = Object.entries(bot.players || {})
    .filter(([username, info]) => username && info?.entity?.position)
    .map(([username, info]) => ({
      username,
      position: info.entity.position
    }));

  for (const entity of Object.values(bot.entities || {})) {
    if (!entity?.name || !entity.position || !botPosition) {
      continue;
    }
    const botDistance = entity.position.distanceTo(botPosition);
    const verticalDelta = Math.abs(entity.position.y - botPosition.y);
    if (HOSTILE_MOBS.has(entity.name) && botDistance <= hostileDistance && verticalDelta <= verticalTolerance) {
      nearbyHostiles.push(entity.name);
      nearbyHostileEntities.push({
        name: entity.name,
        position: {
          x: round(entity.position.x),
          y: round(entity.position.y),
          z: round(entity.position.z)
        },
        distance: round(botDistance)
      });
      for (const player of playerPositions) {
        const playerVerticalDelta = Math.abs(entity.position.y - player.position.y);
        if (entity.position.distanceTo(player.position) <= hostileDistance && playerVerticalDelta <= verticalTolerance) {
          playerThreats[player.username] = (playerThreats[player.username] ?? 0) + 1;
        }
      }
    } else if (PASSIVE_MOBS.has(entity.name) && botDistance <= passiveDistance && verticalDelta <= verticalTolerance) {
      nearbyPassives.push(entity.name);
      nearbyPassiveEntities.push({
        name: entity.name,
        position: {
          x: round(entity.position.x),
          y: round(entity.position.y),
          z: round(entity.position.z)
        },
        distance: round(botDistance)
      });
    }
  }

  const nearbyStructures = [];
  for (const [structureName, blockNames] of Object.entries(STRUCTURE_BLOCKS)) {
    const found = findBlocksByNames(bot, blockNames, 2, maxDistance);
    for (const block of found) {
      nearbyStructures.push(structureName);
    }
  }

  return {
    nearbyResources,
    nearbyResourceNodes,
    nearbyHostiles,
    nearbyHostileEntities,
    nearbyPassives,
    nearbyPassiveEntities,
    nearbyStructures,
    playerThreats
  };
}

function sanitizeControlState(input) {
  const allowedControls = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak'];
  const controls = {};
  for (const name of allowedControls) {
    if (input?.[name] === true) {
      controls[name] = true;
    }
  }
  return controls;
}

function findResourceBlocks(bot, resourceName, count, maxDistance) {
  const matches = RESOURCE_BLOCKS[resourceName] ?? [resourceName];
  const searchCount = resourceName === 'oak_log' ? Math.max(count * 20, 24) : Math.max(count * 3, count);
  const blocks = findBlocksByNames(bot, matches, searchCount, maxDistance);

  if (resourceName !== 'oak_log') {
    return blocks.slice(0, count);
  }

  return blocks
    .map((block) => {
      const reachability = assessTreeReachability(bot, block);
      return {
        block,
        reachability,
        score: scoreTreeLogCandidate(bot, block, reachability)
      };
    })
    .filter((entry) =>
      entry.reachability.pathStatus !== 'noPath' &&
      entry.reachability.bestApproachPoint &&
      (entry.reachability.verticalDropFromTarget ?? 99) <= 2
    )
    .sort((left, right) => {
      if (left.score !== right.score) {
        return right.score - left.score;
      }
      if (left.block.position.y !== right.block.position.y) {
        return left.block.position.y - right.block.position.y;
      }
      return left.block.position.distanceSquared(bot.entity.position) - right.block.position.distanceSquared(bot.entity.position);
    })
    .map((entry) => ({
      position: entry.block.position,
      preferredStandPoint: {
        x: entry.reachability.bestApproachPoint.x,
        y: entry.reachability.bestApproachPoint.y,
        z: entry.reachability.bestApproachPoint.z
      }
    }))
    .slice(0, count);
}

function scoreTreeLogCandidate(bot, block, reachability = null) {
  if (!block?.position) {
    return -100;
  }

  const approachPoints = reachability?.approachPoints ?? listDigApproachPoints(bot, block);
  const below = bot.blockAt(block.position.offset(0, -1, 0));
  const above = bot.blockAt(block.position.offset(0, 1, 0));
  const sameWoodAbove = Boolean(above?.name && above.name.endsWith('_log'));
  const sameWoodBelow = Boolean(below?.name && below.name.endsWith('_log'));
  const viableApproachCount = approachPoints.length;
  const nearestApproachDistance = approachPoints.length > 0
    ? Math.min(...approachPoints.map((point) => point.distanceTo(bot.entity.position)))
    : Number.POSITIVE_INFINITY;
  const currentY = Math.round(bot.entity.position.y);
  const verticalDelta = Math.abs(block.position.y - currentY);
  const grounded =
    below?.name === 'dirt' ||
    below?.name === 'grass_block' ||
    below?.name === 'podzol' ||
    below?.name === 'coarse_dirt' ||
    below?.name === 'rooted_dirt';

  let score = 0;
  if (grounded) {
    score += 5;
  }
  if (sameWoodAbove) {
    score += 3;
  }
  if (sameWoodBelow) {
    score -= 10;
  }
  score += viableApproachCount * 2;
  if (Number.isFinite(nearestApproachDistance)) {
    score -= nearestApproachDistance / 2;
  } else {
    score -= 50;
  }
  if (reachability?.pathStatus === 'success') {
    score += 18;
  } else if (reachability?.pathStatus === 'timeout') {
    score -= 10;
  }
  if (typeof reachability?.pathLength === 'number') {
    score -= reachability.pathLength;
  }
  if (typeof reachability?.verticalDropFromTarget === 'number') {
    score -= reachability.verticalDropFromTarget * 10;
  }
  score -= Math.sqrt(block.position.distanceSquared(bot.entity.position)) / 4;
  score -= verticalDelta * 6;
  score -= block.position.y / 1000;
  return score;
}

function assessTreeReachability(bot, block) {
  const approachPoints = listDigApproachPoints(bot, block);
  if (approachPoints.length === 0) {
    return {
      approachPoints,
      approachPlans: [],
      bestApproachPoint: null,
      pathStatus: 'noPath',
      pathLength: null
    };
  }

  try {
    const approachPlans = approachPoints.map((point) => {
      const path = bot.pathfinder.getPathTo(
        bot.pathfinder.movements,
        new goals.GoalBlock(point.x, point.y, point.z),
        600
      );
      const pathPoints = Array.isArray(path?.path) ? path.path : [];
      const minPathY = pathPoints.length > 0
        ? Math.min(...pathPoints.map((step) => Math.round(step.y)))
        : null;
      return {
        point,
        pathStatus: path?.status ?? 'noPath',
        pathLength: pathPoints.length > 0 ? pathPoints.length : null,
        minPathY,
        verticalDropFromTarget: minPathY == null ? null : Math.max(0, point.y - minPathY)
      };
    });
    const bestApproach = approachPlans
      .filter((entry) => entry.pathStatus === 'success')
      .sort((left, right) => {
        const leftLength = left.pathLength ?? Number.POSITIVE_INFINITY;
        const rightLength = right.pathLength ?? Number.POSITIVE_INFINITY;
        if (leftLength !== rightLength) {
          return leftLength - rightLength;
        }
        return left.point.distanceSquared(bot.entity.position) - right.point.distanceSquared(bot.entity.position);
      })[0]
      ?? approachPlans.find((entry) => entry.pathStatus === 'partial')
      ?? approachPlans.find((entry) => entry.pathStatus === 'timeout')
      ?? null;

    return {
      approachPoints,
      approachPlans,
      bestApproachPoint: bestApproach?.point ?? null,
      pathStatus: bestApproach?.pathStatus ?? 'noPath',
      pathLength: bestApproach?.pathLength ?? null,
      minPathY: bestApproach?.minPathY ?? null,
      verticalDropFromTarget: bestApproach?.verticalDropFromTarget ?? null
    };
  } catch {
    return {
      approachPoints,
      approachPlans: [],
      bestApproachPoint: null,
      pathStatus: 'noPath',
      pathLength: null,
      minPathY: null,
      verticalDropFromTarget: null
    };
  }
}

function isAirLikeBlock(block) {
  return !block ||
    block.name === 'air' ||
    block.name === 'cave_air' ||
    block.name === 'void_air' ||
    isMovementClutterBlock(block);
}

function isMovementClutterBlock(block) {
  return Boolean(block?.name && MOVEMENT_CLEAR_BLOCKS.has(block.name));
}

function isStandableSupportBlock(block) {
  if (!block?.name) {
    return false;
  }

  return !(
    block.name === 'air' ||
    block.name === 'cave_air' ||
    block.name === 'void_air' ||
    block.name === 'water' ||
    block.name === 'lava' ||
    block.name.endsWith('_leaves') ||
    block.name === 'tall_grass' ||
    block.name === 'grass'
  );
}

function isPassableHeadBlock(block) {
  return isAirLikeBlock(block) || Boolean(block?.name && block.name.endsWith('_leaves'));
}

function isViableStandPosition(bot, position) {
  const feet = bot.blockAt(position);
  const head = bot.blockAt(position.offset(0, 1, 0));
  const below = bot.blockAt(position.offset(0, -1, 0));
  return isAirLikeBlock(feet) && isPassableHeadBlock(head) && isStandableSupportBlock(below);
}

function findBlocksByNames(bot, matches, count, maxDistance, point = null) {
  const ids = matches
    .map((name) => bot.registry.blocksByName[name]?.id)
    .filter((value) => Number.isInteger(value));

  if (ids.length === 0) {
    return [];
  }

  const positions = bot.findBlocks({
    matching: ids,
    maxDistance,
    count,
    point: point ?? bot.entity.position
  });

  return positions
    .map((position) => bot.blockAt(position))
    .filter(Boolean);
}

async function gatherNearbyResource(bot, resourceName, targetCount, writeState) {
  if (!RESOURCE_BLOCKS[resourceName]) {
    throw new Error(`Unsupported gather resource "${resourceName}"`);
  }

  const gathered = [];
  const cappedCount = resourceName === 'oak_log' ? Math.min(Math.max(targetCount, 1), 3) : targetCount;
  const candidateCount = resourceName === 'oak_log' ? Math.max(cappedCount, 4) : cappedCount;
  const searchRadius = resourceName === 'oak_log' ? 12 : 32;
  const blocks = findResourceBlocks(bot, resourceName, candidateCount, searchRadius);
  const attemptedBlocks = [];
  if (blocks.length === 0) {
    throw new Error(`No nearby ${resourceName} blocks found`);
  }

  for (const candidate of blocks.slice(0, candidateCount)) {
    const block = bot.blockAt(candidate.position);
    if (isAirLikeBlock(block)) {
      continue;
    }
    const preferredStandSuffix = candidate.preferredStandPoint
      ? ` via ${candidate.preferredStandPoint.x},${candidate.preferredStandPoint.y},${candidate.preferredStandPoint.z}`
      : '';
    attemptedBlocks.push(`${block.name}@${block.position.x},${block.position.y},${block.position.z}${preferredStandSuffix}`);
    try {
      const beforeCount = countInventoryByNames(bot, RESOURCE_BLOCKS[resourceName] ?? [resourceName]);
      const digResult = await Promise.race([
        digSpecificBlock(
          bot,
          block.position,
          writeState,
          {
            maxDistance: resourceName === 'oak_log' ? 18 : 12,
            maxItems: resourceName === 'oak_log' ? 6 : 4,
            clusterRadius: 4,
            preferredStandPoint: candidate.preferredStandPoint ?? null
          }
        ),
        (async () => {
          await sleep(resourceName === 'oak_log' ? 20000 : 12000);
          throw new Error(`Timed out while harvesting ${block.name} at ${block.position.x}, ${block.position.y}, ${block.position.z}.`);
        })()
      ]);
      const afterCount = countInventoryByNames(bot, RESOURCE_BLOCKS[resourceName] ?? [resourceName]);

      if (afterCount <= beforeCount) {
        continue;
      }

      gathered.push({
        name: block.name,
        position: {
          x: block.position.x,
          y: block.position.y,
          z: block.position.z
        },
        collected: afterCount - beforeCount,
        inventoryChanges: digResult.inventoryChanges
      });
      const totalCollected = gathered.reduce((sum, entry) => sum + (entry.collected ?? 0), 0);
      if (totalCollected >= cappedCount) {
        break;
      }
    } catch (error) {
      await writeState({
        lastError: error instanceof Error ? error.message : String(error)
      });
      continue;
    }
  }

  state.currentAction = { type: 'idle' };
  if (gathered.length === 0) {
    throw new Error(`Unable to collect ${resourceName} from nearby blocks. Tried ${attemptedBlocks.join('; ') || 'none'}.`);
  }
  return gathered;
}

async function approachDigTarget(bot, position, writeState, options = {}) {
  const block = bot.blockAt(position);
  if (!block || isAirLikeBlock(block)) {
    throw new Error(`No diggable block found at ${position.x}, ${position.y}, ${position.z}.`);
  }
  const preferredStandTarget = options.preferredStandPoint
    ? new Vec3(options.preferredStandPoint.x, options.preferredStandPoint.y, options.preferredStandPoint.z)
    : null;
  const clusterTarget = preferredStandTarget ?? block.position;

  state.currentAction = {
    type: 'approach_dig_target',
    block: block.name,
    position: { x: block.position.x, y: block.position.y, z: block.position.z },
    preferredStandPoint: options.preferredStandPoint ?? null,
    clusterTarget: {
      x: clusterTarget.x,
      y: clusterTarget.y,
      z: clusterTarget.z
    }
  };

  const blockDistance = bot.entity.position.distanceTo(clusterTarget);
  if (blockDistance > 4.5) {
    state.currentAction.phase = 'approach_cluster';
    await writeState();
    const clusterTimeout = options.timeoutMs ?? Math.min(8000, Math.max(2500, Math.round(blockDistance * 550)));
    if (preferredStandTarget) {
      await followGoalUntilReached(
        bot,
        clusterTarget,
        Math.min(options.clusterRadius ?? 4, 2),
        writeState,
        clusterTimeout
      );
    } else {
      await followXZGoalUntilReached(
        bot,
        clusterTarget,
        options.clusterRadius ?? 4,
        writeState,
        clusterTimeout
      );
    }
  }

  state.currentAction.phase = 'approach_dig_range';
  await writeState();
  const inRange = await moveIntoDigRange(bot, block, writeState, options.preferredStandPoint ?? null);

  return {
    block: { name: block.name, x: block.position.x, y: block.position.y, z: block.position.z },
    inRange,
    canDigNow: bot.canDigBlock(block),
    botPosition: {
      x: round(bot.entity.position.x),
      y: round(bot.entity.position.y),
      z: round(bot.entity.position.z)
    }
  };
}

async function digSpecificBlock(bot, position, writeState, options = {}) {
  const block = bot.blockAt(position);
  if (!block || isAirLikeBlock(block)) {
    throw new Error(`No diggable block found at ${position.x}, ${position.y}, ${position.z}.`);
  }

  const before = inventorySnapshot(bot);
  const approach = await approachDigTarget(bot, position, writeState, options);
  if (!approach.canDigNow) {
    throw new Error(`Could not get into dig range for ${block.name} at ${position.x}, ${position.y}, ${position.z}.`);
  }

  state.currentAction = {
    type: 'dig_block',
    phase: 'digging',
    block: block.name,
    position: { x: block.position.x, y: block.position.y, z: block.position.z }
  };
  await writeState();

  await bot.dig(block, true);
  await sleep(options.settleMs ?? 1000);
  const pickedUp = await collectNearbyDrops(
    bot,
    writeState,
    options.maxDistance ?? 12,
    options.maxItems ?? 8
  );
  const after = inventorySnapshot(bot);

  state.currentAction = { type: 'idle' };

  return {
    block: { name: block.name, x: block.position.x, y: block.position.y, z: block.position.z },
    pickedUp,
    inventoryChanges: diffInventory(before, after)
  };
}

async function diagnoseHarvestBlock(bot, position, writeState, options = {}) {
  const block = bot.blockAt(position);
  if (!block || isAirLikeBlock(block)) {
    throw new Error(`No diggable block found at ${position.x}, ${position.y}, ${position.z}.`);
  }

  const reachability = assessTreeReachability(bot, block);
  const preferredStandPoint = options.preferredStandPoint
    ? new Vec3(options.preferredStandPoint.x, options.preferredStandPoint.y, options.preferredStandPoint.z)
    : reachability.bestApproachPoint
      ? new Vec3(reachability.bestApproachPoint.x, reachability.bestApproachPoint.y, reachability.bestApproachPoint.z)
      : null;
  const beforeInventory = inventorySnapshot(bot);
  const beforePosition = bot.entity?.position
    ? { x: round(bot.entity.position.x), y: round(bot.entity.position.y), z: round(bot.entity.position.z) }
    : null;

  state.currentAction = {
    type: 'diagnose_harvest_block',
    phase: 'planning',
    block: block.name,
    position: { x: block.position.x, y: block.position.y, z: block.position.z },
    preferredStandPoint: preferredStandPoint
      ? { x: preferredStandPoint.x, y: preferredStandPoint.y, z: preferredStandPoint.z }
      : null
  };
  await writeState();

  let clusterReached = false;
  let standReached = false;
  let dug = false;
  let pickedUp = [];
  const clusterTarget = preferredStandPoint ?? block.position;
  const clusterDistance = bot.entity.position.distanceTo(clusterTarget);
  if (clusterDistance > 4.5) {
    state.currentAction.phase = 'approach_cluster';
    await writeState();
    const clusterTimeout = options.timeoutMs ?? Math.min(10000, Math.max(3000, Math.round(clusterDistance * 700)));
    clusterReached = preferredStandPoint
      ? await followGoalUntilReached(
        bot,
        clusterTarget,
        Math.min(options.clusterRadius ?? 3, 2),
        writeState,
        clusterTimeout
      )
      : await followXZGoalUntilReached(
        bot,
        clusterTarget,
        options.clusterRadius ?? 3,
        writeState,
        clusterTimeout
      );
  } else {
    clusterReached = true;
  }

  if (preferredStandPoint) {
    state.currentAction.phase = 'approach_stand';
    await writeState();
    const standDistance = bot.entity.position.distanceTo(preferredStandPoint);
    standReached = await moveToExactStandPoint(
      bot,
      preferredStandPoint,
      writeState,
      Math.min(9000, Math.max(3500, Math.round(standDistance * 900)))
    );
  }

  const afterApproachPosition = bot.entity?.position
    ? { x: round(bot.entity.position.x), y: round(bot.entity.position.y), z: round(bot.entity.position.z) }
    : null;
  const feet = bot.entity?.position?.floored?.() ?? null;
  const canDigNow = bot.canDigBlock(block);

  if (options.dig === true && canDigNow) {
    state.currentAction.phase = 'digging';
    await writeState();
    await bot.dig(block, true);
    await sleep(options.settleMs ?? 800);
    pickedUp = await collectNearbyDrops(
      bot,
      writeState,
      options.maxDistance ?? 12,
      options.maxItems ?? 6
    );
    dug = true;
  }

  const afterInventory = inventorySnapshot(bot);
  state.currentAction = { type: 'idle' };

  return {
    block: { name: block.name, x: block.position.x, y: block.position.y, z: block.position.z },
    preferredStandPoint: preferredStandPoint
      ? { x: preferredStandPoint.x, y: preferredStandPoint.y, z: preferredStandPoint.z }
      : null,
    beforePosition,
    afterApproachPosition,
    clusterReached,
    standReached,
    canDigNow,
    feet: feet ? { x: feet.x, y: feet.y, z: feet.z } : null,
    reachability: {
      pathStatus: reachability.pathStatus,
      pathLength: reachability.pathLength,
      approachPlans: reachability.approachPlans.map((entry) => ({
        point: { x: entry.point.x, y: entry.point.y, z: entry.point.z },
        pathStatus: entry.pathStatus,
        pathLength: entry.pathLength
      }))
    },
    dug,
    pickedUp,
    inventoryChanges: diffInventory(beforeInventory, afterInventory)
  };
}

async function collectNearbyDrops(bot, writeState, maxDistance = 6, maxItems = 2) {
  const targets = listDroppedItemEntities(bot, maxDistance).slice(0, maxItems);
  const pickedUp = [];
  for (const entity of targets) {
    if (!entity?.isValid) {
      continue;
    }
    const target = new Vec3(Math.round(entity.position.x), Math.round(entity.position.y), Math.round(entity.position.z));
    bot.pathfinder.setGoal(new goals.GoalNear(target.x, target.y, target.z, 1));
    await waitForGoalOrTimeout(5000);
    await sleep(800);
    await writeState();
    pickedUp.push({
      x: target.x,
      y: target.y,
      z: target.z
    });
  }
  return pickedUp;
}

function countInventoryByNames(bot, names) {
  const matchSet = new Set(names);
  return bot.inventory.items()
    .filter((item) => matchSet.has(item.name))
    .reduce((sum, item) => sum + item.count, 0);
}

async function depositItems(bot, itemNames, target, writeState) {
  const targetPoint = target ? new Vec3(Math.round(target.x), Math.round(target.y), Math.round(target.z)) : bot.entity.position.floored();
  const containerBlock = findNearestContainer(bot, targetPoint);
  if (!containerBlock) {
    throw new Error('No nearby chest or barrel found for deposit.');
  }

  state.currentAction = {
    type: 'deposit',
    target: {
      x: containerBlock.position.x,
      y: containerBlock.position.y,
      z: containerBlock.position.z
    }
  };
  bot.pathfinder.setGoal(new goals.GoalNear(containerBlock.position.x, containerBlock.position.y, containerBlock.position.z, 2));
  await waitForGoalOrTimeout(12000);
  await writeState();

  const container = await bot.openContainer(containerBlock);
  const deposited = [];
  try {
    for (const itemName of itemNames) {
      const item = bot.inventory.items().find((entry) => entry.name === itemName);
      if (!item) {
        continue;
      }
      await container.deposit(item.type, null, item.count);
      deposited.push({ name: item.name, count: item.count });
    }
  } finally {
    container.close();
  }

  state.currentAction = { type: 'idle' };
  return {
    container: {
      name: containerBlock.name,
      position: {
        x: containerBlock.position.x,
        y: containerBlock.position.y,
        z: containerBlock.position.z
      }
    },
    items: deposited
  };
}

async function withdrawItems(bot, requestedItems, target, writeState) {
  const targetPoint = target ? new Vec3(Math.round(target.x), Math.round(target.y), Math.round(target.z)) : bot.entity.position.floored();
  const containerBlock = findNearestContainer(bot, targetPoint);
  if (!containerBlock) {
    throw new Error('No nearby chest or barrel found for withdraw.');
  }

  state.currentAction = {
    type: 'withdraw',
    target: {
      x: containerBlock.position.x,
      y: containerBlock.position.y,
      z: containerBlock.position.z
    }
  };
  bot.pathfinder.setGoal(new goals.GoalNear(containerBlock.position.x, containerBlock.position.y, containerBlock.position.z, 2));
  await waitForGoalOrTimeout(12000);
  await writeState();

  const container = await bot.openContainer(containerBlock);
  const withdrawn = [];
  try {
    for (const request of requestedItems) {
      if (!request?.name || !Number.isFinite(request.count) || request.count <= 0) {
        continue;
      }
      const containerItem = container.containerItems().find((entry) => entry.name === request.name);
      if (!containerItem) {
        continue;
      }
      const amount = Math.min(containerItem.count, request.count);
      await container.withdraw(containerItem.type, null, amount);
      withdrawn.push({ name: request.name, count: amount });
    }
  } finally {
    container.close();
  }

  state.currentAction = { type: 'idle' };
  return {
    container: {
      name: containerBlock.name,
      position: {
        x: containerBlock.position.x,
        y: containerBlock.position.y,
        z: containerBlock.position.z
      }
    },
    items: withdrawn
  };
}

function findNearestContainer(bot, point) {
  const blocks = findBlocksByNames(bot, STRUCTURE_BLOCKS.chest, 6, 24, point);
  if (blocks.length === 0) {
    return null;
  }

  return blocks.sort((left, right) => left.position.distanceSquared(point) - right.position.distanceSquared(point))[0];
}

function findNearestStructureBlock(bot, structureName, point = null, maxDistance = 24) {
  const blockNames = STRUCTURE_BLOCKS[structureName];
  if (!blockNames) {
    return null;
  }
  const origin = point ?? bot.entity.position;
  const blocks = findBlocksByNames(bot, blockNames, 6, maxDistance, origin);
  if (blocks.length === 0) {
    return null;
  }
  return blocks.sort((left, right) => left.position.distanceSquared(origin) - right.position.distanceSquared(origin))[0];
}

async function craftItem(bot, itemName, count, writeState) {
  const itemInfo = bot.registry.itemsByName[itemName];
  if (!itemInfo) {
    throw new Error(`Unknown craft item "${itemName}"`);
  }

  let tableBlock = null;
  let recipe = (bot.recipesFor(itemInfo.id, null, 1, null) ?? [])[0] ?? null;
  if (!recipe) {
    tableBlock = findNearestStructureBlock(bot, 'craftingTable');
    if (!tableBlock) {
      throw new Error(`No nearby crafting table found for ${itemName}.`);
    }
    await moveNearTarget(bot, tableBlock.position, writeState);
    recipe = (bot.recipesFor(itemInfo.id, null, 1, tableBlock) ?? [])[0] ?? null;
  }

  if (!recipe) {
    throw new Error(`No available recipe for ${itemName}.`);
  }

  state.currentAction = { type: 'craft', item: itemName, count };
  await writeState();
  await bot.craft(recipe, count, tableBlock);
  state.currentAction = { type: 'idle' };
  return { item: itemName, count };
}

async function placeBaseUtility(bot, itemName, at, writeState) {
  const target = at
    ? new Vec3(Math.round(at.x), Math.round(at.y), Math.round(at.z))
    : bot.entity.position.floored();
  state.currentAction = {
    type: 'place_utility',
    item: itemName,
    position: { x: target.x, y: target.y, z: target.z }
  };
  await moveNearTarget(bot, target, writeState);
  const placed = await placeBlockAt(bot, target, itemName);
  state.currentAction = { type: 'idle' };
  return {
    item: itemName,
    position: { x: target.x, y: target.y, z: target.z },
    skipped: Boolean(placed?.skipped)
  };
}

async function digDugoutShelter(bot, at, writeState) {
  const anchor = at
    ? new Vec3(Math.round(at.x), Math.round(at.y), Math.round(at.z))
    : bot.entity.position.floored();
  const plan = [
    new Vec3(0, -1, 0),
    new Vec3(0, 0, 1),
    new Vec3(0, -1, 1),
    new Vec3(-1, 0, 1),
    new Vec3(-1, -1, 1),
    new Vec3(1, 0, 1),
    new Vec3(1, -1, 1),
    new Vec3(0, 0, 2),
    new Vec3(0, -1, 2),
    new Vec3(-1, 0, 2),
    new Vec3(-1, -1, 2),
    new Vec3(1, 0, 2),
    new Vec3(1, -1, 2)
  ];

  state.currentAction = {
    type: 'dig_dugout_shelter',
    anchor: { x: anchor.x, y: anchor.y, z: anchor.z }
  };
  const cleared = await clearBlocks(bot, anchor, plan, writeState);
  state.currentAction = { type: 'idle' };
  return { structure: 'dugout_shelter', cleared };
}

async function buildExitStairs(bot, at, writeState) {
  const anchor = at
    ? new Vec3(Math.round(at.x), Math.round(at.y), Math.round(at.z))
    : bot.entity.position.floored();
  const plan = [
    new Vec3(0, -1, 0),
    new Vec3(0, 0, 0),
    new Vec3(0, 0, -1),
    new Vec3(0, 1, -1),
    new Vec3(0, 1, -2),
    new Vec3(0, 2, -2)
  ];

  state.currentAction = {
    type: 'build_exit_stairs',
    anchor: { x: anchor.x, y: anchor.y, z: anchor.z }
  };
  const cleared = await clearBlocks(bot, anchor, plan, writeState);
  state.currentAction = { type: 'idle' };
  return { structure: 'exit_stairs', cleared };
}

async function clearBlocks(bot, anchor, offsets, writeState) {
  const cleared = [];
  for (const relative of offsets) {
    const target = anchor.plus(relative);
    const result = await digBlockAt(bot, target, writeState);
    if (result) {
      cleared.push(result);
    }
  }
  return cleared;
}

async function digBlockAt(bot, target, writeState) {
  const block = bot.blockAt(target);
  if (!block || ['air', 'cave_air', 'void_air', 'water'].includes(block.name)) {
    return null;
  }
  await moveNearTarget(bot, target, writeState);
  if (!bot.canDigBlock(block)) {
    return null;
  }
  await bot.dig(block, true);
  return {
    name: block.name,
    position: { x: target.x, y: target.y, z: target.z }
  };
}

function findNearestEntityByName(bot, name, maxDistance = 32) {
  const origin = bot.entity.position;
  const entities = Object.values(bot.entities || {}).filter((entity) => {
    return entity?.name === name && entity.position && entity.position.distanceSquared(origin) <= maxDistance * maxDistance;
  });
  if (entities.length === 0) {
    return null;
  }
  return entities.sort((left, right) => left.position.distanceSquared(origin) - right.position.distanceSquared(origin))[0];
}

function listDroppedItemEntities(bot, maxDistance = 12) {
  const origin = bot.entity.position;
  return Object.values(bot.entities || {})
    .filter((entity) => {
      if (!entity?.position) {
        return false;
      }
      const isDroppedItem =
        entity.name === 'item' ||
        entity.objectType === 'Item Stack' ||
        entity.displayName === 'Item';
      return isDroppedItem && entity.position.distanceSquared(origin) <= maxDistance * maxDistance;
    })
    .sort((left, right) => left.position.distanceSquared(origin) - right.position.distanceSquared(origin));
}

async function gatherWoolFromSheep(bot, count, writeState) {
  const startingWool = countInventoryItem(bot, 'white_wool');
  state.currentAction = { type: 'gather_wool', count };
  await writeState();

  while (countInventoryItem(bot, 'white_wool') - startingWool < count) {
    const sheep = findNearestEntityByName(bot, 'sheep', 32);
    if (!sheep) {
      break;
    }

    bot.pathfinder.setGoal(new goals.GoalNear(Math.round(sheep.position.x), Math.round(sheep.position.y), Math.round(sheep.position.z), 2));
    await waitForGoalOrTimeout(10000);
    await writeState();

    for (let swings = 0; swings < 8; swings += 1) {
      if (!sheep.isValid) {
        break;
      }
      await bot.attack(sheep);
      await sleep(500);
    }
    await sleep(1200);
  }

  const gatheredCount = countInventoryItem(bot, 'white_wool') - startingWool;
  if (gatheredCount <= 0) {
    throw new Error('No wool gathered from nearby sheep.');
  }
  state.currentAction = { type: 'idle' };
  return { mob: 'sheep', item: 'white_wool', count: gatheredCount };
}

async function pickupNearbyItems(bot, options, writeState) {
  const maxItems = Math.max(1, Math.min(options.maxItems ?? 4, 8));
  const maxDistance = Math.max(4, Math.min(options.maxDistance ?? 12, 20));
  const before = inventorySnapshot(bot);

  state.currentAction = { type: 'pickup_items', maxItems, maxDistance };
  await writeState();

  const targets = listDroppedItemEntities(bot, maxDistance).slice(0, maxItems);
  if (targets.length === 0) {
    throw new Error('No nearby dropped items found.');
  }

  for (const entity of targets) {
    if (!entity?.isValid) {
      continue;
    }
    const target = new Vec3(Math.round(entity.position.x), Math.round(entity.position.y), Math.round(entity.position.z));
    bot.pathfinder.setGoal(new goals.GoalNear(target.x, target.y, target.z, 1));
    await waitForGoalOrTimeout(8000);
    await sleep(1200);
    await writeState();
  }

  state.currentAction = { type: 'idle' };
  const items = diffInventory(before, inventorySnapshot(bot));
  if (items.length === 0) {
    throw new Error('Moved to nearby drops but did not collect any items.');
  }
  return { items };
}

async function buildBasicShelter(bot, at, writeState) {
  const anchor = at
    ? new Vec3(Math.round(at.x), Math.round(at.y), Math.round(at.z))
    : bot.entity.position.floored();
  const material = chooseShelterMaterial(bot);
  if (!material) {
    throw new Error('No suitable shelter material found in inventory.');
  }

  const plan = [
    { dx: -1, dy: 0, dz: -1 },
    { dx: 0, dy: 0, dz: -1 },
    { dx: 1, dy: 0, dz: -1 },
    { dx: -1, dy: 1, dz: -1 },
    { dx: 0, dy: 1, dz: -1 },
    { dx: 1, dy: 1, dz: -1 },
    { dx: -1, dy: 0, dz: 0 },
    { dx: 1, dy: 0, dz: 0 },
    { dx: 0, dy: 1, dz: 0 }
  ];

  const inventoryCount = countInventoryItem(bot, material.name);
  if (inventoryCount < plan.length) {
    throw new Error(`Not enough ${material.name} to build shelter. Need ${plan.length}, have ${inventoryCount}.`);
  }

  state.currentAction = {
    type: 'build_basic_shelter',
    material: material.name,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };

  const placed = [];
  for (const step of plan) {
    const target = anchor.offset(step.dx, step.dy, step.dz);
    await moveNearTarget(bot, target, writeState);
    const result = await placeBlockAt(bot, target, material.name);
    placed.push(result);
    await writeState();
  }

  state.currentAction = { type: 'idle' };
  return {
    material: material.name,
    placed,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };
}

async function buildStorageAnnexPhase(bot, at, phase, writeState) {
  const anchor = at
    ? new Vec3(Math.round(at.x), Math.round(at.y), Math.round(at.z))
    : bot.entity.position.floored();
  const material = chooseShelterMaterial(bot);
  if (!material) {
    throw new Error('No suitable annex material found in inventory.');
  }

  const plans = {
    frame: [
      { dx: -1, dy: 0, dz: 0 },
      { dx: 0, dy: 0, dz: 0 },
      { dx: 1, dy: 0, dz: 0 },
      { dx: -1, dy: 1, dz: 0 },
      { dx: 0, dy: 1, dz: 0 },
      { dx: 1, dy: 1, dz: 0 },
      { dx: -1, dy: 0, dz: 1 },
      { dx: 1, dy: 0, dz: 1 },
      { dx: -1, dy: 1, dz: 1 },
      { dx: 1, dy: 1, dz: 1 },
      { dx: -1, dy: 2, dz: 0 },
      { dx: 1, dy: 2, dz: 0 }
    ],
    stockpile: [
      { dx: -1, dy: 2, dz: 1 },
      { dx: 0, dy: 2, dz: 1 },
      { dx: 1, dy: 2, dz: 1 },
      { dx: -1, dy: 2, dz: 2 },
      { dx: 0, dy: 2, dz: 2 },
      { dx: 1, dy: 2, dz: 2 },
      { dx: -1, dy: 0, dz: 2 },
      { dx: 0, dy: 0, dz: 2 },
      { dx: 1, dy: 0, dz: 2 }
    ]
  };
  const plan = plans[phase];
  if (!plan) {
    throw new Error(`Unknown storage annex phase "${phase}"`);
  }

  const inventoryCount = countInventoryItem(bot, material.name);
  if (inventoryCount < plan.length) {
    throw new Error(`Not enough ${material.name} to build storage annex ${phase}. Need ${plan.length}, have ${inventoryCount}.`);
  }

  state.currentAction = {
    type: 'build_storage_annex',
    phase,
    material: material.name,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };

  const placed = [];
  for (const step of plan) {
    const target = anchor.offset(step.dx, step.dy, step.dz);
    await moveNearTarget(bot, target, writeState);
    const result = await placeBlockAt(bot, target, material.name, 'storage annex');
    placed.push(result);
    await writeState();
  }

  if (phase === 'stockpile' && countInventoryItem(bot, 'chest') > 0) {
    const chestTarget = anchor.offset(0, 0, 1);
    await moveNearTarget(bot, chestTarget, writeState);
    placed.push(await placeBlockAt(bot, chestTarget, 'chest', 'storage annex'));
    await writeState();
  }

  state.currentAction = { type: 'idle' };
  return {
    structure: 'storage_annex',
    phase,
    material: material.name,
    placed,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };
}

async function buildMarketStallPhase(bot, at, phase, writeState) {
  const anchor = at
    ? new Vec3(Math.round(at.x), Math.round(at.y), Math.round(at.z))
    : bot.entity.position.floored();
  const material = chooseShelterMaterial(bot);
  if (!material) {
    throw new Error('No suitable stall material found in inventory.');
  }

  const plans = {
    frame: [
      { dx: -1, dy: 0, dz: 0 },
      { dx: 1, dy: 0, dz: 0 },
      { dx: -1, dy: 1, dz: 0 },
      { dx: 1, dy: 1, dz: 0 },
      { dx: -1, dy: 0, dz: 1 },
      { dx: 0, dy: 0, dz: 1 },
      { dx: 1, dy: 0, dz: 1 },
      { dx: 0, dy: 1, dz: 1 }
    ],
    canopy: [
      { dx: -1, dy: 2, dz: 0 },
      { dx: 0, dy: 2, dz: 0 },
      { dx: 1, dy: 2, dz: 0 },
      { dx: -1, dy: 2, dz: 1 },
      { dx: 0, dy: 2, dz: 1 },
      { dx: 1, dy: 2, dz: 1 }
    ]
  };
  const plan = plans[phase];
  if (!plan) {
    throw new Error(`Unknown market stall phase "${phase}"`);
  }

  const inventoryCount = countInventoryItem(bot, material.name);
  if (inventoryCount < plan.length) {
    throw new Error(`Not enough ${material.name} to build market stall ${phase}. Need ${plan.length}, have ${inventoryCount}.`);
  }

  state.currentAction = {
    type: 'build_market_stall',
    phase,
    material: material.name,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };

  const placed = [];
  for (const step of plan) {
    const target = anchor.offset(step.dx, step.dy, step.dz);
    await moveNearTarget(bot, target, writeState);
    placed.push(await placeBlockAt(bot, target, material.name, 'market stall'));
    await writeState();
  }

  state.currentAction = { type: 'idle' };
  return {
    structure: 'market_stall',
    phase,
    material: material.name,
    placed,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };
}

async function buildGardenWallPhase(bot, at, phase, writeState) {
  const anchor = at
    ? new Vec3(Math.round(at.x), Math.round(at.y), Math.round(at.z))
    : bot.entity.position.floored();
  const materialName = phase === 'footing' ? 'cobblestone' : (chooseShelterMaterial(bot)?.name ?? 'oak_planks');
  const materialCount = countInventoryItem(bot, materialName);
  const plans = {
    footing: [
      { dx: -2, dy: 0, dz: 0 },
      { dx: -1, dy: 0, dz: 0 },
      { dx: 0, dy: 0, dz: 0 },
      { dx: 1, dy: 0, dz: 0 },
      { dx: 2, dy: 0, dz: 0 },
      { dx: -2, dy: 1, dz: 0 },
      { dx: 2, dy: 1, dz: 0 },
      { dx: 0, dy: 1, dz: 0 }
    ],
    planters: [
      { dx: -2, dy: 1, dz: 1 },
      { dx: -1, dy: 1, dz: 1 },
      { dx: 1, dy: 1, dz: 1 },
      { dx: 2, dy: 1, dz: 1 }
    ]
  };
  const plan = plans[phase];
  if (!plan) {
    throw new Error(`Unknown garden wall phase "${phase}"`);
  }
  if (materialCount < plan.length) {
    throw new Error(`Not enough ${materialName} to build garden wall ${phase}. Need ${plan.length}, have ${materialCount}.`);
  }

  state.currentAction = {
    type: 'build_garden_wall',
    phase,
    material: materialName,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };

  const placed = [];
  for (const step of plan) {
    const target = anchor.offset(step.dx, step.dy, step.dz);
    await moveNearTarget(bot, target, writeState);
    placed.push(await placeBlockAt(bot, target, materialName, 'garden wall'));
    await writeState();
  }

  state.currentAction = { type: 'idle' };
  return {
    structure: 'garden_wall',
    phase,
    material: materialName,
    placed,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };
}

async function buildWorkshopPhase(bot, at, phase, writeState) {
  const anchor = at
    ? new Vec3(Math.round(at.x), Math.round(at.y), Math.round(at.z))
    : bot.entity.position.floored();
  const materialName = phase === 'roof' ? 'cobblestone' : (chooseShelterMaterial(bot)?.name ?? 'oak_planks');
  const materialCount = countInventoryItem(bot, materialName);
  const plans = {
    frame: [
      { dx: -1, dy: 0, dz: -1 },
      { dx: 0, dy: 0, dz: -1 },
      { dx: 1, dy: 0, dz: -1 },
      { dx: -1, dy: 1, dz: -1 },
      { dx: 1, dy: 1, dz: -1 },
      { dx: -1, dy: 0, dz: 0 },
      { dx: 1, dy: 0, dz: 0 },
      { dx: -1, dy: 1, dz: 0 },
      { dx: 1, dy: 1, dz: 0 },
      { dx: -1, dy: 0, dz: 1 },
      { dx: 0, dy: 0, dz: 1 },
      { dx: 1, dy: 0, dz: 1 },
      { dx: -1, dy: 1, dz: 1 },
      { dx: 1, dy: 1, dz: 1 }
    ],
    roof: [
      { dx: -1, dy: 2, dz: -1 },
      { dx: 0, dy: 2, dz: -1 },
      { dx: 1, dy: 2, dz: -1 },
      { dx: -1, dy: 2, dz: 0 },
      { dx: 1, dy: 2, dz: 0 },
      { dx: -1, dy: 2, dz: 1 },
      { dx: 0, dy: 2, dz: 1 },
      { dx: 1, dy: 2, dz: 1 }
    ]
  };
  const plan = plans[phase];
  if (!plan) {
    throw new Error(`Unknown workshop phase "${phase}"`);
  }
  if (materialCount < plan.length) {
    throw new Error(`Not enough ${materialName} to build workshop ${phase}. Need ${plan.length}, have ${materialCount}.`);
  }

  state.currentAction = {
    type: 'build_workshop',
    phase,
    material: materialName,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };

  const placed = [];
  for (const step of plan) {
    const target = anchor.offset(step.dx, step.dy, step.dz);
    await moveNearTarget(bot, target, writeState);
    placed.push(await placeBlockAt(bot, target, materialName, 'workshop'));
    await writeState();
  }

  if (phase === 'roof' && countInventoryItem(bot, 'furnace') > 0) {
    const furnaceTarget = anchor.offset(0, 0, 0);
    await moveNearTarget(bot, furnaceTarget, writeState);
    placed.push(await placeBlockAt(bot, furnaceTarget, 'furnace', 'workshop'));
    await writeState();
  }

  state.currentAction = { type: 'idle' };
  return {
    structure: 'workshop',
    phase,
    material: materialName,
    placed,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };
}

async function buildSmithyPhase(bot, at, phase, writeState) {
  const anchor = at
    ? new Vec3(Math.round(at.x), Math.round(at.y), Math.round(at.z))
    : bot.entity.position.floored();
  const materialName = phase === 'forge' ? 'cobblestone' : (chooseShelterMaterial(bot)?.name ?? 'oak_planks');
  const materialCount = countInventoryItem(bot, materialName);
  const plans = {
    frame: [
      { dx: -1, dy: 0, dz: -1 },
      { dx: 0, dy: 0, dz: -1 },
      { dx: 1, dy: 0, dz: -1 },
      { dx: -1, dy: 1, dz: -1 },
      { dx: 1, dy: 1, dz: -1 },
      { dx: -1, dy: 0, dz: 0 },
      { dx: 1, dy: 0, dz: 0 },
      { dx: -1, dy: 1, dz: 0 },
      { dx: 1, dy: 1, dz: 0 },
      { dx: -1, dy: 0, dz: 1 },
      { dx: 0, dy: 0, dz: 1 },
      { dx: 1, dy: 0, dz: 1 }
    ],
    forge: [
      { dx: -1, dy: 2, dz: -1 },
      { dx: 0, dy: 2, dz: -1 },
      { dx: 1, dy: 2, dz: -1 },
      { dx: -1, dy: 2, dz: 0 },
      { dx: 1, dy: 2, dz: 0 },
      { dx: -1, dy: 2, dz: 1 },
      { dx: 0, dy: 2, dz: 1 },
      { dx: 1, dy: 2, dz: 1 },
      { dx: 0, dy: 1, dz: -1 },
      { dx: 0, dy: 1, dz: 1 }
    ]
  };
  const plan = plans[phase];
  if (!plan) {
    throw new Error(`Unknown smithy phase "${phase}"`);
  }
  if (materialCount < plan.length) {
    throw new Error(`Not enough ${materialName} to build smithy ${phase}. Need ${plan.length}, have ${materialCount}.`);
  }

  state.currentAction = {
    type: 'build_smithy',
    phase,
    material: materialName,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };

  const placed = [];
  for (const step of plan) {
    const target = anchor.offset(step.dx, step.dy, step.dz);
    await moveNearTarget(bot, target, writeState);
    placed.push(await placeBlockAt(bot, target, materialName, 'smithy'));
    await writeState();
  }

  if (phase === 'forge' && countInventoryItem(bot, 'chest') > 0) {
    const chestTarget = anchor.offset(0, 0, 0);
    await moveNearTarget(bot, chestTarget, writeState);
    placed.push(await placeBlockAt(bot, chestTarget, 'chest', 'smithy'));
    await writeState();
  }

  state.currentAction = { type: 'idle' };
  return {
    structure: 'smithy',
    phase,
    material: materialName,
    placed,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };
}

async function buildBakeryPhase(bot, at, phase, writeState) {
  const anchor = at
    ? new Vec3(Math.round(at.x), Math.round(at.y), Math.round(at.z))
    : bot.entity.position.floored();
  const materialName = phase === 'oven' ? 'cobblestone' : (chooseShelterMaterial(bot)?.name ?? 'oak_planks');
  const materialCount = countInventoryItem(bot, materialName);
  const plans = {
    frame: [
      { dx: -1, dy: 0, dz: -1 },
      { dx: 0, dy: 0, dz: -1 },
      { dx: 1, dy: 0, dz: -1 },
      { dx: -1, dy: 1, dz: -1 },
      { dx: 1, dy: 1, dz: -1 },
      { dx: -1, dy: 0, dz: 0 },
      { dx: 1, dy: 0, dz: 0 },
      { dx: -1, dy: 1, dz: 0 },
      { dx: 1, dy: 1, dz: 0 },
      { dx: 0, dy: 0, dz: 1 }
    ],
    oven: [
      { dx: -1, dy: 2, dz: -1 },
      { dx: 0, dy: 2, dz: -1 },
      { dx: 1, dy: 2, dz: -1 },
      { dx: -1, dy: 2, dz: 0 },
      { dx: 1, dy: 2, dz: 0 },
      { dx: 0, dy: 2, dz: 1 }
    ]
  };
  const plan = plans[phase];
  if (!plan) {
    throw new Error(`Unknown bakery phase "${phase}"`);
  }
  if (materialCount < plan.length) {
    throw new Error(`Not enough ${materialName} to build bakery ${phase}. Need ${plan.length}, have ${materialCount}.`);
  }

  state.currentAction = {
    type: 'build_bakery',
    phase,
    material: materialName,
    anchor: { x: anchor.x, y: anchor.y, z: anchor.z }
  };

  const placed = [];
  for (const step of plan) {
    const target = anchor.offset(step.dx, step.dy, step.dz);
    await moveNearTarget(bot, target, writeState);
    placed.push(await placeBlockAt(bot, target, materialName, 'bakery'));
    await writeState();
  }

  if (phase === 'oven' && countInventoryItem(bot, 'furnace') > 0) {
    const ovenTarget = anchor.offset(0, 0, 0);
    await moveNearTarget(bot, ovenTarget, writeState);
    placed.push(await placeBlockAt(bot, ovenTarget, 'furnace', 'bakery'));
    await writeState();
  }

  state.currentAction = { type: 'idle' };
  return {
    structure: 'bakery',
    phase,
    material: materialName,
    placed,
    anchor: { x: anchor.x, y: anchor.y, z: anchor.z }
  };
}

async function buildCottagePhase(bot, at, phase, writeState) {
  const anchor = at
    ? new Vec3(Math.round(at.x), Math.round(at.y), Math.round(at.z))
    : bot.entity.position.floored();
  const material = chooseShelterMaterial(bot);
  if (!material) {
    throw new Error('No suitable cottage material found in inventory.');
  }

  const plans = {
    frame: [
      { dx: -1, dy: 0, dz: -1 },
      { dx: 0, dy: 0, dz: -1 },
      { dx: 1, dy: 0, dz: -1 },
      { dx: -1, dy: 1, dz: -1 },
      { dx: 1, dy: 1, dz: -1 },
      { dx: -1, dy: 0, dz: 0 },
      { dx: 1, dy: 0, dz: 0 },
      { dx: -1, dy: 1, dz: 0 },
      { dx: 1, dy: 1, dz: 0 },
      { dx: -1, dy: 0, dz: 1 },
      { dx: 0, dy: 0, dz: 1 },
      { dx: 1, dy: 0, dz: 1 }
    ],
    roof: [
      { dx: -1, dy: 2, dz: -1 },
      { dx: 0, dy: 2, dz: -1 },
      { dx: 1, dy: 2, dz: -1 },
      { dx: -1, dy: 2, dz: 0 },
      { dx: 0, dy: 2, dz: 0 },
      { dx: 1, dy: 2, dz: 0 },
      { dx: -1, dy: 2, dz: 1 },
      { dx: 0, dy: 2, dz: 1 }
    ]
  };
  const plan = plans[phase];
  if (!plan) {
    throw new Error(`Unknown cottage phase "${phase}"`);
  }

  const inventoryCount = countInventoryItem(bot, material.name);
  if (inventoryCount < plan.length) {
    throw new Error(`Not enough ${material.name} to build cottage ${phase}. Need ${plan.length}, have ${inventoryCount}.`);
  }

  state.currentAction = {
    type: 'build_cottage',
    phase,
    material: material.name,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };

  const placed = [];
  for (const step of plan) {
    const target = anchor.offset(step.dx, step.dy, step.dz);
    await moveNearTarget(bot, target, writeState);
    placed.push(await placeBlockAt(bot, target, material.name, 'cottage'));
    await writeState();
  }

  if (phase === 'roof' && countInventoryItem(bot, 'white_bed') > 0) {
    const bedTarget = anchor.offset(0, 0, 0);
    await moveNearTarget(bot, bedTarget, writeState);
    placed.push(await placeBlockAt(bot, bedTarget, 'white_bed', 'cottage'));
    await writeState();
  }

  state.currentAction = { type: 'idle' };
  return {
    structure: 'cottage',
    phase,
    material: material.name,
    placed,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };
}

async function buildTownHousePhase(bot, at, phase, writeState) {
  const anchor = at
    ? new Vec3(Math.round(at.x), Math.round(at.y), Math.round(at.z))
    : bot.entity.position.floored();
  const material = chooseShelterMaterial(bot);
  if (!material) {
    throw new Error('No suitable townhouse material found in inventory.');
  }

  const plans = {
    frame: [
      { dx: -1, dy: 0, dz: -1 },
      { dx: 0, dy: 0, dz: -1 },
      { dx: 1, dy: 0, dz: -1 },
      { dx: -1, dy: 1, dz: -1 },
      { dx: 1, dy: 1, dz: -1 },
      { dx: -1, dy: 0, dz: 0 },
      { dx: 1, dy: 0, dz: 0 },
      { dx: -1, dy: 1, dz: 0 },
      { dx: 1, dy: 1, dz: 0 },
      { dx: -1, dy: 0, dz: 1 },
      { dx: 1, dy: 0, dz: 1 },
      { dx: -1, dy: 1, dz: 1 },
      { dx: 1, dy: 1, dz: 1 },
      { dx: -1, dy: 2, dz: 0 },
      { dx: 1, dy: 2, dz: 0 },
      { dx: 0, dy: 2, dz: -1 }
    ],
    roof: [
      { dx: -1, dy: 3, dz: -1 },
      { dx: 0, dy: 3, dz: -1 },
      { dx: 1, dy: 3, dz: -1 },
      { dx: -1, dy: 3, dz: 0 },
      { dx: 0, dy: 3, dz: 0 },
      { dx: 1, dy: 3, dz: 0 },
      { dx: -1, dy: 3, dz: 1 },
      { dx: 0, dy: 3, dz: 1 },
      { dx: 1, dy: 3, dz: 1 },
      { dx: 0, dy: 2, dz: 1 },
      { dx: 0, dy: 2, dz: 0 },
      { dx: 0, dy: 2, dz: -1 }
    ]
  };
  const plan = plans[phase];
  if (!plan) {
    throw new Error(`Unknown townhouse phase "${phase}"`);
  }

  const inventoryCount = countInventoryItem(bot, material.name);
  if (inventoryCount < plan.length) {
    throw new Error(`Not enough ${material.name} to build townhouse ${phase}. Need ${plan.length}, have ${inventoryCount}.`);
  }

  state.currentAction = {
    type: 'build_town_house',
    phase,
    material: material.name,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };

  const placed = [];
  for (const step of plan) {
    const target = anchor.offset(step.dx, step.dy, step.dz);
    await moveNearTarget(bot, target, writeState);
    placed.push(await placeBlockAt(bot, target, material.name, 'town_house'));
    await writeState();
  }

  if (phase === 'roof' && countInventoryItem(bot, 'white_bed') >= 2) {
    for (const bedStep of [
      { dx: 0, dy: 1, dz: 0 },
      { dx: 0, dy: 1, dz: 1 }
    ]) {
      const bedTarget = anchor.offset(bedStep.dx, bedStep.dy, bedStep.dz);
      await moveNearTarget(bot, bedTarget, writeState);
      placed.push(await placeBlockAt(bot, bedTarget, 'white_bed', 'town_house'));
      await writeState();
    }
  }

  state.currentAction = { type: 'idle' };
  return {
    structure: 'town_house',
    phase,
    material: material.name,
    placed,
    anchor: {
      x: anchor.x,
      y: anchor.y,
      z: anchor.z
    }
  };
}

function chooseShelterMaterial(bot) {
  for (const name of PLACEABLE_MATERIAL_PREFERENCES) {
    const item = bot.inventory.items().find((entry) => entry.name === name);
    if (!item) {
      continue;
    }
    const blockInfo = bot.registry.blocksByName[name];
    if (blockInfo) {
      return item;
    }
  }
  return null;
}

function countInventoryItem(bot, name) {
  return bot.inventory.items().filter((item) => item.name === name).reduce((sum, item) => sum + item.count, 0);
}

function chooseFoodItem(bot, preferredItems = []) {
  const preferred = Array.isArray(preferredItems) ? preferredItems : [];
  for (const name of [...preferred, ...FOOD_PRIORITY]) {
    const item = bot.inventory.items().find((entry) => entry.name === name);
    if (item) {
      return item;
    }
  }
  return null;
}

async function eatFood(bot, preferredItems, writeState) {
  const hungerBefore = bot.food ?? null;
  if (typeof bot.food === 'number' && bot.food >= 20) {
    return { skipped: true, hungerBefore, hungerAfter: bot.food ?? null, item: null };
  }

  const item = chooseFoodItem(bot, preferredItems);
  if (!item) {
    throw new Error('No safe food item available in inventory.');
  }

  state.currentAction = { type: 'eat_food', item: item.name };
  await writeState();
  await bot.equip(item, 'hand');
  if (typeof bot.consume === 'function') {
    await bot.consume();
  } else {
    bot.activateItem();
    await sleep(1800);
    bot.deactivateItem();
  }
  state.currentAction = { type: 'idle' };
  return {
    item: item.name,
    hungerBefore,
    hungerAfter: bot.food ?? null
  };
}

async function moveNearTarget(bot, target, writeState, timeoutMs = 10000, radius = 2, allowDirectWalk = true) {
  await clearMovementClutter(bot, writeState);
  state.currentAction = {
    ...state.currentAction,
    position: {
      x: target.x,
      y: target.y,
      z: target.z
    }
  };
  let reached = await followGoalUntilReached(bot, target, radius, writeState, timeoutMs);
  if (!reached && allowDirectWalk) {
    reached = await walkDirectlyToTarget(bot, target, writeState, Math.min(timeoutMs, 4000));
  }
  await writeState();
  if (!reached) {
    return false;
  }
  return bot.entity.position.distanceTo(new Vec3(target.x, target.y, target.z)) <= radius + 0.5;
}

async function clearMovementClutter(bot, writeState) {
  const feetPosition = bot.entity?.position?.floored?.();
  if (!feetPosition) {
    return;
  }

  const clutterBlocks = [
    bot.blockAt(feetPosition),
    bot.blockAt(feetPosition.offset(0, 1, 0))
  ].filter((block, index, all) =>
    Boolean(block) &&
    isMovementClutterBlock(block) &&
    all.findIndex((candidate) => candidate.position.equals(block.position)) === index
  );

  for (const block of clutterBlocks) {
    if (!bot.canDigBlock(block)) {
      continue;
    }
    state.currentAction = {
      ...state.currentAction,
      type: 'clear_movement_clutter',
      block: block.name,
      position: {
        x: block.position.x,
        y: block.position.y,
        z: block.position.z
      }
    };
    await writeState();
    await bot.dig(block, true);
    await sleep(400);
  }
}

async function walkDirectlyToTarget(bot, target, writeState, timeoutMs = 4000) {
  const targetVec = new Vec3(target.x + 0.5, target.y, target.z + 0.5);
  const startedAt = Date.now();

  try {
    while (Date.now() - startedAt < timeoutMs) {
      const current = bot.entity?.position;
      if (!current) {
        break;
      }

      const horizontalDistance = Math.hypot(targetVec.x - current.x, targetVec.z - current.z);
      const verticalDistance = Math.abs(targetVec.y - current.y);
      if (horizontalDistance <= 2.25 && verticalDistance <= 1.5) {
        return true;
      }

      await bot.lookAt(new Vec3(targetVec.x, current.y + 1.2, targetVec.z), true);
      bot.setControlState('forward', true);
      bot.setControlState('sprint', horizontalDistance > 6);
      bot.setControlState('jump', verticalDistance > 0.5 || bot.entity?.isCollidedHorizontally === true);
      await sleep(150);
      await writeState();
    }
  } finally {
    bot.clearControlStates();
  }

  const current = bot.entity?.position;
  if (!current) {
    return false;
  }
  return Math.hypot(targetVec.x - current.x, targetVec.z - current.z) <= 2.25 && Math.abs(targetVec.y - current.y) <= 1.5;
}

async function moveIntoDigRange(bot, block, writeState, preferredStandPoint = null) {
  const approachPoints = listDigApproachPoints(bot, block);

  if (bot.canDigBlock(block)) {
    return true;
  }

  if (preferredStandPoint && isViableStandPosition(bot, new Vec3(preferredStandPoint.x, preferredStandPoint.y, preferredStandPoint.z))) {
    const preferredVec = new Vec3(preferredStandPoint.x, preferredStandPoint.y, preferredStandPoint.z);
    const preferredDistance = bot.entity.position.distanceTo(preferredVec);
    const preferredTimeout = Math.min(9000, Math.max(3500, Math.round(preferredDistance * 800)));
    const reachedPreferred = await moveToExactStandPoint(bot, preferredVec, writeState, preferredTimeout);
    if (reachedPreferred && bot.canDigBlock(block)) {
      return true;
    }
  }

  const adjacentGoalTimeout = Math.min(12000, Math.max(4000, Math.round(bot.entity.position.distanceTo(block.position) * 900)));
  const reachedAdjacent = await navigateToGoal(
    bot,
    new goals.GoalGetToBlock(block.position.x, block.position.y, block.position.z),
    adjacentGoalTimeout
  );
  await writeState();
  if (reachedAdjacent && bot.canDigBlock(block)) {
    return true;
  }

  if (approachPoints.length === 0) {
    const reached = await moveToExactStandPoint(bot, block.position, writeState, 3000);
    return reached && bot.canDigBlock(block);
  }

  for (const point of approachPoints) {
    const pointDistance = bot.entity.position.distanceTo(point);
    const approachTimeout = Math.min(9000, Math.max(3500, Math.round(pointDistance * 800)));
    const reached = await moveToExactStandPoint(bot, point, writeState, approachTimeout);
    if (reached && bot.canDigBlock(block)) {
      return true;
    }
  }

  return false;
}

function listDigApproachPoints(bot, block) {
  const baseApproachPoints = [
    block.position.offset(1, 0, 0),
    block.position.offset(-1, 0, 0),
    block.position.offset(0, 0, 1),
    block.position.offset(0, 0, -1),
    block.position.offset(1, 1, 0),
    block.position.offset(-1, 1, 0),
    block.position.offset(0, 1, 1),
    block.position.offset(0, 1, -1),
    block.position.offset(1, -1, 0),
    block.position.offset(-1, -1, 0),
    block.position.offset(0, -1, 1),
    block.position.offset(0, -1, -1)
  ];

  return baseApproachPoints
    .filter((point, index, all) =>
      all.findIndex((candidate) => candidate.x === point.x && candidate.y === point.y && candidate.z === point.z) === index
    )
    .filter((point) => isViableStandPosition(bot, point))
    .sort((left, right) => left.distanceSquared(bot.entity.position) - right.distanceSquared(bot.entity.position));
}

async function devCreativeReposition(bot, destination) {
  throw new Error('Unsafe creative reposition is disabled. Use server console teleport for exact manual placement.');
}

async function placeBlockAt(bot, target, itemName, context = 'building') {
  const existing = bot.blockAt(target);
  if (existing && existing.name !== 'air' && existing.name !== 'cave_air' && existing.name !== 'void_air') {
    return {
      skipped: true,
      name: existing.name,
      position: {
        x: target.x,
        y: target.y,
        z: target.z
      }
    };
  }

  const supportOffsets = [
    new Vec3(0, -1, 0),
    new Vec3(1, 0, 0),
    new Vec3(-1, 0, 0),
    new Vec3(0, 0, 1),
    new Vec3(0, 0, -1),
    new Vec3(0, 1, 0)
  ];

  let supportBlock = null;
  let faceVector = null;
  for (const offset of supportOffsets) {
    const candidatePos = target.plus(offset);
    const candidateBlock = bot.blockAt(candidatePos);
    if (!candidateBlock || candidateBlock.name === 'air' || candidateBlock.name === 'cave_air' || candidateBlock.name === 'void_air') {
      continue;
    }
    supportBlock = candidateBlock;
    faceVector = target.minus(candidatePos);
    break;
  }

  if (!supportBlock || !faceVector) {
    throw new Error(`No support block available to place at ${target.x}, ${target.y}, ${target.z}`);
  }

  const item = bot.inventory.items().find((entry) => entry.name === itemName);
  if (!item) {
    throw new Error(`Missing ${itemName} while ${context}.`);
  }

  await bot.equip(item, 'hand');
  await bot.placeBlock(supportBlock, faceVector);

  return {
    name: itemName,
    position: {
      x: target.x,
      y: target.y,
      z: target.z
    }
  };
}

async function waitForGoalOrTimeout(timeoutMs) {
  await Promise.race([
    onceEvent(state.bot, 'goal_reached'),
    onceEvent(state.bot, 'path_update', (result) => result?.status === 'noPath'),
    sleep(timeoutMs)
  ]);
}

async function navigateToGoal(bot, goal, timeoutMs) {
  try {
    await Promise.race([
      bot.pathfinder.goto(goal),
      (async () => {
        await sleep(timeoutMs);
        throw new Error('Movement timeout');
      })()
    ]);
    return true;
  } catch (error) {
    bot.pathfinder.setGoal(null);
    state.latest = {
      ...state.latest,
      lastError: error.message
    };
    return false;
  }
}

async function followGoalUntilReached(bot, target, radius, writeState, timeoutMs) {
  const goal = new goals.GoalNear(target.x, target.y, target.z, radius);
  await clearMovementClutter(bot, writeState);
  const initialDistance = bot.entity.position.distanceTo(new Vec3(target.x, target.y, target.z));
  const initialVerticalDistance = Math.abs(bot.entity.position.y - target.y);
  if (initialDistance <= 10 && initialVerticalDistance <= 2) {
    const directWalkReached = await walkDirectlyToTarget(bot, target, writeState, Math.min(timeoutMs, 3500));
    if (directWalkReached) {
      const distance = bot.entity.position.distanceTo(new Vec3(target.x, target.y, target.z));
      if (distance <= radius + 0.5) {
        return true;
      }
    }
  }

  const directReached = await navigateToGoal(bot, goal, Math.min(timeoutMs, 6000));
  if (directReached) {
    const distance = bot.entity.position.distanceTo(new Vec3(target.x, target.y, target.z));
    if (distance <= radius + 0.5) {
      return true;
    }
  }

  const deadline = Date.now() + timeoutMs;
  bot.pathfinder.setGoal(goal, true);
  let lastProgressAt = Date.now();
  let lastPosition = bot.entity.position.clone();

  try {
    while (Date.now() < deadline) {
      const distance = bot.entity.position.distanceTo(new Vec3(target.x, target.y, target.z));
      if (distance <= radius + 0.5) {
        return true;
      }
      if (bot.entity.position.distanceTo(lastPosition) > 0.35) {
        lastPosition = bot.entity.position.clone();
        lastProgressAt = Date.now();
      } else if (Date.now() - lastProgressAt > 1500) {
        await attemptUnstickNudge(bot, target, writeState);
        lastPosition = bot.entity.position.clone();
        lastProgressAt = Date.now();
      }
      await sleep(250);
      await writeState();
    }
    return false;
  } finally {
    bot.pathfinder.setGoal(null);
  }
}

async function followXZGoalUntilReached(bot, target, radius, writeState, timeoutMs) {
  const goal = new goals.GoalNearXZ(target.x, target.z, radius);
  await clearMovementClutter(bot, writeState);
  const directReached = await navigateToGoal(bot, goal, Math.min(timeoutMs, 6000));
  if (directReached) {
    const dx = bot.entity.position.x - target.x;
    const dz = bot.entity.position.z - target.z;
    if ((dx * dx + dz * dz) <= (radius + 0.5) * (radius + 0.5)) {
      return true;
    }
  }

  const deadline = Date.now() + timeoutMs;
  bot.pathfinder.setGoal(goal, true);
  let lastProgressAt = Date.now();
  let lastPosition = bot.entity.position.clone();

  try {
    while (Date.now() < deadline) {
      const dx = bot.entity.position.x - target.x;
      const dz = bot.entity.position.z - target.z;
      if ((dx * dx + dz * dz) <= (radius + 0.5) * (radius + 0.5)) {
        return true;
      }
      if (bot.entity.position.distanceTo(lastPosition) > 0.35) {
        lastPosition = bot.entity.position.clone();
        lastProgressAt = Date.now();
      } else if (Date.now() - lastProgressAt > 1500) {
        await attemptUnstickNudge(bot, target, writeState);
        lastPosition = bot.entity.position.clone();
        lastProgressAt = Date.now();
      }
      await sleep(250);
      await writeState();
    }
    return false;
  } finally {
    bot.pathfinder.setGoal(null);
  }
}

async function moveToExactStandPoint(bot, point, writeState, timeoutMs = 4000) {
  const goal = new goals.GoalBlock(point.x, point.y, point.z);
  const targetCenter = new Vec3(point.x + 0.5, point.y, point.z + 0.5);
  const startDistance = bot.entity.position.distanceTo(targetCenter);
  await clearMovementClutter(bot, writeState);
  const startVerticalDistance = Math.abs(bot.entity.position.y - point.y);
  if (startDistance <= 10 && startVerticalDistance <= 2) {
    const directWalkReached = await walkDirectlyToTarget(bot, point, writeState, Math.min(timeoutMs, 3500));
    const directFeet = bot.entity?.position?.floored?.();
    if (directWalkReached && directFeet && directFeet.x === point.x && directFeet.y === point.y && directFeet.z === point.z) {
      return true;
    }
  }

  const directReached = await navigateToGoal(bot, goal, Math.min(timeoutMs, 5000));
  const directFeet = bot.entity?.position?.floored?.();
  if (directReached && directFeet && directFeet.x === point.x && directFeet.y === point.y && directFeet.z === point.z) {
    return true;
  }

  const deadline = Date.now() + timeoutMs;
  let lastProgressAt = Date.now();
  let lastDistance = startDistance;

  bot.pathfinder.setGoal(goal, false);
  try {
    while (Date.now() < deadline) {
      const current = bot.entity?.position;
      if (!current) {
        return false;
      }

      const feet = current.floored();
      if (feet.x === point.x && feet.y === point.y && feet.z === point.z) {
        return true;
      }

      const distance = current.distanceTo(targetCenter);
      if (distance + 0.2 < lastDistance) {
        lastDistance = distance;
        lastProgressAt = Date.now();
      } else if (Date.now() - lastProgressAt > 1800) {
        return false;
      }

      if (distance > Math.max(10, startDistance + 4)) {
        return false;
      }

      await sleep(200);
      await writeState();
    }
    return false;
  } finally {
    bot.pathfinder.setGoal(null);
  }
}

async function attemptUnstickNudge(bot, target, writeState) {
  bot.pathfinder.setGoal(null);
  await bot.lookAt(new Vec3(target.x, bot.entity.position.y + 1, target.z), true);
  bot.setControlState('forward', true);
  bot.setControlState('jump', true);
  bot.setControlState('sprint', true);
  bot.setControlState('right', true);
  await sleep(400);
  bot.setControlState('right', false);
  bot.setControlState('left', true);
  await sleep(400);
  bot.clearControlStates();
  await writeState();
}

function onceEvent(emitter, eventName, predicate = null) {
  return new Promise((resolve) => {
    const handler = (...args) => {
      if (predicate && !predicate(...args)) {
        return;
      }
      emitter.off(eventName, handler);
      resolve(args);
    };
    emitter.on(eventName, handler);
  });
}
