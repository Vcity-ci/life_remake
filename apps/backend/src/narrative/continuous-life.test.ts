import assert from "node:assert/strict";
import test from "node:test";
import OpenAI from "openai";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createDefaultGameplayTuning } from "@reroll/shared";
import { loadNarrativeWorldDefinition, validateNarrativeWorldFactContract } from "../content.js";
import { loadNarrativeStoryPack, loadNarrativeStoryPacksForWorld, validateNarrativeStoryPack } from "../story-packs.js";
import { resolveNarrativeExperience } from "../narrative-experience.js";
import { createRun, dynamicSceneAttributePolicy, dynamicBackgroundAttributePolicy, advanceWithDynamicNarrativeScene, completeMilestoneDecision, toClientRun, resolveAgeStageByWorld, appendPublicTurnRecord, toPublicMilestoneChoice, ensureVisibleTurnRecords, resolvePublicDecisionOption } from "../engine.js";
import { buildNarrativePromptPlan, ensureNarrativeActRuntime, ensureNarrativeRunState } from "../narrative.js";
import { generateNarrativeOrigin, generateDynamicNarrativeScene, settleDynamicNarrativeScene, renderDirectedDecisionNarrative, renderInterruptedBackground, observeContinuousLife, generateNarrativeMemoryCuration, scheduleCommittedNarrativeCuration, type DynamicNarrativeSceneInput, type NarrativeContext } from "../ai.js";
import { commitNarrativeMemory } from "../narrative-memory.js";
import { commitNarrativeEpisode } from "./commit.js";
import { finishContinuousLife, endContinuousLife } from "./continuous-life.js";
import { rollChoice, prepareChoiceCheck } from "../choice-check.js";
import { runNarrativeAgentTurn } from "./runtime.js";
import { resolveNarrativeTurnTime } from "./turn.js";
import { buildNarrativeStoryHistory } from "./story-history.js";
import { prepareNarrativeMemoryCuration, prepareLifeActCuration, applyNarrativeMemoryCuration } from "./curator.js";

const world = { id: "ancient", name: "古代", intro: "西洲", milestoneAges: [], endAgeRange: { min: 50, max: 78 }, yearlyEventHints: [] };
const difficulty = { id: "test", name: "测试", description: "测试", yearlyVolatility: 0, growthBias: 0, riskRewardMultiplier: 1, failurePenaltyMultiplier: 1 };
async function fixture(version: 28 | 29 = 28) {
  const base = (await loadNarrativeWorldDefinition("ancient", { lifeRestart: true }))!;
  const pack = (await loadNarrativeStoryPack(base, "ancient.sovereign-rise", { lifeRestart: true }))!;
  const definition = resolveNarrativeExperience(base, pack, { lifeRestart: true });
  const tuning = createDefaultGameplayTuning(); tuning.bootstrap.selectedCardMin = 0;
  const run = createRun({ world, difficulty, cards: [], tuning, narrativeEnabled: true, storyPack: pack }, {
    clientId: "continuous-life-test", worldId: "ancient", storyPackId: pack.id, difficultyId: "test", personaPrompt: "珍惜伙伴",
    talentPointTotal: 35, stats: { intelligence: 7, charisma: 7, family: 7, fortune: 7, physique: 7 }, selectedCardIds: []
  });
  run.narrative.version = version;
  run.narrative = ensureNarrativeActRuntime(run.narrative, definition, 0);
  const input: DynamicNarrativeSceneInput = { lifeRestart: true, continuousLife: true, act: { id: pack.acts[0].id },
    presentation: "scene", allowedTurnKinds: ["background", "scene"], sceneAge: 1,
    backgroundAgeRange: { fromAge: 1, toAge: 3 }, socialForces: [], knownCharacters: [],
    checkDifficulties: definition.progression!.choiceDifficulties,
    attributePolicy: { ...dynamicSceneAttributePolicy(), minEffects: 0 }, backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run) };
  function context(apiPath: "/chat/completions" | "/responses" = "/chat/completions"): NarrativeContext {
    return { apiKey: "mock-only", promptPack: {}, providerConfig: { provider: "openai-compatible", baseUrl: "https://example.invalid", model: "test", apiPath, temperature: .9, maxTokens: 2500, timeoutMs: 1000 },
      narrativePlan: buildNarrativePromptPlan(run, definition, null, "rendering") };
  }
  return { base, pack, definition, run, input, context };
}
function response(api: string, name: string, value: unknown) {
  if (!name) return api === "/responses" ? { output: [{ type: "message", content: [{ type: "output_text", text: "你从布衣走到开国，这段人生已经完成最初的志向。" }] }] }
    : { choices: [{ finish_reason: "stop", message: { content: "你从布衣走到开国，这段人生已经完成最初的志向。" } }] };
  return api === "/responses" ? { output: [{ type: "function_call", name, call_id: "mock", arguments: JSON.stringify(value) }] }
    : { choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "mock", type: "function", function: { name, arguments: JSON.stringify(value) } }] } }] };
}

test("恢复分支刷新待选公开token，历史正文与单次掷点规则保持不变", async () => {
  const { run } = await fixture(29);
  run.nextMilestoneChoice = { mode: "check", age: 1, revision: 1, background: "关口有敌骑，怎样通过？",
    options: ["safe", "balanced", "risky"].map(id => ({ id, label: id, description: "通过关口", risk: .45, reward: .65 })) };
  const oldChoice = toPublicMilestoneChoice(run)!;
  appendPublicTurnRecord(run, { entryId: "restore-choice", kind: "choice_outcome", age: 1, ageStage: { label: "幼年" }, narrative: oldChoice.background!, statChanges: {} }, oldChoice);
  const restored = structuredClone(run); restored.runId += ":restored";
  const stats = structuredClone(restored.stats);
  const records = ensureVisibleTurnRecords(restored, world);
  const current = toClientRun(restored).nextMilestoneChoice!;
  assert.notEqual(current.options[1].id, oldChoice.options[1].id);
  assert.equal(resolvePublicDecisionOption(restored, current.options[1].id), "balanced");
  assert.equal(resolvePublicDecisionOption(restored, oldChoice.options[1].id), undefined);
  assert.deepEqual(records.at(-1)!.choice, current);
  assert.equal(records.at(-1)!.narrative, oldChoice.background);
  assert.deepEqual(restored.stats, stats); assert.equal(restored.choiceExecution, undefined);
  assert.deepEqual(run.turnRecords.at(-1)!.choice, oldChoice);
});

