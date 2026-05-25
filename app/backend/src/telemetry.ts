import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

import type { getPaths } from '../../../minecraft-cli/src/runtime-paths.js';

type RuntimePaths = ReturnType<typeof getPaths>;

type TelemetryEventInput = {
  sessionId?: string;
  source?: string;
  player?: string | null;
  kind?: string;
  tick?: number | null;
  sequence?: number | null;
  createdAt?: string;
  controls?: Record<string, boolean> | null;
  camera?: Record<string, unknown> | null;
  hud?: Record<string, unknown> | null;
  movement?: Record<string, unknown> | null;
  inventory?: Array<Record<string, unknown>> | null;
  hotbar?: Array<Record<string, unknown>> | null;
  recorder?: Record<string, unknown> | null;
  playerState?: Record<string, unknown> | null;
  worldState?: Record<string, unknown> | null;
  action?: Record<string, unknown> | null;
  notes?: string | null;
  tags?: string[];
};

type TelemetryEvent = Required<Pick<TelemetryEventInput, 'source' | 'kind'>> &
  Omit<TelemetryEventInput, 'source' | 'kind'> & {
    id: string;
    sessionId: string;
    createdAt: string;
  };

type SessionSummary = {
  sessionId: string;
  source: string;
  player: string | null;
  startedAt: string;
  lastEventAt: string;
  eventCount: number;
  lastKind: string;
  lastTick: number | null;
  lastSequence: number | null;
  tags: string[];
  latestControls: Record<string, boolean> | null;
  latestPosition: { x?: number; y?: number; z?: number } | null;
  latestActionType: string | null;
  latestCamera: Record<string, unknown> | null;
  latestHud: Record<string, unknown> | null;
  latestMovement: Record<string, unknown> | null;
  latestInventoryDigest: string[];
  latestHotbarDigest: string[];
  recorderKind: string | null;
  recorderVersion: string | null;
};

const MAX_RECENT_EVENTS = 20;
const MAX_RECENT_SESSIONS = 8;
const ACTIVE_CAPTURE_WINDOW_MS = 15_000;

export async function ingestTelemetryBatch(
  paths: RuntimePaths,
  payload: {
    sessionId?: string;
    source?: string;
    player?: string | null;
    events?: TelemetryEventInput[];
  },
) {
  const telemetryDir = getTelemetryDir(paths);
  const sessionsDir = path.join(telemetryDir, 'sessions');
  await fs.mkdir(sessionsDir, { recursive: true, mode: 0o700 });

  const fallbackSessionId = normalizeString(payload.sessionId) || crypto.randomUUID();
  const incomingEvents = Array.isArray(payload.events) && payload.events.length > 0 ? payload.events : [{}];
  const summaries = new Map<string, SessionSummary>();
  const persistedEvents: TelemetryEvent[] = [];

  for (const rawEvent of incomingEvents) {
    const event = normalizeTelemetryEvent(rawEvent, {
      defaultSessionId: fallbackSessionId,
      defaultSource: payload.source,
      defaultPlayer: payload.player ?? null,
    });
    const sessionPath = getSessionEventsPath(sessionsDir, event.sessionId);
    await fs.appendFile(sessionPath, `${JSON.stringify(event)}\n`);
    persistedEvents.push(event);

    const existingSummary =
      summaries.get(event.sessionId) ??
      (await readSessionSummary(sessionsDir, event.sessionId)) ??
      createSessionSummary(event);
    const nextSummary = applyEventToSummary(existingSummary, event);
    summaries.set(event.sessionId, nextSummary);
  }

  for (const [sessionId, summary] of summaries.entries()) {
    await fs.writeFile(getSessionSummaryPath(sessionsDir, sessionId), `${JSON.stringify(summary, null, 2)}\n`);
  }

  return {
    ok: true,
    ingested: persistedEvents.length,
    sessionsUpdated: summaries.size,
    sessionIds: Array.from(new Set(persistedEvents.map((event) => event.sessionId))),
    latestEvent: persistedEvents.at(-1) ?? null,
    telemetryDir,
  };
}

export async function getTelemetryOverview(paths: RuntimePaths) {
  const sessionsDir = path.join(getTelemetryDir(paths), 'sessions');
  await fs.mkdir(sessionsDir, { recursive: true, mode: 0o700 });
  const sessionSummaries = await listSessionSummaries(sessionsDir);
  const sortedSessions = sessionSummaries.sort(compareSessionsDesc);
  const recentSessions = sortedSessions.slice(0, MAX_RECENT_SESSIONS);
  const recentEvents = await readRecentEventsAcrossSessions(sessionsDir, recentSessions.map((session) => session.sessionId), MAX_RECENT_EVENTS);

  return {
    available: true,
    telemetryDir: getTelemetryDir(paths),
    sessionCount: sortedSessions.length,
    totalEventCount: sortedSessions.reduce((sum, session) => sum + session.eventCount, 0),
    activeSessionCount: sortedSessions.filter((session) => isSessionActive(session.lastEventAt)).length,
    activeCapture: buildActiveCaptureSummary(sortedSessions[0] ?? null, recentEvents[0] ?? null),
    recentSessions,
    recentEvents,
  };
}

