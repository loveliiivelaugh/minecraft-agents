import path from 'node:path';
import { getRuntimeDir } from './config.js';

export function getPaths(env, runtimeConfig) {
  const runtimeDir = getRuntimeDir(env);
  const workspacePath = runtimeConfig.workspacePath;
  const serverDir = path.join(workspacePath, 'server');
  const runDir = path.join(serverDir, 'run');

  return {
    runtimeDir,
    workspacePath,
    serverDir,
    runDir,
    backupDir: path.join(serverDir, 'backups'),
    jarPath: path.join(serverDir, 'paperclip.jar'),
    serverPidPath: path.join(runtimeDir, 'server.pid'),
    serverStatePath: path.join(runtimeDir, 'server.state.json'),
    serverLogPath: path.join(runtimeDir, 'server.log'),
    serverCommandPath: path.join(runtimeDir, 'server.commands.jsonl'),
    serverResultsDir: path.join(runtimeDir, 'server-results'),
    botPidPath: path.join(runtimeDir, 'bot.pid'),
    botStatePath: path.join(runtimeDir, 'bot.state.json'),
    botLogPath: path.join(runtimeDir, 'bot.log'),
    botCommandPath: path.join(runtimeDir, 'bot.commands.jsonl'),
    botResultsDir: path.join(runtimeDir, 'bot-results')
  };
}