for (const api of ["/chat/completions", "/responses"] as const) test("v29正文限长唯一，出生与其他职责不混入，超长返回不截断：" + api, async t => {
  const { run, input, definition, context } = await fixture(29);
  const captures: any[] = [];
  let kind = "origin";
  const long = "你率军沿河推进，击退守军，取得渡口。".repeat(30);
  t.mock.method(api === "/responses" ? OpenAI.Responses.prototype : OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    captures.push(structuredClone(payload));
    if (kind === "origin") return response(api, "render_origin", { narrative: "你出生在西洲，哭声响亮。" });
    if (kind === "decision") return response(api, "render_decision_outcome", { narrative: "你突破封锁，带伙伴到达渡口。", nextClock: "advance" });
    if (kind === "observation") return response(api, "observe_life", { decision: "ongoing", evidence: "主角尚未取得驻地。" });
    if (kind === "choice") return response(api, "render_choice_prose", { narrative: "敌军拦住水路，你需要决定怎样带伙伴通过。", checkStat: "intelligence", difficulty: "normal",
      decisionBrief: { question: "怎样通过？", stakes: "伙伴的安危" }, options: ["safe", "balanced", "risky"].map(id => ({ id, label: id, description: "设法通过封锁" })) });
    return response(api, kind === "daily" ? "render_background_prose" : "render_scene_prose", { narrative: kind === "daily" ? "你在渡口练剑，平静地度过一年。" : long, nextClock: "advance" });
  });
  const ctx = (task: "origin" | "rendering" | "decision") => ({ ...context(api), narrativePlan: buildNarrativePromptPlan(run, definition, null, task) });
  await generateNarrativeOrigin(run, world, ctx("origin"));
  for (kind of ["daily", "story", "choice"]) {
    const result = await generateDynamicNarrativeScene(run, world, input, ctx("rendering"));
    if (kind === "story") assert.equal(result.narrative, long);
  }
  kind = "decision";
  await renderDirectedDecisionNarrative(run, world, { decision: "balanced", label: "借夜色通过", description: "沿芦荡穿过封锁" }, ctx("decision"));
  kind = "observation";
  await observeContinuousLife(run, world, "check", "主角仍在原寨。", context(api));
  for (const [i, payload] of captures.entries()) {
    const system = payload.instructions ?? payload.messages[0].content;
    const full = JSON.stringify(payload);
    if (i === 0 || i === 5) {
      assert.doesNotMatch(full, /400字以内|写主角的围绕的一件事情/);
      if (i === 0) assert.match(system, /约200—300字/);
      continue;
    }
    assert.equal(system.split("本次正文400字以内。").length - 1, 1);
    assert.equal(system.split("以第二人称“你”写主角的围绕的一件事情的经过").length - 1, 1);
    assert.equal(full.split("400字以内").length - 1, 1);
    for (const tool of payload.tools.map((v: any) => v.function ?? v)) assert.equal(tool.parameters.properties.narrative?.maxLength, undefined);
    if (i < 4) {
      assert.match(system, /但不得偏离主题/);
      assert.match(system, /平静岁月使用日常工具，用一两句带过/);
      assert.match(system, /等待玩家作答/);
      assert.doesNotMatch(system, /nextClock只决定/);
    } else assert.match(system, /引擎给定的检定成败/);
    assert.match(system, /必须强调描写个人奇谋/);
  }
  if (process.env.LIFE_REQUEST_CAPTURE_DIR) {
    await mkdir(process.env.LIFE_REQUEST_CAPTURE_DIR, { recursive: true });
    await writeFile(path.join(process.env.LIFE_REQUEST_CAPTURE_DIR, api === "/responses" ? "responses-writing.json" : "chat-writing.json"), JSON.stringify(captures, null, 2));
  }
});

