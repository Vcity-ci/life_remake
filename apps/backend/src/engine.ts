import { validateNarrativeEffects } from "./narrative-attributes.js";
import { resolveNarrativeStatTiers, resolveNarrativeStatLabels, resolveNarrativeSurvivalTier, resolveNarrativeSurvivalTierBounds } from "./narrative-stats.js";
export { resolveNarrativeStatTierBounds, resolveNarrativeStatTiers, resolveNarrativeStatLabels } from "./narrative-stats.js";
import seedrandom from "seedrandom";
import { isContinuousLife, continuousLifeFrame } from "./narrative/life-restart.js";
import type { NarrativeMainlineActDefinition } from "@reroll/shared";
import { commitNarrativeMemory } from "./narrative-memory.js";
import { commitNarrativeActCanon } from "./narrative/commit.js";
import { registerNarrativeParticipants, formatNarrativeRelationship } from "./narrative-characters.js";
import { factUpdateContract, parseFactUpdates, prepareNarrativeFactUpdates, normalizeNarrativeHandoffFact, narrativeActFacts } from "./narrative-continuity.js";
import { createHash } from "node:crypto";
import { choiceProbability, rollChoice } from "./choice-check.js";
import { bindEventFlowText, currentEventFlowStep, visibleEventDecisionOptions, eventFlowAttributeRewards, effectiveAttributeRewards, eventFlowEnding, validateEventFlowSceneSource } from "./narrative/event-flow.js";
import { protagonistIntroduction, statNames } from "./narrative/protagonist.js";
import { ACT_TRANSITION_LIMIT } from "./narrative/act-preparation.js";
import type { DirectedDecisionNarrativeOutcome } from "./ai.js";
import type {
  AgeThreshold,
  ChoiceRoll,
  AscensionState,
  BackgroundCard,
  DecisionType,
  DifficultyConfig,
  EventDefinition,
  GameplayTuning,
  ItemDefinition,
  ItemInstance,
  NarrativeComponentDefinition,
  NarrativeDecisionBrief,
  NarrativeAttributeEffect,
  NarrativeAttributePolicy,
  NarrativeCharacterRelationship,
  NarrativeDynamicCharacter,
  NarrativeFactUpdates,
  NarrativeRelationshipUpdate,
  NarrativeIntent,
  NarrativeSceneArchetype,
  MilestoneChoice,
  NarrativeRunState,
  NarrativeConfirmedEnding,
  NarrativeSurvivalStatTier,
  NarrativeStoryPackSnapshot,
  NarrativeSurvivalRule,
  NarrativeThreadState,
  NarrativeWorldDefinition,
  PassiveEffect,
  PublicMilestoneChoice,
  PublicRunState,
  PublicSurvivalCrisis,
  PublicTimelineEntry,
  RunPhase,
  RunState,
  StartRunRequest,
  StatKey,
  StoryCompletenessBuffer,
  StoryDirectionDefinition,
  StoryDirectorState,
  StoryFactDefinition,
  StoryFactEffect,
  StoryFactLedger,
  StoryFactRecord,
  Stats,
  TimelineEntry,
  TurnRecord,
  SurvivalChoice,
  WorldConfig,
  YearEvent
} from "@reroll/shared";
import { createDefaultGameplayTuning } from "@reroll/shared";
import { publicNarrativeAssetsSnapshot } from "./narrative-assets.js";
import type { AiConversationState } from "./conversation.js";
import {
  applyNarrativeEvent,
  assessEnding,
  assessClosureReadiness,
  canAdvanceNarrativeComponent,
  createNarrativeRunState,
  ensureNarrativeRunState,
  ensureNarrativeActRuntime,
  advanceNarrativeAct,
  getNarrativeRouteProgress,
  isNarrativeMainlineActEntryReady,
  isNarrativeStageReady,
  isNarrativeWorldStageReady,
  isNarrativeEndingEligible,
  lockNarrativeEnding,
  recordNarrativeSceneDecision,
  refreshNarrativeMainlineCompletion,
  setNarrativeEndingState
} from "./narrative.js";

interface EngineContext {
  world: WorldConfig;
  difficulty: DifficultyConfig;
  cards: BackgroundCard[];
  tuning: GameplayTuning;
  narrativeEnabled?: boolean;
  storyPack?: NarrativeStoryPackSnapshot;
}

type Rng = () => number;
type CoreStatKey = "intelligence" | "charisma" | "family" | "fortune";
interface NarrativeReservoirState {
  queued: TimelineEntry[];
  revealedCount: number;
  revealedAge: number;
  revealedAgeStage: AgeThreshold;
  phase: RunPhase;
  pendingRequestIds: string[];
}

export interface ApprovedNarrativeAttributeOutcome {
  effects: NarrativeAttributeEffect[];
}

export interface PendingDirectedDecisionPolicy extends NarrativeAttributePolicy {}

export function getPendingDirectedDecisionPolicy(
  run: InternalRunState,
  decision: string
): PendingDirectedDecisionPolicy | undefined {
  if (run.nextMilestoneChoice?.mode === "direct") return { allowedStats: allStatKeys, allowedBands: ["light", "medium"], allowedDirections: ["up", "down"], minEffects: 0, maxEffects: 2 };
  return run.pendingDynamicScene ? dynamicDecisionPolicies()[decision as DecisionType] : run.pendingDirectedDecisionPolicy?.[decision as DecisionType];
}

interface DirectedDecisionEffect {
  success: Partial<Record<StatKey, number>>;
  failure: Partial<Record<StatKey, number>>;
}

export interface DirectedEventCandidate {
  definition: EventDefinition;
  /** Route selected by the model for this concrete material. */
  routeId?: string;
  kind: "normal" | "milestone";
  score: number;
  preview: {
    statChanges: Partial<Record<StatKey, number>>;
    item?: ItemInstance;
    decisionEffects?: Record<DecisionType, DirectedDecisionEffect>;
  };
}

export interface DirectedFocusOption {
  id: string;
  storyPosition?: EventDefinition["storyPosition"];
  candidateCount: number;
  weight: number;
}

export interface DirectedNarrativeComponentFocus {
  id: string;
  label: string;
  hint: string;
  candidateCount: number;
  weight: number;
}

export interface DirectedSceneArchetypeOption {
  id: string;
  label: string;
  description: string;
  candidateCount: number;
}

export interface DirectedMilestonePresentation {
  background: string;
  optionOverrides: Array<{
    id: DecisionType;
    label: string;
    description: string;
    abilityRefs?: string[];
    locationDirective?: {
      mode: "stay" | "revisit" | "move";
      locationRef?: string;
      purpose?: string;
    };
  }>;
}

export interface DirectedStoryDirection {
  id: string;
  label: string;
  summary: string;
  focusTags: string[];
  storyPosition?: EventDefinition["storyPosition"];
  candidateCount: number;
  weight: number;
}
const coreStatKeys: CoreStatKey[] = ["intelligence", "charisma", "family", "fortune"];
const allStatKeys: StatKey[] = [...coreStatKeys, "physique"];
const storyPositions = ["origin", "accumulation", "pressure", "turn", "resolution"] as const;
const DIRECTOR_EVENT_POOL_SIZE = 16;
const DIRECTOR_FOCUS_OPTION_LIMIT = 6;
const CORE_STAT_MIN = -30;
const STAT_MAX = 100;

export interface InternalRunState extends RunState {
  goalCompletion?: import("@reroll/shared").NarrativeGoalCompletion;
  pendingLifeFinalization?: { sourceEventId: string; nextClock: "hold" | "advance";
    observation?: import("@reroll/shared").NarrativeLifeObservation };
  lifeFinishRequested?: boolean;
  /** Generated prose survives settlement/commit retries without replaying the writer. */
  pendingLifeTurn?: { actId: string; age: number; scene: import("./ai.js").DynamicNarrativeSceneResult };
  seed: number;
  endAge: number;
  negativeStreaks: Record<CoreStatKey, number>;
  yearsSinceLastMilestone: number;
  tuningSnapshot: GameplayTuning;
  aiConversation?: AiConversationState;
  story: StoryDirectorState;
  narrative: NarrativeRunState;
  /** The world package which enabled the narrative runtime for this run. */
  narrativeWorldId?: string;
  storyPackId?: string;
  storyPackRevision?: string;
  storyPackSnapshot?: NarrativeStoryPackSnapshot;
  /** Local authoring provenance and authored background, copied by saves and branches. */
  localIfContent?: { source: "local"; worldBackground?: string };
  pendingDirectedDecisionEffects?: Record<DecisionType, DirectedDecisionEffect>;
  pendingDirectedDecisionPolicy?: Record<DecisionType, PendingDirectedDecisionPolicy>;
  pendingDirectedDecisionDirections?: Record<DecisionType, StoryDirectionDefinition>;
  pendingDirectedDecisionFactEffects?: Partial<Record<DecisionType, StoryFactEffect>>;
  /** Post-commit observation and time handoff, preserved across rescue and retry. */
  pendingActFinalization?: {
    actId: string;
    sourceEventId: string;
    nextClock: "hold" | "advance";
    observation?: import("@reroll/shared").NarrativeActObservation;
    /** Independent planning result, saved separately from closure observation. */
    nextFlowId?: string;
    nextEventId?: string;
    /** One maintenance attempt at this completed group; failures wait for the next group. */
    assetsAttempted?: boolean;
    eventFlow?: import("@reroll/shared").NarrativeEventFlowSource;
  };
  choiceExecution?: {
    choiceId: string;
    mode?: "check" | "direct";
    optionId?: string;
    roll?: ChoiceRoll;
    rendered?: Omit<DirectedDecisionNarrativeOutcome, "effects">;
    outcome?: DirectedDecisionNarrativeOutcome;
    attemptId?: string;
    applied?: { event: YearEvent; sourceEventId: string; factIds: string[] };
    assetsSynced?: boolean;
    resultTurnId?: string;
  };
  pendingDynamicScene?: {
    id: string;
    patternIds: string[];
    forceIds: string[];
    mainlineActId: string;
    factId?: string;
    characterIds?: string[];
    factIds?: string[];
    locationIds?: string[];
    abilityIds?: string[];
    worldCardIds?: string[];
    eventWorldCards?: Array<{ id: string; title: string; text: string }>;
    decisionBrief?: NarrativeDecisionBrief;
    eventFlow?: import("@reroll/shared").NarrativeEventFlowSource;
  };
  narrativeReservoir: NarrativeReservoirState;
  turnRecords: TurnRecord[];
  survival: {
    stageId?: string;
    lowPhysiqueYears: number;
  };
  survivalCrisis?: {
    id: string;
    age: number;
    stageId: string;
    stageLabel: string;
    lowPhysiqueMax: number;
    lowPhysiqueYears: number;
    triggerRisk: number;
    cause: string;
    source?: "choice";
    narrative?: string;
    action?: string;
    locationId?: string;
  };
}

const defaultAgeThresholds: AgeThreshold[] = [
  { id: "child", label: "幼年", min: 0, max: 12 },
  { id: "youth", label: "青年", min: 13, max: 29 },
  { id: "prime", label: "壮年", min: 30, max: 44 },
  { id: "middle", label: "中年", min: 45, max: 59 },
  { id: "elder", label: "老年", min: 60, max: Number.MAX_SAFE_INTEGER }
];

function clamp(num: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, num));
}

function cloneStats(stats: Stats): Stats {
  return {
    intelligence: stats.intelligence,
    charisma: stats.charisma,
    family: stats.family,
    fortune: stats.fortune,
    physique: stats.physique
  };
}

function randomInt(rng: Rng, min: number, max: number): number {
  return Math.floor(rng() * (max - min + 1)) + min;
}

function createStoryCompletenessBuffer(): StoryCompletenessBuffer {
  return {
    origin: 0,
    accumulation: 0,
    pressure: 0,
    turn: 0,
    resolution: 0
  };
}

function createStoryFactLedger(): StoryFactLedger {
  return {
    version: 1,
    facts: [],
    openQuestion: [],
    stakes: [],
    commitment: [],
    cost: [],
    relationshipChange: [],
    resolvedFactIds: [],
    blockedFactIds: []
  };
}

function normalizeStoryFactLedger(input: StoryFactLedger | undefined): StoryFactLedger {
  const empty = createStoryFactLedger();
  const source = input?.version === 1 ? input : empty;
  const statuses = new Set(["open", "resolved", "blocked"]);
  const kinds = new Set(["open_question", "stake", "commitment", "cost", "relationship_change", "experience"]);
  const facts = Array.isArray(source.facts)
    ? source.facts
      .filter((fact): fact is StoryFactRecord => Boolean(
        fact?.id && fact?.label && fact?.sourceEventId && kinds.has(fact.kind) && statuses.has(fact.status)
      ))
      .map(normalizeNarrativeHandoffFact)
      .map((fact) => ({
        ...fact,
        id: fact.id.trim(),
        label: fact.label.trim(),
        sourceEventId: fact.sourceEventId.trim(),
        introducedAge: Math.max(0, Number(fact.introducedAge) || 0),
        lastTouchedAge: Math.max(0, Number(fact.lastTouchedAge) || 0),
        actId: fact.actId?.trim().slice(0, 120),
        routeIds: Array.from(new Set(fact.routeIds ?? [])).slice(0, 6),
        factionIds: Array.from(new Set(fact.factionIds ?? [])),
        characterIds: Array.from(new Set(fact.characterIds ?? [])),
        locationIds: Array.from(new Set(fact.locationIds ?? [])),
        abilityIds: Array.from(new Set(fact.abilityIds ?? []))
      }))
    : [];
  const resolvedFactIds = Array.from(new Set([
    ...(source.resolvedFactIds ?? []),
    ...facts.filter((fact) => fact.status === "resolved").map((fact) => fact.id)
  ]));
  const blockedFactIds = Array.from(new Set([
    ...(source.blockedFactIds ?? []),
    ...facts.filter((fact) => fact.status === "blocked").map((fact) => fact.id)
  ])).slice(-64);
  const openFacts = facts.filter((fact) => fact.status === "open");
  const idsForKind = (kind: StoryFactRecord["kind"]): string[] => openFacts
    .filter((fact) => fact.kind === kind)
    .map((fact) => fact.id)
    .slice(-24);
  return {
    version: 1,
    facts,
    openQuestion: idsForKind("open_question"),
    stakes: idsForKind("stake"),
    commitment: idsForKind("commitment"),
    cost: idsForKind("cost"),
    relationshipChange: idsForKind("relationship_change"),
    resolvedFactIds,
    blockedFactIds
  };
}

function hydrateFactLedgerFromLegacyState(story: StoryDirectorState, narrative: NarrativeRunState): void {
  const ledger = story.factLedger;
  if (!ledger || ledger.facts.length > 0 || (story.seenEventIds?.length ?? 0) === 0) return;
  const facts: StoryFactRecord[] = narrative.threads.map((thread) => ({
    id: `legacy:thread:${thread.id}`,
    kind: "open_question",
    label: "一条已发生、仍会影响后续的旧事。",
    priority: 1,
    threadId: thread.id,
    status: thread.status === "resolved" ? "resolved" : "open",
    introducedAge: thread.openedAge,
    lastTouchedAge: thread.lastTouchedAge,
    sourceEventId: "legacy-save",
    resolvedAge: thread.status === "resolved" ? thread.lastTouchedAge : undefined
  }));
  if (story.committedDirectionIds.length > 0) {
    const directionId = story.activeDirectionId ?? story.committedDirectionIds.at(-1)!;
    const age = story.lastDirectionCommitAge ?? 0;
    facts.push({
      id: `legacy:commitment:${directionId}`,
      kind: "commitment",
      label: "人物曾在关键关口作出承诺。",
      routeIds: [directionId],
      status: "open",
      introducedAge: age,
      lastTouchedAge: age,
      sourceEventId: "legacy-save"
    }, {
      id: `legacy:cost:${directionId}`,
      kind: "cost",
      label: "此前的取舍留下了需要承担的代价。",
      routeIds: [directionId],
      status: "open",
      introducedAge: age,
      lastTouchedAge: age,
      sourceEventId: "legacy-save"
    });
  }
  story.factLedger = normalizeStoryFactLedger({ ...ledger, facts });
}

function applyStoryFactEffect(
  story: StoryDirectorState,
  effect: StoryFactEffect | undefined,
  age: number,
  sourceEventId: string
): void {
  if (!effect) return;
  const ledger = story.factLedger ?? (story.factLedger = createStoryFactLedger());
  const byId = new Map(ledger.facts.map((fact) => [fact.id, fact]));
  for (const source of effect.introduce ?? []) {
    if (!source.id?.trim() || !source.label?.trim()) continue;
    const existing = byId.get(source.id);
    if (existing) {
      if (existing.status === "open") existing.lastTouchedAge = age;
      continue;
    }
    const fact: StoryFactRecord = {
      id: source.id.trim(),
      kind: source.kind,
      label: source.label.trim(),
      priority: source.priority,
      actId: source.actId,
      threadId: source.threadId,
      routeIds: source.routeIds?.slice(0, 6),
      factionIds: source.factionIds,
      characterIds: source.characterIds,
      locationIds: source.locationIds,
      abilityIds: source.abilityIds,
      status: "open",
      introducedAge: age,
      lastTouchedAge: age,
      sourceEventId
    };
    ledger.facts.push(fact);
    byId.set(fact.id, fact);
  }
  for (const id of effect.modifyFactIds ?? []) {
    const fact = byId.get(id);
    if (fact?.status === "open") fact.lastTouchedAge = age;
  }
  for (const id of effect.resolveFactIds ?? []) {
    const fact = byId.get(id);
    if (fact?.status === "open") {
      fact.status = "resolved";
      fact.lastTouchedAge = age;
      fact.resolvedAge = age;
    }
  }
  for (const id of effect.blockFactIds ?? []) {
    const fact = byId.get(id);
    if (fact?.status === "open") {
      fact.status = "blocked";
      fact.lastTouchedAge = age;
    }
  }
  story.factLedger = normalizeStoryFactLedger(ledger);
}

/**
 * Commits continuity-maintained events without granting control over authored
 * world-mainline facts. Act completion remains engine-owned.
 */
export function applyNarrativeFactUpdates(
  run: InternalRunState,
  updates: NarrativeFactUpdates | undefined,
  context: { sourceEventId: string; actId?: string; routeId?: string; factionId?: string; characterIds?: string[] }
): string[] {
  if (!updates) return [];
  const story = run.story;
  const ledger = story.factLedger = normalizeStoryFactLedger(story.factLedger);
  const prepared = prepareNarrativeFactUpdates(run.runId, context.sourceEventId, updates)!;
  const contract = factUpdateContract([...ledger.facts.filter((fact) => fact.status !== "blocked").map((fact) => fact.id), ...prepared.introduce.map((fact) => fact.id!)]);
  const accepted = parseFactUpdates(prepared, contract, true)!;
  const introduced = accepted.introduce.map((fact, index) => ({
    id: fact.id!,
    kind: fact.kind, label: fact.label, priority: fact.priority ?? 2,
    actId: fact.actId ?? context.actId,
    routeIds: context.routeId ? [context.routeId] : undefined,
    factionIds: fact.factionIds ?? (context.factionId ? [context.factionId] : undefined),
    characterIds: fact.characterIds ?? context.characterIds,
    locationIds: fact.locationIds,
    abilityIds: fact.abilityIds
  }));
  const touched = Array.from(new Set([...accepted.touchFactIds, ...(accepted.progress ?? []).map((entry) => entry.factId)]));
  const resolved = Array.from(new Set([...accepted.resolveFactIds, ...(accepted.resolutions ?? []).map((entry) => entry.factId),
    ...introduced.filter((_, index) => accepted.introduce[index].status === "resolved").map((fact) => fact.id)]));
  for (const [index, fact] of introduced.entries()) {
    const source = accepted.introduce[index];
    applyStoryFactEffect(story, { introduce: [fact], ...(source.status === "resolved" ? { resolveFactIds: [fact.id] } : {}) }, source.age ?? run.age, source.sourceEventId ?? context.sourceEventId);
  }
  applyStoryFactEffect(story, { modifyFactIds: touched, resolveFactIds: resolved }, run.age, context.sourceEventId);
  const affected = Array.from(new Set([...introduced.map((fact) => fact.id), ...touched, ...resolved]));
  for (const fact of story.factLedger!.facts) {
    if (!affected.includes(fact.id)) continue;
    const progress = accepted.progress?.find((entry) => entry.factId === fact.id);
    const resolution = accepted.resolutions?.find((entry) => entry.factId === fact.id);
    const source = resolution ?? progress ?? accepted.introduce.find((entry) => entry.id === fact.id);
    for (const key of ["characterIds", "locationIds", "abilityIds", "factionIds"] as const) {
      if (source?.[key] !== undefined) fact[key] = [...source[key]!];
    }
    fact.lastSourceEventId = source?.sourceEventId ?? context.sourceEventId;
    fact.lastTouchedAge = source?.age ?? run.age;
    if (fact.status === "resolved" && source?.age !== undefined) fact.resolvedAge = source.age;
    if (progress) fact.progressSummary = progress.summary;
    if (resolution) fact.resolutionSummary = resolution.summary;
    if (fact.status === "resolved" && !fact.resolutionSummary) fact.resolutionSummary = fact.progressSummary ?? fact.label;
  }
  return affected;
}

export function applyNarrativeRelationshipUpdates(
  run: InternalRunState, updates: NarrativeRelationshipUpdate[] | undefined, factIds: string[] = [], when = { age: run.age }
): void {
  for (const update of updates ?? []) {
    const character = run.narrative.dynamicCharacters.find((entry) => entry.id === update.characterRef);
    if (!character) throw new Error("relationship_reference_invalid");
    const before = JSON.stringify(character);
    const relationshipChanged = (update.stance !== undefined && update.stance !== character.relationship?.stance) ||
      (update.summary !== undefined && (update.summary || undefined) !== character.relationship?.summary);
    if (relationshipChanged) character.relationship = {
      ...character.relationship,
      ...(update.stance !== undefined ? { stance: update.stance } : {}),
      ...(update.summary !== undefined ? { summary: update.summary || undefined } : {}),
      relatedFactIds: Array.from(new Set([...(character.relationship?.relatedFactIds ?? []), ...factIds])),
      lastChangedAge: when.age
    };
    if (update.status) character.status = update.status;
    if (update.role !== undefined) character.role = update.role || undefined;
    if (update.description !== undefined) character.description = update.description || undefined;
    if (update.condition !== undefined) character.condition = update.condition || undefined;
    if (update.factionId !== undefined) character.factionId = update.factionId || undefined;
    if (update.pendingDetails !== undefined) character.pendingDetails = update.pendingDetails;
    if (JSON.stringify(character) !== before) delete character.retired;
  }
  run.narrative.activeCharacterIds = Array.from(new Set([
    ...run.narrative.activeCharacterIds,
    ...(updates ?? []).filter((update) => update.status === "active").map((update) => update.characterRef)
  ])).filter((id) => !run.narrative.dynamicCharacters.some((character) => character.id === id && (character.status !== "active" || character.retired)));
}

function hasOpenFact(story: StoryDirectorState, id: string): boolean {
  return story.factLedger?.facts.some((fact) => fact.id === id && fact.status === "open") ?? false;
}

function hasEstablishedFact(story: StoryDirectorState, id: string): boolean {
  return story.factLedger?.facts.some((fact) => fact.id === id && fact.status !== "blocked") ?? false;
}

