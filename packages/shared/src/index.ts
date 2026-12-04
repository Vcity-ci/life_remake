export type WorldId = string;
export type StatKey = "intelligence" | "charisma" | "family" | "fortune" | "physique";
export type DecisionType = "safe" | "balanced" | "risky";
export type CardRarity = "common" | "rare" | "epic" | "legendary";
export type AgeStageId = "child" | "youth" | "prime" | "middle" | "elder";
export type StepAction = "consume" | "decide" | "generate_opening" | "resolve_survival" | "prepare_act" | "continue_life" | "finish_life";
export type RunPhase = "generating" | "ready" | "waiting_decision" | "ended";
export type DirectorMode = "legacy" | "tool-fast" | "auto";
export type EventKind = "normal" | "milestone" | "any";
export type EventStoryRole = "daily" | "main" | "branch" | "milestone" | "closure";
export type EventStoryPosition = "origin" | "accumulation" | "pressure" | "turn" | "resolution";
export type StoryClosureState = "open" | "guiding" | "finished";
export type NarrativeBeat = "setup" | "escalation" | "pressure" | "climax" | "payoff" | "ending";

export interface NarrativeDecisionBrief {
  question: string;
  stakes: string;
}
export type NarrativeArcPhase = "setup" | "rising" | "pressure" | "climax" | "aftermath" | "ending";
export type NarrativeThreadStatus = "seeded" | "escalating" | "climax" | "resolved";
export type EndingPolarity = "good" | "normal" | "bad";
export type NarrativeEndingState = "open" | "eligible" | "locked" | "guiding" | "finished";

/** Legacy save display data; v17 never generates or supplies this verdict. */
export interface NarrativeEndingBrief {
  polarity: EndingPolarity;
  lifeTheme: string;
  achievement: string;
  cost: string;
  legacy: string;
  anchorIds: string[];
  createdAt: number;
}
export type PassiveEffectType = "candidate_weight" | "negative_reduce" | "death_risk_reduce" | "reward_bonus" | "unlock_event";
export type StoryFactKind = "open_question" | "stake" | "commitment" | "cost" | "relationship_change" | "experience";
export type StoryFactStatus = "open" | "resolved" | "blocked";
export type NarrativeFactResolution = "exposed" | "concealed" | "compromised" | "sacrificed";
export type NarrativeCharacterImportance = "momentary" | "recurring" | "core";

export interface StoryDirectionDefinition {
  id: string;
  label: string;
  summary: string;
  focusTags: string[];
  factionIds: string[];
  openingThreadIds: string[];
  closureTags: string[];
}

export type AgeStageRateMap = Record<AgeStageId, number>;
export type AgeStageIntMap = Record<AgeStageId, number>;

export interface Stats {
  intelligence: number;
  charisma: number;
  family: number;
  fortune: number;
  physique: number;
}

export const statNames: Record<StatKey, string> = {
  intelligence: "智力", charisma: "魅力", family: "家境", fortune: "气运", physique: "体魄"
};

export const statMeanings: Record<StatKey, string> = {
  intelligence: "理解、分析和解决复杂问题的能力",
  charisma: "与人交往的亲和力，以及沟通、促成合作的能力",
  family: "主角能够支配的人力、财物和组织支持等资源",
  fortune: "获得有利际遇、意外帮助和避开厄运的运气",
  physique: "身体的健康、力量、耐力、协调和恢复能力"
};

export function formatStatMeanings(keys: readonly StatKey[] = Object.keys(statMeanings) as StatKey[]): string {
  return "属性含义：" + keys.map(key => `${statNames[key]}（${key}）：${statMeanings[key]}`).join("；") + "。";
}

/** Semantic attribute consequences proposed by the narrator and settled by the engine. */
export type NarrativeAttributeBand = "light" | "medium" | "heavy";
export type NarrativeAttributeDirection = "up" | "down";
export type NarrativeSurvivalStatTier = "low" | "steady" | "high";
export type NarrativeStatTier = NarrativeSurvivalStatTier | "developing" | "advanced";
export type SurvivalChoice = "self_rescue" | "seek_help" | "trust_fate";
export type NarrativeProgressGateStage = "opening" | "escalation" | "pressure" | "climax";
export interface NarrativeAttributeEffect {
  stat: StatKey;
  direction: NarrativeAttributeDirection;
  band: NarrativeAttributeBand;
}

/**
 * The engine owns the numeric envelope; the narrator selects an outcome within it.
 * This keeps one tool call expressive without allowing a scene to invent its own balance rules.
 */
export interface NarrativeAttributePolicy {
  allowedStats: StatKey[];
  allowedBands: NarrativeAttributeBand[];
  allowedDirections: NarrativeAttributeDirection[];
  minEffects: number;
  maxEffects: number;
  requirePositive?: boolean;
  /** Negative effects on these stats are never accepted for this policy. */
  forbidNegativeStats?: StatKey[];
  /** The engine accepts at most this negative semantic band for a specific stat. */
  maxNegativeBandByStat?: Partial<Record<StatKey, NarrativeAttributeBand>>;
  /** Numeric growth is settled here; a semantic band is not an automatic large gain. */
  positiveMagnitudeByBand?: Partial<Record<NarrativeAttributeBand, number>>;
}

export interface BackgroundCard {
  id: string;
  name: string;
  rarity: CardRarity;
  /** Natural-language meaning of the talent, independent of its numeric parameters. */
  description: string;
  modifiers: Partial<Record<StatKey, number>>;
  tags: string[];
  effects?: PassiveEffect[];
}

export interface PassiveEffect {
  type: PassiveEffectType;
  stat?: StatKey;
  tags?: string[];
  amount?: number;
  eventIds?: string[];
  description: string;
}

export interface ItemDefinition {
  id: string;
  name: string;
  rarity: CardRarity;
  description: string;
  tags: string[];
  effects: PassiveEffect[];
}

export interface ItemInstance {
  id: string;
  name: string;
  rarity: CardRarity;
  description: string;
  obtainedAge: number;
  effects?: PassiveEffect[];
}

/** A causal fact is engine data, not player-facing prompt material. */
export interface StoryFactDefinition {
  id: string;
  kind: StoryFactKind;
  label: string;
  priority?: number;
  /** The world act that introduced this run-local fact. */
  actId?: string;
  threadId?: string;
  routeIds?: string[];
  factionIds?: string[];
  characterIds?: string[];
  locationIds?: string[];
  abilityIds?: string[];
}

export interface StoryFactEffect {
  introduce?: StoryFactDefinition[];
  modifyFactIds?: string[];
  resolveFactIds?: string[];
  blockFactIds?: string[];
}

export interface EventDefinition {
  id: string;
  worldId: WorldId;
  factionId?: string;
  title: string;
  kind: EventKind;
  tags: string[];
  minAge: number;
  /**
   * Source-material age preference. The narrative director treats this as a
   * ranking hint rather than a terminal eligibility boundary.
   */
  maxAge?: number;
  cooldownYears: number;
  baseWeight: number;
  outcomeProfileId: string;
  storyRole?: EventStoryRole;
  storyPosition?: EventStoryPosition;
  focusTags?: string[];
  requiresFlags?: string[];
  setsFlags?: string[];
  clearsFlags?: string[];
  blocksFlags?: string[];
  primaryStat?: StatKey;
  secondaryStat?: StatKey;
  storyDirectionIds?: string[];
  narrativeThreadIds?: string[];
  opensThreads?: string[];
  resolvesThreads?: string[];
  followUpIds?: string[];
  narrativeBeat?: NarrativeBeat;
  /** A reusable dramatic situation above this concrete source event. */
  sceneArchetypeId?: string;
  narrativeCharacterIds?: string[];
  narrativeComponentTransitions?: NarrativeComponentTransition[];
  /** Facts that must already exist before this event can be selected. */
  requiresFactIds?: string[];
  /** Facts this event may materially change without resolving. */
  modifiesFactIds?: string[];
  /** Facts this event is permitted to pay off. */
  reclaimableFactIds?: string[];
  factEffect?: StoryFactEffect;
  /** A decision changes the story ledger only after the player commits it. */
  decisionFactEffects?: Partial<Record<DecisionType, StoryFactEffect>>;
  promptHook: string;
}

export type NarrativeComponentType = "plot" | "character" | "relationship" | "object" | "promise" | "consequence";
export type NarrativeComponentStatus = "dormant" | "introduced" | "active" | "escalated" | "payable" | "resolved";

