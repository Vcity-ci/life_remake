import { randomUUID } from "node:crypto";
import { continuityDetailIds, retireNarrativeAssets } from "./asset-scope.js";
import { prepareChoiceCheck, canOpenChoiceSurvival } from "../choice-check.js";
import type { NarrativeAgentAttemptRecord, NarrativeAttributePolicy, NarrativeActObservation, NarrativeDecisionBrief, NarrativeStoryPackSnapshot, NarrativeWorldDefinition, PublicMilestoneChoice, StatKey, WorldConfig } from "@reroll/shared";
import {
  generateDynamicNarrativeScene,
  settleDynamicNarrativeScene,
  generateDirectedDecisionSettlement,
  generateEndingNarrative,
  generateNarrativeTurnPlan,
  renderDirectedDecisionNarrative,
  synchronizeNarrativeContinuity,
  synchronizePresetEventAssets,
  buildNarrativeContinuityWriteSet,
  hasNarrativeContinuityWork,
  narrativeContinuityWritableSet,
  type DynamicNarrativeSceneInput,
  type DynamicNarrativeSceneResult,
  type DirectedDecisionNarrativeOutcome,
  type NarrativeContext
} from "../ai.js";
import { applyNarrativeFactUpdates, applyNarrativeRelationshipUpdates, resolveAgeStageByWorld, resolveNarrativeStatLabels, type InternalRunState } from "../engine.js";
import { buildNarrativePromptPlan, narrativeCurrentProtagonist, narrativeDefaultAssetFocusIds, type NarrativePromptPlan } from "../narrative.js";
import { resolveNarrativeTurnTime, type NarrativeTurnTime, type NarrativeTurnEnvelope, type NarrativeTurnPlan } from "./turn.js";
import { narrativeProtagonistAnchor, registerNarrativeParticipants } from "../narrative-characters.js";
import type { NarrativeRoundHandoff } from "./handoff.js";
import { narrativeActFacts, narrativeContinuityFacts, prepareNarrativeFactUpdates } from "../narrative-continuity.js";
import { applyNarrativeIdentityMerges, canonicalizeNarrativeReferences } from "../narrative-identities.js";
import { acknowledgeNarrativeAssetBatch, narrativeAssetBatchReady, stageNarrativeAssetRound, preparePresetGroupAssetBatch } from "./asset-buffer.js";
import { applyNarrativeAssetActivity, applyNarrativeAssetUpdates, commitNarrativeAssets } from "../narrative-assets.js";
import { formatNarrativeDialogue, formatNarrativeExperience } from "../narrative-memory.js";
import { committedNarrativeSequence } from "./history.js";
import { currentEventFlowStep, eventFlowRenderInput, eventFlowResult, bindEventFlowText, eventWritingRoleIds, referencedEventRoles } from "./event-flow.js";
import { usesPresetEventAssets, applyEventAssetChanges } from "./event-assets.js";
import { resolveNarrativeLifeGrowthStat, resolveNarrativeLifeGrowthAction } from "./life.js";
import { isLifeRestart, isContinuousLife } from "./life-restart.js";

export interface NarrativeAgentTurnInput {
  run: InternalRunState;
  world: WorldConfig;
  narrativeWorld: NarrativeWorldDefinition;
  context: NarrativeContext;
  envelope: NarrativeTurnEnvelope;
  buildRenderInput: (plan: NarrativeTurnPlan, promptPlan: NarrativePromptPlan) => Omit<DynamicNarrativeSceneInput, "plan" | "sceneAge" | "backgroundAgeRange">;
  onProgress?: (stage: "settling" | "rendering" | "syncing") => Promise<void> | void;
  checkpoint?: () => Promise<void>;
}

export interface NarrativeAgentTurnResult {
  time: NarrativeTurnTime;
  attemptId: string;
  plan: NarrativeTurnPlan;
  scene: DynamicNarrativeSceneResult;
  worldCardIds: string[];
  eventWorldCards: NonNullable<NarrativePromptPlan["eventWorldCards"]>;
  lifeGrowth?: { stat: StatKey; action: string };
  aftermath?: { text: string; roleIds: string[] };
}

interface NarrativeTurnBrief {
  id: string;
  plan: NarrativeTurnPlan;
  promptPlan: NarrativePromptPlan;
  worldCardIds: string[];
  handoff: NarrativeRoundHandoff;
}

