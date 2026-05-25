import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  LinearProgress,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  fetchMinecraftOverview,
  fetchMinecraftTelemetrySession,
  getMinecraftWebSocketUrl,
  sendMinecraftCommand,
  type MinecraftCommand,
  type MinecraftOverview,
} from '../../utilities/api/minecraft';

type BotStateMessage = {
  running: boolean;
  connected: boolean;
  action: unknown;
  position: { x: number; y: number; z: number } | null;
  health: number | null;
  food: number | null;
  controls: Record<string, boolean> | null;
  heldItem: string | null;
};

type GameStateMessage = {
  running: boolean;
  dimension: string | null;
  timeOfDay: number | null;
  isDay: boolean | null;
  nearbyStructures: string[];
  hostileCount: number;
};

type PlayerStateMessage = {
  focusPlayer: {
    username: string;
    position: { x: number; y: number; z: number } | null;
  } | null;
  allPlayers: Array<{
    username: string;
    position: { x: number; y: number; z: number } | null;
  }>;
  threats: Array<{
    name: string;
    position: { x: number; y: number; z: number };
    distance: number;
  }>;
  resources: Array<{
    resource: string;
    position: { x: number; y: number; z: number };
  }>;
};

type TelemetryStateMessage = MinecraftOverview['telemetry'];

type StreamStatus = 'connecting' | 'live' | 'fallback';

const PANEL_SX = {
  bgcolor: '#1e1e1e',
  border: '1px solid #2d2d30',
  borderRadius: 0,
  boxShadow: 'none',
  minHeight: 0,
};

const HEADER_SX = {
  px: 1.5,
  py: 1,
  borderBottom: '1px solid #2d2d30',
  bgcolor: '#252526',
};

const BODY_SX = {
  p: 1.5,
  minHeight: 0,
  overflow: 'auto',
};

