import type { NarrativeTask } from "../../narrative-prompts.js";
import type { NarrativeContextSection, NarrativeTaskContextProfile } from "./types.js";

const ALL_SECTIONS: NarrativeContextSection[] = [
  "persona", "protagonist", "talents", "world", "worldSituation", "actWorld", "mainline", "route", "lore",
  "authorNote",
  "characters", "factDirectory", "facts", "resolvedFacts", "locations", "abilities", "assets", "assetState", "eventMaterials",
  "memories", "digests", "ending", "history", "storyHistory", "raw", "task"
];

const TASK_SECTIONS: Record<NarrativeTask, NarrativeContextSection[]> = {
  origin: ["persona", "protagonist", "talents", "world", "worldSituation", "lore", "task"],
  curation: ["task"],
  horizon: ["persona", "world", "mainline", "route", "lore", "characters", "facts", "history", "task"],
  settlement: ["task"],
  continuity: ["task"],
  planning: ["protagonist", "world", "worldSituation", "mainline", "route", "lore", "storyHistory", "task"],
  observation: ["actWorld", "task"],
  background: ["world", "actWorld", "protagonist", "assetState", "storyHistory", "task"],
  rendering: ["actWorld", "protagonist", "assetState", "storyHistory", "eventMaterials", "task"],
  dynamic: ["actWorld", "protagonist", "assetState", "storyHistory", "eventMaterials", "task"],
  decision: ["actWorld", "protagonist", "assetState", "storyHistory", "eventMaterials", "task"],
  closure: ["protagonist", "storyHistory", "task"],
  ending: ["protagonist", "storyHistory", "ending", "task"]
};

const TASK_HISTORY: Record<NarrativeTask, NarrativeTaskContextProfile["history"]> = {
  origin: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 0, requiredRecentRounds: 0 },
  curation: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 0, requiredRecentRounds: 0 },
  horizon: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 1, requiredRecentRounds: 1 },
  settlement: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 0, requiredRecentRounds: 0 },
  continuity: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 0, requiredRecentRounds: 0 },
  planning: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 0, requiredRecentRounds: 0 },
  observation: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 0, requiredRecentRounds: 0 },
  background: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 0, requiredRecentRounds: 0 },
  rendering: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 0, requiredRecentRounds: 0 },
  dynamic: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 0, requiredRecentRounds: 0 },
  decision: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 0, requiredRecentRounds: 0 },
  closure: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 0, requiredRecentRounds: 0 },
  ending: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 0, requiredRecentRounds: 0 }
};

export function narrativeTaskContextProfile(task: NarrativeTask, planningPurpose?: "initial" | "execute" | "continuation", lifeRestart = false): NarrativeTaskContextProfile {
  if (lifeRestart) return { task, allowedSections:
    ["origin", "background", "rendering", "dynamic", "decision"].includes(task)
      ? ["world", "worldSituation", "actWorld", "talents", "protagonist", "storyHistory", "task"]
      : task === "ending" ? ["protagonist", "storyHistory", "task"] : ["task"],
    history: { includeHeadMemory: false, includeArchive: false, recentRoundLimit: 0, requiredRecentRounds: 0 } };
  return {
    task,
    allowedSections: task === "planning" && planningPurpose
      ? planningPurpose === "initial" ? ["protagonist", "world", "worldSituation", "mainline", "route", "lore", "storyHistory", "task"] : ["actWorld", "protagonist", "storyHistory", "task"]
      : [...(TASK_SECTIONS[task] ?? ALL_SECTIONS), ...(["planning", "background", "rendering", "dynamic", "decision"].includes(task) ? ["protagonist" as const] : [])],
    history: { ...TASK_HISTORY[task] }
  };
}