function createNarrativeTurnBrief(
  attemptId: string,
  plan: NarrativeTurnPlan,
  promptPlan: NarrativePromptPlan,
  sourceEventId: string,
  run: InternalRunState
): NarrativeTurnBrief {
  return {
    id: `${attemptId}:brief`,
    handoff: { sourceEventId, characters: [] },
    plan,
    promptPlan,
    worldCardIds: Array.from(new Set([
      ...(promptPlan.activeWorldCardSources ?? []).map(entry => entry.id),
      ...(promptPlan.eventWorldCards ?? []).map(entry => entry.id)
    ]))
  };
}

function appendAttempt(
  run: InternalRunState,
  input: Omit<NarrativeAgentAttemptRecord, "id" | "createdAt" | "contextFragmentIds"> & { contextFragmentIds?: string[] }
): void {
  const record: NarrativeAgentAttemptRecord = {
    ...input,
    id: `${input.attemptId}:${input.stage}`,
    contextFragmentIds: input.contextFragmentIds ?? [],
    createdAt: Date.now()
  };
  run.narrative.agentAttempts = [...run.narrative.agentAttempts.filter((entry) => entry.id !== record.id), record].slice(-48);
}

function contextFragmentIds(ctx: NarrativeContext): string[] {
  return ctx.lastContextManifest?.fragments.map((fragment) => fragment.id) ?? [];
}

