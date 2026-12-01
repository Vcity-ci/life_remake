import assert from "node:assert/strict";
import test from "node:test";
import OpenAI from "openai";
import { createDefaultGameplayTuning } from "@reroll/shared";
import { createRun, advanceWithDynamicNarrativeScene, dynamicSceneAttributePolicy, dynamicBackgroundAttributePolicy,
  toPublicMilestoneChoice, toClientRun, type InternalRunState } from "../engine.js";
import { generateDynamicNarrativeScene, settleDynamicNarrativeScene, renderDirectedDecisionNarrative,
  parseLifeRestartProse, type DynamicNarrativeSceneInput, type NarrativeContext } from "../ai.js";
import { loadNarrativeWorldDefinition } from "../content.js";
import { validateNarrativeStoryPack } from "../story-packs.js";
import { loadNarrativeStoryPack } from "./legacy-story-fixture.js";
import { resolveNarrativeExperience } from "../narrative-experience.js";
import { buildNarrativePromptPlan, ensureNarrativeActRuntime, ensureNarrativeRunState } from "../narrative.js";
import { prepareActRequest, actPreparationMode } from "./act-preparation.js";
import { runNarrativeAgentTurn, synchronizeNarrativeAssetBatch } from "./runtime.js";
import { stageNarrativeAssetRound } from "./asset-buffer.js";
import { commitNarrativeMemory } from "../narrative-memory.js";
import { commitNarrativeEpisode } from "./commit.js";
import { narrativeActProse } from "./observation.js";
import { finishPendingNarrativeActEvent } from "./finalization.js";
import { rollChoice, prepareChoiceCheck } from "../choice-check.js";
import { resolveNarrativeTurnTime, type NarrativeTurnEnvelope } from "./turn.js";
import { lifeRestartStoryPack } from "./life-restart.js";

const world = { id: "ancient", name: "古代", intro: "西洲", milestoneAges: [], endAgeRange: { min: 50, max: 78 }, yearlyEventHints: [] };
const difficulty = { id: "test", name: "测试", description: "测试", yearlyVolatility: 0, growthBias: 0, riskRewardMultiplier: 1, failurePenaltyMultiplier: 1 };
async function fixture(route = "ancient.sovereign-rise") {
  const loaded = (await loadNarrativeWorldDefinition("ancient"))!;
  const pack = lifeRestartStoryPack((await loadNarrativeStoryPack(loaded, route))!);
  const base = { ...loaded, worldCards: [] };
  const definition = resolveNarrativeExperience(base, pack, { lifeRestart: true }), tuning = createDefaultGameplayTuning(); tuning.bootstrap.selectedCardMin = 0;
  const run = createRun({ world, difficulty, cards: [], tuning, narrativeEnabled: true, storyPack: pack }, {
    clientId: "life-test", worldId: "ancient", storyPackId: pack.id, difficultyId: "test", personaPrompt: "珍惜同行者，有改变乱世的志向",
    talentPointTotal: 35, stats: { intelligence: 7, charisma: 7, family: 7, fortune: 7, physique: 7 }, selectedCardIds: []
  });
  run.narrative.version = 25; run.age = 12;
  run.narrative = ensureNarrativeActRuntime(run.narrative, definition, run.age);
  run.narrative.opening = { status: "ready" };
  const input: DynamicNarrativeSceneInput = { lifeRestart: true, act: { id: pack.acts[0].id }, presentation: "scene", allowedTurnKinds: ["background", "scene"],
    sceneAge: 13, backgroundAgeRange: { fromAge: 13, toAge: 15 }, socialForces: [], knownCharacters: [],
    choiceCheck: prepareChoiceCheck(run, definition), lifeGrowthStat: "physique", lifeGrowthAction: "跑步",
    attributePolicy: dynamicSceneAttributePolicy(), backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run) };
  return { base, pack, definition, run, input };
}
function response(apiPath: string, name: string, args: unknown) {
  return apiPath === "/responses" ? { output: [{ type: "function_call", name, arguments: JSON.stringify(args), call_id: "test" }] }
    : { choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "test", type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] };
}
function context(run: InternalRunState, definition: Awaited<ReturnType<typeof fixture>>["definition"], apiPath: "/chat/completions" | "/responses"): NarrativeContext {
  return { apiKey: "mock-only", promptPack: {}, providerConfig: { provider: "openai-compatible", baseUrl: "https://example.invalid", model: "life-test", apiPath,
    temperature: .7, maxTokens: 3000, timeoutMs: 1000 }, narrativePlan: buildNarrativePromptPlan(run, definition, null, "rendering") };
}
function savePassage(run: InternalRunState, source: string, narrative: string, actId = run.narrative.actRuntime!.actId) {
  commitNarrativeMemory(run.narrative, { id: "memory:" + source, age: run.age, text: narrative, factIds: [], characterIds: [], factionIds: [] });
  return commitNarrativeEpisode(run, { callId: source, sourceEventId: source, turnKind: "scene", age: run.age, actId });
}