export async function listTelemetrySessions(paths: RuntimePaths, limit = MAX_RECENT_SESSIONS) {
  const sessionsDir = path.join(getTelemetryDir(paths), 'sessions');
  await fs.mkdir(sessionsDir, { recursive: true, mode: 0o700 });
  const summaries = await listSessionSummaries(sessionsDir);
  return {
    ok: true,
    sessions: summaries.sort(compareSessionsDesc).slice(0, Math.max(1, limit)),
  };
}

export async function readTelemetrySession(paths: RuntimePaths, sessionId: string, limit = MAX_RECENT_EVENTS) {
  const sessionsDir = path.join(getTelemetryDir(paths), 'sessions');
  await fs.mkdir(sessionsDir, { recursive: true, mode: 0o700 });
  const summary = await readSessionSummary(sessionsDir, sessionId);
  const events = await readSessionEvents(sessionsDir, sessionId, limit);

  return {
    ok: true,
    sessionId,
    summary,
    events,
  };
}

function getTelemetryDir(paths: RuntimePaths) {
  return path.join(paths.runtimeDir, 'telemetry');
}

function getSessionEventsPath(sessionsDir: string, sessionId: string) {
  return path.join(sessionsDir, `${sessionId}.jsonl`);
}

function getSessionSummaryPath(sessionsDir: string, sessionId: string) {
  return path.join(sessionsDir, `${sessionId}.summary.json`);
}

function normalizeTelemetryEvent(
  event: TelemetryEventInput,
  defaults: { defaultSessionId: string; defaultSource?: string; defaultPlayer: string | null },
): TelemetryEvent {
  return {
    id: crypto.randomUUID(),
    sessionId: normalizeString(event.sessionId) || defaults.defaultSessionId,
    source: normalizeString(event.source) || normalizeString(defaults.defaultSource) || 'unknown',
    player: normalizeString(event.player) || defaults.defaultPlayer,
    kind: normalizeString(event.kind) || 'state',
    tick: normalizeNumber(event.tick),
    sequence: normalizeNumber(event.sequence),
    createdAt: normalizeTimestamp(event.createdAt),
    controls: isObject(event.controls) ? event.controls : null,
    camera: isObject(event.camera) ? event.camera : null,
    hud: isObject(event.hud) ? event.hud : null,
    movement: isObject(event.movement) ? event.movement : null,
    inventory: Array.isArray(event.inventory) ? event.inventory.filter(isObject) : null,
    hotbar: Array.isArray(event.hotbar) ? event.hotbar.filter(isObject) : null,
    recorder: isObject(event.recorder) ? event.recorder : null,
    playerState: isObject(event.playerState) ? event.playerState : null,
    worldState: isObject(event.worldState) ? event.worldState : null,
    action: isObject(event.action) ? event.action : null,
    notes: normalizeString(event.notes) || null,
    tags: Array.isArray(event.tags) ? event.tags.map((tag) => normalizeString(tag)).filter(Boolean) : [],
  };
}

function createSessionSummary(event: TelemetryEvent): SessionSummary {
  return {
    sessionId: event.sessionId,
    source: event.source,
    player: event.player ?? null,
    startedAt: event.createdAt,
    lastEventAt: event.createdAt,
    eventCount: 0,
    lastKind: event.kind,
    lastTick: null,
    lastSequence: null,
    tags: [],
    latestControls: null,
    latestPosition: null,
    latestActionType: null,
    latestCamera: null,
    latestHud: null,
    latestMovement: null,
    latestInventoryDigest: [],
    latestHotbarDigest: [],
    recorderKind: null,
    recorderVersion: null,
  };
}

function applyEventToSummary(summary: SessionSummary, event: TelemetryEvent): SessionSummary {
  const position = extractPosition(event.playerState);
  const actionType = normalizeString(event.action?.type);
  const recorderKind = normalizeString(event.recorder?.kind);
  const recorderVersion = normalizeString(event.recorder?.version);
  return {
    ...summary,
    source: summary.source || event.source,
    player: summary.player || event.player || null,
    lastEventAt: event.createdAt,
    eventCount: summary.eventCount + 1,
    lastKind: event.kind,
    lastTick: event.tick ?? summary.lastTick,
    lastSequence: event.sequence ?? summary.lastSequence,
    tags: Array.from(new Set([...summary.tags, ...event.tags])).slice(0, 12),
    latestControls: event.controls ?? summary.latestControls,
    latestPosition: position ?? summary.latestPosition,
    latestActionType: actionType || summary.latestActionType,
    latestCamera: event.camera ?? summary.latestCamera,
    latestHud: event.hud ?? summary.latestHud,
    latestMovement: event.movement ?? summary.latestMovement,
    latestInventoryDigest: buildInventoryDigest(event.inventory) ?? summary.latestInventoryDigest,
    latestHotbarDigest: buildHotbarDigest(event.hotbar) ?? summary.latestHotbarDigest,
    recorderKind: recorderKind || summary.recorderKind,
    recorderVersion: recorderVersion || summary.recorderVersion,
  };
}