export async function runNarrativeAgentTurn(input: NarrativeAgentTurnInput): Promise<NarrativeAgentTurnResult> {
  const { run, world, narrativeWorld, context, envelope } = input;
  const attemptId = `attempt:${randomUUID()}`;
  appendAttempt(run, {
    callId: envelope.callId,
    attemptId,
    task: "dynamic",
    source: envelope.source,
    stage: "prepare",
    actId: envelope.act.id,
    digestRevision: run.narrative.memoryRevision
  });

  const backgroundOnly = envelope.capabilities.length === 1 && envelope.capabilities[0] === "background";
  const worldCardCandidates = context.narrativePlan?.activeWorldCardSources;
  const time = resolveNarrativeTurnTime(envelope);
  const flowStep = backgroundOnly ? undefined : currentEventFlowStep(run);
  const atSceneAge = { ...run, age: time.sceneAge, ageStage: resolveAgeStageByWorld(world, time.sceneAge) };
  if (context.narrativePlan) context.narrativePlan.protagonist = narrativeCurrentProtagonist(atSceneAge, narrativeWorld);
  const choiceCheck = flowStep
    ? flowStep.event.kind === "choice" ? prepareChoiceCheck(atSceneAge, narrativeWorld, flowStep.event.check) : undefined
    : !isContinuousLife(run) && envelope.capabilities.includes("scene") ? prepareChoiceCheck(atSceneAge, narrativeWorld) : undefined;
  let plan = await generateNarrativeTurnPlan(run, world, { ...envelope, sceneAge: time.sceneAge }, context);
  appendAttempt(run, {
    callId: envelope.callId,
    attemptId,
    task: "planning",
    source: envelope.source,
    stage: "plan",
    actId: envelope.act.id,
    horizonRevision: run.narrative.horizonPlan?.revision,
    digestRevision: run.narrative.memoryRevision,
    contextFragmentIds: contextFragmentIds(context)
  });

  const renderTask = plan.turnKind === "background" ? "background" : "rendering";
  const preparation = envelope.preparation;
  const focus = renderTask === "background" ? preparation?.aftermathFocus : undefined;
  const aftermath = focus && run.narrative.eventFlow ? {
    text: bindEventFlowText(focus.text, run.narrative.eventFlow.bindings), roleIds: referencedEventRoles([focus.text])
  } : undefined;
  const narrativeAge = plan.turnKind === "background" ? time.backgroundAgeRange.toAge : time.sceneAge;
  const protagonistAtNarrativeAge = { ...run, age: narrativeAge, ageStage: resolveAgeStageByWorld(world, narrativeAge) };
  const promptPlan = buildNarrativePromptPlan(protagonistAtNarrativeAge, narrativeWorld, null, renderTask, {
    backgroundAllowed: plan.turnKind === "background",
    worldCardCandidates: backgroundOnly ? undefined : worldCardCandidates,
    eventWorldCardRefs: flowStep?.event.worldCardRefs,
    characterRoleIds: renderTask === "background" ? aftermath?.roleIds ?? [] : flowStep ? eventWritingRoleIds(run, flowStep) : undefined
  });
  if (!promptPlan) throw new Error("narrative_agent_prompt_plan_missing");
  const sourceEventId = plan.turnKind === "background"
    ? `background:${time.backgroundAgeRange.fromAge}:${time.backgroundAgeRange.toAge}:${run.history.length + time.backgroundAgeRange.toAge - time.backgroundAgeRange.fromAge + 1}`
    : `dynamic:${envelope.act.id}:${time.sceneAge}:${run.history.length + 1}`;
  const brief = createNarrativeTurnBrief(attemptId, plan, promptPlan, sourceEventId, run);
  context.narrativePlan = brief.promptPlan;
  await input.onProgress?.("rendering");
  const daily = !isContinuousLife(run) && (isLifeRestart(run) || plan.turnKind === "background" &&
    !(envelope.preparation?.mode === "life_interval" && envelope.preparation.lifePurpose === "aftermath"));
  const lifeGrowthStat = daily ? resolveNarrativeLifeGrowthStat(run, time.backgroundAgeRange) : undefined;
  const lifeGrowthAction = lifeGrowthStat ? resolveNarrativeLifeGrowthAction(run, time.backgroundAgeRange, lifeGrowthStat,
    narrativeWorld.progression?.lifeGrowthActions) : undefined;
  const renderInput = { ...input.buildRenderInput(brief.plan, brief.promptPlan), ...time, choiceCheck, lifeRestart: isLifeRestart(run),
    continuousLife: isContinuousLife(run), checkDifficulties: narrativeWorld.progression?.choiceDifficulties, goalCompletion: run.goalCompletion,
    lifeGrowthStat, lifeGrowthAction,
    preparation: aftermath && focus ? { ...preparation!, aftermathFocus: { ...focus, text: aftermath.text } } : preparation,
    flowEvent: flowStep ? eventFlowRenderInput(run, flowStep) : undefined,
    handoff: brief.handoff, protagonistAnchor: narrativeProtagonistAnchor(run), plan: brief.plan };
  const cached = isLifeRestart(run) ? run.pendingLifeTurn : undefined;
  if (cached && (cached.actId !== envelope.act.id || cached.age !== run.age)) throw new Error("pending_life_turn_source_invalid");
  let scene = cached ? structuredClone(cached.scene) : await generateDynamicNarrativeScene(run, world, renderInput, context);
  if (isLifeRestart(run)) {
    plan = { ...plan, turnKind: scene.turnKind, presentation: scene.turnKind === "background" ? "summary" : "scene" };
    if (scene.turnKind === "background") scene.handoff!.sourceEventId =
      `background:${time.backgroundAgeRange.fromAge}:${time.backgroundAgeRange.toAge}:${run.history.length + time.backgroundAgeRange.toAge - time.backgroundAgeRange.fromAge + 1}`;
    run.pendingLifeTurn = { actId: envelope.act.id, age: run.age, scene: structuredClone(scene) };
    await input.checkpoint?.();
  }
  if (flowStep) scene.flowSource = { flowId: flowStep.flow.id, eventIndex: flowStep.eventIndex,
    nodeId: flowStep.event.id, outcome: flowStep.event.kind === "choice" || flowStep.event.kind === "decision" ? "pending"
      : flowStep.event.kind === "settlement" ? "settlement:" + scene.resolutionId : "experience" };
  appendAttempt(run, {
    callId: envelope.callId,
    attemptId,
    task: renderTask,
    source: plan.turnKind,
    stage: "render",
    actId: envelope.act.id,
    routeId: scene.patternIds[0],
    factionId: scene.forceIds[0],
    horizonRevision: run.narrative.horizonPlan?.revision,
    digestRevision: run.narrative.memoryRevision,
    briefId: brief.id,
    worldCardIds: brief.worldCardIds,
    contextFragmentIds: contextFragmentIds(context)
  });

  if (!scene.createsDecision) {
    await input.onProgress?.("settling");
    if (!scene.attributeEffects && !scene.backgroundAttributeEffects) scene = await settleDynamicNarrativeScene(run, world, renderInput, scene, context);
    if (isLifeRestart(run)) {
      run.pendingLifeTurn!.scene = structuredClone(scene);
      await input.checkpoint?.();
    }
  }
  // Annual survival may shorten a background interval before its assets can be registered.
  if (scene.turnKind === "background") return { attemptId, plan, scene, time, worldCardIds: brief.worldCardIds, eventWorldCards: promptPlan.eventWorldCards ?? [],
    lifeGrowth: lifeGrowthStat && lifeGrowthAction ? { stat: lifeGrowthStat, action: lifeGrowthAction } : undefined, aftermath };
  const synchronized = await synchronizeNarrativeAgentScene({ ...input, scene, plan, promptPlan, callId: envelope.callId, age: time.sceneAge, deferSync: true });
  scene = synchronized.scene;
  // The caller first commits prose, settlement and source before maintenance.
  const batchResult = { status: "skipped" as const };
  scene = canonicalizeNarrativeReferences(run.narrative, scene);
  const continuityStatus = batchResult.status;
  appendAttempt(run, {
    callId: envelope.callId,
    attemptId,
    task: "continuity",
    source: plan.turnKind,
    stage: "sync",
    actId: envelope.act.id,
    routeId: scene.patternIds[0],
    factionId: scene.forceIds[0],
    horizonRevision: run.narrative.horizonPlan?.revision,
    digestRevision: run.narrative.memoryRevision,
    briefId: brief.id,
    worldCardIds: brief.worldCardIds,
    continuityStatus,
    contextFragmentIds: contextFragmentIds(context)
  });
  return { attemptId, plan, scene, time, worldCardIds: brief.worldCardIds, eventWorldCards: promptPlan.eventWorldCards ?? [] };
}