export interface NarrativeComponentActivation {
  phases?: NarrativeArcPhase[];
  minAge?: number;
  maxAge?: number;
  requiresFlags?: string[];
  requiresThreadIds?: string[];
}

/**
 * A compact, engine-owned narrative fact. Components are never projected to
 * the client; they only control which established material reaches the model.
 */
export interface NarrativeComponentDefinition {
  id: string;
  label: string;
  type: NarrativeComponentType;
  priority: number;
  directionIds?: string[];
  threadIds?: string[];
  characterIds?: string[];
  facts?: string[];
  activation?: NarrativeComponentActivation;
  introHint: string;
  activeHint: string;
  escalationHint: string;
  payoffHint: string;
}

export interface NarrativeComponentTransition {
  componentId: string;
  status: Exclude<NarrativeComponentStatus, "dormant">;
  fact?: string;
}

export interface NarrativeComponentEventBinding {
  eventId: string;
  transitions: NarrativeComponentTransition[];
}

export interface NarrativeComponentCatalog {
  version: 1;
  worldId: WorldId;
  components: NarrativeComponentDefinition[];
  eventBindings: NarrativeComponentEventBinding[];
}

export interface NarrativeEventBinding {
  eventId: string;
  beat: NarrativeBeat;
  opensThreads?: string[];
  resolvesThreads?: string[];
  characterIds?: string[];
  sceneArchetypeId?: string;
  sceneHint?: string;
}

/**
 * A world-defined dramatic act. The engine only understands ordering and fact
 * requirements; each world supplies its own dramatic meaning.
 */
export interface NarrativeMainlineActDefinition {
  objective?: string;
  closureMeaning?: string;
  entryRequirements?: Partial<Record<StatKey, number>>;
  id: string;
  label: string;
  prompt: string;
  requiredFactIds?: string[];
  introduceFactIds?: string[];
  resolveFactIds?: string[];
  readinessStage?: NarrativeProgressGateStage;
  /** The single world fact this act introduces, pressures and resolves. */
  factId?: string;
  resolutionModes?: NarrativeFactResolution[];
}



/**
 * A reusable dramatic situation. It gives the director usable material even
 * after a very specific local event has aged out or is on cooldown.
 */
export interface NarrativeSceneArchetype {
  id: string;
  label: string;
  description: string;
  beats: NarrativeBeat[];
  focusTags?: string[];
  outcomeProfileId?: string;
  baseWeight?: number;
}

/** A world-level fact shared by all parallel life experiences. */
export interface NarrativeMainlineFactDefinition {
  id: string;
  kind: StoryFactKind;
  label: string;
  priority?: number;
  routeIds?: string[];
  factionIds?: string[];
  resolutionModes?: NarrativeFactResolution[];
}

/** A durable pressure group. It is data owned by a world package, not a hard route gate. */
export interface NarrativeFactionDefinition {
  id: string;
  label: string;
  summary: string;
  stance?: string;
  conflictFactionIds?: string[];
}

/** Compact, always-on truths that make one world recognisable without prescribing a plot. */
export interface NarrativeWorldCore {
  identity: string;
  /** Only setting-specific rules belong here; a world need not supply abstract laws. */
  laws?: string[];
  powerStructure: string;
  everydayLife: string;

}

/** Concrete forces that can create people and pressure in a run; they are not story routes. */
export interface NarrativeSocialForceDefinition {
  id: string;
  label: string;
  summary: string;
  methods: string[];
  tensions?: string[];
}

/** Genre vocabulary offered as possibilities, never as mandatory events. */
/** Optional patterns help a world feel authored while remaining subordinate to the run premise. */
export interface NarrativeStoryPatternDefinition {
  id: string;
  label: string;
  summary: string;
  keywords?: string[];
}

/** One authored act inside a player-selected IF story pack. */
export interface NarrativeStoryPackActDefinition {
  id: string;
  label: string;
  objective: string;
  /** Legacy metadata; ordinary acts follow story progress. */
  entryRequirements?: Partial<Record<StatKey, number>>;
  payoffMeaning: string;
  /** Only acts with authored endings ask the observer to evaluate a whole life. */
  endingDirections?: NarrativeStoryPackEndingDirections;
  /** Legacy non-event-flow force preference; event-flow packs use explicit card references. */
  focusForceIds?: string[];
  /** Author-selected act preparation cards in event flows; legacy flows use these as selection hints. */
  worldCardRefs?: string[];
}

export interface NarrativeStoryPackEndingDirections {
  /** Distinguishes a temporary setback from an already-established ending. */
  closureBoundary?: string;
  good?: string[];
  normal?: string[];
  bad?: string[];
}

/**
 * A self-contained IF line authored against one world. Worlds never enumerate
 * packs; the content loader discovers every valid file by its declared worldId.
 */
export interface NarrativeLegacyStoryPackDefinition {
  version: 2;
  id: string;
  revision: string;
  worldId: WorldId;
  name: string;
  tagline: string;
  summary: string;
  /** Persistent dramatic conflict instantiated once per run; acts express its escalation. */
  centralConflict: string;
  entryLens: string;
  /** Legacy non-event-flow force preference. */
  focusForceIds?: string[];
  /** World-owned cards relevant across this IF line. The pack never owns or duplicates their content. */
  worldCardRefs?: string[];
  acts: [NarrativeStoryPackActDefinition, NarrativeStoryPackActDefinition, NarrativeStoryPackActDefinition];
  /** Authored complete-event branches, loaded with this immutable IF snapshot. */
  eventFlowId?: string;
  eventFlow?: NarrativeEventFlowDefinition;
}

/** A complete life premise. Author text supplies material and development, not runtime stages. */
export interface NarrativeLifeStoryPackDefinition {
  version: 3;
  id: string;
  revision: string;
  worldId: WorldId;
  name: string;
  tagline: string;
  summary: string;
  /** Route-specific people, forces, places and resources available to the story. */
  setting: string;
  /** The broad sequence of this life, expressed as author text rather than runtime stages. */
  development: string;
  /** The life achievement verified by the observer. */
  goal: string;
  acts?: never;
  eventFlowId?: never;
  eventFlow?: never;
  worldCardRefs?: never;
  focusForceIds?: never;
}

/** Sequential life stages share one goal between the writer and observer. */
export interface NarrativeLifeActDefinition {
  id: string;
  label: string;
  development: string;
  goal: string;
}

/** Historical version4 snapshots retain their original global materials for display. */
export interface NarrativeArchivedStagedLifeStoryPackDefinition extends Omit<NarrativeLifeStoryPackDefinition, "version" | "development" | "goal" | "acts"> {
  version: 4;
  acts: [NarrativeLifeActDefinition, NarrativeLifeActDefinition, NarrativeLifeActDefinition];
}
export interface NarrativeStagedLifeStoryPackDefinition extends Omit<NarrativeLifeStoryPackDefinition, "version" | "setting" | "development" | "goal" | "acts"> {
  version: 5;
  /** Optional prose style, used by continuing life and choice outcomes only. */
  style?: string;
  setting?: never;
  acts: [NarrativeLifeActDefinition & { setting: string }, NarrativeLifeActDefinition & { setting: string }, NarrativeLifeActDefinition & { setting: string }];
}
export type NarrativeStoryPackDefinition = NarrativeLegacyStoryPackDefinition;

export interface NarrativeGoalCompletion {
  sourceEventId: string;
  age: number;
  evidence: string;
  summary?: string;
  continued: boolean;
}
export interface NarrativeLifeObservation {
  sourceEventId: string;
  decision: "ongoing" | "goal_completed" | "dead";
  evidence: string;
  deathCause?: string;
}

/** The observer verifies one authored exit; it never chooses the player's road. */
export type NarrativeObservationScope = "act" | "run";

export interface NarrativeEventResult {
  /** The concrete outcome to be expressed in the result prose. */
  result: string;
  /** An authored terminal result; it is committed without semantic re-adjudication. */
  ending?: NarrativeEventEnding;
  /** Which standard to check at an exit without further authored events. */
  observationScope?: NarrativeObservationScope;
  /** Authored reward replaces this result's model attribute settlement. */
  attributeRewards?: Partial<Stats>;
  grantItems?: string[];
  consumeItems?: string[];
  /** Concludes the group; observation decides closure, routing selects allowed continuations. */
  endsFlow?: boolean;
  /** Authored candidates, interpreted by the router using actual history. */
  nextEventIds?: string[];
  nextFlowIds?: string[];
}

export interface NarrativeEventEnding {
  polarity: EndingPolarity;
  lifeStatus: "alive" | "dead";
  deathCause?: string;
}

