import fs from "node:fs/promises";
import type { NarrativeStoryPackDefinition, NarrativeWorldDefinition } from "@reroll/shared";
import { loadNarrativeStoryPack as loadPublishedPack, loadNarrativeStoryPacksForWorld as loadPublishedPacks, validateNarrativeStoryPack } from "../story-packs.js";

const archiveRoot = new URL("../../../../data/narratives/archives/if-catalog-20261201/story-packs/", import.meta.url);

/** Frozen protocol tests read frozen author data, never a route's newly published IF. */
export const loadNarrativeStoryPack: typeof loadPublishedPack = (async (world: NarrativeWorldDefinition, id: string, options: { lifeRestart?: boolean } = {}) => {
  if (options.lifeRestart) return loadPublishedPack(world, id, options);
  if (!id.startsWith(world.worldId + ".") || !/^[a-z0-9.-]+$/.test(id)) return null;
  const file = id === "ancient.frontier-commander" ? new URL("./fixtures/frontier-commander-v2.json", import.meta.url)
    : id === "ancient.sovereign-rise" ? new URL("frozen/ancient.sovereign-rise.v2.json", archiveRoot)
    : new URL(world.worldId + "/" + id.slice(world.worldId.length + 1) + ".json", archiveRoot);
  let pack: NarrativeStoryPackDefinition;
  try { pack = JSON.parse(await fs.readFile(file, "utf8")) as NarrativeStoryPackDefinition; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  if (pack.version !== 2) return null;
  if (pack.eventFlowId) pack.eventFlow = JSON.parse(await fs.readFile(new URL("../../../../data/narratives/event-flows/" + pack.eventFlowId + ".json", import.meta.url), "utf8"));
  return validateNarrativeStoryPack(pack, world);
}) as typeof loadPublishedPack;

export const loadNarrativeStoryPacksForWorld: typeof loadPublishedPacks = (async (world: NarrativeWorldDefinition, options: { lifeRestart?: boolean } = {}) => {
  if (options.lifeRestart) return loadPublishedPacks(world, options);
  const files = await fs.readdir(new URL(world.worldId + "/", archiveRoot));
  const packs = await Promise.all(files.filter(file => file.endsWith(".json"))
    .map(file => loadNarrativeStoryPack(world, world.worldId + "." + file.slice(0, -5))));
  return packs.filter((pack): pack is NarrativeStoryPackDefinition => Boolean(pack))
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
}) as typeof loadPublishedPacks;