export async function synchronizeNarrativeAgentScene(input: {
  run: InternalRunState; world: WorldConfig; narrativeWorld: NarrativeWorldDefinition;
  context: NarrativeContext; scene: DynamicNarrativeSceneResult; plan: NarrativeTurnPlan;
  promptPlan: NarrativePromptPlan; callId: string;
  age?: number;
  ageFrom?: number;
  deferSync?: boolean;
  onProgress?: NarrativeAgentTurnInput["onProgress"];
}) {
  const { run, world, narrativeWorld, context, plan, promptPlan, callId } = input;
  let scene = input.scene;
  const writeSet = narrativeContinuityWritableSet(run, promptPlan);
  scene.assetUpdates = stageNarrativeAssetRound(run, {
    sourceEventId: scene.handoff!.sourceEventId, source: plan.turnKind,
    age: input.age ?? run.age,
    ageFrom: input.ageFrom, actId: run.narrative.actRuntime?.actId,
    subject: plan.turnKind === "background" ? "日常生活" : "当年经历",
    narrative: scene.narrative
  }, { ...scene, pendingChoice: scene.createsDecision }, { age: input.age ?? run.age });
  if (!usesPresetEventAssets(run) && !input.deferSync && narrativeAssetBatchReady(run.narrative)) await input.onProgress?.("syncing");
  const batchResult = input.deferSync || scene.createsDecision ? { status: "skipped" as const } : await synchronizeNarrativeAssetBatch(run, world, context, callId, narrativeWorld.socialForces);
  scene = canonicalizeNarrativeReferences(run.narrative, scene);
  return { scene, writeSet, continuityStatus: batchResult.status };
}

