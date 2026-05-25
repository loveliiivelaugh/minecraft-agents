import { deriveMinecraftDemoHeuristics } from '../src/minecraft';

const limitArg = process.argv.find((arg) => arg.startsWith('--limit='));
const limit = limitArg ? Number.parseInt(limitArg.split('=')[1] ?? '3', 10) : 3;

const result = await deriveMinecraftDemoHeuristics(Number.isFinite(limit) ? limit : 3);
console.log(JSON.stringify(result, null, 2));