for (const api of ["/chat/completions", "/responses"] as const) test("v29累计接续替换旧现状，概述失败及已保存重试不重做经历：" + api, async t => {
  let { run, definition, pack, context } = await fixture(29);
  let observations = 0, summaryCalls = 0, failSummary = true;
  const captures: any[] = [];
  const save = (source: string, narrative: string, age: number, turnKind: "origin" | "scene" = "scene") => {
    run.age = age;
    commitNarrativeMemory(run.narrative, { id: "memory:" + source, age, text: narrative, factIds: [], characterIds: [], factionIds: [] });
    return commitNarrativeEpisode(run, { sourceEventId: source, callId: source, age, turnKind });
  };
  save("birth", "你出生于西洲。", 0, "origin");
  const first = save("fort", "你已取得旧堡，导师负责守堡。", 12);
  const firstSummary = "旧版现状：你据旧堡，导师守堡。";
  const latestSummary = "最新现状：旧堡已经失守，你迁驻新城，导师改领水军。";
  t.mock.method(api === "/responses" ? OpenAI.Responses.prototype : OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    captures.push(structuredClone(payload));
    const tools = payload.tools.map((v: any) => v.function ?? v);
    if (tools[0].name === "observe_life") { observations++; return response(api, "observe_life", { decision: "goal_completed", evidence: "实际阶段结果已成立。" }); }
    assert.equal(tools[0].name, "curate_narrative_memory"); summaryCalls++;
    const system = payload.instructions ?? payload.messages[0].content;
    assert.match(system, /根据本阶段已提交的实际经历，概述经历结束时主角的当前处境，换行分段写清/);
    assert.match(system, /对于旧概述当中以及提及的事务，更新旧描述/);
    assert.match(system, /对于旧概述未提及的事务，不作强行保留/);
    assert.equal(tools[0].parameters.properties.summary.description, "更新此前描述后的一段接续概述，依据实际经历填写。");
    assert.doesNotMatch(system, /400字以内|写主角的围绕|晋江爽文/);
    if (failSummary) throw new Error("mock_summary_failure");
    return response(api, "curate_narrative_memory", { summary: run.narrative.lifeActId === pack.acts[0].id ? firstSummary : latestSummary });
  });
  run.pendingLifeFinalization = { sourceEventId: "fort", nextClock: "hold" };
  await assert.rejects(finishContinuousLife(run, world, definition, context(api), async () => {}), /narrative_outcome_unavailable/);
  assert.equal(run.narrative.memoryDigests.length, 0);
  assert.equal(run.narrative.lifeActId, pack.acts[0].id);
  run = JSON.parse(JSON.stringify(run));
  run.narrative = ensureNarrativeRunState(run.narrative, true, run.age);
  failSummary = false;
  let savedBeforeSwitch: typeof run | undefined;
  await assert.rejects(finishContinuousLife(run, world, definition, context(api), async () => {
    if (run.narrative.memoryDigests.length === 1 && run.narrative.lifeActId === pack.acts[0].id) {
      savedBeforeSwitch = structuredClone(run); throw new Error("checkpoint_after_summary");
    }
  }), /checkpoint_after_summary/);
  run = savedBeforeSwitch!;
  await finishContinuousLife(run, world, definition, context(api), async () => {});
  assert.equal(observations, 1); assert.equal(summaryCalls, 2);
  assert.equal(run.age, 12); assert.equal(run.narrative.sceneClock.mode, "hold");
  assert.equal(run.narrative.lifeActId, pack.acts[1].id);
  assert.match(buildNarrativeStoryHistory(run.narrative).summary!.text, /旧版现状/);
  const second = save("move", "旧堡失守后，你移驻新城，命导师统领水军。", 25);
  const work = prepareLifeActCuration(run, pack.acts[1].id);
  assert.equal(work.previousSummary!.summary, firstSummary);
  assert.equal(work.fromAge, 0);
  assert.equal(work.episodeIds.length, 1);
  const stale = structuredClone(run); stale.narrative.memoryDigests[0].summary = "已经变化的前版概述";
  assert.equal(applyNarrativeMemoryCuration(stale, work, { summary: latestSummary }), false);
  const advanced = structuredClone(run); advanced.narrative.episodes.push({ ...second, id: "later", sourceEventId: "later" });
  assert.equal(applyNarrativeMemoryCuration(advanced, work, { summary: latestSummary }), false);
  run.pendingLifeFinalization = { sourceEventId: "move", nextClock: "advance" };
  await finishContinuousLife(run, world, definition, context(api), async () => {});
  assert.equal(observations, 2); assert.equal(summaryCalls, 3);
  assert.equal(run.narrative.lifeActId, pack.acts[2].id);
  assert.equal(run.narrative.memoryDigests.length, 2);
  assert.equal(run.narrative.memoryDigests[0].summary, firstSummary);
  const last = run.narrative.memoryDigests[1];
  assert.deepEqual(new Set(last.coveredEpisodeIds), new Set(["episode:birth", first.id, second.id]));
  assert.equal(last.originCovered, true);
  const lastRequest = captures.at(-1);
  const body = JSON.stringify(lastRequest.messages ?? lastRequest.input);
  assert.equal(body.split(firstSummary).length - 1, 1);
  assert.match(body, /旧堡失守后/); assert.doesNotMatch(body, /你出生于西洲/);
  run = JSON.parse(JSON.stringify(run)); run.narrative = ensureNarrativeRunState(run.narrative, true, run.age);
  const current = save("third", "你从新城出兵，导师率水军相随。", 25);
  const history = buildNarrativeStoryHistory(run.narrative, run.turnRecords);
  assert.ok(history.summary!.text.includes(latestSummary));
  assert.ok(!history.summary!.text.includes(firstSummary));
  assert.deepEqual(history.episodes.map(e => e.id), [current.id]);
  for (const task of ["rendering", "decision", "ending"] as const) {
    const plan = buildNarrativePromptPlan(run, definition, null, task)!;
    assert.ok(plan.storyHistory!.summary!.text.includes(latestSummary));
    assert.ok(!plan.storyHistory!.summary!.text.includes(firstSummary));
  }
  assert.equal(prepareNarrativeMemoryCuration(run), undefined);
  if (process.env.LIFE_REQUEST_CAPTURE_DIR) {
    await mkdir(process.env.LIFE_REQUEST_CAPTURE_DIR, { recursive: true });
    await writeFile(path.join(process.env.LIFE_REQUEST_CAPTURE_DIR, api === "/responses" ? "responses-handoff.json" : "chat-handoff.json"), JSON.stringify(captures, null, 2));
  }
});
test("轻量三幕发布当前古代IF，无幕卡、资料和事件依赖，旧版本不迁移", async () => {
  const { base, pack, definition, run } = await fixture();
  assert.equal(pack.version, 5); assert.equal(pack.acts.length, 3);
  assert.equal("setting" in pack, false);
  assert.equal(run.narrative.lifeActId, pack.acts[0].id);
  assert.deepEqual(definition.mainlineActs, []); assert.equal(run.narrative.actRuntime, undefined);
  assert.deepEqual((await loadNarrativeStoryPacksForWorld(base, { lifeRestart: true })).map(pack => pack.id).sort(),
    ["ancient.frontier-commander", pack.id, "ancient.jianghu-master", "ancient.court-minister"].sort());
  const empty = structuredClone(pack); empty.acts[0].goal = "";
  assert.throws(() => validateNarrativeStoryPack(empty, base), /life_story_pack_invalid/);
  assert.throws(() => validateNarrativeStoryPack({ ...pack, goal: "旧目标" } as any, base), /life_story_pack_invalid/);
  assert.throws(() => validateNarrativeStoryPack({ ...pack, acts: [] } as any, base), /life_story_pack_invalid/);
  assert.throws(() => validateNarrativeStoryPack({ ...pack, setting: "旧全线素材" } as any, base), /life_story_pack_invalid/);
  const noSetting = structuredClone(pack); noSetting.acts[1].setting = "";
  assert.throws(() => validateNarrativeStoryPack(noSetting, base), /life_story_pack_invalid/);
  assert.throws(() => validateNarrativeStoryPack({ ...pack, style: "" }, base), /life_story_pack_invalid/);
  assert.throws(() => validateNarrativeStoryPack({ ...pack, style: 2 } as any, base), /life_story_pack_invalid/);
  const noStyle = structuredClone(pack); delete noStyle.style;
  assert.doesNotThrow(() => validateNarrativeStoryPack(noStyle, base));
  const archived = { ...structuredClone(pack), version: 4, setting: "历史全局素材",
    acts: pack.acts.map(({ setting: _setting, ...act }) => act) } as any;
  assert.deepEqual(validateNarrativeStoryPack(archived, base), archived, "旧快照保持原字段，不自动迁移");
  assert.equal(ensureNarrativeRunState(JSON.parse(JSON.stringify(run.narrative)), true, 0).version, 28);
  assert.equal(ensureNarrativeRunState({ ...run.narrative, version: 27 }, true, 0).version, 27);
  const old = { ...run.narrative, version: 26 as const }; delete old.lifeActId;
  assert.equal(ensureNarrativeRunState(old, true, 0).lifeActId, undefined);
});

test("新局四项内容可以独立加载，旧世界合同仍校验旧字段", async () => {
  const { base, pack } = await fixture();
  assert.equal("centralConflict" in pack, false);
  assert.equal("entryLens" in pack, false);
  const minimalWorld = structuredClone(base);
  delete minimalWorld.worldCore;
  Reflect.deleteProperty(minimalWorld.progression!, "lifeGrowthActions");
  assert.doesNotThrow(() => validateNarrativeWorldFactContract(minimalWorld, { lifeRestart: true }));
  assert.doesNotThrow(() => validateNarrativeStoryPack(pack, minimalWorld, { lifeRestart: true }));
  assert.throws(() => validateNarrativeWorldFactContract(minimalWorld), /life_growth_actions_invalid/);
  const legacyWorld = structuredClone((await loadNarrativeWorldDefinition("ancient"))!);
  delete legacyWorld.worldCore;
  assert.throws(() => validateNarrativeWorldFactContract(legacyWorld), /narrative_world_core_invalid/);
});

