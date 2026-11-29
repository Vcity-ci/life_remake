import type { NarrativeWorldDefinition, WorldConfig } from "@reroll/shared";
import type { InternalRunState } from "../engine.js";
import { observeContinuousLife, generateEndingNarrative, generateNarrativeMemoryCuration, type NarrativeContext } from "../ai.js";
import { buildNarrativePromptPlan } from "../narrative.js";
import { buildNarrativeStoryHistory } from "./story-history.js";
import { formatNarrativeDialogue, formatNarrativeExperience } from "../narrative-memory.js";
import { synchronizeNarrativeAssetBatch } from "./runtime.js";
import { currentLifeAct } from "./life-restart.js";
import { prepareLifeActCuration, applyNarrativeMemoryCuration } from "./curator.js";
import { commitNarrativeActCanon } from "./commit.js";

export function continuousLifeHistory(run: InternalRunState): string {
  const history = buildNarrativeStoryHistory(run.narrative, run.turnRecords);
  return [history.summary?.text, ...history.episodes.map(episode =>
    formatNarrativeExperience(episode, formatNarrativeDialogue({ ...episode, narrative: episode.narrative ?? "" })))].filter(Boolean).join("\n\n");
}

export function endContinuousLife(run: InternalRunState, cause?: string): void {
  run.ended = true;
  run.outcome = cause ? "dead" : "completed";
  if (cause) run.deathCause = cause;
  run.story.closureState = "finished";
  run.story.mainlineCompleted = true;
  run.nextMilestoneChoice = undefined;
  run.pendingDynamicScene = undefined;
  run.pendingDirectedDecisionPolicy = undefined;
  run.pendingDirectedDecisionEffects = undefined;
  run.survivalCrisis = undefined;
  run.narrative.activeScene = undefined;
}

/** A source is observed once, after prose and settlement are durable. */
export async function finishContinuousLife(
  run: InternalRunState, world: WorldConfig, definition: NarrativeWorldDefinition, context: NarrativeContext,
  checkpoint: () => Promise<void>
): Promise<void> {
  const pending = run.pendingLifeFinalization;
  if (!pending || run.survivalCrisis || run.nextMilestoneChoice || run.choiceExecution) return;
  if (!pending.observation) {
    pending.observation = await observeContinuousLife(run, world, pending.sourceEventId, continuousLifeHistory(run), context);
    await checkpoint();
  }
  const observation = pending.observation;
  if (observation.decision === "goal_completed" && run.storyPackSnapshot?.version === 5) {
    const act = currentLifeAct(run)!;
    const index = run.storyPackSnapshot.acts.findIndex(item => item.id === act.id);
    const next = run.storyPackSnapshot.acts[index + 1];
    if (next) {
      if (!run.narrative.memoryDigests.some(digest => digest.scope === "act" && digest.scopeId === act.id)) {
        const work = prepareLifeActCuration(run, act.id);
        const result = await generateNarrativeMemoryCuration(context, run, world, work);
        if (!applyNarrativeMemoryCuration(run, work, result)) throw new Error("life_act_summary_commit_invalid");
        await checkpoint();
      }
      commitNarrativeActCanon(run, { actId: act.id, sourceEventId: pending.sourceEventId, resolvedAge: run.age });
      run.narrative.lifeActId = next.id;
      run.narrative.sceneClock.mode = pending.nextClock;
      run.pendingLifeFinalization = undefined;
      await checkpoint();
      return;
    }
  }
  if (observation.decision === "goal_completed" && !run.goalCompletion) {
    run.goalCompletion = { sourceEventId: pending.sourceEventId, age: run.age, evidence: observation.evidence, continued: false };
    await checkpoint();
  }
  if (observation.decision === "dead") endContinuousLife(run, observation.deathCause!);
  if (run.ended || run.goalCompletion && !run.goalCompletion.summary) {
    await synchronizeNarrativeAssetBatch(run, world, context, "life-end:" + pending.sourceEventId, [], true);
    await checkpoint();
    await renderContinuousLifeEnding(run, world, definition, context);
    await checkpoint();
  }
  run.narrative.sceneClock.mode = pending.nextClock;
  run.pendingLifeFinalization = undefined;
}

export async function renderContinuousLifeEnding(run: InternalRunState, world: WorldConfig, definition: NarrativeWorldDefinition, context: NarrativeContext): Promise<void> {
  const ctx = { ...context, conversation: undefined, narrativePlan: buildNarrativePromptPlan(run, definition, null, "ending") };
  const summary = await generateEndingNarrative(run, world, ctx);
  if (run.ended) run.endingSummary = summary;
  else if (run.goalCompletion) run.goalCompletion.summary = summary;
}
