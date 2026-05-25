import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { runCli } from '../src/cli.js';

test('help text shows minecraft command surface', async () => {
  const stdout = createStream();
  const stderr = createStream();

  const code = await runCli([], { stdout, stderr });

  assert.equal(code, 0);
  assert.match(stdout.value, /minecraft server start/);
  assert.match(stdout.value, /minecraft bot say/);
  assert.match(stdout.value, /minecraft bot posture/);
  assert.equal(stderr.value, '');
});

test('config path returns config location and defaults', async () => {
  const stdout = createStream();
  const stderr = createStream();

  const code = await runCli(['config', 'path'], {
    env: { HOME: '/tmp/minecraft-cli-config-home' },
    stdout,
    stderr
  });

  assert.equal(code, 0);
  const payload = JSON.parse(stdout.value);
  assert.match(payload.configPath, /minecraft-cli\/config\.json$/);
  assert.match(payload.configPath, /\.runtime/);
  assert.equal(payload.defaults.host, '127.0.0.1');
});

test('doctor reports local jar and offline status', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minecraft-cli-home-'));
  const workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minecraft-cli-workspace-'));
  await fs.mkdir(path.join(workspaceDir, 'server'), { recursive: true });
  await fs.writeFile(path.join(workspaceDir, 'server', 'paperclip.jar'), 'jar');

  const stdout = createStream();
  const stderr = createStream();

  const code = await runCli(['doctor'], {
    env: {
      HOME: homeDir,
      MINECRAFT_WORKSPACE_PATH: workspaceDir
    },
    stdout,
    stderr
  });

  assert.equal(code, 0);
  const payload = JSON.parse(stdout.value);
  assert.equal(payload.serverJarPresent, true);
  assert.equal(payload.serverRunning, false);
  assert.equal(payload.botRunning, false);
});

