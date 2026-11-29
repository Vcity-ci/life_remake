import fs from 'node:fs/promises';
import path from 'node:path';
import OpenAI from 'openai';
import { generateDynamicNarrativeScene, settleDynamicNarrativeScene } from '../apps/backend/src/ai.ts';
import { readContentBundle, loadNarrativeWorldDefinition, loadPromptPack } from '../apps/backend/src/content.ts';
import { resolveNarrativeExperience } from '../apps/backend/src/narrative-experience.ts';
import { loadNarrativeStoryPack } from '../apps/backend/src/story-packs.ts';
import { buildNarrativePromptPlan } from '../apps/backend/src/narrative.ts';
import { autoAdvanceToCheckpoint, dynamicBackgroundAttributePolicy, resolveNarrativeStatTiers, settleNarrativeInterval } from '../apps/backend/src/engine.ts';
import { resolveNarrativeLifeGrowthStat, resolveNarrativeLifeGrowthAction } from '../apps/backend/src/narrative/life.ts';
import { finishPendingNarrativeActEvent } from '../apps/backend/src/narrative/finalization.ts';
import { narrativeEventGroupProse } from '../apps/backend/src/narrative/observation.ts';

// Opt-in, limited-key replay. Only the output directory is written, never the source save.
const root = process.cwd();
const source = path.resolve(process.argv[2]);
const output = path.resolve(process.argv[3] ?? path.join(root, 'storage', `verification-group-life-${Date.now()}`));
await fs.mkdir(output, { recursive: true });
const original = JSON.parse(await fs.readFile(source, 'utf8'));
const run = structuredClone(original);
const pending = run.pendingActFinalization;
if (!pending?.eventFlow || run.choiceExecution || run.survivalCrisis) throw new Error('group_replay_not_ready');
const world = (await readContentBundle()).worlds.find(world => world.id === run.worldId);
const base = await loadNarrativeWorldDefinition(run.worldId);
const goalsOnlyReplay = process.argv.includes('--current-goals');
if (goalsOnlyReplay) {
  const current = await loadNarrativeStoryPack(base, run.storyPackSnapshot.id);
  const before = structuredClone(run.storyPackSnapshot.acts);
  for (const act of run.storyPackSnapshot.acts) {
    const updated = current.acts.find(entry => entry.id === act.id);
    act.objective = updated.objective;
    act.payoffMeaning = updated.payoffMeaning;
  }
  run.storyPackSnapshot.revision = current.revision;
  run.storyPackRevision = current.revision;
  const act = run.storyPackSnapshot.acts.find(entry => entry.id === pending.actId);
  run.narrative.actRuntime.outline.objective = act.objective;
  run.narrative.actRuntime.outline.closureMeaning = act.payoffMeaning;
  await fs.writeFile(path.join(output, 'goal-changes.json'), JSON.stringify({ before, after: run.storyPackSnapshot.acts }, null, 2));
}
const baseline = structuredClone(run);
const definition = resolveNarrativeExperience(base, run.storyPackSnapshot);
const promptPack = await loadPromptPack();
const apiKey = (await fs.readFile(path.join(root, 'Material/ak.txt'), 'utf8')).trim();
const providerConfig = { provider: 'openai-compatible', baseUrl: 'https://api.deepseek.com', model: 'deepseek-v4-flash',
  apiPath: '/chat/completions', temperature: .9, maxTokens: 18240, timeoutMs: 60000, reasoningEffort: 'minimal' };
let calls = 0;
const toolCounts = {};
const create = OpenAI.Chat.Completions.prototype.create;
OpenAI.Chat.Completions.prototype.create = async function(request, ...args) {
  const number = ++calls, start = Date.now();
  const response = await create.call(this, request, ...args).catch(async error => {
    await fs.writeFile(path.join(output, `model-${String(number).padStart(4, '0')}.json`), JSON.stringify({
      milliseconds: Date.now() - start, request, error: { name: error.name, status: error.status, code: error.code,
        message: String(error.message).replaceAll(apiKey, '[redacted]'), causeCode: error.cause?.code }
    }, null, 2));
    throw error;
  });
  for (const call of response.choices?.[0]?.message?.tool_calls ?? [])
    toolCounts[call.function.name] = (toolCounts[call.function.name] ?? 0) + 1;
  await fs.writeFile(path.join(output, `model-${String(number).padStart(4, '0')}.json`), JSON.stringify({ milliseconds: Date.now() - start, request, result: response }, null, 2));
  return response;
};
const context = (state, task) => ({ apiKey, providerConfig, promptPack,
  narrativePlan: buildNarrativePromptPlan(state, definition, null, task) });
