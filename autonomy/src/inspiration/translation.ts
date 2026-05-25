import type { BuildBrief, BuildPhase, InspirationCandidate, RuntimeSnapshot } from "../types.ts";

const STYLE_KEYWORDS: Record<string, string[]> = {
  tudor: ["tudor", "half timber", "half-timber"],
  gothic: ["gothic", "cathedral", "spire"],
  victorian: ["victorian", "ornate", "manor"],
  japanese: ["japanese", "pagoda", "temple"],
  mediterranean: ["mediterranean", "stucco", "courtyard"],
  nordic: ["nordic", "scandinavian", "longhouse"],
  industrial: ["industrial", "warehouse", "factory"],
  farmhouse: ["farmhouse", "rural", "barn"],
  desert_adobe: ["adobe", "desert", "mudbrick"],
  medieval: ["medieval", "fortified", "stone hall"]
};

const STRUCTURE_KEYWORDS: Array<{ type: string; keywords: string[] }> = [
  { type: "watchtower", keywords: ["watchtower", "tower", "belfry"] },
  { type: "cottage", keywords: ["cottage", "cabin", "house"] },
  { type: "hall", keywords: ["hall", "great hall", "lodge"] },
  { type: "gatehouse", keywords: ["gatehouse", "gate", "entry"] },
  { type: "market_stall", keywords: ["market", "stall", "booth"] },
  { type: "workshop", keywords: ["workshop", "artisan", "craft shop"] },
  { type: "smithy", keywords: ["smithy", "blacksmith", "metal shop", "forge hall"] },
  { type: "bakery", keywords: ["bakery", "bread shop", "bakehouse", "oven house"] },
  { type: "town_house", keywords: ["town house", "townhouse", "residence"] },
  { type: "storage_annex", keywords: ["annex", "storehouse", "storage", "granary"] },
  { type: "garden_wall", keywords: ["garden wall", "wall", "cloister"] }
];

function normalizedText(candidate: InspirationCandidate): string {
  return `${candidate.sourceTitle} ${candidate.summary} ${candidate.styleTags.join(" ")} ${candidate.structureTypeHints.join(" ")}`.toLowerCase();
}

function inferStyleTags(candidate: InspirationCandidate): string[] {
  const text = normalizedText(candidate);
  const derived = Object.entries(STYLE_KEYWORDS)
    .filter(([, keywords]) => keywords.some((keyword) => text.includes(keyword)))
    .map(([style]) => style);
  const merged = [...candidate.styleTags, ...derived];
  return [...new Set(merged)].slice(0, 4);
}

function inferStructureType(candidate: InspirationCandidate): string {
  const hinted = candidate.structureTypeHints[0];
  if (hinted) {
    return hinted.replace(/-/g, "_");
  }
  const text = normalizedText(candidate);
  return STRUCTURE_KEYWORDS.find(({ keywords }) => keywords.some((keyword) => text.includes(keyword)))?.type ?? "town_house";
}

function phase(id: string, label: string, goal: string, autoExecutable = true): BuildPhase {
  return { id, label, goal, autoExecutable };
}