async function listSessionSummaries(sessionsDir: string) {
  const entries = await fs.readdir(sessionsDir, { withFileTypes: true }).catch(() => []);
  const summaryFiles = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.summary.json'));
  const summaries = await Promise.all(
    summaryFiles.map(async (entry) => {
      const raw = await fs.readFile(path.join(sessionsDir, entry.name), 'utf8');
      return JSON.parse(raw) as SessionSummary;
    }),
  );
  return summaries;
}

async function readSessionSummary(sessionsDir: string, sessionId: string) {
  try {
    const raw = await fs.readFile(getSessionSummaryPath(sessionsDir, sessionId), 'utf8');
    return JSON.parse(raw) as SessionSummary;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

async function readSessionEvents(sessionsDir: string, sessionId: string, limit: number) {
  const raw = await fs.readFile(getSessionEventsPath(sessionsDir, sessionId), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return '';
    }
    throw error;
  });

  return raw
    .split('\n')
    .filter(Boolean)
    .slice(-Math.max(1, limit))
    .map((line) => JSON.parse(line) as TelemetryEvent);
}

async function readRecentEventsAcrossSessions(sessionsDir: string, sessionIds: string[], limit: number) {
  const nestedEvents = await Promise.all(sessionIds.map((sessionId) => readSessionEvents(sessionsDir, sessionId, limit)));
  return nestedEvents
    .flat()
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, Math.max(1, limit));
}

function compareSessionsDesc(left: SessionSummary, right: SessionSummary) {
  return right.lastEventAt.localeCompare(left.lastEventAt);
}

function buildActiveCaptureSummary(session: SessionSummary | null, event: TelemetryEvent | null) {
  if (!session) {
    return null;
  }

  const freshnessMs = Date.now() - Date.parse(session.lastEventAt);
  return {
    active: isSessionActive(session.lastEventAt),
    freshnessMs: Number.isFinite(freshnessMs) ? Math.max(0, freshnessMs) : null,
    sessionId: session.sessionId,
    player: session.player,
    source: session.source,
    lastEventAt: session.lastEventAt,
    lastKind: session.lastKind,
    lastTick: session.lastTick,
    lastSequence: session.lastSequence,
    recorderKind: session.recorderKind,
    recorderVersion: session.recorderVersion,
    controlsActive: session.latestControls ? Object.keys(session.latestControls).filter((key) => session.latestControls?.[key]) : [],
    camera: session.latestCamera,
    hud: session.latestHud,
    movement: session.latestMovement,
    latestPosition: session.latestPosition,
    inventoryDigest: session.latestInventoryDigest,
    hotbarDigest: session.latestHotbarDigest,
    latestEventId: event?.id ?? null,
  };
}

function extractPosition(playerState: Record<string, unknown> | null) {
  if (!playerState || !isObject(playerState.position)) {
    return null;
  }

  const position = playerState.position as Record<string, unknown>;
  return {
    x: normalizeNumber(position.x) ?? undefined,
    y: normalizeNumber(position.y) ?? undefined,
    z: normalizeNumber(position.z) ?? undefined,
  };
}

function normalizeString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function normalizeTimestamp(value: unknown) {
  const normalized = normalizeString(value);
  return normalized || new Date().toISOString();
}

function normalizeNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function buildInventoryDigest(items: Array<Record<string, unknown>> | null) {
  if (!items?.length) {
    return null;
  }

  return items
    .map((item) => {
      const name = normalizeString(item.name) || normalizeString(item.item);
      const count = normalizeNumber(item.count);
      return name ? `${name}${count != null ? ` x${count}` : ''}` : '';
    })
    .filter(Boolean)
    .slice(0, 8);
}

function buildHotbarDigest(items: Array<Record<string, unknown>> | null) {
  if (!items?.length) {
    return null;
  }

  return items
    .map((item) => {
      const slot = normalizeNumber(item.slot);
      const name = normalizeString(item.name) || normalizeString(item.item);
      return name ? `${slot != null ? `${slot}: ` : ''}${name}` : '';
    })
    .filter(Boolean)
    .slice(0, 9);
}

function isSessionActive(lastEventAt: string) {
  const timestamp = Date.parse(lastEventAt);
  return Number.isFinite(timestamp) && Date.now() - timestamp <= ACTIVE_CAPTURE_WINDOW_MS;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