export async function synchronizeNarrativeAssetBatch(
  run: InternalRunState, world: WorldConfig, context: NarrativeContext, callId: string,
  socialForces: DynamicNarrativeSceneInput["socialForces"]= [], flush = false,
  completedGroupSourceId?: string
): Promise<{ status: NarrativeAgentAttemptRecord["continuityStatus"] }> {
  // Preset flows maintain only at a completed group's durable boundary. Old
  // periodic/choice/ending callers cannot bypass this by setting flush.
  if (usesPresetEventAssets(run) && !completedGroupSourceId) return { status: "skipped" };
  if (usesPresetEventAssets(run) && (!run.pendingActFinalization?.eventFlow ||
      run.pendingActFinalization.sourceEventId !== completedGroupSourceId ||
      !run.narrative.eventFlow?.completed.some(entry => entry.sourceEventId === completedGroupSourceId))) {
    throw new Error("event_asset_group_boundary_invalid");
  }
  if (usesPresetEventAssets(run)) {
    if (run.narrative.assetStateThrough?.sourceEventId === completedGroupSourceId) return { status: "skipped" };
    try { preparePresetGroupAssetBatch(run); }
    catch (error) {
      console.error("[game-flow:continuity]", { runId: run.runId, callId, sourceEventId: completedGroupSourceId }, error);
      return { status: "failed" };
    }
  }
  if (!narrativeAssetBatchReady(run.narrative, flush)) return { status: "skipped" };
  const batch = structuredClone(run.narrative.assetBuffer!);
  const attempts = context.continuityAttempts ??= new Set<string>();
  const batchKey = run.runId + ":" + batch.rounds.map((round) => round.sourceEventId).join("|");
  if (attempts.has(batchKey)) return { status: "skipped" };
  attempts.add(batchKey);
  try {
    if (usesPresetEventAssets(run)) {
      const changes = await synchronizePresetEventAssets(run, world, batch, context);
      const changed = applyEventAssetChanges(run, batch, changes);
      const last = batch.rounds.at(-1)!;
      run.narrative.assetStateThrough = { sourceEventId: last.sourceEventId, age: last.age, flowId: last.flowId };
      acknowledgeNarrativeAssetBatch(run.narrative, batch.rounds.map((round) => round.sourceEventId));
      return { status: changed ? "requested_changed" : "requested_empty" };
    }
    const detailIds = continuityDetailIds(run);
    const writeSet = {
      factIds: narrativeContinuityFacts(run.story.factLedger?.facts ?? [], run.narrative.actRuntime?.actId,
        batch.rounds.flatMap((round) => round.relatedIds ?? [])).map((fact) => fact.id),
      characterIds: run.narrative.dynamicCharacters.map((entry) => entry.id),
      locationIds: run.narrative.assets?.locations.map((entry) => entry.id) ?? [],
      abilityIds: run.narrative.assets?.abilities.map((entry) => entry.id) ?? []
    };
    const changes = await synchronizeNarrativeContinuity(run, world, {
      callId, source: batch.rounds.at(-1)!.source, subject: "本批实际对话",
      narrative: batch.rounds.map((round) => `【${round.sourceEventId}】\n${formatNarrativeExperience(round, round.narrative)}`).join("\n\n"),
      eventSources: batch.rounds.map((round) => ({ sourceEventId: round.sourceEventId, age: round.age, actId: round.actId })),
      writeSet, focusIds: detailIds,
      continuityRequired: true, socialForces,
      handoff: { sourceEventId: batch.rounds.at(-1)!.sourceEventId, characters: [] }
    }, { ...context, conversation: undefined, narrativePlan: undefined });
    const status = applyNarrativeAssetBatch(run, batch, changes);
    return { status };
  } catch (error) {
    console.error("[game-flow:continuity]", { runId: run.runId, callId, sourceEventIds: batch.rounds.map((round) => round.sourceEventId) }, error);
    return { status: "failed" };
  }
}