export interface NarrativeConfirmedEnding extends NarrativeEventEnding {
  actId: string;
  sourceEventId: string;
  evidence: string;
}

export type NarrativeEventNode = {
  entry?: string;
  /** Authored process for this unit; outcomes belong to its result, not these actions. */
  actions?: string;
  /** Author-selected world material for this unit only; never an automatic recall query. */
  worldCardRefs?: string[];
  /** Ordinary life before this unit starts, independent of attribute admission. */
  lifeBefore?: { minYears: number; maxYears: number; purpose?: "daily" | "aftermath"; aftermathFocuses?: string[] };
} & (
  | { id: string; kind: "life" | "scene"; situation: string; outcome: NarrativeEventResult }
  | { id: string; kind: "choice"; situation: string; question: string; stakes: string;
      check: { stat: StatKey; difficulty: number };
      options: Array<{ id: DecisionType; label: string; action: string;
        success: NarrativeEventResult; failure: NarrativeEventResult }> }
  | { id: string; kind: "decision"; situation: string; question: string; stakes: string;
      options: Array<{ id: string; label: string; action: string; outcome: NarrativeEventResult;
        visibleWhen?: { minStats: Partial<Stats> } }> }
  | { id: string; kind: "settlement"; situation: string;
      /** World procedures applied to actual history by the narrator, not the routing planner. */
      rules: Array<{ id: string; condition: string; situation?: string; disposition: string;
        ending?: NarrativeEventEnding;
        observationScope?: NarrativeObservationScope;
        attributeRewards?: Partial<Stats>;
        grantItems?: string[]; consumeItems?: string[]; endsFlow?: boolean;
        nextEventIds?: string[]; nextFlowIds?: string[] }> });

export interface NarrativeEventFlowGroup {
  id: string;
  actIds: string[];
  narrativeRole: string;
  label: string;
  /** Story applicability, interpreted by the act organizer and closure observer. */
  entry: string;
  requiresItems?: string[];
  /** Checked only before this group begins; never interrupts an admitted group. */
  entryRequirements?: Partial<Stats>;
  assetRoles?: string[];
  /** Route among the authored continuations using actual history. */
  routing?: "planned";
  events: NarrativeEventNode[];
}

export interface NarrativeEventFlowDefinition {
  id: string;
  revision: string;
  /** Absent means legacy protocol; v2 requires explicit entries and result continuations. */
  protocolVersion?: 2 | 3;
  /** Authored act entry groups, never model-authored. */
  actEntries?: Record<string, string[]>;
  roles: Array<{ id: string; kind: "character" | "location" | "item" | "ability"; identity: string; name?: string }>;
  originRoles?: string[];
  items: Array<{ id: string; roleId: string; description: string }>;
  groups: NarrativeEventFlowGroup[];
}

/** Gameplay routing and inventory, independent of display asset maintenance. */
export interface NarrativeEventFlowState {
  actId: string;
  flowId?: string;
  eventIndex: number;
  bindings: Record<string, string>;
  /** Private casting defaults. Enabled means actually introduced, not alive/present. */
  characterProfiles?: Record<string, { enabled: boolean; initialState?: NarrativeCharacterInitialState }>;
  completed: Array<{ sourceEventId: string; actId: string;
    flowId: string; nodeId: string; outcome: string; age: number }>;
  completedFlows: Array<{ flowId: string; sourceEventId: string; actId: string }>;
  admittedFlows?: string[];
  /** Frozen before prose generation, reused by the pending choice and retries. */
  preparedChoice?: { flowId: string; nodeId: string; eventIndex: number;
    options: Array<{ id: string; label: string; action: string; highlighted?: boolean }> };
  /** Chosen once for the selected unit. Kept until routing selects another unit. */
  lifeInterval?: { actId: string; flowId: string; nodeId: string; fromAge: number; throughAge: number };
}

export interface NarrativeEventFlowSource {
  flowId: string;
  eventIndex: number;
  nodeId: string;
  outcome: string;
}

/** Immutable per-run copy. New authoring revisions affect new lives only. */
export type NarrativeStoryPackSnapshot = NarrativeStoryPackDefinition | NarrativeLifeStoryPackDefinition | NarrativeArchivedStagedLifeStoryPackDefinition | NarrativeStagedLifeStoryPackDefinition;

export interface PublicStoryPackOption {
  source?: "local";
  id: string;
  revision: string;
  worldId: WorldId;
  name: string;
  tagline: string;
  summary: string;
}

/** Creation output; runtime IF fields remain the version5 contract. */
export interface LocalIfPreview {
  storyPack: NarrativeStagedLifeStoryPackDefinition;
  worldBackground?: string;
}
export interface LocalIfWork extends LocalIfPreview { createdAt: number; }
export interface LocalIfDetail extends LocalIfWork { world?: NarrativeWorldDefinition; }
export interface LocalIfAuthoringRequest {
  worldId: string;
  worldBackground?: string;
  finalGoal: string;
  lifeIdea?: string;
  encounters?: string;
  style?: string;
}

export interface NarrativeThreadDefinition {
  id: string;
  label: string;
  premise: string;
  directionIds: string[];
  payoffHint: string;
}

export interface NarrativeCharacterDefinition {
  id: string;
  label: string;
  role: string;
  description: string;
  directionIds: string[];
}

export interface NarrativeLoreEntry {
  id: string;
  text: string;
  priority: number;
  directionIds?: string[];
  phases?: NarrativeArcPhase[];
  threadIds?: string[];
}

export type NarrativeWorldCardKind =
  | "world_rule"
  | "setting"
  | "geography"
  | "institution"
  | "culture"
  | "faction"
  | "character"
  | "location"
  | "ability"
  | "social_role"
  | "practice"
  | "conflict"
  | "consequence"
  | "motif";

export type NarrativeWorldCardPlacement = "world" | "scenario" | "example" | "author_note";
export type NarrativeWorldCardSelectiveLogic = "and_any" | "and_all" | "not_any" | "not_all";

export type NarrativeWorldCardTask =
  | "origin"
  | "background"
  | "planning"
  | "horizon"
  | "rendering"
  | "dynamic"
  | "decision";

/**
 * A self-contained world entry. Authored cards describe what is true or
 * possible in the setting; facts that actually happened remain run state.
 */
export interface NarrativeWorldCardDefinition {
  id: string;
  /** Author-facing memo. It is never projected to the model. */
  title?: string;
  kind: NarrativeWorldCardKind;
  /** Authored use in context assembly; omitted entries are domain knowledge. */
  contextRole?: "foundation" | "situation" | "knowledge";
  content: string;
  priority: number;
  /** Controls prompt proximity without changing activation. */
  placement?: NarrativeWorldCardPlacement;
  /** Stable order among cards at the same placement and priority. */
  order?: number;
  activation?: {
    /** Primary text triggers. `/pattern/flags` values are treated as regex. */
    keys?: string[];
    /** Optional filters evaluated after one primary key has matched. */
    secondaryKeys?: string[];
    selectiveLogic?: NarrativeWorldCardSelectiveLogic;
    /** Number of recent committed prose turns scanned for text triggers. */
    scanDepth?: number;
    actIds?: string[];
    routeIds?: string[];
    factionIds?: string[];
    factStatuses?: StoryFactStatus[];
    factIds?: string[];
    characterIds?: string[];
    locationIds?: string[];
    abilityIds?: string[];
    tasks?: NarrativeWorldCardTask[];
  };
  inclusionGroup?: string;
  relatedCardIds?: string[];
  /** Related cards can activate this card; recursion is limited by the engine. */
  recursive?: boolean;
  /** This card may be selected directly but cannot activate related cards. */
  preventFurtherRecursion?: boolean;
  stickyTurns?: number;
  cooldownTurns?: number;
}

export interface NarrativeWorldCardActivationState {
  cardId: string;
  /** Episode sequence where a direct or related activation was last committed. */
  lastActivatedSequence: number;
  /** Exclusive episode boundary for finite sticky continuation. */
  stickyUntilSequence: number;
  /** Exclusive episode boundary after which a fresh activation is legal. */
  cooldownUntilSequence: number;
}

export interface EndingBlueprint {
  id: string;
  worldId: WorldId;
  /** Optional thematic scope. v9 worlds use one world-level blueprint per polarity. */
  directionId?: string;
  polarity: EndingPolarity;
  title: string;
  premise: string;
  finalConflict: string;
  payoffFocus: string;
  epilogueFocus: string;
  statWeights: Partial<Record<StatKey, number>>;
  requiredThreadIds: string[];
  favorableFlags?: string[];
  adverseFlags?: string[];
}