function narrativePromptSourceForRun(run: InternalRunState) {
  return {
    worldId: run.worldId,
    age: run.age,
    ageStage: run.ageStage,
    personaPrompt: run.personaPrompt,
    stats: run.stats,
    fame: run.fame,
    history: run.history,
    tuning: run.tuningSnapshot,
    cards: run.cards,
    items: run.items,
    story: run.story,
    narrative: run.narrative
  };
}

function isClosureEligible(story: StoryDirectorState, narrative?: NarrativeRunState): boolean {
  if (narrative?.enabled) {
    return Boolean(
      story.contract.initialDirectionId &&
      story.committedDirectionIds.length > 0 &&
      isNarrativeEndingEligible(story, narrative)
    );
  }
  const completeness = story.completeness;
  const baseEligible = (
    completeness.origin >= 1 &&
    completeness.accumulation >= 2 &&
    completeness.pressure >= 2 &&
    completeness.turn >= 1 &&
    Boolean(story.contract.initialDirectionId) &&
    story.committedDirectionIds.length > 0
  );
  return baseEligible && (!narrative?.enabled || isNarrativeEndingEligible(story, narrative));
}

function createStoryContract(worldId: string): StoryDirectorState["contract"] {
  return {
    version: 1,
    worldId,
    mainlineId: `${worldId}.mainline`,
    coreThreadIds: []
  };
}

function createStoryDirectorState(worldId: string): StoryDirectorState {
  return {
    contract: createStoryContract(worldId),
    seenEventIds: [],
    cooldowns: {},
    flags: [],
    openThreads: [],
    resolvedThreadIds: [],
    factionTension: {},
    committedDirectionIds: [],
    completeness: createStoryCompletenessBuffer(),
    closureEligible: false,
    closureState: "open",
    blockedFlags: [],
    factLedger: createStoryFactLedger()
  };
}

function ensureStoryDirectorState(run: InternalRunState): StoryDirectorState {
  // Old saves have no package marker; preserve their stored enablement during migration.
  const narrativeEnabled = run.narrativeWorldId === run.worldId || (
    run.narrativeWorldId === undefined && run.narrative?.enabled === true
  );
  run.narrative = ensureNarrativeRunState(run.narrative, narrativeEnabled, run.age);
  run.turnRecords ??= [];
  if (!run.story) {
    run.story = createStoryDirectorState(run.worldId);
    return run.story;
  }

  const story = run.story;
  if (!story.contract || story.contract.version !== 1 || story.contract.worldId !== run.worldId) {
    story.contract = createStoryContract(run.worldId);
  } else {
    story.contract.mainlineId = story.contract.mainlineId?.trim() || `${run.worldId}.mainline`;
    story.contract.coreThreadIds = Array.from(new Set(story.contract.coreThreadIds ?? []));
  }
  story.seenEventIds ??= [];
  story.cooldowns ??= {};
  story.flags ??= [];
  story.openThreads ??= [];
  story.resolvedThreadIds ??= [];
  story.factionTension ??= {};
  story.committedDirectionIds ??= [];
  story.foregroundExperienceId ??= story.activeDirectionId;
  story.closureExperienceId ??= undefined;
  story.blockedFlags ??= [];
  story.factLedger = normalizeStoryFactLedger(story.factLedger);
  hydrateFactLedgerFromLegacyState(story, run.narrative);
  if (story.closureState !== "open" && story.closureState !== "guiding" && story.closureState !== "finished") {
    story.closureState = "open";
  }
  story.completeness = {
    ...createStoryCompletenessBuffer(),
    ...story.completeness
  };
  story.mainlineCompleted = story.mainlineCompleted === true;
  story.mainlineCompletedAge = Number.isFinite(story.mainlineCompletedAge)
    ? Math.max(0, Number(story.mainlineCompletedAge))
    : undefined;
  if (story.lastStoryPosition && !storyPositions.includes(story.lastStoryPosition)) {
    story.lastStoryPosition = undefined;
  }
  story.closureEligible = run.narrative.enabled
    ? isNarrativeEndingEligible(story, run.narrative)
    : isClosureEligible(story, run.narrative);
  if (story.closureEligible && run.narrative.enabled && run.narrative.endingState === "open") {
    run.narrative.endingState = "eligible";
  }
  return story;
}

function pickOne<T>(rng: Rng, list: T[]): T {
  return list[Math.floor(rng() * list.length)];
}

function highestModifiedStat(card: BackgroundCard): StatKey {
  const entries = allStatKeys.map((key) => ({ key, value: card.modifiers[key] ?? 0 }));
  entries.sort((a, b) => b.value - a.value);
  return entries[0]?.key ?? "fortune";
}

function defaultCardEffects(card: BackgroundCard): PassiveEffect[] {
  const stat = highestModifiedStat(card);
  const amount = card.rarity === "legendary" ? 2 : 1;
  const effects: PassiveEffect[] = [
    {
      type: "candidate_weight",
      tags: [stat],
      amount,
      description: `事件池中带“${stat}”标签的候选事件抽取权重增加${amount}。`
    },
    {
      type: "negative_reduce",
      stat,
      amount: 1,
      description: `${statNames[stat]}负向变化减少1点。`
    }
  ];
  if (card.rarity === "legendary") {
    effects.push({
      type: "death_risk_reduce",
      amount: 0.04,
      description: "低体魄年度求生危机的触发概率降低4个百分点。"
    });
  }
  return effects;
}

function collectPassiveEffects(run: InternalRunState): PassiveEffect[] {
  const cardEffects = run.cards.flatMap((card) => card.effects?.length ? card.effects : defaultCardEffects(card));
  const itemEffects = run.items.flatMap((item) => item.effects ?? []);
  return [...cardEffects, ...itemEffects];
}

function effectMatchesTags(effect: PassiveEffect, tags: string[]): boolean {
  if (!effect.tags || effect.tags.length === 0) return true;
  return effect.tags.some((tag) => tags.includes(tag));
}

function reduceNegativeChanges(
  run: InternalRunState,
  changes: Partial<Record<StatKey, number>>
): Partial<Record<StatKey, number>> {
  const next = { ...changes };
  for (const effect of collectPassiveEffects(run)) {
    if (effect.type !== "negative_reduce") continue;
    const amount = Math.max(0, effect.amount ?? 0);
    const targets = effect.stat ? [effect.stat] : allStatKeys;
    for (const key of targets) {
      const current = next[key] ?? 0;
      if (current >= 0) continue;
      next[key] = Math.min(0, current + amount);
    }
  }
  return next;
}

function reduceDeathRisk(run: InternalRunState, risk: number): number {
  const reduction = collectPassiveEffects(run)
    .filter((effect) => effect.type === "death_risk_reduce")
    .reduce((sum, effect) => sum + Math.max(0, effect.amount ?? 0), 0);
  return Math.max(0, risk - reduction);
}

function getSurvivalRule(narrativeWorld?: NarrativeWorldDefinition | null): NarrativeSurvivalRule | undefined {
  return narrativeWorld?.progression?.survival;
}

function ensureSurvivalState(run: InternalRunState): InternalRunState["survival"] {
  if (!run.survival) run.survival = { lowPhysiqueYears: 0 };
  return run.survival;
}

function findSurvivalStage(
  rule: NarrativeSurvivalRule,
  ageStageId: AgeThreshold["id"]
): NarrativeSurvivalRule["stages"][number] | undefined {
  return rule.stages.find((stage) => stage.ageStageIds.includes(ageStageId));
}

function pickWeightedDelta(
  outcomes: NarrativeSurvivalRule["familyPhysiqueSupport"][NarrativeSurvivalStatTier]["outcomes"],
  rng: Rng
): number {
  const totalWeight = outcomes.reduce((sum, item) => sum + Math.max(0, item.weight), 0);
  if (totalWeight <= 0) return 0;
  let cursor = rng() * totalWeight;
  for (const outcome of outcomes) {
    cursor -= Math.max(0, outcome.weight);
    if (cursor <= 0) return Math.trunc(outcome.delta);
  }
  return Math.trunc(outcomes[outcomes.length - 1]?.delta ?? 0);
}

/** Applies the configured household support once for every actual passing year. */
function applyAnnualFamilyPhysiqueSupport(
  run: InternalRunState,
  changes: Partial<Record<StatKey, number>>,
  narrativeWorld: NarrativeWorldDefinition | null | undefined,
  rng: Rng
): Partial<Record<StatKey, number>> {
  const rule = getSurvivalRule(narrativeWorld);
  if (!rule) return changes;
  const tier = resolveNarrativeSurvivalTier(run.stats, "family", run.narrative.statTierConfig);
  const support = rule.familyPhysiqueSupport[tier];
  if (!support) return changes;
  const delta = pickWeightedDelta(support.outcomes, rng);
  if (delta === 0) return changes;
  return {
    ...changes,
    physique: (changes.physique ?? 0) + delta
  };
}

function survivalCause(run: InternalRunState, stageLabel: string): string {
  const familyTier = resolveNarrativeSurvivalTier(run.stats, "family", run.narrative.statTierConfig);
  if (familyTier === "low") return `${stageLabel}困顿失养，体魄日渐不支`;
  if (run.stats.physique <= 0) return `${stageLabel}旧伤与劳顿一并发作`;
  return `${stageLabel}久病难支`;
}

function resetRecoveredSurvivalStreak(run: InternalRunState): void {
  if (resolveNarrativeSurvivalTier(run.stats, "physique", run.narrative.statTierConfig) !== "low") {
    ensureSurvivalState(run).lowPhysiqueYears = 0;
  }
}

/**
 * Death is never resolved here. An annual low-physique risk only opens a public
 * survival crisis, which must be settled by one of the three player choices.
 */
function updateAnnualSurvivalRisk(
  run: InternalRunState,
  world: WorldConfig,
  narrativeWorld: NarrativeWorldDefinition | null | undefined,
  sourceId: string
): void {
  const rule = getSurvivalRule(narrativeWorld);
  if (!rule || run.ended || run.survivalCrisis || run.age < rule.startAge) return;
  const state = ensureSurvivalState(run);
  const stage = findSurvivalStage(rule, resolveAgeStage(run.age, world).id);
  if (!stage) {
    state.stageId = undefined;
    state.lowPhysiqueYears = 0;
    return;
  }
  state.stageId = stage.id;
  if (resolveNarrativeSurvivalTier(run.stats, "physique", run.narrative.statTierConfig) !== "low") {
    state.lowPhysiqueYears = 0;
    return;
  }
  state.lowPhysiqueYears += 1;
  if (state.lowPhysiqueYears < rule.graceYears) return;

  const rawRisk = stage.baseCrisisRisk + (state.lowPhysiqueYears - rule.graceYears) * stage.additionalYearRisk;
  const triggerRisk = clamp(reduceDeathRisk(run, rawRisk), 0, stage.maxCrisisRisk);
  const rng = seedrandom(`${run.seed}:survival:${stage.id}:${run.age}:${state.lowPhysiqueYears}:${sourceId}`);
  if (rng() >= triggerRisk) return;
  run.survivalCrisis = {
    id: `survival:${stage.id}:${run.age}:${state.lowPhysiqueYears}`,
    age: run.age,
    stageId: stage.id,
    stageLabel: stage.label,
    lowPhysiqueMax: resolveNarrativeSurvivalTierBounds("physique", run.narrative.statTierConfig).lowMax,
    lowPhysiqueYears: state.lowPhysiqueYears,
    triggerRisk,
    cause: survivalCause(run, stage.label)
  };
}

function survivalChoiceStat(choice: SurvivalChoice): StatKey {
  if (choice === "self_rescue") return "intelligence";
  if (choice === "seek_help") return "charisma";
  return "fortune";
}

const survivalChoiceCopy: Record<SurvivalChoice, { label: string; description: string }> = {
  self_rescue: { label: "自救", description: "凭借判断与意志，在眼前的险境中寻找一线转机。" },
  seek_help: { label: "请求帮助", description: "向仍可依靠的人求援，赌一次有人愿意伸手。" },
  trust_fate: { label: "听天由命", description: "不再强求，任由命数给出最后的回应。" }
};

export function openChoiceSurvivalCrisis(run: InternalRunState, threat: string, narrative: string, action: string): void {
  const check = run.nextMilestoneChoice?.check;
  const roll = run.choiceExecution?.roll;
  if (!check || !roll || roll.decision !== "risky" || roll.success || check.value >= check.threshold / 2 || !threat.trim()) return;
  run.survivalCrisis = {
    id: `survival:${check.id}`, age: run.age, stageId: run.ageStage.id, stageLabel: run.ageStage.label,
    lowPhysiqueMax: resolveNarrativeSurvivalTierBounds("physique", run.narrative.statTierConfig).lowMax,
    lowPhysiqueYears: run.survival.lowPhysiqueYears, triggerRisk: 1,
    cause: threat, source: "choice", narrative, action, locationId: run.narrative.assets?.currentLocationId
  };
}

function toPublicSurvivalCrisis(run: InternalRunState): PublicSurvivalCrisis | undefined {
  const crisis = run.survivalCrisis;
  if (!crisis) return undefined;
  return {
    id: crisis.id,
    age: crisis.age,
    stageLabel: crisis.stageLabel,
    summary: `${crisis.cause}。此刻只能在有限的选择中求一线生机。`,
    lowPhysiqueMax: resolveNarrativeSurvivalTierBounds("physique", run.narrative.statTierConfig).lowMax,
    choices: (["self_rescue", "seek_help", "trust_fate"] as SurvivalChoice[]).map((choice) => {
      const stat = survivalChoiceStat(choice);
      const tier = resolveNarrativeSurvivalTier(run.stats, stat, run.narrative.statTierConfig);
      return {
        id: choice,
        label: survivalChoiceCopy[choice].label,
        description: survivalChoiceCopy[choice].description,
        stat,
        tier,
        guaranteed: tier === "high"
      };
    })
  };
}

export function resolveSurvivalCrisis(
  run: InternalRunState,
  narrativeWorld: NarrativeWorldDefinition | null | undefined,
  choice: SurvivalChoice,
  crisisId?: string
): { event: YearEvent; recovered: boolean } {
  const crisis = run.survivalCrisis;
  const rule = getSurvivalRule(narrativeWorld);
  if (!crisis || !rule) throw new Error("survival_crisis_unavailable");
  if (crisisId && crisis.id !== crisisId) throw new Error("survival_crisis_stale");
  const stat = survivalChoiceStat(choice);
  const tier = resolveNarrativeSurvivalTier(run.stats, stat, run.narrative.statTierConfig);
  const successRate = rule.recovery.successRateByTier[tier] ?? 0;
  const rng = seedrandom(`${run.seed}:survival-choice:${crisis.id}:${choice}:${run.history.length}`);
  const recovered = tier === "high" || rng() < successRate;
  const copy = survivalChoiceCopy[choice];
  if (recovered) {
    const restoredTo = resolveNarrativeSurvivalTierBounds("physique", run.narrative.statTierConfig).lowMax + rule.recovery.restoreBuffer;
    const changes = { physique: Math.max(0, restoredTo - run.stats.physique) };
    run.stats = applyChanges(run.stats, changes);
    resetRecoveredSurvivalStreak(run);
    ensureSurvivalState(run).stageId = crisis.stageId;
    ensureSurvivalState(run).lowPhysiqueYears = 0;
    run.survivalCrisis = undefined;
    refreshRunFame(run);
    return {
      recovered: true,
      event: {
        age: run.age,
        title: `${run.age}岁·险境回转`,
        summary: crisis.source === "choice" ? `此前${crisis.action}遭遇${crisis.cause}。你选择${copy.label}，终于脱离眼前的生命危险，先前行动造成的损失仍然存在。` : `你选择${copy.label}。在最难熬的时日里，你终于守住了一口气，病势暂退，往后的路仍需自己慢慢走。`,
        statChanges: changes,
        tags: ["survival", "survival_recovered", `survival_choice_${choice}`]
      }
    };
  }
  run.survivalCrisis = undefined;
  if (run.narrative.enabled && run.narrative.actRuntime && narrativeWorld) {
    confirmNarrativeEnding(run, narrativeWorld, { actId: run.narrative.actRuntime.actId,
      sourceEventId: run.pendingActFinalization?.sourceEventId ?? crisis.id, polarity: "bad", lifeStatus: "dead",
      deathCause: `${crisis.cause}；${copy.label}未能挽回`, evidence: `你选择${copy.label}，却没能挺过${crisis.cause}。` });
    applyDirectedClosureRequest(run, "finish", narrativeWorld);
  }
  run.ended = true;
  run.outcome = "dead";
  run.deathCause = `${crisis.cause}；${copy.label}未能挽回`;
  run.endingSummary = calcEnding(run);
  return {
    recovered: false,
    event: {
      age: run.age,
      title: `${run.age}岁·命数已尽`,
      summary: `你选择${copy.label}，却没能挺过${crisis.source === "choice" ? crisis.cause : "这一场病厄"}。`,
      statChanges: {},
      tags: ["survival", "survival_failed", `survival_choice_${choice}`]
    }
  };
}

function milestoneTriggerRate(stageId: AgeThreshold["id"], tuning: GameplayTuning): number {
  const rate = tuning.milestone.triggerRateByStage[stageId];
  return clamp(rate, 0, 1);
}

function pickMilestoneSeedEvent(rng: Rng, pool: string[]): string {
  if (pool.length === 0) return "你被卷入一场无法回避的关键事件。";
  return pickOne(rng, pool);
}

function shouldTriggerRandomMilestone(run: InternalRunState, tuning: GameplayTuning, rng: Rng): boolean {
  if (run.age < tuning.milestone.minEligibleAge) return false;
  const rate = milestoneTriggerRate(run.ageStage.id, tuning);
  const guaranteed = run.yearsSinceLastMilestone >= tuning.milestone.guaranteeYears;
  return guaranteed || rng() < rate;
}

function resolveAgeThresholds(world: WorldConfig): AgeThreshold[] {
  if (world.ageThresholds && world.ageThresholds.length > 0) {
    return [...world.ageThresholds].sort((a, b) => a.min - b.min);
  }
  return defaultAgeThresholds;
}

function resolveAgeStage(age: number, world: WorldConfig): AgeThreshold {
  const thresholds = resolveAgeThresholds(world);
  const found = thresholds.find((t) => age >= t.min && age <= t.max);
  const last = thresholds[thresholds.length - 1];
  return found ?? { ...last, max: Number.MAX_SAFE_INTEGER };
}

export function resolveAgeStageByWorld(world: WorldConfig, age: number): AgeThreshold {
  return resolveAgeStage(age, world);
}

function validateStats(stats: Stats): void {
  const entries = Object.entries(stats) as Array<[StatKey, number]>;
  for (const [, value] of entries) {
    if (value < 0 || value > 10) {
      throw new Error("属性必须在0-10之间");
    }
  }
}

interface StatBinEffect {
  growthBias: number;
  decayBias: number;
  growthBonusChance: number;
  extraDecayChance: number;
}

function resolveStageDeltaCap(stageId: AgeThreshold["id"], tuning: GameplayTuning): number {
  return tuning.stage.deltaCapByStage[stageId];
}

function resolveDeltaBand(absDelta: number, stageCap: number, tuning: GameplayTuning): "light" | "medium" | "heavy" {
  const lightMax = Math.max(1, Math.ceil(stageCap * tuning.stage.lightBandRatio));
  const mediumMax = Math.max(2, Math.ceil(stageCap * tuning.stage.mediumBandRatio));
  if (absDelta <= lightMax) return "light";
  if (absDelta <= mediumMax) return "medium";
  return "heavy";
}

function buildDeltaBinTags(changes: Partial<Record<StatKey, number>>, stageCap: number, tuning: GameplayTuning): string[] {
  const tags: string[] = [];
  let total = 0;
  let positiveCount = 0;
  let negativeCount = 0;
  let maxLoss = 0;

  for (const key of allStatKeys) {
    const delta = changes[key] ?? 0;
    if (delta === 0) {
      tags.push(`delta_${key}_steady`);
      continue;
    }
    const absDelta = Math.abs(delta);
    const band = resolveDeltaBand(absDelta, stageCap, tuning);
    const direction = delta > 0 ? "up" : "down";
    tags.push(`delta_${key}_${direction}_${band}`);
    total += delta;
    if (delta > 0) positiveCount += 1;
    if (delta < 0) {
      negativeCount += 1;
      if (absDelta > maxLoss) maxLoss = absDelta;
    }
  }

  if (positiveCount === 0 && negativeCount === 0) {
    tags.push("delta_overall_flat");
  } else if (positiveCount > 0 && negativeCount > 0) {
    tags.push("delta_overall_mixed");
  } else if (positiveCount > 0) {
    tags.push("delta_overall_positive");
  } else {
    tags.push("delta_overall_negative");
  }

  if (total >= Math.ceil(stageCap * tuning.stage.overallExtremeRatio)) tags.push("delta_overall_surge");
  if (total <= -Math.ceil(stageCap * tuning.stage.overallExtremeRatio)) tags.push("delta_overall_crash");
  if (maxLoss >= Math.ceil(stageCap * tuning.stage.overallExtremeRatio)) tags.push("delta_overall_shock");

  return tags;
}

function classifyEventTone(changes: Partial<Record<StatKey, number>>, stageCap: number, tuning: GameplayTuning): "positive" | "negative" | "mixed" | "flat" | "critical" {
  let total = 0;
  let pos = 0;
  let neg = 0;
  let maxLoss = 0;

  for (const key of allStatKeys) {
    const delta = changes[key] ?? 0;
    total += delta;
    if (delta > 0) pos += 1;
    if (delta < 0) {
      neg += 1;
      maxLoss = Math.max(maxLoss, Math.abs(delta));
    }
  }

  if (pos === 0 && neg === 0) return "flat";
  if (
    maxLoss >= Math.ceil(stageCap * tuning.stage.overallExtremeRatio) ||
    total <= -Math.ceil(stageCap * tuning.stage.overallExtremeRatio)
  ) return "critical";
  if (pos > 0 && neg > 0) return "mixed";
  return total >= 0 ? "positive" : "negative";
}

function worldNegativeGuideTags(worldId: string, tone: "positive" | "negative" | "mixed" | "flat" | "critical", rng: Rng): string[] {
  if (tone !== "negative" && tone !== "critical") return [];
  const poolByWorld: Record<string, string[]> = {
    modern: [
      "guide_workplace_intrigue",
      "guide_public_opinion_backlash",
      "guide_capital_pressure",
      "guide_relationship_betrayal",
      "guide_health_overdraft"
    ],
    ancient: [
      "guide_court_intrigue",
      "guide_faction_purge",
      "guide_clan_suppression",
      "guide_frontier_turmoil",
      "guide_grain_crisis"
    ],
    fantasy: [
      "guide_arcane_backlash",
      "guide_cult_hunt",
      "guide_old_god_whisper",
      "guide_guild_betrayal",
      "guide_contamination_outbreak"
    ]
  };
  const pool = poolByWorld[worldId] ?? ["guide_generic_crisis"];
  const picked = pickOne(rng, pool);
  return tone === "critical"
    ? ["tone_critical_negative", picked, "guide_fatal_pressure"]
    : ["tone_negative", picked];
}