for (const api of ["/chat/completions", "/responses"] as const) test("出生及各类正文只供应四项内容，旧字段无法回填：" + api, async t => {
  const { run, input, definition, context } = await fixture();
  const pack = definition.storyPack;
  assert.equal(pack.version, 5);
  definition.storyBible = "唯一世界背景：这片大陆有山河与城镇。";
  Object.assign(pack, { setting: "已退出的全线特色设定", development: "已退出的全线发展", goal: "已退出的全线目标",
    centralConflict: "已退出的旧矛盾", entryLens: "已退出的家庭职业和亲邻目录" });
  Object.assign(pack.acts[0], { setting: "唯一特色设定：山中的旧寨与往来的舟人。", development: "唯一当前发展：先求生，再立足。", goal: "唯一当前目标：取得驻地。" });
  definition.worldCore = { identity: "已退出的世界身份", powerStructure: "已退出的力量目录", everydayLife: "已退出的生活动作目录" };
  run.storyPackSnapshot = structuredClone(pack);
  const captures: any[] = [];
  let kind = "origin";
  t.mock.method(api === "/responses" ? OpenAI.Responses.prototype : OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    captures.push(structuredClone(payload));
    if (kind === "origin") return response(api, "render_origin", { narrative: "你出生在西洲，哭声响亮。" });
    if (kind === "decision") return response(api, "render_decision_outcome", { narrative: "你选择离开旧寨，踏上前往北方的道路。", nextClock: "advance" });
    if (kind === "choice") return response(api, "render_choice_prose", { narrative: "渡船被困急流，你需要决定怎样救人。", checkStat: "physique", difficulty: "normal",
      decisionBrief: { question: "怎样救人？", stakes: "舟人的安全" }, options: ["safe", "balanced", "risky"].map(id => ({ id, label: id, description: "设法救出舟人" })) });
    return response(api, kind === "daily" ? "render_background_prose" : "render_scene_prose", { narrative: "你随舟人走过山中的道路，见到远方的城镇。", nextClock: "advance" });
  });
  const ctx = (task: "origin" | "rendering" | "decision") => ({ ...context(api), narrativePlan: buildNarrativePromptPlan(run, definition, null, task) });
  await generateNarrativeOrigin(run, world, ctx("origin"));
  run.age = 10;
  commitNarrativeMemory(run.narrative, { id: "memory:four-fields", age: 10, text: "唯一已提交历史：你曾同舟人过河。", factIds: [], characterIds: [], factionIds: [] });
  commitNarrativeEpisode(run, { sourceEventId: "four-fields", callId: "four-fields", age: 10, turnKind: "scene" });
  for (kind of ["daily", "story", "choice"]) await generateDynamicNarrativeScene(run, world, input, ctx("rendering"));
  kind = "decision";
  await renderDirectedDecisionNarrative(run, world, { decision: "go", label: "同行", description: "随舟人北上" }, ctx("decision"));
  assert.equal(captures.length, 5);
  for (const [index, payload] of captures.entries()) {
    const text = JSON.stringify(payload);
    for (const field of [definition.storyBible, pack.acts[0].setting, pack.acts[0].development, pack.acts[0].goal, run.personaPrompt]) assert.equal(text.split(field).length - 1, 1, field);
    for (const later of pack.acts.slice(1)) { assert.ok(!text.includes(later.setting)); assert.ok(!text.includes(later.development)); assert.ok(!text.includes(later.goal)); }
    assert.doesNotMatch(text, /已退出的|命运底色|家庭与环境入口/);
    assert.doesNotMatch(text, /【长期设定】|当前幕：|本幕发展：|本幕目标：|本幕初始条件/);
    const messages = payload.messages?.slice(1) ?? payload.input;
    assert.match(messages[0].content, /^【世界背景】/);
    assert.match(messages[0].content, /【主角设定】/);
    assert.match(messages.at(-1).content, /发展过程：唯一当前发展/);
    assert.match(messages.at(-1).content, /可能遇到的事物：/);
    assert.doesNotMatch(messages.at(-1).content, /玩家操作：继续主角的人生/);
    if (index === 0) {
      const system = payload.instructions ?? payload.messages[0].content;
      assert.ok(system.includes("以主角为中心，用约200—300字的一段简短文字写出出生时的身世。依据初始属性的强弱，表现主角的先天资质、身体状况、亲近他人的反应、家庭条件与出生际遇，结合玩家人设和天赋组织叙述。停在出生时，不预写后来经历或终身固定的处事方式。"));
      assert.match(text, /智力=7；魅力=7；家境=7；气运=7；体魄=7/);
      assert.doesNotMatch(text, /唯一已提交历史/);
    } else {
      assert.match(text, /唯一已提交历史/);
      assert.match(text, /你的能力基础：智力：7（/);
      assert.doesNotMatch(messages.map((message: any) => message.content).join("\n"), /你目前10岁/);
    }
    const tools = payload.tools.map((tool: any) => tool.function ?? tool);
    assert.ok(tools.every((tool: any) => !("attributeChange" in tool.parameters.properties)));
    const system = payload.instructions ?? payload.messages[0].content;
    assert.equal(system.split(pack.style!).length - 1, index === 0 ? 0 : 1);
    assert.ok(!JSON.stringify(messages).includes("晋江爽文"));
    assert.ok(!JSON.stringify(tools).includes("晋江爽文"));
    if (index > 0 && index < 4) {
      assert.match(system, /必须在首次需要决定的地方调用选项工具/);
      assert.match(system, /稳健、均衡、冒险三种办法，等待玩家作答/);
      assert.equal(tools.find((tool: any) => tool.name === "render_scene_prose").parameters.properties.narrative.description, "本次经历的正文。");
      assert.equal(tools.find((tool: any) => tool.name === "render_choice_prose").parameters.properties.narrative.description, "玩家作答前的处境正文。");
      const choiceSchema = tools.find((tool: any) => tool.name === "render_choice_prose").parameters;
      assert.equal(choiceSchema.properties.mode, undefined);
      assert.deepEqual(choiceSchema.properties.options.items.properties.id.enum, ["safe", "balanced", "risky"]);
      assert.equal(choiceSchema.properties.options.minItems, 3);
      assert.equal(choiceSchema.properties.options.maxItems, 3);
      assert.ok(choiceSchema.required.includes("checkStat"));
      assert.ok(choiceSchema.required.includes("difficulty"));
      assert.doesNotMatch(system + JSON.stringify(tools), /direct|自立／依附/);
    } else assert.doesNotMatch(system, /三种表达工具三选一|首次需要决定/);
  }
});
for (const api of ["/chat/completions", "/responses"] as const) test("正文自然发展、独立结算、按行动检定与展示隔离：" + api, async t => {
  const { run, input, definition, context } = await fixture(); const captures: any[] = [];
  let kind = "render_scene_prose";
  t.mock.method(api === "/responses" ? OpenAI.Responses.prototype : OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    captures.push(payload); const tools = payload.tools.map((tool: any) => tool.function ?? tool); let name = tools[0].name;
    if (name.startsWith("resolve_")) return response(api, name, { effects: [] });
    if (name === "observe_life") {
      const system = payload.instructions ?? payload.messages[0].content;
      assert.match(system, /仅依据已提交的实际经历/);
      assert.match(system, /不推测剧情发展/);
      assert.doesNotMatch(JSON.stringify(payload), /晋江爽文|文笔凌厉|禁止重复描写粮册/);
      return response(api, name, { decision: "ongoing", evidence: "主角尚未统一天下，也未死亡。" });
    }
    for (const tool of tools) assert.equal(tool.parameters.properties.attributeChange, undefined);
    name = kind;
    return response(api, name, kind === "render_choice_prose" ? { narrative: "追兵逼近，你需要决定怎样越过山路。", checkStat: "physique", difficulty: "hard",
      decisionBrief: { question: "怎样脱险？", stakes: "伙伴的安全" }, options: ["safe", "balanced", "risky"].map(id => ({ id, label: id, description: "穿越眼前山路" })) }
      : { narrative: "你同伙伴到河边捕鱼，第一次见到乡里之外的船队。", nextClock: "advance" });
  });
  const scene = await generateDynamicNarrativeScene(run, world, input, context(api));
  assert.equal(scene.attributeChange, undefined);
  const settled = await settleDynamicNarrativeScene(run, world, input, scene, context(api));
  assert.deepEqual(settled.attributeEffects, []);
  const text = JSON.stringify(captures[0]);
  assert.match(text, /发展过程|当前目标/);
  assert.doesNotMatch(text, /本段成长属性|本段行动|当前阶段：|世界卡|至少一项将|attributeChange/);
  run.narrative.dynamicCharacters.push({ id: "character:poison", name: "档案污染", description: "终身点册核账", status: "active", importance: "recurring", introducedAge: 0, lastSeenAge: 1, relatedFactIds: [], relatedRouteIds: [] });
  await generateDynamicNarrativeScene(run, world, input, context(api));
  assert.deepEqual(captures[0].messages ?? captures[0].input, captures.at(-1).messages ?? captures.at(-1).input);
  kind = "render_choice_prose";
  const choice = await generateDynamicNarrativeScene(run, world, input, context(api));
  assert.equal(choice.choiceCheck!.stat, "physique");
  assert.equal(choice.choiceCheck!.threshold, definition.progression!.choiceDifficulties![2]);
  advanceWithDynamicNarrativeScene(run, world, definition, { narrative: choice.narrative, patternIds: [], forceIds: [], participants: [], sceneAge: 1, createsDecision: true,
    decisionBrief: choice.decisionBrief, handoff: choice.handoff });
  run.nextMilestoneChoice!.check = choice.choiceCheck;
  const first = rollChoice(run, "balanced"); assert.deepEqual(rollChoice(run, "balanced"), first);
  run.choiceExecution!.outcome = { narrative: "你带伙伴穿过山路。", nextClock: "advance", effects: [] } as any;
  completeMilestoneDecision(run, { age: 1, title: "结果", summary: "你带伙伴穿过山路。", statChanges: {}, tags: [] }, "result:one", [], { narrativeWorld: definition });
  assert.equal(run.pendingLifeFinalization!.sourceEventId, "result:one");
  assert.equal(run.pendingActFinalization, undefined);
  assert.equal((await observeContinuousLife(run, world, "result:one", "你带伙伴穿过山路。", context(api))).decision, "ongoing");
});
for (const api of ["/chat/completions", "/responses"] as const) test("阶段素材切换、来源定位、协议纠错及通关后任务退出：" + api, async t => {
  const { run, pack, definition, input, context } = await fixture();
  const captures: any[] = [];
  let fail = true;
  t.mock.method(api === "/responses" ? OpenAI.Responses.prototype : OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    captures.push(structuredClone(payload));
    const nextClock = fail ? "invalid" : "advance";
    fail = false;
    return response(api, "render_scene_prose", { narrative: "你同伙伴走向新的地方，亲眼见到了城外的军营。", nextClock });
  });
  for (const act of pack.acts) {
    run.narrative.lifeActId = act.id;
    const ctx = context(api);
    // Poisoned legacy wrapping must not enter the current life request.
    ctx.narrativePlan!.actBackground = "已退出的旧幕卡与全线设定";
    const start = captures.length;
    await generateDynamicNarrativeScene(run, world, { ...input, act: { id: act.id } }, ctx);
    for (const payload of captures.slice(start)) {
      const messages = payload.messages?.slice(1) ?? payload.input;
      const materialText = messages.map((message: any) => message.content).join("\n");
      assert.equal(materialText.split(act.setting).length - 1, 1);
      assert.equal(materialText.split(act.development).length - 1, 1);
      assert.equal(materialText.split(act.goal).length - 1, 1);
      assert.doesNotMatch(materialText, /已退出的旧幕卡|当前幕：|本幕发展：|本幕目标：/);
      for (const other of pack.acts.filter(value => value.id !== act.id)) assert.ok(!materialText.includes(other.setting));
    }
    const fields = ctx.lastContextManifest!.fragments.filter(fragment => fragment.sourceType === "life-stage");
    assert.equal(fields.length, 3);
    for (const fragment of fields) {
      assert.equal(fragment.layer, "task");
      assert.ok(fragment.sourceIds.every(id => id.startsWith(`story-pack:${pack.id}:act:${act.id}#`)));
    }
  }
  assert.equal(captures.length, 4, "第一次协议纠错仅复用同一次材料");
  run.goalCompletion = { age: 40, evidence: "主角已经统一九州，开国建业。", sourceEventId: "completed", summary: "既定成就", continued: true };
  const ctx = { ...context(api), narrativePlan: buildNarrativePromptPlan(run, definition, null, "rendering") };
  await generateDynamicNarrativeScene(run, world, { ...input, goalCompletion: run.goalCompletion }, ctx);
  const payload = captures.at(-1), messages = payload.messages?.slice(1) ?? payload.input;
  const task = messages.at(-1).content;
  assert.match(task, /继续已通关的人生/);
  assert.match(task, /可能遇到的事物/);
  assert.doesNotMatch(task, /发展过程：|当前目标：/);
});