/**
 * A world-owned qualification gate. It measures a weighted capability instead
 * of tying narrative movement to a calendar age.
 */
export interface NarrativeStatGate {
  weights: Partial<Record<StatKey, number>>;
  threshold: number;
}

/** World-owned thresholds used by public attribute pills and model context. */
export interface NarrativeStatTierBounds {
  lowMax: number;
  highMin: number;
  developingMax?: number;
  steadyMax?: number;
}

export interface NarrativeStatTierConfig extends NarrativeStatTierBounds {
  overrides?: Partial<Record<StatKey, NarrativeStatTierBounds>>;
  /** Survival keeps its own established thresholds when presentation expands to five tiers. */
  survival?: { lowMax: number; highMin: number; overrides?: Partial<Record<StatKey, { lowMax: number; highMin: number }>> };
}

/** Player-facing wording for a world's internal low / steady / high stat tiers. */
export type NarrativeStatTierPresentation = Record<StatKey, Record<NarrativeSurvivalStatTier, string> & Partial<Record<"developing" | "advanced", string>>>;

export interface NarrativeRouteProgression {
  directionId: string;
  gates?: Partial<Record<NarrativeProgressGateStage, NarrativeStatGate>>;
}

export interface NarrativeBackgroundPacing {
  minYears: number;
  maxYears: number;
}

/** World-owned early-life constraints. They shape narration, never story completion. */
export interface NarrativeEarlyLifeDefinition {
  /** Inclusive upper bound for the dependent-life narration frame. */
  maxAge: number;
}

/** Opening policy for one world package. */
export interface NarrativeOpeningDefinition {
  earlyLife?: NarrativeEarlyLifeDefinition;
}

export interface NarrativeCompletionRule {
  requireCommittedDirection?: boolean;
  requireDecisionConsequence?: boolean;
  requireClimax?: boolean;
  requirePayoff?: boolean;
  requireResolvedCoreFacts?: boolean;
  requireNoActiveScene?: boolean;
  /** Number of resolved scene instances. Repeated experiences are allowed. */
  minCompletedSceneInstances?: number;
  /** A world may require all configured acts without naming their semantics in code. */
  requireAllMainlineActs?: boolean;
}

export interface NarrativeSurvivalStage {
  id: string;
  label: string;
  ageStageIds: AgeStageId[];
  baseCrisisRisk: number;
  additionalYearRisk: number;
  maxCrisisRisk: number;
}

export interface NarrativeFamilyPhysiqueSupport {
  outcomes: Array<{
    delta: number;
    weight: number;
  }>;
}

export interface NarrativeSurvivalRule {
  /** No survival risk is checked before this age. */
  startAge: number;
  graceYears: number;
  stages: NarrativeSurvivalStage[];
  recovery: {
    successRateByTier: Record<NarrativeSurvivalStatTier, number>;
    restoreBuffer: number;
  };
  familyPhysiqueSupport: Record<NarrativeSurvivalStatTier, NarrativeFamilyPhysiqueSupport>;
}

export interface NarrativeWorldProgression {
  backgroundPacing: NarrativeBackgroundPacing;
  /** Ordinary-life actions, selected once per passage; never projected as a whole catalog. */
  lifeGrowthActions: Record<StatKey, string[]>;
  /** World-wide capability gates; they pace story beats without selecting a plot route. */
  gates?: Partial<Record<NarrativeProgressGateStage, NarrativeStatGate>>;
  /** Act order follows the selected IF story; weights still come from the world gates. */
  actGateThresholds?: Array<Record<NarrativeProgressGateStage, number>>;
  choiceDifficulties?: number[];
  routes?: NarrativeRouteProgression[];
  completion: NarrativeCompletionRule;
  statTiers?: NarrativeStatTierConfig;
  statTierPresentation?: NarrativeStatTierPresentation;
  survival?: NarrativeSurvivalRule;
}

/**
 * Internal dramatic spine. It is supplied to the narrator as a constraint,
 * never projected to the player as a chapter title or route label.
 */
export interface NarrativeMainlineSkeleton {
  premise: string;
  opening: string;
  pressure: string;
  climax: string;
  payoff: string;
  goodEndingDirection: string;
  badEndingDirection: string;
}

/**
 * A world-owned route catalog entry. The engine treats the identifier as data:
 * it never assumes a fixed route count or knows a world's route names.
 */
export interface NarrativeRouteDefinition {
  directionId: string;
  label?: string;
  summary: string;
  coreThreadIds: string[];
  perspective?: string;
  escalation?: string;
  crisis?: string;
  payoffFocus?: string;
  characterIds?: string[];
  loreIds?: string[];
  materialEventIds?: string[];
}

export interface NarrativeWorldDefinition {
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
  worldId: WorldId;
  storyBible: string;
  worldCore?: NarrativeWorldCore;
  socialForces?: NarrativeSocialForceDefinition[];
  storyPatterns?: NarrativeStoryPatternDefinition[];

  opening?: NarrativeOpeningDefinition;
  mainlineSkeleton?: NarrativeMainlineSkeleton;
  progression?: NarrativeWorldProgression;
  /** Optional static facts. Dynamic worlds may create act handoffs at runtime. */
  mainlineFacts?: NarrativeMainlineFactDefinition[];
  /** Ordered, world-owned dramatic acts; never rendered as player-facing chapters. */
  mainlineActs?: NarrativeMainlineActDefinition[];
  /** Factions available to the narrator while composing a dynamic scene. */
  narrativeFactions?: NarrativeFactionDefinition[];
  /** General-purpose scenes used when no concrete material is currently fit. */
  sceneArchetypes?: NarrativeSceneArchetype[];
  /** Complete route catalog projected to the model from world data. */
  /** v1-v8 authored lenses. v9 planning derives its focus from the run premise. */
  routeArcs?: NarrativeRouteDefinition[];
  threads: NarrativeThreadDefinition[];
  characters: NarrativeCharacterDefinition[];
  lore: NarrativeLoreEntry[];
  /** Task-aware dynamic world knowledge; replaces broad lore projection when present. */
  worldCards?: NarrativeWorldCardDefinition[];
  eventBindings: NarrativeEventBinding[];
  endingBlueprints: EndingBlueprint[];
  components?: NarrativeComponentDefinition[];
  componentEventBindings?: NarrativeComponentEventBinding[];
}

/** Runtime projection of one base world and exactly one selected story pack. */
export interface ResolvedNarrativeExperience extends NarrativeWorldDefinition {
  storyPack: NarrativeStoryPackSnapshot;
}

/**
 * The only dramatic actions a model may propose. The engine translates an
 * approved intention into a concrete, currently legal event.
 */
export type NarrativeIntent = "continue" | "pressure" | "payoff";

export interface NarrativeThreadState {
  id: string;
  status: NarrativeThreadStatus;
  openedAge: number;
  lastTouchedAge: number;
}

/**
 * Per-route dramatic progress. Routes are defined by each world's routeArcs;
 * an absent record means that route has not yet started its current pass.
 */
export interface NarrativeRouteProgress {
  routeId: string;
  phase: Exclude<NarrativeBeat, "payoff" | "ending">;
  lastTouchedAge: number;
  lastEventId?: string;
}

/** Immutable act background and IF-owned development and closure standards. */
export interface NarrativeActOutline {
  actId: string;
  revision: number;
  /** Authored rules selected at act preparation; text is copied by the engine. */
  worldRules?: Array<{ id: string; title: string; text: string }>;
  situation: string;
  /** New event-flow backgrounds have no personal profiles or naming directory. */
  format?: "event_background";
  forces?: Array<{ name: string; basis: string; relationships: string }>;
  /** Non-event-flow hosting contract and historical snapshots only. */
  actors?: Array<{ name: string; identity: string; goal: string; forces: string; relationships: string }>;
  locations: Array<{ name: string; conditions?: string; resources: string; obstacles?: string; connections: string }>;
  pressures: Array<string | { source: string; condition: string; development: string }>;
  stakes?: string[];
  objective: string;
  closureMeaning: string;
  /** Run-local names for authored roles; no future branch is an actual fact. */
  flowBindings?: Array<{ roleId: string; name: string }>;
}

/** One preparation response; only outline is repeated as act background. */
export interface NarrativeActPreparationResult {
  outline: NarrativeActOutline;
  flowBindings: Array<{ roleId: string; name: string }>;
  characterInitialStates: Array<NarrativeCharacterInitialState & { roleId: string }>;
  introductions: Array<{ roleId: string }>;
}