export default function HomePage() {
  const queryClient = useQueryClient();
  const [chatMessage, setChatMessage] = useState('');
  const [followPlayer, setFollowPlayer] = useState('mwoodward');
  const [followDistance, setFollowDistance] = useState('3');
  const [goto, setGoto] = useState({ x: '', y: '', z: '' });
  const [selectedTelemetrySessionId, setSelectedTelemetrySessionId] = useState('');
  const [streamStatus, setStreamStatus] = useState<StreamStatus>('connecting');
  const [streamError, setStreamError] = useState<string>('');
  const [botState, setBotState] = useState<BotStateMessage | null>(null);
  const [gameState, setGameState] = useState<GameStateMessage | null>(null);
  const [playerState, setPlayerState] = useState<PlayerStateMessage | null>(null);
  const [telemetryState, setTelemetryState] = useState<TelemetryStateMessage | null>(null);
  const [channelTimes, setChannelTimes] = useState<Record<string, number>>({});
  const [radarZoom, setRadarZoom] = useState(1.75);

  const overviewQuery = useQuery({
    queryKey: ['minecraft-overview'],
    queryFn: fetchMinecraftOverview,
    refetchInterval: streamStatus === 'fallback' ? 6000 : 20000,
  });

  const commandMutation = useMutation({
    mutationFn: (command: MinecraftCommand) => sendMinecraftCommand(command),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['minecraft-overview'] });
    },
  });

  const overview = overviewQuery.data;
  const telemetry = telemetryState ?? overview?.telemetry;
  const observation = overview?.observation.data ?? null;
  const botInventory = observation?.bot?.inventory ?? [];
  const topInventory = useMemo(
    () => [...botInventory].sort((left, right) => right.count - left.count).slice(0, 8),
    [botInventory],
  );

  const telemetrySessionQuery = useQuery({
    queryKey: ['minecraft-telemetry-session', selectedTelemetrySessionId],
    queryFn: () => fetchMinecraftTelemetrySession(selectedTelemetrySessionId),
    enabled: Boolean(selectedTelemetrySessionId),
    refetchInterval: selectedTelemetrySessionId ? 5000 : false,
  });

  useEffect(() => {
    if (!selectedTelemetrySessionId && telemetry?.recentSessions?.[0]?.sessionId) {
      setSelectedTelemetrySessionId(telemetry.recentSessions[0].sessionId);
    }
  }, [selectedTelemetrySessionId, telemetry?.recentSessions]);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) {
        return;
      }

      setStreamStatus('connecting');
      socket = new WebSocket(getMinecraftWebSocketUrl());

      socket.onopen = () => {
        setStreamStatus('live');
        setStreamError('');
      };

      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data) as { type: string; data: unknown };
          const now = Date.now();
          setChannelTimes((previous) => ({ ...previous, [payload.type]: now }));

          if (payload.type === 'overview') {
            const nextOverview = payload.data as MinecraftOverview;
            queryClient.setQueryData(['minecraft-overview'], nextOverview);
            return;
          }
          if (payload.type === 'bot_state') {
            setBotState(payload.data as BotStateMessage);
            return;
          }
          if (payload.type === 'game_state') {
            setGameState(payload.data as GameStateMessage);
            return;
          }
          if (payload.type === 'player_state') {
            setPlayerState(payload.data as PlayerStateMessage);
            return;
          }
          if (payload.type === 'telemetry_state') {
            setTelemetryState(payload.data as TelemetryStateMessage);
            return;
          }
          if (payload.type === 'stream_error') {
            const message = (payload.data as { message?: string })?.message ?? 'WebSocket stream error.';
            setStreamError(message);
          }
        } catch {
          setStreamError('Failed to parse websocket payload.');
        }
      };

      socket.onerror = () => {
        setStreamStatus('fallback');
      };

      socket.onclose = () => {
        if (disposed) {
          return;
        }
        setStreamStatus('fallback');
        retryTimer = window.setTimeout(connect, 2500);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (retryTimer) {
        window.clearTimeout(retryTimer);
      }
      socket?.close();
    };
  }, [queryClient]);

  const mainPlayer =
    playerState?.focusPlayer ??
    observation?.players?.find((player) => player.username === (overview?.autonomy.data?.config?.mainPlayer ?? '')) ??
    observation?.players?.[0] ??
    null;

  const lastResult = commandMutation.data?.result;

  return (
    <Stack spacing={1.5} sx={{ color: '#cccccc' }}>
      <Box
        sx={{
          ...PANEL_SX,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          px: 1.5,
          py: 1,
          bgcolor: '#181818',
        }}
      >
        <Stack spacing={0.5}>
          <Typography variant="overline" sx={{ color: '#858585', letterSpacing: 1.2 }}>
            Explorer
          </Typography>
          <Typography variant="h5" sx={{ fontWeight: 700, color: '#ffffff' }}>
            Bot cockpit and assisted override controls
          </Typography>
        </Stack>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <StatusChip label="Transport" value={streamStatus === 'live' ? 'WebSocket live' : streamStatus === 'connecting' ? 'Connecting' : 'Polling'} tone={streamStatus === 'live' ? 'success' : streamStatus === 'connecting' ? 'warning' : 'default'} />
          <StatusChip label="Server" value={overview?.server.running ? 'Online' : 'Offline'} tone={overview?.server.running ? 'success' : 'default'} />
          <StatusChip label="Bot" value={botState?.connected || overview?.bot.connected ? 'Connected' : overview?.bot.running ? 'Booting' : 'Offline'} tone={botState?.connected || overview?.bot.connected ? 'success' : overview?.bot.running ? 'warning' : 'default'} />
          <StatusChip label="Player" value={mainPlayer?.username ?? 'Unknown'} tone="default" />
        </Stack>
      </Box>

      {overviewQuery.isLoading ? <LinearProgress /> : null}
      {streamError ? <Alert severity="warning">{streamError}</Alert> : null}
      {overviewQuery.error ? <Alert severity="error">{(overviewQuery.error as Error).message}</Alert> : null}
      {commandMutation.error ? <Alert severity="error">{(commandMutation.error as Error).message}</Alert> : null}

      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', lg: '320px minmax(0, 1fr) 340px' },
          gap: 1.5,
          height: { xs: 'auto', lg: 'calc(100dvh - 210px)' },
          minHeight: 0,
        }}
      >
        <Stack spacing={1.5} sx={{ minHeight: 0 }}>
          <Panel title="Activity Bar" subtitle="Streams, control, sessions">
            <Stack spacing={1.5}>
              <StreamLines channelTimes={channelTimes} />
              <RecorderStatusPanel telemetry={telemetry ?? null} />
              <Divider sx={{ borderColor: '#2d2d30' }} />
              <ControlPanel
                chatMessage={chatMessage}
                followDistance={followDistance}
                followPlayer={followPlayer}
                goto={goto}
                isPending={commandMutation.isPending}
                lastResult={lastResult}
                onChatChange={setChatMessage}
                onCommand={(command) => commandMutation.mutate(command)}
                onFollowDistanceChange={setFollowDistance}
                onFollowPlayerChange={setFollowPlayer}
                onGotoChange={setGoto}
              />
              <Divider sx={{ borderColor: '#2d2d30' }} />
              <TelemetrySessions
                sessions={telemetry?.recentSessions ?? []}
                selectedSessionId={selectedTelemetrySessionId}
                onSelect={setSelectedTelemetrySessionId}
              />
            </Stack>
          </Panel>
        </Stack>

        <Stack spacing={1.5} sx={{ minHeight: 0 }}>
          <Panel title="Stage" subtitle="Live radar and world context" bodySx={{ ...BODY_SX, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Box
              sx={{
                flex: 1,
                minHeight: 360,
                border: '1px solid #2d2d30',
                bgcolor: '#111111',
              }}
            >
              <RadarView
                botPosition={botState?.position ?? observation?.bot?.position ?? null}
                mainPlayer={mainPlayer}
                hostiles={playerState?.threats ?? observation?.world?.nearbyHostileEntities ?? []}
                resources={playerState?.resources ?? observation?.world?.nearbyResourceNodes ?? []}
                otherPlayers={(playerState?.allPlayers ?? observation?.players ?? []).filter((player) => player.username !== mainPlayer?.username)}
                zoom={radarZoom}
                onZoomChange={setRadarZoom}
              />
            </Box>

            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: 'repeat(4, minmax(0, 1fr))' },
                gap: 1,
              }}
            >
              <StageMetric label="Bot" value={formatPosition(botState?.position ?? observation?.bot?.position)} accent="#73c991" />
              <StageMetric label="Player" value={`${mainPlayer?.username ?? 'Unknown'} · ${formatPosition(mainPlayer?.position)}`} accent="#dcdcaa" />
              <StageMetric label="Game" value={gameState?.isDay == null ? 'Unknown' : gameState.isDay ? 'Day' : 'Night'} accent="#4fc1ff" />
              <StageMetric label="Dimension" value={gameState?.dimension ?? observation?.world?.dimension ?? 'Unknown'} accent="#c586c0" />
            </Box>

            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: '1.1fr 0.9fr' },
                gap: 1.5,
                minHeight: 180,
              }}
            >
              <MiniPanel title="World feed">
                <Stack spacing={0.75}>
                  <MetricRow label="Structures" value={String(gameState?.nearbyStructures?.length ?? observation?.world?.nearbyStructures?.length ?? 0)} />
                  <MetricRow label="Threats" value={String(gameState?.hostileCount ?? playerState?.threats?.length ?? 0)} tone={(gameState?.hostileCount ?? playerState?.threats?.length ?? 0) > 0 ? '#f48771' : '#cccccc'} />
                  <MetricRow label="Resources" value={String(playerState?.resources?.length ?? observation?.world?.nearbyResourceNodes?.length ?? 0)} />
                  <MetricRow label="Telemetry events" value={String(telemetry?.totalEventCount ?? 0)} />
                </Stack>
              </MiniPanel>
              <MiniPanel title="Recent logs">
                <Box
                  sx={{
                    fontFamily: 'monospace',
                    fontSize: 12,
                    whiteSpace: 'pre-wrap',
                    color: '#9cdcfe',
                    maxHeight: 150,
                    overflow: 'auto',
                  }}
                >
                  {(overview?.logs.bot ?? []).slice(-6).join('\n') || 'No bot log lines yet.'}
                </Box>
              </MiniPanel>
            </Box>
          </Panel>
        </Stack>

        <Stack spacing={1.5} sx={{ minHeight: 0 }}>
          <Panel title="Inspector" subtitle="HUD, state, telemetry detail">
            <Stack spacing={1.5}>
              <HudPanel
                botState={botState}
                gameState={gameState}
                overview={overview}
                topInventory={topInventory}
              />
              <PlayerStatePanel
                mainPlayer={mainPlayer}
                allPlayers={playerState?.allPlayers ?? observation?.players ?? []}
                channelTimes={channelTimes}
                threats={playerState?.threats ?? observation?.world?.nearbyHostileEntities ?? []}
                resources={playerState?.resources ?? observation?.world?.nearbyResourceNodes ?? []}
                telemetry={telemetry ?? null}
                telemetryDetail={telemetrySessionQuery.data}
              />
              <MiniPanel title="Nearby entities">
                <Stack spacing={0.75}>
                  {(playerState?.threats ?? observation?.world?.nearbyHostileEntities ?? []).slice(0, 5).map((entity, index) => (
                    <MetricRow key={`${entity.name}-${index}`} label={entity.name} value={`${entity.distance.toFixed(1)}m`} tone="#f48771" />
                  ))}
                  {(playerState?.threats ?? observation?.world?.nearbyHostileEntities ?? []).length === 0 ? (
                    <Typography variant="body2" sx={{ color: '#858585' }}>
                      No nearby hostile entities.
                    </Typography>
                  ) : null}
                </Stack>
              </MiniPanel>
              <TelemetryDetail
                detail={telemetrySessionQuery.data}
                error={telemetrySessionQuery.error as Error | null}
                isLoading={telemetrySessionQuery.isLoading}
              />
            </Stack>
          </Panel>
        </Stack>
      </Box>
    </Stack>
  );
}

