const API_BASE_URL = process.env.MINECRAFT_COCKPIT_API_URL ?? 'http://127.0.0.1:5101';

type Options = {
  sessionId: string;
  player: string;
  source: string;
  count: number;
  intervalMs: number;
};

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const start = Date.now();
  let position = { x: 22, y: 64, z: 128 };
  let yaw = 180;
  let pitch = 6;

  for (let index = 0; index < options.count; index += 1) {
    const controls = nextControls(index);
    position = advancePosition(position, controls);
    yaw += controls.left ? -6 : controls.right ? 6 : 0;
    pitch = clamp(pitch + (index % 5 === 0 ? -1 : index % 7 === 0 ? 1 : 0), -85, 85);
    const createdAt = new Date(start + index * options.intervalMs).toISOString();

    const payload = {
      sessionId: options.sessionId,
      source: options.source,
      player: options.player,
      events: [
        {
          kind: 'player_tick',
          tick: index,
          sequence: index,
          createdAt,
          tags: ['demo', 'client-recorder'],
          controls,
          camera: {
            yaw,
            pitch,
            fov: 70,
          },
          hud: {
            health: 20,
            food: 18,
            oxygen: 20,
            selectedHotbarSlot: index % 9,
          },
          movement: {
            onGround: true,
            sprinting: Boolean(controls.sprint),
            sneaking: Boolean(controls.sneak),
            jumping: Boolean(controls.jump),
            inWater: false,
          },
          inventory: [
            { slot: 0, name: 'oak_log', count: 14 },
            { slot: 1, name: 'bread', count: 6 },
            { slot: 2, name: 'cobblestone', count: 21 },
          ],
          hotbar: [
            { slot: 0, name: 'stone_axe', count: 1 },
            { slot: 1, name: 'oak_log', count: 14 },
            { slot: 2, name: 'bread', count: 6 },
          ],
          recorder: {
            kind: 'demo-sender',
            version: '0.1.0',
            client: 'codex-local',
            platform: process.platform,
          },
          playerState: {
            position,
            velocity: {
              x: controls.left ? -0.1 : controls.right ? 0.1 : 0,
              y: controls.jump ? 0.42 : 0,
              z: controls.forward ? 0.14 : controls.back ? -0.12 : 0,
            },
          },
          worldState: {
            dimension: 'overworld',
            biome: 'plains',
          },
          action: {
            type: controls.jump ? 'traverse' : controls.forward ? 'walk' : 'pause',
          },
          notes: index % 8 === 0 ? 'Demonstration waypoint sample' : null,
        },
      ],
    };

    const response = await fetch(`${API_BASE_URL}/api/v1/minecraft/telemetry/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Recorder demo post failed (${response.status}): ${text}`);
    }

    const result = await response.json();
    console.log(
      JSON.stringify(
        {
          posted: index + 1,
          sessionId: options.sessionId,
          position,
          controls,
          result: result.latestEvent?.id ?? null,
        },
        null,
        2,
      ),
    );

    if (index < options.count - 1) {
      await Bun.sleep(options.intervalMs);
    }
  }
}

function parseArgs(args: string[]): Options {
  const options: Options = {
    sessionId: `demo-${Date.now()}`,
    player: 'mwoodward',
    source: 'local-demo-recorder',
    count: 18,
    intervalMs: 450,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const next = args[index + 1];
    if (arg === '--session' && next) {
      options.sessionId = next;
      index += 1;
      continue;
    }
    if (arg === '--player' && next) {
      options.player = next;
      index += 1;
      continue;
    }
    if (arg === '--source' && next) {
      options.source = next;
      index += 1;
      continue;
    }
    if (arg === '--count' && next) {
      options.count = Math.max(1, Number(next) || options.count);
      index += 1;
      continue;
    }
    if (arg === '--interval' && next) {
      options.intervalMs = Math.max(50, Number(next) || options.intervalMs);
      index += 1;
      continue;
    }
  }

  return options;
}

function nextControls(index: number) {
  return {
    forward: index % 5 !== 4,
    back: false,
    left: index % 9 === 2 || index % 9 === 3,
    right: index % 9 === 6 || index % 9 === 7,
    jump: index % 7 === 0,
    sprint: index % 4 < 2,
    sneak: index % 11 === 10,
  };
}

function advancePosition(
  position: { x: number; y: number; z: number },
  controls: Record<string, boolean>,
) {
  return {
    x: round(position.x + (controls.left ? -0.6 : 0) + (controls.right ? 0.6 : 0)),
    y: round(position.y + (controls.jump ? 0.1 : 0)),
    z: round(position.z + (controls.forward ? 0.9 : 0) - (controls.back ? 0.7 : 0)),
  };
}

function round(value: number) {
  return Number(value.toFixed(2));
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