/** Current world act, admission and its immutable card. */
export interface NarrativeActRuntime {
  actId: string;
  /** Read-only legacy snapshot field. New runs do not set a beat. */
  beat?: Exclude<NarrativeBeat, "ending">;
  enteredAge: number;
  lastAdvancedAge: number;
  selectedRouteIds: string[];
  decisionCount: number;
  outline?: NarrativeActOutline;
  admittedAtAge?: number;
  preparation?: {
    requestId: string;
    status: "pending" | "failed";
    bufferedTurns: number;
  };
}

/** A player-visible recurring person generated during this particular life. */
export type NarrativeRelationshipStance = "friendly" | "guarded" | "hostile" | "indebted" | "dependent" | "competitive";

/** The durable, player-relative state of a generated recurring character. */
export interface NarrativeCharacterRelationship {
  stance?: NarrativeRelationshipStance;
  summary?: string;
  relatedFactIds: string[];
  lastChangedAge: number;
}

export interface NarrativeCharacterCurrentState {
  goal?: string;
  forces?: string;
  /** Relations to other people/organizations, distinct from the player relationship. */
  relationships?: string;
  livelihood?: string;
  /** Preset location role ID, rather than a name or an invented place. */
  locationRoleId?: string;
  temporaryCondition?: string;
}

export interface NarrativeCharacterInitialState extends NarrativeCharacterCurrentState {
  role?: string;
}

export interface NarrativeDynamicCharacter extends NarrativeCharacterCurrentState {
  id: string;
  name: string;
  factionId?: string;
  role?: string;
  description?: string;
  condition?: string;
  pendingDetails?: boolean;
  retired?: boolean;
  relatedFactIds: string[];
  relatedRouteIds: string[];
  relationship?: NarrativeCharacterRelationship;
  introducedAge: number;
  lastSeenAge: number;
  importance: NarrativeCharacterImportance;
  status: "active" | "resolved" | "gone";
}

export interface NarrativeAssetMoment {
  ageFrom?: number;
  age: number;
}

export interface NarrativeAssetLinks {
  characterIds?: string[];
  factionIds?: string[];
  routeIds?: string[];
  factIds?: string[];
}

export interface NarrativeLocation extends NarrativeAssetLinks {
  id: string;
  name: string;
  description?: string;
  pendingDetails?: boolean;
  retired?: boolean;
  spatialDescription?: string;
  temporaryCondition?: string;
  parentLocationId?: string;
  features?: Array<{ id?: string; name: string; state: string }>;
  actors?: Array<{ id?: string; characterIds?: string[]; factionId?: string; organizationName?: string; relation: string }>;
  introduced: NarrativeAssetMoment;
  lastSeen: NarrativeAssetMoment;
}

export interface NarrativeAbility extends NarrativeAssetLinks {
  id: string;
  name: string;
  description?: string;
  pendingDetails?: boolean;
  retired?: boolean;
  usage?: string;
  source?: string;
  mastery?: string;
  introduced: NarrativeAssetMoment;
  updated: NarrativeAssetMoment;
}

export interface NarrativeAssets {
  locations: NarrativeLocation[];
  abilities: NarrativeAbility[];
  currentLocationId?: string;
}

export interface PublicNarrativeAssets {
  locations: Array<Omit<NarrativeLocation, keyof NarrativeAssetLinks>>;
  abilities: Array<Omit<NarrativeAbility, keyof NarrativeAssetLinks>>;
  currentLocationId?: string;
}

/** Changes describe accomplished events, never the unselected consequences of a choice. */
export interface NarrativeAssetUpdates {
  locations: Array<{ ref: string; name?: string; pendingDetails?: boolean; description?: string; spatialDescription?: string; parentLocationId?: string; features?: NarrativeLocation["features"]; actors?: NarrativeLocation["actors"]; current?: boolean;
    featureChanges?: Array<{ id: string; name?: string; state?: string; remove?: boolean }>;
    actorChanges?: Array<{ id: string; characterIds?: string[]; factionId?: string; organizationName?: string; relation?: string; remove?: boolean }>;
  }>;
  abilities: Array<{ ref: string; name?: string; pendingDetails?: boolean; description?: string; usage?: string; source?: string; mastery?: string }>;
}

/** Explicit semantic identity decisions proposed by continuity, scoped to one run. */
export interface NarrativeIdentityMerge {
  kind: "character" | "location" | "ability";
  sourceRef: string;
  targetRef: string;
}

export interface NarrativeAssetRetirement {
  kind: "character" | "location" | "ability";
  ref: string;
}

/** Assets actually visited or used during one rendered turn; this is not an archive mutation. */
export interface NarrativeAssetActivity {
  locationIds: string[];
  currentLocationId?: string;
  abilityIds: string[];
}

/**
 * Events maintained by continuity synchronization. The engine assigns IDs for
 * newly introduced events and only accepts references already in this run.
 */
export interface NarrativeFactUpdates {
  introduce: Array<Pick<StoryFactDefinition, "kind" | "label" | "priority"> & NarrativeEventSource & NarrativeEventLinks & { status?: "open" | "resolved"; /** Engine-assigned, not a model tool field. */ id?: string }>;
  touchFactIds: string[];
  resolveFactIds: string[];
  progress?: Array<{ factId: string; summary: string } & NarrativeEventSource & NarrativeEventLinks>;
  resolutions?: Array<{ factId: string; summary: string } & NarrativeEventSource & NarrativeEventLinks>;
}

export type NarrativeEventLinks = Pick<StoryFactDefinition, "characterIds" | "locationIds" | "abilityIds" | "factionIds">;

export interface NarrativeEventSource {
  sourceEventId?: string;
  age?: number;
  actId?: string;
}

export interface NarrativeRelationshipUpdate {
  characterRef: string;
  pendingDetails?: boolean;
  /** Omitted keeps current affiliation; an empty string explicitly leaves it. */
  factionId?: string;
  stance?: NarrativeRelationshipStance;
  summary?: string;
  role?: string;
  status?: NarrativeDynamicCharacter["status"];
  description?: string;
  condition?: string;
}

/** Compact, deterministic local memory. Retrieval never changes engine state. */
export interface NarrativeMemoryEntry {
  id: string;
  age: number;
  routeId?: string;
  factionIds: string[];
  characterIds: string[];
  factIds: string[];
  locationIds?: string[];
  abilityIds?: string[];
  text: string;
}

/** Reference-only index for one committed narrative turn; prose remains in memory/TurnRecord. */
export interface NarrativeEpisodeRecord {
  id: string;
  callId: string;
  sourceEventId: string;
  turnId?: string;
  turnKind: "origin" | "background" | "scene" | "decision" | "ending";
  ageFrom?: number;
  age: number;
  actId?: string;
  beat?: Exclude<NarrativeBeat, "ending">;
  routeId?: string;
  factionId?: string;
  memoryIds: string[];
  factIds: string[];
  characterIds: string[];
  locationIds: string[];
  abilityIds: string[];
  /** Plot-only delta for semantic observation and batched run summarization. */
  storyDelta?: string;
  createdAt: number;
}

/** Completion anchor for compression and ending; narrative lives in committed prose. */
export interface NarrativeActCanon {
  actId: string;
  sourceEventId: string;
  resolvedAge: number;
  routeId?: string;
}

export type NarrativeMemoryDigestScope = "run" | "act" | "route" | "character" | "faction" | "location" | "ability";

/** Model-curated view over committed Episodes. It may summarize, never create game facts. */
export interface NarrativeMemoryDigest {
  id: string;
  format?: "effective_facts";
  scope: NarrativeMemoryDigestScope;
  scopeId?: string;
  revision: number;
  throughEpisodeId: string;
  coveredEpisodeIds: string[];
  /** Story age covered by this summary; independent of retained raw episodes. */
  throughAge?: number;
  /** Start of this independently compressed period. */
  fromAge?: number;
  /** The origin profile was supplied when this run summary was authored. */
  originCovered?: boolean;
  summary: string;
  activeFactIds: string[];
  historicalFactIds: string[];
  characterIds: string[];
  updatedAt: number;
}

export interface NarrativeHorizonIntent {
  id: string;
  goal: string;
  status: "active" | "consumed";
}

/** Advisory, act-scoped horizon. Route selection remains a per-turn model decision. */
export interface NarrativeHorizonPlan {
  id: string;
  actId: string;
  revision: number;
  throughEpisodeId?: string;
  dramaticQuestion: string;
  developingTension: string;
  intents: NarrativeHorizonIntent[];
  focusRefs: string[];
  payoffShape: string;
  status: "active" | "stale";
  createdAt: number;
}

