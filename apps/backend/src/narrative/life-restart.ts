import type { NarrativeStoryPackDefinition, NarrativeStoryPackSnapshot, NarrativeWorldDefinition } from "@reroll/shared";
import type { NarrativePromptPlan, NarrativePromptSource } from "../narrative.js";
import type { NarrativeTask } from "../narrative-prompts.js";
import { protagonistParts } from "./protagonist.js";
import { buildNarrativeStoryHistory } from "./story-history.js";

export const LIFE_RESTART_VERSION = 28;
export function isContinuousLife(source: { narrative: { version: number } }): boolean {
  return source.narrative.version === 26 || source.narrative.version === 27 || source.narrative.version === 28;
}

export function currentLifeAct(source: { storyPackSnapshot?: NarrativeStoryPackSnapshot; narrative: { lifeActId?: string } }) {
  const pack = source.storyPackSnapshot;
  if (pack?.version !== 5) return undefined;
  const act = pack.acts.find(item => item.id === source.narrative.lifeActId);
  if (!act) throw new Error("life_act_missing");
  return act;
}

/** Source identity for the round envelope; never creates a planning runtime. */
export function continuousLifeFrame(source: { storyPackSnapshot?: NarrativeStoryPackSnapshot; narrative: { lifeActId?: string } }) {
  const pack = source.storyPackSnapshot;
  if (pack?.version === 5) {
    const act = currentLifeAct(source)!;
    return { id: act.id, label: act.label, prompt: act.development,
      objective: undefined, closureMeaning: undefined, factId: undefined, introduceFactIds: undefined };
  }
  return pack?.version === 3 ? { id: pack.id, label: pack.name, prompt: pack.development,
    objective: undefined, closureMeaning: undefined, factId: undefined, introduceFactIds: undefined } : undefined;
}
export function isLifeRestart(source: { narrative: { version: number } }): boolean {
  return source.narrative.version === 25 || isContinuousLife(source);
}

/** Frozen authoring modules do not belong to the new run snapshot. */
export function lifeRestartStoryPack(value: NarrativeStoryPackDefinition): NarrativeStoryPackDefinition {
  const result = structuredClone(value);
  delete result.eventFlow;
  delete result.eventFlowId;
  delete result.worldCardRefs;
  delete result.focusForceIds;
  for (const act of result.acts) {
    delete act.worldCardRefs;
    delete act.focusForceIds;
    delete act.entryRequirements;
  }
  return result;
}

/** The complete allow-list for narrative input; display records never enter here. */
export function lifeRestartPromptPlan(source: NarrativePromptSource, world: NarrativeWorldDefinition, task: NarrativeTask): NarrativePromptPlan {
  const pack = (world as NarrativeWorldDefinition & { storyPack?: NarrativeStoryPackSnapshot }).storyPack;
  const continuous = isContinuousLife(source);
  const act = pack?.version === 2 ? pack.acts.find(item => item.id === source.narrative.actRuntime?.actId) : undefined;
  const writer = ["origin", "background", "rendering", "dynamic", "decision"].includes(task);
  const history = ["background", "rendering", "dynamic", "decision", "ending"].includes(task);
  const protagonist = ["origin", "background", "rendering", "dynamic", "decision", "ending"].includes(task)
    ? protagonistParts({ ...source, narrative: { ...source.narrative,
      statTierConfig: source.narrative.statTierConfig ?? world.progression?.statTiers,
      statTierPresentation: source.narrative.statTierPresentation ?? world.progression?.statTierPresentation } }, {
        includeLocation: false,
        includeAge: !(continuous && ["background", "rendering", "dynamic", "decision"].includes(task))
      }) : undefined;
  return {
    task, lifeRestart: true, continuousLife: continuous,
    proseStyle: pack?.version === 5 && ["background", "rendering", "dynamic", "decision"].includes(task) ? pack.style : undefined,
    storyBible: writer ? continuous ? world.storyBible : `本局出生时的时代背景：${world.storyBible}` : "",
    worldCoreContext: writer && !continuous && world.worldCore ? [world.worldCore.identity,
      ...(world.worldCore.laws ?? []), world.worldCore.powerStructure, world.worldCore.everydayLife].filter(Boolean).join("\n") : undefined,
    lifeStage: writer && pack?.version === 5 ? (() => {
      const current = currentLifeAct({ narrative: source.narrative, storyPackSnapshot: pack })!;
      return { sourceId: `story-pack:${pack.id}:act:${current.id}`, setting: current.setting,
        development: current.development, goal: current.goal,
        completed: Boolean(source.goalCompletion?.continued) };
    })() : undefined,
    actBackground: writer && pack?.version !== 5 ? pack?.version === 3
      ? `本局特色设定：${pack.setting}\n人生发展：${pack.development}\n人生目标：${pack.goal}`
      : [pack?.version === 2 ? `本局命运底色：${pack.centralConflict}` : "",
          task !== "origin" && act ? `当前阶段：${act.label}。${act.objective}` : ""].filter(Boolean).join("\n") : undefined,
    protagonist: task === "origin" && protagonist ? { ...protagonist, currentState: "" } : protagonist,
    storyHistory: history ? buildNarrativeStoryHistory(source.narrative, source.turnRecords) : undefined,
    activeLore: [], activeWorldCardSources: [], eventWorldCards: [], activeCharacters: [],
    plotEssentials: [], activeThreads: [], factDirectory: [], scene: "", authorNote: "", ending: ""
  };
}