test("新局世界和IF不依赖事件文件、资料卡、准入或幕卡，读档保持版本25", async () => {
  const { base, pack, run } = await fixture();
  assert.deepEqual(base.worldCards, []); assert.equal(pack.eventFlow, undefined); assert.equal(pack.eventFlowId, undefined);
  assert.equal(pack.worldCardRefs, undefined); assert.ok(pack.acts.every(act => !act.worldCardRefs && !act.entryRequirements));
  const frozen = { ...pack, eventFlowId: "missing-file", worldCardRefs: ["missing-card"], eventFlow: undefined };
  assert.doesNotThrow(() => validateNarrativeStoryPack(frozen, base, { lifeRestart: true }));
  assert.throws(() => validateNarrativeStoryPack(frozen, base));
  assert.equal(prepareActRequest(run), undefined); assert.equal(actPreparationMode(run), "ready");
  assert.equal(toClientRun(run).actPlanning, undefined);
  assert.equal(ensureNarrativeRunState(JSON.parse(JSON.stringify(run.narrative)), true, run.age).version, 25);
});

for (const apiPath of ["/chat/completions", "/responses"] as const) test("三类正文、风险检定和展示隔离：" + apiPath, async t => {
  const { run, definition, input } = await fixture(), captures: any[] = [];
  let kind = "render_scene_prose";
  const prose = "你同船户试修渡船，摸清了船底受力的方法，终于能独立修补这段裂缝。";
  const respond = async (payload: any) => {
    captures.push(structuredClone(payload));
    const names = payload.tools.map((tool: any) => (tool.function ?? tool).name);
    if (names[0].startsWith("resolve_")) return response(apiPath, names[0], { effects: kind === "render_background_prose" ? [] : [{ stat: "intelligence", direction: "up", band: "light" }] });
    if (names[0] === "render_decision_outcome") return response(apiPath, names[0], { narrative: "你带着伙伴前往新驻地，从此独立带队。", nextClock: "advance" });
    assert.deepEqual(names, ["render_background_prose", "render_scene_prose", "render_choice_prose"]);
    for (const tool of payload.tools) {
      const properties = (tool.function ?? tool).parameters.properties;
      for (const name of ["participants", "assetUpdates", "assetActivity", "factUpdates", "relationshipUpdates"]) assert.equal(properties[name], undefined);
      if ((tool.function ?? tool).name === "render_choice_prose") {
        assert.equal(properties.attributeChange, undefined);
        assert.deepEqual(properties.options.items.properties.id.enum, ["safe", "balanced", "risky"]);
        assert.equal(properties.mode, undefined);
      }
    }
    return response(apiPath, kind, kind === "render_choice_prose" ? { narrative: "追兵逼近，你需要决定怎样带伙伴突围。",
      decisionBrief: { question: "怎样突围？", stakes: "伙伴的安全。" }, options: ["safe", "balanced", "risky"].map(id => ({ id, label: id, description: "带伙伴穿越封锁" })) }
      : { narrative: kind === "render_background_prose" ? "你照常跑步，平静地度过了这段岁月。" : prose,
        attributeChange: kind === "render_background_prose" ? null : { stat: "intelligence", direction: "up" }, nextClock: "advance" });
  };
  t.mock.method(apiPath === "/responses" ? OpenAI.Responses.prototype : OpenAI.Chat.Completions.prototype, "create", respond);
  const story = await generateDynamicNarrativeScene(run, world, input, context(run, definition, apiPath));
  assert.equal(story.turnKind, "scene"); assert.equal(story.attributeEffects, undefined);
  const settled = await settleDynamicNarrativeScene(run, world, input, story, context(run, definition, apiPath));
  assert.equal(settled.attributeEffects?.[0].stat, "intelligence");
  assert.doesNotMatch(JSON.stringify(captures[1]), /本段行动：跑步|本段成长属性：体魄/);
  const before = captures[0];
  run.narrative.assets = { locations: [{ id: "location:poison", name: "档案污染地点", introduced: { age: 0 }, lastSeen: { age: 0 } }], abilities: [], currentLocationId: "location:poison" };
  run.narrative.dynamicCharacters.push({ id: "character:poison", name: "档案污染人物", description: "旧职责核账", status: "active", importance: "recurring", introducedAge: 0, lastSeenAge: 12, relatedFactIds: [], relatedRouteIds: [] });
  await generateDynamicNarrativeScene(run, world, input, context(run, definition, apiPath));
  const after = captures.at(-1);
  assert.deepEqual(apiPath === "/responses" ? before.input : before.messages, apiPath === "/responses" ? after.input : after.messages);
  assert.deepEqual(before.tools, after.tools);
  const text = JSON.stringify(before);
  assert.match(text, /本局命运底色|当前阶段/); assert.doesNotMatch(text, /档案污染|未来幕|事件组|角色身份目录/);
  kind = "render_background_prose";
  const daily = await generateDynamicNarrativeScene(run, world, input, context(run, definition, apiPath));
  assert.equal(daily.turnKind, "background"); assert.equal(daily.attributeChange, null);
  assert.deepEqual((await settleDynamicNarrativeScene(run, world, input, daily, context(run, definition, apiPath))).backgroundAttributeEffects, []);
  kind = "render_choice_prose";
  const choice = await generateDynamicNarrativeScene(run, world, input, context(run, definition, apiPath));
  assert.equal(choice.attributeChange, undefined); assert.ok(choice.choiceCheck);
  advanceWithDynamicNarrativeScene(run, world, definition, { ...choice, sceneAge: 13 });
  run.nextMilestoneChoice!.check = choice.choiceCheck;
  toPublicMilestoneChoice(run); const roll = rollChoice(run, "balanced");
  assert.equal(run.nextMilestoneChoice!.mode, "check"); assert.deepEqual(run.choiceExecution!.roll, roll);
  await renderDirectedDecisionNarrative(run, world, { decision: "balanced", label: "趁隙突围", description: "带伙伴穿越封锁", roll }, context(run, definition, apiPath));
  const outcome = captures.at(-1), system = outcome.instructions ?? outcome.messages[0].content;
  assert.doesNotMatch(system, /选择一项将增加|本轮选择|属性变化组织/);
  assert.doesNotMatch(JSON.stringify(outcome.tools), /attributeChange|assetUpdates|participants/);
});