function Panel({
  title,
  subtitle,
  children,
  bodySx,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  bodySx?: Record<string, unknown>;
}) {
  return (
    <Box sx={{ ...PANEL_SX, display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <Box sx={HEADER_SX}>
        <Typography variant="caption" sx={{ color: '#858585', textTransform: 'uppercase', letterSpacing: 1 }}>
          {title}
        </Typography>
        {subtitle ? (
          <Typography variant="body2" sx={{ color: '#cccccc', mt: 0.25 }}>
            {subtitle}
          </Typography>
        ) : null}
      </Box>
      <Box sx={{ ...BODY_SX, ...(bodySx ?? {}) }}>{children}</Box>
    </Box>
  );
}

function MiniPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Box sx={{ border: '1px solid #2d2d30', bgcolor: '#181818' }}>
      <Box sx={{ px: 1.25, py: 0.75, borderBottom: '1px solid #2d2d30', bgcolor: '#252526' }}>
        <Typography variant="caption" sx={{ color: '#cccccc', textTransform: 'uppercase', letterSpacing: 1 }}>
          {title}
        </Typography>
      </Box>
      <Box sx={{ p: 1.25 }}>{children}</Box>
    </Box>
  );
}

function StreamLines({ channelTimes }: { channelTimes: Record<string, number> }) {
  return (
    <Stack spacing={0.75}>
      {[
        ['overview', 'Overview'],
        ['game_state', 'Game state'],
        ['bot_state', 'Bot state'],
        ['player_state', 'Player state'],
        ['telemetry_state', 'Telemetry'],
      ].map(([key, label]) => (
        <MetricRow key={key} label={label} value={channelTimes[key] ? relativeTime(channelTimes[key]) : 'Waiting'} tone={channelTimes[key] ? '#73c991' : '#858585'} />
      ))}
    </Stack>
  );
}

