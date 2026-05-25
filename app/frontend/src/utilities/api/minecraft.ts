const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';

export type MinecraftOverview = {
  ok: boolean;
  runtime: {
    workspacePath: string;
    runtimeDir: string;
    configPath: string;
    host: string;
    port: number;
    botUsername: string;
  };
  server: {
    running: boolean;
    ready?: boolean | null;
    players?: string[];
    motd?: string | null;
  };
  bot: {
    running: boolean;
    connected?: boolean | null;
    ready?: boolean | null;
    currentAction?: { type?: string; [key: string]: unknown } | null;
    position?: { x: number; y: number; z: number } | null;
    health?: number | null;
    food?: number | null;
    controlState?: Record<string, boolean> | null;
    players?: string[];
    updatedAt?: string | null;
    lastChat?: { username?: string; message?: string } | null;
    lastError?: string | null;
  };
  observation: {
    available: boolean;
    error: string | null;
    data: {
      bot?: {
        health?: number | null;
        food?: number | null;
        oxygenLevel?: number | null;
        position?: { x: number; y: number; z: number } | null;
        heldItem?: string | null;
        feetBlock?: string | null;
        headBlock?: string | null;
        belowBlock?: string | null;
        controlState?: Record<string, boolean> | null;
        inventory?: Array<{ name: string; count: number }>;
      };
      players?: Array<{
        username: string;
        position: { x: number; y: number; z: number } | null;
      }>;
      world?: {
        dimension?: string | null;
        timeOfDay?: number | null;
        isDay?: boolean | null;
        nearbyResourceNodes?: Array<{
          resource: string;
          position: { x: number; y: number; z: number };
        }>;
        nearbyHostileEntities?: Array<{
          name: string;
          position: { x: number; y: number; z: number };
          distance: number;
        }>;
        nearbyPassiveEntities?: Array<{
          name: string;
          position: { x: number; y: number; z: number };
          distance: number;
        }>;
        nearbyStructures?: string[];
      };
    } | null;
  };
  autonomy: {
    available: boolean;
    error: string | null;
    data: {
      autonomy?: {
        running?: boolean | null;
        lastDecisionAt?: string | null;
        lastSummary?: string | null;
      };
      config?: {
        mainPlayer?: string | null;
        plannerIntervalSeconds?: number | null;
      };
    } | null;
  };
  posture: {
    available: boolean;
    error: string | null;
    posture?: {
      posture?: string;
      hostileCount?: number;
      summary?: string;
      hasBaseAnchor?: boolean;
      hasSafeShelter?: boolean;
    } | null;
  };
  civic: {
    available: boolean;
    error: string | null;
    town?: {
      summary?: string;
      currentWork?: string | null;
      nextWork?: string | null;
      settlementStage?: string | null;
      queueLength?: number;
    } | null;
  };
  memory: {
    available: boolean;
    error: string | null;
    recentCount: number;
    latestEvent: unknown;
    events: unknown[];
  };
  telemetry: {
    available: boolean;
    telemetryDir: string;
    sessionCount: number;
    totalEventCount: number;
    activeSessionCount: number;
    activeCapture: {
      active: boolean;
      freshnessMs: number | null;
      sessionId: string;
      player: string | null;
      source: string;
      lastEventAt: string;
      lastKind: string;
      lastTick: number | null;
      lastSequence: number | null;
      recorderKind: string | null;
      recorderVersion: string | null;
      controlsActive: string[];
      camera: Record<string, unknown> | null;
      hud: Record<string, unknown> | null;
      movement: Record<string, unknown> | null;
      latestPosition: { x?: number; y?: number; z?: number } | null;
      inventoryDigest: string[];
      hotbarDigest: string[];
      latestEventId: string | null;
    } | null;
    recentSessions: Array<{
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
    }>;
    recentEvents: Array<{
      id: string;
      sessionId: string;
      source: string;
      player?: string | null;
      kind: string;
      tick?: number | null;
      sequence?: number | null;
      createdAt: string;
      controls?: Record<string, boolean> | null;
      camera?: Record<string, unknown> | null;
      hud?: Record<string, unknown> | null;
      movement?: Record<string, unknown> | null;
      inventory?: Array<Record<string, unknown>> | null;
      hotbar?: Array<Record<string, unknown>> | null;
      recorder?: Record<string, unknown> | null;
      notes?: string | null;
      action?: Record<string, unknown> | null;
      playerState?: Record<string, unknown> | null;
      worldState?: Record<string, unknown> | null;
      tags?: string[];
    }>;
  };
  logs: {
    bot: string[];
    server: string[];
  };
  warnings: string[];
};

export type MinecraftTelemetryOverview = MinecraftOverview['telemetry'];

export type MinecraftTelemetrySessionDetail = {
  ok: boolean;
  sessionId: string;
  summary: MinecraftTelemetryOverview['recentSessions'][number] | null;
  events: MinecraftTelemetryOverview['recentEvents'];
};

export type MinecraftCommand =
  | { type: 'say'; message: string }
  | { type: 'follow'; player: string; distance: number }
  | { type: 'goto'; x: number; y: number; z: number }
  | { type: 'gather'; resource: 'wood' | 'stone' | 'food' | 'wool' }
  | { type: 'stop-action' }
  | { type: 'observe' }
  | { type: 'build-shelter' }
  | { type: 'autonomy'; action: 'start' | 'stop' | 'status' | 'tick' }
  | {
      type: 'control-pulse';
      controls: Partial<Record<'forward' | 'back' | 'left' | 'right' | 'jump' | 'sprint' | 'sneak', boolean>>;
      durationMs?: number;
    };

export async function fetchMinecraftOverview(): Promise<MinecraftOverview> {
  const response = await fetch(`${API_BASE_URL}/api/v1/minecraft/overview`);
  if (!response.ok) {
    throw new Error(`Failed to load overview (${response.status})`);
  }
  return response.json();
}

export function getMinecraftStreamUrl() {
  return `${API_BASE_URL}/api/v1/minecraft/stream`;
}

export function getMinecraftWebSocketUrl() {
  const base = API_BASE_URL || window.location.origin;
  const url = new URL('/api/v1/minecraft/ws', base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

export async function fetchMinecraftTelemetry(): Promise<MinecraftTelemetryOverview> {
  const response = await fetch(`${API_BASE_URL}/api/v1/minecraft/telemetry`);
  if (!response.ok) {
    throw new Error(`Failed to load telemetry overview (${response.status})`);
  }
  const payload = await response.json();
  return payload.telemetry;
}

export async function fetchMinecraftTelemetrySession(sessionId: string): Promise<MinecraftTelemetrySessionDetail> {
  const response = await fetch(`${API_BASE_URL}/api/v1/minecraft/telemetry/sessions/${encodeURIComponent(sessionId)}?limit=30`);
  if (!response.ok) {
    throw new Error(`Failed to load telemetry session (${response.status})`);
  }
  return response.json();
}

export async function sendMinecraftCommand(command: MinecraftCommand) {
  const response = await fetch(`${API_BASE_URL}/api/v1/minecraft/command`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  });

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload?.message ?? `Command failed (${response.status})`);
  }
  return payload;
}
