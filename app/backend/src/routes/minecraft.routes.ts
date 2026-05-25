import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { upgradeWebSocket } from 'hono/bun';

import {
  dispatchMinecraftCommand,
  deriveMinecraftDemoHeuristics,
  getMinecraftDemoHeuristics,
  getMinecraftOverview,
  getMinecraftTelemetry,
  getMinecraftTelemetrySession,
  getMinecraftTelemetrySessions,
  ingestMinecraftTelemetry,
} from '../minecraft';

const minecraftRoutes = new OpenAPIHono();

const MinecraftCommandSchema = z
  .object({
    type: z.string(),
  })
  .passthrough()
  .openapi('MinecraftCommand');

const GenericResponseSchema = z.object({
  ok: z.boolean(),
}).passthrough();

const TelemetryIngestSchema = z.object({
  sessionId: z.string().optional(),
  source: z.string().optional(),
  player: z.string().nullable().optional(),
  events: z.array(z.object({}).passthrough()).min(1),
});

minecraftRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/overview',
    summary: 'Get the Minecraft bot cockpit overview',
    tags: ['minecraft'],
    responses: {
      200: {
        description: 'Combined runtime, bot, autonomy, and log overview payload.',
        content: {
          'application/json': {
            schema: GenericResponseSchema,
          },
        },
      },
    },
  }),
  async (c) => c.json(await getMinecraftOverview()),
);

function buildRealtimePayload(overview: Awaited<ReturnType<typeof getMinecraftOverview>>) {
  const playerFocusName =
    overview.autonomy?.data?.config?.mainPlayer ??
    overview.observation?.data?.players?.[0]?.username ??
    null;
  const focusedPlayer =
    overview.observation?.data?.players?.find((player) => player.username === playerFocusName) ??
    overview.observation?.data?.players?.[0] ??
    null;

  return {
    overview,
    gameState: {
      running: overview.server.running,
      dimension: overview.observation?.data?.world?.dimension ?? null,
      timeOfDay: overview.observation?.data?.world?.timeOfDay ?? null,
      isDay: overview.observation?.data?.world?.isDay ?? null,
      nearbyStructures: overview.observation?.data?.world?.nearbyStructures ?? [],
      hostileCount: overview.posture?.posture?.hostileCount ?? overview.observation?.data?.world?.nearbyHostileEntities?.length ?? 0,
    },
    botState: {
      running: overview.bot.running,
      connected: overview.bot.connected ?? false,
      action: overview.bot.currentAction ?? null,
      position: overview.observation?.data?.bot?.position ?? overview.bot.position ?? null,
      health: overview.observation?.data?.bot?.health ?? overview.bot.health ?? null,
      food: overview.observation?.data?.bot?.food ?? overview.bot.food ?? null,
      controls: overview.observation?.data?.bot?.controlState ?? overview.bot.controlState ?? null,
      heldItem: overview.observation?.data?.bot?.heldItem ?? null,
    },
    playerState: {
      focusPlayer: focusedPlayer,
      allPlayers: overview.observation?.data?.players ?? [],
      threats: overview.observation?.data?.world?.nearbyHostileEntities ?? [],
      resources: overview.observation?.data?.world?.nearbyResourceNodes ?? [],
    },
    telemetryState: overview.telemetry,
  };
}

minecraftRoutes.get(
  '/ws',
  upgradeWebSocket(() => {
    let interval: Timer | null = null;

    return {
      async onOpen(_event, ws) {
        const sendSnapshot = async () => {
          const snapshot = buildRealtimePayload(await getMinecraftOverview());
          ws.send(JSON.stringify({ type: 'overview', data: snapshot.overview }));
          ws.send(JSON.stringify({ type: 'game_state', data: snapshot.gameState }));
          ws.send(JSON.stringify({ type: 'bot_state', data: snapshot.botState }));
          ws.send(JSON.stringify({ type: 'player_state', data: snapshot.playerState }));
          ws.send(JSON.stringify({ type: 'telemetry_state', data: snapshot.telemetryState }));
        };

        await sendSnapshot();
        interval = setInterval(() => {
          void sendSnapshot().catch((error) => {
            ws.send(JSON.stringify({ type: 'stream_error', data: { message: error instanceof Error ? error.message : String(error) } }));
          });
        }, 1200);
      },
      onMessage(event, ws) {
        try {
          const payload = JSON.parse(String(event.data ?? '{}'));
          if (payload?.type === 'ping') {
            ws.send(JSON.stringify({ type: 'pong', data: { ts: Date.now() } }));
          }
        } catch {
          ws.send(JSON.stringify({ type: 'stream_error', data: { message: 'Invalid websocket message payload.' } }));
        }
      },
      onClose() {
        if (interval) {
          clearInterval(interval);
          interval = null;
        }
      },
    };
  }),
);