test("通关结尾失败后复用观察，通关可继续，死亡保留通关", async t => {
  const { run, definition, context, pack } = await fixture(); let observations = 0, endings = 0, endingFails = true;
  run.narrative.lifeActId = pack.acts[2].id;
  const source = "life:conquest";
  commitNarrativeMemory(run.narrative, { id: "memory:" + source, age: 45, text: "你统一九州，在天阙城建朝，成为开国之主。", factIds: [], characterIds: [], factionIds: [] });
  commitNarrativeEpisode(run, { sourceEventId: source, callId: source, age: 45, turnKind: "scene" });
  run.age = 45; run.pendingLifeFinalization = { sourceEventId: source, nextClock: "advance" };
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    const name = payload.tools?.[0]?.function.name ?? "";
    if (name === "observe_life") { observations++; return response("/chat/completions", name, { decision: "goal_completed", evidence: "主角已经统一建朝。" }); }
    if (endingFails) throw new Error("mock_ending_failure");
    endings++; return response("/chat/completions", "", {});
  });
  await assert.rejects(finishContinuousLife(run, world, definition, context(), async () => {}));
  assert.equal(run.goalCompletion!.sourceEventId, source);
  assert.equal(run.pendingLifeFinalization!.observation!.decision, "goal_completed");
  assert.equal(toClientRun(run).goalCompletion, undefined, "结尾尚未提交时继续按钮仍可重试本来源");
  endingFails = false;
  await finishContinuousLife(run, world, definition, context(), async () => {});
  assert.equal(observations, 1); assert.equal(endings, 1);
  assert.equal(run.ended, false); assert.ok(run.goalCompletion!.summary);
  const restored = JSON.parse(JSON.stringify(run));
  await finishContinuousLife(restored, world, definition, context(), async () => {});
  assert.equal(observations, 1); assert.equal(endings, 1);
  assert.equal(toClientRun(run).goalCompletion!.age, 45);
  run.goalCompletion!.continued = true;
  endContinuousLife(run, "晚年病故");
  assert.equal(run.outcome, "dead"); assert.equal(run.goalCompletion!.age, 45);
});

test("独立结算失败后读档复用正文，不再次生成故事", async t => {
  const { run, input, definition, pack, context } = await fixture(); let writers = 0, failSettlement = true;
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    const name = payload.tools[0].function.name;
    if (name.startsWith("resolve_")) {
      if (failSettlement) throw new Error("mock_settlement_failure");
      return response("/chat/completions", name, { effects: [] });
    }
    writers++; return response("/chat/completions", "render_scene_prose", { narrative: "你与乡邻一同赶集，见识了远方商旅带来的新器物。", nextClock: "hold" });
  });
  const envelope = { callId: "life:retry", source: "scene" as const, worldId: "ancient", currentAge: 0,
    backgroundAgeRange: input.backgroundAgeRange, act: { id: pack.acts[0].id, label: pack.acts[0].label, prompt: pack.acts[0].development },
    capabilities: ["background", "scene", "choice"] as Array<"background" | "scene" | "choice">, clock: { mode: "advance" as const, sameAgeTurnCount: 0, maxSameAgeTurns: 3 } };
  await assert.rejects(runNarrativeAgentTurn({ run, world, narrativeWorld: definition, context: context(), envelope,
    buildRenderInput: () => input, checkpoint: async () => {} }));
  assert.ok(run.pendingLifeTurn?.scene.narrative);
  const restored = JSON.parse(JSON.stringify(run)); failSettlement = false;
  const result = await runNarrativeAgentTurn({ run: restored, world, narrativeWorld: definition, context: context(), envelope,
    buildRenderInput: () => input, checkpoint: async () => {} });
  assert.equal(writers, 1); assert.deepEqual(result.scene.attributeEffects, []);
});

