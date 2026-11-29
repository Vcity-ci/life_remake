import fs from "node:fs/promises";
import path from "node:path";
import type {
  NarrativeStoryPackDefinition,
  NarrativeLifeStoryPackDefinition,
  NarrativeStagedLifeStoryPackDefinition,
  NarrativeArchivedStagedLifeStoryPackDefinition,
  NarrativeStoryPackSnapshot,
  NarrativeWorldDefinition,
  PublicStoryPackOption
} from "@reroll/shared";
import { resolveProjectRoot } from "./project-root.js";
import { validateNarrativeEventFlow } from "./narrative/event-flow.js";
import { lifeRestartStoryPack } from "./narrative/life-restart.js";

const storyPackRoot = path.resolve(resolveProjectRoot(import.meta.url), "data", "narratives", "story-packs");

async function jsonFiles(root: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    const nested = await Promise.all(entries.map(async (entry) => {
      const target = path.resolve(root, entry.name);
      if (entry.isDirectory()) return jsonFiles(target);
      return entry.isFile() && entry.name.endsWith(".json") ? [target] : [];
    }));
    return nested.flat().sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim());
}

function stringList(value: unknown, min = 0): value is string[] {
  return Array.isArray(value) && value.length >= min && value.every(nonEmpty);
}

export function validateNarrativeStoryPack(value: NarrativeStoryPackDefinition, world: NarrativeWorldDefinition, options?: { lifeRestart?: boolean }): NarrativeStoryPackDefinition;
export function validateNarrativeStoryPack(value: NarrativeLifeStoryPackDefinition, world: NarrativeWorldDefinition, options?: { lifeRestart?: boolean }): NarrativeLifeStoryPackDefinition;
export function validateNarrativeStoryPack(value: NarrativeStagedLifeStoryPackDefinition, world: NarrativeWorldDefinition, options?: { lifeRestart?: boolean }): NarrativeStagedLifeStoryPackDefinition;
export function validateNarrativeStoryPack(value: NarrativeArchivedStagedLifeStoryPackDefinition, world: NarrativeWorldDefinition, options?: { lifeRestart?: boolean }): NarrativeArchivedStagedLifeStoryPackDefinition;
export function validateNarrativeStoryPack(
  value: NarrativeStoryPackSnapshot,
  world: NarrativeWorldDefinition,
  options: { lifeRestart?: boolean } = {}
): NarrativeStoryPackSnapshot {
  if (value?.version === 4 || value?.version === 5) {
    const perAct = value.version === 5;
    const forbidden = ["development", "goal", "centralConflict", "entryLens", "eventFlow", "eventFlowId", "worldCardRefs", "focusForceIds", "endingDirections"];
    if (value.worldId !== world.worldId || ![value.id, value.revision, value.name, value.tagline, value.summary].every(nonEmpty) ||
        (perAct ? "setting" in value || (value.style !== undefined && !nonEmpty(value.style)) : !nonEmpty(value.setting)) ||
        forbidden.some(key => key in value) || !Array.isArray(value.acts) || value.acts.length !== 3 ||
        new Set(value.acts.map(act => act?.id)).size !== 3 || value.acts.some(act => !act ||
          Object.keys(act).some(key => !["id", "label", "development", "goal", ...(perAct ? ["setting"] : [])].includes(key)) ||
          ![act.id, act.label, act.development, act.goal, ...(perAct ? [(act as { setting?: string }).setting] : [])].every(nonEmpty) || !act.id.startsWith(value.id + "."))) {
      throw new Error("life_story_pack_invalid");
    }
    return structuredClone(value);
  }
  if (value?.version === 3) {
    if (value.worldId !== world.worldId || ![value.id, value.revision, value.name, value.tagline,
      value.summary, value.setting, value.development, value.goal].every(nonEmpty) ||
      ["acts", "eventFlow", "eventFlowId", "worldCardRefs", "focusForceIds"].some(key => key in value)) {
      throw new Error("life_story_pack_invalid");
    }
    return structuredClone(value);
  }
  if (options.lifeRestart) return validateNarrativeStoryPack(lifeRestartStoryPack(value), world);
  if (Object.prototype.hasOwnProperty.call(value, "worldCards")) {
    throw new Error(`${value?.id ?? "unknown"}_story_pack_embedded_world_cards_not_supported`);
  }
  if (!value || value.version !== 2 || !nonEmpty(value.id) || value.id.length > 160 || !nonEmpty(value.revision) || value.worldId !== world.worldId) {
    throw new Error("story_pack_identity_invalid");
  }
  if (!nonEmpty(value.name) || !nonEmpty(value.tagline) || !nonEmpty(value.summary) ||
      !nonEmpty(value.centralConflict) || !nonEmpty(value.entryLens) ||
      !Array.isArray(value.acts) || value.acts.length !== 3) {
    throw new Error(`${value.id}_story_pack_content_invalid`);
  }
  const forceIds = new Set([
    ...(world.socialForces ?? []).map((force) => force.id),
    ...(world.narrativeFactions ?? []).map((force) => force.id)
  ]);
  if (!value.eventFlowId && value.focusForceIds?.some((id) => !forceIds.has(id))) {
    throw new Error(`${value.id}_story_pack_force_reference_invalid`);
  }
  const knownCardIds = new Set((world.worldCards ?? []).map((card) => card.id));
  const invalidPackCardRef = value.worldCardRefs?.find((id) => !knownCardIds.has(id));
  if (invalidPackCardRef) {
    throw new Error(`${value.id}_story_pack_world_card_reference_invalid:${invalidPackCardRef}`);
  }
  const actIds = new Set<string>();
  if (Object.prototype.hasOwnProperty.call(value, "endingDirections")) throw new Error(`${value.id}_story_pack_root_ending_not_supported`);
  for (const act of value.acts) {
    if (!nonEmpty(act.id) || !act.id.startsWith(`${value.id}.`) || actIds.has(act.id) ||
        !nonEmpty(act.label) || !nonEmpty(act.objective) ||
        Object.entries(act.entryRequirements ?? {}).some(([key, target]) => !["intelligence", "charisma", "family", "fortune", "physique"].includes(key) || !Number.isFinite(target) || target! <= 0) ||
        !nonEmpty(act.payoffMeaning) ||
        (!value.eventFlowId && act.focusForceIds?.some((id) => !forceIds.has(id))) ||
        act.worldCardRefs?.some((id) => !knownCardIds.has(id))) {
      throw new Error(`${value.id}_story_pack_act_invalid:${act?.id ?? "unknown"}`);
    }
    actIds.add(act.id);
    if (act.endingDirections) {
      const directions = act.endingDirections;
      if (Object.keys(directions).some(key => !["closureBoundary", "good", "normal", "bad"].includes(key)) ||
          !["good", "normal", "bad"].some(key => key in directions)) throw new Error(`${value.id}_story_pack_ending_invalid:${act.id}`);
      for (const polarity of ["good", "normal", "bad"] as const) {
        if (directions[polarity] !== undefined && !stringList(directions[polarity], 1)) throw new Error(`${value.id}_story_pack_ending_invalid:${act.id}:${polarity}`);
      }
      if (directions.closureBoundary !== undefined && !nonEmpty(directions.closureBoundary)) throw new Error(`${value.id}_story_pack_ending_boundary_invalid:${act.id}`);
    }
  }
  if (!value.acts.at(-1)?.endingDirections) throw new Error(`${value.id}_story_pack_final_ending_missing`);
  if (value.eventFlowId) {
    if (value.eventFlowId !== value.id || !value.eventFlow) throw new Error("story_pack_event_flow_missing");
    value.eventFlow = validateNarrativeEventFlow(value.eventFlow, value);
    for (const group of value.eventFlow.groups) for (const event of group.events) {
      const invalid = event.worldCardRefs?.find(id => !knownCardIds.has(id));
      if (invalid) throw new Error(`${value.id}_event_world_card_reference_invalid:${event.id}:${invalid}`);
      const life = event.lifeBefore;
      const maxSegmentYears = world.progression?.backgroundPacing?.maxYears ?? 3;
      if (life?.aftermathFocuses && life.maxYears > life.aftermathFocuses.length * maxSegmentYears) {
        throw new Error(`${value.id}_event_aftermath_span_invalid:${event.id}`);
      }
    }
  }
  const result = structuredClone(value);
  if (result.eventFlowId) {
    delete result.focusForceIds;
    for (const act of result.acts) delete act.focusForceIds;
  }
  return result;
}