test('bot summary combines bot state with autonomy status and recent memory', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minecraft-cli-home-'));
  const workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minecraft-cli-workspace-'));
  const runtimeDir = path.join(workspaceDir, '.runtime', 'minecraft-cli', 'runtime');
  const autonomyCliPath = path.join(workspaceDir, 'autonomy', 'src', 'cli.ts');

  await fs.mkdir(path.dirname(autonomyCliPath), { recursive: true });
  await fs.writeFile(autonomyCliPath, '// stub autonomy cli');
  await fs.mkdir(runtimeDir, { recursive: true });
  await fs.writeFile(
    path.join(runtimeDir, 'bot.state.json'),
    `${JSON.stringify({
      connected: true,
      currentAction: { type: 'follow', player: 'mwoodward' },
      bot: {
        health: 20,
        food: 18,
        position: { x: 12, y: 64, z: -8 },
        heldItem: 'stone_pickaxe'
      },
      players: [{ username: 'mwoodward' }],
      world: {
        dimension: 'overworld',
        nearbyHostiles: ['zombie'],
        nearbyResources: ['oak_log', 'stone', 'wheat']
      }
    }, null, 2)}\n`
  );

  const stdout = createStream();
  const stderr = createStream();
  const spawnImpl = createSpawnMock((command, args) => {
    assert.equal(command, 'bun');
    if (args.slice(-3).join(' ') === 'bot autonomy status') {
      return {
        stdout: JSON.stringify({
          config: { mainPlayer: 'mwoodward', plannerIntervalSeconds: 30 },
          autonomy: {
            running: true,
            lastDecisionAt: '2026-05-24T12:00:00.000Z',
            lastPlannerAt: '2026-05-24T12:00:00.000Z',
            lastSummary: 'Following player and staying ready for night.'
          }
        })
      };
    }

    if (args.slice(-3).join(' ') === 'bot memory recent') {
      return {
        stdout: JSON.stringify([
          {
            id: 'evt-1',
            ts: '2026-05-24T12:00:05.000Z',
            type: 'action_completed',
            detail: { command: 'goal set' }
          }
        ])
      };
    }

    if (args.slice(-3).join(' ') === 'bot posture status') {
      return {
        stdout: JSON.stringify({
          ok: true,
          posture: {
            posture: 'guarded',
            currentMode: 'defend',
            hostileCount: 1,
            hostiles: ['zombie'],
            hostileThreatLevel: 3,
            playerThreatProximity: 2,
            botHealth: 20,
            botHunger: 18,
            botArmor: 5,
            hasBaseAnchor: true,
            hasSafeShelter: true,
            summary: 'Guarded posture: 1 nearby hostile with threat level 3.'
          }
        })
      };
    }

    if (args.slice(-3).join(' ') === 'bot town status') {
      return {
        stdout: JSON.stringify({
          ok: true,
          town: {
            activeProject: {
              projectId: 'project-brief-1',
              briefId: 'brief-1',
              structureType: 'watchtower',
              sourceTitle: 'Coastal Keep',
              status: 'building',
              site: { x: 24, y: 65, z: -12 },
              currentPhase: {
                id: 'foundation',
                label: 'Foundation',
                goal: 'Level the tower footprint.'
              },
              completedPhases: [],
              remainingPhases: ['foundation', 'roofline'],
              createdAt: '2026-05-24T12:00:00.000Z',
              updatedAt: '2026-05-24T12:05:00.000Z'
            },
            pendingBrief: {
              briefId: 'brief-2',
              structureType: 'market_stall',
              sourceTitle: 'Village Square',
              riskTier: 'noncritical',
              approvalStatus: 'auto-approved',
              translatedAt: '2026-05-24T12:06:00.000Z',
              phaseCount: 3,
              phases: ['Footprint', 'Canopy', 'Storage'],
              confidence: 0.86,
              pending: true,
              queued: false
            },
            nextQueuedBrief: {
              briefId: 'brief-2',
              structureType: 'market_stall',
              sourceTitle: 'Village Square',
              riskTier: 'noncritical',
              approvalStatus: 'auto-approved',
              translatedAt: '2026-05-24T12:06:00.000Z',
              phaseCount: 3,
              phases: ['Footprint', 'Canopy', 'Storage'],
              confidence: 0.86,
              pending: true,
              queued: false
            },
            currentWork: {
              kind: 'active-project',
              briefId: 'brief-1',
              structureType: 'watchtower',
              sourceTitle: 'Coastal Keep',
              status: 'building',
              phaseId: 'foundation',
              phaseLabel: 'Foundation',
              goal: 'Level the tower footprint.'
            },
            nextWork: {
              kind: 'pending-brief',
              briefId: 'brief-2',
              structureType: 'market_stall',
              sourceTitle: 'Village Square',
              status: 'pending',
              phaseId: null,
              phaseLabel: 'Footprint',
              goal: null
            },
            queueLength: 1,
            translatedBriefCount: 2,
            builtBriefCount: 0,
            summary: 'Active watchtower project with 1 additional queued brief.'
          }
        })
      };
    }

    throw new Error(`Unexpected spawn: ${command} ${args.join(' ')}`);
  });

  const code = await runCli(['bot', 'summary'], {
    env: {
      HOME: homeDir,
      MINECRAFT_WORKSPACE_PATH: workspaceDir
    },
    stdout,
    stderr,
    spawnImpl
  });

  assert.equal(code, 0);
  const payload = JSON.parse(stdout.value);
  assert.equal(payload.ok, true);
  assert.equal(payload.bot.connected, true);
  assert.deepEqual(payload.bot.position, { x: 12, y: 64, z: -8 });
  assert.equal(payload.bot.health, 20);
  assert.equal(payload.bot.food, 18);
  assert.equal(payload.bot.heldItem, 'stone_pickaxe');
  assert.deepEqual(payload.bot.players, ['mwoodward']);
  assert.equal(payload.autonomy.available, true);
  assert.equal(payload.autonomy.running, true);
  assert.equal(payload.posture.available, true);
  assert.equal(payload.posture.posture, 'guarded');
  assert.equal(payload.civic.available, true);
  assert.equal(payload.civic.currentWork.structureType, 'watchtower');
  assert.equal(payload.civic.nextWork.structureType, 'market_stall');
  assert.equal(payload.memory.available, true);
  assert.equal(payload.memory.latestEvent.type, 'action_completed');
  assert.deepEqual(payload.warnings, []);
  assert.equal(stderr.value, '');
});