test("v26同年段数上限与实际死亡终局不依赖幕", async t => {
  const { run, definition, context } = await fixture();
  const source = "life:death";
  commitNarrativeMemory(run.narrative, { id: "memory:" + source, age: 19, text: "你在战场上受创，伤重身亡。", factIds: [], characterIds: [], factionIds: [] });
  commitNarrativeEpisode(run, { sourceEventId: source, callId: source, age: 19, turnKind: "scene" });
  run.age = 19; run.pendingLifeFinalization = { sourceEventId: source, nextClock: "advance" };
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    const name = payload.tools?.[0]?.function.name ?? "";
    return response("/chat/completions", name, name ? { decision: "dead", evidence: "实际正文已写明主角死亡。", deathCause: "战场伤重身亡" } : {});
  });
  await finishContinuousLife(run, world, definition, context(), async () => {});
  assert.equal(run.outcome, "dead"); assert.equal(run.goalCompletion, undefined); assert.equal(run.ended, true);
  const frame = { callId: "time", source: "scene" as const, worldId: "ancient", currentAge: 20, backgroundAgeRange: { fromAge: 21, toAge: 23 },
    act: { id: "source", label: "人生", prompt: "" }, capabilities: [], clock: { mode: "hold" as const, sameAgeTurnCount: 3, maxSameAgeTurns: 3 } };
  assert.equal(resolveNarrativeTurnTime(frame).sceneAge, 21);
});

test("v26多年日常被求生截断时仅重绘实际区间，不要求人物或成长意向", async t => {
  const { run, context } = await fixture(); run.age = 2;
  run.survivalCrisis = { cause: "病势加重" } as any;
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    assert.equal(payload.tools[0].function.name, "render_background_segment");
    assert.equal(payload.tools[0].function.parameters.properties.attributeChange, undefined);
    assert.equal(payload.tools[0].function.parameters.properties.participants, undefined);
    return response("/chat/completions", "render_background_segment", { narrative: "你病了几日，家人守在床边，等待选择怎样求医。" });
  });
  const result = await renderInterruptedBackground(run, world, context(), 1, []);
  assert.deepEqual(result.participants, []); assert.ok(result.assetActivity);
});

for (const api of ["/chat/completions", "/responses"] as const) test("幕概述替换旧历史，两次换幕不重复观察、年代压缩或结局：" + api, async t => {
  let { run, definition, pack, context, input } = await fixture();
  let observations = 0, summaries = 0, failSummary = true;
  const captures: any[] = [];
  const save = (source: string, narrative: string, age: number, turnKind: "origin" | "scene" = "scene") => {
    run.age = age;
    commitNarrativeMemory(run.narrative, { id: "memory:" + source, age, text: narrative, factIds: [], characterIds: [], factionIds: [] });
    return commitNarrativeEpisode(run, { sourceEventId: source, callId: source, age, turnKind });
  };
  save("birth", "你出生于西洲。", 0, "origin");
  save("first-road", "你经历了流亡，结识伙伴。", 10);
  save("first-base", "你已经取得河边渡寨，带领三百部众驻守。", 12);
  const handoff = prepareLifeActCuration(run, pack.acts[0].id);
  const period = { ...handoff, purpose: undefined };
  assert.equal(prepareNarrativeMemoryCuration(run), undefined);
  assert.equal(applyNarrativeMemoryCuration(run, period, { summary: "旧年代摘要，不应跟随到下一幕。" }), false);
  // An existing v27 archive may contain a period digest from before this change.
  run.narrative.memoryDigests.push({ id: "old-period", scope: "run", scopeId: pack.acts[0].id, format: "effective_facts",
    revision: 1, throughEpisodeId: handoff.throughEpisodeId, coveredEpisodeIds: handoff.episodeIds,
    summary: "旧年代摘要，不应跟随到下一幕。", activeFactIds: [], historicalFactIds: [], characterIds: [], updatedAt: 1 });
  const restoredHistory = buildNarrativeStoryHistory(run.narrative, run.turnRecords);
  assert.equal(restoredHistory.summary, undefined);
  assert.equal(restoredHistory.episodes.length, 3, "旧年代覆盖不再隐藏本幕原文");
  assert.match(handoff.episodes[0].narrative, /经历了流亡/);
  assert.equal(handoff.episodeIds.length, 3);
  run.pendingLifeFinalization = { sourceEventId: "first-base", nextClock: "hold" };
  t.mock.method(api === "/responses" ? OpenAI.Responses.prototype : OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    captures.push(structuredClone(payload));
    const tool = payload.tools[0].function ?? payload.tools[0];
    const body = JSON.stringify(payload.messages ?? payload.input);
    if (tool.name === "observe_life") {
      observations++;
      const current = pack.acts.find(act => act.id === run.narrative.lifeActId)!;
      assert.equal(body.split(current.goal).length - 1, 1);
      for (const act of pack.acts) assert.ok(!body.includes(act.development));
      assert.ok(!body.includes(definition.storyBible));
      for (const act of pack.acts.filter(act => act.id !== current.id)) assert.ok(!body.includes(act.goal));
      return response(api, tool.name, { decision: "goal_completed", evidence: "实际阶段结果已成立。" });
    }
    if (tool.name === "render_background_prose") {
      assert.match(body, /第一幕概述/);
      assert.match(body, /你已夺两城/);
      assert.doesNotMatch(body, /旧年代摘要|你出生于西洲|你经历了流亡|人物重要经历/);
      assert.match(body, /截至12岁的地位与资源/);
      assert.equal(body.split("第一幕概述").length - 1, 1);
      return response(api, "render_scene_prose", { narrative: "你率军向新的城池进发。", nextClock: "advance" });
    }
    assert.equal(tool.name, "curate_narrative_memory", "中间换幕不能请求整局结尾或规划器");
    const system = payload.instructions ?? payload.messages[0].content;
    assert.match(system, /简短整理主角在本幕结束时的地位与资源/);
    assert.doesNotMatch(JSON.stringify(payload), /晋江爽文|文笔凌厉|禁止重复描写粮册/);
    assert.doesNotMatch(system, /200—300字|大事记/);
    assert.equal(tool.description, "提交主角在本幕结束时的地位与资源概述。");
    assert.equal(tool.parameters.properties.summary.description, "一段简短的幕末现状，依据实际正文填写。");
    assert.match(body, /整理时点：本幕结束，主角\d+岁/);
    assert.match(body, /本幕已提交的实际正文/);
    assert.doesNotMatch(body, /旧年代摘要|不属于本幕|未来目标|本时段：/);
    if (failSummary) throw new Error("mock_summary_failure");
    summaries++;
    return response(api, tool.name, { summary: summaries === 1 ? "第一幕概述：你统带三百人，已据河边渡寨。" : "第二幕概述：你统领西洲两城及关道。" });
  });
  await assert.rejects(finishContinuousLife(run, world, definition, context(api), async () => {}));
  assert.equal(run.narrative.lifeActId, pack.acts[0].id);
  assert.equal(run.pendingLifeFinalization!.observation!.decision, "goal_completed");
  run = JSON.parse(JSON.stringify(run));
  run.narrative = ensureNarrativeRunState(run.narrative, true, run.age);
  failSummary = false;
  const checkpoints: any[] = [];
  await finishContinuousLife(run, world, definition, context(api), async () => { checkpoints.push(structuredClone(run)); });
  assert.equal(observations, 1); assert.equal(summaries, 1);
  assert.equal(run.age, 12); assert.equal(run.narrative.sceneClock.mode, "hold");
  assert.equal(run.narrative.lifeActId, pack.acts[1].id);
  assert.equal(run.narrative.actRuntime, undefined); assert.equal(run.goalCompletion, undefined);
  assert.equal(applyNarrativeMemoryCuration(run, period, { summary: "晚返回旧年代摘要" }), false);
  const afterFirst = buildNarrativeStoryHistory(run.narrative, run.turnRecords);
  assert.equal(afterFirst.episodes.length, 0);
  assert.match(afterFirst.summary!.text, /第一幕概述/);
  assert.doesNotMatch(afterFirst.summary!.text, /旧年代摘要|经历了流亡/);
  const saved = checkpoints.find(value => value.pendingLifeFinalization && value.narrative.memoryDigests.some((digest: any) => digest.scope === "act"))!;
  const currentRun = run; run = saved;
  await finishContinuousLife(run, world, definition, context(api), async () => {});
  assert.equal(summaries, 1); assert.equal(run.narrative.lifeActId, pack.acts[1].id);
  run = currentRun;
  save("second-city", "你已夺两城，西洲各部听你调遣。", 25);
  const work = prepareNarrativeMemoryCuration(run);
  assert.ok(!work, "新幕也不启用按年压缩");
  const plan = buildNarrativePromptPlan(run, definition, null, "rendering")!;
  assert.equal(plan.actBackground, undefined);
  assert.equal(plan.lifeStage!.goal, pack.acts[1].goal);
  assert.equal(plan.lifeStage!.setting, pack.acts[1].setting);
  await generateDynamicNarrativeScene(run, world, { ...input, act: { id: pack.acts[1].id } },
    { ...context(api), narrativePlan: plan });
  run.pendingLifeFinalization = { sourceEventId: "second-city", nextClock: "advance" };
  await finishContinuousLife(run, world, definition, context(api), async () => {});
  assert.equal(run.narrative.lifeActId, pack.acts[2].id);
  assert.equal(run.age, 25); assert.equal(run.goalCompletion, undefined);
  const history = buildNarrativeStoryHistory(run.narrative, run.turnRecords);
  assert.equal(history.episodes.length, 0);
  for (const text of ["第一幕概述", "第二幕概述"]) assert.equal(history.summary!.text.split(text).length - 1, 1);
  const secondSummaryRequest = captures.filter(payload => (payload.tools[0].function ?? payload.tools[0]).name === "curate_narrative_memory").at(-1);
  assert.doesNotMatch(JSON.stringify(secondSummaryRequest), /第一幕概述|你出生于西洲|经历了流亡/);
  assert.equal(run.narrative.memoryDigests.find(digest => digest.scope === "act" && digest.scopeId === pack.acts[0].id)!.summary, "第一幕概述：你统带三百人，已据河边渡寨。");
});