export function loadNarrativeStoryPacksForWorld(world: NarrativeWorldDefinition, options: { lifeRestart: true }): Promise<NarrativeStagedLifeStoryPackDefinition[]>;
export function loadNarrativeStoryPacksForWorld(world: NarrativeWorldDefinition, options?: { lifeRestart?: false }): Promise<NarrativeStoryPackDefinition[]>;
export function loadNarrativeStoryPacksForWorld(world: NarrativeWorldDefinition, options?: { lifeRestart?: boolean }): Promise<NarrativeStoryPackSnapshot[]>;
export async function loadNarrativeStoryPacksForWorld(
  world: NarrativeWorldDefinition,
  options: { lifeRestart?: boolean } = {}
): Promise<NarrativeStoryPackSnapshot[]> {
  if (world.version < 10) return [];
  const files = await jsonFiles(storyPackRoot);
  const packs: NarrativeStoryPackSnapshot[] = [];
  const ids = new Set<string>();
  for (const file of files) {
    try {
      const raw = JSON.parse(await fs.readFile(file, "utf8")) as NarrativeStoryPackSnapshot;
      if (raw.worldId !== world.worldId) continue;
      // Only the current contract is published; older snapshots remain read-only.
      if (options.lifeRestart ? raw.version !== 5 : raw.version !== 2) continue;
      if (raw.eventFlowId && !options.lifeRestart) {
        if (raw.eventFlowId !== raw.id || !/^[a-z0-9.-]+$/.test(raw.eventFlowId)) throw new Error("story_pack_event_flow_id_invalid");
        raw.eventFlow = JSON.parse(await fs.readFile(path.resolve(storyPackRoot, "..", "event-flows", raw.eventFlowId + ".json"), "utf8"));
      }
      const pack = raw.version === 5 ? validateNarrativeStoryPack(raw, world, options)
        : raw.version === 2 ? validateNarrativeStoryPack(raw, world, options) : undefined;
      if (!pack) continue;
      if (ids.has(pack.id)) throw new Error(`story_pack_id_duplicate:${pack.id}`);
      ids.add(pack.id);
      packs.push(pack);
    } catch (error) {
      console.error("[story-pack:load]", { file, error });
    }
  }
  return packs.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
}

export function loadNarrativeStoryPack(world: NarrativeWorldDefinition, storyPackId: string, options: { lifeRestart: true }): Promise<NarrativeStagedLifeStoryPackDefinition | null>;
export function loadNarrativeStoryPack(world: NarrativeWorldDefinition, storyPackId: string, options?: { lifeRestart?: false }): Promise<NarrativeStoryPackDefinition | null>;
export function loadNarrativeStoryPack(world: NarrativeWorldDefinition, storyPackId: string, options?: { lifeRestart?: boolean }): Promise<NarrativeStoryPackSnapshot | null>;
export async function loadNarrativeStoryPack(
  world: NarrativeWorldDefinition,
  storyPackId: string,
  options: { lifeRestart?: boolean } = {}
): Promise<NarrativeStoryPackSnapshot | null> {
  const packs = await loadNarrativeStoryPacksForWorld(world, options);
  return packs.find((pack) => pack.id === storyPackId) ?? null;
}

export function toPublicStoryPackOption(pack: NarrativeStoryPackSnapshot): PublicStoryPackOption {
  return {
    id: pack.id,
    revision: pack.revision,
    worldId: pack.worldId,
    name: pack.name,
    tagline: pack.tagline,
    summary: pack.summary
  };
}