/** Validate/apply the complete delta on a private copy before publishing any mutation. */
export function applyNarrativeAssetBatch(
  run: InternalRunState, batch: NonNullable<InternalRunState["narrative"]["assetBuffer"]>,
  changes: Awaited<ReturnType<typeof synchronizeNarrativeContinuity>>
): "requested_changed" | "requested_empty" {
  const draft = structuredClone(run);
  applyNarrativeIdentityMerges(draft, changes.identityMerges);
  const canonical = canonicalizeNarrativeReferences(draft.narrative, changes);
  const last = batch.rounds.at(-1)!;
  canonical.factUpdates = prepareNarrativeFactUpdates(run.runId, last.sourceEventId, canonical.factUpdates);
  const when = { age: last.age };
  if (isLifeRestart(run)) {
    registerNarrativeParticipants(draft, changes.participants, last.sourceEventId);
    commitNarrativeAssets(draft.narrative, applyNarrativeAssetUpdates(draft.narrative.assets, changes.assetUpdates, when), when);
    applyNarrativeRelationshipUpdates(draft, changes.relationshipUpdates, [], when);
    retireNarrativeAssets(draft, changes.retirements);
    acknowledgeNarrativeAssetBatch(draft.narrative, batch.rounds.map(entry => entry.sourceEventId));
    for (const key of ["assets", "dynamicCharacters", "activeCharacterIds", "assetBuffer"] as const) {
      Object.assign(run.narrative, { [key]: draft.narrative[key] });
    }
    return changes.participants?.length || changes.assetUpdates?.locations.length || changes.assetUpdates?.abilities.length ||
      changes.relationshipUpdates?.length || changes.retirements?.length ? "requested_changed" : "requested_empty";
  }
  commitNarrativeAssets(draft.narrative, applyNarrativeAssetUpdates(draft.narrative.assets, canonical.assetUpdates, when), when);
  const factIds = applyNarrativeFactUpdates(draft, canonical.factUpdates, { sourceEventId: last.sourceEventId, actId: last.actId ?? draft.narrative.actRuntime?.actId });
  applyNarrativeRelationshipUpdates(draft, canonical.relationshipUpdates, [], when);
  retireNarrativeAssets(draft, canonical.retirements);
  acknowledgeNarrativeAssetBatch(draft.narrative, batch.rounds.map((entry) => entry.sourceEventId));
  for (const key of ["narrative", "story", "pendingDynamicScene", "choiceExecution", "nextMilestoneChoice"] as const) Object.assign(run, { [key]: draft[key] });
  return canonical.assetUpdates?.locations.length || canonical.assetUpdates?.abilities.length || changes.identityMerges?.length || canonical.retirements?.length || canonical.relationshipUpdates?.length || factIds.length
    ? "requested_changed" : "requested_empty";
}

export function commitNarrativeAgentTurn(run: InternalRunState, attemptId: string, episodeId: string): void {
  const previous = [...run.narrative.agentAttempts].reverse().find((entry) => entry.attemptId === attemptId);
  if (!previous) return;
  appendAttempt(run, {
    callId: previous.callId,
    attemptId,
    task: previous.task,
    source: previous.source,
    stage: "commit",
    actId: previous.actId,
    routeId: previous.routeId,
    factionId: previous.factionId,
    horizonRevision: previous.horizonRevision,
    digestRevision: previous.digestRevision,
    briefId: previous.briefId,
    focusIds: previous.focusIds,
    worldCardIds: previous.worldCardIds,
    episodeId
  });
  const sequence = committedNarrativeSequence(run.narrative);
  const cardRefs = run.narrative.agentAttempts
    .filter((entry) => entry.attemptId === attemptId && (entry.stage === "render" || entry.stage === "review"))
    .flatMap((entry) => entry.contextFragmentIds ?? [])
    .filter((id) => id.startsWith("recall:world-card:"));
  if (cardRefs.length) {
    const byId = new Map((run.narrative.worldCardActivations ?? []).map((state) => [state.cardId, state]));
    for (const ref of new Set(cardRefs)) {
      const [cardId, stickyRaw, cooldownRaw, activationKind] = ref.slice("recall:world-card:".length).split("|");
      if (!cardId) continue;
      // Sticky continuation is consumption of an existing activation, not a
      // fresh activation. Persisting it again would make sticky self-renewing
      // and prevent cooldown from ever beginning.
      if (activationKind === "sticky") continue;
      const sticky = Math.max(0, Math.min(8, Math.trunc(Number(stickyRaw) || 0)));
      const cooldown = Math.max(0, Math.min(16, Math.trunc(Number(cooldownRaw) || 0)));
      byId.set(cardId, {
        cardId,
        lastActivatedSequence: sequence,
        stickyUntilSequence: sequence + sticky,
        cooldownUntilSequence: sequence + sticky + cooldown
      });
    }
    // The set is bounded by the active world's authored cards. Keeping every
    // card state avoids silently dropping lifecycle data in larger community
    // world packs.
    run.narrative.worldCardActivations = Array.from(byId.values());
  }
}

export function invalidateNarrativeHorizon(run: InternalRunState): void {
  if (run.narrative.horizonPlan) run.narrative.horizonPlan.status = "stale";
}