test("结算失败、读档与重试复用正文；实际收益只在引擎提交时入账", async t => {
  let { run, definition, input } = await fixture(); let writers = 0, settlements = 0, checkpoints = 0;
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    const names = payload.tools.map((tool: any) => tool.function.name);
    if (names[0].startsWith("resolve_")) {
      if (++settlements === 1) throw new Error("temporary settlement failure");
      return response("/chat/completions", names[0], { effects: [{ stat: "family", direction: "down", band: "light" }] });
    }
    writers++; return response("/chat/completions", "render_scene_prose", { narrative: "你用自己的积蓄买来修船木料，余钱少了，渡船终于恢复往来。", attributeChange: { stat: "family", direction: "down" }, nextClock: "hold" });
  });
  const envelope: NarrativeTurnEnvelope = { callId: "retry-turn", source: "scene", worldId: "ancient", currentAge: run.age,
    backgroundAgeRange: input.backgroundAgeRange, act: { id: input.act.id, label: "起兵", prompt: "起兵" }, capabilities: ["background", "scene", "choice"], clock: { ...run.narrative.sceneClock } };
  const turn = () => runNarrativeAgentTurn({ run, world, narrativeWorld: definition, context: context(run, definition, "/chat/completions"), envelope,
    checkpoint: async () => { checkpoints++; }, buildRenderInput: () => input });
  const before = structuredClone(run.stats);
  await assert.rejects(turn()); assert.equal(writers, 1); assert.ok(run.pendingLifeTurn); assert.deepEqual(run.stats, before);
  run = JSON.parse(JSON.stringify(run));
  const result = await turn(); assert.equal(writers, 1); assert.equal(settlements, 2); assert.ok(checkpoints >= 3);
  advanceWithDynamicNarrativeScene(run, world, definition, { ...result.scene, sceneAge: result.time.sceneAge, attributeOutcome: { effects: result.scene.attributeEffects! }, attributePolicy: dynamicSceneAttributePolicy() });
  assert.equal(run.stats.family, before.family - 1);
});