for (const api of ["/chat/completions", "/responses"] as const) test("五属性挑战复用三档概率和单次掷点，存档重试保持原结果：" + api, async t => {
  const { run, input, definition, context } = await fixture();
  let stat = "intelligence", difficulty = "normal";
  t.mock.method(api === "/responses" ? OpenAI.Responses.prototype : OpenAI.Chat.Completions.prototype, "create", async () => response(api, "render_choice_prose", {
    narrative: "敌军把守前路，你需要决定突破封锁的办法。", checkStat: stat, difficulty,
    decisionBrief: { question: "怎样突破封锁？", stakes: "部众的安全" },
    options: ["safe", "balanced", "risky"].map(id => ({ id, label: id, description: "率部突破封锁" }))
  }));
  const successes = new Set<boolean>();
  for (stat of ["intelligence", "charisma", "family", "fortune", "physique"]) {
    for (difficulty of ["easy", "normal", "hard"]) {
      const scene = await generateDynamicNarrativeScene(run, world, input, context(api));
      assert.equal(scene.choiceCheck!.stat, stat);
      assert.equal(scene.choiceCheck!.threshold, definition.progression!.choiceDifficulties![["easy", "normal", "hard"].indexOf(difficulty)]);
      const source = structuredClone(run);
      advanceWithDynamicNarrativeScene(source, world, definition, { ...scene, sceneAge: input.sceneAge });
      source.nextMilestoneChoice!.check = scene.choiceCheck;
      assert.equal(source.nextMilestoneChoice!.mode, "check");
      for (const decision of ["safe", "balanced", "risky"] as const) {
        for (const value of [0, 1000]) {
          const copy = structuredClone(source);
          copy.stats[stat as keyof typeof copy.stats] = value;
          copy.nextMilestoneChoice!.check = prepareChoiceCheck(copy, definition, { stat: stat as any, difficulty: scene.choiceCheck!.threshold });
          const roll = rollChoice(copy, decision);
          successes.add(roll.success);
          const restored = JSON.parse(JSON.stringify(copy));
          assert.deepEqual(rollChoice(restored, decision), roll);
          assert.deepEqual(restored.choiceExecution.roll, roll);
        }
      }
    }
  }
  assert.deepEqual([...successes].sort(), [false, true]);
});