function ControlPanel(props: {
  chatMessage: string;
  followDistance: string;
  followPlayer: string;
  goto: { x: string; y: string; z: string };
  isPending: boolean;
  lastResult: unknown;
  onChatChange: (value: string) => void;
  onCommand: (command: MinecraftCommand) => void;
  onFollowDistanceChange: (value: string) => void;
  onFollowPlayerChange: (value: string) => void;
  onGotoChange: (value: { x: string; y: string; z: string }) => void;
}) {
  const {
    chatMessage,
    followDistance,
    followPlayer,
    goto,
    isPending,
    lastResult,
    onChatChange,
    onCommand,
    onFollowDistanceChange,
    onFollowPlayerChange,
    onGotoChange,
  } = props;

  return (
    <Stack spacing={1.25}>
      <Typography variant="caption" sx={{ color: '#858585', textTransform: 'uppercase', letterSpacing: 1 }}>
        Controls
      </Typography>

      <Stack direction="row" spacing={1}>
        <Button fullWidth variant="contained" disabled={isPending} onClick={() => onCommand({ type: 'stop-action' })} sx={buttonSx('#0e639c')}>
          Stop
        </Button>
        <Button fullWidth variant="outlined" disabled={isPending} onClick={() => onCommand({ type: 'build-shelter' })} sx={outlineButtonSx}>
          Shelter
        </Button>
      </Stack>

      <Stack direction="row" spacing={1}>
        <Button fullWidth variant="outlined" disabled={isPending} onClick={() => onCommand({ type: 'autonomy', action: 'tick' })} sx={outlineButtonSx}>
          Tick
        </Button>
        <Button fullWidth variant="outlined" disabled={isPending} onClick={() => onCommand({ type: 'gather', resource: 'wood' })} sx={outlineButtonSx}>
          Gather
        </Button>
      </Stack>

      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 0.75 }}>
        <Box />
        <Button variant="outlined" disabled={isPending} onClick={() => onCommand({ type: 'control-pulse', controls: { forward: true, sprint: true }, durationMs: 350 })} sx={outlineButtonSx}>W</Button>
        <Box />
        <Button variant="outlined" disabled={isPending} onClick={() => onCommand({ type: 'control-pulse', controls: { left: true }, durationMs: 250 })} sx={outlineButtonSx}>A</Button>
        <Button variant="outlined" disabled={isPending} onClick={() => onCommand({ type: 'control-pulse', controls: { back: true }, durationMs: 250 })} sx={outlineButtonSx}>S</Button>
        <Button variant="outlined" disabled={isPending} onClick={() => onCommand({ type: 'control-pulse', controls: { right: true }, durationMs: 250 })} sx={outlineButtonSx}>D</Button>
        <Button variant="outlined" disabled={isPending} onClick={() => onCommand({ type: 'control-pulse', controls: { jump: true, forward: true }, durationMs: 250 })} sx={outlineButtonSx}>Jump</Button>
        <Button variant="outlined" disabled={isPending} onClick={() => onCommand({ type: 'control-pulse', controls: { sneak: true }, durationMs: 250 })} sx={outlineButtonSx}>Sneak</Button>
        <Button variant="outlined" disabled={isPending} onClick={() => onCommand({ type: 'observe' })} sx={outlineButtonSx}>Observe</Button>
      </Box>

      <TextField
        label="Follow player"
        size="small"
        value={followPlayer}
        onChange={(event) => onFollowPlayerChange(event.target.value)}
        InputLabelProps={{ sx: { color: '#858585' } }}
        sx={fieldSx}
      />
      <Stack direction="row" spacing={1}>
        <TextField
          label="Distance"
          size="small"
          value={followDistance}
          onChange={(event) => onFollowDistanceChange(event.target.value)}
          InputLabelProps={{ sx: { color: '#858585' } }}
          sx={fieldSx}
        />
        <Button variant="outlined" disabled={isPending} onClick={() => onCommand({ type: 'follow', player: followPlayer, distance: Number(followDistance) || 3 })} sx={outlineButtonSx}>
          Follow
        </Button>
      </Stack>

      <Stack direction="row" spacing={1}>
        {(['x', 'y', 'z'] as const).map((axis) => (
          <TextField
            key={axis}
            label={axis.toUpperCase()}
            size="small"
            value={goto[axis]}
            onChange={(event) => onGotoChange({ ...goto, [axis]: event.target.value })}
            InputLabelProps={{ sx: { color: '#858585' } }}
            sx={fieldSx}
          />
        ))}
      </Stack>
      <Button
        variant="outlined"
        disabled={isPending}
        onClick={() => onCommand({ type: 'goto', x: Number(goto.x), y: Number(goto.y), z: Number(goto.z) })}
        sx={outlineButtonSx}
      >
        Go to coordinates
      </Button>

      <Stack direction="row" spacing={1}>
        <TextField
          fullWidth
          label="Bot chat"
          size="small"
          value={chatMessage}
          onChange={(event) => onChatChange(event.target.value)}
          InputLabelProps={{ sx: { color: '#858585' } }}
          sx={fieldSx}
        />
        <Button
          variant="contained"
          disabled={isPending || !chatMessage.trim()}
          onClick={() => {
            onCommand({ type: 'say', message: chatMessage });
            onChatChange('');
          }}
          sx={buttonSx('#0e639c')}
        >
          Send
        </Button>
      </Stack>

      <Box sx={{ p: 1, border: '1px solid #2d2d30', bgcolor: '#111111' }}>
        <Typography variant="caption" sx={{ color: '#858585', textTransform: 'uppercase', letterSpacing: 1 }}>
          Last command
        </Typography>
        <Typography variant="body2" sx={{ mt: 0.5, fontFamily: 'monospace', fontSize: 12, color: '#9cdcfe', whiteSpace: 'pre-wrap' }}>
          {lastResult ? JSON.stringify(lastResult, null, 2) : 'No command sent yet.'}
        </Typography>
      </Box>
    </Stack>
  );
}

