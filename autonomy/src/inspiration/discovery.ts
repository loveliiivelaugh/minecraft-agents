import type { AutonomyConfig, InspirationCandidate, InspirationSource, RuntimeSnapshot } from "../types.ts";

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function titleFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const pathTitle = parsed.pathname.split("/").filter(Boolean).at(-1);
    if (pathTitle) {
      return pathTitle.replace(/[-_]+/g, " ");
    }
    return parsed.hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function summarizeSource(source: InspirationSource): string {
  const parts = [source.title, source.notes, source.tags.join(" ")].filter(Boolean);
  return parts.join(" | ");
}

function dedupeCandidates(candidates: InspirationCandidate[]): InspirationCandidate[] {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const key = `${candidate.sourceUrl}::${candidate.sourceTitle.toLowerCase()}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export function discoverInspirationCandidates(
  snapshot: RuntimeSnapshot,
  config: AutonomyConfig
): InspirationCandidate[] {
  const discoveredAt = new Date().toISOString();
  const curated = snapshot.inspiration.approvedSources
    .filter((source) => source.approved && source.kind === "curated-url")
    .map((source) => ({
      candidateId: `candidate-${slug(source.id || source.url)}`,
      sourceId: source.id,
      sourceKind: source.kind,
      sourceUrl: source.url,
      sourceTitle: source.title || titleFromUrl(source.url),
      summary: summarizeSource(source),
      styleTags: source.tags,
      structureTypeHints: source.tags.filter((tag) =>
        ["watchtower", "cottage", "hall", "gatehouse", "market-stall", "workshop", "smithy", "bakery", "town-house", "storage-annex", "garden-wall"].includes(tag)
      ),
      discoveredAt,
      discoveryMethod: "curated" as const
    }));

  const webSearch = config.enableInspirationWebSearch
    ? snapshot.inspiration.approvedSources
        .filter((source) => source.approved && source.kind === "web-search")
        .map((source) => ({
          candidateId: `candidate-${slug(source.id || source.title || source.url)}`,
          sourceId: source.id,
          sourceKind: source.kind,
          sourceUrl: source.url,
          sourceTitle: source.title || source.url,
          summary: summarizeSource(source),
          styleTags: source.tags,
          structureTypeHints: source.tags.filter((tag) =>
            ["watchtower", "cottage", "hall", "gatehouse", "market-stall", "workshop", "smithy", "bakery", "town-house", "storage-annex", "garden-wall"].includes(tag)
          ),
          discoveredAt,
          discoveryMethod: "web-search" as const
        }))
    : [];

  return dedupeCandidates([...curated, ...webSearch]);
}
