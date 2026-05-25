import { http, HttpResponse } from 'msw';

export const handlers = [
  http.get('/api/health', () => {
    return HttpResponse.json({ status: 'ok' });
  }),
  http.get('/api/v1/minecraft/overview', () => {
    return HttpResponse.json({
      ok: true,
      runtime: {
        workspacePath: '/workspace/minecraft',
        runtimeDir: '/workspace/minecraft/.runtime/minecraft-cli/runtime',
        configPath: '/workspace/minecraft/.runtime/minecraft-cli/config.json',
        host: '127.0.0.1',
        port: 25565,
        botUsername: 'codex-bot',
      },
      server: { running: false },
      bot: { running: false },
      observation: { available: false, error: null, data: null },
      autonomy: { available: false, error: null, data: null },
      posture: { available: false, error: null, posture: null },
      civic: { available: false, error: null, town: null },
      memory: { available: false, error: null, recentCount: 0, latestEvent: null, events: [] },
      telemetry: {
        available: true,
        telemetryDir: '/workspace/minecraft/.runtime/minecraft-cli/runtime/telemetry',
        sessionCount: 0,
        totalEventCount: 0,
        activeSessionCount: 0,
        activeCapture: null,
        recentSessions: [],
        recentEvents: [],
      },
      logs: { bot: [], server: [] },
      warnings: [],
    });
  }),
];