export type NarrativeAgentAttemptStage = "prepare" | "horizon" | "plan" | "render" | "review" | "sync" | "commit";

/** Compact internal trace. Prompts and player prose are deliberately not persisted. */
export interface NarrativeAgentAttemptRecord {
  id: string;
  callId: string;
  attemptId: string;
  task: string;
  source: string;
  stage: NarrativeAgentAttemptStage;
  actId?: string;
  beat?: Exclude<NarrativeBeat, "ending">;
  routeId?: string;
  factionId?: string;
  horizonRevision?: number;
  digestRevision?: number;
  continuityStatus?: "skipped" | "requested_empty" | "requested_changed" | "failed";
  /** The immutable route, fact and world-card selection shared by settlement and rendering. */
  briefId?: string;
  focusIds?: string[];
  worldCardIds?: string[];
  episodeId?: string;
  contextFragmentIds: string[];
  createdAt: number;
}

export interface NarrativeComponentRunState {
  id: string;
  status: Exclude<NarrativeComponentStatus, "dormant">;
  introducedAge: number;
  lastTouchedAge: number;
  facts: string[];
}

export interface NarrativeSceneState {
  place: string;
  conflict: string;
  aftermath: string;
  lastEventId?: string;
}

export interface ActiveNarrativeScene {
  id: string;
  threadId: string;
  phase?: Exclude<NarrativeBeat, "ending">;
  openedAge: number;
  lastTouchedAge: number;
  mainlineActId?: string;
  decisionCount?: number;
}

export interface NarrativeSceneClock {
  mode: "advance" | "hold";
  sameAgeTurnCount: number;
  maxSameAgeTurns: number;
}

/** Legacy opening metadata, retained only for reading old records. */
export interface NarrativeOriginProfile {
  summary: string;
  seedHints: string[];
}

export interface NarrativeActObservation {
  decision: "ongoing" | "act_closed" | "run_ended";
  evidence?: string;
  endingPolarity?: EndingPolarity;
  lifeStatus?: "alive" | "dead";
  deathCause?: string;
  actId: string;
  sourceEventId: string;
  createdAt: number;
}

export interface NarrativeOpeningState {
  status: "pending" | "ready";
  profile?: NarrativeOriginProfile;
}

/** Immutable proof that a concrete scene, rather than merely a route label, was completed. */
export interface CompletedNarrativeScene {
  id: string;
  experienceId?: string;
  threadId: string;
  mainlineActId?: string;
  openedAge: number;
  resolvedAge: number;
  decisionCount: number;
}

export interface NarrativeRunState {
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29;
  enabled: boolean;
  opening?: NarrativeOpeningState;
  arcPhase: NarrativeArcPhase;
  climaxCount: number;
  payoffCount: number;
  threads: NarrativeThreadState[];
  routeProgress: NarrativeRouteProgress[];
  /** Global act beat. routeProgress is retained only to read old snapshots. */
  actRuntime?: NarrativeActRuntime;
  /** Current lightweight life stage, independent of legacy planning and act cards. */
  lifeActId?: string;
  dynamicCharacters: NarrativeDynamicCharacter[];
  identityAliases?: Record<string, string>;
  assets?: NarrativeAssets;
  /** assets/dynamicCharacters are the effective read view, including these staged revisions. */
  assetBuffer?: {
    locations: NarrativeLocation[];
    abilities: NarrativeAbility[];
    characters: NarrativeDynamicCharacter[];
    rounds: Array<{
      sourceEventId: string;
      source: "origin" | "background" | "scene" | "decision";
      age: number;
      ageFrom?: number;
      actId?: string;
      subject: string;
      narrative: string;
      relatedIds?: string[];
      flowId?: string;
    }>;
  };
  /** Last successfully maintained actual source; later prose remains authoritative. */
  assetStateThrough?: { sourceEventId: string; age: number; flowId?: string };
  memoryEntries: NarrativeMemoryEntry[];
  episodes: NarrativeEpisodeRecord[];
  /** Monotonic committed progress, independent of the retained episode window. */
  committedEpisodeSequence?: number;
  /** Last committed ordinary daily action; aftermath and event units do not replace it. */
  lastDailyLifeAction?: { sourceEventId: string; stat: StatKey; action: string };
  actCanon: NarrativeActCanon[];
  memoryRevision: number;
  memoryDigests: NarrativeMemoryDigest[];
  worldCardActivations?: NarrativeWorldCardActivationState[];
  horizonPlan?: NarrativeHorizonPlan;
  lastActObservation?: NarrativeActObservation;
  confirmedEnding?: NarrativeConfirmedEnding;
  eventFlow?: NarrativeEventFlowState;
  agentAttempts: NarrativeAgentAttemptRecord[];
  components: NarrativeComponentRunState[];
  activeCharacterIds: string[];
  scene: NarrativeSceneState;
  activeScene?: ActiveNarrativeScene;
  sceneClock: NarrativeSceneClock;
  completedScenes: CompletedNarrativeScene[];
  activeMainlineActId?: string;
  lastResolvedSceneAge?: number;
  endingState: NarrativeEndingState;
  endingBlueprintId?: string;
  endingPolarity?: EndingPolarity;
  endingScore?: number;
  endingBrief?: NarrativeEndingBrief;
  setbackCount: number;
  statTierConfig?: NarrativeStatTierConfig;
  /** Snapshot of world-owned player-facing tier wording for this run. */
  statTierPresentation?: NarrativeStatTierPresentation;
}

export interface StoryCompletenessBuffer {
  origin: number;
  accumulation: number;
  pressure: number;
  turn: number;
  resolution: number;
}

export interface StoryContract {
  version: 1;
  worldId: WorldId;
  mainlineId: string;
  initialDirectionId?: string;
  coreThreadIds: string[];
}

export interface StoryFactRecord extends StoryFactDefinition {
  status: StoryFactStatus;
  introducedAge: number;
  lastTouchedAge: number;
  sourceEventId: string;
  resolvedAge?: number;
  resolution?: NarrativeFactResolution;
  resolutionSummary?: string;
  progressSummary?: string;
  lastSourceEventId?: string;
}

export interface StoryFactLedger {
  version: 1;
  facts: StoryFactRecord[];
  openQuestion: string[];
  stakes: string[];
  commitment: string[];
  cost: string[];
  relationshipChange: string[];
  resolvedFactIds: string[];
  blockedFactIds: string[];
}

export interface StoryDirectorState {
  contract: StoryContract;
  seenEventIds: string[];
  cooldowns: Record<string, number>;
  flags: string[];
  openThreads: string[];
  resolvedThreadIds: string[];
  factionTension: Record<string, number>;
  /** Current foreground experience; activeDirectionId remains for old saves. */
  foregroundExperienceId?: string;
  /** The first experience that reaches payoff; it determines ending texture. */
  closureExperienceId?: string;
  activeDirectionId?: string;
  committedDirectionIds: string[];
  lastDirectionCommitAge?: number;
  activeFocusTag?: string;
  lastStoryPosition?: EventStoryPosition;
  completeness: StoryCompletenessBuffer;
  /** Engine-owned completion latch. Stats decide ending quality after this is true. */
  mainlineCompleted?: boolean;
  mainlineCompletedAge?: number;
  closureEligible: boolean;
  closureState: StoryClosureState;
  blockedFlags: string[];
  factLedger?: StoryFactLedger;
}

export interface AgeThreshold {
  id: AgeStageId;
  label: string;
  min: number;
  max: number;
}

export interface WorldConfig {
  id: WorldId;
  name: string;
  intro: string;
  milestoneAges?: number[];
  endAgeRange: {
    min: number;
    max: number;
  };
  yearlyEventHints: string[];
  ageThresholds?: AgeThreshold[];
}