for (const api of ["/chat/completions", "/responses"] as const) test("最终请求的工具时间统一投影，结果只使用待选年龄：" + api, async t => {
  const { run, input, context } = await fixture();
  const captures: any[] = [];
  let kind = "render_scene_prose";
  t.mock.method(api === "/responses" ? OpenAI.Responses.prototype : OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    captures.push(payload);
    return response(api, kind, kind === "render_choice_prose" ? {
      narrative: "敌军封住渡口，你需要决定怎样突围。", checkStat: "physique", difficulty: "normal",
      decisionBrief: { question: "怎样突围？", stakes: "部众的安全" },
      options: ["safe", "balanced", "risky"].map(id => ({ id, label: id, description: "率部突破封锁" }))
    } : { narrative: "你同伙伴前往河边，修好了搁浅的渡船。", nextClock: "hold" });
  });
  for (const frame of [
    { currentAge: 5, clock: { mode: "advance" as const, sameAgeTurnCount: 0, maxSameAgeTurns: 3 }, backgroundAgeRange: { fromAge: 6, toAge: 8 } },
    { currentAge: 12, clock: { mode: "hold" as const, sameAgeTurnCount: 1, maxSameAgeTurns: 3 }, backgroundAgeRange: { fromAge: 13, toAge: 15 } },
    { currentAge: 15, clock: { mode: "hold" as const, sameAgeTurnCount: 3, maxSameAgeTurns: 3 }, backgroundAgeRange: { fromAge: 16, toAge: 18 } }
  ]) {
    const time = resolveNarrativeTurnTime(frame as any);
    run.age = frame.currentAge;
    run.ageStage = resolveAgeStageByWorld(world, run.age);
    for (kind of ["render_background_prose", "render_scene_prose", "render_choice_prose"]) {
      const result = await generateDynamicNarrativeScene(run, world, { ...input, ...time }, context(api));
      assert.equal(result.turnKind, kind === "render_background_prose" ? "background" : "scene");
      assert.equal(Boolean(result.createsDecision), kind === "render_choice_prose");
      const payload = captures.at(-1);
      const messages = payload.messages?.slice(1) ?? payload.input;
      const text = messages.map((message: any) => message.content).join("\n");
      assert.doesNotMatch(text, /你目前\d+岁/);
      assert.ok(text.includes(`故事或抉择的本段时间：${time.sceneAge}岁（${resolveAgeStageByWorld(world, time.sceneAge).label}）`));
      assert.ok(text.includes(`日常的本段时间：${frame.backgroundAgeRange.fromAge}—${frame.backgroundAgeRange.toAge}岁`));
      assert.equal(text.split("故事或抉择的本段时间：").length - 1, 1);
      assert.equal(text.split("日常的本段时间：").length - 1, 1);
      assert.match(payload.instructions ?? payload.messages[0].content, /按该工具对应的本段时间写作/);
    }
  }
  run.age = 50;
  run.nextMilestoneChoice = { age: 16 } as any;
  kind = "render_decision_outcome";
  const ctx = context(api);
  ctx.narrativePlan = { ...ctx.narrativePlan!, task: "decision" };
  await renderDirectedDecisionNarrative(run, world, { decision: "balanced", label: "突围", description: "率部穿越封锁", roll: { success: false } as any }, ctx);
  const payload = captures.at(-1);
  const messages = payload.messages?.slice(1) ?? payload.input;
  const text = messages.map((message: any) => message.content).join("\n");
  assert.match(text, /本段年龄：16岁/);
  assert.doesNotMatch(text, /50岁|日常的本段时间|故事或抉择的本段时间/);
  assert.match(text, /检定结果：失败/);
});

for (const version of [28, 29] as const) test("轻量幕的完整来源不被240条保留窗口裁掉，同年抉择交接只供应一次：v" + version, async () => {
  const { run, pack } = await fixture(version);
  for (let i = 0; i < 245; i++) {
    const source = "long:" + i;
    commitNarrativeMemory(run.narrative, { id: "memory:" + source, age: 20, text: "本幕实际经历" + i, factIds: [], characterIds: [], factionIds: [] });
    commitNarrativeEpisode(run, { sourceEventId: source, callId: source, turnKind: "scene", age: 20 });
  }
  assert.equal(run.narrative.episodes.length, 245);
  assert.match(prepareLifeActCuration(run, pack.acts[0].id).episodes[0].narrative, /本幕实际经历0/);
  const first = run.narrative.episodes[0], second = run.narrative.episodes[1];
  const background = "你要决定如何走出山谷。";
  first.turnId = "bg"; second.turnId = "result";
  run.turnRecords.push({ turnId: "bg", age: 20, narrative: background } as any,
    { turnId: "result", age: 20, narrative: "你带伙伴走出了山谷。", choice: { background }, choiceOutcome: { label: "走山路", description: "绕过谷口" }, decisionResult: { roll: { success: true } } } as any);
  const history = buildNarrativeStoryHistory(run.narrative, run.turnRecords);
  const rendered = JSON.stringify(history.episodes);
  assert.equal(rendered.split(background).length - 1, 1);
  assert.match(rendered, /走山路/); assert.match(rendered, /success/);
});

test("待选和求生解决前不观察或换幕，晚返回摘要不覆盖已经完成的幕概述", async t => {
  const { run, pack, definition, context } = await fixture();
  const source = "ready";
  commitNarrativeMemory(run.narrative, { id: "memory:" + source, age: 20, text: "你已取得驻地。", factIds: [], characterIds: [], factionIds: [] });
  commitNarrativeEpisode(run, { sourceEventId: source, callId: source, age: 20, turnKind: "scene" });
  const handoff = prepareLifeActCuration(run, pack.acts[0].id);
  const late = { ...handoff, purpose: undefined };
  assert.ok(applyNarrativeMemoryCuration(run, handoff, { summary: "你据守渡寨，拥有一百部众。" }));
  assert.equal(applyNarrativeMemoryCuration(run, late, { summary: "晚返回的办理经过" }), false);
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async () => { throw new Error("should_not_request"); });
  run.pendingLifeFinalization = { sourceEventId: source, nextClock: "advance" };
  run.nextMilestoneChoice = { age: 20 } as any;
  await finishContinuousLife(run, world, definition, context(), async () => { assert.fail("should_not_commit"); });
  delete run.nextMilestoneChoice;
  run.survivalCrisis = { id: "crisis" } as any;
  await finishContinuousLife(run, world, definition, context(), async () => { assert.fail("should_not_commit"); });
  assert.equal(run.narrative.lifeActId, pack.acts[0].id);
  assert.equal(run.pendingLifeFinalization.observation, undefined);
});

for (const api of ["/chat/completions", "/responses"] as const) test("三幕新局退出固定年压缩、补压及重试，终局也不另补年代摘要：" + api, async t => {
  const { run, context, pack } = await fixture();
  let requests = 0;
  t.mock.method(api === "/responses" ? OpenAI.Responses.prototype : OpenAI.Chat.Completions.prototype, "create", async () => { requests++; throw new Error("unexpected_period_request"); });
  for (const age of [0, 10, 20, 90]) {
    run.age = age;
    const source = "period-disabled:" + age;
    commitNarrativeMemory(run.narrative, { id: "memory:" + source, age, text: "你在本幕经历了新的事情。", factIds: [], characterIds: [], factionIds: [] });
    commitNarrativeEpisode(run, { sourceEventId: source, callId: source, age, turnKind: "scene" });
    assert.equal(prepareNarrativeMemoryCuration(run), undefined);
    assert.equal(prepareNarrativeMemoryCuration(run, run.narrative.episodes.map(episode => episode.id)), undefined);
    scheduleCommittedNarrativeCuration({ ...context(api), usageScope: { sessionId: "test-only", runId: run.runId } }, run, world);
  }
  const handoff = prepareLifeActCuration(run, pack.acts[0].id);
  assert.equal(handoff.episodeIds.length, 4);
  await assert.rejects(generateNarrativeMemoryCuration(context(api), run, world, { ...handoff, purpose: undefined }), /period_curation_disabled/);
  assert.equal(applyNarrativeMemoryCuration(run, { ...handoff, purpose: undefined }, { summary: "旧任务晚返回" }), false);
  run.ended = true;
  assert.equal(prepareNarrativeMemoryCuration(run), undefined);
  scheduleCommittedNarrativeCuration({ ...context(api), usageScope: { sessionId: "test-only", runId: run.runId } }, run, world);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 0);
  assert.equal(buildNarrativeStoryHistory(run.narrative, run.turnRecords).episodes.length, 4);
});