function RecorderStatusPanel({
  telemetry,
}: {
  telemetry: MinecraftOverview['telemetry'] | null;
}) {
  const capture = telemetry?.activeCapture ?? null;
  return (
    <MiniPanel title="Recorder">
      <Stack spacing={0.85}>
        <MetricRow
          label="Status"
          value={capture?.active ? 'Live capture' : telemetry?.sessionCount ? 'Idle history' : 'Waiting'}
          tone={capture?.active ? '#73c991' : telemetry?.sessionCount ? '#dcdcaa' : '#858585'}
        />
        <MetricRow label="Active sessions" value={String(telemetry?.activeSessionCount ?? 0)} />
        <MetricRow label="Source" value={capture?.player ?? capture?.source ?? 'No recorder yet'} />
        <MetricRow label="Freshness" value={formatFreshness(capture?.freshnessMs)} tone={capture?.active ? '#73c991' : '#858585'} />
        <MetricRow label="Controls" value={capture?.controlsActive.length ? capture.controlsActive.join(', ') : 'No active controls'} tone={capture?.controlsActive.length ? '#9cdcfe' : '#858585'} />
        <MetricRow label="Recorder" value={[capture?.recorderKind, capture?.recorderVersion].filter(Boolean).join(' ') || 'Unspecified'} />
      </Stack>
    </MiniPanel>
  );
}

function TelemetrySessions({
  sessions,
  selectedSessionId,
  onSelect,
}: {
  sessions: MinecraftOverview['telemetry']['recentSessions'];
  selectedSessionId: string;
  onSelect: (sessionId: string) => void;
}) {
  return (
    <Stack spacing={1}>
      <Typography variant="caption" sx={{ color: '#858585', textTransform: 'uppercase', letterSpacing: 1 }}>
        Telemetry sessions
      </Typography>
      {sessions.length ? (
        sessions.map((session) => (
          <Button
            key={session.sessionId}
            variant={session.sessionId === selectedSessionId ? 'contained' : 'outlined'}
            onClick={() => onSelect(session.sessionId)}
            sx={session.sessionId === selectedSessionId ? buttonSx('#094771') : outlineButtonSx}
          >
            <Stack alignItems="flex-start" sx={{ width: '100%' }}>
              <Typography variant="body2" sx={{ color: '#ffffff', fontWeight: 700 }}>
                {session.player ?? session.source}
              </Typography>
              <Typography variant="caption" sx={{ color: '#cccccc' }}>
                {session.eventCount} events · {session.lastKind}
              </Typography>
            </Stack>
          </Button>
        ))
      ) : (
        <Typography variant="body2" sx={{ color: '#858585' }}>
          Waiting for a client recorder to start posting sessions.
        </Typography>
      )}
    </Stack>
  );
}

function HudPanel({
  botState,
  gameState,
  overview,
  topInventory,
}: {
  botState: BotStateMessage | null;
  gameState: GameStateMessage | null;
  overview?: MinecraftOverview;
  topInventory: Array<{ name: string; count: number }>;
}) {
  const bot = overview?.observation.data?.bot;
  const posture = overview?.posture.posture;
  const health = botState?.health ?? bot?.health ?? 0;
  const food = botState?.food ?? bot?.food ?? 0;

  return (
    <Stack spacing={1.5}>
      <MiniPanel title="HUD">
        <Stack spacing={1}>
          <StatLine label="Health" value={health} max={20} color="#f48771" />
          <StatLine label="Food" value={food} max={20} color="#dcdcaa" />
          <MetricRow label="Held item" value={botState?.heldItem ?? bot?.heldItem ?? 'Empty'} />
          <MetricRow label="Feet block" value={bot?.feetBlock ?? 'Unknown'} />
          <MetricRow label="Threat" value={posture?.summary ?? 'No threat summary.'} />
          <MetricRow label="World" value={gameState?.dimension ?? overview?.observation.data?.world?.dimension ?? 'Unknown'} />
        </Stack>
      </MiniPanel>
      <MiniPanel title="Inventory">
        <Stack spacing={0.75}>
          {topInventory.length ? (
            topInventory.map((item) => <MetricRow key={item.name} label={item.name} value={String(item.count)} />)
          ) : (
            <Typography variant="body2" sx={{ color: '#858585' }}>
              No inventory data yet.
            </Typography>
          )}
        </Stack>
      </MiniPanel>
      <MiniPanel title="Bot controls">
        <Typography variant="body2" sx={{ fontFamily: 'monospace', fontSize: 12, color: '#9cdcfe' }}>
          {JSON.stringify(botState?.controls ?? bot?.controlState ?? {}, null, 2)}
        </Typography>
      </MiniPanel>
    </Stack>
  );
}