function resolveCoreStatBinEffect(value: number): StatBinEffect {
  if (value <= -21) return { growthBias: -0.22, decayBias: 0.3, growthBonusChance: 0, extraDecayChance: 0.35 };
  if (value <= -11) return { growthBias: -0.14, decayBias: 0.2, growthBonusChance: 0.04, extraDecayChance: 0.26 };
  if (value <= -1) return { growthBias: -0.06, decayBias: 0.12, growthBonusChance: 0.08, extraDecayChance: 0.18 };
  if (value <= 10) return { growthBias: 0.04, decayBias: 0, growthBonusChance: 0.12, extraDecayChance: 0.08 };
  if (value <= 20) return { growthBias: 0.06, decayBias: -0.03, growthBonusChance: 0.14, extraDecayChance: 0.06 };
  // Attributes keep changing at high values, but their automatic growth
  // becomes deliberately slower so that early good fortune does not decide a run.
  return { growthBias: -0.02, decayBias: -0.02, growthBonusChance: 0.1, extraDecayChance: 0.04 };
}

function resolvePhysiqueBinEffect(value: number): StatBinEffect {
  if (value <= 2) return { growthBias: -0.08, decayBias: 0.18, growthBonusChance: 0.02, extraDecayChance: 0.22 };
  if (value <= 10) return { growthBias: 0, decayBias: 0.06, growthBonusChance: 0.08, extraDecayChance: 0.12 };
  if (value <= 20) return { growthBias: 0.08, decayBias: -0.04, growthBonusChance: 0.14, extraDecayChance: 0.08 };
  return { growthBias: -0.01, decayBias: -0.02, growthBonusChance: 0.1, extraDecayChance: 0.05 };
}

function calcBaseGrowth(
  stats: Stats,
  diff: DifficultyConfig,
  rng: Rng,
  tuning: GameplayTuning
): Partial<Record<StatKey, number>> {
  const result: Partial<Record<StatKey, number>> = {};
  for (const key of allStatKeys) {
    const now = stats[key];
    const effect = key === "physique"
      ? resolvePhysiqueBinEffect(now)
      : resolveCoreStatBinEffect(now);
    const growthChance = clamp(
      tuning.growth.baseGrowthChance + diff.growthBias + effect.growthBias,
      tuning.growth.growthChanceClampMin,
      tuning.growth.growthChanceClampMax
    );
    const decayChance = clamp(
      tuning.growth.baseDecayChance + diff.yearlyVolatility * tuning.growth.decayVolatilityFactor + effect.decayBias,
      tuning.growth.decayChanceClampMin,
      tuning.growth.decayChanceClampMax
    );
    const roll = rng();
    if (roll < growthChance) {
      const bonus = rng() < effect.growthBonusChance ? 1 : 0;
      result[key] = 1 + bonus;
    } else if (roll < growthChance + decayChance * tuning.growth.decayBranchFactor) {
      const penalty = rng() < effect.extraDecayChance ? 1 : 0;
      result[key] = -1 - penalty;
    } else {
      result[key] = 0;
    }
  }
  return result;
}

function clampYearlyChangesByStage(
  changes: Partial<Record<StatKey, number>>,
  stageCap: number
): Partial<Record<StatKey, number>> {
  const next: Partial<Record<StatKey, number>> = {};
  for (const key of allStatKeys) {
    const delta = changes[key] ?? 0;
    next[key] = clamp(delta, -stageCap, stageCap);
  }
  return next;
}

function calcSpecialEventChanges(
  _stats: Stats,
  difficulty: DifficultyConfig,
  rng: Rng,
  tuning: GameplayTuning
): Partial<Record<StatKey, number>> {
  const focus = pickOne(rng, allStatKeys);
  const mirror = pickOne(rng, allStatKeys.filter((k) => k !== focus));
  const positive = rng() < tuning.growth.specialPositiveBaseChance + difficulty.growthBias * tuning.growth.specialPositiveGrowthBiasFactor;

  if (positive) {
    return {
      [focus]: 2,
      [mirror]: 1
    };
  }
  return {
    [focus]: -2,
    [mirror]: -1
  };
}

function applyChanges(stats: Stats, changes: Partial<Record<StatKey, number>>): Stats {
  const next = cloneStats(stats);
  for (const key of coreStatKeys) {
    const delta = changes[key] ?? 0;
    next[key] = clamp(next[key] + delta, CORE_STAT_MIN, STAT_MAX);
  }
  next.physique = clamp(next.physique + (changes.physique ?? 0), 0, STAT_MAX);
  return next;
}

function actualStatChanges(before: Stats, changes: Partial<Stats>): Partial<Stats> {
  const after = applyChanges(before, changes);
  return Object.fromEntries(Object.keys(changes).map(stat => [stat, after[stat as StatKey] - before[stat as StatKey]]));
}

function attributeBandMagnitude(band: NarrativeAttributeEffect["band"]): number {
  if (band === "heavy") return 3;
  if (band === "medium") return 2;
  return 1;
}

function resolveNarrativeAttributeChanges(
  run: InternalRunState,
  world: WorldConfig,
  effects: NarrativeAttributeEffect[],
  mode: "background" | "decision",
  policy?: NarrativeAttributePolicy
): Partial<Record<StatKey, number>> | null {
  const validation = validateNarrativeEffects(effects, policy ?? {
    allowedStats: allStatKeys,
    allowedBands: mode === "background" ? ["light", "medium"] : ["light", "medium", "heavy"],
    allowedDirections: ["up", "down"],
    minEffects: 0, maxEffects: mode === "background" ? 1 : 2
  });
  if (!validation.ok) return null;
  if (!validation.effects.length) return {};
  const changes: Partial<Record<StatKey, number>> = {};
  for (const effect of validation.effects) {
    changes[effect.stat] = effect.direction === "up"
      ? policy?.positiveMagnitudeByBand?.[effect.band] ?? attributeBandMagnitude(effect.band)
      : -attributeBandMagnitude(effect.band);
  }
  const stageCap = resolveStageDeltaCap(resolveAgeStage(run.age, world).id, run.tuningSnapshot);
  return reduceNegativeChanges(run, clampYearlyChangesByStage(changes, stageCap));
}

export function approveNarrativeAttributeOutcome(
  run: InternalRunState,
  world: WorldConfig,
  outcome: ApprovedNarrativeAttributeOutcome,
  mode: "background" | "decision",
  policy?: NarrativeAttributePolicy
): Partial<Record<StatKey, number>> | null {
  return resolveNarrativeAttributeChanges(run, world, outcome.effects, mode, policy);
}

/** Annual practice repeats its effect; one aftermath experience is settled once. */
export function settleNarrativeInterval(
  run: InternalRunState, world: WorldConfig, ages: number[], effects: NarrativeAttributeEffect[],
  purpose: "daily" | "aftermath", narrativeWorld?: NarrativeWorldDefinition | null, throughAge = ages.at(-1)
): boolean {
  const base = purpose === "aftermath" ? { ...dynamicSceneAttributePolicy(), minEffects: 0 } : dynamicBackgroundAttributePolicy(run);
  const policies = new Map(ages.map(age => [age, base]));
  const outcomes = ages.map(age => ({ age, effects: purpose === "daily" || age === throughAge ? effects : [] }));
  return settleNarrativeBackgroundOutcomes(run, world, outcomes, ages, policies, narrativeWorld);
}

/** Applies approved effects in chronological order, including annual survival. */
export function settleNarrativeBackgroundOutcomes(
  run: InternalRunState,
  world: WorldConfig,
  outcomes: Array<{ age: number; effects: NarrativeAttributeEffect[] }>,
  pendingAges: readonly number[],
  attributePolicies?: Map<number, NarrativeAttributePolicy>,
  narrativeWorld?: NarrativeWorldDefinition | null
): boolean {
  const byAge = new Map(outcomes.map((outcome) => [outcome.age, outcome]));
  const pendingAgeSet = new Set(pendingAges);
  if (pendingAgeSet.size === 0 || byAge.size !== pendingAgeSet.size || Array.from(pendingAgeSet).some((age) => !byAge.has(age))) return false;
  const pending = run.history.filter((event) => pendingAgeSet.has(event.age));
  if (pending.length !== pendingAgeSet.size) return false;
  let finalAge = run.age;
  for (const event of pending) {
    run.age = event.age;
    const outcome = byAge.get(event.age)!;
    const approvedChanges = approveNarrativeAttributeOutcome(run, world, outcome, "background", attributePolicies?.get(event.age));
    if (approvedChanges === null) return false;
    const changes = applyAnnualFamilyPhysiqueSupport(
      run,
      approvedChanges,
      narrativeWorld,
      seedrandom(`${run.seed}:family-support:background:${event.age}:${event.title}`)
    );
    event.statChanges = actualStatChanges(run.stats, changes);
    run.stats = applyChanges(run.stats, event.statChanges);
    resetRecoveredSurvivalStreak(run);
    run.ageStage = resolveAgeStage(run.age, world);
    refreshRunFame(run);
    updateNegativeStreaks(run);
    updateAnnualSurvivalRisk(run, world, narrativeWorld, `background:${event.age}:${event.title}`);
    if (run.survivalCrisis) {
      finalAge = event.age;
      const futurePendingAges = new Set(pending.filter((item) => item.age > event.age).map((item) => item.age));
      run.history = run.history.filter((item) => !futurePendingAges.has(item.age));
      break;
    }
  }
  run.age = finalAge;
  run.ageStage = resolveAgeStage(run.age, world);
  refreshRunFame(run);
  return true;
}

function generateMilestoneChoice(age: number, seedEvent: string, tuning: GameplayTuning): MilestoneChoice {
  return {
    age,
    background: seedEvent.trim() || "命运的岔路在你面前展开。",
    options: [
      {
        id: "safe",
        label: "稳健",
        risk: tuning.decision.profiles.safe.risk,
        reward: tuning.decision.profiles.safe.reward,
        description: "优先保底，收益稳定但上限偏低。"
      },
      {
        id: "balanced",
        label: "适中",
        risk: tuning.decision.profiles.balanced.risk,
        reward: tuning.decision.profiles.balanced.reward,
        description: "平衡风险与成长，容易获得中等收益。"
      },
      {
        id: "risky",
        label: "冒险",
        risk: tuning.decision.profiles.risky.risk,
        reward: tuning.decision.profiles.risky.reward,
        description: "高风险高收益，失败惩罚也更显著。"
      }
    ]
  };
}

function applyDecision(
  stats: Stats,
  decision: DecisionType,
  difficulty: DifficultyConfig,
  rng: Rng,
  tuning: GameplayTuning,
  success: boolean
): { statChanges: Partial<Record<StatKey, number>> } {
  const primary = pickOne(rng, allStatKeys);
  const secondary = pickOne(rng, allStatKeys.filter((k) => k !== primary));

  const setup = tuning.decision.profiles[decision];

  const baseGain = Math.round(setup.gain * difficulty.riskRewardMultiplier);
  const baseLoss = Math.round(setup.loss * difficulty.failurePenaltyMultiplier);

  if (success) {
    return {
      statChanges: {
      [primary]: clamp(baseGain, tuning.decision.gainClampMin, tuning.decision.gainClampMax),
      [secondary]: tuning.decision.secondarySuccessDelta
      }
    };
  }

  const statChanges: Partial<Record<StatKey, number>> = {
    [primary]: clamp(baseLoss, tuning.decision.lossClampMin, tuning.decision.lossClampMax),
    [secondary]: tuning.decision.secondaryFailureDelta
  };
  return { statChanges };
}

function buildEventTitle(world: WorldConfig, age: number, rng: Rng, special: boolean, tuning: GameplayTuning): string {
  const topic = pickOne(rng, world.yearlyEventHints);
  const blankYear = rng() < tuning.pacing.blankYearChance;
  if (blankYear) {
    return `${age}岁·平年·${topic}`;
  }
  if (special) {
    return `${age}岁·异动·${topic}`;
  }
  return `${age}岁·${topic}`;
}

function summarizeStatDelta(changes: Partial<Record<StatKey, number>>): string {
  const mapping: Record<StatKey, string> = {
    intelligence: "智力",
    charisma: "魅力",
    family: "家境",
    fortune: "气运",
    physique: "体魄"
  };
  const parts: string[] = [];
  for (const key of Object.keys(mapping) as StatKey[]) {
    const delta = changes[key] ?? 0;
    if (delta > 0) parts.push(`${mapping[key]}+${delta}`);
    if (delta < 0) parts.push(`${mapping[key]}${delta}`);
  }
  return parts.length ? parts.join("，") : "平稳无明显变化";
}

function computeFame(stats: Stats): number {
  return computeFameWithTuning(stats, createDefaultGameplayTuning());
}

function computeFameWithTuning(
  stats: Stats,
  tuning: GameplayTuning,
  signals?: {
    mainlineActCount?: number;
    stableChoices?: number;
    balancedChoices?: number;
    riskyBreakthroughs?: number;
    riskySetbacks?: number;
  }
): number {
  const weight = tuning.fame;
  const denominator =
    weight.intelligenceWeight +
    weight.charismaWeight +
    weight.familyWeight +
    weight.fortuneWeight +
    weight.physiqueWeight;
  if (denominator <= 0) {
    return weight.min;
  }
  const weighted =
    stats.intelligence * weight.intelligenceWeight +
    stats.charisma * weight.charismaWeight +
    stats.family * weight.familyWeight +
    stats.fortune * weight.fortuneWeight +
    stats.physique * weight.physiqueWeight;
  const normalized = weighted / denominator;
  const statFame = (normalized / Math.max(1, weight.maxStatValue)) * (weight.max - weight.min) + weight.min;
  const narrativeImpact =
    (signals?.mainlineActCount ?? 0) * weight.mainlineActBonus +
    (signals?.stableChoices ?? 0) * weight.stableChoiceBonus +
    (signals?.balancedChoices ?? 0) * weight.balancedChoiceBonus +
    (signals?.riskyBreakthroughs ?? 0) * weight.riskyBreakthroughBonus -
    (signals?.riskySetbacks ?? 0) * weight.riskySetbackPenalty;
  const fame = statFame + narrativeImpact;
  return Math.max(weight.min, Math.min(weight.max, Number(fame.toFixed(1))));
}

function refreshRunFame(run: InternalRunState): void {
  const signals = {
    mainlineActCount: new Set(
      run.narrative.completedScenes
        .map((scene) => scene.mainlineActId)
        .filter((id): id is string => Boolean(id))
    ).size,
    stableChoices: run.history.filter((event) => event.tags.includes("decision_outcome_stable")).length,
    balancedChoices: run.history.filter((event) => event.tags.includes("decision_outcome_balanced")).length,
    riskyBreakthroughs: run.history.filter((event) => event.tags.includes("decision_outcome_breakthrough")).length,
    riskySetbacks: run.history.filter((event) => event.tags.includes("decision_outcome_setback")).length
  };
  run.fame = computeFameWithTuning(run.stats, run.tuningSnapshot, signals);
}

function directedDecisionOutcomeTags(
  decision: DecisionType,
  roll?: ChoiceRoll
): string[] {
  if (roll) return [roll.success ? "decision_success" : "decision_failure",
    ...(roll.success ? [decision === "risky" ? "decision_outcome_breakthrough" : decision === "safe" ? "decision_outcome_stable" : "decision_outcome_balanced"] : decision === "risky" ? ["decision_outcome_setback"] : [])];
  return [];
}

function updateNegativeStreaks(run: InternalRunState): void {
  if (run.age < run.tuningSnapshot.death.minAge) {
    for (const key of coreStatKeys) {
      run.negativeStreaks[key] = 0;
    }
    return;
  }
  for (const key of coreStatKeys) {
    run.negativeStreaks[key] = run.stats[key] < 0 ? run.negativeStreaks[key] + 1 : 0;
  }
}

function checkAscension(run: InternalRunState): AscensionState {
  const threshold = run.tuningSnapshot.ascension.deterministicStatThreshold;
  const byStat: Array<{ key: keyof Stats; title: string; desc: string; type: AscensionState["type"] }> = [
    { key: "intelligence", title: "智识飞升", desc: "你的思维突破了凡人的认知边界。", type: "eternal_youth" },
    { key: "charisma", title: "众望飞升", desc: "你的意志可聚拢时代人心。", type: "immortality" },
    { key: "fortune", title: "命运飞升", desc: "你与命运的偏转达成同调。", type: "rejuvenation" },
    { key: "physique", title: "体魄飞升", desc: "你的躯体抵达超凡阈值。", type: "immortality" }
  ];
  for (const item of byStat) {
    if (run.stats[item.key] >= threshold) {
      return {
        unlocked: true,
        type: item.type,
        title: item.title,
        description: item.desc,
        unlockedAge: run.age
      };
    }
  }
  return run.ascension;
}

function maybeUnlockAscension(run: InternalRunState, rng: Rng): AscensionState {
  if (run.ascension.unlocked) return run.ascension;
  const deterministic = checkAscension(run);
  if (deterministic.unlocked) return deterministic;
  if (run.age < 25) return run.ascension;

  const ascensionTuning = run.tuningSnapshot.ascension;
  const stats = run.stats;
  const highThreshold = Math.min(ascensionTuning.fortuneThresholdA, ascensionTuning.intelligenceThresholdB);
  const highStats = [stats.intelligence, stats.charisma, stats.family, stats.fortune].filter((v) => v >= highThreshold).length;
  const legendaryCount = run.cards.filter((c) => c.rarity === "legendary").length;
  const ascensionRoll = rng();

  if (
    highStats >= ascensionTuning.highStatsThresholdA &&
    stats.fortune >= ascensionTuning.fortuneThresholdA &&
    ascensionRoll < ascensionTuning.chanceA
  ) {
    return {
      unlocked: true,
      type: "immortality",
      title: "长生不老",
      description: "你突破了寿限束缚，生命节律发生根本变化。",
      unlockedAge: run.age
    };
  }
  if (
    legendaryCount >= ascensionTuning.legendaryCountThresholdB &&
    stats.intelligence >= ascensionTuning.intelligenceThresholdB &&
    ascensionRoll < ascensionTuning.chanceB
  ) {
    return {
      unlocked: true,
      type: "rejuvenation",
      title: "返老还童",
      description: "你的生命状态被重塑，躯体回归巅峰阶段。",
      unlockedAge: run.age
    };
  }
  if (highStats >= ascensionTuning.highStatsThresholdC && ascensionRoll < ascensionTuning.chanceC) {
    return {
      unlocked: true,
      type: "eternal_youth",
      title: "青春永驻",
      description: "岁月不再在你身上留下明显痕迹。",
      unlockedAge: run.age
    };
  }

  return run.ascension;
}

function calcEnding(run: InternalRunState): string {
  if (run.outcome === "dead") {
    return `你在${run.age}岁因${run.deathCause ?? "意外"}离世。最终名望：${run.fame}。`;
  }
  if (run.outcome === "completed") {
    const quality = run.narrative.endingPolarity === "good"
      ? "好结局"
      : run.narrative.endingPolarity === "normal"
        ? "普通结局"
        : "坏结局";
    return `你在${run.age}岁走到这段人生的收束处。引擎已裁定为${quality}，最终名望：${run.fame}。`;
  }
  const endingTuning = run.tuningSnapshot.ending;
  const { intelligence, charisma, family, fortune } = run.stats;
  const score = intelligence * 1.1 + charisma + family * 0.95 + fortune * 1.2;

  if (run.ascension.unlocked) {
    return `你触发了“${run.ascension.title}”，在人世规则之外延展了命运。`;
  }
  if (score >= endingTuning.greatScore) return "你的人生在多个领域达到了高峰，留下了跨时代的影响力。";
  if (score >= endingTuning.goodScore) return "你拥有稳固而体面的结局，在时代中留下了清晰的足迹。";
  if (score >= endingTuning.normalScore) return "你的人生起伏并存，虽未登顶，但也活出了自己的厚度。";
  return "你的人生历经坎坷，最终以平凡甚至艰难收场，但故事依然完整。";
}

function toTimelineEntry(event: YearEvent, stage: AgeThreshold): TimelineEntry {
  const titlePrefix = `${event.age}岁`;
  const normalizedTitle = event.title.startsWith(titlePrefix)
    ? event.title.slice(titlePrefix.length).replace(/^·/, "").trim()
    : event.title;
  return {
    age: event.age,
    ageStage: stage,
    title: normalizedTitle,
    narrative: event.summary,
    tags: event.tags,
    statChanges: event.statChanges
  };
}

export function createRun(ctx: EngineContext, req: StartRunRequest): InternalRunState {
  validateStats(req.stats);
  if (req.talentPointTotal < ctx.tuning.bootstrap.talentPointMin || req.talentPointTotal > ctx.tuning.bootstrap.talentPointMax) {
    throw new Error("天赋点超出当前配置允许范围");
  }
  if (
    req.selectedCardIds.length < ctx.tuning.bootstrap.selectedCardMin ||
    req.selectedCardIds.length > ctx.tuning.bootstrap.selectedCardMax
  ) {
    throw new Error("选卡数量超出当前配置允许范围");
  }
  if (new Set(req.selectedCardIds).size !== req.selectedCardIds.length) {
    throw new Error("选卡不能重复");
  }
  const allocated =
    req.stats.intelligence + req.stats.charisma + req.stats.family + req.stats.fortune + req.stats.physique;
  if (allocated !== req.talentPointTotal) {
    throw new Error("属性分配总和必须等于本局可用天赋点");
  }

  const seed = Date.now() + Math.floor(Math.random() * 100000);
  const rng = seedrandom(String(seed));

  const selected = ctx.cards.filter((c) => req.selectedCardIds.includes(c.id));
  if (selected.length !== req.selectedCardIds.length) {
    throw new Error("存在无效天赋卡");
  }
  let stats = cloneStats(req.stats);
  for (const card of selected) {
    stats = applyChanges(stats, card.modifiers);
  }

  // Narrative worlds end only through the approved story closure. Keep the
  // legacy random end age for non-directed worlds without leaving a latent
  // calendar stop in the narrative runtime.
  const endAge = ctx.narrativeEnabled
    ? Number.MAX_SAFE_INTEGER
    : randomInt(rng, ctx.world.endAgeRange.min, ctx.world.endAgeRange.max);

  return {
    runId: `run_${seed}`,
    worldId: ctx.world.id,
    difficultyId: ctx.difficulty.id,
    age: 0,
    ageStage: resolveAgeStage(0, ctx.world),
    personaPrompt: req.personaPrompt,
    stats,
    cards: selected,
    items: [],
    history: [],
    timelineChunk: [],
    ended: false,
    ascension: { unlocked: false },
    fame: computeFameWithTuning(stats, ctx.tuning),
    outcome: "ongoing",
    negativeStreaks: {
      intelligence: 0,
      charisma: 0,
      family: 0,
      fortune: 0
    },
    yearsSinceLastMilestone: 0,
    tuningSnapshot: ctx.tuning,
    aiConversation: {},
    story: createStoryDirectorState(ctx.world.id),
    narrative: createNarrativeRunState(Boolean(ctx.narrativeEnabled)),
    narrativeWorldId: ctx.narrativeEnabled ? ctx.world.id : undefined,
    storyPackId: ctx.storyPack?.id,
    storyPackRevision: ctx.storyPack?.revision,
    storyPackSnapshot: ctx.storyPack ? structuredClone(ctx.storyPack) : undefined,
    narrativeReservoir: {
      queued: [],
      revealedCount: 0,
      revealedAge: 0,
      revealedAgeStage: resolveAgeStage(0, ctx.world),
      phase: "generating",
      pendingRequestIds: []
    },
    survival: { lowPhysiqueYears: 0 },
    turnRecords: [],
    seed,
    endAge
  };
}