const group = { actId: pending.actId, flowId: pending.eventFlow.flowId };
const prose = narrativeEventGroupProse(run, group);
await fs.writeFile(path.join(output, 'group-prose.txt'), prose);
// Repeat only the pending observation on this isolated clone; prose and rolls stay intact.
delete pending.observation;
let finalizationError;
try {
  await finishPendingNarrativeActEvent(run, world, definition, context(run, 'rendering'), async () => {
    await fs.writeFile(path.join(output, 'replayed-run.json'), JSON.stringify(run, null, 2));
  });
} catch (error) { finalizationError = error.message; }
await fs.writeFile(path.join(output, 'replayed-run.json'), JSON.stringify(run, null, 2));
const finalizationCalls = calls;
const observerCalls = toolCounts.observe_act_closure ?? 0;
await fs.writeFile(path.join(output, 'asset-state-changes.json'), JSON.stringify({
  before: { characters: original.narrative.dynamicCharacters, assets: original.narrative.assets, through: original.narrative.assetStateThrough },
  after: { characters: run.narrative.dynamicCharacters, assets: run.narrative.assets, through: run.narrative.assetStateThrough }
}, null, 2));
const act = definition.mainlineActs.find(act => act.id === group.actId);
const life = {};
for (const lifePurpose of ['daily', 'aftermath']) {
  const sample = structuredClone(baseline);
  // Keep this group's setting and actual history, but consume its successful
  // current-state maintenance, even if observation has already opened the next act.
  sample.narrative.dynamicCharacters = structuredClone(run.narrative.dynamicCharacters);
  sample.narrative.assets = structuredClone(run.narrative.assets);
  sample.narrative.assetStateThrough = structuredClone(run.narrative.assetStateThrough);
  const range = { fromAge: sample.age + 1, toAge: sample.age + 2 };
  const beforeStats = structuredClone(sample.stats);
  const lifeGrowthStat = lifePurpose === 'daily' ? resolveNarrativeLifeGrowthStat(sample, range) : undefined;
  const lifeGrowthAction = lifeGrowthStat && resolveNarrativeLifeGrowthAction(sample, range, lifeGrowthStat, definition.progression.lifeGrowthActions);
  const input = { act, presentation: 'summary', allowedTurnKinds: ['background'], lifeGrowthStat, lifeGrowthAction,
    sceneAge: range.toAge, backgroundAgeRange: range, socialForces: [], storyPatterns: [], knownCharacters: [],
    statTiers: resolveNarrativeStatTiers(sample.stats), backgroundAttributePolicy: dynamicBackgroundAttributePolicy(sample),
    preparation: { mode: 'life_interval', lifePurpose, lifeRange: { fromAge: sample.age, throughAge: range.toAge }, deficits: [] }
  };
  const ctx = context(sample, 'background');
  const result = await generateDynamicNarrativeScene(sample, world, input, ctx);
  const settled = await settleDynamicNarrativeScene(sample, world, input, result, ctx);
  const years = range.toAge - sample.age;
  const difficulty = (await readContentBundle()).difficulties.find(entry => entry.id === sample.difficultyId);
  const advanced = autoAdvanceToCheckpoint(sample, world, difficulty, { targetYears: years, maxTargetYears: years,
    allowRandomMilestone: false, deferNarrativeAttributeEffects: true, narrativeWorld: definition });
  if (!settleNarrativeInterval(sample, world, advanced.chunk.map(entry => entry.age), settled.backgroundAttributeEffects, lifePurpose, definition, range.toAge))
    throw new Error('life_sample_settlement_rejected');
  life[lifePurpose] = { narrative: result.narrative, attributeChange: result.attributeChange, lifeGrowthStat, effects: settled.backgroundAttributeEffects,
    actualChanges: Object.fromEntries(Object.keys(beforeStats).map(stat => [stat, sample.stats[stat] - beforeStats[stat]])) };
  await fs.writeFile(path.join(output, `life-${lifePurpose}.json`), JSON.stringify({ ...life[lifePurpose], beforeStats, afterStats: sample.stats }, null, 2));
}
const summary = { source, goalsOnlyReplay, group, observerCalls, finalizationCalls, calls, toolCounts, finalizationError,
  observation: run.pendingActFinalization?.observation ?? run.narrative.lastActObservation,
  actAfter: run.narrative.actRuntime?.actId,
  historyUnchanged: JSON.stringify(original.history) === JSON.stringify(run.history),
  choicesUnchanged: JSON.stringify(original.narrative.eventFlow.completed) === JSON.stringify(run.narrative.eventFlow.completed), life };
await fs.writeFile(path.join(output, 'verification-result.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ output, ...summary }));