test("展示同步建立人物地点，事实台账、数值、待选和正文输入均不被更新", async t => {
  const { run, definition } = await fixture(); const before = structuredClone({ story: run.story, stats: run.stats, nextMilestoneChoice: run.nextMilestoneChoice, pendingDynamicScene: run.pendingDynamicScene });
  for (let n = 0; n < 3; n++) stageNarrativeAssetRound(run, { sourceEventId: "saved:" + n, source: "scene", age: 12, actId: run.narrative.actRuntime!.actId,
    subject: "渡口", narrative: "你同父亲陆成来到溪村修船。" }, {}, { age: 12 });
  let calls = 0;
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    calls++;
    const tool = payload.tools[0].function;
    assert.equal(tool.parameters.properties.factUpdates, undefined); assert.equal(tool.parameters.properties.factIntroductions, undefined);
    return response("/chat/completions", tool.name, { participants: [{ characterRef: "new", name: "陆成", role: "父亲", description: "同主角修船", recurring: true }],
      locationUpdates: [{ ref: "new", name: "溪村", description: "渡口乡村" }], abilityUpdates: [], relationshipUpdates: [], identityMerges: [], retirements: [] });
  });
  const result = await synchronizeNarrativeAssetBatch(run, world, context(run, definition, "/chat/completions"), "display", []);
  assert.equal(result.status, "requested_changed"); assert.equal(calls, 1); assert.equal(run.narrative.dynamicCharacters[0].name, "陆成");
  assert.equal(run.narrative.assets!.locations[0].name, "溪村"); assert.equal(run.narrative.assetBuffer, undefined);
  assert.deepEqual({ story: run.story, stats: run.stats, nextMilestoneChoice: run.nextMilestoneChoice, pendingDynamicScene: run.pendingDynamicScene }, before);
});

test("观察取当前幕全部实际正文，压缩不遗漏，不重复选项背景；无幕卡也能换幕", async t => {
  const { run, definition, pack } = await fixture(), actId = pack.acts[0].id;
  savePassage(run, "earlier", "你已带出自己的队伍。");
  savePassage(run, "later", "你与部众已在旧渡寨落脚，并开始经营渡口的生活。");
  savePassage(run, "other-act", "不属于本幕的正文", pack.acts[1].id);
  run.narrative.memoryDigests.push({ id: "compressed", scope: "run", format: "effective_facts", summary: "已压缩", coveredEpisodeIds: ["episode:earlier"], throughAge: 12 } as any);
  const prose = narrativeActProse(run, actId); assert.match(prose, /带出自己的队伍/); assert.doesNotMatch(prose, /不属于本幕/);
  let calls = 0;
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    calls++; const text = JSON.stringify(payload.messages);
    assert.match(text, /当前幕累计已提交正文|带出自己的队伍/); assert.match(text, /主角与部众已在旧渡寨落脚/);
    assert.ok(!text.includes(pack.acts[0].objective)); assert.ok(!text.includes(pack.acts[2].objective));
    assert.doesNotMatch(JSON.stringify(payload), /endingPolarity|lifeStatus|本局命运底色/);
    return response("/chat/completions", "observe_act_closure", { decision: "act_closed", evidence: "已落脚并经营渡口" });
  });
  run.pendingActFinalization = { actId, sourceEventId: "later", nextClock: "advance" };
  await finishPendingNarrativeActEvent(run, world, definition, context(run, definition, "/chat/completions"), async () => {});
  assert.equal(calls, 1); assert.equal(run.narrative.actRuntime!.actId, pack.acts[1].id); assert.equal(run.pendingActFinalization, undefined);
});