function defaultPhases(structureType: string): BuildPhase[] {
  switch (structureType) {
    case "watchtower":
      return [
        phase("foundation", "Foundation", "Mark the tower footprint and level the site."),
        phase("shell", "Tower Shell", "Build the main vertical shaft and entry."),
        phase("roof", "Roof", "Add a lookout cap or roofline."),
        phase("decoration", "Decoration", "Add trim, supports, and accents.", false)
      ];
    case "market_stall":
      return [
        phase("foundation", "Footprint", "Mark the stall footprint and path connection."),
        phase("shell", "Frame", "Build the support posts and counter."),
        phase("roof", "Canopy", "Add the stall canopy or awning."),
        phase("decoration", "Detailing", "Add crates, trim, and façade accents.", false)
      ];
    case "workshop":
      return [
        phase("foundation", "Trade Pad", "Mark the workshop edge along the main lane."),
        phase("shell", "Shop Frame", "Build the enclosed work bay and street-facing opening."),
        phase("roof", "Forge Corner", "Cap the roof and place utility blocks for craft work."),
        phase("decoration", "Street Details", "Add lanterns, trim, and small trade clutter.", false)
      ];
    case "smithy":
      return [
        phase("foundation", "Forge Pad", "Mark a heavier trade frontage along the lane."),
        phase("shell", "Stone Bay", "Build the smithy walls and open forge mouth."),
        phase("roof", "Forge Hood", "Cap the smithy and place storage for tool work."),
        phase("decoration", "Trade Trim", "Add signs, lanterns, and compact smithing clutter.", false)
      ];
    case "bakery":
      return [
        phase("foundation", "Service Pad", "Mark a compact bakery pad close to homes and trade."),
        phase("shell", "Shop Front", "Build the bakery walls and service counter."),
        phase("roof", "Oven Corner", "Cap the roof and place the baking hearth."),
        phase("decoration", "Street Trim", "Add lanterns, trim, and compact market clutter.", false)
      ];
    case "garden_wall":
      return [
        phase("foundation", "Footing", "Mark the garden edge and level the wall line."),
        phase("shell", "Wall Run", "Build the low wall and entry gaps."),
        phase("roof", "Planters", "Add cap blocks, planters, and soft edging."),
        phase("decoration", "Greenery", "Add lanterns, leaves, and garden accents.", false)
      ];
    case "town_house":
      return [
        phase("foundation", "Shared Pad", "Mark the townhouse frontage and tighten the street edge."),
        phase("shell", "Street Frame", "Build the narrow frontage, doorway, and side walls."),
        phase("roof", "Upper Floor", "Cap the house and add the upper sleeping floor."),
        phase("decoration", "Facade Details", "Add trim, lanterns, and compact frontage details.", false)
      ];
    default:
      return [
        phase("foundation", "Foundation", "Mark the footprint and flatten the build pad."),
        phase("shell", "Shell", "Build the walls and major openings."),
        phase("roof", "Roof", "Add the primary roof form."),
        phase("decoration", "Decoration", "Add architectural details and exterior accents.", false)
      ];
  }
}

function footprintFor(structureType: string): BuildBrief["footprint"] {
  switch (structureType) {
    case "watchtower":
      return { width: 5, length: 5, shape: "tower" };
    case "market_stall":
      return { width: 5, length: 4, shape: "rectangular" };
    case "workshop":
      return { width: 6, length: 7, shape: "rectangular" };
    case "smithy":
      return { width: 6, length: 6, shape: "rectangular" };
    case "bakery":
      return { width: 5, length: 6, shape: "rectangular" };
    case "storage_annex":
      return { width: 7, length: 5, shape: "rectangular" };
    case "town_house":
      return { width: 5, length: 8, shape: "rectangular" };
    case "hall":
      return { width: 9, length: 13, shape: "rectangular" };
    default:
      return { width: 7, length: 9, shape: "rectangular" };
  }
}

function levelsFor(structureType: string): number {
  if (structureType === "watchtower") {
    return 3;
  }
  if (structureType === "hall") {
    return 2;
  }
  if (structureType === "town_house") {
    return 2;
  }
  if (structureType === "workshop") {
    return 1;
  }
  if (structureType === "smithy") {
    return 1;
  }
  if (structureType === "bakery") {
    return 1;
  }
  return 1;
}

function heightBandsFor(structureType: string): string[] {
  if (structureType === "watchtower") {
    return ["base", "midshaft", "lookout", "roof cap"];
  }
  if (structureType === "workshop") {
    return ["foundation", "shop wall", "roofline", "forge corner"];
  }
  if (structureType === "smithy") {
    return ["foundation", "stone bay", "forge hood", "street trim"];
  }
  if (structureType === "bakery") {
    return ["foundation", "shop front", "roofline", "oven corner"];
  }
  if (structureType === "town_house") {
    return ["foundation", "main floor", "upper floor", "roofline"];
  }
  return ["foundation", "wall plate", "roofline"];
}