function publicToken(run: InternalRunState, scope: string, value: string): string {
  const digest = createHash("sha256")
    .update(`${run.runId}:${scope}:${value}`)
    .digest("hex")
    .slice(0, 20);
  return `${scope}_${digest}`;
}

function publicOptionId(run: InternalRunState, choice: MilestoneChoice, decision: string): string {
  choice.revision ??= run.history.length;
  choice.publicIdentity ??= publicToken(run, "scene", run.narrative.activeScene?.id ?? `${choice.age}:${choice.revision}`);
  return publicToken(run, "option", `${choice.age}:${choice.revision}:${decision}`);
}

export function toPublicMilestoneChoice(
  run: InternalRunState,
  choice: MilestoneChoice | undefined = run.nextMilestoneChoice
): PublicMilestoneChoice | undefined {
  if (!choice) return undefined;
  const sceneState = run.narrative.activeScene;
  choice.revision ??= run.history.length;
  choice.publicIdentity ??= publicToken(run, "scene", sceneState?.id ?? `${choice.age}:${choice.revision}`);
  return {
    mode: choice.mode,
    sceneId: choice.publicIdentity,
    revision: choice.revision,
    age: choice.age,
    background: choice.background,
    check: choice.check,
    options: choice.options.map((option) => ({
      id: publicOptionId(run, choice, option.id),
      label: option.label,
      description: option.description,
      ...(option.highlighted ? { highlighted: true } : {}),
      probability: choice.mode === "direct" ? undefined : choice.check?.probabilities[option.id as DecisionType]
    }))
  };
}

export function resolvePublicDecisionOption(
  run: InternalRunState,
  optionId: string | undefined
): string | undefined {
  const choice = run.nextMilestoneChoice;
  if (!choice || !optionId?.trim()) return undefined;
  return choice.options.find((option) => publicOptionId(run, choice, option.id) === optionId)?.id;
}

export function toPublicTimelineEntry(run: InternalRunState, entry: TimelineEntry): PublicTimelineEntry {
  return {
    entryId: publicToken(run, "entry", `${entry.age}:${entry.narrative}:${entry.title}`),
    ageFrom: entry.ageFrom,
    age: entry.age,
    ageStage: { label: entry.ageStage.label },
    kind: entry.tags.includes("milestone")
      ? "choice_outcome"
      : entry.tags.includes("director")
        ? "scene"
        : "passage",
    narrative: entry.narrative,
    statChanges: entry.statChanges
  };
}

function publicStatsSnapshot(run: InternalRunState): Stats {
  return cloneStats(run.stats);
}

function publicItemsSnapshot(run: InternalRunState): TurnRecord["itemsSnapshot"] {
  return run.items.map((item) => ({
    id: item.id,
    name: item.name,
    rarity: item.rarity,
    description: item.description,
    obtainedAge: item.obtainedAge
  }));
}

function publicNarrativeCharactersSnapshot(run: InternalRunState): NonNullable<TurnRecord["narrativeCharactersSnapshot"]> {
  return run.narrative.dynamicCharacters
    .filter((character) => character.importance !== "momentary" && !character.retired)
    .filter((character) => run.narrative.version < 24 || !run.storyPackSnapshot?.eventFlow ||
      run.narrative.eventFlow?.characterProfiles?.[character.id.replace(/^event-asset:/, "")]?.enabled === true)
    .map((character) => ({
      id: character.id,
      name: character.name,
      factionId: character.factionId,
      role: character.role,
      condition: character.condition,
      goal: character.goal,
      forces: character.forces,
      relationships: character.relationships,
      livelihood: character.livelihood,
      locationRoleId: character.locationRoleId,
      temporaryCondition: character.temporaryCondition,
      description: [character.status === "gone" ? "已离场。" : character.status === "resolved" ? "此前交往已告一段落。" : "", character.description].filter(Boolean).join("") || undefined,
      relationship: formatNarrativeRelationship(character.relationship),
      status: character.status,
      introducedAge: character.introducedAge
    }));
}

export function appendTurnRecords(
  run: InternalRunState,
  entries: TimelineEntry[],
  choice?: PublicMilestoneChoice,
  choiceOutcome?: TurnRecord["choiceOutcome"]
): TurnRecord[] {
  run.turnRecords ??= [];
  const createdAt = Date.now();
  const records = entries.map((entry, index) => {
    const publicEntry = toPublicTimelineEntry(run, entry);
    return {
      turnId: publicToken(run, "turn", `${run.turnRecords.length + index + 1}:${publicEntry.entryId}`),
      sequence: run.turnRecords.length + index + 1,
      kind: publicEntry.kind,
      ageFrom: publicEntry.ageFrom,
      age: publicEntry.age,
      ageStage: publicEntry.ageStage,
      narrative: publicEntry.narrative,
      statChanges: publicEntry.statChanges,
      statsSnapshot: publicStatsSnapshot(run),
      itemsSnapshot: publicItemsSnapshot(run),
      narrativeCharactersSnapshot: publicNarrativeCharactersSnapshot(run),
      narrativeAssetsSnapshot: publicNarrativeAssetsSnapshot(run.narrative.assets),
      fameSnapshot: run.fame,
      protagonistIntroductionSnapshot: protagonistIntroduction({ ...run, age: publicEntry.age, ageStage: publicEntry.ageStage }),
      choice: index === entries.length - 1 ? choice : undefined,
      choiceOutcome: index === entries.length - 1 ? choiceOutcome : undefined,
      createdAt
    } satisfies TurnRecord;
  });
  run.turnRecords.push(...records);
  return records;
}

export function appendPublicTurnRecord(
  run: InternalRunState,
  publicEntry: PublicTimelineEntry,
  choice?: PublicMilestoneChoice,
  choiceOutcome?: TurnRecord["choiceOutcome"]
): TurnRecord {
  run.turnRecords ??= [];
  const record: TurnRecord = {
    turnId: publicToken(run, "turn", `${run.turnRecords.length + 1}:${publicEntry.entryId}`),
    sequence: run.turnRecords.length + 1,
    kind: publicEntry.kind,
    ageFrom: publicEntry.ageFrom,
    age: publicEntry.age,
    ageStage: publicEntry.ageStage,
    narrative: publicEntry.narrative,
    statChanges: publicEntry.statChanges,
    statsSnapshot: publicStatsSnapshot(run),
    itemsSnapshot: publicItemsSnapshot(run),
    narrativeCharactersSnapshot: publicNarrativeCharactersSnapshot(run),
    narrativeAssetsSnapshot: publicNarrativeAssetsSnapshot(run.narrative.assets),
    fameSnapshot: run.fame,
    protagonistIntroductionSnapshot: protagonistIntroduction({ ...run, age: publicEntry.age, ageStage: publicEntry.ageStage }),
    choice,
    choiceOutcome,
    createdAt: Date.now()
  };
  run.turnRecords.push(record);
  return record;
}

export function resolveTurnRecordChoice(
  run: InternalRunState,
  choice: PublicMilestoneChoice | undefined,
  resolvedOption: { id: string; label: string; description: string } | undefined
): TurnRecord | undefined {
  if (!choice || !resolvedOption) return undefined;
  const record = [...(run.turnRecords ?? [])]
    .reverse()
    .find((item) => item.choice?.sceneId === choice.sceneId && item.choice.revision === choice.revision);
  if (!record) return undefined;
  record.choiceOutcome ??= {
    optionId: resolvedOption.id,
    label: resolvedOption.label,
    description: resolvedOption.description,
    status: "selected"
  };
  return record;
}

/** Replace only the provisional result snapshot; its preceding scene stays historical. */
export function settleChoiceResultRecord(run: InternalRunState, record: TurnRecord, event: YearEvent): void {
  record.statChanges = event.statChanges;
  record.statsSnapshot = publicStatsSnapshot(run);
  record.itemsSnapshot = publicItemsSnapshot(run);
  record.narrativeCharactersSnapshot = publicNarrativeCharactersSnapshot(run);
  record.narrativeAssetsSnapshot = publicNarrativeAssetsSnapshot(run.narrative.assets);
  record.fameSnapshot = run.fame;
  record.protagonistIntroductionSnapshot = protagonistIntroduction({ ...run, age: record.age, ageStage: record.ageStage });
  if (record.decisionResult) record.decisionResult.status = "settled";
}

/** Group maintenance refreshes only its latest committed prose, never earlier snapshots. */
export function refreshLatestNarrativeAssetSnapshot(run: InternalRunState, episodeId: string | undefined): void {
  if (!episodeId) return;
  const episode = run.narrative.episodes.find((entry) => entry.id === episodeId);
  const record = run.turnRecords.at(-1);
  if (!record || record.turnId !== episode?.turnId || record.decisionResult && record.decisionResult.status !== "settled") return;
  record.narrativeCharactersSnapshot = publicNarrativeCharactersSnapshot(run);
  record.narrativeAssetsSnapshot = publicNarrativeAssetsSnapshot(run.narrative.assets);
}

export function ensureVisibleTurnRecords(run: InternalRunState, world: WorldConfig): TurnRecord[] {
  ensureStoryDirectorState(run);
  run.turnRecords ??= [];
  const pendingChoice = toPublicMilestoneChoice(run);
  if (run.turnRecords.length > 0) {
    // Restoring a save changes runId, hence option tokens. Keep the revealed
    // unanswered choice on the current run's tokens without changing its story.
    const revealedChoice = pendingChoice && [...run.turnRecords].reverse().find(record =>
      record.choice?.sceneId === pendingChoice.sceneId && record.choice.revision === pendingChoice.revision && !record.choiceOutcome);
    if (revealedChoice) revealedChoice.choice = pendingChoice;
    // Older runs can contain the visible event without the pending choice. Repair the
    // public projection only when the choice's own event has already been revealed.
    if (pendingChoice && !run.turnRecords.some((record) => (
      record.choice?.sceneId === pendingChoice.sceneId &&
      record.choice.revision === pendingChoice.revision &&
      !record.choiceOutcome
    ))) {
      const choiceRecord = [...run.turnRecords]
        .reverse()
        .find((record) => record.age === pendingChoice.age && !record.choiceOutcome);
      if (choiceRecord) choiceRecord.choice = pendingChoice;
    }
    return run.turnRecords;
  }
  const shown = Math.max(0, Math.min(run.narrativeReservoir.revealedCount, run.history.length));
  const entries = toPresentationTimelineEntries(world, run.history.slice(0, shown));
  const lastEntry = entries.at(-1);
  const records = appendTurnRecords(
    run,
    entries,
    pendingChoice?.age === lastEntry?.age ? pendingChoice : undefined
  );
  // Legacy visible records have no historical profile; never backfill today's identity/assets.
  for (const record of records) delete record.protagonistIntroductionSnapshot;
  return records;
}

export function appendDecisionTurnRecord(
  run: InternalRunState,
  event: YearEvent,
  world: WorldConfig,
  choice: PublicMilestoneChoice | undefined,
  resolvedOption: { id: string; label: string; description: string } | undefined
): TurnRecord {
  run.turnRecords ??= [];
  const publicEntry = toPublicTimelineEntryFromEvent(run, event, world);
  const record: TurnRecord = {
    turnId: publicToken(run, "turn", `${run.turnRecords.length + 1}:${publicEntry.entryId}`),
    sequence: run.turnRecords.length + 1,
    kind: "choice_outcome",
    ageFrom: publicEntry.ageFrom,
    age: publicEntry.age,
    ageStage: publicEntry.ageStage,
    narrative: publicEntry.narrative,
    statChanges: publicEntry.statChanges,
    statsSnapshot: publicStatsSnapshot(run),
    itemsSnapshot: publicItemsSnapshot(run),
    narrativeCharactersSnapshot: publicNarrativeCharactersSnapshot(run),
    narrativeAssetsSnapshot: publicNarrativeAssetsSnapshot(run.narrative.assets),
    fameSnapshot: run.fame,
    protagonistIntroductionSnapshot: protagonistIntroduction({ ...run, age: publicEntry.age, ageStage: publicEntry.ageStage }),
    choice,
    choiceOutcome: resolvedOption ? {
      optionId: resolvedOption.id,
      label: resolvedOption.label,
      description: resolvedOption.description
    } : undefined,
    createdAt: Date.now()
  };
  run.turnRecords.push(record);
  return record;
}

export function toPublicTimelineEntryFromEvent(
  run: InternalRunState,
  event: YearEvent,
  world: WorldConfig
): PublicTimelineEntry {
  return toPublicTimelineEntry(run, toTimelineEntry(event, resolveAgeStage(event.age, world)));
}

function mergeTimelineStatChanges(events: YearEvent[]): Partial<Record<StatKey, number>> {
  return events.reduce<Partial<Record<StatKey, number>>>((total, event) => {
    for (const key of allStatKeys) {
      const delta = event.statChanges[key] ?? 0;
      if (delta !== 0) total[key] = (total[key] ?? 0) + delta;
    }
    return total;
  }, {});
}