export interface GameplayTuning {
  bootstrap: {
    talentPointMin: number;
    talentPointMax: number;
    selectedCardMin: number;
    selectedCardMax: number;
  };
  pacing: {
    maxYearsPerChunk: number;
    specialYearChance: number;
    blankYearChance: number;
  };
  milestone: {
    minEligibleAge: number;
    guaranteeYears: number;
    triggerRateByStage: AgeStageRateMap;
  };
  stage: {
    deltaCapByStage: AgeStageIntMap;
    lightBandRatio: number;
    mediumBandRatio: number;
    overallExtremeRatio: number;
  };
  growth: {
    baseGrowthChance: number;
    baseDecayChance: number;
    decayVolatilityFactor: number;
    growthChanceClampMin: number;
    growthChanceClampMax: number;
    decayChanceClampMin: number;
    decayChanceClampMax: number;
    decayBranchFactor: number;
    specialPositiveBaseChance: number;
    specialPositiveGrowthBiasFactor: number;
  };
  decision: {
    profiles: Record<
      DecisionType,
      {
        gain: number;
        loss: number;
        deathBonus: number;
        risk: number;
        reward: number;
      }
    >;
    gainClampMin: number;
    gainClampMax: number;
    lossClampMin: number;
    lossClampMax: number;
    secondarySuccessDelta: number;
    secondaryFailureDelta: number;
  };
  death: {
    minAge: number;
    negativeStreakTrigger: number;
    lowPhysiqueThreshold: number;
    physiqueBaseRisk: number;
    physiqueMissingRiskFactor: number;
    physiqueRiskClampMin: number;
    physiqueRiskClampMax: number;
    longNegativeBaseRisk: number;
    longNegativeValueFactor: number;
    longNegativeStreakDivisor: number;
    longNegativeStreakFactor: number;
    longNegativeRiskClampMin: number;
    longNegativeRiskClampMax: number;
    finalRiskClampMin: number;
    finalRiskClampMax: number;
  };
  ascension: {
    deterministicStatThreshold: number;
    chanceA: number;
    chanceB: number;
    chanceC: number;
    highStatsThresholdA: number;
    highStatsThresholdC: number;
    fortuneThresholdA: number;
    legendaryCountThresholdB: number;
    intelligenceThresholdB: number;
  };
  fame: {
    intelligenceWeight: number;
    charismaWeight: number;
    familyWeight: number;
    fortuneWeight: number;
    physiqueWeight: number;
    maxStatValue: number;
    mainlineActBonus: number;
    stableChoiceBonus: number;
    balancedChoiceBonus: number;
    riskyBreakthroughBonus: number;
    riskySetbackPenalty: number;
    min: number;
    max: number;
  };
  ending: {
    greatScore: number;
    goodScore: number;
    normalScore: number;
    narrativeNormalScore: number;
    narrativeGoodScore: number;
    narrativeFameWeight: number;
  };
}

export interface StartAllocationConfig {
  talentPointMin: number;
  talentPointMax: number;
  selectedCardMin: number;
  selectedCardMax: number;
}

export function createDefaultGameplayTuning(): GameplayTuning {
  return {
    bootstrap: {
      talentPointMin: 25,
      talentPointMax: 35,
      selectedCardMin: 1,
      selectedCardMax: 3
    },
    pacing: {
      maxYearsPerChunk: 2,
      specialYearChance: 0.18,
      blankYearChance: 0.22
    },
    milestone: {
      minEligibleAge: 5,
      guaranteeYears: 20,
      triggerRateByStage: {
        child: 0.05,
        youth: 0.1,
        prime: 0.15,
        middle: 0.15,
        elder: 0.15
      }
    },
    stage: {
      deltaCapByStage: {
        child: 2,
        youth: 4,
        prime: 6,
        middle: 8,
        elder: 8
      },
      lightBandRatio: 0.34,
      mediumBandRatio: 0.67,
      overallExtremeRatio: 0.75
    },
    growth: {
      baseGrowthChance: 0.28,
      baseDecayChance: 0.15,
      decayVolatilityFactor: 0.85,
      growthChanceClampMin: 0.06,
      growthChanceClampMax: 0.86,
      decayChanceClampMin: 0.05,
      decayChanceClampMax: 0.82,
      decayBranchFactor: 0.6,
      specialPositiveBaseChance: 0.55,
      specialPositiveGrowthBiasFactor: 0.5
    },
    decision: {
      profiles: {
        safe: {
          gain: 2,
          loss: -1,
          deathBonus: 0,
          risk: 0.2,
          reward: 0.4
        },
        balanced: {
          gain: 4,
          loss: -2,
          deathBonus: 0.05,
          risk: 0.45,
          reward: 0.65
        },
        risky: {
          gain: 7,
          loss: -4,
          deathBonus: 0.12,
          risk: 0.75,
          reward: 0.95
        }
      },
      gainClampMin: 1,
      gainClampMax: 4,
      lossClampMin: -4,
      lossClampMax: -1,
      secondarySuccessDelta: 1,
      secondaryFailureDelta: -1
    },
    death: {
      minAge: 14,
      negativeStreakTrigger: 4,
      lowPhysiqueThreshold: 3,
      physiqueBaseRisk: 0.08,
      physiqueMissingRiskFactor: 0.22,
      physiqueRiskClampMin: 0.08,
      physiqueRiskClampMax: 0.7,
      longNegativeBaseRisk: 0.03,
      longNegativeValueFactor: 0.2,
      longNegativeStreakDivisor: 6,
      longNegativeStreakFactor: 0.16,
      longNegativeRiskClampMin: 0.03,
      longNegativeRiskClampMax: 0.72,
      finalRiskClampMin: 0.01,
      finalRiskClampMax: 0.85
    },
    ascension: {
      deterministicStatThreshold: 50,
      chanceA: 0.02,
      chanceB: 0.02,
      chanceC: 0.02,
      highStatsThresholdA: 3,
      highStatsThresholdC: 3,
      fortuneThresholdA: 45,
      legendaryCountThresholdB: 1,
      intelligenceThresholdB: 40
    },
    fame: {
      intelligenceWeight: 1,
      charismaWeight: 1,
      familyWeight: 0,
      fortuneWeight: 1,
      physiqueWeight: 1,
      maxStatValue: 100,
      mainlineActBonus: 8,
      stableChoiceBonus: 0.75,
      balancedChoiceBonus: 1,
      riskyBreakthroughBonus: 2.5,
      riskySetbackPenalty: 2,
      min: 0,
      max: 100
    },
    ending: {
      greatScore: 34,
      goodScore: 27,
      normalScore: 20,
      narrativeNormalScore: 15,
      narrativeGoodScore: 21,
      narrativeFameWeight: 0.05
    }
  };
}

export interface DifficultyConfig {
  id: string;
  name: string;
  yearlyVolatility: number;
  growthBias: number;
  riskRewardMultiplier: number;
  failurePenaltyMultiplier: number;
  description: string;
}

export interface StartRunRequest {
  clientId: string;
  worldId: WorldId;
  storyPackId: string;
  difficultyId: string;
  personaPrompt: string;
  stats: Stats;
  talentPointTotal: number;
  selectedCardIds: string[];
}

export interface StepRunRequest {
  runId: string;
  action?: StepAction;
  // This is a public, opaque option token. The engine resolves it to the internal decision profile.
  decision?: string;
  decisionAge?: number;
  sceneId?: string;
  sceneRevision?: number;
  survivalChoice?: SurvivalChoice;
  survivalCrisisId?: string;
  requestId?: string;
}

export interface YearEvent {
  age: number;
  title: string;
  summary: string;
  statChanges: Partial<Record<StatKey, number>>;
  tags: string[];
}

export interface ChoiceCheck {
  id: string;
  stat: StatKey;
  value: number;
  threshold: number;
  actId?: string;
  beat?: Exclude<NarrativeBeat, "ending">;
  probabilities: Record<DecisionType, number>;
}

export interface ChoiceRoll {
  decision: DecisionType;
  probability: number;
  /** Uniform roll in [0, 1); success means roll < probability. */
  roll: number;
  success: boolean;
}

export interface MilestoneChoice {
  mode?: "check" | "direct";
  check?: ChoiceCheck;
  revision?: number;
  publicIdentity?: string;
  age: number;
  background?: string;
  options: Array<{
    id: string;
    label: string;
    risk: number;
    reward: number;
    description: string;
    highlighted?: boolean;
    abilityRefs?: string[];
    locationDirective?: {
      mode: "stay" | "revisit" | "move";
      locationRef?: string;
      purpose?: string;
    };
  }>;
}

export interface AscensionState {
  unlocked: boolean;
  type?: "immortality" | "rejuvenation" | "eternal_youth";
  title?: string;
  description?: string;
  unlockedAge?: number;
}

export interface TimelineEntry {
  ageFrom?: number;
  age: number;
  ageStage: AgeThreshold;
  title: string;
  narrative: string;
  tags: string[];
  statChanges: Partial<Record<StatKey, number>>;
  sourceEventCount?: number;
}

export interface PublicAgeStage {
  label: string;
}

