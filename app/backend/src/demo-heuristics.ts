import fs from 'node:fs/promises';
import path from 'node:path';

import type { getPaths } from '../../../minecraft-cli/src/runtime-paths.js';
import { readTelemetrySession } from './telemetry';

type RuntimePaths = ReturnType<typeof getPaths>;

type TelemetryEvent = {
  createdAt?: string;
  sequence?: number | null;
  controls?: Record<string, boolean> | null;
  camera?: Record<string, unknown> | null;
  movement?: Record<string, unknown> | null;
  playerState?: Record<string, unknown> | null;
};

type DerivedDemoHeuristics = {
  generatedAt: string;
  sourceSessionIds: string[];
  sessionCount: number;
  movement: {
    sampleCount: number;
    meanStepDistance: number;
    sprintRate: number;
    jumpWhileMovingRate: number;
    preferredPatrolRadius: number;
    idleToleranceMs: number;
    maxSafeDropHint: number;
  };
  exploration: {
    dominantControls: string[];
    yawSweep: 'clockwise' | 'counterclockwise' | 'mixed' | 'unknown';
    meanYawDelta: number;
    sampleCount: number;
  };
  notes: string[];
};

const DEFAULT_HEURISTICS: DerivedDemoHeuristics = {
  generatedAt: new Date(0).toISOString(),
  sourceSessionIds: [],
  sessionCount: 0,
  movement: {
    sampleCount: 0,
    meanStepDistance: 0,
    sprintRate: 0,
    jumpWhileMovingRate: 0,
    preferredPatrolRadius: 6,
    idleToleranceMs: 2500,
    maxSafeDropHint: 1,
  },
  exploration: {
    dominantControls: [],
    yawSweep: 'unknown',
    meanYawDelta: 0,
    sampleCount: 0,
  },
  notes: ['No recorder-derived heuristics yet.'],
};

export async function deriveLatestDemoHeuristics(paths: RuntimePaths, limit = 3) {
  const telemetryOverviewPath = getDemoHeuristicsPath(paths);
  const sessions = await listRecentSessionIds(paths, limit);
  const heuristics = await deriveDemoHeuristicsFromSessions(paths, sessions);
  await fs.mkdir(path.dirname(telemetryOverviewPath), { recursive: true, mode: 0o700 });
  await fs.writeFile(telemetryOverviewPath, `${JSON.stringify(heuristics, null, 2)}\n`);
  return {
    ok: true,
    heuristics,
    path: telemetryOverviewPath,
  };
}

export async function readLatestDemoHeuristics(paths: RuntimePaths) {
  try {
    const raw = await fs.readFile(getDemoHeuristicsPath(paths), 'utf8');
    return {
      ok: true,
      heuristics: JSON.parse(raw) as DerivedDemoHeuristics,
      path: getDemoHeuristicsPath(paths),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        ok: true,
        heuristics: DEFAULT_HEURISTICS,
        path: getDemoHeuristicsPath(paths),
      };
    }
    throw error;
  }
}

export function getDemoHeuristicsPath(paths: RuntimePaths) {
  return path.join(paths.runtimeDir, 'telemetry', 'heuristics', 'latest.json');
}