function PlayerStatePanel({
  mainPlayer,
  allPlayers,
  channelTimes,
  threats,
  resources,
  telemetry,
  telemetryDetail,
}: {
  mainPlayer: { username: string; position: { x: number; y: number; z: number } | null } | null;
  allPlayers: Array<{ username: string; position: { x: number; y: number; z: number } | null }>;
  channelTimes: Record<string, number>;
  threats: Array<{ name: string; position: { x: number; y: number; z: number }; distance: number }>;
  resources: Array<{ resource: string; position: { x: number; y: number; z: number } }>;
  telemetry: MinecraftOverview['telemetry'] | null;
  telemetryDetail?: Awaited<ReturnType<typeof fetchMinecraftTelemetrySession>>;
}) {
  const activeSession = telemetryDetail?.summary ?? telemetry?.recentSessions?.[0] ?? null;
  const latestRecordedEvent = telemetryDetail?.events?.at(-1) ?? telemetry?.recentEvents?.[0] ?? null;
  const latestRecordedControls = activeSession?.latestControls
    ? Object.entries(activeSession.latestControls)
        .filter(([, enabled]) => Boolean(enabled))
        .map(([control]) => control)
    : [];
  const activeCapture = telemetry?.activeCapture ?? null;

  return (
    <MiniPanel title="Player state">
      <Stack spacing={1.1}>
        <MetricRow
          label="Live stream"
          value={channelTimes.player_state ? relativeTime(channelTimes.player_state) : 'Waiting'}
          tone={channelTimes.player_state ? '#73c991' : '#dcdcaa'}
        />
        <MetricRow label="Focused player" value={mainPlayer?.username ?? 'Unknown'} />
        <MetricRow label="Observed position" value={formatPosition(mainPlayer?.position)} />
        <MetricRow label="Visible players" value={String(allPlayers.length)} />
        <MetricRow label="Nearby threats" value={String(threats.length)} tone={threats.length ? '#f48771' : '#cccccc'} />
        <MetricRow label="Nearby resources" value={String(resources.length)} />
        <Divider sx={{ borderColor: '#2d2d30' }} />
        <MetricRow
          label="Recorder"
          value={activeCapture?.active ? 'Live capture' : telemetry?.sessionCount ? 'Telemetry present' : 'Waiting for client recorder'}
          tone={activeCapture?.active || telemetry?.sessionCount ? '#73c991' : '#dcdcaa'}
        />
        <MetricRow label="Demo session" value={activeSession?.player ?? activeSession?.source ?? 'None yet'} />
        <MetricRow label="Recorded events" value={String(activeSession?.eventCount ?? 0)} />
        <MetricRow label="Recorded position" value={formatLoosePosition(activeSession?.latestPosition)} />
        <MetricRow
          label="Recorded controls"
          value={latestRecordedControls.length ? latestRecordedControls.join(', ') : 'No control snapshot yet'}
          tone={latestRecordedControls.length ? '#9cdcfe' : '#858585'}
        />
        <MetricRow label="Recorded camera" value={formatCamera(activeSession?.latestCamera)} />
        <MetricRow label="Recorded HUD" value={formatHud(activeSession?.latestHud)} />
        <MetricRow label="Movement flags" value={formatMovement(activeSession?.latestMovement)} />
        <Typography variant="caption" sx={{ color: '#858585', lineHeight: 1.5 }}>
          Live player state here is bot-observed. Training-grade local inputs, camera, and HUD details appear after the client recorder starts posting telemetry events.
        </Typography>
        {latestRecordedEvent ? (
          <Box sx={{ p: 1, border: '1px solid #2d2d30', bgcolor: '#111111' }}>
            <Typography variant="caption" sx={{ color: '#858585', textTransform: 'uppercase', letterSpacing: 1 }}>
              Latest recorded event
            </Typography>
            <Typography variant="body2" sx={{ mt: 0.5, fontFamily: 'monospace', fontSize: 12, color: '#9cdcfe', whiteSpace: 'pre-wrap' }}>
              {JSON.stringify(latestRecordedEvent, null, 2)}
            </Typography>
          </Box>
        ) : null}
      </Stack>
    </MiniPanel>
  );
}

function TelemetryDetail({
  detail,
  error,
  isLoading,
}: {
  detail?: Awaited<ReturnType<typeof fetchMinecraftTelemetrySession>>;
  error: Error | null;
  isLoading: boolean;
}) {
  return (
    <MiniPanel title="Selected telemetry">
      {isLoading ? <LinearProgress /> : null}
      {error ? <Alert severity="error">{error.message}</Alert> : null}
      {detail?.summary ? (
        <Stack spacing={1}>
          <MetricRow label="Source" value={detail.summary.source} />
          <MetricRow label="Player" value={detail.summary.player ?? 'Unknown'} />
          <MetricRow label="Events" value={String(detail.summary.eventCount)} />
          <MetricRow label="Action" value={detail.summary.latestActionType ?? 'None'} />
          <MetricRow label="Position" value={formatLoosePosition(detail.summary.latestPosition)} />
          <Divider sx={{ borderColor: '#2d2d30' }} />
          <Box sx={{ fontFamily: 'monospace', fontSize: 12, color: '#9cdcfe', whiteSpace: 'pre-wrap', maxHeight: 180, overflow: 'auto' }}>
            {detail.events.length ? detail.events.slice(-4).map((event) => JSON.stringify(event, null, 2)).join('\n\n') : 'No events in this session yet.'}
          </Box>
        </Stack>
      ) : (
        <Typography variant="body2" sx={{ color: '#858585' }}>
          Select a session to inspect recorded behavior examples.
        </Typography>
      )}
    </MiniPanel>
  );
}