minecraftRoutes.get('/stream', async (c) => {
  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      let closed = false;

      const pushEvent = async () => {
        try {
          const payload = await getMinecraftOverview();
          controller.enqueue(encoder.encode(`event: overview\ndata: ${JSON.stringify(payload)}\n\n`));
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ message })}\n\n`));
        }
      };

      void pushEvent();
      const interval = setInterval(() => {
        void pushEvent();
      }, 1500);
      const heartbeat = setInterval(() => {
        controller.enqueue(encoder.encode(`: keepalive ${Date.now()}\n\n`));
      }, 10000);

      const close = () => {
        if (closed) {
          return;
        }
        closed = true;
        clearInterval(interval);
        clearInterval(heartbeat);
        controller.close();
      };

      c.req.raw.signal.addEventListener('abort', close, { once: true });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
});

minecraftRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/telemetry',
    summary: 'Get telemetry overview for captured player demonstrations',
    tags: ['minecraft', 'telemetry'],
    responses: {
      200: {
        description: 'Telemetry overview payload.',
        content: {
          'application/json': {
            schema: GenericResponseSchema,
          },
        },
      },
    },
  }),
  async (c) => c.json({ ok: true, telemetry: await getMinecraftTelemetry() }),
);

minecraftRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/telemetry/sessions',
    summary: 'List recent telemetry capture sessions',
    tags: ['minecraft', 'telemetry'],
    request: {
      query: z.object({
        limit: z.coerce.number().optional(),
      }),
    },
    responses: {
      200: {
        description: 'Telemetry session list.',
        content: {
          'application/json': {
            schema: GenericResponseSchema,
          },
        },
      },
    },
  }),
  async (c) => {
    const query = c.req.valid('query');
    return c.json(await getMinecraftTelemetrySessions(query.limit ?? 8));
  },
);

minecraftRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/telemetry/sessions/{sessionId}',
    summary: 'Read a telemetry session and its recent events',
    tags: ['minecraft', 'telemetry'],
    request: {
      params: z.object({
        sessionId: z.string(),
      }),
      query: z.object({
        limit: z.coerce.number().optional(),
      }),
    },
    responses: {
      200: {
        description: 'Telemetry session detail.',
        content: {
          'application/json': {
            schema: GenericResponseSchema,
          },
        },
      },
    },
  }),
  async (c) => {
    const { sessionId } = c.req.valid('param');
    const query = c.req.valid('query');
    return c.json(await getMinecraftTelemetrySession(sessionId, query.limit ?? 30));
  },
);

minecraftRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/telemetry/heuristics',
    summary: 'Read the latest derived autonomy heuristics from recorder sessions',
    tags: ['minecraft', 'telemetry', 'autonomy'],
    responses: {
      200: {
        description: 'Latest recorder-derived heuristics.',
        content: {
          'application/json': {
            schema: GenericResponseSchema,
          },
        },
      },
    },
  }),
  async (c) => c.json(await getMinecraftDemoHeuristics()),
);

minecraftRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/telemetry/heuristics/derive',
    summary: 'Derive autonomy heuristics from recent recorder sessions',
    tags: ['minecraft', 'telemetry', 'autonomy'],
    request: {
      query: z.object({
        limit: z.coerce.number().optional(),
      }),
    },
    responses: {
      200: {
        description: 'Derived heuristics and persisted runtime path.',
        content: {
          'application/json': {
            schema: GenericResponseSchema,
          },
        },
      },
    },
  }),
  async (c) => {
    const query = c.req.valid('query');
    return c.json(await deriveMinecraftDemoHeuristics(query.limit ?? 3));
  },
);

minecraftRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/telemetry/events',
    summary: 'Ingest player demonstration telemetry events',
    tags: ['minecraft', 'telemetry'],
    request: {
      body: {
        required: true,
        content: {
          'application/json': {
            schema: TelemetryIngestSchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Telemetry ingest result.',
        content: {
          'application/json': {
            schema: GenericResponseSchema,
          },
        },
      },
    },
  }),
  async (c) => {
    const payload = c.req.valid('json');
    return c.json(await ingestMinecraftTelemetry(payload));
  },
);

minecraftRoutes.openapi(
  createRoute({
    method: 'post',
    path: '/command',
    summary: 'Dispatch a Minecraft bot or autonomy command',
    tags: ['minecraft'],
    request: {
      body: {
        required: true,
        content: {
          'application/json': {
            schema: MinecraftCommandSchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Command result payload.',
        content: {
          'application/json': {
            schema: GenericResponseSchema,
          },
        },
      },
    },
  }),
  async (c) => {
    const payload = c.req.valid('json');
    return c.json({
      ok: true,
      result: await dispatchMinecraftCommand(payload),
    });
  },
);

export { minecraftRoutes };