test('bot posture reports guarded threat state through autonomy bridge', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minecraft-cli-home-'));
  const workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minecraft-cli-workspace-'));
  const autonomyCliPath = path.join(workspaceDir, 'autonomy', 'src', 'cli.ts');

  await fs.mkdir(path.dirname(autonomyCliPath), { recursive: true });
  await fs.writeFile(autonomyCliPath, '// stub autonomy cli');

  const stdout = createStream();
  const stderr = createStream();
  const spawnImpl = createSpawnMock((_command, args) => {
    assert.equal(args.slice(-3).join(' '), 'bot posture status');
    return {
      stdout: JSON.stringify({
        ok: true,
        posture: {
          posture: 'guarded',
          currentMode: 'defend',
          hostileCount: 2,
          hostiles: ['zombie', 'skeleton'],
          hostileThreatLevel: 4,
          playerThreatProximity: 3,
          botHealth: 16,
          botHunger: 14,
          botArmor: 2,
          hasBaseAnchor: true,
          hasSafeShelter: false,
          summary: 'Guarded posture: 2 nearby hostiles with threat level 4.'
        }
      })
    };
  });

  const code = await runCli(['bot', 'posture'], {
    env: {
      HOME: homeDir,
      MINECRAFT_WORKSPACE_PATH: workspaceDir
    },
    stdout,
    stderr,
    spawnImpl
  });

  assert.equal(code, 0);
  const payload = JSON.parse(stdout.value);
  assert.equal(payload.ok, true);
  assert.equal(payload.available, true);
  assert.equal(payload.posture.posture, 'guarded');
  assert.equal(payload.posture.hostileCount, 2);
  assert.deepEqual(payload.posture.hostiles, ['zombie', 'skeleton']);
  assert.equal(stderr.value, '');
});

test('bot memory latest fails gracefully when autonomy memory bridge is unavailable', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minecraft-cli-home-'));
  const workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minecraft-cli-workspace-'));
  const autonomyCliPath = path.join(workspaceDir, 'autonomy', 'src', 'cli.ts');

  await fs.mkdir(path.dirname(autonomyCliPath), { recursive: true });
  await fs.writeFile(autonomyCliPath, '// stub autonomy cli');

  const stdout = createStream();
  const stderr = createStream();
  const spawnImpl = createSpawnMock((_command, args) => {
    assert.equal(args.slice(-3).join(' '), 'bot memory recent');
    return {
      code: 1,
      stderr: JSON.stringify({ ok: false, error: 'Unknown command: bot memory recent' })
    };
  });

  const code = await runCli(['bot', 'memory', 'latest'], {
    env: {
      HOME: homeDir,
      MINECRAFT_WORKSPACE_PATH: workspaceDir
    },
    stdout,
    stderr,
    spawnImpl
  });

  assert.equal(code, 0);
  const payload = JSON.parse(stdout.value);
  assert.equal(payload.ok, false);
  assert.equal(payload.available, false);
  assert.equal(payload.event, null);
  assert.match(payload.error, /Unknown command/);
  assert.equal(stderr.value, '');
});