function RadarView({
  botPosition,
  mainPlayer,
  hostiles,
  resources,
  otherPlayers,
  zoom,
  onZoomChange,
}: {
  botPosition: { x: number; y: number; z: number } | null;
  mainPlayer: { username: string; position: { x: number; y: number; z: number } | null } | null;
  hostiles: Array<{ name: string; position: { x: number; y: number; z: number }; distance: number }>;
  resources: Array<{ resource: string; position: { x: number; y: number; z: number } }>;
  otherPlayers: Array<{ username: string; position: { x: number; y: number; z: number } | null }>;
  zoom: number;
  onZoomChange: (zoom: number) => void;
}) {
  const width = 980;
  const height = 520;
  const baseScale = 6;
  const scale = baseScale * zoom;
  const center = computeRadarCenter(botPosition, mainPlayer?.position ?? null);
  const clampedZoom = Math.max(0.5, Math.min(zoom, 6));

  if (!center) {
    return (
      <Box sx={{ height: '100%', display: 'grid', placeItems: 'center', color: '#858585' }}>
        Waiting for live bot or player position.
      </Box>
    );
  }

  const points = [
    ...(botPosition ? [{ x: botPosition.x, z: botPosition.z, color: '#73c991', label: 'Bot', radius: 9, kind: 'bot' as const }] : []),
    ...(mainPlayer?.position ? [{ x: mainPlayer.position.x, z: mainPlayer.position.z, color: '#dcdcaa', label: mainPlayer.username, radius: 9, kind: 'player' as const }] : []),
    ...hostiles.map((entity) => ({ x: entity.position.x, z: entity.position.z, color: '#f48771', label: entity.name, radius: 6, kind: 'hostile' as const })),
    ...resources.map((node) => ({ x: node.position.x, z: node.position.z, color: '#4ec9b0', label: node.resource, radius: 5, kind: 'resource' as const })),
    ...otherPlayers.flatMap((player) =>
      player.position ? [{ x: player.position.x, z: player.position.z, color: '#9cdcfe', label: player.username, radius: 6, kind: 'other-player' as const }] : [],
    ),
  ].map((point) => ({
    ...point,
    sx: width / 2 + (point.x - center.x) * scale,
    sy: height / 2 + (point.z - center.z) * scale,
  }));

  return (
    <Box sx={{ position: 'relative', width: '100%', height: '100%' }}>
      <Stack
        direction="row"
        spacing={0.75}
        sx={{
          position: 'absolute',
          top: 10,
          right: 10,
          zIndex: 2,
          alignItems: 'center',
          px: 1,
          py: 0.5,
          border: '1px solid #2d2d30',
          bgcolor: 'rgba(24,24,24,0.92)',
        }}
      >
        <Button size="small" onClick={() => onZoomChange(Math.max(0.5, Number((clampedZoom / 1.35).toFixed(2))))} sx={radarControlButtonSx}>
          -
        </Button>
        <Typography variant="caption" sx={{ color: '#cccccc', minWidth: 58, textAlign: 'center' }}>
          {clampedZoom.toFixed(2)}x
        </Typography>
        <Button size="small" onClick={() => onZoomChange(Math.min(6, Number((clampedZoom * 1.35).toFixed(2))))} sx={radarControlButtonSx}>
          +
        </Button>
        <Button size="small" onClick={() => onZoomChange(1.75)} sx={radarControlButtonSx}>
          Reset
        </Button>
      </Stack>

      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height="100%" preserveAspectRatio="none">
        <defs>
          <pattern id="vscode-grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#232323" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width={width} height={height} fill="#111111" />
        <rect width={width} height={height} fill="url(#vscode-grid)" />
        <line x1={width / 2} x2={width / 2} y1={0} y2={height} stroke="#2d2d30" />
        <line x1={0} x2={width} y1={height / 2} y2={height / 2} stroke="#2d2d30" />
        {points.map((point, index) => {
          const shouldLabel =
            point.kind === 'bot' ||
            point.kind === 'player' ||
            point.kind === 'other-player' ||
            clampedZoom >= 2.4 ||
            (point.kind === 'hostile' && clampedZoom >= 1.6);
          const labelOffsetY = point.kind === 'bot' ? -16 : point.kind === 'player' ? -28 : -10;
          return (
            <g key={`${point.label}-${index}`}>
              <circle cx={point.sx} cy={point.sy} r={point.radius} fill={point.color} stroke="#111111" strokeWidth="2" />
              {shouldLabel ? (
                <text x={point.sx + 10} y={point.sy + labelOffsetY} fontSize="12" fill="#cccccc">
                  {point.label}
                </text>
              ) : null}
            </g>
          );
        })}
        <text x={14} y={20} fontSize="12" fill="#858585">
          Bot = green · Player = yellow · Hostiles = red · Resources = teal
        </text>
      </svg>
    </Box>
  );
}

function StageMetric({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <Box sx={{ border: '1px solid #2d2d30', bgcolor: '#181818', px: 1.25, py: 1 }}>
      <Typography variant="caption" sx={{ color: accent, textTransform: 'uppercase', letterSpacing: 1 }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ color: '#ffffff', mt: 0.5 }}>
        {value}
      </Typography>
    </Box>
  );
}