export async function runNarrativeAgentDecision(input: {
  run: InternalRunState;
  world: WorldConfig;
  narrativeWorld: NarrativeWorldDefinition;
  context: NarrativeContext;
  callId: string;
  choice?: PublicMilestoneChoice;
  decision: { decision: string; label: string; description: string; abilityRefs?: string[]; locationDirective?: import("@reroll/shared").MilestoneChoice["options"][number]["locationDirective"]; decisionBrief?: NarrativeDecisionBrief; attributePolicy: NarrativeAttributePolicy };
  onProgress?: (stage: "settling" | "rendering" | "syncing") => Promise<void> | void;
  onRendered?: (outcome: Omit<DirectedDecisionNarrativeOutcome, "effects">) => Promise<void> | void;
  onSettled?: () => Promise<void> | void;
}): Promise<{ attemptId: string; outcome: DirectedDecisionNarrativeOutcome }> {
  const execution = input.run.choiceExecution;
  const attemptId = execution?.attemptId ?? `attempt:${randomUUID()}`;
  if (execution) execution.attemptId = attemptId;
  const flowStep = currentEventFlowStep(input.run);
  const resolvedChoice = execution?.mode === "direct" ? execution.optionId : execution?.roll?.decision;
  const selectedResult = flowStep && resolvedChoice ? eventFlowResult(input.run, execution?.mode === "direct"
    ? "decision:" + resolvedChoice : resolvedChoice + ":" + (execution?.roll?.success ? "success" : "failure")) : undefined;
  input.context.narrativePlan = buildNarrativePromptPlan(input.run, input.narrativeWorld, null, "decision", {
    factionIds: input.run.pendingDynamicScene?.forceIds, patternIds: input.run.pendingDynamicScene?.patternIds,
    focusIds: [...(input.decision.abilityRefs ?? []), ...(input.decision.locationDirective?.locationRef ? [input.decision.locationDirective.locationRef] : [])],
    characterRoleIds: flowStep && resolvedChoice && selectedResult ? eventWritingRoleIds(input.run, flowStep,
      { optionId: resolvedChoice, result: selectedResult.result }) : undefined
  });
  const briefId = `${attemptId}:brief`;
  const briefFocusIds = Array.from(new Set([
    ...(input.context.narrativePlan?.recall?.facts.map((entry) => entry.id) ?? []),
    ...(input.context.narrativePlan?.recall?.characters.map((entry) => entry.id) ?? []),
    ...(input.context.narrativePlan?.recall?.assetSources?.map((entry) => entry.id) ?? [])
  ]));
  const briefWorldCardIds = Array.from(new Set([
    ...(input.context.narrativePlan?.activeWorldCardSources ?? []).map(entry => entry.id),
    ...(input.context.narrativePlan?.eventWorldCards ?? []).map(entry => entry.id)
  ]));
  appendAttempt(input.run, {
    callId: input.callId,
    attemptId,
    task: "decision",
    source: "decision",
    stage: "prepare",
    actId: input.run.narrative.actRuntime?.actId,
    horizonRevision: input.run.narrative.horizonPlan?.revision,
    digestRevision: input.run.narrative.memoryRevision,
    briefId,
    focusIds: briefFocusIds,
    worldCardIds: briefWorldCardIds
  });
  await input.onProgress?.("rendering");
  const check = input.run.nextMilestoneChoice?.check;
  const rendered = execution?.rendered ?? await renderDirectedDecisionNarrative(input.run, input.world, {
    ...input.decision, check, roll: execution?.roll,
    eventResult: selectedResult ? bindEventFlowText(selectedResult.result, input.run.narrative.eventFlow!.bindings) : undefined,
    attributeRewards: selectedResult?.attributeRewards,
    allowSurvival: Boolean(!selectedResult?.ending && check && execution?.roll && canOpenChoiceSurvival(check, execution.roll)),
    socialForces: input.narrativeWorld.socialForces
  }, input.context);
  if (execution) execution.rendered = rendered;
  await input.onRendered?.(rendered);
  appendAttempt(input.run, {
    callId: input.callId, attemptId, task: "decision", source: "decision", stage: "render",
    actId: input.run.narrative.actRuntime?.actId,
    briefId, focusIds: briefFocusIds, worldCardIds: briefWorldCardIds,
    contextFragmentIds: contextFragmentIds(input.context)
  });
  const narrative = rendered.narrative;
  await input.onProgress?.("settling");
  const settlement = execution?.outcome ?? (selectedResult?.attributeRewards ? { effects: [] }
    : await generateDirectedDecisionSettlement(input.run, input.world, { ...input.decision, narrative }, input.context));
  const outcome: DirectedDecisionNarrativeOutcome = { ...rendered, ...settlement, narrative, assetActivity: rendered.assetActivity };
  if (execution) execution.outcome = outcome;
  await input.onSettled?.();
  return { attemptId, outcome };
}

