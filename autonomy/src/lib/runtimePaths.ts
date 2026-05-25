import path from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const DEFAULT_WORKSPACE_ROOT = path.resolve(PACKAGE_ROOT, "..");

export function getMinecraftCliConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicitRuntimeHome = env.MINECRAFT_RUNTIME_HOME?.trim();
  if (explicitRuntimeHome) {
    return path.resolve(explicitRuntimeHome);
  }

  const workspaceRoot = env.MINECRAFT_WORKSPACE_PATH?.trim()
    ? path.resolve(env.MINECRAFT_WORKSPACE_PATH)
    : DEFAULT_WORKSPACE_ROOT;
  return path.join(workspaceRoot, ".runtime", "minecraft-cli");
}

export function getMinecraftCliRuntimeDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getMinecraftCliConfigDir(env), "runtime");
}

export function getAutonomyRuntimeDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getMinecraftCliRuntimeDir(env), "autonomy");
}

export function getStateDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getAutonomyRuntimeDir(env), "state");
}

export function getWorldDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getAutonomyRuntimeDir(env), "world");
}

export function getPlayerDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getAutonomyRuntimeDir(env), "player");
}

export function getGoalsDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getAutonomyRuntimeDir(env), "goals");
}

export function getEventsDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getAutonomyRuntimeDir(env), "events");
}

export function getAutonomyConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getAutonomyRuntimeDir(env), "config.json");
}

export function getSnapshotPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getStateDir(env), "snapshot.json");
}

export function getAutonomyStatePath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getStateDir(env), "autonomy.json");
}

export function getAutonomyDaemonStatePath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getAutonomyRuntimeDir(env), "daemon.state.json");
}

export function getAutonomyDaemonPidPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getAutonomyRuntimeDir(env), "daemon.pid");
}

export function getAutonomyDaemonLogPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getAutonomyRuntimeDir(env), "daemon.log");
}

export function getEventsPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getEventsDir(env), "events.jsonl");
}

export function getLiveBotStatePath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getMinecraftCliRuntimeDir(env), "bot.state.json");
}

export function getLiveBotPidPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getMinecraftCliRuntimeDir(env), "bot.pid");
}

export function getLiveServerStatePath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getMinecraftCliRuntimeDir(env), "server.state.json");
}

export function getLiveServerPidPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getMinecraftCliRuntimeDir(env), "server.pid");
}

export function getTelemetryHeuristicsPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getMinecraftCliRuntimeDir(env), "telemetry", "heuristics", "latest.json");
}