test("同年续写达到上限后前进，检定读档重试不重掷", async () => {
  const { run, definition, input } = await fixture();
  const envelope = { currentAge: 12, backgroundAgeRange: input.backgroundAgeRange, clock: { mode: "hold", sameAgeTurnCount: 3, maxSameAgeTurns: 3 } } as NarrativeTurnEnvelope;
  assert.equal(resolveNarrativeTurnTime(envelope).sceneAge, 13);
  run.nextMilestoneChoice = { mode: "check", age: 12, background: "突围", check: prepareChoiceCheck(run, definition),
    options: ["safe", "balanced", "risky"].map(id => ({ id, label: id, description: "突围", risk: 0, reward: 0 })) };
  const first = rollChoice(run, "balanced"); assert.deepEqual(rollChoice(JSON.parse(JSON.stringify(run)), "balanced"), first);
});

test("新抉择只接受三个风险办法，退出direct与自定义ID", async () => {
  const { input } = await fixture();
  const raw = { narrative: "族里受到催逼，你需要决定如何应对。", decisionBrief: { question: "如何应对？", stakes: "亲友安危" },
    options: ["show_ledger", "seek_help", "stand_firm"].map(id => ({ id, label: id, description: "采取行动" })) };
  assert.throws(() => parseLifeRestartProse(raw, "render_choice_prose", input), /narrative_outcome_invalid/);
  assert.throws(() => parseLifeRestartProse({ ...raw, mode: "direct" }, "render_choice_prose", input));
  raw.options = raw.options.map((option, i) => ({ ...option, id: ["safe", "balanced", "risky"][i] }));
  assert.equal(parseLifeRestartProse(raw, "render_choice_prose", input).createsDecision, true);
  raw.options[1].id = "safe";
  assert.throws(() => parseLifeRestartProse(raw, "render_choice_prose", input));
});

test("本幕观察不重复同一选择背景、已选行动和求生正文，也不包含未选方案", async () => {
  const { run } = await fixture();
  const background = "你被围在渡口，需要选择离开的办法。", result = "你乘小船突围成功，伙伴们也已脱险。";
  const first = savePassage(run, "choice-bg", background), second = savePassage(run, "choice-result", result);
  const choice = { background, sceneId: "one-choice", revision: 1,
    options: [{ label: "未选方案不应进入", description: "尚未发生" }] };
  const selection = { label: "乘船突围", description: "从支流离开" };
  run.turnRecords.push({ turnId: "choice-record", age: run.age, narrative: background, choice, choiceOutcome: selection } as any);
  run.turnRecords.push({ turnId: "result-record", age: run.age, narrative: result, choice, choiceOutcome: selection,
    decisionResult: { roll: { success: true } } } as any);
  first.turnId = "choice-record"; second.turnId = "result-record";
  run.history.push({ age: run.age, title: "突围", summary: result, statChanges: {}, tags: [] },
    { age: run.age, title: "脱险", summary: "邻村郎中替你处理了伤口。", statChanges: {}, tags: ["survival_recovered"] });
  const actual = narrativeActProse(run, run.narrative.actRuntime!.actId);
  for (const text of [background, result, "玩家已选行动：乘船突围：从支流离开", "邻村郎中替你处理了伤口。"]) assert.equal(actual.split(text).length - 1, 1);
  assert.doesNotMatch(actual, /未选方案|尚未发生/);
});

test("已保存的观察恢复不再请求模型，展示同步失败不撤回阶段结果", async t => {
  const { run, pack, definition } = await fixture();
  const actId = run.narrative.actRuntime!.actId;
  savePassage(run, "ready", "你已在旧渡寨落脚，渡船也开始摆渡乡民。");
  stageNarrativeAssetRound(run, { sourceEventId: "ready", source: "scene", age: 12, actId, subject: "渡寨", narrative: "你已在旧渡寨落脚。" }, {}, { age: 12 });
  run.pendingActFinalization = { actId, sourceEventId: "ready", nextClock: "advance",
    observation: { actId, sourceEventId: "ready", decision: "act_closed", evidence: "已落脚经营", createdAt: 1 } };
  const restored: InternalRunState = JSON.parse(JSON.stringify(run));
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    assert.equal(payload.tools[0].function.name, "sync_narrative_continuity");
    throw new Error("display temporarily unavailable");
  });
  await finishPendingNarrativeActEvent(restored, world, definition, context(restored, definition, "/chat/completions"), async () => {});
  assert.equal(restored.narrative.actRuntime!.actId, pack.acts[1].id);
  assert.equal(restored.pendingActFinalization, undefined);
  assert.equal(restored.narrative.assetBuffer!.rounds[0].sourceEventId, "ready");
});
