import type { NarrativeActOutline, NarrativeEpisodeRecord, NarrativeRunState, StatKey, TurnRecord } from "@reroll/shared";
import type { eventActPreparationScope } from "./act-preparation.js";
import { formatNarrativeDialogue, formatNarrativeExperience } from "../narrative-memory.js";
import { buildNarrativeStoryHistory } from "./story-history.js";

export type NarrativeTurnKind = "background" | "scene";
export type NarrativeTurnCapability = "background" | "scene" | "choice";
export type NarrativeTurnSource = "background" | "scene" | "closure";

export function narrativeTurnKindsForReadiness(earlyLife: boolean, admitted: boolean): NarrativeTurnKind[] {
  return !earlyLife && admitted ? ["scene"] : ["background"];
}

export interface NarrativeSocialForceReference {
  id: string;
  label: string;
  summary: string;
  methods?: string[];
  tensions?: string[];
}

/** Engine-owned facts offered to the planner. None of these fields are model-mutable. */
export interface NarrativeTurnEnvelope {
  eventFlowPreparation?: ReturnType<typeof eventActPreparationScope>;
  callId: string;
  source: NarrativeTurnSource;
  worldId: string;
  currentAge: number;
  sceneAge?: number;
  backgroundAgeRange: { fromAge: number; toAge: number };
  act: { id: string; label: string; prompt: string; objective?: string; closureMeaning?: string };
  actOutline?: NarrativeActOutline;
  capabilities: NarrativeTurnCapability[];
  preparation?: { mode: "transition" | "prepare" | "flow_prepare" | "life_interval";
    lifePurpose?: "daily" | "aftermath";
    lifeRange?: { fromAge: number; throughAge: number };
    aftermathFocus?: { text: string; throughAge: number; continuing: boolean };
    deficits: Array<{ stat: StatKey; label: string; value: number; target: number }> };
  clock: { mode: "advance" | "hold"; sameAgeTurnCount: number; maxSameAgeTurns: number };
}

/** Engine-owned turn/time handoff. This does not ask a model to recall assets. */
export interface NarrativeTurnPlan {
  callId: string;
  turnKind: NarrativeTurnKind;
  presentation: "summary" | "scene" | "choice";
  actOutline?: NarrativeActOutline;
}

export interface NarrativeTurnTime {
  previousAge: number;
  sceneAge: number;
  backgroundAgeRange: NarrativeTurnEnvelope["backgroundAgeRange"];
}

/** Resolve the current age from the committed next-turn handoff, before recall. */
export function resolveNarrativeTurnTime(envelope: NarrativeTurnEnvelope): NarrativeTurnTime {
  return {
    previousAge: envelope.currentAge,
    sceneAge: envelope.clock.mode === "hold" && envelope.clock.sameAgeTurnCount < envelope.clock.maxSameAgeTurns ? envelope.currentAge : envelope.currentAge + 1,
    backgroundAgeRange: { ...envelope.backgroundAgeRange }
  };
}

export function recentCommittedNarrativeChanges(
  state: NarrativeEpisodeRecord[] | (Pick<NarrativeRunState, "episodes" | "memoryEntries"> & Partial<Pick<NarrativeRunState, "memoryDigests">>),
  limit = 3,
  turnRecords: readonly TurnRecord[] = []
): string[] {
  const source = Array.isArray(state) ? { episodes: state, memoryEntries: [], memoryDigests: [] } : state;
  return buildNarrativeStoryHistory({ ...source, memoryDigests: source.memoryDigests ?? [] }, turnRecords)
    .episodes.slice(-limit)
    .map((episode) => formatNarrativeExperience(episode, formatNarrativeDialogue({ ...episode, narrative: episode.narrative ?? "" })));
}

export function narrativeTurnCapabilities(
  earlyLife: boolean,
  allowedTurnKinds: NarrativeTurnKind[]
): NarrativeTurnCapability[] {
  const capabilities: NarrativeTurnCapability[] = [];
  if (allowedTurnKinds.includes("background")) capabilities.push("background");
  if (!earlyLife && allowedTurnKinds.includes("scene")) {
    capabilities.push("scene", "choice");
  }
  return capabilities;
}