export interface PublicBackgroundCard {
  id: string;
  name: string;
  rarity: CardRarity;
  description: string;
  modifiers: Partial<Record<StatKey, number>>;
}

export interface PublicItemInstance {
  id: string;
  name: string;
  rarity: CardRarity;
  description: string;
  obtainedAge: number;
}

export type TimelinePresentationKind = "origin" | "passage" | "scene" | "choice_outcome";

export interface PublicTimelineEntry {
  entryId: string;
  ageFrom?: number;
  age: number;
  ageStage: PublicAgeStage;
  kind: TimelinePresentationKind;
  narrative: string;
  statChanges: Partial<Record<StatKey, number>>;
}

/** The sole public record of a committed story turn. */
export interface TurnRecord {
  protagonistIntroductionSnapshot?: string;
  turnId: string;
  sequence: number;
  kind: TimelinePresentationKind;
  ageFrom?: number;
  age: number;
  ageStage: PublicAgeStage;
  narrative: string;
  statChanges: Partial<Record<StatKey, number>>;
  statsSnapshot: Stats;
  itemsSnapshot: PublicItemInstance[];
  narrativeCharactersSnapshot?: PublicNarrativeCharacter[];
  narrativeAssetsSnapshot?: PublicNarrativeAssets;
  fameSnapshot: number;
  choice?: PublicMilestoneChoice;
  choiceOutcome?: {
    optionId: string;
    label: string;
    description: string;
    status?: "selected" | "rendered" | "settled";
    roll?: ChoiceRoll;
  };
  decisionResult?: { sceneId: string; revision: number; mode?: "check" | "direct"; roll?: ChoiceRoll; status: "rendered" | "settled" };
  createdAt: number;
}

export interface PublicMilestoneChoice {
  mode?: "check" | "direct";
  sceneId: string;
  revision: number;
  age: number;
  background?: string;
  check?: ChoiceCheck;
  options: Array<{
    id: string;
    label: string;
    description: string;
    probability?: number;
    highlighted?: boolean;
  }>;
}

export interface PublicNarrativeCharacter extends NarrativeCharacterCurrentState {
  id: string;
  name: string;
  factionId?: string;
  role?: string;
  description?: string;
  condition?: string;
  relationship?: string;
  status?: NarrativeDynamicCharacter["status"];
  introducedAge: number;
}

export interface PublicSurvivalCrisis {
  id: string;
  age: number;
  stageLabel: string;
  summary: string;
  lowPhysiqueMax: number;
  choices: Array<{
    id: SurvivalChoice;
    label: string;
    description: string;
    stat: StatKey;
    tier: NarrativeSurvivalStatTier;
    guaranteed: boolean;
  }>;
}

export interface PublicRunState {
  goalCompletion?: NarrativeGoalCompletion;
  protagonistIntroduction?: string;
  actPlanning?: {
    actId: string;
    status: "pending" | "ready" | "failed";
    bufferedTurns: number;
    bufferLimit: number;
  };
  runId: string;
  worldId: WorldId;
  storyPack?: Pick<PublicStoryPackOption, "id" | "revision" | "name" | "tagline" | "source">;
  difficultyId: string;
  age: number;
  ageStage: PublicAgeStage;
  personaPrompt: string;
  stats: Stats;
  statTiers?: Record<StatKey, NarrativeStatTier>;
  statTierLabels?: Record<StatKey, string>;
  opening?: {
    status: NarrativeOpeningState["status"];
  };
  cards: PublicBackgroundCard[];
  items: PublicItemInstance[];
  narrativeCharacters?: PublicNarrativeCharacter[];
  narrativeAssets?: PublicNarrativeAssets;
  /** Compatibility projection of the latest unresolved TurnRecord choice. */
  nextMilestoneChoice?: PublicMilestoneChoice;
  pendingChoice?: { choice: PublicMilestoneChoice; optionId: string; status: "selected" | "rendered" | "settled" };
  survivalCrisis?: PublicSurvivalCrisis;
  ended: boolean;
  endingSummary?: string;
  ascension: AscensionState;
  fame: number;
  outcome: "ongoing" | "dead" | "ascended" | "completed";
  phase?: RunPhase;
  bufferSize?: number;
  revealedAge?: number;
  revealedCount?: number;
}

export interface PublicWorldOption {
  id: WorldId;
  name: string;
  intro: string;
  storyPackCount?: number;
  playable?: boolean;
}

export interface PublicDifficultyOption {
  id: string;
  name: string;
  description: string;
}

export interface RunState {
  runId: string;
  worldId: WorldId;
  difficultyId: string;
  age: number;
  ageStage: AgeThreshold;
  personaPrompt: string;
  stats: Stats;
  cards: BackgroundCard[];
  items: ItemInstance[];
  history: YearEvent[];
  timelineChunk?: TimelineEntry[];
  nextMilestoneChoice?: MilestoneChoice;
  ended: boolean;
  endingSummary?: string;
  ascension: AscensionState;
  fame: number;
  outcome: "ongoing" | "dead" | "ascended" | "completed";
  deathCause?: string;
  phase?: RunPhase;
  bufferSize?: number;
  revealedAge?: number;
  revealedCount?: number;
}

export interface StartRunResponse {
  run: PublicRunState;
  timelineChunk: PublicTimelineEntry[];
  turns?: TurnRecord[];
}

export interface StepRunResponse {
  run: PublicRunState;
  timelineChunk: PublicTimelineEntry[];
  turns?: TurnRecord[];
}

export interface SaveSlotSummary {
  id: string;
  title: string;
  worldId: WorldId;
  storyPackId?: string;
  storyPackName?: string;
  age: number;
  ended: boolean;
  updatedAt: number;
  kind: "manual" | "decision";
}

export interface CurrentGameRunResponse {
  run: PublicRunState | null;
  timeline: PublicTimelineEntry[];
  turns?: TurnRecord[];
  environmentReady: boolean;
}

export interface CreateSaveResponse {
  save: SaveSlotSummary;
  recoveryCode: string;
}

export type ModelUsageOperation =
  | "narrative"
  | "summary"
  | "continuation"
  | "director"
  | "planning"
  | "observation"
  | "settlement"
  | "continuity"
  | "curation"
  | "horizon"
  | "review"
  | "render"
  | "origin"
  | "background"
  | "scene"
  | "choice"
  | "decision"
  | "ending";

export type ModelUsageTransport = "chat" | "responses";

export interface ModelUsageTotals {
  requestCount: number;
  successCount: number;
  failureCount: number;
  cacheHitCount: number;
  providerCacheReportedCount: number;
  cachedInputTokens: number;
  uncachedInputTokens: number;
  reportedUsageCount: number;
  unreportedUsageCount: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  durationMs: number;
}

/**
 * Session-local aggregate of provider-reported usage. It intentionally excludes
 * credentials, prompts, generated text, provider balance, and price estimates.
 */
export interface ModelUsageEntry extends ModelUsageTotals {
  runId?: string;
  worldId?: string;
  model: string;
  transport: ModelUsageTransport;
  operation: ModelUsageOperation;
  updatedAt: number;
}

export interface ModelUsageSummary {
  updatedAt: number | null;
  totals: ModelUsageTotals;
  entries: ModelUsageEntry[];
}

export interface ProviderConfig {
  provider: "openai-compatible";
  baseUrl: string;
  model: string;
  apiPath: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  reasoningEffort?: "minimal" | "low" | "medium" | "high";
  directorMode?: DirectorMode;
}

export interface ProviderLimits {
  temperature: { min: number; max: number };
  maxTokens: { min: number; max: number; note: string };
  timeoutMs: { min: number; max: number };
  apiPathOptions: string[];
}

export interface RuntimeConfig {
  runtimeMode: "cloud" | "local";
  cloud: ProviderConfig;
}

export interface AdminConfigPayload {
  runtime: RuntimeConfig;
}

export interface ContentBundle {
  worlds: WorldConfig[];
  cards: BackgroundCard[];
  difficulties: DifficultyConfig[];
  promptPack: Record<string, string>;
  gameplayTuning?: GameplayTuning;
}

export interface GameEnvConfigRequest {
  clientId: string;
  runtimeMode: "cloud" | "local";
  localApiKey?: string;
  localProviderConfig?: ProviderConfig;
}

export interface GameEnvConfigResponse {
  clientId: string;
  runtimeMode: "cloud" | "local";
  hasLocalApiKey: boolean;
  effectiveProvider: ProviderConfig;
  limits: ProviderLimits;
}

export interface AiMilestoneOptions {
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