function StatusChip(props: { label: string; value: string; tone: 'success' | 'warning' | 'error' | 'default' }) {
  const styleByTone = {
    success: { bgcolor: '#1f3b2f', color: '#73c991', borderColor: '#2f6f44' },
    warning: { bgcolor: '#3a2e1f', color: '#dcdcaa', borderColor: '#6b5d2a' },
    error: { bgcolor: '#3b1f1f', color: '#f48771', borderColor: '#7f3b35' },
    default: { bgcolor: '#252526', color: '#cccccc', borderColor: '#3c3c3c' },
  } as const;

  return (
    <Chip
      label={`${props.label}: ${props.value}`}
      variant="outlined"
      sx={{
        borderRadius: '4px',
        height: 28,
        ...styleByTone[props.tone],
        '& .MuiChip-label': { px: 1.25, fontWeight: 600 },
      }}
    />
  );
}

function MetricRow({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <Stack direction="row" justifyContent="space-between" spacing={2}>
      <Typography variant="body2" sx={{ color: '#858585' }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ color: tone ?? '#cccccc', textAlign: 'right' }}>
        {value}
      </Typography>
    </Stack>
  );
}

function StatLine({ label, value, max, color }: { label: string; value: number; max: number; color: string }) {
  const percent = Math.max(0, Math.min((value / max) * 100, 100));
  return (
    <Box>
      <MetricRow label={label} value={`${value}/${max}`} />
      <Box sx={{ mt: 0.5, height: 8, bgcolor: '#2d2d30' }}>
        <Box sx={{ height: '100%', width: `${percent}%`, bgcolor: color }} />
      </Box>
    </Box>
  );
}

function computeRadarCenter(
  botPosition: { x: number; y: number; z: number } | null,
  playerPosition: { x: number; y: number; z: number } | null,
) {
  if (botPosition && playerPosition) {
    return {
      x: (botPosition.x + playerPosition.x) / 2,
      z: (botPosition.z + playerPosition.z) / 2,
    };
  }
  if (botPosition) {
    return { x: botPosition.x, z: botPosition.z };
  }
  if (playerPosition) {
    return { x: playerPosition.x, z: playerPosition.z };
  }
  return null;
}

function formatPosition(position: { x: number; y: number; z: number } | null | undefined) {
  if (!position) {
    return 'Unknown';
  }
  return `${position.x}, ${position.y}, ${position.z}`;
}

function formatLoosePosition(position: { x?: number; y?: number; z?: number } | null | undefined) {
  if (!position) {
    return 'Unknown';
  }
  return `${position.x ?? '?'}, ${position.y ?? '?'}, ${position.z ?? '?'}`;
}

function formatFreshness(freshnessMs: number | null | undefined) {
  if (freshnessMs == null) {
    return 'Unknown';
  }
  if (freshnessMs < 1000) {
    return 'just now';
  }
  return `${(freshnessMs / 1000).toFixed(1)}s`;
}

function formatCamera(camera: Record<string, unknown> | null | undefined) {
  if (!camera) {
    return 'Unknown';
  }
  const yaw = formatMaybeNumber(camera.yaw);
  const pitch = formatMaybeNumber(camera.pitch);
  const fov = formatMaybeNumber(camera.fov);
  return `yaw ${yaw} · pitch ${pitch}${fov !== '?' ? ` · fov ${fov}` : ''}`;
}

function formatHud(hud: Record<string, unknown> | null | undefined) {
  if (!hud) {
    return 'Unknown';
  }
  const health = formatMaybeNumber(hud.health);
  const food = formatMaybeNumber(hud.food);
  const oxygen = formatMaybeNumber(hud.oxygen);
  const slot = formatMaybeNumber(hud.selectedHotbarSlot);
  return `hp ${health} · food ${food} · o2 ${oxygen} · slot ${slot}`;
}

function formatMovement(movement: Record<string, unknown> | null | undefined) {
  if (!movement) {
    return 'Unknown';
  }
  const flags = [
    movement.onGround ? 'grounded' : null,
    movement.sprinting ? 'sprinting' : null,
    movement.sneaking ? 'sneaking' : null,
    movement.jumping ? 'jumping' : null,
    movement.inWater ? 'water' : null,
  ].filter(Boolean);
  return flags.length ? flags.join(', ') : 'Idle';
}

function formatMaybeNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed.toFixed(1) : '?';
}

function relativeTime(timestamp: number) {
  const delta = Math.max(0, Date.now() - timestamp);
  if (delta < 1000) {
    return 'just now';
  }
  return `${(delta / 1000).toFixed(1)}s ago`;
}

const outlineButtonSx = {
  color: '#cccccc',
  borderColor: '#3c3c3c',
  bgcolor: '#252526',
  borderRadius: 0.75,
  textTransform: 'none',
  '&:hover': {
    borderColor: '#007acc',
    bgcolor: '#2a2d2e',
  },
};

const buttonSx = (bgcolor: string) => ({
  bgcolor,
  color: '#ffffff',
  borderRadius: 0.75,
  textTransform: 'none',
  '&:hover': {
    bgcolor,
    filter: 'brightness(1.08)',
  },
});

const fieldSx = {
  '& .MuiOutlinedInput-root': {
    color: '#cccccc',
    bgcolor: '#252526',
    borderRadius: 0.75,
    '& fieldset': {
      borderColor: '#3c3c3c',
    },
    '&:hover fieldset': {
      borderColor: '#007acc',
    },
  },
};

const radarControlButtonSx = {
  minWidth: 0,
  px: 1,
  py: 0.3,
  color: '#cccccc',
  borderColor: '#3c3c3c',
  bgcolor: '#252526',
  borderRadius: 0.75,
  textTransform: 'none',
  '&:hover': {
    borderColor: '#007acc',
    bgcolor: '#2a2d2e',
  },
};