export function toPresentationTimelineEntries(world: WorldConfig, events: YearEvent[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  let hidden: YearEvent[] = [];
  for (const event of events) {
    if (!event.summary.trim()) {
      hidden.push(event);
      continue;
    }
    const grouped = [...hidden, event];
    hidden = [];
    const entry = toTimelineEntry(event, resolveAgeStage(event.age, world));
    entries.push(grouped.length > 1
      ? {
          ...entry,
          ageFrom: grouped[0]?.age,
          statChanges: mergeTimelineStatChanges(grouped),
          sourceEventCount: grouped.length
        }
      : entry);
  }
  for (const event of hidden) {
    entries.push(toTimelineEntry(event, resolveAgeStage(event.age, world)));
  }
  return entries.filter((entry) => entry.narrative.trim().length > 0);
}

function resolveDirectorTurnKind(run: InternalRunState, world: WorldConfig): "normal" | "milestone" {
  const nextAge = run.age + 1;
  const tuning = run.tuningSnapshot ?? createDefaultGameplayTuning();
  if (nextAge < tuning.milestone.minEligibleAge) return "normal";
  const anchored = world.milestoneAges?.includes(nextAge) ?? false;
  const guaranteed = run.yearsSinceLastMilestone >= tuning.milestone.guaranteeYears;
  const rng = seedrandom(`${run.seed}:director-kind:${nextAge}:${run.history.length}`);
  return anchored || guaranteed || rng() < milestoneTriggerRate(resolveAgeStage(nextAge, world).id, tuning)
    ? "milestone"
    : "normal";
}

function shouldHoldSceneAge(run: InternalRunState): boolean {
  const clock = run.narrative.sceneClock;
  return Boolean(
    run.narrative.enabled &&
    clock.mode === "hold"
  );
}

/**
 * Fix the background interval before recall. Scene age is determined separately
 * from the previously committed next-segment clock.
 */
export function resolveDynamicNarrativeTurnAges(
  run: InternalRunState,
  backgroundYearRange: { min: number; max: number }
): {
  backgroundAgeRange: { fromAge: number; toAge: number };
} {
  const fromAge = run.age + 1;
  const minYears = Math.max(1, Math.trunc(backgroundYearRange.min));
  const maxYears = Math.max(minYears, Math.trunc(backgroundYearRange.max));
  // The engine fixes this span before asking for prose, so a retry cannot change time.
  const targetYears = minYears + Math.floor(
    seedrandom(`${run.seed}:narrative-background-span:${run.age}:${run.history.length}`)() * (maxYears - minYears + 1)
  );
  return {
    backgroundAgeRange: {
      fromAge,
      toAge: run.age + targetYears
    }
  };
}

function eventStatsForProfile(profileId: string): [StatKey, StatKey] {
  const profiles: Record<string, [StatKey, StatKey]> = {
    guardian: ["charisma", "physique"],
    ambition: ["intelligence", "family"],
    broker: ["family", "fortune"],
    mentor: ["intelligence", "charisma"],
    institution: ["intelligence", "family"],
    outsider: ["fortune", "physique"]
  };
  return profiles[profileId] ?? ["fortune", "charisma"];
}

function eventStatsForDefinition(definition: EventDefinition): [StatKey, StatKey] {
  if (definition.primaryStat && definition.secondaryStat) {
    return [definition.primaryStat, definition.secondaryStat];
  }
  return eventStatsForProfile(definition.outcomeProfileId);
}

export function getDirectedEventAttributePolicy(definition: EventDefinition): NarrativeAttributePolicy {
  const [primary, secondary] = eventStatsForDefinition(definition);
  return {
    allowedStats: [primary, secondary],
    allowedBands: ["light", "medium"],
    allowedDirections: ["up"],
    minEffects: 1,
    maxEffects: 1
  };
}

function candidateWeight(run: InternalRunState, definition: EventDefinition): number {
  let weight = definition.baseWeight;
  for (const effect of collectPassiveEffects(run)) {
    if (effect.type !== "candidate_weight" || !effectMatchesTags(effect, definition.tags)) continue;
    weight += Math.max(0, effect.amount ?? 0);
  }
  for (const effect of collectPassiveEffects(run)) {
    if (effect.type !== "unlock_event") continue;
    const targets = effect.eventIds ?? [];
    if (targets.includes(definition.id) || (definition.factionId && targets.includes(definition.factionId))) {
      weight += 4;
    }
  }
  if (definition.factionId) {
    weight += Math.max(-3, Math.min(3, run.story.factionTension[definition.factionId] ?? 0));
  }
  if (run.story.activeFocusTag && definition.focusTags?.includes(run.story.activeFocusTag)) {
    weight += 2;
  }
  // maxAge is a source-material preference. Do not turn an older protagonist
  // into an empty event pool merely because a concrete incident was written
  // for an earlier life stage.
  if (definition.maxAge !== undefined && run.age + 1 > definition.maxAge) {
    weight -= Math.min(6, Math.ceil((run.age + 1 - definition.maxAge) / 8));
  }
  return weight;
}

function pickItemReward(
  run: InternalRunState,
  definition: EventDefinition,
  items: ItemDefinition[],
  rng: Rng
): ItemInstance | undefined {
  if (run.items.length >= 3) return undefined;
  const bonus = collectPassiveEffects(run)
    .filter((effect) => effect.type === "reward_bonus")
    .reduce((sum, effect) => sum + Math.max(0, effect.amount ?? 0), 0);
  if (rng() >= Math.min(0.42, 0.14 + bonus)) return undefined;
  const available = items.filter((item) =>
    !run.items.some((owned) => owned.id === item.id) &&
    item.tags.some((tag) => definition.tags.includes(tag))
  );
  const selected = available.length > 0 ? pickOne(rng, available) : undefined;
  if (!selected) return undefined;
  return {
    id: selected.id,
    name: selected.name,
    rarity: selected.rarity,
    description: selected.description,
    obtainedAge: run.age + 1,
    effects: selected.effects
  };
}

function buildDirectedDecisionEffects(definition: EventDefinition): Record<DecisionType, DirectedDecisionEffect> {
  const [primary, secondary] = eventStatsForDefinition(definition);
  return {
    safe: {
      success: { [secondary]: 1 },
      failure: { [secondary]: -1 }
    },
    balanced: {
      success: { [primary]: 2, [secondary]: 1 },
      failure: { [primary]: -1, [secondary]: -1 }
    },
    risky: {
      success: { [primary]: 3, [secondary]: 1 },
      failure: { [primary]: -2, [secondary]: -1 }
    }
  };
}

function buildDirectedDecisionPolicy(definition: EventDefinition): Record<DecisionType, PendingDirectedDecisionPolicy> {
  return dynamicDecisionPolicies();
}

export function createDirectedMilestoneChoice(
  age: number,
  definition: EventDefinition,
  tuning: GameplayTuning
): MilestoneChoice {
  const base = generateMilestoneChoice(age, definition.promptHook || definition.title, tuning);
  const labels: Record<string, Array<{ label: string; description: string }>> = {
    guardian: [
      { label: "守住底线", description: "优先保护眼前的人与秩序。" },
      { label: "协调各方", description: "承担代价，争取更稳的解法。" },
      { label: "挺身而出", description: "以自身名誉赌一次转机。" }
    ],
    ambition: [
      { label: "留住筹码", description: "先稳住既有位置与资源。" },
      { label: "交换条件", description: "以部分让步换取上升空间。" },
      { label: "强行破局", description: "押上声誉与关系争夺主导。" }
    ],
    mentor: [
      { label: "静待积累", description: "把眼前机会换成长线基础。" },
      { label: "共同投入", description: "承担成本，换取可信同盟。" },
      { label: "押注传承", description: "以短期损失赌未来格局。" }
    ]
  };
  const preset = labels[definition.outcomeProfileId];
  if (preset) {
    base.options = base.options.map((option, index) => ({
      ...option,
      label: preset[index]?.label ?? option.label,
      description: preset[index]?.description ?? option.description
    }));
  }
  return base;
}

export function applyDirectedMilestonePresentation(
  run: InternalRunState,
  presentation: DirectedMilestonePresentation | undefined
): void {
  const choice = run.nextMilestoneChoice;
  if (!choice || !presentation) return;
  const background = presentation.background.trim();
  if (background) choice.background = background;
  const overrides = new Map(presentation.optionOverrides.map((option) => [option.id, option]));
  choice.options = choice.options.map((option) => {
    const override = overrides.get(option.id as DecisionType);
    if (!override) return option;
    return {
      ...option,
      label: override.label.trim() || option.label,
      description: override.description.trim() || option.description,
      abilityRefs: override.abilityRefs ?? [],
      locationDirective: override.locationDirective
    };
  });
}

function fallbackEventDefinition(
  world: WorldConfig,
  age: number,
  storyDirections: StoryDirectionDefinition[]
): EventDefinition {
  const title = world.yearlyEventHints[age % world.yearlyEventHints.length] ?? "寻常际遇";
  return {
    id: `${world.id}_ordinary_${age}`,
    worldId: world.id,
    title,
    kind: "normal",
    tags: ["ordinary", "fortune"],
    minAge: 0,
    cooldownYears: 0,
    baseWeight: 1,
    outcomeProfileId: "ordinary",
    storyDirectionIds: storyDirections.map((direction) => direction.id),
    focusTags: Array.from(new Set(storyDirections.flatMap((direction) => direction.focusTags))).slice(0, 8),
    promptHook: `围绕${title}展开一段与角色处境相符的人生片段。`
  };
}

function narrativeClosureEventDefinition(run: InternalRunState, world: WorldConfig): EventDefinition {
  return {
    id: `${world.id}_narrative_closure_${run.age + 1}`,
    worldId: world.id,
    title: "余波收束",
    kind: "normal",
    tags: ["narrative_closure"],
    minAge: run.age + 1,
    cooldownYears: 0,
    baseWeight: 100,
    outcomeProfileId: "ordinary",
    storyRole: "closure",
    storyPosition: "resolution",
    storyDirectionIds: run.story.activeDirectionId ? [run.story.activeDirectionId] : [],
    narrativeBeat: "ending",
    promptHook: "此前的冲突已经有了代价与回响，人物必须亲自面对最后的结果。"
  };
}

function storyPositionForNarrativeBeat(beat: NonNullable<EventDefinition["narrativeBeat"]>): EventDefinition["storyPosition"] {
  if (beat === "setup") return "origin";
  if (beat === "escalation") return "accumulation";
  if (beat === "pressure") return "pressure";
  if (beat === "climax") return "turn";
  if (beat === "payoff" || beat === "ending") return "resolution";
  return undefined;
}

/**
 * Build a legal scene from a world-owned archetype only when the concrete
 * event material for the required beat is exhausted. The generated definition
 * still uses the same thread, fact ledger and stage gates as normal material.
 */
function buildNarrativeArchetypeCandidates(
  run: InternalRunState,
  world: WorldConfig,
  narrativeWorld: NarrativeWorldDefinition,
  nextAge: number,
  beat: NonNullable<EventDefinition["narrativeBeat"]>
): EventDefinition[] {
  const archetypes = (narrativeWorld.sceneArchetypes ?? []).filter((archetype) => archetype.beats.includes(beat));
  if (archetypes.length === 0) return [];

  const activeScene = run.narrative.activeScene;
  const experiences = activeScene
    ? (() => {
        const thread = narrativeWorld.threads.find((item) => item.id === activeScene.threadId);
        const directionId = thread?.directionIds[0] ?? run.story.foregroundExperienceId ?? run.story.activeDirectionId;
        return directionId ? [{ directionId, threadId: activeScene.threadId }] : [];
      })()
    : (narrativeWorld.routeArcs ?? [])
      .map((route) => ({ directionId: route.directionId, threadId: route.coreThreadIds[0] }))
      .filter((experience): experience is { directionId: string; threadId: string } => Boolean(experience.threadId))
      .filter((experience) => {
        const thread = run.narrative.threads.find((item) => item.id === experience.threadId);
        return (!thread || thread.status === "resolved") && isNarrativeStageReady(
          narrativePromptSourceForRun(run),
          narrativeWorld,
          "opening",
          experience.directionId
        );
      });
  const mainlineFacts = narrativeWorld.mainlineFacts ?? [];
  const introducedFactCount = beat === "setup" || beat === "escalation"
    ? 1
    : beat === "pressure"
      ? 2
      : beat === "climax"
        ? 3
        : 0;

  return experiences.flatMap(({ directionId, threadId }) => archetypes.map((archetype) => {
    const thread = narrativeWorld.threads.find((item) => item.id === threadId);
    const introducedMainlineFacts = mainlineFacts.slice(0, introducedFactCount).map((fact) => ({
      id: fact.id,
      kind: fact.kind,
      label: fact.label,
      priority: fact.priority ?? 3
    }));
    const opensThread = beat === "setup";
    const resolvesThread = beat === "payoff";
    const threadFact: StoryFactDefinition | undefined = opensThread
      ? {
          id: `thread:${threadId}`,
          kind: "open_question",
          label: thread?.label ?? "一条需要继续面对的旧事",
          priority: 2,
          threadId,
          routeIds: [directionId]
        }
      : undefined;
    return {
      id: `${world.id}_archetype_${archetype.id}_${directionId.replace(/[^a-z0-9]+/gi, "_")}_${nextAge}`,
      worldId: world.id,
      factionId: directionId.split(".")[1],
      title: archetype.label,
      kind: beat === "setup" || beat === "pressure" || beat === "climax" ? "milestone" : "normal",
      tags: Array.from(new Set(["narrative_archetype", ...(archetype.focusTags ?? [])])),
      minAge: 0,
      cooldownYears: 0,
      baseWeight: archetype.baseWeight ?? 10,
      outcomeProfileId: archetype.outcomeProfileId ?? directionId.split(".")[1] ?? "ordinary",
      storyPosition: storyPositionForNarrativeBeat(beat),
      storyDirectionIds: [directionId],
      narrativeThreadIds: [threadId],
      opensThreads: opensThread ? [threadId] : undefined,
      resolvesThreads: resolvesThread ? [threadId] : undefined,
      narrativeBeat: beat,
      sceneArchetypeId: archetype.id,
      factEffect: {
        introduce: [...(threadFact ? [threadFact] : []), ...introducedMainlineFacts],
        modifyFactIds: [
          ...(beat !== "setup" && beat !== "payoff" ? [`thread:${threadId}`] : []),
          ...(beat === "payoff" ? mainlineFacts.map((fact) => fact.id) : [])
        ],
        resolveFactIds: resolvesThread ? [`thread:${threadId}`] : undefined
      },
      reclaimableFactIds: resolvesThread ? [`thread:${threadId}`] : undefined,
      promptHook: `${archetype.description} ${thread?.premise ?? ""}`.trim()
    };
  }));
}

function narrativeRouteIdsForDefinition(
  definition: EventDefinition,
  narrativeWorld?: NarrativeWorldDefinition | null
): string[] {
  const configuredRoutes = new Set((narrativeWorld?.routeArcs ?? []).map((route) => route.directionId));
  return Array.from(new Set(definition.storyDirectionIds ?? [])).filter((routeId) => (
    configuredRoutes.size === 0 || configuredRoutes.has(routeId)
  ));
}

function desiredNarrativeBeatsForRoute(
  run: InternalRunState,
  routeId: string,
  narrativeWorld?: NarrativeWorldDefinition | null,
  legacyThreadIds: readonly string[] = []
): Array<NonNullable<EventDefinition["narrativeBeat"]>> {
  const localProgress = getNarrativeRouteProgress(run.narrative, routeId);
  // Existing saves from the single-scene implementation have no routeProgress
  // yet. Read that scene only when its actual thread matches this route's
  // source material; never use it to block another route.
  const phase = localProgress?.phase ?? (
    run.narrative.activeScene && legacyThreadIds.includes(run.narrative.activeScene.threadId)
      ? run.narrative.activeScene.phase
      : undefined
  );
  if (!phase) return ["setup"];
  if (phase === "setup") return ["escalation"];
  if (phase === "escalation") {
    return isNarrativeWorldStageReady(narrativePromptSourceForRun(run), narrativeWorld, "pressure")
      ? ["pressure"]
      : ["escalation"];
  }
  if (phase === "pressure") {
    return isNarrativeWorldStageReady(narrativePromptSourceForRun(run), narrativeWorld, "climax")
      ? ["climax"]
      : ["pressure"];
  }
  return ["payoff"];
}

function isNarrativeRouteEventEligible(
  run: InternalRunState,
  definition: EventDefinition,
  routeId: string,
  narrativeWorld?: NarrativeWorldDefinition | null
): boolean {
  const beat = definition.narrativeBeat;
  if (!beat || beat === "ending") return false;
  if (!narrativeRouteIdsForDefinition(definition, narrativeWorld).includes(routeId)) return false;
  if (run.story.closureState === "guiding") return beat === "payoff";
  if (beat === "setup" && !isNarrativeMainlineActEntryReady(
    narrativePromptSourceForRun(run),
    narrativeWorld
  )) return false;
  return desiredNarrativeBeatsForRoute(
    run,
    routeId,
    narrativeWorld,
    definition.narrativeThreadIds ?? []
  ).includes(beat);
}

function isDirectedStoryPositionEligible(
  run: InternalRunState,
  definition: EventDefinition,
  narrativeWorld?: NarrativeWorldDefinition | null
): boolean {
  if (run.narrative.enabled && definition.narrativeBeat) {
    const beat = definition.narrativeBeat;
    if (run.story.closureState === "guiding") {
      return beat === "ending" || narrativeRouteIdsForDefinition(definition, narrativeWorld)
        .some((routeId) => desiredNarrativeBeatsForRoute(run, routeId, narrativeWorld).includes("payoff"));
    }
    return narrativeRouteIdsForDefinition(definition, narrativeWorld)
      .some((routeId) => isNarrativeRouteEventEligible(run, definition, routeId, narrativeWorld));
  }
  const position = definition.storyPosition;
  if (!position) return true;
  const completeness = run.story.completeness;
  if (completeness.origin < 1) return position === "origin";
  if (completeness.accumulation < 2) return position === "accumulation";
  if (completeness.pressure < 2) return position === "pressure";
  if (completeness.turn < 1) return position === "turn";
  if (!run.story.closureEligible) {
    // A payoff may use a resolution-position event. It must remain available
    // long enough to satisfy the narrative closure gate.
    return position !== "resolution" || definition.narrativeBeat === "payoff";
  }
  return true;
}

function hasDirectedEventPrerequisites(run: InternalRunState, definition: EventDefinition): boolean {
  const flags = new Set(run.story.flags);
  const blockedFlags = new Set(run.story.blockedFlags);
  if (!(definition.requiresFlags ?? []).every((flag) => flags.has(flag) && !blockedFlags.has(flag))) return false;
  const routeFact = (factId: string) => run.narrative.enabled && Boolean(definition.narrativeBeat) && factId.startsWith("thread:");
  if (!(definition.requiresFactIds ?? []).filter((factId) => !routeFact(factId)).every((factId) => hasOpenFact(run.story, factId))) return false;
  if ((definition.reclaimableFactIds ?? []).filter((factId) => !routeFact(factId)).some((factId) => !hasOpenFact(run.story, factId))) return false;
  if ((definition.modifiesFactIds ?? []).filter((factId) => !routeFact(factId)).some((factId) => !hasEstablishedFact(run.story, factId))) return false;
  if (run.narrative.enabled && definition.narrativeBeat) return true;
  if (!definition.followUpIds?.length) return true;
  return definition.followUpIds.some((eventId) => run.story.seenEventIds.includes(eventId));
}

function focusTagForCandidate(candidate: DirectedEventCandidate): string {
  return candidate.definition.focusTags?.[0]?.trim() || candidate.definition.outcomeProfileId || "ordinary";
}

function materializeDirectedCandidates(
  run: InternalRunState,
  difficulty: DifficultyConfig,
  definitions: EventDefinition[],
  items: ItemDefinition[],
  defaultKind: "normal" | "milestone"
): DirectedEventCandidate[] {
  const nextAge = run.age + (shouldHoldSceneAge(run) ? 0 : 1);
  const ranked = definitions
    .map((definition) => ({
      definition,
      score: candidateWeight(run, definition),
      tie: seedrandom(`${run.seed}:candidate:${nextAge}:${definition.id}`)()
    }))
    .sort((a, b) => b.score - a.score || b.tie - a.tie || a.definition.id.localeCompare(b.definition.id))
    .slice(0, DIRECTOR_EVENT_POOL_SIZE);

  return ranked.map(({ definition, score }) => {
    const candidateKind: "normal" | "milestone" = definition.kind === "milestone" ? "milestone" : defaultKind;
    const rng = seedrandom(`${run.seed}:event-preview:${nextAge}:${definition.id}`);
    const [primary, secondary] = eventStatsForDefinition(definition);
    const rewardBonus = collectPassiveEffects(run)
      .filter((effect) => effect.type === "reward_bonus")
      .reduce((sum, effect) => sum + Math.max(0, effect.amount ?? 0), 0);
    const positive = rng() < clamp(0.56 + difficulty.growthBias + rewardBonus, 0.2, 0.82);
    const magnitude = candidateKind === "milestone" ? 2 : 1;
    const statChanges = definition.narrativeBeat === "ending" || candidateKind === "milestone" || run.narrative.enabled
      ? {}
      : positive
        ? { [primary]: magnitude, [secondary]: 1 }
        : { [primary]: -magnitude, [secondary]: -1 };
    return {
      definition,
      kind: candidateKind,
      score,
      preview: {
        statChanges,
        item: positive ? pickItemReward(run, definition, items, rng) : undefined,
        decisionEffects: candidateKind === "milestone" ? buildDirectedDecisionEffects(definition) : undefined
      }
    };
  });
}

export function buildDirectedEventCandidates(
  run: InternalRunState,
  world: WorldConfig,
  difficulty: DifficultyConfig,
  definitions: EventDefinition[],
  items: ItemDefinition[],
  storyDirections: StoryDirectionDefinition[] = [],
  narrativeWorld?: NarrativeWorldDefinition | null
): DirectedEventCandidate[] {
  ensureStoryDirectorState(run);
  // A completed mainline may only move through the approved closing path. Do
  // not let a stale ordinary candidate reopen the story before the model asks
  // for closure and the engine accepts it.
  if (run.narrative.enabled && run.story.mainlineCompleted && run.story.closureState === "open") {
    return [];
  }
  const nextAge = run.age + (shouldHoldSceneAge(run) ? 0 : 1);
  const narrativeEnabled = run.narrative.enabled;
  let kind = resolveDirectorTurnKind(run, world);
  let forcedOpeningScene = false;
  let forcedSceneMilestone = false;
  const activeSceneBeat = !narrativeEnabled && run.narrative.activeScene
    ? desiredNarrativeBeats(run, "continue", narrativeWorld)[0]
    : undefined;
  if (!narrativeEnabled && run.narrative.activeScene) {
    // The legacy path still uses one active scene. Narrative mode projects the
    // most recently selected route for presentation only; it is not a global
    // eligibility gate.
    const entersDecisionBeat = (
      (activeSceneBeat === "pressure" && run.narrative.activeScene?.phase === "escalation") ||
      (activeSceneBeat === "climax" && run.narrative.activeScene?.phase === "pressure")
    );
    kind = entersDecisionBeat ? "milestone" : "normal";
    forcedSceneMilestone = entersDecisionBeat;
  }
  if (!narrativeEnabled && !run.narrative.activeScene) {
    const canOpenScene = definitions.some((definition) => (
      definition.worldId === world.id &&
      definition.narrativeBeat === "setup" &&
      hasDirectedEventPrerequisites(run, definition) &&
      isDirectedStoryPositionEligible(run, definition, narrativeWorld)
    ));
    if (canOpenScene) {
      // The first trace of a world conflict is lived as an ordinary year. A
      // player decision begins only after the scene has developed pressure.
      kind = "normal";
      forcedOpeningScene = true;
    }
  }
  const eligible = definitions.filter((definition) => {
    if (definition.worldId !== world.id) return false;
    if (!narrativeEnabled && (
      definition.kind !== "any" &&
      definition.kind !== kind &&
      !(forcedOpeningScene && definition.narrativeBeat === "setup") &&
      !(forcedSceneMilestone && (definition.narrativeBeat === "pressure" || definition.narrativeBeat === "climax")) &&
      !(activeSceneBeat && definition.narrativeBeat === activeSceneBeat)
    )) return false;
    const availableAt = run.story.cooldowns[definition.id] ?? 0;
    if (availableAt > nextAge) return false;
    if (!hasDirectedEventPrerequisites(run, definition)) return false;
    return isDirectedStoryPositionEligible(run, definition, narrativeWorld);
  });
  const legalCandidates = eligible;
  const resolutionCandidates = legalCandidates.filter((definition) => definition.storyPosition === "resolution");
  // Eligibility authorizes a model request only. The terminal scene exists
  // exclusively after that request has been approved into the guiding state.
  const shouldBuildClosureScene = run.narrative.enabled && !run.narrative.activeScene &&
    run.story.closureState === "guiding";
  const source = shouldBuildClosureScene
    ? [narrativeClosureEventDefinition(run, world)]
    : run.story.closureState === "guiding" && resolutionCandidates.length > 0
      ? resolutionCandidates
      : legalCandidates.length > 0
        ? legalCandidates
        : run.narrative.enabled
          ? []
          : [fallbackEventDefinition(world, nextAge, storyDirections)];
  const candidateKind: "normal" | "milestone" = !shouldBuildClosureScene && legalCandidates.length > 0 ? kind : "normal";
  const routedSource: Array<{
    definition: EventDefinition;
    routeId?: string;
    kind: "normal" | "milestone";
  }> = [];
  for (const definition of source) {
    if (!narrativeEnabled || !definition.narrativeBeat || definition.narrativeBeat === "ending") {
      routedSource.push({ definition, kind: candidateKind });
      continue;
    }
    for (const routeId of narrativeRouteIdsForDefinition(definition, narrativeWorld)) {
      if (!isNarrativeRouteEventEligible(run, definition, routeId, narrativeWorld)) continue;
      const progress = getNarrativeRouteProgress(run.narrative, routeId);
      const entersDecisionBeat = (
        (definition.narrativeBeat === "pressure" && progress?.phase === "escalation") ||
        (definition.narrativeBeat === "climax" && progress?.phase === "pressure")
      );
      routedSource.push({
        definition,
        routeId,
        kind: entersDecisionBeat ? "milestone" : "normal"
      });
    }
  }
  const ranked = routedSource
    .map(({ definition, routeId, kind: routeKind }) => ({
      definition,
      routeId,
      kind: routeKind,
      score: candidateWeight(run, definition),
      tie: seedrandom(`${run.seed}:candidate:${nextAge}:${routeId ?? "legacy"}:${definition.id}`)()
    }))
    .sort((a, b) => b.score - a.score || b.tie - a.tie || a.definition.id.localeCompare(b.definition.id))
    // The model chooses a route after this pool is built. Truncating globally
    // here can silently erase a legal route before the model ever sees it.
    // Focus projections still apply their own small limits.

  return ranked.map(({ definition, routeId, kind: routeKind, score }) => {
    const rng = seedrandom(`${run.seed}:event-preview:${nextAge}:${definition.id}`);
    const [primary, secondary] = eventStatsForDefinition(definition);
    const rewardBonus = collectPassiveEffects(run)
      .filter((effect) => effect.type === "reward_bonus")
      .reduce((sum, effect) => sum + Math.max(0, effect.amount ?? 0), 0);
    const positive = rng() < clamp(0.56 + difficulty.growthBias + rewardBonus, 0.2, 0.82);
    const magnitude = routeKind === "milestone" ? 2 : 1;
    const statChanges = definition.narrativeBeat === "ending" || routeKind === "milestone" || narrativeEnabled
      ? {}
      : positive
      ? { [primary]: magnitude, [secondary]: 1 }
      : { [primary]: -magnitude, [secondary]: -1 };
    return {
      definition,
      routeId,
      kind: routeKind,
      score,
      preview: {
        statChanges,
        item: positive ? pickItemReward(run, definition, items, rng) : undefined,
        decisionEffects: routeKind === "milestone" ? buildDirectedDecisionEffects(definition) : undefined
      }
    };
  });
}

export function buildDirectedFocusOptions(candidates: DirectedEventCandidate[]): DirectedFocusOption[] {
  const grouped = new Map<string, DirectedFocusOption>();
  for (const candidate of candidates) {
    const id = focusTagForCandidate(candidate);
    const existing = grouped.get(id);
    const weight = Math.max(1, candidate.score);
    if (existing) {
      existing.candidateCount += 1;
      existing.weight += weight;
      continue;
    }
    grouped.set(id, {
      id,
      storyPosition: candidate.definition.storyPosition,
      candidateCount: 1,
      weight
    });
  }
  return Array.from(grouped.values())
    .sort((a, b) => b.weight - a.weight || b.candidateCount - a.candidateCount || a.id.localeCompare(b.id))
    .slice(0, DIRECTOR_FOCUS_OPTION_LIMIT);
}

export function selectDirectedCandidateForFocus(
  run: InternalRunState,
  candidates: DirectedEventCandidate[],
  focusTag: string
): DirectedEventCandidate | undefined {
  const focused = candidates.filter((candidate) => focusTagForCandidate(candidate) === focusTag);
  const pool = focused.length > 0 ? focused : candidates;
  if (pool.length === 0) return undefined;
  const totalWeight = pool.reduce((sum, candidate) => sum + Math.max(1, candidate.score), 0);
  const rng = seedrandom(`${run.seed}:focus-event:${run.age + 1}:${focusTag}:${run.history.length}`);
  let cursor = rng() * totalWeight;
  for (const candidate of pool) {
    cursor -= Math.max(1, candidate.score);
    if (cursor <= 0) return candidate;
  }
  return pool[pool.length - 1];
}

function candidateSupportsStoryDirection(
  candidate: DirectedEventCandidate,
  direction: StoryDirectionDefinition
): boolean {
  if (candidate.routeId) return candidate.routeId === direction.id;
  if (candidate.definition.storyDirectionIds?.includes(direction.id)) return true;
  const candidateTags = new Set([
    ...candidate.definition.tags,
    ...(candidate.definition.focusTags ?? [])
  ]);
  return direction.focusTags.some((tag) => candidateTags.has(tag));
}

export function buildDirectedStoryDirections(
  candidates: DirectedEventCandidate[],
  storyDirections: StoryDirectionDefinition[]
): DirectedStoryDirection[] {
  return storyDirections
    .map((direction) => {
      const supported = candidates.filter((candidate) => candidateSupportsStoryDirection(candidate, direction));
      return {
        id: direction.id,
        label: direction.label,
        summary: direction.summary,
        focusTags: direction.focusTags,
        storyPosition: supported[0]?.definition.storyPosition,
        candidateCount: supported.length,
        weight: supported.reduce((sum, candidate) => sum + Math.max(1, candidate.score), 0)
      };
    })
    .filter((direction) => direction.candidateCount > 0)
    .sort((a, b) => b.weight - a.weight || b.candidateCount - a.candidateCount || a.id.localeCompare(b.id));
}

export function selectDirectedCandidateForDirection(
  run: InternalRunState,
  candidates: DirectedEventCandidate[],
  direction: StoryDirectionDefinition,
  materialId?: string
): DirectedEventCandidate | undefined {
  const supported = candidates.filter((candidate) => candidateSupportsStoryDirection(candidate, direction));
  const exact = materialId
    ? supported.find((candidate) => candidate.definition.id === materialId)
    : undefined;
  if (exact) return exact;

  const pool = supported.length > 0 ? supported : candidates;
  if (pool.length === 0) return undefined;
  const totalWeight = pool.reduce((sum, candidate) => sum + Math.max(1, candidate.score), 0);
  const rng = seedrandom(`${run.seed}:direction-event:${run.age + 1}:${direction.id}:${run.history.length}`);
  let cursor = rng() * totalWeight;
  for (const candidate of pool) {
    cursor -= Math.max(1, candidate.score);
    if (cursor <= 0) return candidate;
  }
  return pool[pool.length - 1];
}

function desiredNarrativeBeats(
  run: InternalRunState,
  intent: NarrativeIntent,
  narrativeWorld?: NarrativeWorldDefinition | null
): Array<NonNullable<EventDefinition["narrativeBeat"]>> {
  const phase = run.narrative.activeScene?.phase;
  if (!phase) return ["setup"];
  // A scene has a fixed causal order. The model may choose how to render the
  // next legal beat, but may not jump ahead and abandon its current conflict.
  if (phase === "setup") return ["escalation"];
  if (phase === "escalation") {
    return isNarrativeWorldStageReady(narrativePromptSourceForRun(run), narrativeWorld, "pressure")
      ? ["pressure"]
      : ["escalation"];
  }
  if (phase === "pressure") {
    return isNarrativeWorldStageReady(narrativePromptSourceForRun(run), narrativeWorld, "climax")
      ? ["climax"]
      : ["pressure"];
  }
  return ["payoff"];
}

export function buildDirectedNarrativeIntents(
  run: InternalRunState,
  candidates: DirectedEventCandidate[],
  narrativeWorld?: NarrativeWorldDefinition | null
): NarrativeIntent[] {
  if (run.narrative.enabled) {
    // Intent remains part of the existing tool contract, but route-local
    // progress decides the permitted beat. Do not turn it into a second
    // global state machine that can contradict the selected route.
    return candidates.length > 0 ? ["continue", "pressure", "payoff"] : ["continue"];
  }
  if (run.narrative.activeScene) {
    return ["continue"];
  }
  const available = new Set(candidates.map((candidate) => candidate.definition.narrativeBeat));
  const intents: NarrativeIntent[] = [];
  for (const intent of ["continue", "pressure", "payoff"] as NarrativeIntent[]) {
    if (desiredNarrativeBeats(run, intent, narrativeWorld).some((beat) => available.has(beat))) intents.push(intent);
  }
  return intents.length > 0 ? intents : ["continue"];
}

export function candidateAdvancesNarrativeComponent(
  run: InternalRunState,
  candidate: DirectedEventCandidate,
  componentId: string
): boolean {
  const focusState = run.narrative.components.find((component) => component.id === componentId && component.status !== "resolved");
  return Boolean(focusState && candidate.definition.narrativeComponentTransitions?.some((transition) => (
    transition.componentId === componentId && canAdvanceNarrativeComponent(focusState, transition.status)
  )));
}

function componentHintForFocus(
  definition: NarrativeComponentDefinition,
  status: InternalRunState["narrative"]["components"][number]["status"]
): string {
  if (status === "introduced") return definition.introHint;
  if (status === "active") return definition.activeHint;
  if (status === "escalated") return definition.escalationHint;
  return definition.payoffHint;
}

/** Only expose components that the current legal event pool can actually advance. */
export function buildDirectedNarrativeComponentFocuses(
  run: InternalRunState,
  candidates: DirectedEventCandidate[],
  narrativeWorld?: NarrativeWorldDefinition | null
): DirectedNarrativeComponentFocus[] {
  const definitions = new Map((narrativeWorld?.components ?? []).map((component) => [component.id, component]));
  return run.narrative.components
    .filter((state) => state.status !== "resolved")
    .map((state) => {
      const definition = definitions.get(state.id);
      const related = candidates.filter((candidate) => (
        candidateAdvancesNarrativeComponent(run, candidate, state.id)
      ));
      return definition && related.length > 0
        ? {
            id: definition.id,
            label: definition.label,
            hint: componentHintForFocus(definition, state.status),
            candidateCount: related.length,
            weight: related.reduce((sum, candidate) => sum + Math.max(1, candidate.score), 0),
            status: state.status,
            priority: definition.priority,
            lastTouchedAge: state.lastTouchedAge
          }
        : undefined;
    })
    .filter((focus): focus is DirectedNarrativeComponentFocus & {
      status: InternalRunState["narrative"]["components"][number]["status"];
      priority: number;
      lastTouchedAge: number;
    } => Boolean(focus))
    .sort((a, b) => {
      const statusWeight: Record<typeof a.status, number> = {
        introduced: 1,
        active: 2,
        escalated: 3,
        payable: 4,
        resolved: 0
      };
      if (statusWeight[a.status] !== statusWeight[b.status]) return statusWeight[b.status] - statusWeight[a.status];
      if (a.priority !== b.priority) return b.priority - a.priority;
      if (a.weight !== b.weight) return b.weight - a.weight;
      return b.lastTouchedAge - a.lastTouchedAge;
    })
    .slice(0, 3)
    .map(({ status: _status, priority: _priority, lastTouchedAge: _lastTouchedAge, ...focus }) => focus);
}

/** Only expose scene categories that the engine can realize this turn. */
export function buildDirectedSceneArchetypeOptions(
  candidates: DirectedEventCandidate[],
  narrativeWorld?: NarrativeWorldDefinition | null
): DirectedSceneArchetypeOption[] {
  const definitions = new Map((narrativeWorld?.sceneArchetypes ?? []).map((item) => [item.id, item]));
  const counts = new Map<string, number>();
  for (const candidate of candidates) {
    const id = candidate.definition.sceneArchetypeId;
    if (!id || !definitions.has(id)) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([id, candidateCount]) => {
      const definition = definitions.get(id)!;
      return { id, label: definition.label, description: definition.description, candidateCount };
    })
    .sort((a, b) => b.candidateCount - a.candidateCount || a.id.localeCompare(b.id))
    .slice(0, DIRECTOR_FOCUS_OPTION_LIMIT);
}

export function selectDirectedCandidateForIntent(
  run: InternalRunState,
  candidates: DirectedEventCandidate[],
  intent: NarrativeIntent,
  focusComponentId?: string,
  sceneArchetypeId?: string,
  narrativeWorld?: NarrativeWorldDefinition | null,
  routeId?: string
): DirectedEventCandidate | undefined {
  const routeCandidates = routeId
    ? candidates.filter((candidate) => candidate.routeId
      ? candidate.routeId === routeId
      : candidate.definition.storyDirectionIds?.includes(routeId))
    : candidates;
  const scoped = routeId && run.narrative.enabled
    ? routeCandidates.filter((candidate) => desiredNarrativeBeatsForRoute(
      run,
      routeId,
      narrativeWorld,
      candidate.definition.narrativeThreadIds ?? []
    ).includes(candidate.definition.narrativeBeat ?? "setup"))
    : routeCandidates.filter((candidate) => new Set(desiredNarrativeBeats(
      run,
      run.narrative.activeScene ? "continue" : intent,
      narrativeWorld
    )).has(candidate.definition.narrativeBeat ?? "setup"));
  // A missing beat must not silently jump to another causal beat or route.
  // The same candidate pool is also used to decide whether background years
  // should advance, so this exposes data/state inconsistencies before a model
  // request can produce an empty turn.
  const basePool = scoped;
  const archetypeScoped = sceneArchetypeId
    ? basePool.filter((candidate) => candidate.definition.sceneArchetypeId === sceneArchetypeId)
    : [];
  const archetypePool = archetypeScoped.length > 0 ? archetypeScoped : basePool;
  const focused = focusComponentId
    ? archetypePool.filter((candidate) => candidateAdvancesNarrativeComponent(run, candidate, focusComponentId))
    : [];
  const pool = focused.length > 0 ? focused : archetypePool;
  if (pool.length === 0) return undefined;
  const totalWeight = pool.reduce((sum, candidate) => sum + Math.max(1, candidate.score), 0);
  const rng = seedrandom(`${run.seed}:narrative-intent:${run.age + 1}:${intent}:${run.history.length}`);
  let cursor = rng() * totalWeight;
  for (const candidate of pool) {
    cursor -= Math.max(1, candidate.score);
    if (cursor <= 0) return candidate;
  }
  return pool[pool.length - 1];
}

export function buildDirectedDecisionDirections(
  run: InternalRunState,
  directions: DirectedStoryDirection[],
  definitions: StoryDirectionDefinition[]
): Record<DecisionType, StoryDirectionDefinition> | undefined {
  const byId = new Map(definitions.map((direction) => [direction.id, direction]));
  const ranked = directions
    .map((direction) => byId.get(direction.id))
    .filter((direction): direction is StoryDirectionDefinition => Boolean(direction));
  if (definitions.length === 0) return undefined;

  const active = run.story.activeDirectionId
    ? byId.get(run.story.activeDirectionId)
    : undefined;
  if (ranked.length === 0 && !active) return undefined;
  const ordered = active
    ? [active]
    : ranked.length > 0
      ? ranked
      : definitions;
  const pick = (index: number): StoryDirectionDefinition => ordered[index] ?? ordered[0]!;
  return {
    safe: pick(0),
    balanced: pick(1),
    risky: pick(2)
  };
}

function applyStoryDirection(
  run: InternalRunState,
  direction: StoryDirectionDefinition,
  committed: boolean
): void {
  const story = ensureStoryDirectorState(run);
  if (!committed) return;
  if (!story.contract.initialDirectionId) {
    story.contract.initialDirectionId = direction.id;
    story.contract.coreThreadIds = Array.from(new Set([
      ...story.contract.coreThreadIds,
      ...direction.openingThreadIds
    ]));
    story.openThreads = Array.from(new Set([...story.openThreads, ...direction.openingThreadIds])).slice(-8);
  }
  story.foregroundExperienceId = direction.id;
  story.activeDirectionId = direction.id;
  story.committedDirectionIds = [
    ...story.committedDirectionIds.filter((id) => id !== direction.id),
    direction.id
  ].slice(-12);
  story.lastDirectionCommitAge = run.age;
  story.openThreads = Array.from(new Set([...story.openThreads, ...direction.openingThreadIds])).slice(-8);
  story.closureEligible = run.narrative.enabled ? Boolean(story.mainlineCompleted) : isClosureEligible(story, run.narrative);
}

/**
 * Keep a route-selection history without treating any selected route as an
 * exclusive branch. The first selection only anchors legacy ending metadata;
 * subsequent selections remain equally available.
 */
function recordNarrativeRouteSelection(
  run: InternalRunState,
  routeId: string,
  narrativeWorld?: NarrativeWorldDefinition | null
): void {
  const story = ensureStoryDirectorState(run);
  const route = narrativeWorld?.routeArcs?.find((item) => item.directionId === routeId);
  if (!story.contract.initialDirectionId) {
    story.contract.initialDirectionId = routeId;
    story.contract.coreThreadIds = Array.from(new Set([
      ...story.contract.coreThreadIds,
      ...(route?.coreThreadIds ?? [])
    ])).slice(-12);
  }
  story.foregroundExperienceId = routeId;
  story.activeDirectionId = routeId;
  story.committedDirectionIds = [
    ...story.committedDirectionIds.filter((id) => id !== routeId),
    routeId
  ].slice(-12);
  story.lastDirectionCommitAge = run.age;
}

function introduceMainlineActFacts(
  story: StoryDirectorState,
  act: NonNullable<NarrativeWorldDefinition["mainlineActs"]>[number],
  narrativeWorld: NarrativeWorldDefinition | null | undefined,
  age: number,
  sourceEventId: string
): void {
  const factById = new Map((narrativeWorld?.mainlineFacts ?? []).map((fact) => [fact.id, fact]));
  applyStoryFactEffect(story, {
    introduce: Array.from(new Set([...(act.factId ? [act.factId] : []), ...(act.introduceFactIds ?? [])]))
      .map((id) => factById.get(id))
      .filter((fact): fact is NonNullable<typeof fact> => Boolean(fact))
      .map((fact) => ({ id: fact.id, kind: fact.kind, label: fact.label, priority: fact.priority ?? 3 }))
  }, age, sourceEventId);
}

interface MainlineActCompletionRecord {
  sourceId: string;
  experienceId?: string;
  threadId: string;
  openedAge: number;
  decisionCount: number;
}



function recordMainlineActCompletion(
  run: InternalRunState,
  act: NonNullable<NarrativeWorldDefinition["mainlineActs"]>[number],
  record: MainlineActCompletionRecord
): boolean {
  if (run.narrative.completedScenes.some((scene) => scene.mainlineActId === act.id)) return false;
  run.narrative.completedScenes = [
    ...run.narrative.completedScenes,
    {
      id: `mainline:${act.id}:${record.sourceId}:${run.age}`,
      experienceId: record.experienceId,
      threadId: record.threadId,
      mainlineActId: act.id,
      openedAge: record.openedAge,
      resolvedAge: run.age,
      decisionCount: Math.max(1, record.decisionCount)
    }
  ].slice(-12);
  return true;
}

function recordMainlineActPayoff(
  run: InternalRunState,
  act: NonNullable<NarrativeWorldDefinition["mainlineActs"]>[number],
  mainlineActs: NonNullable<NarrativeWorldDefinition["mainlineActs"]>,
  definition: EventDefinition,
  experienceId: string | undefined,
  story: StoryDirectorState
): void {
  const activeScene = run.narrative.activeScene;
  recordMainlineActCompletion(run, act, {
    sourceId: definition.id,
    experienceId,
    threadId: activeScene?.threadId ?? definition.narrativeThreadIds?.[0] ?? experienceId ?? act.id,
    openedAge: activeScene?.openedAge ?? run.age,
    // The payoff event itself is an irreversible scene; its player choice is
    // recorded separately by the existing milestone path.
    decisionCount: activeScene?.decisionCount ?? 0
  });
  run.narrative.lastResolvedSceneAge = run.age;
  run.narrative.activeScene = undefined;
  run.narrative.sceneClock = { ...run.narrative.sceneClock, mode: "advance", sameAgeTurnCount: 0 };
  const actIndex = mainlineActs.findIndex((item) => item.id === act.id);
  const nextAct = actIndex >= 0 ? mainlineActs[actIndex + 1] : undefined;
  run.narrative.activeMainlineActId = nextAct?.id;
  if (nextAct) {
    // A world act owns only local beat bookkeeping. Facts, characters and
    // consequences persist, while every route starts the next act fresh.
    run.narrative.routeProgress = [];
  }
  if (!nextAct && experienceId) {
    story.closureExperienceId = experienceId;
  }
}

function refreshNarrativeClosureEligibility(
  run: InternalRunState,
  narrativeWorld?: NarrativeWorldDefinition | null
): void {
  const story = ensureStoryDirectorState(run);
  refreshNarrativeMainlineCompletion(narrativePromptSourceForRun(run), narrativeWorld);
  story.closureEligible = run.narrative.enabled ? Boolean(story.mainlineCompleted) : isClosureEligible(story, run.narrative);
  if (story.closureEligible && run.narrative.enabled && run.narrative.endingState === "open") {
    run.narrative.endingState = "eligible";
  }
}

function updateStoryAfterEvent(
  run: InternalRunState,
  candidate: DirectedEventCandidate,
  direction?: StoryDirectionDefinition,
  narrativeWorld?: NarrativeWorldDefinition | null,
  experienceIdOverride?: string,
  completeMainlineAct = false
): void {
  const { definition } = candidate;
  const story = ensureStoryDirectorState(run);
  const mainlineActs = narrativeWorld?.mainlineActs ?? [];
  const isEndingEvent = definition.narrativeBeat === "ending";
  let mainlineActId = isEndingEvent
    ? undefined
    : run.narrative.activeScene?.mainlineActId ?? run.narrative.activeMainlineActId;
  if (!isEndingEvent && !mainlineActId && mainlineActs.length > 0) {
    let actIndex = Math.min(run.narrative.completedScenes.length, mainlineActs.length - 1);
    // A migrated or damaged save may have completed a scene without its prerequisite fact.
    // Reopen the nearest compatible act instead of progressing into an unreachable one.
    while (actIndex > 0 && (mainlineActs[actIndex].requiredFactIds ?? []).some((id) => !hasEstablishedFact(story, id))) {
      actIndex -= 1;
    }
    mainlineActId = mainlineActs[actIndex]?.id;
  }
  const mainlineAct = mainlineActs.find((act) => act.id === mainlineActId);
  if (mainlineActId) run.narrative.activeMainlineActId = mainlineActId;
  story.seenEventIds = [...story.seenEventIds.filter((id) => id !== definition.id), definition.id].slice(-24);
  if (definition.cooldownYears > 0) {
    story.cooldowns[definition.id] = run.age + definition.cooldownYears;
  }
  if (definition.factionId) {
    story.factionTension[definition.factionId] = (story.factionTension[definition.factionId] ?? 0) + 1;
  }
  const resolvedThreads = new Set(definition.resolvesThreads ?? []);
  if (resolvedThreads.size > 0) {
    story.openThreads = story.openThreads.filter((thread) => !resolvedThreads.has(thread));
    story.resolvedThreadIds = Array.from(new Set([
      ...story.resolvedThreadIds,
      ...resolvedThreads
    ])).slice(-16);
  }
  const openedThreads = definition.opensThreads ?? [];
  if (openedThreads.length > 0) {
    story.openThreads = Array.from(new Set([...story.openThreads, ...openedThreads])).slice(-8);
  }
  const clearedFlags = new Set(definition.clearsFlags ?? []);
  story.flags = Array.from(
    new Set([
      ...story.flags.filter((flag) => !clearedFlags.has(flag)),
      `event:${definition.id}`,
      ...(definition.setsFlags ?? [])
    ])
  ).slice(-32);
  story.blockedFlags = Array.from(new Set([...story.blockedFlags, ...(definition.blocksFlags ?? [])])).slice(-32);

  if (definition.focusTags?.length) {
    story.activeFocusTag = definition.focusTags[0];
  }
  // A director route is model-selected world data. It may differ from the
  // event metadata used for balance, and must not be replaced by that metadata.
  const eventExperienceId = candidate.routeId ?? experienceIdOverride ?? definition.storyDirectionIds?.[0];
  if (eventExperienceId) recordNarrativeRouteSelection(run, eventExperienceId, narrativeWorld);
  if (direction) applyStoryDirection(run, direction, false);
  story.lastStoryPosition = definition.storyPosition;
  if (definition.storyPosition) {
    story.completeness[definition.storyPosition] = Math.min(
      3,
      story.completeness[definition.storyPosition] + 1
    );
  }
  run.narrative = applyNarrativeEvent(
    run.narrative,
    definition,
    run.age,
    narrativeWorld?.components,
    story.flags,
    { mainlineActId, experienceId: eventExperienceId, routeId: eventExperienceId }
  );
  applyStoryFactEffect(story, definition.factEffect, run.age, definition.id);
  applyStoryFactEffect(story, {
    modifyFactIds: definition.modifiesFactIds,
    resolveFactIds: definition.reclaimableFactIds
  }, run.age, definition.id);
  if (mainlineAct) {
    // A world act starts from the first model-selected scene, not from a
    // particular legacy setup event. This lets all routes remain open.
    introduceMainlineActFacts(story, mainlineAct, narrativeWorld, run.age, definition.id);
  }
  if (completeMainlineAct && definition.narrativeBeat === "payoff" && mainlineAct) {
    applyStoryFactEffect(story, {
      resolveFactIds: mainlineAct.resolveFactIds
    }, run.age, definition.id);
    recordMainlineActPayoff(run, mainlineAct, mainlineActs, definition, eventExperienceId, story);
  }
  refreshNarrativeClosureEligibility(run, narrativeWorld);
}

export type DirectedClosureOutcome = "ignored" | "guiding" | "finished";

export function canRequestDirectedClosure(
  run: InternalRunState,
  narrativeWorld?: NarrativeWorldDefinition | null
): boolean {
  const story = ensureStoryDirectorState(run);
  if (
    run.ended ||
    run.nextMilestoneChoice ||
    run.survivalCrisis || run.choiceExecution ||
    (story.closureState !== "open" && !(run.narrative.version >= 18 && story.closureState === "guiding" && run.narrative.confirmedEnding)) ||
    Boolean(run.narrative.activeScene)
  ) {
    return false;
  }

  if (!run.narrative.enabled) return story.closureEligible;
  if (run.narrative.endingBlueprintId) return true;
  return assessClosureReadiness({
    worldId: run.worldId,
    age: run.age,
    personaPrompt: run.personaPrompt,
    cards: run.cards,
    items: run.items,
    story,
    narrative: run.narrative,
    stats: run.stats,
  }, narrativeWorld ?? null).eligible;
}

/**
 * Move an already-complete narrative into the engine-approved ending path.
 * This is also the recovery point for a malformed closing tool response: it
 * locks the assessed blueprint, but it never advances an unrelated year.
 */
export function beginDirectedClosureGuidance(
  run: InternalRunState,
  narrativeWorld?: NarrativeWorldDefinition | null
): boolean {
  const story = ensureStoryDirectorState(run);
  if (run.ended || story.closureState === "finished" || run.narrative.activeScene) return false;
  if (story.closureState === "guiding") return true;
  if (story.closureState !== "open") return false;
  if (!canRequestDirectedClosure(run, narrativeWorld)) return false;

  if (run.narrative.enabled && !run.narrative.endingBlueprintId) {
    const assessment = assessEnding({
      worldId: run.worldId,
      age: run.age,
      personaPrompt: run.personaPrompt,
      cards: run.cards,
      items: run.items,
      story,
      narrative: run.narrative,
      stats: run.stats,
      fame: run.fame,
      history: run.history,
      tuning: run.tuningSnapshot,
      difficultyId: run.difficultyId
    }, narrativeWorld ?? null);
    if (!assessment.eligible) return false;
    run.narrative = lockNarrativeEnding(run.narrative, assessment);
    if (!run.narrative.endingBlueprintId) return false;
  }

  story.closureState = "guiding";
  run.narrative = setNarrativeEndingState(run.narrative, "guiding");
  return true;
}

export function applyDirectedClosureRequest(
  run: InternalRunState,
  action: "guide" | "finish",
  narrativeWorld?: NarrativeWorldDefinition | null
): DirectedClosureOutcome {
  const story = ensureStoryDirectorState(run);
  const isApprovedFinish = action === "finish" &&
    story.closureState === "guiding" &&
    (!run.narrative.enabled || run.narrative.endingState === "guiding");
  if (action === "guide") {
    return beginDirectedClosureGuidance(run, narrativeWorld) ? "guiding" : "ignored";
  }
  if (!isApprovedFinish) return "ignored";

  if (
    action !== "finish" ||
    story.closureState !== "guiding" ||
    (run.narrative.enabled ? !isNarrativeEndingEligible(story, run.narrative) : story.completeness.resolution < 1)
  ) {
    story.closureState = "guiding";
    run.narrative = setNarrativeEndingState(run.narrative, "guiding");
    return "guiding";
  }

  story.closureState = "finished";
  run.narrative = setNarrativeEndingState(run.narrative, "finished");
  run.ended = true;
  if (run.narrative.enabled) {
    if (run.outcome !== "dead") {
      run.outcome = "completed";
      run.deathCause = undefined;
    }
  } else if (run.ascension.unlocked) {
    run.outcome = "ascended";
  }
  run.endingSummary = calcEnding(run);
  return "finished";
}

export function advanceWithDirectedEvent(
  run: InternalRunState,
  world: WorldConfig,
  candidate: DirectedEventCandidate,
  narrative: string,
  storyDirection?: StoryDirectionDefinition,
  decisionDirections?: Record<DecisionType, StoryDirectionDefinition>,
  narrativeWorld?: NarrativeWorldDefinition | null,
  options?: {
    attributeOutcome?: ApprovedNarrativeAttributeOutcome;
    attributePolicy?: NarrativeAttributePolicy;
    experienceId?: string;
    sceneClockMode?: "advance" | "hold";
    /** Only an actual payoff event may complete the current world act. */
    completeMainlineAct?: boolean;
  }
): { updated: InternalRunState; fromAge: number; toAge: number; chunk: YearEvent[] } {
  if (run.ended || run.nextMilestoneChoice) {
    return { updated: run, fromAge: run.age, toAge: run.age, chunk: [] };
  }
  const fromAge = run.age;
  const heldAge = shouldHoldSceneAge(run);
  if (!heldAge) run.age += 1;
  const tuning = run.tuningSnapshot ?? createDefaultGameplayTuning();
  const stage = resolveAgeStage(run.age, world);
  const stageCap = resolveStageDeltaCap(stage.id, tuning);
  const modelChanges = options?.attributeOutcome
    ? approveNarrativeAttributeOutcome(
      run,
      world,
      options.attributeOutcome,
      "background",
      options.attributePolicy ?? (candidate.kind === "normal" ? getDirectedEventAttributePolicy(candidate.definition) : undefined)
    )
    : undefined;
  if (run.narrative.enabled && candidate.kind === "normal" && candidate.definition.narrativeBeat !== "ending" && !modelChanges) {
    throw new Error("scene_outcome_required");
  }
  const baseChanges = modelChanges ?? reduceNegativeChanges(run, clampYearlyChangesByStage(candidate.preview.statChanges, stageCap));
  const changes = heldAge
    ? baseChanges
    : applyAnnualFamilyPhysiqueSupport(
      run,
      baseChanges,
      narrativeWorld,
      seedrandom(`${run.seed}:family-support:directed:${run.age}:${candidate.definition.id}`)
    );
  const tone = classifyEventTone(changes, stageCap, tuning);
  run.stats = applyChanges(run.stats, changes);
  resetRecoveredSurvivalStreak(run);
  run.ageStage = stage;
  updateNegativeStreaks(run);
  if (candidate.preview.item && !run.items.some((item) => item.id === candidate.preview.item?.id)) {
    run.items.push(candidate.preview.item);
  }
  const event: YearEvent = {
    age: run.age,
    title: `${run.age}岁·${candidate.definition.title}`,
    summary: narrative.trim() || `这一年，你在${candidate.definition.title}中经历了新的转折。`,
    statChanges: changes,
    tags: [
      "director",
      candidate.kind,
      `event_${candidate.definition.id}`,
      `tone_${tone}`,
      ...(storyDirection ? [`direction_${storyDirection.id}`] : []),
      ...candidate.definition.tags,
      ...(candidate.preview.item ? [`item_${candidate.preview.item.id}`] : [])
    ]
  };
  run.history.push(event);
  updateStoryAfterEvent(
    run,
    candidate,
    storyDirection,
    narrativeWorld,
    options?.experienceId,
    options?.completeMainlineAct
  );
  refreshRunFame(run);
  if (candidate.definition.narrativeBeat === "setup" && options?.sceneClockMode) {
    run.narrative.sceneClock = {
      ...run.narrative.sceneClock,
      mode: options.sceneClockMode,
      sameAgeTurnCount: 0
    };
  }
  if (heldAge && run.narrative.activeScene) {
    run.narrative.sceneClock = {
      ...run.narrative.sceneClock,
      sameAgeTurnCount: run.narrative.sceneClock.sameAgeTurnCount + 1
    };
  }

  if (!heldAge) {
    const rng = seedrandom(`${run.seed}:director-resolve:${run.age}:${candidate.definition.id}`);
    updateAnnualSurvivalRisk(run, world, narrativeWorld, `directed:${candidate.definition.id}`);
    if (!run.survivalCrisis) {
      run.ascension = maybeUnlockAscension(run, rng);
    }
  }

  if (!run.ended && !run.survivalCrisis && candidate.kind === "milestone") {
    run.nextMilestoneChoice = createDirectedMilestoneChoice(run.age, candidate.definition, tuning);
    run.pendingDirectedDecisionEffects = candidate.preview.decisionEffects;
    run.pendingDirectedDecisionPolicy = buildDirectedDecisionPolicy(candidate.definition);
    run.pendingDirectedDecisionDirections = decisionDirections;
    run.pendingDirectedDecisionFactEffects = candidate.definition.decisionFactEffects;
    run.yearsSinceLastMilestone = 0;
  } else if (!run.ended && !run.survivalCrisis) {
    run.pendingDirectedDecisionDirections = undefined;
    run.pendingDirectedDecisionFactEffects = undefined;
    run.pendingDirectedDecisionPolicy = undefined;
    run.yearsSinceLastMilestone += 1;
  }
  return { updated: run, fromAge, toAge: run.age, chunk: [event] };
}

export interface DynamicNarrativeScenePayload {
  eventFlow?: import("@reroll/shared").NarrativeEventFlowSource;
  handoff?: import("./narrative/handoff.js").NarrativeRoundHandoff;
  patternIds: string[];
  forceIds: string[];
  narrative: string;
  factUpdates?: NarrativeFactUpdates;
  relationshipUpdates?: NarrativeRelationshipUpdate[];
  participants: Array<{
    /** `new` creates a character only when it is marked recurring; a known id reuses it. */
    characterRef?: string;
    name: string;
    factionId?: string;
    role?: string;
    description?: string;
    recurring: boolean;
    relationship?: Pick<NarrativeCharacterRelationship, "stance" | "summary">;
  }>;
  attributeOutcome?: ApprovedNarrativeAttributeOutcome;
  attributePolicy?: NarrativeAttributePolicy;
  nextClock?: "advance" | "hold";
  sceneAge?: number;
  createsDecision?: boolean;
  decisionBrief?: NarrativeDecisionBrief;
}



/** Complete an observed act identically after a scene or a player's choice. */
function completeObservedNarrativeAct(
  run: InternalRunState,
  narrativeWorld: NarrativeWorldDefinition,
  act: NonNullable<NarrativeWorldDefinition["mainlineActs"]>[number],
  details: { sourceId: string; narrative: string; characterIds: string[]; factionIds: string[]; experienceId?: string; openedAge: number; decisionCount: number }
): { factIds: string[] } {
  if (run.narrative.actCanon.some((entry) => entry.actId === act.id)) return { factIds: [] };
  const factId = act.factId ?? act.introduceFactIds?.[0];
  const threadId = `arc:${act.id}`;
  const resolvedActFactIds = Array.from(new Set([
    ...(factId ? [factId] : []),
    ...(act.resolveFactIds ?? [])
  ]));
  if (resolvedActFactIds.length) {
    applyStoryFactEffect(run.story, { resolveFactIds: resolvedActFactIds }, run.age, details.sourceId);
    for (const entry of run.story.factLedger?.facts ?? []) {
      if (resolvedActFactIds.includes(entry.id) && entry.status === "resolved" && !entry.resolutionSummary) {
        entry.resolutionSummary = details.narrative;
      }
    }
  }
  const handoffFactIds = (run.story.factLedger?.facts ?? []).filter((fact) => fact.lastSourceEventId === details.sourceId).map((fact) => fact.id);
  commitNarrativeMemory(run.narrative, {
    id: `memory:${details.sourceId}`, age: run.age, text: details.narrative.trim(), factIds: handoffFactIds,
    characterIds: details.characterIds, factionIds: details.factionIds
  });
  for (const id of details.characterIds) {
    const character = run.narrative.dynamicCharacters.find((entry) => entry.id === id);
    if (!character) continue;
    character.relatedFactIds = Array.from(new Set([...character.relatedFactIds, ...handoffFactIds])).slice(-8);
  }
  recordMainlineActCompletion(run, act, {
    sourceId: details.sourceId,
    experienceId: details.experienceId,
    threadId,
    openedAge: details.openedAge,
    decisionCount: details.decisionCount
  });
  commitNarrativeActCanon(run, {
    actId: act.id, sourceEventId: details.sourceId, resolvedAge: run.age,
    routeId: details.experienceId
  });
  run.narrative.lastResolvedSceneAge = run.age;
  run.narrative.activeScene = undefined;
  const advanced = advanceNarrativeAct(run.narrative, narrativeWorld, run.age);
  run.narrative = advanced.state;
  refreshNarrativeClosureEligibility(run, narrativeWorld);
  return { factIds: handoffFactIds };
}

/**
 * The dynamic director records a world-act beat, not a static event candidate.
 * Route IDs remain an open model choice; the engine only validates package IDs
 * and settles time, facts, attributes and the decision boundary.
 */
export function advanceWithDynamicNarrativeScene(
  run: InternalRunState,
  world: WorldConfig,
  narrativeWorld: NarrativeWorldDefinition,
  payload: DynamicNarrativeScenePayload
): { updated: InternalRunState; fromAge: number; toAge: number; chunk: YearEvent[]; factIds: string[]; completedActId?: string } {
  if (run.ended || run.nextMilestoneChoice || run.survivalCrisis) return { updated: run, fromAge: run.age, toAge: run.age, chunk: [], factIds: [] };
  if (run.narrative.enabled && run.story.mainlineCompleted) {
    throw new Error("dynamic_scene_after_mainline_complete");
  }
  const createsDecision = payload.createsDecision === true;
  if (!createsDecision) requireNarrativeNextClock(payload.nextClock);
  const knownPatterns = new Set((narrativeWorld.storyPatterns ?? []).map((item) => item.id));
  if (payload.patternIds.some((id) => !knownPatterns.has(id))) throw new Error("dynamic_scene_pattern_invalid");
  const runtimeState = ensureNarrativeActRuntime(run.narrative, narrativeWorld, run.age);
  run.narrative = runtimeState;
  const runtime = run.narrative.actRuntime;
  const act = isContinuousLife(run) ? continuousLifeFrame(run) : runtime ? narrativeWorld.mainlineActs?.find((item) => item.id === runtime.actId) : undefined;
  if ((!runtime && !isContinuousLife(run)) || !act) throw new Error("dynamic_scene_act_invalid");
  const knownForces = new Set((narrativeWorld.socialForces ?? []).map((force) => force.id));
  if (payload.forceIds.some((id) => !knownForces.has(id))) throw new Error("dynamic_scene_force_invalid");
  validateEventFlowSceneSource(run, payload.eventFlow, createsDecision);
  const ending = !createsDecision ? eventFlowEnding(run, payload.eventFlow) : undefined;
  const rewards = !createsDecision ? eventFlowAttributeRewards(run, payload.eventFlow) : undefined;
  const fromAge = run.age;
  const sceneAge = payload.sceneAge ?? (shouldHoldSceneAge(run) ? run.age : run.age + 1);
  if (sceneAge !== run.age && sceneAge !== run.age + 1) throw new Error("dynamic_scene_age_invalid");
  const heldAge = sceneAge === run.age;
  if (run.narrative.version >= 25) run.narrative.sceneClock.sameAgeTurnCount = heldAge
    ? run.narrative.sceneClock.sameAgeTurnCount + 1 : 0;
  const changes = createsDecision ? undefined : rewards ? effectiveAttributeRewards(run.stats, rewards) : payload.attributeOutcome
    ? approveNarrativeAttributeOutcome({ ...run, age: sceneAge }, world, payload.attributeOutcome, "background", payload.attributePolicy)
    : undefined;
  if (!createsDecision && !changes) {
    throw new Error("dynamic_scene_outcome_required");
  }
  run.age = sceneAge;
  const baseChanges = changes ?? {};
  const adjusted = createsDecision || heldAge || rewards
    ? baseChanges
    : applyAnnualFamilyPhysiqueSupport(
      run,
      baseChanges,
      narrativeWorld,
      seedrandom(`${run.seed}:family-support:dynamic:${run.age}:${payload.patternIds.join(",")}`)
    );
  const settledChanges = actualStatChanges(run.stats, adjusted);
  run.stats = applyChanges(run.stats, settledChanges);
  resetRecoveredSurvivalStreak(run);
  run.ageStage = resolveAgeStage(run.age, world);
  updateNegativeStreaks(run);
  const sceneId = payload.handoff?.sourceEventId ?? `dynamic:${act.id}:${run.age}:${run.history.length + 1}`;
  const factId = act.factId ?? act.introduceFactIds?.[0];
  const event: YearEvent = {
    age: run.age,
    title: `${run.age}岁·人生片段`,
    summary: payload.narrative.trim(),
    statChanges: settledChanges,
    tags: [
      "director",
      "dynamic_scene",
      createsDecision ? "milestone" : "normal",
      ...payload.patternIds.map((id) => `pattern_${id}`),
      `act_${act.id}`,
      ...payload.forceIds.map((id) => `force_${id}`)
    ]
  };
  run.history.push(event);
  const story = ensureStoryDirectorState(run);
  for (const forceId of payload.forceIds) story.factionTension[forceId] = (story.factionTension[forceId] ?? 0) + 1;
  if (!isContinuousLife(run)) introduceMainlineActFacts(story, act as NarrativeMainlineActDefinition, narrativeWorld, run.age, sceneId);
  const threadId = `arc:${act.id}`;
  const previousScene = run.narrative.activeScene?.mainlineActId === act.id ? run.narrative.activeScene : undefined;
  run.narrative.activeScene = {
      id: previousScene?.id ?? sceneId,
      threadId,
      openedAge: previousScene?.openedAge ?? run.age,
      lastTouchedAge: run.age,
      mainlineActId: act.id,
      decisionCount: previousScene?.decisionCount ?? 0
    };
  run.narrative.scene = {
    place: run.narrative.assets?.locations.find((entry) => entry.id === run.narrative.assets?.currentLocationId)?.name ?? run.narrative.scene.place,
    conflict: "",
    aftermath: "",
    lastEventId: sceneId
  };
  const storedCharacters = registerNarrativeParticipants(run, payload.participants, sceneId, factId ? [factId] : [], payload.handoff?.characters, !payload.handoff?.participantsRegistered);
  const storedCharacterIds = storedCharacters.map(({ character }) => character.id);
  const narrativeFactIds = applyNarrativeFactUpdates(run, payload.factUpdates, {
    sourceEventId: sceneId,
    actId: act.id,
    routeId: act.id,
    factionId: payload.forceIds[0],
    characterIds: storedCharacterIds
  });
  const relatedFactIds = Array.from(new Set([...(factId ? [factId] : []), ...narrativeFactIds]));
  for (const { character, relationship } of storedCharacters) {
    character.relatedFactIds = Array.from(new Set([...character.relatedFactIds, ...relatedFactIds])).slice(-8);
    if (relationship) {
      character.relationship = {
        ...character.relationship, ...relationship,
        relatedFactIds: Array.from(new Set([...(character.relationship?.relatedFactIds ?? []), ...relatedFactIds])).slice(-8),
        lastChangedAge: run.age
      };
    }
  }
  applyNarrativeRelationshipUpdates(run, payload.relationshipUpdates, relatedFactIds);
  run.narrative.activeCharacterIds = Array.from(new Set([...run.narrative.activeCharacterIds, ...storedCharacterIds]))
    .filter((id) => !run.narrative.dynamicCharacters.some((character) => character.id === id && character.status !== "active"));
  commitNarrativeMemory(run.narrative, {
    id: `memory:${sceneId}`, age: run.age,
    factionIds: payload.forceIds,
    characterIds: storedCharacterIds, factIds: relatedFactIds, text: payload.narrative.trim()
  });
  if (!createsDecision) {
    if (isContinuousLife(run)) run.pendingLifeFinalization = { sourceEventId: sceneId, nextClock: requireNarrativeNextClock(payload.nextClock) };
    else run.pendingActFinalization = { actId: act.id, sourceEventId: sceneId, nextClock: requireNarrativeNextClock(payload.nextClock), eventFlow: payload.eventFlow };
  }
  const completedActId: string | undefined = undefined;
  refreshRunFame(run);
  if (!heldAge) {
    const rng = seedrandom(`${run.seed}:dynamic-scene:${sceneId}`);
    if (!ending) updateAnnualSurvivalRisk(run, world, narrativeWorld, `dynamic:${sceneId}`);
    if (!run.survivalCrisis) {
      run.ascension = maybeUnlockAscension(run, rng);
    }
  }
  if (!run.ended && createsDecision) {
    const tuning = run.tuningSnapshot ?? createDefaultGameplayTuning();
    const authored = payload.eventFlow && run.storyPackSnapshot?.eventFlow?.groups.find((group) => group.id === payload.eventFlow!.flowId)?.events.find((node) => node.id === payload.eventFlow!.nodeId);
    run.nextMilestoneChoice = authored?.kind === "decision" ? {
      mode: "direct", age: run.age, background: payload.narrative,
      options: visibleEventDecisionOptions(run, currentEventFlowStep(run)!).map((option) => ({ id: option.id, label: option.label,
        description: option.action, ...(option.highlighted ? { highlighted: true } : {}), risk: 0, reward: 0 }))
    } : { ...generateMilestoneChoice(run.age, payload.narrative, tuning), mode: "check" };
    run.pendingDirectedDecisionPolicy = dynamicDecisionPolicies();
    run.pendingDynamicScene = {
      id: sceneId,
      patternIds: payload.patternIds,
      forceIds: payload.forceIds,
      mainlineActId: act.id,
      factId,
      characterIds: storedCharacterIds,
      factIds: relatedFactIds,
      decisionBrief: payload.decisionBrief,
      eventFlow: payload.eventFlow
    };
    run.yearsSinceLastMilestone = 0;
  } else if (!run.ended && !run.survivalCrisis) {
    run.yearsSinceLastMilestone += 1;
  }
  return { updated: run, fromAge, toAge: run.age, chunk: [event], factIds: narrativeFactIds, completedActId };
}

export function dynamicDecisionPolicies(): Record<DecisionType, PendingDirectedDecisionPolicy> {
  return {
    safe: { allowedStats: allStatKeys, allowedBands: ["light"], allowedDirections: ["up", "down"], minEffects: 0, maxEffects: 2 },
    balanced: { allowedStats: allStatKeys, allowedBands: ["light", "medium"], allowedDirections: ["up", "down"], minEffects: 0, maxEffects: 2, positiveMagnitudeByBand: { light: 1, medium: 1 } },
    risky: { allowedStats: allStatKeys, allowedBands: ["light", "medium", "heavy"], allowedDirections: ["up", "down"], minEffects: 0, maxEffects: 2, positiveMagnitudeByBand: { light: 1, medium: 1, heavy: 2 } }
  };
}

export function dynamicSceneAttributePolicy(): NarrativeAttributePolicy {
  return { allowedStats: allStatKeys, allowedBands: ["light", "medium"], allowedDirections: ["up", "down"], minEffects: 1, maxEffects: 1, positiveMagnitudeByBand: { light: 1, medium: 1 } };
}

export function dynamicBackgroundAttributePolicy(run: InternalRunState): NarrativeAttributePolicy {
  return {
    allowedStats: allStatKeys,
    allowedBands: ["light", "medium"],
    allowedDirections: ["up", "down"],
    minEffects: 0,
    maxEffects: 1,
    positiveMagnitudeByBand: { light: 1, medium: run.narrative.version >= 20 ? 2 : 1 }
  };
}

export function autoAdvanceToCheckpoint(
  run: InternalRunState,
  world: WorldConfig,
  difficulty: DifficultyConfig,
  options?: {
    milestoneEventPool?: string[];
    targetYears?: number;
    maxTargetYears?: number;
    allowRandomMilestone?: boolean;
    deferNarrativeAttributeEffects?: boolean;
    narrativeWorld?: NarrativeWorldDefinition | null;
  }
): { updated: InternalRunState; fromAge: number; toAge: number; chunk: YearEvent[] } {
  if (run.ended || run.nextMilestoneChoice || run.survivalCrisis) {
    return { updated: run, fromAge: run.age, toAge: run.age, chunk: [] };
  }
  if (options?.narrativeWorld) {
    run.narrative = ensureNarrativeActRuntime(run.narrative, options.narrativeWorld, run.age);
  }
  if (options?.narrativeWorld) {
    run.narrative = ensureNarrativeActRuntime(run.narrative, options.narrativeWorld, run.age);
  }

  const fromAge = run.age;
  const chunk: YearEvent[] = [];
  const milestoneEventPool = options?.milestoneEventPool ?? [];
  const tuning = run.tuningSnapshot ?? createDefaultGameplayTuning();

  const segmentTargetYears = clamp(
    Math.trunc(options?.targetYears ?? 1),
    1,
    Math.max(1, tuning.pacing.maxYearsPerChunk, Math.trunc(options?.maxTargetYears ?? 1))
  );
  while (!run.ended && !run.nextMilestoneChoice && !run.survivalCrisis) {
    run.age += 1;
    const rng = seedrandom(`${run.seed}:${run.age}:${run.history.length}`);
    const currentStage = resolveAgeStage(run.age, world);
    const stageCap = resolveStageDeltaCap(currentStage.id, tuning);

    const special = rng() < tuning.pacing.specialYearChance;
    const rawChanges = options?.deferNarrativeAttributeEffects
      ? {}
      : special
      ? calcSpecialEventChanges(run.stats, difficulty, rng, tuning)
      : calcBaseGrowth(run.stats, difficulty, rng, tuning);
    const baseChanges = reduceNegativeChanges(run, clampYearlyChangesByStage(rawChanges, stageCap));
    const changes = options?.deferNarrativeAttributeEffects
      ? baseChanges
      : applyAnnualFamilyPhysiqueSupport(run, baseChanges, options?.narrativeWorld, rng);
    const tone = classifyEventTone(changes, stageCap, tuning);
    const deltaTags = buildDeltaBinTags(changes, stageCap, tuning);
    const worldGuides = worldNegativeGuideTags(world.id, tone, rng);

    if (!options?.deferNarrativeAttributeEffects) {
      run.stats = applyChanges(run.stats, changes);
      resetRecoveredSurvivalStreak(run);
    }
    run.ageStage = resolveAgeStage(run.age, world);
    if (!options?.deferNarrativeAttributeEffects) updateNegativeStreaks(run);

    const yearlyEvent: YearEvent = {
      age: run.age,
      title: buildEventTitle(world, run.age, rng, special, tuning),
      summary: special
        ? `这一年出现了超出常态的突发事件：${summarizeStatDelta(changes)}。`
        : `这一年里你经历了许多变化：${summarizeStatDelta(changes)}。`,
      statChanges: changes,
      tags: options?.deferNarrativeAttributeEffects
        ? []
        : [
            "yearly",
            run.ageStage.id,
            special ? "special" : "normal",
            `stage_cap_${stageCap}`,
            `tone_${tone}`,
            ...deltaTags,
            ...worldGuides
          ]
    };

    run.history.push(yearlyEvent);
    refreshRunFame(run);
    chunk.push(yearlyEvent);
    if (!options?.deferNarrativeAttributeEffects) {
      updateAnnualSurvivalRisk(run, world, options?.narrativeWorld, `yearly:${run.age}:${run.history.length}`);
      if (run.survivalCrisis) break;
      run.ascension = maybeUnlockAscension(run, rng);
    }

    if (run.ascension.unlocked && !run.narrative.enabled) {
      run.ended = true;
      run.outcome = "ascended";
      run.endingSummary = calcEnding(run);
      break;
    }

    const milestoneByRandom = options?.allowRandomMilestone !== false && shouldTriggerRandomMilestone(run, tuning, rng);
    if (milestoneByRandom) {
      const seedEvent = pickMilestoneSeedEvent(rng, milestoneEventPool);
      run.nextMilestoneChoice = generateMilestoneChoice(run.age, seedEvent, tuning);
      run.yearsSinceLastMilestone = 0;
      break;
    }
    run.yearsSinceLastMilestone += 1;

    if (chunk.length >= segmentTargetYears) {
      break;
    }

    if (run.age >= run.endAge && !run.narrative.enabled) {
      run.ended = true;
      run.endingSummary = calcEnding(run);
      break;
    }
  }

  return { updated: run, fromAge, toAge: run.age, chunk };
}

/** A selected political direction has an outcome, but no random success value. */
export function applyDirectNarrativeDecision(
  run: InternalRunState, world: WorldConfig, optionId: string,
  options: { narrative?: string; narrativeOutcome?: ApprovedNarrativeAttributeOutcome; narrativeWorld?: NarrativeWorldDefinition | null;
    relationshipUpdates?: NarrativeRelationshipUpdate[]; narrativeFactUpdates?: NarrativeFactUpdates; deferCompletion?: boolean }
) {
  const execution = run.choiceExecution;
  if (run.nextMilestoneChoice?.mode !== "direct" || execution?.mode !== "direct" || execution.optionId !== optionId || execution.roll) throw new Error("direct_decision_state_invalid");
  if (execution.applied) return { updated: run, fromAge: execution.applied.event.age, toAge: run.age, chunk: [execution.applied.event], decisionEvent: execution.applied.event, factIds: execution.applied.factIds, sourceEventId: execution.applied.sourceEventId };
  if (!options.narrativeOutcome || !options.narrative?.trim() || !run.pendingDynamicScene) throw new Error("decision_outcome_required");
  const source = run.pendingDynamicScene.eventFlow;
  const rewards = eventFlowAttributeRewards(run, source ? { ...source, outcome: "decision:" + optionId } : undefined);
  const approved = rewards ? effectiveAttributeRewards(run.stats, rewards)
    : approveNarrativeAttributeOutcome(run, world, options.narrativeOutcome, "decision", getPendingDirectedDecisionPolicy(run, optionId));
  if (!approved) throw new Error("decision_outcome_required");
  const changes = actualStatChanges(run.stats, approved);
  run.stats = applyChanges(run.stats, changes);
  resetRecoveredSurvivalStreak(run);
  updateNegativeStreaks(run);
  const event: YearEvent = { age: run.age, title: `${run.age}岁·人生抉择`, summary: options.narrative, statChanges: changes, tags: ["milestone", "decision_direct", optionId] };
  run.history.push(event);
  const pending = run.pendingDynamicScene;
  const sourceEventId = `${pending.id}:decision:${run.history.length}`;
  const factIds = applyNarrativeFactUpdates(run, options.narrativeFactUpdates, { sourceEventId, actId: pending.mainlineActId,
    factionId: pending.forceIds[0], characterIds: pending.characterIds });
  applyNarrativeRelationshipUpdates(run, options.relationshipUpdates, factIds);
  execution.applied = { event, sourceEventId, factIds };
  refreshRunFame(run);
  if (!options.deferCompletion) completeMilestoneDecision(run, event, sourceEventId, factIds, options);
  return { updated: run, fromAge: run.age, toAge: run.age, chunk: [event], decisionEvent: event, factIds, sourceEventId };
}

export function applyMilestoneDecisionAndAdvance(
  run: InternalRunState,
  world: WorldConfig,
  difficulty: DifficultyConfig,
  decision: DecisionType,
  options?: { narrative?: string; relationshipUpdates?: NarrativeRelationshipUpdate[]; milestoneEventPool?: string[]; narrativeOutcome?: ApprovedNarrativeAttributeOutcome; narrativeFactUpdates?: NarrativeFactUpdates; narrativeWorld?: NarrativeWorldDefinition | null; deferCompletion?: boolean }
): { updated: InternalRunState; fromAge: number; toAge: number; chunk: YearEvent[]; decisionEvent: YearEvent; factIds: string[]; sourceEventId: string } {
  if (!run.nextMilestoneChoice) {
    throw new Error("当前没有可用的关键抉择");
  }
  if (run.choiceExecution?.applied) {
    const applied = run.choiceExecution.applied;
    return { updated: run, fromAge: applied.event.age, toAge: run.age, chunk: [applied.event], decisionEvent: applied.event, factIds: applied.factIds, sourceEventId: applied.sourceEventId };
  }

  const tuning = run.tuningSnapshot ?? createDefaultGameplayTuning();
  const rng = seedrandom(`${run.seed}:decision:${run.age}:${run.history.length}`);
  const directedEffect = run.pendingDirectedDecisionEffects?.[decision];
  const pendingDynamicScene = run.pendingDynamicScene;
  const isDirectedDecision = Boolean(directedEffect) || run.history[run.history.length - 1]?.tags.includes("director") === true;
  const checkedRoll = run.nextMilestoneChoice.check ? rollChoice(run, decision) : undefined;
  const succeeded = checkedRoll?.success ?? rng() < choiceProbability(1, 1, tuning.decision.profiles[decision].risk);
  const flowSource = pendingDynamicScene?.eventFlow;
  const rewards = checkedRoll ? eventFlowAttributeRewards(run, flowSource ? { ...flowSource, outcome: decision + ":" + (checkedRoll.success ? "success" : "failure") } : undefined) : undefined;
  const modelChanges = rewards ? effectiveAttributeRewards(run.stats, rewards) : options?.narrativeOutcome
    ? approveNarrativeAttributeOutcome(run, world, options.narrativeOutcome, "decision", getPendingDirectedDecisionPolicy(run, decision))
    : undefined;
  if (isDirectedDecision && !modelChanges) {
    throw new Error("decision_outcome_required");
  }
  const decisionResult = modelChanges
    ? { statChanges: modelChanges }
    : directedEffect
    ? {
        statChanges: succeeded
          ? directedEffect.success
          : directedEffect.failure
      }
    : applyDecision(run.stats, decision, difficulty, rng, tuning, succeeded);
  const stageCap = resolveStageDeltaCap(run.ageStage.id, tuning);
  // Model changes have already been validated, capped and passively mitigated once.
  const decisionChanges = actualStatChanges(run.stats, modelChanges ?? reduceNegativeChanges(run, clampYearlyChangesByStage(decisionResult.statChanges, stageCap)));
  const tone = classifyEventTone(decisionChanges, stageCap, tuning);
  const deltaTags = buildDeltaBinTags(decisionChanges, stageCap, tuning);
  const worldGuides = worldNegativeGuideTags(world.id, tone, rng);
  const committedDirection = run.pendingDirectedDecisionDirections?.[decision];
  if (committedDirection) {
    applyStoryDirection(run, committedDirection, true);
  }
  run.stats = applyChanges(run.stats, decisionChanges);
  resetRecoveredSurvivalStreak(run);
  updateNegativeStreaks(run);

  const decisionEvent: YearEvent = {
    age: run.age,
    title: `${run.age}岁·关键抉择`,
    summary: options?.narrative ?? `你选择了${decision === "safe" ? "稳健" : decision === "balanced" ? "适中" : "冒险"}路线，结果：${summarizeStatDelta(decisionChanges)}。`,
    statChanges: decisionChanges,
    tags: [
      "milestone",
      decision,
      `stage_cap_${stageCap}`,
      `tone_${tone}`,
      ...(committedDirection ? [`direction_${committedDirection.id}`] : []),
      ...directedDecisionOutcomeTags(decision, checkedRoll),
      ...deltaTags,
      ...worldGuides
    ]
  };
  run.history.push(decisionEvent);
  const sourceEventId = run.nextMilestoneChoice.check ? `${run.nextMilestoneChoice.check.id}:result` : pendingDynamicScene ? `${pendingDynamicScene.id}:decision:${run.history.length}` : run.history.slice(-2)[0]?.tags
    .find((tag) => tag.startsWith("event_"))
    ?.slice("event_".length) ?? "milestone";
  applyStoryFactEffect(run.story, run.pendingDirectedDecisionFactEffects?.[decision] ?? (pendingDynamicScene ? undefined : {
    introduce: [{
      id: `decision:${sourceEventId}:${decision}:${run.age}`,
      kind: "commitment",
      label: `人物在${run.age}岁作出了不可逆的${decision === "safe" ? "保全" : decision === "balanced" ? "权衡" : "冒险"}承诺。`,
      priority: 2,
      routeIds: committedDirection ? [committedDirection.id] : undefined
    }, {
      id: `cost:${sourceEventId}:${decision}:${run.age}`,
      kind: "cost",
      label: "这次抉择留下了需要在后续承担的代价。",
      priority: 2,
      routeIds: committedDirection ? [committedDirection.id] : undefined
    }]
  }), run.age, sourceEventId);
  const narrativeFactIds = applyNarrativeFactUpdates(run, options?.narrativeFactUpdates, {
    sourceEventId,
    actId: pendingDynamicScene?.mainlineActId,
    routeId: committedDirection?.id,
    factionId: pendingDynamicScene?.forceIds[0],
    characterIds: pendingDynamicScene?.characterIds
  });
  applyNarrativeRelationshipUpdates(run, options?.relationshipUpdates, narrativeFactIds);
  if (narrativeFactIds.length > 0) {
    for (const characterId of pendingDynamicScene?.characterIds ?? []) {
      const character = run.narrative.dynamicCharacters.find((entry) => entry.id === characterId);
      if (!character) continue;
      character.relatedFactIds = Array.from(new Set([...character.relatedFactIds, ...narrativeFactIds])).slice(-8);
      if (character.relationship) {
        character.relationship.relatedFactIds = Array.from(new Set([
          ...character.relationship.relatedFactIds,
          ...narrativeFactIds
        ])).slice(-8);
      }
    }
  }
  if (run.choiceExecution) run.choiceExecution.applied = { event: decisionEvent, sourceEventId, factIds: narrativeFactIds };
  refreshRunFame(run);
  if (!options?.deferCompletion) {
    completeMilestoneDecision(run, decisionEvent, sourceEventId, narrativeFactIds, options);
    run.ascension = maybeUnlockAscension(run, rng);
    if (run.ascension.unlocked && !isDirectedDecision) {
      run.ended = true;
      run.outcome = "ascended";
      run.endingSummary = calcEnding(run);
    }
  }

  return { updated: run, fromAge: decisionEvent.age, toAge: run.age, chunk: [decisionEvent], decisionEvent, factIds: narrativeFactIds, sourceEventId };
}

/** Complete the choice commit; observation and act finalization resume separately. */
export function completeMilestoneDecision(
  run: InternalRunState, decisionEvent: YearEvent, sourceEventId: string, narrativeFactIds: string[],
  options?: { narrativeWorld?: NarrativeWorldDefinition | null; narrativeFactUpdates?: NarrativeFactUpdates }
): void {
  const pending = run.pendingDynamicScene;
  if (pending && options?.narrativeWorld) {
    const runtime = run.narrative.actRuntime;
    const act = options.narrativeWorld.mainlineActs?.find((item) => item.id === pending.mainlineActId);
    if (!isContinuousLife(run) && (!act || runtime?.actId !== act.id ||
        (run.nextMilestoneChoice?.check?.actId && run.nextMilestoneChoice.check.actId !== act.id))) {
      throw new Error("dynamic_decision_state_invalid");
    }
    run.narrative = recordNarrativeSceneDecision(run.narrative);
    commitNarrativeMemory(run.narrative, {
      id: "memory:" + sourceEventId, age: run.age, factionIds: pending.forceIds,
      characterIds: pending.characterIds ?? [], factIds: Array.from(new Set([...(pending.factIds ?? []), ...narrativeFactIds])),
      text: decisionEvent.summary
    });
    if (isContinuousLife(run)) run.pendingLifeFinalization = { sourceEventId,
      nextClock: requireNarrativeNextClock(run.choiceExecution?.outcome?.nextClock) };
    else run.pendingActFinalization = { actId: act!.id, sourceEventId,
      nextClock: requireNarrativeNextClock(run.choiceExecution?.outcome?.nextClock),
      ...(pending.eventFlow ? { eventFlow: { ...pending.eventFlow,
        outcome: run.choiceExecution!.mode === "direct" ? "decision:" + run.choiceExecution!.optionId
          : run.choiceExecution!.roll!.decision + ":" + (run.choiceExecution!.roll!.success ? "success" : "failure") } } : {}) };
  }
  refreshRunFame(run);
  if (!pending) run.narrative = recordNarrativeSceneDecision(run.narrative);
  if (pending && !run.survivalCrisis) run.ascension = maybeUnlockAscension(run, seedrandom(run.seed + ":" + sourceEventId + ":ascension"));
  run.nextMilestoneChoice = undefined;
  run.pendingDirectedDecisionEffects = undefined;
  run.pendingDirectedDecisionPolicy = undefined;
  run.pendingDirectedDecisionDirections = undefined;
  run.pendingDirectedDecisionFactEffects = undefined;
  run.pendingDynamicScene = undefined;
  run.choiceExecution = undefined;
}

function requireNarrativeNextClock(value: unknown): "hold" | "advance" {
  if (value === "hold" || value === "advance") return value;
  throw new Error("narrative_next_clock_required");
}

/** All established endings enter the same eligibility and rendering path. */
export function confirmNarrativeEnding(
  run: InternalRunState, narrativeWorld: NarrativeWorldDefinition, ending: NarrativeConfirmedEnding
): void {
  if (ending.actId !== run.narrative.actRuntime?.actId || !ending.sourceEventId || !ending.evidence.trim() ||
      !["good", "normal", "bad"].includes(ending.polarity) ||
      !["alive", "dead"].includes(ending.lifeStatus) ||
      (ending.lifeStatus === "dead" ? !ending.deathCause?.trim() : ending.deathCause !== undefined)) throw new Error("confirmed_ending_invalid");
  const previous = run.narrative.confirmedEnding;
  if (previous && (["actId", "sourceEventId", "polarity", "lifeStatus", "deathCause", "evidence"] as const)
      .some(key => previous[key] !== ending[key])) throw new Error("confirmed_ending_conflict");
  if (run.nextMilestoneChoice || run.choiceExecution || run.survivalCrisis) throw new Error("confirmed_ending_event_pending");
  run.narrative.confirmedEnding = structuredClone(ending);
  if (run.pendingActFinalization?.sourceEventId === ending.sourceEventId) {
    run.narrative.sceneClock = { ...run.narrative.sceneClock, mode: run.pendingActFinalization.nextClock, sameAgeTurnCount: 0 };
  }
  if (ending.lifeStatus === "dead") { run.outcome = "dead"; run.deathCause = ending.deathCause; }
  run.narrative.activeScene = undefined;
  run.story.closureEligible = true;
  if (!run.ended && !beginDirectedClosureGuidance(run, narrativeWorld)) throw new Error("confirmed_run_ending_unavailable");
}

/** The only observed-act commit entry, shared by ordinary scenes and choices. */
export function finalizeNarrativeActEvent(
  run: InternalRunState, narrativeWorld: NarrativeWorldDefinition,
  observation: import("@reroll/shared").NarrativeActObservation
): boolean {
  const pending = run.pendingActFinalization;
  if (!pending) return false;
  if (observation.actId !== pending.actId || observation.sourceEventId !== pending.sourceEventId ||
      run.narrative.actRuntime?.actId !== pending.actId) throw new Error("act_finalization_identity_invalid");
  if (run.survivalCrisis || run.nextMilestoneChoice || run.choiceExecution || run.ended) return false;
  const runtime = run.narrative.actRuntime;
  const act = narrativeWorld.mainlineActs?.find((entry) => entry.id === pending.actId);
  const memory = run.narrative.memoryEntries.find((entry) => entry.id === "memory:" + pending.sourceEventId);
  if (!act || !memory) throw new Error("act_finalization_source_missing");
  if (observation.decision === "act_closed" && narrativeWorld.mainlineActs?.at(-1)?.id === pending.actId) throw new Error("final_act_requires_run_ending");
  if (observation.decision === "run_ended" && (!observation.endingPolarity || !observation.evidence)) throw new Error("run_ending_evidence_required");
  if (observation.decision === "run_ended" && !(run.storyPackSnapshot?.version === 2 && run.storyPackSnapshot.acts.find(entry => entry.id === pending.actId)?.endingDirections?.[observation.endingPolarity!]?.length)) throw new Error("act_ending_not_available");
  if (run.narrative.version >= 19 && observation.decision === "run_ended" &&
      (!observation.lifeStatus || (observation.lifeStatus === "dead" && !observation.deathCause?.trim()))) throw new Error("run_ending_life_status_required");
  run.narrative.lastActObservation = observation;
  let closed = false;
  if (observation.decision === "act_closed") {
    completeObservedNarrativeAct(run, narrativeWorld, act, {
      sourceId: pending.sourceEventId, narrative: memory.text,
      characterIds: memory.characterIds, factionIds: memory.factionIds,
      openedAge: runtime.enteredAge, decisionCount: runtime.decisionCount
    });
    closed = true;
  }
  if (observation.decision === "run_ended") {
    confirmNarrativeEnding(run, narrativeWorld, { actId: pending.actId, sourceEventId: pending.sourceEventId,
      polarity: observation.endingPolarity!, evidence: observation.evidence!, lifeStatus: observation.lifeStatus!,
      ...(observation.lifeStatus === "dead" ? { deathCause: observation.deathCause } : {}) });
    closed = true;
  }
  run.narrative.sceneClock = { ...run.narrative.sceneClock, mode: pending.nextClock,
    sameAgeTurnCount: run.narrative.version === 25 && !closed ? run.narrative.sceneClock.sameAgeTurnCount : 0 };
  run.pendingActFinalization = undefined;
  return closed;
}

export function toClientRun(run: InternalRunState): PublicRunState {
  ensureStoryDirectorState(run);
  const shown = run.narrativeReservoir.revealedCount;
  const visibleTurn = run.turnRecords?.at(-1);
  const visibleAge = visibleTurn?.age ?? run.narrativeReservoir.revealedAge;
  const visibleStage = visibleTurn
    ? { id: run.narrativeReservoir.revealedAgeStage.id, label: visibleTurn.ageStage.label, min: 0, max: Number.MAX_SAFE_INTEGER }
    : run.narrativeReservoir.revealedAgeStage;
  const visibleChoice = [...(run.turnRecords ?? [])]
    .reverse()
    .find((turn) => turn.choice && !turn.choiceOutcome)
    ?.choice;
  const visibleSurvivalCrisis = !run.choiceExecution && run.survivalCrisis;
  const visibleEnded = run.ended && run.narrativeReservoir.queued.length === 0 && (
    !visibleTurn || visibleTurn.age >= run.age
  );
  const visiblePhase: RunPhase = visibleEnded
    ? "ended"
    : run.choiceExecution ? "ready"
    : visibleSurvivalCrisis || visibleChoice
      ? "waiting_decision"
      : run.narrativeReservoir.phase === "generating"
        ? "ready"
      : run.narrativeReservoir.phase;
  const visibleStats = visibleTurn?.statsSnapshot ?? run.stats;
  const statTiers = resolveNarrativeStatTiers(visibleStats, run.narrative.statTierConfig);
  const statTierLabels = resolveNarrativeStatLabels(visibleStats, run.narrative.statTierConfig, run.narrative.statTierPresentation);
  const runtime = run.narrative.actRuntime;
  return {
    runId: run.runId,
    goalCompletion: run.narrativeReservoir.queued.length === 0 && run.goalCompletion?.summary ? run.goalCompletion : undefined,
    worldId: run.worldId,
    storyPack: run.storyPackSnapshot ? {
      ...(run.localIfContent ? { source: "local" as const } : {}),
      id: run.storyPackSnapshot.id,
      revision: run.storyPackSnapshot.revision,
      name: run.storyPackSnapshot.name,
      tagline: run.storyPackSnapshot.tagline
    } : undefined,
    difficultyId: run.difficultyId,
    age: visibleAge,
    ageStage: { label: visibleStage.label },
    personaPrompt: run.personaPrompt,
    stats: visibleStats,
    statTiers,
    statTierLabels,
    protagonistIntroduction: visibleTurn ? visibleTurn.protagonistIntroductionSnapshot ?? [
      `你目前${visibleTurn.age}岁，${visibleTurn.ageStage.label}。`,
      `你的能力基础：${Object.entries(statTierLabels).map(([key, label]) => `${statNames[key as StatKey]}：${label}`).join("；")}。`,
      visibleTurn.narrativeAssetsSnapshot?.locations.find((entry) => entry.id === visibleTurn.narrativeAssetsSnapshot?.currentLocationId)?.name
        ? `你目前在${visibleTurn.narrativeAssetsSnapshot.locations.find((entry) => entry.id === visibleTurn.narrativeAssetsSnapshot?.currentLocationId)!.name}。` : ""
    ].filter(Boolean).join("\n") : protagonistIntroduction(run),
    actPlanning: run.narrative.version === 25 ? undefined : runtime ? { actId: runtime.actId, status: runtime.outline ? "ready" : runtime.preparation?.status ?? "pending",
      bufferedTurns: runtime.preparation?.bufferedTurns ?? 0, bufferLimit: ACT_TRANSITION_LIMIT } : undefined,
    opening: run.narrative.opening
      ? { status: run.narrative.opening.status }
      : undefined,
    cards: run.cards.map((card) => ({
      id: card.id,
      name: card.name,
      rarity: card.rarity,
      description: card.description,
      modifiers: card.modifiers
    })),
    items: visibleTurn?.itemsSnapshot ?? publicItemsSnapshot(run),
    narrativeCharacters: visibleEnded ? publicNarrativeCharactersSnapshot(run) : visibleTurn?.narrativeCharactersSnapshot ?? publicNarrativeCharactersSnapshot(run),
    narrativeAssets: visibleEnded ? publicNarrativeAssetsSnapshot(run.narrative.assets) : visibleTurn
      ? visibleTurn.narrativeAssetsSnapshot ?? { locations: [], abilities: [] }
      : publicNarrativeAssetsSnapshot(run.narrative.assets),
    nextMilestoneChoice: visibleSurvivalCrisis ? undefined : visibleChoice,
    pendingChoice: run.choiceExecution && run.nextMilestoneChoice ? {
      choice: toPublicMilestoneChoice(run)!,
      optionId: publicOptionId(run, run.nextMilestoneChoice, run.choiceExecution.optionId ?? run.choiceExecution.roll!.decision),
      status: run.choiceExecution.applied ? "settled" : run.choiceExecution.rendered ? "rendered" : "selected"
    } : undefined,
    survivalCrisis: run.choiceExecution ? undefined : toPublicSurvivalCrisis(run),
    ended: visibleEnded,
    endingSummary: visibleEnded ? run.endingSummary : undefined,
    ascension: run.ascension,
    fame: visibleTurn?.fameSnapshot ?? run.fame,
    outcome: visibleEnded ? run.outcome : "ongoing",
    phase: visiblePhase,
    bufferSize: run.narrativeReservoir.queued.length,
    revealedAge: visibleAge,
    revealedCount: shown
  };
}

export function attachTimelineChunk(run: InternalRunState, world: WorldConfig, chunk: YearEvent[]): InternalRunState {
  run.timelineChunk = toPresentationTimelineEntries(world, chunk);
  return run;
}

export function queueTimelineEntries(run: InternalRunState, entries: TimelineEntry[]): void {
  if (entries.length === 0) return;
  if (run.narrativeReservoir.revealedCount === 0) {
    const first = entries[0];
    if (first) {
      run.narrativeReservoir.revealedAge = first.age - 1;
      run.narrativeReservoir.revealedAgeStage = first.ageStage;
    }
  }
  run.narrativeReservoir.queued.push(...entries);
}

export function revealNextTimelineEntry(run: InternalRunState): TimelineEntry | null {
  const next = run.narrativeReservoir.queued.shift();
  if (!next) return null;
  run.narrativeReservoir.revealedCount = Math.min(
    run.history.length,
    run.narrativeReservoir.revealedCount + (next.sourceEventCount ?? 1)
  );
  run.narrativeReservoir.revealedAge = next.age;
  run.narrativeReservoir.revealedAgeStage = next.ageStage;
  return next;
}

export function markRunPhase(run: InternalRunState, phase: RunPhase): void {
  run.narrativeReservoir.phase = phase;
}

export function hasPendingRequestId(run: InternalRunState, requestId?: string): boolean {
  if (!requestId?.trim()) return false;
  return run.narrativeReservoir.pendingRequestIds.includes(requestId.trim());
}

export function rememberRequestId(run: InternalRunState, requestId?: string): void {
  if (!requestId?.trim()) return;
  const normalized = requestId.trim();
  if (run.narrativeReservoir.pendingRequestIds.includes(normalized)) return;
  run.narrativeReservoir.pendingRequestIds.push(normalized);
  if (run.narrativeReservoir.pendingRequestIds.length > 20) {
    run.narrativeReservoir.pendingRequestIds = run.narrativeReservoir.pendingRequestIds.slice(-20);
  }
}