/** Called only after the outcome's numeric settlement is applied. */
export async function finishNarrativeAgentDecision(input: {
  run: InternalRunState; world: WorldConfig; narrativeWorld: NarrativeWorldDefinition; context: NarrativeContext;
  callId: string; attemptId: string; choice?: PublicMilestoneChoice;
  decision: { label: string; description: string }; outcome: DirectedDecisionNarrativeOutcome;
  onAssetsSynced?: () => Promise<void> | void;
}): Promise<void> {
  const { run, outcome } = input;
  const runtime = input.run.narrative.actRuntime ?? (isContinuousLife(input.run) ? { actId: input.run.storyPackSnapshot!.id } : undefined);
  if (!runtime) throw new Error("decision_act_runtime_missing");
  if (!run.choiceExecution?.assetsSynced) {
    // A pending choice is never a separately completed experience in this batch.
    if (run.narrative.assetBuffer) run.narrative.assetBuffer.rounds = run.narrative.assetBuffer.rounds.filter((round) => round.sourceEventId !== run.pendingDynamicScene?.id);
    const record = run.turnRecords.find((record) => record.choice?.sceneId === input.choice?.sceneId && record.choice?.revision === input.choice?.revision);
    const sceneText = record?.narrative ?? "";
    outcome.assetUpdates = stageNarrativeAssetRound(run, {
      sourceEventId: outcome.handoff!.sourceEventId, source: "decision", age: run.age, actId: runtime.actId,
      subject: input.decision.label,
      narrative: formatNarrativeDialogue({ narrative: sceneText,
        choiceBackground: input.choice?.background === sceneText ? undefined : input.choice?.background,
        selectedAction: `${input.decision.label}：${input.decision.description}` }) +
        `\n行动结果${run.choiceExecution?.roll ? `（检定${run.choiceExecution.roll.success ? "成功" : "失败"}）` : ""}：${outcome.narrative}`
    }, outcome, { age: run.age });
    if (run.pendingDynamicScene) run.pendingDynamicScene.characterIds = Array.from(new Set([
      ...(run.pendingDynamicScene.characterIds ?? []), ...(outcome.handoff?.characters ?? []).map((entry) => entry.characterRef)
    ]));
    run.narrative.assets = applyNarrativeAssetActivity(run.narrative.assets, outcome.assetActivity, { age: run.age });
    // Full result and finalization source are committed by the caller first.
    if (run.choiceExecution) run.choiceExecution.assetsSynced = true;
    await input.onAssetsSynced?.();
  }
}

export async function runNarrativeAgentEnding(input: {
  run: InternalRunState;
  world: WorldConfig;
  context: NarrativeContext;
  callId: string;
  narrativeWorld?: NarrativeWorldDefinition | null;
}): Promise<{ attemptId: string; narrative: string }> {
  // Ending maintenance shares the caller's post-commit opportunity, not a second pre-render attempt.
  if (input.narrativeWorld) input.context.narrativePlan = buildNarrativePromptPlan(input.run, input.narrativeWorld, null, "ending");
  const attemptId = `attempt:${randomUUID()}`;
  appendAttempt(input.run, {
    callId: input.callId,
    attemptId,
    task: "ending",
    source: "ending",
    stage: "prepare",
    actId: input.run.narrative.actRuntime?.actId,
    horizonRevision: input.run.narrative.horizonPlan?.revision,
    digestRevision: input.run.narrative.memoryRevision
  });
  const narrative = await generateEndingNarrative(input.run, input.world, input.context);
  appendAttempt(input.run, {
    callId: input.callId,
    attemptId,
    task: "ending",
    source: "ending",
    stage: "render",
    actId: input.run.narrative.actRuntime?.actId,
    horizonRevision: input.run.narrative.horizonPlan?.revision,
    digestRevision: input.run.narrative.memoryRevision,
    contextFragmentIds: contextFragmentIds(input.context)
  });
  return { attemptId, narrative };
}
