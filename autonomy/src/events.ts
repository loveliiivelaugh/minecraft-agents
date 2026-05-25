import type { EventEntry } from "./types.ts";

export function makeEvent(type: EventEntry["type"], detail: Record<string, unknown>): EventEntry {
  return {
    id: crypto.randomUUID(),
    ts: new Date().toISOString(),
    type,
    detail
  };
}
