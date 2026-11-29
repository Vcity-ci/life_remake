import type {
  NarrativeMainlineActDefinition,
  NarrativeStoryPackSnapshot,
  NarrativeWorldDefinition,
  ResolvedNarrativeExperience
} from "@reroll/shared";
import { validateNarrativeWorldFactContract } from "./content.js";

const readinessStages: NarrativeMainlineActDefinition["readinessStage"][] = ["opening", "pressure", "climax"];

export function resolveNarrativeExperience(
  world: NarrativeWorldDefinition,
  storyPack: NarrativeStoryPackSnapshot,
  options: { lifeRestart?: boolean } = {}
): ResolvedNarrativeExperience {
  if (world.worldId !== storyPack.worldId) throw new Error("story_pack_world_mismatch");
  if (storyPack.version === 3 || storyPack.version === 4 || storyPack.version === 5) return {
    ...structuredClone(world), storyPack: structuredClone(storyPack),
    mainlineActs: [], mainlineSkeleton: undefined, storyPatterns: [], worldCards: [],
    socialForces: [], narrativeFactions: [], endingBlueprints: []
  };
  const forceLabels = new Map((world.socialForces ?? []).map((force) => [force.id, force.label]));
  const mainlineActs = storyPack.acts.map((act, index): NarrativeMainlineActDefinition => {
    const focus = (storyPack.eventFlow ? [] : [...new Set([...(act.focusForceIds ?? []), ...(storyPack.focusForceIds ?? [])])])
      .map((id) => forceLabels.get(id))
      .filter((label): label is string => Boolean(label));
    return {
      id: act.id,
      label: act.label,
      objective: act.objective,
      closureMeaning: act.payoffMeaning,
      prompt: [
        act.objective,
        focus.length ? `可优先关联的世界力量：${focus.join("、")}。` : ""
      ].filter(Boolean).join(" "),
      readinessStage: readinessStages[index]
    };
  });
  const endingBlueprints = world.endingBlueprints.map((blueprint) => ({
    ...blueprint,
    premise: storyPack.centralConflict
  }));
  const resolved: ResolvedNarrativeExperience = {
    ...structuredClone(world),
    storyPack: structuredClone(storyPack),
    mainlineActs,
    ...(!storyPack.eventFlow && !options.lifeRestart ? { mainlineSkeleton: {
      premise: storyPack.centralConflict,
      opening: storyPack.acts[0].objective,
      pressure: storyPack.acts[1].objective,
      climax: storyPack.acts[2].objective,
      payoff: storyPack.acts[2].payoffMeaning,
      goodEndingDirection: "",
      badEndingDirection: ""
    } } : { mainlineSkeleton: undefined }),
    storyPatterns: [],
    // World cards belong to the world snapshot. Story packs may only reference
    // them, which prevents the same lore from being repeated in two modules.
    worldCards: [...(world.worldCards ?? [])],

    endingBlueprints
  };
  return validateNarrativeWorldFactContract(resolved, options) as ResolvedNarrativeExperience;
}