test('bot town status reports active project and queued briefs through autonomy bridge', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minecraft-cli-home-'));
  const workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minecraft-cli-workspace-'));
  const autonomyCliPath = path.join(workspaceDir, 'autonomy', 'src', 'cli.ts');

  await fs.mkdir(path.dirname(autonomyCliPath), { recursive: true });
  await fs.writeFile(autonomyCliPath, '// stub autonomy cli');

  const stdout = createStream();
  const stderr = createStream();
  const spawnImpl = createSpawnMock((_command, args) => {
    assert.equal(args.slice(-3).join(' '), 'bot town status');
    return {
      stdout: JSON.stringify({
        ok: true,
        town: {
          activeProject: {
            projectId: 'project-brief-1',
            briefId: 'brief-1',
            structureType: 'watchtower',
            sourceTitle: 'Coastal Keep',
            status: 'building',
            site: { x: 24, y: 65, z: -12 },
            currentPhase: {
              id: 'foundation',
              label: 'Foundation',
              goal: 'Level the tower footprint.'
            },
            completedPhases: [],
            remainingPhases: ['foundation', 'roofline'],
            createdAt: '2026-05-24T12:00:00.000Z',
            updatedAt: '2026-05-24T12:05:00.000Z'
          },
          pendingBrief: {
            briefId: 'brief-2',
            structureType: 'market_stall',
            sourceTitle: 'Village Square',
            riskTier: 'noncritical',
            approvalStatus: 'auto-approved',
            translatedAt: '2026-05-24T12:06:00.000Z',
            phaseCount: 3,
            phases: ['Footprint', 'Canopy', 'Storage'],
            confidence: 0.86,
            pending: true,
            queued: false
          },
          nextQueuedBrief: {
            briefId: 'brief-2',
            structureType: 'market_stall',
            sourceTitle: 'Village Square',
            riskTier: 'noncritical',
            approvalStatus: 'auto-approved',
            translatedAt: '2026-05-24T12:06:00.000Z',
            phaseCount: 3,
            phases: ['Footprint', 'Canopy', 'Storage'],
            confidence: 0.86,
            pending: true,
            queued: false
          },
          currentWork: {
            kind: 'active-project',
            briefId: 'brief-1',
            structureType: 'watchtower',
            sourceTitle: 'Coastal Keep',
            status: 'building',
            phaseId: 'foundation',
            phaseLabel: 'Foundation',
            goal: 'Level the tower footprint.'
          },
          nextWork: {
            kind: 'pending-brief',
            briefId: 'brief-2',
            structureType: 'market_stall',
            sourceTitle: 'Village Square',
            status: 'pending',
            phaseId: null,
            phaseLabel: 'Footprint',
            goal: null
          },
          queueLength: 1,
          translatedBriefCount: 2,
          builtBriefCount: 0,
          summary: 'Active watchtower project with 1 additional queued brief.'
        }
      })
    };
  });

  const code = await runCli(['bot', 'town', 'status'], {
    env: {
      HOME: homeDir,
      MINECRAFT_WORKSPACE_PATH: workspaceDir
    },
    stdout,
    stderr,
    spawnImpl
  });

  assert.equal(code, 0);
  const payload = JSON.parse(stdout.value);
  assert.equal(payload.ok, true);
  assert.equal(payload.available, true);
  assert.equal(payload.town.activeProject.structureType, 'watchtower');
  assert.equal(payload.town.currentWork.phaseLabel, 'Foundation');
  assert.equal(payload.town.nextWork.structureType, 'market_stall');
  assert.equal(payload.town.queueLength, 1);
  assert.equal(payload.town.pendingBrief.briefId, 'brief-2');
  assert.equal(stderr.value, '');
});

test('bot town queue fails gracefully when autonomy bridge is unavailable', async () => {
  const homeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minecraft-cli-home-'));
  const workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minecraft-cli-workspace-'));
  const autonomyCliPath = path.join(workspaceDir, 'autonomy', 'src', 'cli.ts');

  await fs.mkdir(path.dirname(autonomyCliPath), { recursive: true });
  await fs.writeFile(autonomyCliPath, '// stub autonomy cli');

  const stdout = createStream();
  const stderr = createStream();
  const spawnImpl = createSpawnMock((_command, args) => {
    assert.equal(args.slice(-3).join(' '), 'bot town queue');
    return {
      code: 1,
      stderr: JSON.stringify({ ok: false, error: 'Unknown command: bot town queue' })
    };
  });

  const code = await runCli(['bot', 'town', 'queue'], {
    env: {
      HOME: homeDir,
      MINECRAFT_WORKSPACE_PATH: workspaceDir
    },
    stdout,
    stderr,
    spawnImpl
  });

  assert.equal(code, 0);
  const payload = JSON.parse(stdout.value);
  assert.equal(payload.ok, false);
  assert.equal(payload.available, false);
  assert.equal(payload.town.empty, true);
  assert.deepEqual(payload.town.entries, []);
  assert.match(payload.error, /Unknown command/);
  assert.equal(stderr.value, '');
});

function createStream() {
  return {
    value: '',
    write(chunk) {
      this.value += String(chunk);
    }
  };
}

function createSpawnMock(resolver) {
  return (command, args) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();

    process.nextTick(() => {
      try {
        const result = resolver(command, args) || {};
        if (result.stdout) {
          child.stdout.write(result.stdout);
        }
        if (result.stderr) {
          child.stderr.write(result.stderr);
        }
        child.stdout.end();
        child.stderr.end();
        child.emit('exit', result.code ?? 0);
      } catch (error) {
        child.stderr.write(JSON.stringify({ ok: false, error: error.message }));
        child.stdout.end();
        child.stderr.end();
        child.emit('exit', 1);
      }
    });

    return child;
  };
}