async function listRecentSessionIds(paths: RuntimePaths, limit: number) {
  const sessionsDir = path.join(paths.runtimeDir, 'telemetry', 'sessions');
  const entries = await fs.readdir(sessionsDir, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.summary.json'))
    .sort((left, right) => right.name.localeCompare(left.name))
    .slice(0, Math.max(1, limit))
    .map((entry) => entry.name.replace(/\.summary\.json$/, ''));
}

async function deriveDemoHeuristicsFromSessions(paths: RuntimePaths, sessionIds: string[]): Promise<DerivedDemoHeuristics> {
  const sessionEvents: Array<{ sessionId: string; events: TelemetryEvent[] }> = [];
  for (const sessionId of sessionIds) {
    const detail = await readTelemetrySession(paths, sessionId, 400);
    sessionEvents.push({
      sessionId,
      events: (detail.events ?? []) as TelemetryEvent[],
    });
  }

  return deriveDemoHeuristicsFromEventSets(sessionEvents);
}

export function deriveDemoHeuristicsFromEventSets(
  sessions: Array<{ sessionId: string; events: TelemetryEvent[] }>
): DerivedDemoHeuristics {
  if (sessions.length === 0) {
    return {
      ...DEFAULT_HEURISTICS,
      generatedAt: new Date().toISOString(),
      notes: ['No telemetry sessions were available to analyze yet.'],
    };
  }

  const stepDistances: number[] = [];
  const yawDeltas: number[] = [];
  const activeControlCounts = new Map<string, number>();
  let movementSamples = 0;
  let sprintSamples = 0;
  let jumpMovingSamples = 0;
  let idleGapsOverThreshold = 0;
  let eventTransitions = 0;

  for (const session of sessions) {
    const events = session.events;
    let previousPosition: { x: number; y: number; z: number } | null = null;
    let previousYaw: number | null = null;
    let previousCreatedAt: number | null = null;

    for (const event of events) {
      const position = extractPosition(event.playerState);
      const yaw = extractYaw(event.camera);
      const controls = event.controls ?? null;
      const movement = event.movement ?? null;
      const createdAt = Date.parse(event.createdAt ?? '');

      if (Number.isFinite(createdAt) && previousCreatedAt != null) {
        const deltaMs = createdAt - previousCreatedAt;
        if (deltaMs > DEFAULT_HEURISTICS.movement.idleToleranceMs) {
          idleGapsOverThreshold += 1;
        }
        eventTransitions += 1;
      }
      if (Number.isFinite(createdAt)) {
        previousCreatedAt = createdAt;
      }

      if (position && previousPosition) {
        stepDistances.push(Math.hypot(position.x - previousPosition.x, position.z - previousPosition.z));
      }
      if (position) {
        previousPosition = position;
      }

      if (typeof yaw === 'number' && typeof previousYaw === 'number') {
        yawDeltas.push(normalizeAngleDelta(yaw - previousYaw));
      }
      if (typeof yaw === 'number') {
        previousYaw = yaw;
      }

      if (controls) {
        for (const [name, active] of Object.entries(controls)) {
          if (active) {
            activeControlCounts.set(name, (activeControlCounts.get(name) ?? 0) + 1);
          }
        }
      }

      const movingForward = Boolean(controls?.forward || controls?.left || controls?.right || controls?.back);
      if (movement) {
        movementSamples += 1;
        if (movement.sprinting) {
          sprintSamples += 1;
        }
        if (movingForward && movement.jumping) {
          jumpMovingSamples += 1;
        }
      }
    }
  }

  const meanStepDistance = average(stepDistances);
  const meanYawDelta = average(yawDeltas.map((value) => Math.abs(value)));
  const signedYawMean = average(yawDeltas);
  const preferredPatrolRadius = clampNumber(
    meanStepDistance > 0 ? Math.round(meanStepDistance * 24) : DEFAULT_HEURISTICS.movement.preferredPatrolRadius,
    4,
    10,
  );
  const dominantControls = [...activeControlCounts.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 4)
    .map(([name]) => name);
  const sprintRate = movementSamples > 0 ? sprintSamples / movementSamples : 0;
  const jumpWhileMovingRate = movementSamples > 0 ? jumpMovingSamples / movementSamples : 0;
  const idleToleranceMs = clampNumber(
    eventTransitions > 0
      ? Math.round(DEFAULT_HEURISTICS.movement.idleToleranceMs + idleGapsOverThreshold * 150)
      : DEFAULT_HEURISTICS.movement.idleToleranceMs,
    1500,
    4000,
  );

  return {
    generatedAt: new Date().toISOString(),
    sourceSessionIds: sessions.map((session) => session.sessionId),
    sessionCount: sessions.length,
    movement: {
      sampleCount: movementSamples,
      meanStepDistance: roundNumber(meanStepDistance),
      sprintRate: roundNumber(sprintRate),
      jumpWhileMovingRate: roundNumber(jumpWhileMovingRate),
      preferredPatrolRadius,
      idleToleranceMs,
      maxSafeDropHint: 1,
    },
    exploration: {
      dominantControls,
      yawSweep:
        yawDeltas.length === 0
          ? 'unknown'
          : signedYawMean > 1
            ? 'clockwise'
            : signedYawMean < -1
              ? 'counterclockwise'
              : 'mixed',
      meanYawDelta: roundNumber(meanYawDelta),
      sampleCount: yawDeltas.length,
    },
    notes: buildHeuristicNotes({
      preferredPatrolRadius,
      sprintRate,
      jumpWhileMovingRate,
      dominantControls,
      yawDeltas,
    }),
  };
}

function buildHeuristicNotes(input: {
  preferredPatrolRadius: number;
  sprintRate: number;
  jumpWhileMovingRate: number;
  dominantControls: string[];
  yawDeltas: number[];
}) {
  const notes = [
    `Prefer short local patrol hops around ${input.preferredPatrolRadius} blocks from anchor/player.`,
  ];
  if (input.sprintRate >= 0.5) {
    notes.push('Player demonstrations frequently sprint while traversing open ground.');
  }
  if (input.jumpWhileMovingRate >= 0.18) {
    notes.push('Player demonstrations often combine forward motion with jumps; preserve jump-friendly patrol behavior.');
  }
  if (input.dominantControls.length > 0) {
    notes.push(`Most active demonstrated controls: ${input.dominantControls.join(', ')}.`);
  }
  if (input.yawDeltas.length > 0) {
    notes.push('Recorder captured enough camera changes to support future sweep/turn heuristics.');
  }
  return notes;
}

function extractPosition(playerState: Record<string, unknown> | null | undefined) {
  const position = isObject(playerState?.position) ? playerState.position : null;
  if (!position) {
    return null;
  }
  const x = normalizeNumber(position.x);
  const y = normalizeNumber(position.y);
  const z = normalizeNumber(position.z);
  if (x == null || y == null || z == null) {
    return null;
  }
  return { x, y, z };
}

function extractYaw(camera: Record<string, unknown> | null | undefined) {
  return normalizeNumber(camera?.yaw);
}

function normalizeAngleDelta(value: number) {
  let normalized = value;
  while (normalized > 180) normalized -= 360;
  while (normalized < -180) normalized += 360;
  return normalized;
}

function average(values: number[]) {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function roundNumber(value: number) {
  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0;
}

function clampNumber(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function normalizeNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