function motifsFor(structureType: string, styleTags: string[]): string[] {
  const motifs = new Set<string>();
  if (styleTags.includes("tudor")) {
    motifs.add("timber framing");
    motifs.add("projecting upper wall");
  }
  if (styleTags.includes("gothic")) {
    motifs.add("arched openings");
    motifs.add("vertical emphasis");
  }
  if (styleTags.includes("mediterranean")) {
    motifs.add("courtyard edge");
    motifs.add("stucco massing");
  }
  if (structureType === "watchtower") {
    motifs.add("lookout band");
    motifs.add("stone base");
  }
  if (structureType === "workshop") {
    motifs.add("street work bay");
    motifs.add("utility corner");
  }
  if (structureType === "smithy") {
    motifs.add("open forge mouth");
    motifs.add("tool rack edge");
  }
  if (structureType === "bakery") {
    motifs.add("oven nook");
    motifs.add("service counter");
  }
  if (motifs.size === 0) {
    motifs.add("layered roofline");
    motifs.add("facade rhythm");
  }
  return Array.from(motifs).slice(0, 4);
}

function paletteFor(styleTags: string[], biome: string): BuildBrief["materialPalette"] {
  if (styleTags.includes("tudor")) {
    return {
      primary: ["oak_planks", "stripped_oak_log"],
      secondary: ["cobblestone", "stone_bricks"],
      accents: ["dark_oak_stairs", "lantern"],
      fallback: ["spruce_planks", "stone"]
    };
  }
  if (styleTags.includes("gothic") || biome.includes("mountain")) {
    return {
      primary: ["stone_bricks", "cobblestone"],
      secondary: ["deepslate_bricks", "andesite"],
      accents: ["dark_oak_stairs", "iron_bars"],
      fallback: ["stone", "oak_planks"]
    };
  }
  if (styleTags.includes("mediterranean") || biome.includes("desert")) {
    return {
      primary: ["sandstone", "smooth_sandstone"],
      secondary: ["oak_planks", "terracotta"],
      accents: ["spruce_stairs", "lantern"],
      fallback: ["cobblestone", "oak_planks"]
    };
  }
  return {
    primary: ["oak_planks", "cobblestone"],
    secondary: ["spruce_planks", "stone_bricks"],
    accents: ["lantern", "fence"],
    fallback: ["stone", "dirt"]
  };
}

function riskTierFor(structureType: string): BuildBrief["riskTier"] {
  return ["watchtower", "market_stall", "workshop", "smithy", "bakery", "town_house", "storage_annex", "garden_wall", "cottage"].includes(structureType)
    ? "noncritical"
    : "critical";
}

export function translateCandidateToBuildBrief(
  candidate: InspirationCandidate,
  snapshot: RuntimeSnapshot
): BuildBrief {
  const styleTags = inferStyleTags(candidate);
  const structureType = inferStructureType(candidate);
  const footprint = footprintFor(structureType);
  const levels = levelsFor(structureType);
  const keyMotifs = motifsFor(structureType, styleTags);
  const materialPalette = paletteFor(styleTags, snapshot.world.biome);
  const riskTier = riskTierFor(structureType);
  const titleBits = [candidate.sourceTitle, ...styleTags, structureType.replace(/_/g, " ")].filter(Boolean);

  return {
    briefId: `brief-${candidate.candidateId}`,
    candidateId: candidate.candidateId,
    sourceUrl: candidate.sourceUrl,
    sourceTitle: candidate.sourceTitle,
    styleTags,
    structureType,
    footprint,
    heightBands: heightBandsFor(structureType),
    levels,
    keyMotifs,
    materialPalette,
    terrainConstraints: [
      "prefer flat or lightly graded ground",
      "stay within base-expansion radius of the main shelter",
      riskTier === "noncritical" ? "do not block emergency shelter access" : "reserve protected base frontage"
    ],
    placementHints: [
      "align the front face toward the base path or player approach",
      "adapt dimensions to Minecraft block increments",
      `preserve motifs from ${titleBits.join(", ")} while using available materials`
    ],
    buildPhases: defaultPhases(structureType),
    riskTier,
    confidence: 0.76,
    translationRationale: `Style-adapted brief derived from ${candidate.sourceTitle} with ${styleTags.join(", ") || "mixed"} motifs and a ${structureType.replace(/_/g, " ")} footprint.`,
    approvalStatus: riskTier === "noncritical" ? "auto-approved" : "pending-approval",
    translatedAt: new Date().toISOString()
  };
}
