import assert from "node:assert/strict";
import test from "node:test";
import OpenAI from "openai";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createDefaultGameplayTuning, type WorldConfig, type DifficultyConfig } from "@reroll/shared";
import { createRun, advanceWithDynamicNarrativeScene, applyDirectedClosureRequest, dynamicBackgroundAttributePolicy, approveNarrativeAttributeOutcome, settleNarrativeBackgroundOutcomes, toPublicMilestoneChoice, applyDirectNarrativeDecision, applyMilestoneDecisionAndAdvance, completeMilestoneDecision, resolveNarrativeStatTiers } from "../engine.js";
import { loadNarrativeWorldDefinition, readContentBundle, validateNarrativeWorldFactContract } from "../content.js";
import { contentBundleSchema } from "../schema.js";
import { validateNarrativeStoryPack } from "../story-packs.js";
import { loadNarrativeStoryPack } from "./legacy-story-fixture.js";
import { resolveNarrativeExperience } from "../narrative-experience.js";
import { ensureNarrativeActRuntime, ensureNarrativeRunState, buildNarrativePromptPlan } from "../narrative.js";
import { generateDynamicNarrativeScene, generateNarrativeActWorldCard, observeNarrativeAct, planNextEventFlow, planNextEventUnit, settleDynamicNarrativeScene, renderDirectedDecisionNarrative, renderInterruptedBackground, type NarrativeContext } from "../ai.js";
import { prepareChoiceCheck, rollChoice, selectDirectChoice, canOpenChoiceSurvival } from "../choice-check.js";
import { currentEventFlowStep, eventFlowRoles, eventFlowRenderInput, eventFlowResult, applyEventFlowResultItems,
  availableNextEventFlows, availableNextEventUnits, validateEventFlowBindings, validateNarrativeEventFlow,
  visibleEventDecisionOptions, eventFlowAttributeRewards, eventFlowEnding, effectiveAttributeRewards } from "./event-flow.js";
import { eventFlowRuntimeVersion, canAdvanceEventFlowVersion } from "./event-flow.js";
import { eventWritingRoleIds, prepareEventFlowLifeInterval } from "./event-flow.js";
import { eventAssetCandidates, eventAssetLocationReferences, applyEventAssetChanges, presetAssetStateProjection } from "./event-assets.js";
import { stageNarrativeAssetRound, preparePresetGroupAssetBatch } from "./asset-buffer.js";
import { runNarrativeAgentTurn, runNarrativeAgentDecision, synchronizeNarrativeAssetBatch } from "./runtime.js";
import { commitNarrativeActOutline, parseNarrativeActWorldCard, parseEventActPreparation } from "./act-outline.js";
import { applyActPreparationResult, eventActPreparationScope } from "./act-preparation.js";
import { ensureCurrentEventFlow, finishPendingNarrativeActEvent } from "./finalization.js";
import { hostingFixture, eventHostingFixture, writerChangeFixture } from "./hosting-fixture.js";
import { dynamicSceneAttributePolicy } from "../engine.js";
import { commitNarrativeEpisode, runNarrativeTurnTransaction } from "./commit.js";
import { narrativeEventGroupProse } from "./observation.js";
import { commitNarrativeMemory } from "../narrative-memory.js";
import { resolveNarrativeLifeGrowthStat, resolveNarrativeLifeGrowthAction } from "./life.js";
import { appendTurnRecords, refreshLatestNarrativeAssetSnapshot } from "../engine.js";
import { composeNarrativeContext } from "./context/orchestrator.js";
import { initializePresetCharacter } from "./character-state.js";

test("幕初三种范围分别约束命名、初值及地点，非法初值原子拒绝", async () => {
  const { run, pack, act } = await fixture(0, "base-established", "ancient.sovereign-rise", true);
  const scope = eventActPreparationScope(run, act.id);
  assert.deepEqual(scope.initialCharacterIds, []);
  assert.deepEqual(scope.namingRoleIds, []);
  assert.deepEqual(scope.locationReferences, []);
  assert.equal(Object.hasOwn(scope, "inventory"), false);
  delete run.narrative.actRuntime!.outline;
  run.narrative.actRuntime!.preparation = { requestId: "empty-init", status: "pending", bufferedTurns: 0 };
  const prepared = parseEventActPreparation(eventHostingFixture(), act.id,
    { objective: act.objective!, closureMeaning: act.closureMeaning! });
  const before = structuredClone(run.narrative);
  prepared.characterInitialStates = [{ roleId: "mother", goal: "旧目标", forces: "旧力量", relationships: "旧关系" }];
  assert.throws(() => applyActPreparationResult(run, act.id, "empty-init", prepared), /event_character_initial_states_invalid/);
  assert.deepEqual(run.narrative, before);
  prepared.characterInitialStates = [];
  assert.equal(applyActPreparationResult(run, act.id, "empty-init", prepared), true);
  const profileId = eventFlowRoles(pack.eventFlow!, act.id).find(role => role.kind === "character")!.id;
  delete run.narrative.eventFlow!.characterProfiles![profileId].initialState;
  const pending = eventActPreparationScope(run, act.id);
  assert.deepEqual(pending.initialCharacterIds, [profileId]);
  assert.deepEqual(pending.locationReferences.map(place => place.roleId), pack.eventFlow!.roles.filter(role => role.kind === "location").map(role => role.id));
  delete run.narrative.actRuntime!.outline;
  run.narrative.actRuntime!.preparation = { requestId: "position", status: "pending", bufferedTurns: 0 };
  const proposal = parseEventActPreparation({ ...eventHostingFixture(), characterInitialStates: [{ roleId: profileId,
    goal: "维持生计", forces: "乡邻", relationships: "同住乡里", locationRoleId: "unknown-place" }] }, act.id,
    { objective: act.objective!, closureMeaning: act.closureMeaning! });
  const unchanged = structuredClone(run.narrative);
  assert.throws(() => applyActPreparationResult(run, act.id, "position", proposal), /event_character_initial_location_invalid/);
  assert.deepEqual(run.narrative, unchanged);
  delete proposal.characterInitialStates[0].locationRoleId;
  assert.equal(applyActPreparationResult(run, act.id, "position", proposal), true, "位置未知可以省略");
});

test("第三幕复用已初始化人物，两种 provider 收到空初始化范围并可正常提交", async (t) => {
  for (const apiPath of ["/chat/completions", "/responses"]) await t.test(apiPath, async (t) => {
    const { run, pack, definition } = await fixture(0, "base-established", "ancient.sovereign-rise", true);
    for (const role of eventFlowRoles(pack.eventFlow!, pack.acts[2].id).filter(role => role.kind === "character")) {
      initializePresetCharacter(run.narrative, role.id, { goal: "维持既有事业", forces: "本部伙伴", relationships: "已成的联军关系" });
    }
    const act = definition.mainlineActs![2];
    run.narrative.actRuntime = { ...run.narrative.actRuntime!, actId: act.id, outline: undefined,
      preparation: { requestId: "third", status: "pending", bufferedTurns: 0 } };
    const scope = eventActPreparationScope(run, act.id);
    assert.deepEqual(scope.initialCharacterIds, []);
    const previous = structuredClone(run.narrative.eventFlow!.characterProfiles);
    const respond = (payload: any) => {
      const messages = apiPath === "/responses" ? payload.input : payload.messages;
      const task = messages.map((message: any) => message.content).join("\n");
      assert.match(task, /待初始化的人物 ID：\[\]/);
      assert.ok(!task.includes("人物初值可引用地点："));
      assert.ok(!task.includes("库存"));
      const args = { ...eventHostingFixture(), flowBindings: scope.namingRoleIds.map(roleId => ({roleId,name:"新名"+roleId})) };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? {output:[{type:"function_call",name:"plan_act_world_card",arguments:JSON.stringify(args),call_id:"third"}]}
        : reply("plan_act_world_card", args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (payload: any) => respond(payload));
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => respond(payload));
    const result = await generateNarrativeActWorldCard(run, world, {callId:"third",source:"scene",worldId:world.id,currentAge:run.age,
      backgroundAgeRange:{fromAge:run.age,toAge:run.age},act,capabilities:["scene"],clock:run.narrative.sceneClock},
      {...context,providerConfig:{...context.providerConfig!,apiPath:apiPath as any},narrativePlan:buildNarrativePromptPlan(run,definition,null,"planning")!});
    assert.ok("outline" in result);
    assert.equal(result.outline.closureMeaning, pack.acts[2].payoffMeaning);
    assert.equal(applyActPreparationResult(run, act.id, "third", result), true);
    assert.deepEqual(run.narrative.eventFlow!.characterProfiles, previous);
  });
});

test("事件幕初只读作者范围及公共基础，规则由引擎保存；非事件流程仍用原选择", async () => {
  const { run, definition, pack, act } = await fixture(0, "base-established", "ancient.sovereign-rise", true);
  delete run.narrative.actRuntime!.outline;
  const card = (id: string, content: string, kind: "world_rule" | "practice", contextRole: "knowledge" | "foundation" = "knowledge") =>
    ({ id, content, title: id, kind, priority: 100, contextRole, placement: "scenario" as const });
  definition.worldCards = [card("public", "PUBLIC_FOUNDATION", "world_rule", "foundation"),
    card("global", "GLOBAL_RULE", "world_rule"), card("act", "CURRENT_ACT", "practice"),
    card("wrong-route", "OTHER_ROUTE_RULE", "world_rule"), card("future", "FUTURE_ACT", "practice")];
  const snapshot = (definition as any).storyPack;
  snapshot.worldCardRefs = ["global"]; snapshot.acts[0].worldCardRefs = ["act"];
  snapshot.acts[1].worldCardRefs = ["future"];
  const initial = buildNarrativePromptPlan(run, definition, null, "planning")!;
  assert.deepEqual(initial.activeWorldCardSources!.map(card => card.id), ["public", "global", "act"]);
  const text = composeNarrativeContext({ plan: initial, task: "planning", planningPurpose: "initial", taskPrompt: "幕初" }).renderedContext;
  assert.ok(text.includes("CURRENT_ACT") && !text.includes("OTHER_ROUTE_RULE") && !text.includes("FUTURE_ACT"));
  const rules = initial.activeWorldCardSources!.filter(card => card.kind === "world_rule")
    .map(card => ({ id: card.id, title: card.title!, text: card.text }));
  const prepared = parseEventActPreparation(eventHostingFixture(), act.id,
    { objective: act.objective!, closureMeaning: act.closureMeaning! }, rules);
  assert.deepEqual(prepared.outline.worldRules, rules);
  const origin = buildNarrativePromptPlan(run, definition, null, "origin")!;
  assert.deepEqual(origin.activeWorldCardSources!.map(card => card.id), ["public", "global"]);
  run.narrative.actRuntime!.outline = prepared.outline;
  const rendering = buildNarrativePromptPlan(run, definition, null, "rendering", { eventWorldCardRefs: ["global", "act", "act"] })!;
  const renderingText = composeNarrativeContext({ plan: rendering, task: "rendering", taskPrompt: "本段事件" }).renderedContext;
  assert.equal(renderingText.split("GLOBAL_RULE").length - 1, 1, "幕规则与单元引用重合时不重复供应");
  assert.deepEqual(rendering.eventWorldCards!.map(card => card.id), ["act"]);
  delete run.narrative.actRuntime!.outline;
  delete snapshot.eventFlow;
  assert.ok(buildNarrativePromptPlan(run, definition, null, "planning")!.activeWorldCardSources!.some(card => card.id === "wrong-route"), "非事件流程保留原选择行为");
  const invalid = structuredClone(pack);
  invalid.eventFlow!.groups[0].events[0].worldCardRefs = ["missing-card"];
  const realWorld = (await loadNarrativeWorldDefinition("ancient"))!;
  assert.throws(() => validateNarrativeStoryPack(invalid, realWorld), /event_world_card_reference_invalid/);
});

test("当前事件资料贯通真实正文请求，不进入稳定前缀或下一单元、外部生活", async t => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async t => {
    const { run, definition, act } = await fixture(1, "army-building", "ancient.sovereign-rise", true);
    run.narrative.eventFlow!.eventIndex = 0;
    const step = currentEventFlowStep(run)!;
    step.event.actions = "CURRENT_UNIT_PROCESS";
    step.event.situation = "";
    const selected = step.event.worldCardRefs!;
    definition.worldCards!.find(card => card.id === selected[0])!.content = "TRAINING_SELECTED_TEXT";
    definition.worldCards!.find(card => card.id === selected[1])!.content = "SIEGE_SELECTED_TEXT";
    definition.worldCards!.find(card => card.id === "ancient.domain.jianghu.schools")!.content = "UNSELECTED_TEXT";
    const requests: any[] = [];
    const respond = async (payload: any) => {
      const tool = payload.tools[0].function ?? payload.tools[0];
      const args = tool.name === "render_scene_prose" ? { narrative: "你护送居民通过险路，前后队接应撤回。", nextClock: "hold" }
        : { effects: [{ stat: "physique", direction: "up", band: "light" }] };
      if (tool.name === "render_scene_prose") requests.push(structuredClone(payload));
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "material" }] } : reply(tool.name, args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
    const envelope = { callId: "materials", source: "scene", worldId: run.worldId, currentAge: run.age,
      backgroundAgeRange: { fromAge: run.age, toAge: run.age }, act, actOutline: run.narrative.actRuntime!.outline, capabilities: ["scene"],
      storyPatterns: [], socialForces: [], focusReferences: [], statTiers: resolveNarrativeStatTiers(run.stats), clock: run.narrative.sceneClock } as any;
    const generated = await runNarrativeAgentTurn({ run, world, narrativeWorld: definition,
      context: { ...context, providerConfig: { ...context.providerConfig, apiPath } }, envelope,
      buildRenderInput: () => ({ act, presentation: "scene", allowedTurnKinds: ["scene"],
        socialForces: [], storyPatterns: [], knownCharacters: [], statTiers: envelope.statTiers,
        attributePolicy: dynamicSceneAttributePolicy(), backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run) }) });
    assert.deepEqual(generated.eventWorldCards.map(card => card.id), selected);
    const first = JSON.stringify(requests[0]);
    assert.equal(first.split("TRAINING_SELECTED_TEXT").length - 1, 1);
    assert.equal(first.split("SIEGE_SELECTED_TEXT").length - 1, 1);
    assert.ok(!first.includes("UNSELECTED_TEXT"));
    assert.equal(first.split("CURRENT_UNIT_PROCESS").length - 1, 1);
    assert.ok(first.includes("本段行动："));
    assert.ok(!first.includes("本段新增条件："));
    assert.ok(first.includes("本单元给定的剧情事实与结果继续有效"));
    assert.ok(!first.includes("写主角一段富有变化的日常生活经历"));
    const plan = buildNarrativePromptPlan(run, definition, null, "rendering", { eventWorldCardRefs: selected })!;
    const composition = composeNarrativeContext({ plan, task: "rendering", taskPrompt: "当前事件" });
    assert.ok(!composition.stableContext.includes("TRAINING_SELECTED_TEXT"));
    assert.ok(composition.activeContext.includes("TRAINING_SELECTED_TEXT"));
    for (const task of ["background", "rendering"] as const) {
      const next = composeNarrativeContext({ plan: buildNarrativePromptPlan(run, definition, null, task)!, task, taskPrompt: "后续任务" });
      assert.ok(!next.renderedContext.includes("TRAINING_SELECTED_TEXT") && !next.renderedContext.includes("SIEGE_SELECTED_TEXT"));
    }
    run.age++;
    const ctx = { ...context, providerConfig: { ...context.providerConfig, apiPath }, narrativePlan: buildNarrativePromptPlan(run, definition, null, "rendering") };
    await generateDynamicNarrativeScene(run, world, { act, presentation: "scene", sceneAge: run.age,
      backgroundAgeRange: { fromAge: run.age, toAge: run.age }, flowEvent: eventFlowRenderInput(run, step),
      socialForces: [], knownCharacters: [], statTiers: envelope.statTiers, attributePolicy: dynamicSceneAttributePolicy() } as any, ctx);
    assert.ok(!JSON.stringify(requests[1]).includes("TRAINING_SELECTED_TEXT"));
    const system = (request: any) => request.instructions ?? request.messages.filter((m: any) => m.role === "system");
    assert.deepEqual(system(requests[0]), system(requests[1]));
    assert.deepEqual(requests[0].tools, requests[1].tools);
    const stable = (request: any) => (request.input ?? request.messages).find((m: any) => typeof m.content === "string" && m.content.startsWith("【长期设定】"));
    assert.deepEqual(stable(requests[0]), stable(requests[1]));
  });
});

test("抉择恢复与结果重试沿用已冻结资料，不重新查卡或掷点", async t => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async t => {
    const { run, definition } = await fixture(1, "attack-county", "ancient.sovereign-rise", true);
    run.narrative.eventFlow!.eventIndex = 1;
    const step = currentEventFlowStep(run)!;
    const cards = buildNarrativePromptPlan(run, definition, null, "rendering", { eventWorldCardRefs: step.event.worldCardRefs })!.eventWorldCards!;
    cards[0].text = "FROZEN_ACTION_TEXT";
    advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
      narrative: "你带部众抵达县城外，面对这次攻城的取舍。", createsDecision: true,
      eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "pending" } });
    run.pendingDynamicScene!.eventWorldCards = structuredClone(cards);
    run.nextMilestoneChoice!.check = prepareChoiceCheck(run, definition, (step.event as any).check);
    const roll = rollChoice(run, "safe");
    const selected = (step.event as any).options.find((option: any) => option.id === "safe");
    selected[roll.success ? "success" : "failure"].attributeRewards = { physique: 1 };
    const restored = JSON.parse(JSON.stringify(run)) as typeof run;
    definition.worldCards!.find(card => card.id === cards[0].id)!.content = "CHANGED_AFTER_CHOICE";
    let count = 0;
    const respond = async (payload: any) => {
      count++;
      assert.ok(JSON.stringify(payload).includes("FROZEN_ACTION_TEXT"));
      assert.ok(!JSON.stringify(payload).includes("CHANGED_AFTER_CHOICE"));
      const tool = payload.tools[0].function ?? payload.tools[0];
      assert.equal(tool.name, "render_decision_outcome");
      const args = { narrative: "你完成了攻城，本次战果与损失已经确定。", nextClock: "hold" };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "frozen" }] } : reply(tool.name, args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
    const execute = () => runNarrativeAgentDecision({ run: restored, world, narrativeWorld: definition,
      context: { ...context, providerConfig: { ...context.providerConfig, apiPath } }, callId: "frozen",
      decision: { decision: "safe", label: "围城", description: "据城外要地", attributePolicy: dynamicSceneAttributePolicy() } });
    const first = await execute(), second = await execute();
    assert.equal(count, 1);
    assert.deepEqual(first.outcome, second.outcome);
    assert.deepEqual(restored.choiceExecution!.roll, roll);
    assert.deepEqual(restored.pendingDynamicScene!.eventWorldCards, cards);
  });
});

const world: WorldConfig = { id: "ancient", name: "边境", intro: "边境", milestoneAges: [], endAgeRange: { min: 90, max: 90 }, yearlyEventHints: [] };
const difficulty: DifficultyConfig = { id: "test", name: "测试", yearlyVolatility: 0, growthBias: 0, riskRewardMultiplier: 1, failurePenaltyMultiplier: 1, description: "测试" };
const context: NarrativeContext = { apiKey: "mock-only", promptPack: {}, providerConfig: { provider: "openai-compatible", baseUrl: "https://example.invalid", model: "event-flow-test", apiPath: "/chat/completions", temperature: .7, maxTokens: 2000, timeoutMs: 1000 } };
const reply = (name: string, args: unknown) => ({ choices: [{ finish_reason: "tool_calls", message: { content: null,
  tool_calls: [{ id: name, type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] });

test("生活间隔按素材选定并保存，失败重试不消耗年数，完成后不重新抽取", async () => {
  const { run } = await fixture(1, "company-training"); run.narrative.version = 20;
  const first = prepareEventFlowLifeInterval(run)!;
  assert.ok(first.remainingYears >= 3 && first.remainingYears <= 5);
  const state = structuredClone(run.narrative.eventFlow);
  assert.deepEqual(prepareEventFlowLifeInterval(run), first);
  assert.deepEqual(run.narrative.eventFlow, state);
  const restored = ensureNarrativeRunState(JSON.parse(JSON.stringify(run.narrative)), true);
  run.narrative = restored;
  assert.deepEqual(prepareEventFlowLifeInterval(run), first);
  run.age += 1;
  assert.equal(prepareEventFlowLifeInterval(run)!.remainingYears, first.remainingYears - 1);
  run.age = first.throughAge;
  assert.equal(prepareEventFlowLifeInterval(run), undefined);
  assert.equal(prepareEventFlowLifeInterval(run), undefined);
  assert.equal(currentEventFlowStep(run)!.event.id, "soldier-service");
  assert.deepEqual(run.narrative.eventFlow!.completed, []);
});

test("后日谈主事依次覆盖已保存区间，截断恢复仍承接本段", async () => {
  const { run, definition, pack } = await fixture(1, "company-training", "ancient.frontier-commander", true);
  const event = currentEventFlowStep(run)!.event;
  event.lifeBefore = { minYears: 5, maxYears: 5, purpose: "aftermath", aftermathFocuses: ["与{{companion}}修屋", "开始与乡邻换工"] };
  assert.equal(run.narrative.eventFlow!.lifeInterval, undefined);
  const first = prepareEventFlowLifeInterval(run)!;
  assert.deepEqual(first.focus, { text: "与{{companion}}修屋", throughAge: 23, continuing: false });
  assert.deepEqual(prepareEventFlowLifeInterval(structuredClone(run)), first);
  const restored = JSON.parse(JSON.stringify(run)) as typeof run;
  restored.age = 21;
  assert.deepEqual(prepareEventFlowLifeInterval(restored)!.focus, { ...first.focus, continuing: true });
  restored.age = 23;
  assert.deepEqual(prepareEventFlowLifeInterval(restored)!.focus, { text: "开始与乡邻换工", throughAge: 25, continuing: false });
  restored.age = 25;
  assert.equal(prepareEventFlowLifeInterval(restored), undefined);
  pack.eventFlow = structuredClone(run.storyPackSnapshot!.eventFlow!);
  const fixtureLife = pack.eventFlow.groups.find(group => group.id === "company-training")!.events[0].lifeBefore!;
  fixtureLife.maxYears = 7;
  assert.throws(() => validateNarrativeStoryPack(pack, definition), /event_aftermath_span_invalid/);
  const checkedLife = pack.eventFlow.groups.find(group => group.id === "company-training")!.events[0].lifeBefore!;
  checkedLife.maxYears = 5;
  checkedLife.aftermathFocuses![0] = "与{{missing_person}}修屋";
  assert.throws(() => validateNarrativeEventFlow(pack.eventFlow, pack), /event_flow_aftermath_role_invalid/);
});

test("人物来源使用当前单元和已选结果，未选结果不加入正文", async () => {
  const { run } = await fixture(1, "company-training", "ancient.frontier-commander", true);
  const flow = run.storyPackSnapshot!.eventFlow!.groups.find(group => group.events.some(event => event.id === "campaign-first-defense"))!;
  const eventIndex = flow.events.findIndex(event => event.id === "campaign-first-defense");
  const node = flow.events[eventIndex];
  assert.equal(node.kind, "choice");
  const event = structuredClone(node);
  if (event.kind !== "choice") throw new Error("fixture_choice_missing");
  event.situation = "{{ally}}前来接应";
  event.actions = undefined;
  event.question = "如何守渡？";
  event.stakes = "渡口";
  event.options[0].action = "同{{companion}}出发";
  event.options[0].success.result = "{{companion}}接到同伍";
  event.options[1].action = "让{{mentor}}出发";
  event.options[1].success.result = "{{mentor}}接到同伍";
  assert.deepEqual(eventWritingRoleIds(run, { flow, event, eventIndex }, { optionId: event.options[0].id, result: event.options[0].success.result }), ["ally", "companion"]);
});

test("后日谈渲染只发送本段主事和相关人物，截断后沿用同一主事", async t => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async t => {
    const { run, definition, act } = await fixture(1, "company-training", "ancient.frontier-commander", true);
    currentEventFlowStep(run);
    run.narrative.eventFlow!.bindings.token = "旧日护符";
    stageNarrativeAssetRound(run, { sourceEventId: "test-origin", source: "origin", age: 0, subject: "身世", narrative: "你与父母同住。" }, {}, { age: 0 });
    registerOriginFixture(run);
    applyEventAssetChanges(run, run.narrative.assetBuffer!, { introductions: [], updates: [
      { roleId: "mother", goal: "FIRST_FOCUS_PERSON" }, { roleId: "father", goal: "SECOND_FOCUS_PERSON" }
    ] });
    const { bindings } = run.narrative.eventFlow!;
    currentEventFlowStep(run)!.event.lifeBefore = { minYears: 5, maxYears: 5, purpose: "aftermath",
      aftermathFocuses: ["与{{mother}}修屋", "与{{father}}换工"] };
    const captures = new Map<string, string[]>();
    const respond = async (payload: any) => {
      const name = (payload.tools[0].function ?? payload.tools[0]).name;
      const list = captures.get(name) ?? [];
      list.push(JSON.stringify(payload)); captures.set(name, list);
      const args = name === "resolve_background_outcome" ? { effects: [{ stat: "physique", direction: "up", band: "light" }] }
        : { narrative: "你在村里帮邻人修屋。" };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name, arguments: JSON.stringify(args), call_id: "focus" }] } : reply(name, args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
    const ctx = { ...context, providerConfig: { ...context.providerConfig, apiPath } };
    const play = async () => {
      const interval = prepareEventFlowLifeInterval(run)!;
      const preparation = { mode: "life_interval" as const, lifePurpose: "aftermath" as const, aftermathFocus: interval.focus, deficits: [] };
      return runNarrativeAgentTurn({ run, world, narrativeWorld: definition, context: ctx,
        envelope: { callId: `focus:${run.age}`, source: "background", worldId: run.worldId, currentAge: run.age,
          backgroundAgeRange: { fromAge: run.age + 1, toAge: interval.focus!.throughAge }, act, capabilities: ["background"],
          preparation, clock: { ...run.narrative.sceneClock } },
        buildRenderInput: () => ({ act, presentation: "summary", allowedTurnKinds: ["background"],
          socialForces: [], knownCharacters: [], backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run), preparation }) });
    };
    const first = await play();
    assert.deepEqual(first.aftermath, { text: `与${bindings.mother}修屋`, roleIds: ["mother"] });
    run.age = 21;
    const interruptionPlan = buildNarrativePromptPlan(run, definition, null, "background", { characterRoleIds: first.aftermath!.roleIds })!;
    interruptionPlan.lifePurpose = "aftermath";
    await renderInterruptedBackground(run, world, { ...ctx, narrativePlan: interruptionPlan }, 21, [], [], undefined, first.aftermath!.text);
    await play();
    run.age = 23;
    await play();
    const [initial, resumed, next] = captures.get("render_background_prose")!;
    for (const payload of [initial, resumed, captures.get("render_background_segment")![0]]) {
      assert.ok(payload.includes(`本段主事：与${bindings.mother}修屋`));
      assert.match(payload, /FIRST_FOCUS_PERSON/);
      assert.doesNotMatch(payload, /SECOND_FOCUS_PERSON|换工|本段成长属性/);
    }
    assert.match(resumed, /承接求生后的新处境/);
    assert.ok(next.includes(`本段主事：与${bindings.father}换工`));
    assert.match(next, /SECOND_FOCUS_PERSON/);
    assert.doesNotMatch(next, /FIRST_FOCUS_PERSON|承接求生后的新处境/);
    assert.equal(captures.get("resolve_background_outcome")?.length, 3);
  });
});

test("组前准备所经历的年份计入同一生活间隔，达标不跳过剩余生活", async () => {
  const { run } = await fixture(1, "company-training"); run.narrative.version = 20;
  const life = prepareEventFlowLifeInterval(run)!;
  run.age += 1;
  run.stats.physique = 30; run.stats.intelligence = 30;
  assert.equal(prepareEventFlowLifeInterval(run)!.remainingYears, life.remainingYears - 1);
  run.age = life.throughAge;
  assert.equal(prepareEventFlowLifeInterval(run), undefined);
});

test("连续危机的单元没有生活间隔，新单元的间隔按自身身份建立", async () => {
  const { run } = await fixture(0, "ridge-scouts"); run.narrative.version = 20;
  const discovery = prepareEventFlowLifeInterval(run)!;
  assert.ok(discovery.remainingYears);
  run.narrative.eventFlow!.eventIndex = 1;
  assert.equal(prepareEventFlowLifeInterval(run), undefined);
  assert.equal(currentEventFlowStep(run)!.event.id, "ridge-warning");
  run.narrative.eventFlow!.flowId = "formal-enlistment";
  run.narrative.eventFlow!.eventIndex = 0;
  const training = prepareEventFlowLifeInterval(run)!;
  assert.equal(training.nodeId, "recruit-training");
  assert.equal(training.fromAge, run.age);
  assert.notEqual(training.nodeId, discovery.nodeId);
});

test("生活配置拒绝倒置与小数范围，不修改没有配置间隔的旧素材", async () => {
  const { pack } = await fixture();
  const raw = structuredClone(pack.eventFlow!);
  raw.groups[0].events[0].lifeBefore = { minYears: 3, maxYears: 2 };
  assert.throws(() => validateNarrativeEventFlow(raw, pack));
  raw.groups[0].events[0].lifeBefore = { minYears: 1.5, maxYears: 2 };
  assert.throws(() => validateNarrativeEventFlow(raw, pack));
  delete raw.groups[0].events[0].lifeBefore;
  assert.ok(validateNarrativeEventFlow(raw, pack));
});

test("普通生活只写生活并结算，不执行待开始事件；两种传输的固定职责不随年龄改变", async (t) => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async (t) => {
    const { run, definition, act } = await fixture(1, "company-training"); run.narrative.version = 20;
    const step = currentEventFlowStep(run)!;
    if (step.event.kind !== "life") throw new Error("fixture_kind_invalid");
    step.event.outcome.result = "UNSTARTED_EVENT_RESULT";
    const before = structuredClone({ completed: run.narrative.eventFlow!.completed, items: run.items });
    const captures: any[] = [], calls: string[] = [];
    run.narrative.lastDailyLifeAction = { sourceEventId: "PRIVATE_DAILY_SOURCE", stat: "physique",
      action: definition.progression!.lifeGrowthActions.physique[0] };
    const respond = async (payload: any) => {
      const tool = payload.tools[0].function ?? payload.tools[0]; calls.push(tool.name);
      const args = tool.name === "render_background_prose"
        ? { attributeChange: null, narrative: "你照常轮值，与家人往来，日子平静。" }
        : { effects: [] };
      assert.ok(["render_background_prose", "resolve_background_outcome"].includes(tool.name));
      assert.ok(!JSON.stringify(payload).includes("UNSTARTED_EVENT_RESULT"));
      captures.push(payload);
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "life" }] }
        : reply(tool.name, args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
    for (const age of [20, 22]) {
      run.age = age;
      const envelope = { callId: "life:" + age, source: "background", worldId: run.worldId, currentAge: age,
        backgroundAgeRange: { fromAge: age + 1, toAge: age + 2 }, act, capabilities: ["background"],
        storyPatterns: [], socialForces: [], focusReferences: [], statTiers: {},
        preparation: { mode: "life_interval", context: "照常轮值，与家人生活。", deficits: [{ stat: "physique", value: 0, target: 5 }] },
        clock: { ...run.narrative.sceneClock } } as any;
      const result = await runNarrativeAgentTurn({ run, world, narrativeWorld: definition,
        context: { ...context, providerConfig: { ...context.providerConfig, apiPath } }, envelope,
        buildRenderInput: () => ({ act, presentation: "summary", allowedTurnKinds: ["background"],
          socialForces: [], storyPatterns: [], knownCharacters: [], knownFactIds: [],
          preparation: envelope.preparation, statTiers: envelope.statTiers,
          backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run) }) });
      assert.equal(result.scene.turnKind, "background");
      assert.equal(result.scene.flowSource, undefined);
      assert.ok(definition.progression!.lifeGrowthActions[result.lifeGrowth!.stat].includes(result.lifeGrowth!.action));
      assert.notEqual(result.lifeGrowth!.action, run.narrative.lastDailyLifeAction!.action);
      assert.ok(captures.every(payload => !JSON.stringify(payload).includes("PRIVATE_DAILY_SOURCE")), "去重记录不进入模型材料");
      commitNarrativeEpisode(run, { callId: envelope.callId, sourceEventId: "daily:" + age, turnKind: "background",
        ageFrom: age + 1, age: age + 2, lifeGrowth: result.lifeGrowth });
      assert.equal(run.pendingActFinalization, undefined);
      assert.deepEqual({ completed: run.narrative.eventFlow!.completed, items: run.items }, before);
    }
    assert.deepEqual(calls, ["render_background_prose", "resolve_background_outcome", "render_background_prose", "resolve_background_outcome"]);
    const system = (payload: any) => payload.instructions ?? payload.messages.filter((message: any) => message.role === "system");
    assert.deepEqual(system(captures[0]), system(captures[2]));
    assert.deepEqual(captures[0].tools, captures[2].tools);
    assert.match(JSON.stringify(captures[0]), /按给定行动，用一两句短句交代本段生活。/);
    assert.doesNotMatch(JSON.stringify(captures[0]), /照常轮值，与家人生活。/);
    const task = (payload: any): string => (payload.input ?? payload.messages).find((message: any) => message.content?.startsWith("【当前任务】")).content;
    for (const index of [0, 2]) {
      const action = task(captures[index]).match(/本段行动：([^\n]+)/)![1];
      assert.ok(Object.values(definition.progression!.lifeGrowthActions).flat().includes(action));
      assert.ok(task(captures[index + 1]).includes("本段行动：" + action));
      assert.equal(task(captures[index]).split("本段行动：").length - 1, 1);
      assert.ok(!task(captures[index]).includes("本段成长方向："));
    }
  });
});

test("普通事件不要求刷属性，宗师评授保留特殊资格", async () => {
  const { run } = await fixture(1, "company-training"); run.stats.physique = 1;
  assert.ok(currentEventFlowStep(run));
  const qualified = (await fixture(2, "grandmaster-appraisal", "ancient.jianghu-master", true)).run;
  qualified.narrative.eventFlow!.flowId = undefined;
  qualified.stats.physique = 47;
  assert.ok(!availableNextEventFlows(qualified).some(group => group.id === "grandmaster-appraisal"));
  qualified.stats.physique = 48;
  assert.ok(availableNextEventFlows(qualified).some(group => group.id === "grandmaster-appraisal"));
});

test("普通年份中度成长按实际年度结算，场景和旧运行版收益不随之放大", async () => {
  const { run } = await fixture(1, "company-training"); run.narrative.version = 20; run.age = 18;
  const policy = dynamicBackgroundAttributePolicy(run);
  const effects = [{ stat: "intelligence" as const, direction: "up" as const, band: "medium" as const }];
  assert.equal(approveNarrativeAttributeOutcome(run, world, { effects }, "background", policy)!.intelligence, 2);
  assert.equal(approveNarrativeAttributeOutcome(run, world, { effects }, "background", dynamicSceneAttributePolicy())!.intelligence, 1);
  const original = run.stats.intelligence;
  const ages = [16, 17, 18];
  run.history = ages.map(age => ({ age, title: "普通生活", summary: "操练与学习", statChanges: {}, tags: [] }));
  assert.equal(settleNarrativeBackgroundOutcomes(run, world, ages.map(age => ({ age, effects })), ages, new Map(ages.map(age => [age, policy]))), true);
  assert.equal(run.stats.intelligence, original + 6);
  run.narrative.version = 18;
  assert.equal(approveNarrativeAttributeOutcome(run, world, { effects }, "background", dynamicBackgroundAttributePolicy(run))!.intelligence, 1);
});

test("身世只保存实际正文，不按出生候选自动登记；角色卡不接收经历或使用指导", async () => {
  const { run } = await fixture(); run.narrative.version = 20;
  run.narrative.eventFlow = { actId: run.narrative.actRuntime!.actId, eventIndex: 0,
    bindings: Object.fromEntries(run.storyPackSnapshot!.eventFlow!.originRoles!.map((id) => [id, "身世" + id])), completed: [], completedFlows: [] };
  stageNarrativeAssetRound(run, { sourceEventId: "origin", source: "origin", age: 0, subject: "身世", narrative: "你生于边地军户。" }, {}, { age: 0 });
  assert.equal(run.narrative.dynamicCharacters.length, 0);
  assert.equal(run.narrative.assets?.abilities.length ?? 0, 0);
  assert.equal(run.narrative.assetBuffer!.rounds[0].narrative, "你生于边地军户。");
  assert.throws(() => applyEventAssetChanges(run, run.narrative.assetBuffer!, {
    introductions: [{ roleId: "father", condition: "曾在城头守夜" }], updates: []
  }));
});

test("预设资产之外的正文登记不入库；同步仅接收本组候选，整批校验失败不部分写入", async () => {
  const { run } = await fixture(1, "company-training"); run.narrative.version = 20;
  currentEventFlowStep(run);
  stageNarrativeAssetRound(run, { sourceEventId: "preset-test", source: "scene", age: 22,
    subject: "练兵", narrative: "你与伙伴完成长枪操练。" }, {
    participants: [{ name: "临时路人" } as any], assetUpdates: { locations: [], abilities: [{ ref: "new:绳结诀窍", name: "绳结诀窍" }] }
  }, { age: 22 });
  assert.equal(run.narrative.dynamicCharacters.length, 0);
  assert.equal(run.narrative.assets?.abilities.length ?? 0, 0);
  const batch = run.narrative.assetBuffer!;
  assert.equal(batch.rounds[0].flowId, "company-training");
  assert.ok(!eventAssetCandidates(run, batch).some((entry) => entry.id === "enemyCommander"));
  const before = JSON.stringify(run);
  assert.throws(() => applyEventAssetChanges(run, batch, { introductions: [
    { roleId: "spear" }, { roleId: "invented", name: "新诀窍" }
  ], updates: [] }), /scope_invalid/);
  assert.equal(JSON.stringify(run), before);
  assert.ok(applyEventAssetChanges(run, batch, { introductions: [{ roleId: "spear" }], updates: [] }));
  assert.ok(applyEventAssetChanges(run, batch, { introductions: [], updates: [{ roleId: "spear", mastery: "熟练" }] }));
  assert.equal(run.narrative.assets!.abilities[0].name, "实名spear");
  assert.equal(applyEventAssetChanges(run, batch, { introductions: [], updates: [{ roleId: "spear", mastery: "熟练" }] }), false);
  assert.throws(() => applyEventAssetChanges(run, batch, { introductions: [], updates: [{ roleId: "spear", mastery: "二十岁与伙伴操练后懂得分路传警" }] }));
  assert.throws(() => applyEventAssetChanges(run, batch, { introductions: [], updates: [{ roleId: "spear", usage: "先检查绳结，再调整队形" }] }));
  assert.throws(() => applyEventAssetChanges(run, batch, { introductions: [], updates: [{ roleId: "spear", condition: "负伤" }] }));
  assert.ok(applyEventAssetChanges(run, batch, { introductions: [{ roleId: "pass" }], updates: [{ roleId: "pass", condition: "可用", current: true, retired: true }] }));
  assert.equal(run.narrative.assets!.currentLocationId, "event-asset:pass");
  assert.equal(run.narrative.assets!.locations[0].retired, false, "当前所在地保留最简身份");
  assert.throws(() => applyEventAssetChanges(run, batch, { introductions: [], updates: [{ roleId: "pass", current: true }, { roleId: "pass", current: false }] }), /duplicate_operation/);
});

test("同步可写候选与位置端点分开：已有地点可引用，新地点须本批登记", async () => {
  const { run, act, pack } = await fixture(0, "base-established", "ancient.sovereign-rise", true);
  stageNarrativeAssetRound(run, { sourceEventId: "origin", source: "origin", age: 0,
    subject: "出生", narrative: "你出生在家乡。" }, {}, { age: 0 });
  registerOriginFixture(run);
  const batch = run.narrative.assetBuffer!;
  const candidates = new Set(eventAssetCandidates(run, batch).map(candidate => candidate.id));
  const outside = pack.eventFlow!.roles.find(role => role.kind === "location" && !candidates.has(role.id))!;
  const omitted = pack.eventFlow!.roles.find(role => role.kind === "location" && !candidates.has(role.id) && role.id !== outside.id)!;
  run.narrative.assets!.locations.push({id: "event-asset:" + outside.id, name: "已到过的旧驻地", description: outside.identity,
    introduced: { age: 20 }, lastSeen: { age: 20 } });
  const locations = eventAssetLocationReferences(run, batch);
  assert.ok(locations.some(place => place.roleId === outside.id && place.registered));
  assert.ok(!locations.some(place => place.roleId === omitted.id));
  assert.ok(!eventAssetCandidates(run, batch).some(candidate => candidate.id === outside.id));
  assert.equal(applyEventAssetChanges(run, batch, { introductions: [], updates: [{ roleId: "mother", locationRoleId: outside.id }] }), true);
  batch.rounds.push({ sourceEventId: "arrived", source: "scene", age: 24, actId: act.id, flowId: "base-established",
    subject: "抵达渡寨", narrative: "母亲抵达新渡寨。" });
  const before = structuredClone(run.narrative);
  assert.ok(eventAssetLocationReferences(run, batch).some(place => place.roleId === "base" && !place.registered));
  assert.throws(() => applyEventAssetChanges(run, batch, { introductions: [], updates: [{roleId: "mother", locationRoleId: "base"}] }), /location_reference_invalid/);
  assert.deepEqual(run.narrative, before);
  assert.equal(applyEventAssetChanges(run, batch, {introductions: [{roleId: "base"}], updates: [{roleId: "mother", locationRoleId: "base"}]}), true);
});

test("势力偏好只属于非事件 IF，事件加载与派生不保留隐式偏好", async () => {
  const { pack } = await fixture(0, "base-established", "ancient.sovereign-rise", true);
  const world = (await loadNarrativeWorldDefinition("ancient"))!;
  pack.focusForceIds = ["unused-force"];
  pack.acts[0].focusForceIds = ["unused-force"];
  const loaded = validateNarrativeStoryPack(pack, world);
  assert.equal(Object.hasOwn(loaded, "focusForceIds"), false);
  assert.ok(loaded.acts.every(act => !Object.hasOwn(act, "focusForceIds")));
  const legacy = structuredClone(pack);
  delete legacy.eventFlowId;
  delete legacy.eventFlow;
  assert.throws(() => validateNarrativeStoryPack(legacy, world), /force_reference_invalid/);
});

test("搬迁和生计变化替换旧状态，null清除、同值无变化、错误引用整批失败，恢复不丢字段", async () => {
  const { run, act } = await fixture(0, "base-established", "ancient.sovereign-rise", true);
  currentEventFlowStep(run);
  stageNarrativeAssetRound(run, { sourceEventId: "origin", source: "origin", age: 0, subject: "出生", narrative: "父母在原乡生活。" }, {}, { age: 0 });
  registerOriginFixture(run);
  const batch = run.narrative.assetBuffer!;
  applyEventAssetChanges(run, batch, { introductions: [{ roleId: "base" }], updates: [
    { roleId: "mother", role: "旧乡管账", goal: "守旧账", livelihood: "替邻人记账", locationRoleId: "home", temporaryCondition: "旧乡清丈" },
    { roleId: "father", livelihood: "耕种" }
  ] });
  batch.rounds.push({ sourceEventId: "moved", source: "scene", flowId: "base-established", actId: act.id, age: 25,
    subject: "搬迁", narrative: "家人搬到渡寨，母亲与邻里合耕，旧乡的清丈已不再约束她。" });
  const changes = { introductions: [], updates: [{ roleId: "mother", role: null, goal: null, livelihood: "与邻里合耕",
    locationRoleId: "base", temporaryCondition: null }, { roleId: "base", current: true }] };
  assert.equal(applyEventAssetChanges(run, batch, changes), true);
  const mother = run.narrative.dynamicCharacters.find(person => person.id === "event-asset:mother")!;
  assert.equal(mother.livelihood, "与邻里合耕");
  assert.equal(mother.locationRoleId, "base");
  for (const key of ["role", "goal", "temporaryCondition"]) assert.equal(Object.hasOwn(mother, key), false);
  assert.equal(applyEventAssetChanges(run, batch, changes), false);
  const restored = ensureNarrativeRunState(JSON.parse(JSON.stringify(run.narrative)), true);
  assert.deepEqual(JSON.parse(JSON.stringify(restored.dynamicCharacters)), JSON.parse(JSON.stringify(run.narrative.dynamicCharacters)));
  const before = JSON.stringify(run.narrative);
  assert.throws(() => applyEventAssetChanges(run, batch, { introductions: [], updates: [
    { roleId: "father", livelihood: "错误的部分写入" }, { roleId: "mother", locationRoleId: "rebelRival" }
  ] }), /location_reference_invalid/);
  assert.equal(JSON.stringify(run.narrative), before);
});

test("幕卡、名称与私有初值分开提交；初登场可命名但未启用人物不进入正文材料", async () => {
  const { run, pack, act } = await fixture(0, "base-established", "ancient.sovereign-rise", true);
  const flow = run.narrative.eventFlow!;
  assert.equal(run.narrative.actRuntime!.outline!.flowBindings, undefined);
  assert.equal(run.narrative.actRuntime!.outline!.actors, undefined);
  assert.ok(Object.values(flow.characterProfiles!).every(profile => !profile.enabled && profile.initialState));
  assert.equal(run.narrative.dynamicCharacters.length, 0);
  assert.equal(presetAssetStateProjection(run.narrative, pack.eventFlow!), "");
  const step = currentEventFlowStep(run)!;
  step.event.actions += "{{artisan}}同主角商议修造。";
  const event = eventFlowRenderInput(run, step);
  assert.match(event.actions!, /实名artisan/);
  assert.equal(flow.characterProfiles!.follower.enabled, false);
  stageNarrativeAssetRound(run, { sourceEventId: "origin", source: "origin", age: 0, actId: act.id,
    subject: "出生", narrative: "你出生时父母与长辈都在身边。" }, {}, { age: 0 });
  registerOriginFixture(run);
  assert.equal(flow.characterProfiles!.follower.enabled, false);
  for (const id of ["father", "mother", "elder"]) {
    assert.equal(run.narrative.eventFlow!.characterProfiles![id].enabled, true);
    assert.equal(run.narrative.dynamicCharacters.find(person => person.id === "event-asset:" + id)!.introducedAge, 0);
  }
  const batch = run.narrative.assetBuffer!;
  const candidate = eventAssetCandidates(run, batch).find(person => person.id === "follower")!;
  assert.equal(candidate.enabled, false); assert.ok(candidate.initialState);
  assert.doesNotMatch(presetAssetStateProjection(run.narrative, pack.eventFlow!), /实名follower/);
  const before = JSON.stringify(run.narrative);
  assert.throws(() => applyEventAssetChanges(run, batch, { introductions: [{ roleId: "follower" }], updates: [
    { roleId: "follower", goal: "同守渡寨" }, { roleId: "invented", forces: "无依据" }
  ] }), /scope_invalid/);
  assert.equal(JSON.stringify(run.narrative), before);
  applyEventAssetChanges(run, batch, { introductions: [{ roleId: "follower" }], updates: [
    { roleId: "follower", goal: "同守渡寨", forces: "渡寨同伴", relationships: "与船工共同守渡" }
  ] });
  const person = run.narrative.dynamicCharacters.find(person => person.id === "event-asset:follower")!;
  assert.equal(run.narrative.eventFlow!.characterProfiles!.follower.enabled, true);
  assert.equal(person.goal, "同守渡寨"); assert.equal(person.forces, "渡寨同伴");
  assert.equal(person.relationships, "与船工共同守渡");
  const group = pack.eventFlow!.groups.find(group => group.id === "base-established")!;
  group.assetRoles = group.assetRoles?.filter(id => id !== "follower");
  assert.match(presetAssetStateProjection(run.narrative, pack.eventFlow!), /同守渡寨/);
});

test("初值只应用一次，空值不会复活；跨幕与晚返回保留启用及实际状态", async () => {
  const { run, pack, act } = await fixture(0, "base-established", "ancient.sovereign-rise", true);
  stageNarrativeAssetRound(run, { sourceEventId: "origin", source: "origin", age: 0,
    subject: "出生", narrative: "家人在场。" }, {}, { age: 0 });
  registerOriginFixture(run);
  const batch = run.narrative.assetBuffer!;
  applyEventAssetChanges(run, batch, { introductions: [{ roleId: "follower" }], updates: [
    { roleId: "mother", goal: null, forces: "邻里互助", relationships: null }, { roleId: "follower", condition: "死亡" }
  ] });
  const roles = eventFlowRoles(pack.eventFlow!, act.id);
  const stale = parseEventActPreparation(eventHostingFixture(roles), act.id, {
    objective: act.objective!, closureMeaning: act.closureMeaning!
  });
  delete run.narrative.actRuntime!.outline;
  run.narrative.actRuntime!.preparation = { requestId: "late", status: "pending", bufferedTurns: 1 };
  assert.equal(applyActPreparationResult(run, act.id, "old-request", stale), false);
  assert.throws(() => applyActPreparationResult(run, act.id, "late", stale), /event_flow_bindings_invalid/);
  stale.flowBindings = []; stale.characterInitialStates = [];
  assert.equal(applyActPreparationResult(run, act.id, "late", stale), true);
  const mother = run.narrative.dynamicCharacters.find(person => person.id === "event-asset:mother")!;
  assert.equal(mother.goal, undefined); assert.equal(mother.relationships, undefined); assert.equal(mother.forces, "邻里互助");
  assert.equal(run.narrative.eventFlow!.characterProfiles!.follower.enabled, true);
  assert.match(presetAssetStateProjection(run.narrative, pack.eventFlow!), /死亡/);
  assert.equal(applyEventAssetChanges(run, batch, { introductions: [{ roleId: "mother" }], updates: [] }), false);
  const restored = JSON.parse(JSON.stringify(run));
  restored.narrative = ensureNarrativeRunState(restored.narrative, true);
  assert.deepEqual(restored.narrative.eventFlow, JSON.parse(JSON.stringify(run.narrative.eventFlow)));
  const next = pack.acts[1];
  run.narrative.actRuntime = { ...run.narrative.actRuntime!, actId: next.id, outline: undefined,
    preparation: { requestId: "next", status: "pending", bufferedTurns: 0 } };
  const nextRoles = eventFlowRoles(pack.eventFlow!, next.id);
  const prepared = parseEventActPreparation(eventHostingFixture(nextRoles), next.id, {
    objective: next.objective, closureMeaning: next.payoffMeaning
  });
  const scope = eventActPreparationScope(run, next.id);
  prepared.flowBindings = prepared.flowBindings.filter(binding => scope.namingRoleIds.includes(binding.roleId));
  prepared.characterInitialStates = prepared.characterInitialStates.filter(profile => scope.initialCharacterIds.includes(profile.roleId));
  applyActPreparationResult(run, next.id, "next", prepared);
  assert.equal(run.narrative.eventFlow!.characterProfiles!.follower.enabled, true);
  assert.equal(run.narrative.dynamicCharacters.find(person => person.id === "event-asset:mother")!.forces, "邻里互助");
  const projected = presetAssetStateProjection(run.narrative, pack.eventFlow!);
  assert.match(projected, /实名follower/); assert.match(projected, /死亡/);
  const currentBatch = { ...batch, rounds: [{ ...batch.rounds[0], flowId: "base-established" }] };
  applyEventAssetChanges(run, currentBatch, { introductions: [], updates: [{ roleId: "mother", retired: true }] });
  const retiredLine = presetAssetStateProjection(run.narrative, pack.eventFlow!).split("\n").find(line => line.includes('"roleId":"mother"'))!;
  assert.match(retiredLine, /retired/); assert.doesNotMatch(retiredLine, /邻里互助/);
});

test("组末人物启用刷新本次普通正文档案，旧回合快照及未启用人物保持隔离", async () => {
  const { run, act } = await fixture(0, "base-established", "ancient.sovereign-rise", true);
  stageNarrativeAssetRound(run, { sourceEventId: "origin", source: "origin", age: 0,
    subject: "出生", narrative: "父母与长辈在场。" }, {}, { age: 0 });
  registerOriginFixture(run);
  const record = () => appendTurnRecords(run, [{ age: run.age, ageStage: run.ageStage, title: "登场", narrative: "船工来渡寨帮忙。", statChanges: {}, tags: [] }])[0];
  const old = record(), latest = record();
  const episode = commitNarrativeEpisode(run, { callId: "debut", sourceEventId: "debut", turnKind: "scene", age: run.age,
    actId: act.id, turnId: latest.turnId });
  assert.equal(latest.narrativeCharactersSnapshot!.length, 3);
  applyEventAssetChanges(run, run.narrative.assetBuffer!, { introductions: [{ roleId: "artisan" }], updates: [
    { roleId: "artisan", forces: "两条渡船", relationships: "与渡寨乡邻共同造船" }
  ] });
  refreshLatestNarrativeAssetSnapshot(run, episode.id);
  assert.equal(old.narrativeCharactersSnapshot!.length, 3);
  assert.equal(latest.narrativeCharactersSnapshot!.length, 4);
  const introduced = latest.narrativeCharactersSnapshot!.find(person => person.id === "event-asset:artisan")!;
  assert.equal(introduced.forces, "两条渡船"); assert.equal(introduced.relationships, "与渡寨乡邻共同造船");
  assert.ok(!latest.narrativeCharactersSnapshot!.some(person => person.id === "event-asset:rebelRival"));
});

test("四类正文实际请求只读稳定幕卡和相关现状；状态与年龄不改变固定前缀，两种传输一致", async t => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async t => {
    const { run, definition, act } = await fixture(0, "base-established", "ancient.sovereign-rise", true);
    currentEventFlowStep(run);
    stageNarrativeAssetRound(run, { sourceEventId: "origin", source: "origin", age: 0, subject: "出生", narrative: "原始身世。" }, {}, { age: 0 });
    registerOriginFixture(run);
    applyEventAssetChanges(run, run.narrative.assetBuffer!, { introductions: [{ roleId: "base" }], updates: [
      { roleId: "mother", livelihood: "CURRENT_LIVELIHOOD", locationRoleId: "base", goal: "CURRENT_GOAL" }, { roleId: "base", current: true }
    ] });
    run.narrative.assetStateThrough = { sourceEventId: "maintained:group", age: 19, flowId: "base-established" };
    const card = run.narrative.actRuntime!.outline!;
    run.narrative.eventFlow!.characterProfiles!.rebelRival.initialState!.goal = "PRIVATE_UNINTRODUCED_GOAL";
    run.narrative.eventFlow!.characterProfiles!.rebelRival.initialState!.forces = "PRIVATE_UNINTRODUCED_FORCES";
    card.situation = "MACRO_BACKGROUND";
    card.forces = [{ name: "地方官署", basis: "MACRO_POWER", relationships: "MACRO_RELATION" }];
    card.actors = [{ name: "旧名", identity: "旧身份", goal: "OBSOLETE_GOAL", forces: "OBSOLETE_FORCES", relationships: "OBSOLETE_RELATION" }];
    card.pressures = ["MACRO_PRESSURE"];
    card.stakes = ["OBSOLETE_STAKES"];
    card.locations = [{ name: "渡寨", connections: "STABLE_CONNECTION", conditions: "OBSOLETE_CONDITION", resources: "MACRO_RESOURCE", obstacles: "OBSOLETE_OBSTACLE" }];
    const mother = run.narrative.dynamicCharacters.find(person => person.id === "event-asset:mother")!;
    mother.description = "FULL_PROFILE_NOT_FOR_PROSE";
    run.narrative.dynamicCharacters.find(person => person.id === "event-asset:father")!.locationRoleId = "camp";
    run.narrative.assets!.locations.push({ id: "event-asset:camp", name: "ENDPOINT_IDENTITY_ONLY", description: "UNSELECTED_ENDPOINT_PROFILE",
      temporaryCondition: "UNSELECTED_ENDPOINT_DETAILS", introduced: { age: 10 }, lastSeen: { age: 10 }, retired: true });
    const unused = run.storyPackSnapshot!.eventFlow!.roles.find(role => role.id === "rebelRival")!;
    run.narrative.dynamicCharacters.push({ id: "event-asset:" + unused.id, name: "旧首领", goal: "UNRELATED_STATE",
      relatedFactIds: [], relatedRouteIds: [], introducedAge: 1, lastSeenAge: 1, importance: "recurring", status: "active" });
    const captured: any[] = [];
    const respond = (payload: any) => {
      captured.push(payload);
      const tool = apiPath === "/responses" ? payload.tools[0] : payload.tools[0].function;
      const args = { narrative: "你和邻里共同劳作，家人已在渡寨安顿。", nextClock: "hold" };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "state" }] } : reply(tool.name, args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (payload: any) => respond(payload));
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => respond(payload));
    run.narrative.eventFlow!.eventIndex = 1;
    const input = () => ({ act, presentation: "scene" as const, allowedTurnKinds: ["scene" as const], sceneAge: run.age,
      backgroundAgeRange: { fromAge: run.age, toAge: run.age }, backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run),
      statTiers: resolveNarrativeStatTiers(run.stats),
      socialForces: [], knownCharacters: [], storyPatterns: [], flowEvent: eventFlowRenderInput(run, currentEventFlowStep(run)!) });
    const ctx = (task: "rendering" | "decision" | "background", characterRoleIds = ["mother", "father"]) => ({ ...context,
      providerConfig: { ...context.providerConfig!, apiPath }, narrativePlan: buildNarrativePromptPlan(run, definition, null, task, { characterRoleIds })! });
    await generateDynamicNarrativeScene(run, world, input(), ctx("rendering"));
    await renderDirectedDecisionNarrative(run, world, { decision: "safe", label: "守寨", description: "留在驻地", eventResult: "守住渡寨", allowSurvival: false }, ctx("decision"));
    for (const lifePurpose of ["daily", "aftermath"] as const) await generateDynamicNarrativeScene(run, world, {
      act, presentation: "summary", allowedTurnKinds: ["background"], sceneAge: run.age,
      backgroundAgeRange: { fromAge: run.age, toAge: run.age }, socialForces: [], knownCharacters: [], backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run), lifeGrowthStat: lifePurpose === "daily" ? "physique" : undefined,
      lifeGrowthAction: lifePurpose === "daily" ? "跑步" : undefined,
      preparation: { mode: "life_interval", lifePurpose, deficits: [] }
    }, ctx("background", lifePurpose === "daily" ? [] : ["mother", "father"]));
    for (const [index, payload] of captured.entries()) {
      const text = JSON.stringify(apiPath === "/responses" ? payload.input : payload.messages);
      assert.equal(text.split("CURRENT_LIVELIHOOD").length - 1, index === 2 ? 0 : 1);
      assert.equal(text.includes("CURRENT_GOAL"), index !== 2);
      assert.match(text, /STABLE_CONNECTION/); assert.match(text, /maintained:group/);
      assert.equal(text.split("MACRO_BACKGROUND").length - 1, 1);
      assert.match(text, /MACRO_POWER/); assert.match(text, /MACRO_PRESSURE/); assert.match(text, /MACRO_RESOURCE/);
      assert.equal(text.includes("ENDPOINT_IDENTITY_ONLY"), index !== 2);
      assert.doesNotMatch(text, /OBSOLETE_|FULL_PROFILE_NOT_FOR_PROSE|UNRELATED_STATE|UNSELECTED_ENDPOINT_|PRIVATE_UNINTRODUCED_/);
    }
    run.age += 1; run.stats.physique += 1; mother.goal = "UPDATED_GOAL";
    await generateDynamicNarrativeScene(run, world, input(), ctx("rendering"));
    const last = captured.at(-1);
    const system = (payload: any) => payload.instructions ?? payload.messages.filter((message: any) => message.role === "system");
    const stable = (payload: any) => (payload.input ?? payload.messages).find((message: any) => message.role === "user" && message.content.startsWith("【长期设定】"));
    assert.deepEqual(system(last), system(captured[0])); assert.deepEqual(last.tools, captured[0].tools);
    assert.deepEqual(stable(last), stable(captured[0]));
    assert.match(JSON.stringify(last), /UPDATED_GOAL/); assert.doesNotMatch(JSON.stringify(last), /CURRENT_GOAL/);
    assert.equal(card.situation, "MACRO_BACKGROUND", "存档原卡保留原样");
  });
});

test("组末维护失败不挡观察，恢复同组不重试，下一组完整合并失败正文再更新", async t => {
  const { run, definition } = await fixture(1, "fight-warlord", "ancient.sovereign-rise", true);
  currentEventFlowStep(run);
  const group = currentEventFlowStep(run)!.flow;
  run.narrative.eventFlow!.eventIndex = group.events.findIndex(node => node.id === "warlord-return");
  let active = run, failSync = true, failObservation = true;
  const calls: string[] = [], syncInputs: string[] = [];
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    const name = payload.tools[0].function.name; calls.push(name);
    if (name === "sync_event_assets") {
      syncInputs.push(JSON.stringify(payload));
      if (failSync) throw new Error("maintenance_offline");
      return reply(name, { introductions: [], updates: [] });
    }
    assert.equal(name, "observe_act_closure");
    if (failObservation) throw new Error("observation_offline");
    return reply(name, { decision: "ongoing" });
  });
  const commit = (outcome: string, narrative: string) => {
    const step = currentEventFlowStep(active)!;
    advanceWithDynamicNarrativeScene(active, world, definition, { patternIds: [], forceIds: [], participants: [], narrative,
      sceneAge: active.age, nextClock: "hold", attributeOutcome: { effects: [] },
      eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome } });
  };
  commit("experience", "FIRST_GROUP_ACTUAL_LOSSES，幸存部众回到驻地。");
  assert.equal((await synchronizeNarrativeAssetBatch(active, world, { ...context }, "old-flush", [], true)).status, "skipped");
  await assert.rejects(finishPendingNarrativeActEvent(active, world, definition, { ...context }, async () => {}));
  assert.equal(active.pendingActFinalization!.assetsAttempted, true);
  assert.ok(active.narrative.assetBuffer?.rounds.length);
  const oldHistory = JSON.stringify(active.history);
  active = JSON.parse(JSON.stringify(active)); failObservation = false;
  await finishPendingNarrativeActEvent(active, world, definition, { ...context }, async () => {});
  assert.equal(JSON.stringify(active.history), oldHistory);
  assert.equal(syncInputs.length, 1);
  assert.equal(currentEventFlowStep(active)!.flow.id, "regional-alliance");
  failSync = false;
  active.narrative.eventFlow!.eventIndex = 0;
  commit("settlement:allied-wing", "SECOND_GROUP_ACTUAL_POSITION，你在盟军主帅之下带领本部。");
  await finishPendingNarrativeActEvent(active, world, definition, { ...context }, async () => {});
  assert.equal(syncInputs.length, 2);
  assert.match(syncInputs[1], /FIRST_GROUP_ACTUAL_LOSSES/); assert.match(syncInputs[1], /SECOND_GROUP_ACTUAL_POSITION/);
  assert.equal(active.narrative.assetBuffer, undefined);
  assert.equal(active.narrative.assetStateThrough?.flowId, "regional-alliance");
  assert.equal(currentEventFlowStep(active)!.flow.id, "joint-pass-campaign");
  assert.deepEqual(calls, ["sync_event_assets", "observe_act_closure", "observe_act_closure", "sync_event_assets", "observe_act_closure"]);
});

test("新版正文不被追加登记工具，组末同步仅供应预设身份；两种 provider 同样生效", async (t) => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async (t) => {
    const { run, definition, act } = await fixture(1, "company-training"); run.narrative.version = 20;
    const step = currentEventFlowStep(run)!;
    let sync = false;
    const syncRequests: any[] = [];
    const respond = (payload: any) => {
      const tools = payload.tools.map((entry: any) => entry.function ?? entry);
      const tool = tools[0];
      if (sync) {
        syncRequests.push(payload);
        assert.equal(tool.name, "sync_event_assets");
        assert.deepEqual(tool.parameters.required, ["introductions", "updates"]);
        assert.ok(!JSON.stringify(payload).includes("本轮身份目录"));
        assert.ok(JSON.stringify(payload).includes("位置引用目录"));
        assert.ok(tool.parameters.properties.updates.description.includes("writableFields"));
        const messages = apiPath === "/responses" ? payload.input : payload.messages;
        const text = messages.map((message: any) => message.content).join("\n");
        assert.ok(text.includes(JSON.stringify(eventAssetLocationReferences(run, run.narrative.assetBuffer!))));
      } else {
        for (const name of ["participants", "assetUpdates", "assetActivity"]) assert.ok(!(name in tool.parameters.properties));
      }
      const args = sync ? syncRequests.length === 1
        ? { introductions: [{ roleId: "spear" }], updates: [] }
        : { introductions: [], updates: [{ roleId: "spear", mastery: "熟练" }] }
        : { narrative: "你挥动长枪，带同伍练习接敌。", nextClock: "hold" };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "preset" }] }
        : reply(tool.name, args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (payload: any) => respond(payload));
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => respond(payload));
    const ctx = { ...context, providerConfig: { ...context.providerConfig, apiPath }, narrativePlan: buildNarrativePromptPlan(run, definition, null, "rendering")! };
    const flowEvent = eventFlowRenderInput(run, step);
    assert.equal(Object.hasOwn(flowEvent, "narrativeRole"), false);
    const prose = await generateDynamicNarrativeScene(run, world, { act, presentation: "scene", allowedTurnKinds: ["scene"],
      sceneAge: run.age, backgroundAgeRange: { fromAge: run.age, toAge: run.age }, socialForces: [],
      knownCharacters: [], backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run), flowEvent }, ctx);
    assert.deepEqual(prose.participants, []);
    stageNarrativeAssetRound(run, { sourceEventId: "preset", source: "scene", age: 20, subject: "操练", narrative: prose.narrative }, prose, { age: 20 });
    sync = true;
    assert.equal((await synchronizeNarrativeAssetBatch(run, world, ctx, "sync", [], true)).status, "skipped");
    const boundary = (id: string) => {
      run.pendingActFinalization = { actId: act.id, sourceEventId: id, nextClock: "hold", eventFlow: {
        flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "experience" } };
      run.narrative.eventFlow!.completed = [{ ...run.pendingActFinalization.eventFlow!, sourceEventId: id, actId: act.id, age: run.age }];
    };
    boundary("preset");
    assert.equal((await synchronizeNarrativeAssetBatch(run, world, ctx, "sync", [], true, "preset")).status, "requested_changed");
    assert.equal(run.narrative.assets!.abilities.length, 1);
    assert.equal(run.narrative.assetBuffer, undefined);
    run.age = 23;
    stageNarrativeAssetRound(run, { sourceEventId: "preset-later", source: "scene", age: 23,
      subject: "接敌", narrative: "你在实战后已经熟练掌握长枪与盾阵。" }, {}, { age: 23 });
    boundary("preset-later");
    await synchronizeNarrativeAssetBatch(run, world, ctx, "sync-later", [], true, "preset-later");
    assert.equal(run.narrative.assets!.abilities[0].mastery, "熟练");
    const system = (payload: any) => apiPath === "/responses" ? payload.instructions : payload.messages.filter((entry: any) => entry.role === "system");
    assert.deepEqual(system(syncRequests[0]), system(syncRequests[1]));
    assert.deepEqual(syncRequests[0].tools, syncRequests[1].tools, "候选登记、现状和年龄变化不改工具 schema");
    assert.ok(!JSON.stringify(syncRequests[0].tools).includes("event-asset:spear"));
  });
});

// State-maintenance tests begin after first-card registration; seed it explicitly.
function registerOriginFixture(run: Parameters<typeof applyEventAssetChanges>[0]) {
  applyEventAssetChanges(run, run.narrative.assetBuffer!, {
    introductions: (run.storyPackSnapshot!.eventFlow!.originRoles ?? []).map(roleId => ({ roleId })), updates: []
  });
}

async function fixture(actIndex = 0, flowId?: string, packId = "ancient.frontier-commander", currentProtocol = false) {
  const base = (await loadNarrativeWorldDefinition("ancient"))!, pack = (await loadNarrativeStoryPack(base, packId))!;
  // Existing v19/v20 tests exercise the legacy router. New-protocol tests below
  // keep the published entries and continuations and use the current runtime.
  if (!currentProtocol && packId === "ancient.frontier-commander") {
    delete pack.eventFlow!.protocolVersion;
    delete pack.eventFlow!.actEntries;
    for (const group of pack.eventFlow!.groups) for (const node of group.events) {
      const results = node.kind === "choice" ? node.options.flatMap(option => [option.success, option.failure])
        : node.kind === "decision" ? node.options.map(option => option.outcome) : node.kind === "settlement" ? node.rules : [node.outcome];
      for (const result of results) { delete result.nextEventIds; delete result.nextFlowIds; }
    }
  }
  const definition = resolveNarrativeExperience(base, pack), tuning = createDefaultGameplayTuning(); tuning.bootstrap.selectedCardMin = 0;
  const run = createRun({ world, difficulty, tuning, cards: [], narrativeEnabled: true, storyPack: pack }, {
    clientId: "flow-test", worldId: world.id, storyPackId: pack.id, difficultyId: difficulty.id, personaPrompt: "军户孩子",
    talentPointTotal: 25, stats: { intelligence: 5, charisma: 5, family: 5, fortune: 5, physique: 5 }, selectedCardIds: [] });
  run.age = 20; run.narrative.version = currentProtocol ? eventFlowRuntimeVersion(pack.eventFlow) : 19;
  run.narrative = ensureNarrativeActRuntime(run.narrative, definition, 20);
  const act = definition.mainlineActs![actIndex];
  run.narrative.actRuntime!.actId = act.id; run.narrative.actRuntime!.admittedAtAge = 20;
  const groups = pack.eventFlow!.groups.filter(group => group.actIds.includes(act.id));
  run.narrative.eventFlow = { actId: act.id, eventIndex: 0, bindings: {},
    flowId: flowId ?? groups[0].id, completed: [], completedFlows: [] };
  const roles = eventFlowRoles(pack.eventFlow!, act.id), standards = { objective: act.objective!, closureMeaning: act.closureMeaning! };
  if (currentProtocol) {
    run.narrative.actRuntime!.preparation = { requestId: "fixture", status: "pending", bufferedTurns: 0 };
    applyActPreparationResult(run, act.id, "fixture", parseEventActPreparation(eventHostingFixture(roles), act.id, standards, []));
  } else commitNarrativeActOutline(run.narrative, parseNarrativeActWorldCard({ ...hostingFixture(),
    flowBindings: roles.map(role => ({ roleId: role.id, name: "实名" + role.id }))
  }, act.id, standards));
  return { run, definition, act, pack };
}

// Finalization tests supply a settled branch as fixture data. Choices still
// enter through a pending background and the normal answer/commit boundary.
function commitFlowFixtureResult(run: Parameters<typeof advanceWithDynamicNarrativeScene>[0],
  definition: Parameters<typeof advanceWithDynamicNarrativeScene>[2], payload: Parameters<typeof advanceWithDynamicNarrativeScene>[3]) {
  const step = currentEventFlowStep(run)!;
  if (step.event.kind !== "choice" && step.event.kind !== "decision") {
    advanceWithDynamicNarrativeScene(run, world, definition, payload);
    return;
  }
  advanceWithDynamicNarrativeScene(run, world, definition, { ...payload, narrative: "本次行动的待选背景。",
    createsDecision: true, attributeOutcome: undefined, eventFlow: { ...payload.eventFlow!, outcome: "pending" } });
  const outcome = payload.eventFlow!.outcome;
  const selected = outcome.split(":")[step.event.kind === "decision" ? 1 : 0];
  if (step.event.kind === "decision") selectDirectChoice(run, selected);
  else {
    run.nextMilestoneChoice!.check = prepareChoiceCheck(run, definition, step.event.check);
    const roll = rollChoice(run, selected as "safe" | "balanced" | "risky");
    // Explicit saved-result fixture, rather than a live-play outcome override.
    run.choiceExecution!.roll = { ...roll, success: outcome.endsWith(":success") };
  }
  run.choiceExecution!.outcome = { narrative: payload.narrative, effects: payload.attributeOutcome?.effects ?? [],
    nextClock: payload.nextClock!, assetActivity: { locationIds: [], abilityIds: [] } };
  const options = { narrative: payload.narrative, narrativeOutcome: payload.attributeOutcome ?? { effects: [] },
    narrativeWorld: definition, deferCompletion: true };
  const committed = step.event.kind === "decision" ? applyDirectNarrativeDecision(run, world, selected, options)
    : applyMilestoneDecisionAndAdvance(run, world, difficulty, selected as "safe" | "balanced" | "risky", options);
  completeMilestoneDecision(run, committed.decisionEvent, committed.sourceEventId, [], { narrativeWorld: definition });
}

test("整组观察按提交顺序读取原文，含抉择背景及关联求生，不混入摘要或外部生活", async () => {
  const { run, act } = await fixture(1, "regional-lord", "ancient.sovereign-rise", true);
  const group = { actId: act.id, flowId: "regional-lord" };
  const source = (id: string, text: string, turnId?: string) => {
    commitNarrativeMemory(run.narrative, { id: "memory:" + id, age: 41, text, factionIds: [], characterIds: [], factIds: [] });
    return commitNarrativeEpisode(run, { callId: id, sourceEventId: id, turnKind: "scene", age: 41, actId: act.id, turnId });
  };
  const first = source("group:first", "军议已经确定驻地和统辖，诸军各自回驻。", "turn:first");
  source("outside:life", "外部生活不应进入观察。");
  source("other:flow", "其他组不应进入观察。");
  const last = source("group:last", "你与家人开始战后生活。", "turn:last");
  const choice = { mode: "check" as const, sceneId: "scene:actual", revision: 1, age: 41,
    background: "敌军来攻，你正面临本次守城。", options: [{ id: "unselected", label: "未选", description: "未选结果不应进入观察。" }] };
  const base = { age: 41, ageStage: run.ageStage, statChanges: {}, statsSnapshot: { ...run.stats }, itemsSnapshot: [], fameSnapshot: 0, createdAt: 0 };
  run.turnRecords = [
    { ...base, turnId: "turn:first", sequence: 1, kind: "choice_outcome", narrative: "军议已经确定驻地和统辖，诸军各自回驻。", choice,
      decisionResult: { sceneId: choice.sceneId, revision: 1, status: "settled" } },
    { ...base, turnId: "turn:last", sequence: 3, kind: "scene", narrative: "你与家人开始战后生活。" }
  ];
  run.history = [
    { age: 41, title: "前事", summary: run.turnRecords[0].narrative, statChanges: {}, tags: [] },
    { age: 41, title: "求生", summary: "你经救治脱离了生命危险。", statChanges: {}, tags: ["survival_recovered"] },
    { age: 41, title: "生活", summary: "外部生活不应进入观察。", statChanges: {}, tags: [] },
    { age: 41, title: "组末", summary: run.turnRecords[1].narrative, statChanges: {}, tags: [] }
  ];
  run.narrative.eventFlow!.completed = [
    { ...group, nodeId: "verdict", outcome: "experience", sourceEventId: first.sourceEventId, age: 41 },
    { ...group, flowId: "other", nodeId: "other", outcome: "experience", sourceEventId: "other:flow", age: 41 },
    { ...group, nodeId: "life", outcome: "experience", sourceEventId: last.sourceEventId, age: 41 }
  ];
  run.narrative.memoryDigests = [{ id: "digest", format: "effective_facts", scope: "run", revision: 1,
    throughEpisodeId: last.id, coveredEpisodeIds: [first.id, last.id], summary: "旧摘要不应进入观察。", activeFactIds: [], historicalFactIds: [], characterIds: [], updatedAt: 0 }];
  run.narrative.episodes.reverse();
  const text = narrativeEventGroupProse(JSON.parse(JSON.stringify(run)), group);
  assert.ok(text.indexOf(choice.background) < text.indexOf(run.turnRecords[0].narrative));
  assert.ok(text.indexOf(run.turnRecords[0].narrative) < text.indexOf("经救治"));
  assert.ok(text.indexOf("经救治") < text.indexOf(run.turnRecords[1].narrative));
  assert.equal(text.split(run.turnRecords[0].narrative).length - 1, 1);
  assert.doesNotMatch(text, /外部生活不应|其他组不应|旧摘要不应|未选结果不应|检定|成功率/);

  // A recovered save may already have acknowledged the first unit under the
  // old schedule. Group maintenance still receives the full actual exchange.
  run.turnRecords[0].choiceOutcome = { label: "守住城门", description: "带本部守住城门，掩护伤兵撤走。" } as any;
  run.pendingActFinalization = { actId: act.id, sourceEventId: last.sourceEventId, nextClock: "hold",
    eventFlow: { flowId: group.flowId, eventIndex: 1, nodeId: "life", outcome: "experience" } };
  run.narrative.assetBuffer = { locations: [], abilities: [], characters: [], rounds: [
    { sourceEventId: "failed:previous", source: "scene", age: 40, subject: "前组", narrative: "尚未处理的旧批次。" },
    { sourceEventId: last.sourceEventId, source: "scene", age: 41, flowId: group.flowId, actId: act.id,
      subject: "组末", narrative: run.turnRecords[1].narrative }
  ] };
  const restored: typeof run = JSON.parse(JSON.stringify(run));
  preparePresetGroupAssetBatch(restored);
  const batch = restored.narrative.assetBuffer!;
  assert.deepEqual(batch.rounds.map(round => round.sourceEventId), ["failed:previous", first.sourceEventId, last.sourceEventId]);
  const actual = batch.rounds[1].narrative;
  for (const part of [choice.background, "玩家已选行动：守住城门", "经救治脱离了生命危险", run.turnRecords[0].narrative])
    assert.equal(actual.split(part).length - 1, 1);
  assert.doesNotMatch(actual, /外部生活不应|其他组不应|旧摘要不应|未选结果不应/);
  const once = JSON.stringify(batch);
  preparePresetGroupAssetBatch(restored);
  assert.equal(JSON.stringify(batch), once, "恢复及再次准备不重复实际正文或求生结果");
});

test("当前组来源跨过240条窗口和保存恢复仍可观察，收尾后恢复窗口", async () => {
  const { run, act } = await fixture();
  const flowId = run.narrative.eventFlow!.flowId!;
  const source = (id: string, text: string) => {
    commitNarrativeMemory(run.narrative, { id: "memory:" + id, age: 20, text, factionIds: [], characterIds: [], factIds: [] });
    commitNarrativeEpisode(run, { callId: id, sourceEventId: id, turnKind: "scene", age: 20, actId: act.id });
  };
  source("active:early", "仍待整组观察的早期成果。");
  run.narrative.eventFlow!.completed.push({ actId: act.id, flowId, nodeId: "early", outcome: "experience", sourceEventId: "active:early", age: 20 });
  for (let i = 0; i < 245; i++) source("background:" + i, "外部生活" + i);
  run.narrative = ensureNarrativeRunState(JSON.parse(JSON.stringify(run.narrative)), true);
  assert.equal(run.narrative.episodes.length, 241);
  assert.equal(run.narrative.memoryEntries.length, 241);
  assert.match(narrativeEventGroupProse(run, { actId: act.id, flowId }), /仍待整组观察的早期成果/);
  assert.ok(!run.narrative.episodes.some(entry => entry.sourceEventId === "background:0"));
  run.narrative.eventFlow!.completedFlows.push({ actId: act.id, flowId, sourceEventId: "active:early" });
  source("after:closure", "后续生活。");
  assert.equal(run.narrative.episodes.length, 240);
  assert.equal(run.narrative.memoryEntries.length, 240);
  assert.ok(!run.narrative.episodes.some(entry => entry.sourceEventId === "active:early"));
});

test("逐鹿三幕观察只供应原收束标准与实际正文，不供应objective，世界卡和旧快照保留原值", async t => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async t => {
    const { run, definition } = await fixture(1, "regional-lord", "ancient.sovereign-rise", true);
    const expected = ["主角与部众已在旧渡寨落脚，并开始经营渡口的生活。",
      "关道反攻后的整编与分驻已经落实，主角已经按战后确定的职权实际带领部众。",
      "天下争夺已经形成实际结果，主角已带着这一结果经历后半生，一生有了归宿；实际死亡或被清算可按整局标准提前收束。"];
    const saved = JSON.parse(JSON.stringify(run.storyPackSnapshot));
    saved.acts[1].payoffMeaning = "旧存档的原判据";
    const oldCard = structuredClone(run.narrative.actRuntime!.outline!);
    oldCard.closureMeaning = "旧存档的原判据";
    const oldState = structuredClone(run.narrative);
    oldState.actRuntime!.outline = oldCard;
    const oldDefinition = resolveNarrativeExperience((await loadNarrativeWorldDefinition("ancient"))!, saved);
    assert.equal(oldDefinition.mainlineActs![1].closureMeaning, "旧存档的原判据");
    assert.equal(ensureNarrativeRunState(JSON.parse(JSON.stringify(oldState)), true).actRuntime!.outline!.closureMeaning, "旧存档的原判据");
    const restored = ensureNarrativeRunState(JSON.parse(JSON.stringify(run.narrative)), true);
    assert.deepEqual(restored.actRuntime!.outline, run.narrative.actRuntime!.outline);
    const captures: any[] = [];
    const respond = async (payload: any) => {
      captures.push(payload);
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: "observe_act_closure", arguments: '{"decision":"ongoing"}', call_id: "observe" }] }
        : reply("observe_act_closure", { decision: "ongoing" });
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
    for (const [index, act] of definition.mainlineActs!.entries()) {
      assert.equal(act.closureMeaning, expected[index]);
      const card = parseNarrativeActWorldCard(hostingFixture("本幕起始背景"), act.id,
        { objective: act.objective!, closureMeaning: act.closureMeaning! });
      await observeNarrativeAct(run, world, { callId: "goals:" + index, actId: act.id, sourceEventId: "source:" + index,
        outline: card, currentSituation: "本组已经提交的实际正文。", eventFlowMode: true },
      { ...context, providerConfig: { ...context.providerConfig!, apiPath }, narrativePlan: buildNarrativePromptPlan(run, definition, null, "observation") });
      const text = JSON.stringify(apiPath === "/responses" ? captures[index].input : captures[index].messages);
      assert.equal(text.split(expected[index]).length - 1, index === 2 ? 0 : 1);
      assert.equal(text.split("本组已经提交的实际正文。").length - 1, 1);
      assert.equal(text.includes((run.storyPackSnapshot as import("@reroll/shared").NarrativeStoryPackDefinition).acts[2].endingDirections!.closureBoundary!), index === 2);
      if (index !== 2) assert.doesNotMatch(JSON.stringify(captures[index]), /run_ended|endingPolarity|lifeStatus|deathCause|整局|结局|本幕序位/);
      assert.ok(!JSON.stringify(captures[index]).includes(act.objective!));
      assert.ok(!JSON.stringify(captures[index]).includes("本幕目的"));
      assert.equal(card.objective, act.objective, "仅观察投影移除objective，世界卡本身不变");
      assert.ok(!text.includes("义军会盟后的关道反攻已经结束"));
      assert.ok(!text.includes("本幕起始背景"));
    }
    assert.equal(saved.acts[1].payoffMeaning, "旧存档的原判据");
  });
});

test("日常方向选择最大缺口、固定顺序解决并列，无缺口抽取只依赖已提交来源和年龄", async () => {
  const { run, definition } = await fixture(1, "company-training");
  const range = { fromAge: 21, toAge: 23 };
  const deficits = [{ stat: "physique" as const, value: 5, target: 10 },
    { stat: "intelligence" as const, value: 3, target: 8 }, { stat: "charisma" as const, value: 4, target: 6 }];
  assert.equal(resolveNarrativeLifeGrowthStat(run, range, deficits), "intelligence");
  assert.equal(resolveNarrativeLifeGrowthStat(run, range, [...deficits].reverse()), "intelligence");
  assert.equal(resolveNarrativeLifeGrowthStat(run, range, [{ stat: "physique", value: 5, target: 11 }, ...deficits]), "physique");
  const selected = resolveNarrativeLifeGrowthStat(run, range);
  assert.equal(resolveNarrativeLifeGrowthStat(JSON.parse(JSON.stringify(run)), range), selected);
  run.narrative.memoryRevision += 1;
  assert.equal(resolveNarrativeLifeGrowthStat(run, range), selected);
  assert.equal(resolveNarrativeLifeGrowthStat(run, range, [{ stat: "physique", value: 10, target: 9 }]), selected);
  const seen = new Set(Array.from({ length: 100 }, (_, i) => resolveNarrativeLifeGrowthStat(run, { fromAge: i + 1, toAge: i + 2 })));
  assert.equal(seen.size, 5);
  const actions = definition.progression!.lifeGrowthActions;
  const action = resolveNarrativeLifeGrowthAction(run, range, selected, actions);
  assert.ok(actions[selected].includes(action));
  assert.equal(resolveNarrativeLifeGrowthAction(JSON.parse(JSON.stringify(run)), range, selected, actions), action);
  run.narrative.memoryRevision += 1;
  assert.equal(resolveNarrativeLifeGrowthAction(run, range, selected, actions), action);
  assert.equal(resolveNarrativeLifeGrowthAction(run, range, "physique", { ...actions, physique: ["同一训练可以继续"] }), "同一训练可以继续");
  assert.throws(() => resolveNarrativeLifeGrowthAction(run, range, selected, undefined), /life_growth_actions_invalid/);
});

test("古代五属性行动连续抽取不重复，单候选世界保持原行为", async () => {
  const { run, definition } = await fixture(1, "company-training");
  const actions = definition.progression!.lifeGrowthActions;
  for (const stat of ["intelligence", "charisma", "family", "fortune", "physique"] as const) {
    assert.ok(new Set(actions[stat]).size > 1, "古代每项属性必须有可替换行动");
    for (let index = 0; index < 60; index++) {
      const range = { fromAge: index + 1, toAge: index + 2 };
      const before = structuredClone(run.narrative);
      const action = resolveNarrativeLifeGrowthAction(run, range, stat, actions);
      assert.notEqual(action, run.narrative.lastDailyLifeAction?.action);
      assert.ok(actions[stat].includes(action));
      assert.equal(resolveNarrativeLifeGrowthAction(JSON.parse(JSON.stringify(run)), range, stat, actions), action);
      assert.deepEqual(run.narrative, before, "抽取和失败重试不提前消费行动");
      commitNarrativeEpisode(run, { callId: "daily", sourceEventId: `${stat}:${index}`, turnKind: "background", age: range.toAge,
        lifeGrowth: { stat, action } });
    }
  }
  const range = { fromAge: 80, toAge: 82 };
  run.narrative.lastDailyLifeAction = { sourceEventId: "last", stat: "physique", action: "跑步" };
  assert.equal(resolveNarrativeLifeGrowthAction(run, range, "physique", { ...actions, physique: ["跑步", " 跑步 ", "练剑"] }), "练剑");
  for (const worldId of ["modern", "fantasy"]) {
    const singleton = (await loadNarrativeWorldDefinition(worldId))!.progression!.lifeGrowthActions;
    for (const stat of ["intelligence", "charisma", "family", "fortune", "physique"] as const) {
      assert.equal(singleton[stat].length, 1);
      run.narrative.lastDailyLifeAction = { sourceEventId: "last", stat, action: singleton[stat][0] };
      assert.equal(resolveNarrativeLifeGrowthAction(run, range, stat, singleton), singleton[stat][0]);
    }
  }
});

test("日常去重只随实际提交更新，跨幕读档、截断提交、失败事务与重复提交保持一致", async () => {
  const { run, definition, pack } = await fixture(1, "company-training", "ancient.frontier-commander", true);
  const range = { fromAge: 21, toAge: 23 }, stat = "physique" as const;
  const action = resolveNarrativeLifeGrowthAction(run, range, stat, definition.progression!.lifeGrowthActions);
  const draft = { callId: "daily", sourceEventId: "daily:21:23", turnKind: "background" as const,
    ageFrom: 21, age: 21, lifeGrowth: { stat, action } };
  const before = structuredClone(run.narrative);
  await assert.rejects(runNarrativeTurnTransaction(run, async working => {
    commitNarrativeEpisode(working, draft);
    throw new Error("commit_failed");
  }), /commit_failed/);
  assert.deepEqual(run.narrative, before);
  assert.equal(resolveNarrativeLifeGrowthAction(run, range, stat, definition.progression!.lifeGrowthActions), action);
  commitNarrativeEpisode(run, draft);
  assert.deepEqual(run.narrative.lastDailyLifeAction, { sourceEventId: draft.sourceEventId, ...draft.lifeGrowth });
  const restored = JSON.parse(JSON.stringify(run)) as typeof run;
  restored.narrative = ensureNarrativeRunState(restored.narrative, true);
  restored.narrative.actRuntime!.actId = pack.acts[2].id;
  const nextRange = { fromAge: 22, toAge: 24 };
  const nextAction = resolveNarrativeLifeGrowthAction(restored, nextRange, stat, definition.progression!.lifeGrowthActions);
  assert.notEqual(nextAction, action);
  commitNarrativeEpisode(restored, { ...draft, sourceEventId: "next", age: 24, lifeGrowth: { stat, action: nextAction } });
  const latest = structuredClone(restored.narrative.lastDailyLifeAction);
  commitNarrativeEpisode(restored, draft);
  commitNarrativeEpisode(restored, { callId: "aftermath", sourceEventId: "aftermath", turnKind: "background", age: 25 });
  commitNarrativeEpisode(restored, { ...draft, sourceEventId: "event-life", turnKind: "scene", age: 25 });
  assert.deepEqual(restored.narrative.lastDailyLifeAction, latest);
  // The last daily source survives beyond the retained episode/history window.
  for (let index = 0; index < 250; index++) commitNarrativeEpisode(restored, {
    callId: "scene", sourceEventId: "later:" + index, turnKind: "scene", age: 26
  });
  const loaded = ensureNarrativeRunState(JSON.parse(JSON.stringify(restored.narrative)), true);
  assert.deepEqual(loaded.lastDailyLifeAction, latest);
  assert.notEqual(resolveNarrativeLifeGrowthAction({ ...restored, narrative: loaded }, nextRange, stat, definition.progression!.lifeGrowthActions), nextAction);
});

test("三个世界共用五属性行动合同，缺失、空值和多余属性不能加载", async () => {
  for (const worldId of ["ancient", "modern", "fantasy"]) {
    const definition = (await loadNarrativeWorldDefinition(worldId))!;
    validateNarrativeWorldFactContract(definition);
    for (const mutate of [
      (value: any) => { delete value.progression.lifeGrowthActions; },
      (value: any) => { value.progression.lifeGrowthActions.physique = []; },
      (value: any) => { value.progression.lifeGrowthActions.physique = [" "]; },
      (value: any) => { value.progression.lifeGrowthActions.unknown = ["行动"]; }
    ]) {
      const invalid = structuredClone(definition);
      mutate(invalid);
      assert.throws(() => validateNarrativeWorldFactContract(invalid), /life_growth_actions_invalid/);
    }
  }
});

test("两种外部生活职责贯通两种provider，准备优先日常且工具和固定前缀不随年龄与方向变化", async t => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async t => {
    const { run, definition, act } = await fixture(1, "company-training", "ancient.frontier-commander", true);
    Object.assign(run.narrative.actRuntime!, { growthFocusId: "retired", growthFocusOptions: [
      { id: "retired", label: "旧风格", description: "RETIRED_GROWTH_STYLE" }
    ] });
    const captures: any[] = [];
    const respond = async (payload: any) => {
      captures.push(payload);
      const args = { narrative: "你与亲友度过一段不同于往年的生活。" };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: "render_background_prose", arguments: JSON.stringify(args), call_id: "life" }] }
        : reply("render_background_prose", args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
    for (const lifePurpose of ["daily", "aftermath"] as const) for (const age of [21, 24]) {
      run.age = age;
      await generateDynamicNarrativeScene(run, world, { act, presentation: "summary", sceneAge: age + 1,
        backgroundAgeRange: { fromAge: age + 1, toAge: age + 1 }, allowedTurnKinds: ["background"], knownCharacters: [],
        socialForces: [], lifeGrowthStat: age === 21 ? "physique" : "charisma", lifeGrowthAction: age === 21 ? "跑步" : "帮药铺采药",
        preparation: { mode: "life_interval", lifePurpose, lifeRange: { fromAge: 20, throughAge: 25 }, deficits: [],
          aftermathFocus: lifePurpose === "aftermath" ? { text: age === 21 ? "修屋" : "乡邻换工", throughAge: age + 1, continuing: age === 24 } : undefined },
        backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run) }, { ...context, providerConfig: { ...context.providerConfig!, apiPath },
        narrativePlan: buildNarrativePromptPlan(run, definition, null, "background") });
    }
    await generateDynamicNarrativeScene(run, world, { act, presentation: "summary", sceneAge: 25,
      backgroundAgeRange: { fromAge: 25, toAge: 25 }, allowedTurnKinds: ["background"], knownCharacters: [],
      socialForces: [], lifeGrowthStat: "physique", lifeGrowthAction: "运粮", preparation: { mode: "flow_prepare", lifePurpose: "aftermath", deficits: [{ stat: "physique", label: "体魄", value: 5, target: 10 }] },
      backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run) }, { ...context, providerConfig: { ...context.providerConfig!, apiPath },
      narrativePlan: buildNarrativePromptPlan(run, definition, null, "background") });
    const system = (p: any) => apiPath === "/responses" ? p.instructions : p.messages[0].content;
    const messages = (p: any) => apiPath === "/responses" ? p.input : p.messages;
    for (const [i, capture] of captures.entries()) {
      const duty = i === 2 || i === 3 ? "把这项变化作为组织故事的依据"
        : "按给定行动，用一两句短句交代本段生活。";
      assert.equal(system(capture).split(duty).length - 1, 1);
      assert.ok(system(capture).startsWith("只完成下述写作任务。"));
      if (i === 2 || i === 3) {
        const task = JSON.stringify(messages(capture));
        assert.match(task, i === 2 ? /本段主事：修屋/ : /本段主事：乡邻换工/);
        assert.doesNotMatch(task, i === 2 ? /乡邻换工|整段生活区间/ : /修屋|整段生活区间/);
        assert.equal(task.includes("承接求生后的新处境"), i === 3);
      }
      assert.equal(JSON.stringify(messages(capture)).split("本段成长属性：").length - 1, i === 2 || i === 3 ? 0 : 1);
      assert.equal(JSON.stringify(messages(capture)).split("本段行动：").length - 1, i === 2 || i === 3 ? 0 : 1);
      assert.ok(!system(capture).includes("本段行动："));
      assert.ok(!JSON.stringify(capture).includes("旧责任清单不应发送"));
      assert.ok(!JSON.stringify(capture).includes("RETIRED_GROWTH_STYLE"));
      assert.ok(!JSON.stringify(capture).includes("你的学习与行动方式"));
      const tool = apiPath === "/responses" ? capture.tools[0] : capture.tools[0].function;
      assert.equal(tool.parameters.properties.narrative.description, i === 2 || i === 3 ? "本段生活正文。" : "一两句短句交代本段生活。");
      assert.deepEqual(capture.tools, captures[i === 2 || i === 3 ? 2 : 0].tools);
      assert.deepEqual(messages(capture).find((m: any) => m.content?.startsWith("【长期设定】")), messages(captures[0]).find((m: any) => m.content?.startsWith("【长期设定】")));
    }
    assert.equal(system(captures[0]), system(captures[1]));
    assert.equal(system(captures[2]), system(captures[3]));
    assert.equal(system(captures[4]), system(captures[0]));
    assert.ok(JSON.stringify(messages(captures[4])).includes("本段行动：运粮"));
    assert.ok(!JSON.stringify(messages(captures[4])).includes("准备不足项"));
  });
});

test("日常正文与结算收到同一成长方向，结算仍提取实际变化，后日谈不带训练主题", async t => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async t => {
    const { run, definition, act } = await fixture(1, "company-training", "ancient.frontier-commander", true);
    const captures: any[] = [];
    const respond = async (payload: any) => {
      captures.push(payload);
      const name = apiPath === "/responses" ? payload.tools[0].name : payload.tools[0].function.name;
      const args = name === "render_background_prose" ? { narrative: "你在余暇爬山练力，体能有了长进。" }
        : { effects: [{ stat: "physique", direction: "up", band: "medium" }] };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name, arguments: JSON.stringify(args), call_id: name }] } : reply(name, args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
    const input = { act, presentation: "summary" as const, sceneAge: 23, backgroundAgeRange: { fromAge: 21, toAge: 23 },
      allowedTurnKinds: ["background" as const], knownCharacters: [], socialForces: [], storyPatterns: [], statTiers: resolveNarrativeStatTiers(run.stats),
      lifeGrowthStat: "physique" as const, lifeGrowthAction: "跑步",
      preparation: { mode: "prepare" as const, deficits: [{ stat: "physique" as const, label: "体魄", value: 5, target: 12 },
        { stat: "intelligence" as const, label: "智力", value: 5, target: 8 }] }, backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run) };
    const ctx = { ...context, providerConfig: { ...context.providerConfig!, apiPath }, narrativePlan: buildNarrativePromptPlan(run, definition, null, "background") };
    const before = structuredClone({ stats: run.stats, history: run.history, age: run.age });
    const scene = await generateDynamicNarrativeScene(run, world, input, ctx);
    const settled = await settleDynamicNarrativeScene(run, world, input, scene, ctx);
    const text = (p: any) => JSON.stringify(apiPath === "/responses" ? p.input : p.messages);
    for (const capture of captures) {
      assert.equal(text(capture).split("本段成长属性：体魄。").length - 1, 1);
      assert.equal(text(capture).split("本段行动：跑步").length - 1, 1);
      assert.ok(!text(capture).includes("本段成长方向："));
      assert.ok(!text(capture).includes("准备不足项"));
    }
    assert.deepEqual(settled.backgroundAttributeEffects, [{ stat: "physique", direction: "up", band: "medium" }]);
    assert.equal(approveNarrativeAttributeOutcome(run, world, { effects: settled.backgroundAttributeEffects! }, "background", input.backgroundAttributePolicy)!.physique, 2);
    assert.deepEqual({ stats: run.stats, history: run.history, age: run.age }, before);
    const aftermath = { ...input, lifeGrowthStat: "physique" as const, preparation: { mode: "life_interval" as const, lifePurpose: "aftermath" as const, deficits: [] } };
    await settleDynamicNarrativeScene(run, world, aftermath, scene, ctx);
    assert.ok(!text(captures.at(-1)).includes("本段成长属性"));
    assert.ok(!text(captures.at(-1)).includes("本段行动：跑步"));
    assert.deepEqual(captures[1].tools, captures[2].tools);
  });
});

test("生活用途读取素材且缺省日常，选择用途不重抽年数", async () => {
  const { run } = await fixture(1, "company-training", "ancient.frontier-commander", true);
  const step = currentEventFlowStep(run)!;
  const interval = step.event.lifeBefore!;
  delete interval.purpose;
  const daily = prepareEventFlowLifeInterval(run)!;
  assert.equal(daily.purpose, "daily");
  interval.purpose = "aftermath";
  const after = prepareEventFlowLifeInterval(run)!;
  assert.equal(after.purpose, "aftermath");
  assert.equal(after.fromAge, daily.fromAge);
  assert.equal(after.throughAge, daily.throughAge);
  assert.deepEqual(prepareEventFlowLifeInterval(JSON.parse(JSON.stringify(run))), after);
  assert.equal(run.storyPackSnapshot!.version, 2);
  if (run.storyPackSnapshot!.version !== 2) throw new Error("legacy_fixture_required");
  const legacyPack = run.storyPackSnapshot!;
  validateNarrativeEventFlow(legacyPack.eventFlow!, legacyPack);
  interval.purpose = "unknown" as any;
  assert.throws(() => validateNarrativeEventFlow(legacyPack.eventFlow!, legacyPack));
});

test("事件组统一使用24版，素材协议仍决定能力，旧局只读", async () => {
  const base = (await loadNarrativeWorldDefinition("ancient"))!;
  for (const id of ["ancient.frontier-commander", "ancient.sovereign-rise"]) {
    const pack = (await loadNarrativeStoryPack(base, id))!;
    assert.equal(pack.eventFlow!.protocolVersion, 2);
    assert.equal(eventFlowRuntimeVersion(pack.eventFlow), 24);
    for (const old of [18, 19, 20, 21, 22, 23]) assert.equal(canAdvanceEventFlowVersion(old, pack.eventFlow), false);
    assert.equal(canAdvanceEventFlowVersion(24, pack.eventFlow), true);
    const renamed = structuredClone(pack.eventFlow!); renamed.id = "another-world.another-story";
    assert.ok(validateNarrativeEventFlow(renamed, { ...pack, id: renamed.id, eventFlowId: renamed.id }));
    assert.equal(eventFlowRuntimeVersion(renamed), 24);
    delete renamed.actEntries;
    assert.throws(() => validateNarrativeEventFlow(renamed, { ...pack, id: renamed.id, eventFlowId: renamed.id }), /act_entry_missing/);
  }
  const legacy = (await loadNarrativeStoryPack(base, "ancient.court-minister"))!;
  assert.equal(eventFlowRuntimeVersion(legacy.eventFlow), 24);
  assert.equal(canAdvanceEventFlowVersion(24, legacy.eventFlow), true);
  assert.equal(canAdvanceEventFlowVersion(18), true);
});

test("边境非授将结果接直接去留，不抽取晋升补考或其他全幕单元", async () => {
  const { run, pack } = await fixture(1, "border-campaign", "ancient.frontier-commander", true);
  const state = run.narrative.eventFlow!;
  const group = pack.eventFlow!.groups.find(group => group.id === state.flowId)!;
  state.eventIndex = group.events.findIndex(node => node.id === "general-commission");
  const step = currentEventFlowStep(run)!;
  for (const outcome of ["settlement:retain-command", "settlement:reduce-command"]) {
    state.completed = [{ sourceEventId: outcome, actId: state.actId, flowId: group.id, nodeId: step.event.id, outcome, age: run.age }];
    assert.equal(eventFlowResult(run, outcome).endsFlow, undefined);
    assert.deepEqual(availableNextEventUnits(run, step).map(node => node.id), ["service-direction"]);
  }
  state.eventIndex = group.events.findIndex(node => node.id === "service-direction");
  state.completed.push({ sourceEventId: "leave", actId: state.actId, flowId: group.id, nodeId: "service-direction", outcome: "decision:leave", age: run.age });
  assert.deepEqual(availableNextEventFlows(run).map(group => group.id), ["retired-life"]);
  const input = eventFlowRenderInput(run, currentEventFlowStep(run)!);
  assert.equal(input.kind, "decision");
  assert.ok(!JSON.stringify(input).includes("nextFlowIds"));
  assert.ok(!JSON.stringify(input).includes("归乡后的生活尚待展开"), "未选结果不提前发送正文");
});

test("边境直接去留保存恢复后无掷点，接受现职换幕，离军接生活", async t => {
  for (const selected of ["remain", "leave"] as const) await t.test(selected, async t => {
    const { run, definition, pack } = await fixture(1, "border-campaign", "ancient.frontier-commander", true);
    const flow = pack.eventFlow!.groups.find(group => group.id === "border-campaign")!;
    run.narrative.eventFlow!.eventIndex = flow.events.findIndex(node => node.id === "service-direction");
    const step = currentEventFlowStep(run)!;
    advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
      narrative: "你已留任校尉，面对继续服役与交接离军的去留。", createsDecision: true,
      eventFlow: { flowId: flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "pending" } });
    const choice = toPublicMilestoneChoice(run)!;
    assert.equal(choice.mode, "direct"); assert.equal(choice.check, undefined);
    assert.ok(choice.options.every(option => option.probability === undefined));
    selectDirectChoice(run, selected);
    const restored = JSON.parse(JSON.stringify(run)) as typeof run;
    restored.narrative = ensureNarrativeRunState(restored.narrative, true);
    selectDirectChoice(restored, selected); assert.equal(restored.choiceExecution!.roll, undefined);
    restored.choiceExecution!.outcome = { narrative: selected === "remain" ? "你接受校尉现职继续服役。" : "你已交清军职离军，归乡生活尚未展开。",
      effects: [], nextClock: "hold", assetActivity: { locationIds: [], abilityIds: [] } };
    const options = { narrative: restored.choiceExecution!.outcome.narrative, narrativeOutcome: { effects: [] }, narrativeWorld: definition, deferCompletion: true };
    const committed = applyDirectNarrativeDecision(restored, world, selected, options);
    completeMilestoneDecision(restored, committed.decisionEvent, committed.sourceEventId, [], { narrativeWorld: definition });
    t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
      assert.equal(payload.tools[0].function.name, "observe_act_closure", "单候选不额外请求路由");
      return reply("observe_act_closure", selected === "remain" ? { decision: "act_closed", evidence: "带队实践及军议已完成，你接受现职继续服役。" } : { decision: "ongoing", evidence: "" });
    });
    await finishPendingNarrativeActEvent(restored, world, definition, context, async () => {});
    assert.equal(restored.narrative.sceneClock.mode, "hold");
    assert.equal(restored.pendingActFinalization, undefined);
    if (selected === "remain") assert.equal(restored.narrative.actRuntime!.actId, pack.acts[2].id);
    else assert.equal(currentEventFlowStep(restored)!.flow.id, "retired-life");
    assert.equal(restored.narrative.confirmedEnding, undefined);
  });
});

test("战后战果明确接通封赏或降调，第二幕离军仍有完整归乡人生", async () => {
  const { run, pack } = await fixture(2, "victory-honors", "ancient.frontier-commander", true);
  const state = run.narrative.eventFlow!;
  for (const [outcome, next] of [["decision:serve", "honored-later-life"], ["decision:retire", "honorable-retirement"]]) {
    state.completed = [{ sourceEventId: outcome, actId: state.actId, flowId: state.flowId!, nodeId: "postwar-choice", outcome, age: run.age }];
    assert.deepEqual(availableNextEventUnits(run, currentEventFlowStep(run)!).map(event => event.id), [next]);
    assert.equal(eventFlowResult(run, outcome).ending, undefined);
  }
  for (const [flowId, nodeId, outcomes] of [
    ["decisive-frontier-war", "war-decision", { "safe:success": "victory-honors", "balanced:success": "victory-honors",
      "risky:success": "victory-honors", "safe:failure": "defeat-transfer", "balanced:failure": "last-frontier-line" }],
    ["last-frontier-line", "last-defense", { "safe:success": "defeat-transfer", "balanced:success": "defeat-transfer", "risky:success": "victory-honors" }]
  ] as const) {
    state.flowId = flowId;
    state.eventIndex = pack.eventFlow!.groups.find(group => group.id === flowId)!.events.findIndex(event => event.id === nodeId);
    for (const [outcome, next] of Object.entries(outcomes)) {
      state.completed = [{ sourceEventId: outcome, actId: state.actId, flowId, nodeId, outcome, age: run.age }];
      assert.deepEqual(availableNextEventFlows(run).map(group => group.id), [next]);
    }
    assert.equal(eventFlowResult(run, "risky:failure").ending!.lifeStatus, "dead");
  }
  const retired = pack.eventFlow!.groups.find(group => group.id === "retired-life")!;
  assert.deepEqual(retired.actIds, [pack.acts[1].id]);
  assert.deepEqual(retired.events.map(event => event.id), ["retired-settling", "retired-years", "retired-later-life"]);
  assert.deepEqual(retired.events.map(event => event.lifeBefore), [
    undefined,
    { minYears: 6, maxYears: 10, purpose: "daily" }, { minYears: 2, maxYears: 4, purpose: "daily" }
  ]);
  for (const id of ["victory-honors", "defeat-transfer"]) {
    const group = pack.eventFlow!.groups.find(group => group.id === id)!;
    assert.ok(group.events.every(event => event.lifeBefore === undefined));
    assert.ok(group.events.every(event => event.kind !== "life" ||
      event.outcome.endsFlow && event.outcome.observationScope === "run"));
  }
  assert.equal(pack.eventFlow!.groups.find(group => group.id === "victory-honors")!.events.find(event => event.id === "honorable-retirement")!.lifeBefore, undefined);
  assert.equal(pack.eventFlow!.groups.some(group => ["peace-service", "postwar-direction"].includes(group.id)), false);
  assert.equal(pack.eventFlow!.groups.find(group => group.id === "defeat-transfer")!.events.some(event => event.kind === "decision"), false);
  assert.ok(!pack.eventFlow!.groups.find(group => group.id === "invasion-arrival")!.requiresItems?.includes("command-banner"));
});

test("生活请求同时标出保存的整个间隔与本次覆盖，动态区间不改变职责", async t => {
  const { run, definition, act } = await fixture(1, "company-training", "ancient.frontier-commander", true);
  const captures: any[] = [];
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    captures.push(payload);
    return reply("render_background_prose", { attributeChange: null, narrative: "你照常服役，与亲友相处。" });
  });
  for (const range of [{ fromAge: 21, toAge: 23 }, { fromAge: 24, toAge: 25 }]) {
    const input: any = { act, presentation: "summary", sceneAge: range.toAge, backgroundAgeRange: range,
      lifeGrowthStat: "physique", lifeGrowthAction: "跑步",
      socialForces: [], storyPatterns: [],
      preparation: { mode: "life_interval", context: "以实际军职服役，与同伍和亲友生活。", lifeRange: { fromAge: 20, throughAge: 25 }, deficits: [] },
      statTiers: {}, backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run), allowedTurnKinds: ["background"] };
    await generateDynamicNarrativeScene(run, world, input, { ...context,
      narrativePlan: buildNarrativePromptPlan(run, definition, null, "background") });
  }
  for (const [index, capture] of captures.entries()) {
    const tasks = capture.messages.filter((message: any) => message.content?.startsWith("【当前任务】"));
    assert.equal(tasks.length, 1);
    const text = tasks[0].content;
    assert.ok(text.includes(index === 0 ? "整段生活区间：20—25岁；本次覆盖：21—23岁" : "整段生活区间：20—25岁；本次覆盖：24—25岁"));
    assert.ok(!text.includes("本段年龄区间"));
    assert.ok(!text.includes("本段结果"));
    assert.ok(!text.includes("以实际军职服役"));
    assert.ok(!text.includes("这一阶段的普通生活"));
    assert.ok(!text.includes("后续事件另行展开"));
    assert.ok(capture.messages[0].content.includes("按给定行动，用一两句短句交代本段生活。"));
  }
  assert.equal(captures.length, 2);
  assert.deepEqual(captures[0].messages.filter((message: any) => message.role === "system"), captures[1].messages.filter((message: any) => message.role === "system"));
  assert.deepEqual(captures[0].tools, captures[1].tools);
});

test("普通幕的显式后续不被观察器换幕或整局判断跳过", async t => {
  for (const decision of ["act_closed", "run_ended", "defeat"] as const) await t.test(decision, async t => {
    const { run } = await fixture(0, "border-childhood", "ancient.frontier-commander", true);
    const captures: any[] = [];
    t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
      captures.push(payload);
      return reply("observe_act_closure", captures.length > 1 ? { decision: "ongoing", evidence: "" }
        : decision === "act_closed" ? { decision, evidence: "童年阶段结束。" }
        : { decision: "run_ended", evidence: decision === "defeat" ? "主角实际战死。" : "可以总结人生。",
          endingPolarity: decision === "defeat" ? "bad" : "normal", lifeStatus: decision === "defeat" ? "dead" : "alive",
          ...(decision === "defeat" ? { deathCause: "战死" } : {}) });
    });
    const observation = await observeNarrativeAct(run, world, { callId: decision, actId: run.narrative.actRuntime!.actId,
      sourceEventId: "closure-test", currentSituation: "主角实际已经发生的经历。", outline: run.narrative.actRuntime!.outline!,
      eventFlowMode: true, actContinuationPending: true }, context);
    assert.equal(observation.decision, "ongoing");
    assert.equal(captures.length, 2);
    if (captures.length === 2) {
      assert.deepEqual(captures[0].tools, captures[1].tools);
      assert.deepEqual(captures[0].messages.filter((message: any) => message.role === "system"), captures[1].messages.filter((message: any) => message.role === "system"));
    }
  });
});

test("组内生活按有无actions选择事件或旧生活职责，保留结果、时间及提交", async t => {
  for (const authored of [false, true]) for (const apiPath of ["/chat/completions", "/responses"]) await t.test(`${authored ? "事件过程" : "旧生活格式"}:${apiPath}`, async t => {
    const { run, definition, act } = await fixture(1, "retired-life", "ancient.frontier-commander", true);
    const step = currentEventFlowStep(run)!;
    const flowEvent = eventFlowRenderInput(run, step);
    if (!authored) delete flowEvent.actions;
    assert.equal(flowEvent.kind, "life");
    const narrativeDescription = "本轮实际行动及形成的新处境。";
    const captures: any[] = [];
    const respond = (payload: any) => {
      captures.push(structuredClone(payload));
      const tool = apiPath === "/responses" ? payload.tools[0] : payload.tools[0].function;
      assert.equal(tool.name, "render_scene_prose");
      assert.ok(tool.parameters.required.includes("nextClock"));
      assert.equal(tool.parameters.properties.narrative.description, narrativeDescription);
      const args = { narrative: "你在家乡安顿下来，有了住处和生计，与亲友恢复往来。", nextClock: "hold" };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { id: "life", output: [{ type: "function_call", call_id: "life", name: tool.name, arguments: JSON.stringify(args) }] }
        : reply(tool.name, args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (payload: any) => respond(payload));
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => respond(payload));
    const ctx = { ...context, providerConfig: { ...context.providerConfig, apiPath },
      narrativePlan: buildNarrativePromptPlan(run, definition, null, "rendering") };
    let result: Awaited<ReturnType<typeof generateDynamicNarrativeScene>>;
    for (const age of [20, 21]) {
      result = await generateDynamicNarrativeScene(run, world, { act, presentation: "scene", allowedTurnKinds: ["scene"],
        sceneAge: age, backgroundAgeRange: { fromAge: age, toAge: age }, flowEvent,
        socialForces: [], knownCharacters: [], backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run) }, ctx);
      assert.equal(result.turnKind, "scene");
      assert.equal(result.nextClock, "hold");
    }
    const fixed = (payload: any) => apiPath === "/responses" ? payload.instructions : payload.messages[0].content;
    assert.match(fixed(captures[0]), /把这项变化作为组织故事的依据/);
    assert.ok(!fixed(captures[0]).includes("场景、事件、意象"), "组内 life 单元不继承外部生活的新职责");
    assert.ok(!JSON.stringify(captures).includes("本段成长方向："));
    const lifeTool = apiPath === "/responses" ? captures[0].tools[0] : captures[0].tools[0].function;
    assert.equal(lifeTool.parameters.properties.narrative.description, narrativeDescription);
    assert.equal(fixed(captures[0]), fixed(captures[1]));
    assert.deepEqual(captures[0].tools, captures[1].tools);
    const task = (apiPath === "/responses" ? captures[0].input : captures[0].messages).at(-1).content;
    assert.ok(task.includes(flowEvent.result!));
    if (authored) assert.ok(task.includes("本段行动：" + flowEvent.actions));
    assert.ok(task.includes(flowEvent.situation), "生活类事件仍取得本单元的实际情境");
    assert.doesNotMatch(task, /当前完整事件组|叙事地位|由本次正文呈现/);
    advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
      narrative: result!.narrative, nextClock: result!.nextClock, attributeOutcome: { effects: [{ stat: "physique", direction: "up", band: "light" }] },
      eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "experience" } });
    await finishPendingNarrativeActEvent(run, world, definition, ctx, async () => {});
    assert.equal(currentEventFlowStep(run)!.event.id, "retired-years");
    assert.equal(run.narrative.sceneClock.mode, "hold");
    assert.equal(run.narrative.eventFlow!.completed.length, 1);
    assert.equal(captures.length, 2, "生活表达不额外增加观察或路由请求");
  });
});

test("布衣直接选择不检定，保存恢复后只提交一次并承接同年下一单元", async (t) => {
  const { run, definition } = await fixture(1, "attack-county", "ancient.sovereign-rise", true);
  run.narrative.eventFlow!.eventIndex = 0;
  const step = currentEventFlowStep(run)!;
  advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
    narrative: "附近义军提出本次夺县的协同。", createsDecision: true,
    eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "pending" } });
  const choice = toPublicMilestoneChoice(run)!;
  assert.equal(choice.mode, "direct");
  assert.equal(choice.check, undefined);
  assert.ok(choice.options.every(option => option.probability === undefined));
  selectDirectChoice(run, "combined");
  const restored = JSON.parse(JSON.stringify(run)) as typeof run;
  restored.narrative = ensureNarrativeRunState(restored.narrative, true);
  selectDirectChoice(restored, "combined");
  assert.equal(restored.choiceExecution!.roll, undefined);
  assert.throws(() => selectDirectChoice(restored, "independent"), /decision_already_selected/);
  assert.throws(() => rollChoice(restored, "safe"));
  restored.choiceExecution!.outcome = { narrative: "你接受本次夺县的共同调度，战后各自回驻。", effects: [], nextClock: "hold", assetActivity: { locationIds: [], abilityIds: [] } };
  const options = { narrative: restored.choiceExecution!.outcome!.narrative, narrativeOutcome: { effects: [] }, narrativeWorld: definition, deferCompletion: true };
  const committed = applyDirectNarrativeDecision(restored, world, "combined", options);
  const count = restored.history.length;
  assert.deepEqual(applyDirectNarrativeDecision(restored, world, "combined", options).sourceEventId, committed.sourceEventId);
  assert.equal(restored.history.length, count);
  completeMilestoneDecision(restored, committed.decisionEvent, committed.sourceEventId, [], { narrativeWorld: definition });
  assert.equal(restored.pendingActFinalization!.eventFlow!.outcome, "decision:combined");
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async () => { throw new Error("singleton_must_not_request"); });
  await finishPendingNarrativeActEvent(restored, world, definition, context, async () => {});
  assert.equal(currentEventFlowStep(restored)!.event.id, "county-choice");
  assert.equal(restored.narrative.sceneClock.mode, "hold");
  assert.equal(restored.pendingActFinalization, undefined);
});

test("布衣结果限制接续范围：重聚在组内，自立先成政权再进入共同战争", async () => {
  const { run, pack } = await fixture(0, "self-rise", "ancient.sovereign-rise");
  const state = run.narrative.eventFlow!;
  state.completed.push({ flowId: "self-rise", nodeId: "rise-choice", outcome: "balanced:failure", sourceEventId: "failed", actId: state.actId, age: run.age });
  assert.deepEqual(availableNextEventUnits(run, currentEventFlowStep(run)!).map(node => node.id), ["scattered-gather"]);
  state.actId = pack.acts[2].id; run.narrative.actRuntime!.actId = state.actId;
  state.flowId = "future-road"; state.eventIndex = 0;
  Object.assign(state.bindings, Object.fromEntries(eventFlowRoles(pack.eventFlow!, state.actId).map(role => [role.id, "实名" + role.id])));
  const future = eventFlowRenderInput(run, currentEventFlowStep(run)!);
  assert.deepEqual(future.options!.map(option => option.id), ["capital", "independent"]);
  assert.ok(!JSON.stringify(future).includes("nextFlowIds"));
  state.completed.push({ flowId: "future-road", nodeId: "future-choice", outcome: "decision:independent", sourceEventId: "independent", actId: state.actId, age: run.age });
  assert.deepEqual(availableNextEventUnits(run, currentEventFlowStep(run)!).map(node => node.id), ["local-regime"]);
  state.eventIndex = 1;
  state.completed.push({ flowId: "future-road", nodeId: "local-regime", outcome: "experience", sourceEventId: "local", actId: state.actId, age: run.age });
  assert.deepEqual(availableNextEventFlows(run).map(group => group.id).sort(), ["capital-arrival", "outer-garrison", "outer-warlord"]);
  const bad = structuredClone(pack.eventFlow!);
  bad.actEntries![state.actId] = ["nonexistent"];
  assert.throws(() => validateNarrativeEventFlow(bad, pack));
});

test("夺县失利完成本次事后经历后进入区域候选，不要求补赢守寨或夺县", async () => {
  const { run, pack } = await fixture(1, "attack-county", "ancient.sovereign-rise", true);
  const state = run.narrative.eventFlow!;
  const group = pack.eventFlow!.groups.find(group => group.id === state.flowId)!;
  state.eventIndex = group.events.findIndex(node => node.id === "county-choice");
  for (const option of ["safe", "balanced", "risky"]) {
    const failure = eventFlowResult(run, option + ":failure");
    assert.deepEqual(failure.nextEventIds, ["county-setback"]);
    assert.equal(failure.endsFlow, undefined);
    assert.equal(failure.grantItems, undefined);
  }
  state.completed.push({ flowId: state.flowId!, nodeId: "county-choice", outcome: "balanced:failure",
    sourceEventId: "county-failed", actId: state.actId, age: run.age });
  assert.deepEqual(availableNextEventUnits(run, currentEventFlowStep(run)!).map(node => node.id), ["county-setback"]);
  state.eventIndex = group.events.findIndex(node => node.id === "county-setback");
  state.completed.push({ flowId: state.flowId!, nodeId: "county-setback", outcome: "experience",
    sourceEventId: "county-recovered", actId: state.actId, age: run.age });
  assert.deepEqual(availableNextEventFlows(run).map(group => group.id).sort(), ["fight-warlord", "relieve-neighbor"]);
  assert.equal(pack.eventFlow!.groups.some(group => group.id === "reduced-future"), false);
});

test("两种关道经历的实际成败共同进入会盟，反攻后再处理事业位置", async () => {
  const { run, pack } = await fixture(1, "fight-warlord", "ancient.sovereign-rise", true);
  const state = run.narrative.eventFlow!;
  for (const [flowId, choiceId, aftermath] of [
    ["fight-warlord", "warlord-choice", "warlord-return"],
    ["relieve-neighbor", "reduced-breakout", "neighbor-return"]
  ]) {
    state.flowId = flowId;
    const group = pack.eventFlow!.groups.find(group => group.id === flowId)!;
    state.eventIndex = group.events.findIndex(node => node.id === choiceId);
    for (const option of ["safe", "balanced", "risky"]) {
      assert.deepEqual(eventFlowResult(run, option + ":success").nextEventIds, [aftermath]);
      const failure = eventFlowResult(run, option + ":failure");
      assert.deepEqual(failure.nextFlowIds, ["regional-alliance"]);
      assert.equal(failure.nextEventIds, undefined);
    }
    state.eventIndex = group.events.findIndex(node => node.id === aftermath);
    state.completed = [{ flowId, nodeId: aftermath, outcome: "experience", sourceEventId: flowId, actId: state.actId, age: run.age }];
    assert.deepEqual(availableNextEventFlows(run).map(group => group.id), ["regional-alliance"]);
  }
  state.flowId = "regional-alliance"; state.eventIndex = 0;
  for (const rule of ["host-command", "allied-wing"])
    assert.deepEqual(eventFlowResult(run, "settlement:" + rule).nextFlowIds, ["joint-pass-campaign"]);
  state.flowId = "joint-pass-campaign"; state.eventIndex = 0;
  for (const option of ["safe", "balanced", "risky"]) for (const result of ["success", "failure"])
    assert.deepEqual(eventFlowResult(run, option + ":" + result).nextFlowIds, ["regional-lord"]);
  state.completed = [{ flowId: state.flowId!, nodeId: "pass-battle", outcome: "balanced:failure", sourceEventId: "pass-finished", actId: state.actId, age: run.age }];
  assert.deepEqual(availableNextEventFlows(run).map(group => group.id), ["regional-lord"]);
});

test("共同军议完成后进入势力发展，组末不回抽已结束战事", async () => {
  const { run } = await fixture(1, "regional-lord", "ancient.sovereign-rise", true);
  const state = run.narrative.eventFlow!;
  const event = currentEventFlowStep(run)!.event;
  assert.equal(event.kind, "scene");
  assert.deepEqual(eventFlowResult(run, "experience").nextEventIds, ["regional-aftermath"]);
  state.completed = [{ flowId: state.flowId!, nodeId: "regional-verdict", outcome: "experience",
    sourceEventId: "arrangement", actId: state.actId, age: run.age }];
  assert.deepEqual(availableNextEventUnits(run, currentEventFlowStep(run)!).map(node => node.id), ["regional-aftermath"]);
  state.eventIndex = 1;
  state.completed.push({ flowId: state.flowId!, nodeId: "regional-aftermath", outcome: "experience",
    sourceEventId: "regional-finished", actId: state.actId, age: run.age });
  assert.deepEqual(availableNextEventFlows(run), []);
});

test("交涉与军运只改变辅助条件，未成立任命不发凭据，接续保留两种区域经历", async () => {
  const { run, pack } = await fixture(1, "court-offer", "ancient.sovereign-rise", true);
  const state = run.narrative.eventFlow!;
  state.eventIndex = pack.eventFlow!.groups.find(group => group.id === state.flowId)!.events.findIndex(node => node.id === "offer-choice");
  assert.equal(pack.eventFlow!.groups.some(group => group.events.some(node => node.id === "offer-negotiation")), false);
  assert.deepEqual(eventFlowResult(run, "decision:accept").grantItems, ["imperial-edict"]);
  for (const option of ["negotiate", "refuse"]) {
    const result = eventFlowResult(run, "decision:" + option);
    assert.deepEqual(result.nextFlowIds, ["fight-warlord", "relieve-neighbor"]);
    assert.equal(result.grantItems, undefined);
  }
  state.flowId = "cut-grain-road"; state.eventIndex = 0;
  for (const option of ["safe", "balanced", "risky"]) {
    assert.deepEqual(eventFlowResult(run, option + ":failure").nextFlowIds, ["fight-warlord", "relieve-neighbor"]);
  }
});

test("最后反击再败的生还者进入乡居，退出重复保全和地方军政交接", async () => {
  const { run, pack } = await fixture(2, "realm-rivalry", "ancient.sovereign-rise", true);
  const state = run.narrative.eventFlow!;
  assert.equal(pack.eventFlow!.groups.some(group => ["last-stand", "western-succession", "external-counterattack"].includes(group.id)), false);
  for (const option of ["safe", "balanced", "risky"]) {
    assert.deepEqual(eventFlowResult(run, option + ":success").nextFlowIds, ["founder-life"]);
    assert.deepEqual(eventFlowResult(run, option + ":failure").nextEventIds, ["rival-counterstroke"]);
  }
  state.eventIndex = 1;
  for (const option of ["safe", "balanced", "risky"]) {
    const result = eventFlowResult(run, option + ":failure");
    assert.deepEqual(result.nextFlowIds, ["western-settlement"]);
    assert.equal(result.grantItems, undefined);
  }
  state.completed = [{ flowId: state.flowId!, nodeId: "rival-counterstroke", outcome: "balanced:failure",
    sourceEventId: "defeated", actId: state.actId, age: run.age }];
  assert.deepEqual(availableNextEventFlows(run).map(group => group.id), ["western-settlement"]);
  assert.ok(pack.acts[2].endingDirections!.normal!.some(direction => direction.includes("失去军队与政权后生还归乡")));
  assert.ok(!pack.acts[2].endingDirections!.bad!.some(direction => direction.includes("基业覆亡")));
});

test("军阀、旧朝与会盟战争依次落地，取得天下后才建朝授印", async () => {
  const { run, pack } = await fixture(2, "outer-warlord", "ancient.sovereign-rise", true);
  const state = run.narrative.eventFlow!;
  const at = (flowId: string, nodeId: string) => {
    state.flowId = flowId;
    state.eventIndex = pack.eventFlow!.groups.find(group => group.id === flowId)!.events.findIndex(node => node.id === nodeId);
    assert.ok(state.eventIndex >= 0);
  };
  at("outer-warlord", "realm-campaign");
  for (const option of ["safe", "balanced", "risky"]) for (const result of ["success", "failure"])
    assert.deepEqual(eventFlowResult(run, option + ":" + result).nextFlowIds, ["capital-arrival", "outer-garrison"]);
  for (const [flowId, nodeId] of [["capital-arrival", "east-passage"], ["outer-garrison", "garrison-campaign"]]) {
    at(flowId, nodeId);
    for (const option of ["safe", "balanced", "risky"]) for (const result of ["success", "failure"])
      assert.deepEqual(eventFlowResult(run, option + ":" + result).nextFlowIds, ["decisive-capital"]);
  }
  at("decisive-capital", "capital-founding-action");
  for (const option of ["safe", "balanced", "risky"]) for (const outcome of ["success", "failure"]) {
    const result = eventFlowResult(run, option + ":" + outcome);
    assert.deepEqual(result.nextFlowIds, ["external-settlement"]);
    assert.equal(result.grantItems, undefined);
  }
  at("external-settlement", "realm-reckoning");
  assert.deepEqual(eventFlowResult(run, "decision:independent-command").nextFlowIds, ["realm-rivalry"]);
  assert.deepEqual(eventFlowResult(run, "decision:allied-service").nextFlowIds, ["minister-life"]);
  at("founder-life", "realm-foundation");
  const result = eventFlowResult(run, "experience");
  assert.deepEqual(result.nextEventIds, ["founding-honors"]);
  applyEventFlowResultItems(run, result);
  state.completed = [{ flowId: state.flowId!, nodeId: "realm-foundation", outcome: "experience",
    sourceEventId: "foundation", actId: state.actId, age: run.age }];
  assert.deepEqual(availableNextEventUnits(run, currentEventFlowStep(run)!).map(node => node.id), ["founding-honors"]);
  at("minister-life", "minister-retirement");
  assert.equal(eventFlowResult(run, "experience").endsFlow, true);
  assert.equal(eventFlowResult(run, "experience").grantItems, undefined);
});

test("逐鹿各幕从显式入口可达全部单元，辅助经历不产生回环或要求跑完全部组", async () => {
  const { pack } = await fixture(0, "family-ruin", "ancient.sovereign-rise", true);
  const flow = pack.eventFlow!;
  for (const act of pack.acts) {
    const groups = flow.groups.filter(group => group.actIds.includes(act.id));
    const edges = new Map<string, string[]>();
    for (const group of groups) for (const node of group.events) {
      const results = node.kind === "choice" ? node.options.flatMap(option => [option.success, option.failure])
        : node.kind === "decision" ? node.options.map(option => option.outcome)
        : node.kind === "settlement" ? node.rules : [node.outcome];
      edges.set(node.id, results.flatMap(result => result.endsFlow
        ? (result.nextFlowIds ?? []).map(id => groups.find(candidate => candidate.id === id)!.events[0].id)
        : result.nextEventIds ?? []));
    }
    const visited = new Set<string>(), stack = new Set<string>();
    const walk = (id: string) => {
      assert.ok(!stack.has(id), "已结束经历不能形成回环：" + id);
      if (visited.has(id)) return;
      stack.add(id);
      for (const next of edges.get(id) ?? []) walk(next);
      stack.delete(id); visited.add(id);
    };
    for (const id of flow.actEntries![act.id]) walk(groups.find(group => group.id === id)!.events[0].id);
    assert.deepEqual([...visited].sort(), [...edges.keys()].sort(), act.id + "不能存在孤立素材");
  }
});

test("布衣结算校验进入现有单次纠错，不放宽属性、不重写正文、不污染后续请求", async (t) => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async (t) => {
    const { run, act } = await fixture(2, "western-settlement", "ancient.sovereign-rise");
    run.narrative.version = 21;
    const captures: any[] = [];
    const respond = async (payload: any) => {
      captures.push(payload);
      const args = { effects: [{ stat: captures.length === 1 ? "physique" : "family", direction: captures.length === 1 ? "down" : "up", band: "light" }] };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: "resolve_background_outcome", arguments: JSON.stringify(args), call_id: "settlement" }] }
        : reply("resolve_background_outcome", args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
    const input = { act, presentation: "summary", allowedTurnKinds: ["background"], backgroundAgeRange: { fromAge: 51, toAge: 52 },
      lifeGrowthStat: "family", lifeGrowthAction: "种植作物，靠生产劳动改善生活",
      socialForces: [], storyPatterns: [], knownCharacters: [], knownFactIds: [], backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run) } as any;
    const scene = { turnKind: "background", createsDecision: false, attributeChange: { stat: "family", direction: "up" }, narrative: "你与家人生活，偶有小病，休息后继续相处。" } as any;
    const before = structuredClone({ age: run.age, stats: run.stats, history: run.history });
    const ctx = { ...context, providerConfig: { ...context.providerConfig, apiPath } };
    const result = await settleDynamicNarrativeScene(run, world, input, scene, ctx);
    assert.equal(result.narrative, scene.narrative);
    assert.deepEqual(result.backgroundAttributeEffects, [{ stat: "family", direction: "up", band: "light" }]);
    assert.equal(captures.length, 2);
    const text = (request: any) => JSON.stringify(apiPath === "/responses" ? request.input : request.messages);
    assert.ok(text(captures[1]).includes("stat_not_allowed"));
    await settleDynamicNarrativeScene(run, world, input, scene, ctx);
    assert.equal(captures.length, 3);
    assert.ok(!text(captures[2]).includes("originalToolArguments"));
    assert.deepEqual(captures[0].tools, captures[2].tools);
    assert.deepEqual({ age: run.age, stats: run.stats, history: run.history }, before);
  });
});

test("两种传输的直接结果只接收已选道路，不补成功率、掷点或未来分支", async (t) => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async (t) => {
    const captures: any[] = [];
    const respond = async (payload: any) => {
      const tool = payload.tools[0].function ?? payload.tools[0];
      if (tool.name === "render_decision_outcome") captures.push(payload);
      const args = tool.name === "render_decision_outcome" ? { narrative: "你向旧部说明自己选定的道路。", nextClock: "hold" } : { effects: [] };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "direct" }] } : reply(tool.name, args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
    for (const selected of ["independent", "capital"]) {
      const { run, definition } = await fixture(2, "future-road", "ancient.sovereign-rise");
      run.narrative.version = 21;
      const step = currentEventFlowStep(run)!;
      advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
        narrative: "东行会盟与地方自立的取舍就在眼前。", createsDecision: true,
        eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "pending" } });
      const choice = toPublicMilestoneChoice(run)!;
      selectDirectChoice(run, selected);
      const option = run.nextMilestoneChoice!.options.find(option => option.id === selected)!;
      await runNarrativeAgentDecision({ run, world, narrativeWorld: definition, context: { ...context, providerConfig: { ...context.providerConfig, apiPath } },
        callId: "direct:" + selected, choice, decision: { decision: selected, label: option.label, description: option.description,
          attributePolicy: { allowedStats: ["charisma"], allowedBands: ["light"], allowedDirections: ["up", "down"], minEffects: 0, maxEffects: 2 } } });
      assert.equal(run.choiceExecution!.roll, undefined);
    }
    assert.equal(captures.length, 2);
    const system = (payload: any) => apiPath === "/responses" ? payload.instructions : payload.messages.filter((m: any) => m.role === "system");
    assert.deepEqual(system(captures[0]), system(captures[1]));
    assert.deepEqual(captures[0].tools, captures[1].tools);
    for (const request of captures) {
      const content = JSON.stringify(apiPath === "/responses" ? request.input : request.messages);
      assert.ok(content.includes("本次确定的事件结果"));
      assert.ok(!content.includes("检定结果：失败"));
      assert.ok(!content.includes("检定结果：成功"));
      assert.ok(!content.includes("nextFlowIds"));
    }
  });
});

test("布衣空接续不退回全幕抽取，保留已提交来源", async (t) => {
  const { run, definition } = await fixture(2, "western-settlement", "ancient.sovereign-rise");
  run.narrative.version = 21; run.narrative.eventFlow!.eventIndex = 2;
  const step = currentEventFlowStep(run)!;
  advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
    narrative: "你已在乡里生活多年，后辈承担家计，你与旧人平静度过晚年。", nextClock: "hold", attributeOutcome: { effects: [] },
    eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "experience" } });
  const source = run.pendingActFinalization!.sourceEventId;
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async () => reply("observe_act_closure", { decision: "ongoing", evidence: null }));
  await assert.rejects(finishPendingNarrativeActEvent(run, world, definition, context, async () => {}), /event_flow_candidates_empty/);
  assert.equal(run.pendingActFinalization!.sourceEventId, source);
  assert.deepEqual(availableNextEventFlows(run), []);
  assert.equal(run.narrative.eventFlow!.flowId, "western-settlement");
});

test("事件素材按可复用组加载，幕初绑定持久化，正文只取得当前经历且不取得未来结果", async () => {
  const { run, definition, pack } = await fixture(0, "ridge-scouts");
  validateEventFlowBindings(run, run.narrative.actRuntime!.outline!);
  const first = currentEventFlowStep(run)!;
  assert.equal(first.event.id, "ridge-discovery");
  assert.ok(!JSON.stringify(first.flow).includes('"next"'));
  run.narrative.eventFlow!.eventIndex = 1;
  const step = currentEventFlowStep(run)!, projection = eventFlowRenderInput(run, step);
  assert.equal(projection.options!.length, 3);
  assert.ok(!JSON.stringify(projection).includes("grantItems"));
  assert.ok(!JSON.stringify(projection).includes("endsFlow"));
  const check = prepareChoiceCheck(run, definition, (step.event as Extract<typeof step.event, {kind: "choice"}>).check);
  assert.equal(check.stat, "intelligence"); assert.equal(check.threshold, 16);
  const restored = JSON.parse(JSON.stringify(run));
  restored.narrative = ensureNarrativeRunState(restored.narrative, true);
  assert.deepEqual(currentEventFlowStep(restored), step);
  assert.deepEqual(restored.storyPackSnapshot.eventFlow, pack.eventFlow);
  const card = structuredClone(run.narrative.actRuntime!.outline!);
  card.flowBindings![0].name = "另一个名字";
  assert.throws(() => validateEventFlowBindings(run, card), /binding_changed/);
  const withoutExit = structuredClone(pack.eventFlow!);
  withoutExit.groups[0].events.forEach(event => {
    if (event.kind === "life" || event.kind === "scene") delete event.outcome.endsFlow;
  });
  assert.throws(() => validateNarrativeEventFlow(withoutExit, pack), /event_flow_exit_missing/);
});

test("换幕供应当前角色身份但只请求新名称，既有绑定由引擎复用；两种 provider 使用固定工具", async (t) => {
  for (const apiPath of ["/chat/completions", "/responses"]) await t.test(apiPath, async (t) => {
    const { run, definition, act } = await fixture(2, "invasion-arrival");
    const roles = eventFlowRoles(run.storyPackSnapshot!.eventFlow!, act.id);
    const fresh = roles.find(role => !role.name)!;
    const existing = Object.fromEntries(roles.filter(role => role.id !== fresh.id).map(role => [role.id, "已有" + role.id]));
    run.narrative.eventFlow = { actId: act.id, eventIndex: 0, bindings: existing, completed: [], completedFlows: [] };
    delete run.narrative.actRuntime!.outline;
    const respond = (payload: any) => {
      const content = JSON.stringify(payload);
      const marker = "本幕角色身份目录：";
      const messages = apiPath === "/responses" ? payload.input : payload.messages;
      const task = messages.map((message: any) => message.content).join("\n");
      const roleLine = task.split("\n").find((line: string) => line.includes(marker))!;
      assert.deepEqual(JSON.parse(roleLine.slice(roleLine.indexOf(marker) + marker.length)), roles.map(({id,kind,identity}) => ({id,kind,identity})));
      const legacyPack = run.storyPackSnapshot!;
      assert.equal(legacyPack.version, 2);
      assert.equal(task.split(legacyPack.centralConflict).length - 1, 1);
      assert.equal(task.split(act.objective!).length - 1, 1);
      assert.ok(!task.includes(legacyPack.acts[0].objective));
      assert.ok(!task.includes("后续幕间方向"));
      assert.ok(content.includes("已有名称复用"));
      const args = { ...eventHostingFixture(roles), flowBindings: [{ roleId: fresh.id, name: "新名字" }] };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: "plan_act_world_card", arguments: JSON.stringify(args), call_id: "plan" }] }
        : reply("plan_act_world_card", args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (payload: any) => respond(payload));
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => respond(payload));
    const card = await generateNarrativeActWorldCard(run, world, { callId: "new-act", source: "scene", worldId: world.id,
      currentAge: run.age, backgroundAgeRange: { fromAge: run.age, toAge: run.age }, act, capabilities: ["scene"],
      storyPatterns: [], socialForces: [], focusReferences: [], statTiers: {}, clock: { mode: "hold", sameAgeTurnCount: 0, maxSameAgeTurns: 0 } } as any,
      { ...context, providerConfig: { ...context.providerConfig!, apiPath: apiPath as any }, narrativePlan: buildNarrativePromptPlan(run, definition, null, "planning")! });
    assert.deepEqual(card.flowBindings, [{ roleId: fresh.id, name: "新名字" }]);
    assert.deepEqual(run.narrative.eventFlow.bindings, existing, "生成阶段不写入命名");
  });
});

test("同年提交也前进组内经历；完整组先观察收束，再由独立规划承接", async (t) => {
  const { run, definition } = await fixture();
  const step = currentEventFlowStep(run)!;
  advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
    narrative: "你和伙伴玩闹，已熟悉山路。", nextClock: "hold", attributeOutcome: { effects: [] },
    eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "experience" } });
  const age = run.age;
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    const tool = payload.tools[0].function;
    const text = JSON.stringify(payload.messages);
    if (tool.name === "route_event_unit") {
      const nextEventId = run.narrative.eventFlow!.completed.some(entry => entry.nodeId === "childhood-drills")
        ? "childhood-household" : "childhood-drills";
      return reply(tool.name, { nextEventId });
    }
    if (tool.name === "observe_act_closure") {
      assert.deepEqual(tool.parameters.properties.decision.enum, ["ongoing", "act_closed"]);
      assert.ok(!text.includes("事件组结束不等于本幕收束"));
      assert.ok(!text.includes("后续候选"));
      assert.ok(!text.includes("可用的后续事件组"));
      assert.ok(!text.includes("已提交事件组及确定结果"));
      assert.ok(text.includes("当前事件组已完成正文"));
      assert.equal(text.split("你已掌握初步警戒和兵器基础。").length - 1, 1);
      assert.ok(text.includes("你已能独自照料家中，与伙伴共同承担外出劳作。"));
      return reply(tool.name, { decision: "ongoing", evidence: null });
    }
    assert.equal(tool.name, "plan_next_event_flow");
    assert.ok(text.includes("上一事件组及确定结果"));
    assert.ok(text.includes("你已掌握初步警戒和兵器基础。"), "路由保留之前实际经历");
    assert.ok(text.includes("后续候选"));
    assert.ok(!text.includes("收束含义："));
    return reply(tool.name, { nextFlowId: "ridge-scouts" });
  });
  await finishPendingNarrativeActEvent(run, world, definition, { ...context }, async () => {});
  assert.equal(run.age, age); assert.equal(run.narrative.sceneClock.mode, "hold");
  assert.equal(currentEventFlowStep(run)!.event.id, "childhood-drills");
  const drills = currentEventFlowStep(run)!;
  advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
    narrative: "你已掌握初步警戒和兵器基础。", nextClock: "advance", attributeOutcome: { effects: [] },
    eventFlow: { flowId: drills.flow.id, eventIndex: drills.eventIndex, nodeId: drills.event.id, outcome: "experience" } });
  commitNarrativeEpisode(run, { callId: "drills", sourceEventId: run.pendingActFinalization!.sourceEventId,
    turnKind: "scene", age: run.age, actId: run.pendingActFinalization!.actId });
  await finishPendingNarrativeActEvent(run, world, definition, { ...context }, async () => {});
  const last = currentEventFlowStep(run)!;
  assert.equal(last.event.id, "childhood-household");
  advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
    narrative: "你已能独自照料家中，与伙伴共同承担外出劳作。", nextClock: "advance", attributeOutcome: { effects: [] },
    eventFlow: { flowId: last.flow.id, eventIndex: last.eventIndex, nodeId: last.event.id, outcome: "experience" } });
  await finishPendingNarrativeActEvent(run, world, definition, { ...context }, async () => {});
  assert.equal(run.narrative.eventFlow!.flowId, "ridge-scouts");
  assert.equal(currentEventFlowStep(run)!.event.id, "ridge-discovery");
  assert.ok(!availableNextEventFlows(run).some(group => group.id === "border-childhood"));
});

test("交付只改玩法库存一次；观察失败重试不丢道具结果、不重做正文", async (t) => {
  const { run, definition } = await fixture(1, "map-delivery");
  // Bind identities before granting a legitimately owned item from an earlier result.
  run.narrative.eventFlow = { actId: run.narrative.actRuntime!.actId, eventIndex: 0, bindings: Object.fromEntries(
    run.narrative.actRuntime!.outline!.flowBindings!.map(binding => [binding.roleId, binding.name])),
    flowId: "map-delivery", completed: [], completedFlows: [] };
  assert.throws(() => currentEventFlowStep(run), /event_flow_active_group_invalid/);
  applyEventFlowResultItems(run, { result: "早年实际侦察所得", grantItems: ["border-map"] });
  validateEventFlowBindings(run, run.narrative.actRuntime!.outline!);
  const step = currentEventFlowStep(run)!;
  advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
    narrative: "你已把边道图交给邻军，获赠佩刀。", nextClock: "hold", attributeOutcome: { effects: [] },
    eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "experience" } });
  let fail = true;
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    if (fail) throw new Error("offline");
    const name = payload.tools[0].function.name;
    return reply(name, name === "observe_act_closure" ? { decision: "ongoing", evidence: null } : { nextFlowId: "company-training" });
  });
  await assert.rejects(finishPendingNarrativeActEvent(run, world, definition, { ...context }, async () => {}));
  assert.equal(run.items.length, 1); assert.match(run.items[0].id, /service-blade$/);
  const restored = JSON.parse(JSON.stringify(run)); fail = false;
  await finishPendingNarrativeActEvent(restored, world, definition, { ...context }, async () => {});
  assert.equal(restored.items.length, 1); assert.equal(restored.narrative.eventFlow.completed.length, 1);
  assert.equal(currentEventFlowStep(restored)!.flow.id, "company-training");
});

test("接组失败后保留收束观察，恢复只重试独立规划；无候选不会逼观察器改判收束", async (t) => {
  const { run, definition } = await fixture(1, "map-delivery");
  run.narrative.eventFlow = { actId: run.narrative.actRuntime!.actId, eventIndex: 0, bindings: Object.fromEntries(
    run.narrative.actRuntime!.outline!.flowBindings!.map(binding => [binding.roleId, binding.name])),
    flowId: "map-delivery", completed: [], completedFlows: [] };
  applyEventFlowResultItems(run, { result: "实际侦察所得", grantItems: ["border-map"] });
  const step = currentEventFlowStep(run)!;
  advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
    narrative: "你交付地图，获赠佩刀，接下来仍需实际指挥部伍。", nextClock: "hold", attributeOutcome: { effects: [] },
    eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "experience" } });
  const calls: string[] = [];
  let fail = true;
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    const name = payload.tools[0].function.name; calls.push(name);
    if (name === "observe_act_closure") return reply(name, { decision: "ongoing", evidence: null });
    assert.equal(name, "plan_next_event_flow");
    if (fail) throw new Error("planning_offline");
    return reply(name, { nextFlowId: "company-training" });
  });
  await assert.rejects(finishPendingNarrativeActEvent(run, world, definition, context, async () => {}));
  assert.equal(run.pendingActFinalization!.observation!.decision, "ongoing");
  assert.equal(run.pendingActFinalization!.nextFlowId, undefined);
  const restored = JSON.parse(JSON.stringify(run)); fail = false; calls.length = 0;
  await finishPendingNarrativeActEvent(restored, world, definition, context, async () => {});
  assert.deepEqual(calls, ["plan_next_event_flow"]);
  assert.equal(restored.narrative.eventFlow.completed.length, 1);
  assert.equal(restored.items.length, 1);
  assert.equal(restored.narrative.sceneClock.mode, "hold");
  const noCandidates = structuredClone(run);
  const actId = noCandidates.narrative.actRuntime!.actId;
  noCandidates.narrative.eventFlow!.completedFlows = noCandidates.storyPackSnapshot!.eventFlow!.groups
    .filter(group => group.actIds.includes(actId) && group.id !== step.flow.id)
    .map(group => ({ flowId: group.id, sourceEventId: "test", actId }));
  calls.length = 0;
  await assert.rejects(finishPendingNarrativeActEvent(noCandidates, world, definition, context, async () => {}), /event_flow_candidates_empty/);
  assert.deepEqual(calls, [], "候选缺失是接组问题，不能用纠正请求重做收束判断");
  assert.equal(noCandidates.pendingActFinalization!.observation!.decision, "ongoing");
  assert.equal(noCandidates.narrative.actCanon.length, 0);
});

test("独立接组两种 provider 使用相同固定协议，变化只进入动态输入", async (t) => {
  for (const apiPath of ["/chat/completions", "/responses"]) await t.test(apiPath, async (t) => {
    const { run } = await fixture(1, "company-training");
    const requests: any[] = [];
    const respond = (payload: any) => {
      requests.push(payload);
      const text = JSON.stringify(payload);
      assert.ok(text.includes("上一事件组及确定结果"));
      assert.ok(text.includes("当前人物状态"));
      assert.ok(!text.includes("本幕收束含义"));
      const args = { nextFlowId: "wolves-rescue" };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: "plan_next_event_flow", arguments: JSON.stringify(args), call_id: "next" }] }
        : reply("plan_next_event_flow", args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (payload: any) => respond(payload));
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => respond(payload));
    const ctx = { ...context, providerConfig: { ...context.providerConfig!, apiPath: apiPath as any } };
    for (const age of [20, 21]) {
      run.age = age;
      assert.equal(await planNextEventFlow(run, world, { callId: "next:" + age, actId: run.narrative.actRuntime!.actId,
        outline: run.narrative.actRuntime!.outline!, recentStory: "你已经编成部伍。",
        previous: { id: "company-training", label: "编练部伍", narrativeRole: "起点", result: "你已经取得小队指挥权。" },
        candidates: [{ id: "wolves-rescue", label: "救援", narrativeRole: "实践", entry: "已掌握小队" }] }, ctx), "wolves-rescue");
    }
    const system = (p: any) => apiPath === "/responses" ? p.instructions : p.messages.filter((m: any) => m.role === "system");
    assert.deepEqual(system(requests[0]), system(requests[1]));
    assert.deepEqual(requests[0].tools, requests[1].tools);
    const worldPrefix = (p: any) => (apiPath === "/responses" ? p.input : p.messages).find((m: any) =>
      typeof m.content === "string" ? m.content.includes("【长期设定】") : JSON.stringify(m.content).includes("【长期设定】"));
    assert.deepEqual(worldPrefix(requests[0]), worldPrefix(requests[1]), "世界卡稳定前缀相同");
  });
});

test("节点体魄检定沿用概率和一次掷点；实际战死直接写入且结局不覆盖", async (t) => {
  const { run, definition } = await fixture(2, "last-frontier-line");
  const step = currentEventFlowStep(run)!;
  assert.equal(step.event.kind, "choice"); if (step.event.kind !== "choice") return;
  const check = prepareChoiceCheck(run, definition, step.event.check);
  assert.equal(check.stat, "physique"); assert.equal(check.threshold, 30);
  run.nextMilestoneChoice = { age: run.age, check, options: [], sceneId: "test", revision: 1 } as any;
  const roll = rollChoice(run, "risky"), restored = structuredClone(run);
  assert.deepEqual(rollChoice(restored, "risky"), roll);
  run.nextMilestoneChoice = undefined; run.choiceExecution = undefined;
  commitFlowFixtureResult(run, definition, { patternIds: [], forceIds: [], participants: [],
    narrative: "你率最后部曲反击，战死，边境陷落。", nextClock: "hold", attributeOutcome: { effects: [] },
    eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "risky:failure" } });
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async () => reply("observe_act_closure", {
    decision: "run_ended", evidence: "主角与部曲战死，最后防线陷落", endingPolarity: "bad", lifeStatus: "dead", deathCause: "最后反击中战死" }));
  await finishPendingNarrativeActEvent(run, world, definition, { ...context }, async () => {});
  assert.equal(run.outcome, "dead"); assert.equal(run.narrative.endingPolarity, "bad");
  assert.equal(applyDirectedClosureRequest(run, "finish", definition), "finished");
  assert.equal(run.outcome, "dead"); assert.equal(run.deathCause, "最后反击失败，与部曲战死");
});

test("两种 provider 的已编写选项只传行动，动态事件变化不改写固定职责或工具", async (t) => {
  for (const apiPath of ["/chat/completions", "/responses"]) await t.test(apiPath, async (t) => {
    const { run, definition, act } = await fixture(0, "ridge-scouts"); currentEventFlowStep(run);
    run.narrative.eventFlow!.eventIndex = 1;
    const step = currentEventFlowStep(run)!, flowEvent = eventFlowRenderInput(run, step);
    const inputs: any[] = [];
    const respond = (payload: any) => {
      inputs.push(payload);
      const tool = apiPath === "/responses" ? payload.tools[0] : payload.tools[0].function;
      assert.equal(tool.name, "render_choice_prose");
      assert.ok(!Object.hasOwn(tool.parameters.properties, "optionOverrides"));
      const args = { narrative: "你与伙伴躲在山沟里，敌人正在搜山，守军尚未得到消息。", participants: [], assetActivity: { locationIds: [], abilityIds: [] }, assetUpdates: { locations: [], abilities: [] } };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "render" }] } : reply(tool.name, args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (payload: any) => respond(payload));
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => respond(payload));
    for (const age of [20, 21]) {
      const ctx = { ...context, providerConfig: { ...context.providerConfig!, apiPath: apiPath as any },
        narrativePlan: buildNarrativePromptPlan(run, definition, null, "rendering")! };
      const result = await generateDynamicNarrativeScene(run, world, { act, presentation: "scene", sceneAge: age,
        backgroundAgeRange: { fromAge: age, toAge: age }, socialForces: definition.socialForces, flowEvent,
        attributePolicy: dynamicSceneAttributePolicy() } as any, ctx);
      assert.equal(result.createsDecision, true);
      assert.deepEqual(result.milestoneCopy!.optionOverrides!.map(option => option.description), flowEvent.options!.map(option => option.action));
    }
    const system = (p: any) => apiPath === "/responses" ? p.instructions : p.messages.filter((m: any) => m.role === "system");
    assert.deepEqual(system(inputs[0]), system(inputs[1])); assert.deepEqual(inputs[0].tools, inputs[1].tools);
    assert.ok(!JSON.stringify(inputs).includes("被追兵击伤并俘获"), "未选结果不预先进入选项请求");
  });
});

test("试点完整单元提交后由规划只路由，接通失败恢复不重写正文或重交来源", async (t) => {
  const { run, definition } = await fixture(1, "border-campaign"); run.narrative.version = 20;
  const step = currentEventFlowStep(run)!;
  advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
    sceneAge: run.age, narrative: "你完成邻堡数队合编，伙伴领一队，弓手和骑哨已能接应。", nextClock: "hold", attributeOutcome: { effects: [] },
    eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "experience" } });
  let offline = true;
  const calls: string[] = [];
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    const tool = payload.tools[0].function; calls.push(tool.name);
    assert.equal(tool.name, "route_event_unit");
    assert.deepEqual(Object.keys(tool.parameters.properties), ["nextEventId"]);
    const task = JSON.stringify(payload.messages);
    assert.match(task, /你完成邻堡数队合编/);
    assert.doesNotMatch(task, /收束含义：/);
    if (offline) throw new Error("unit_route_offline");
    return reply(tool.name, { nextEventId: "campaign-first-defense" });
  });
  await assert.rejects(finishPendingNarrativeActEvent(run, world, definition, context, async () => {}));
  assert.equal(run.narrative.eventFlow!.completed.length, 1);
  assert.equal(run.narrative.eventFlow!.eventIndex, 0);
  const restored = JSON.parse(JSON.stringify(run)); offline = false;
  await finishPendingNarrativeActEvent(restored, world, definition, context, async () => {});
  assert.equal(restored.narrative.eventFlow.completed.length, 1);
  assert.equal(restored.history.length, 1);
  assert.equal(currentEventFlowStep(restored)!.event.id, "campaign-first-defense");
  assert.equal(restored.narrative.sceneClock.mode, "hold");
  assert.equal(restored.pendingActFinalization, undefined);
  assert.ok(calls.every((name) => name === "route_event_unit"));
  assert.ok(!availableNextEventUnits(restored, currentEventFlowStep(restored)!).some((unit) => unit.id === "campaign-formation"));
});

test("单元路由只选 ID，两种传输不因实际胜败改变固定职责或工具", async (t) => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async (t) => {
    const { run } = await fixture(1, "border-campaign"); currentEventFlowStep(run);
    const captured: any[] = [];
    const respond = (payload: any) => {
      captured.push(payload);
      const tool = apiPath === "/responses" ? payload.tools[0] : payload.tools[0].function;
      assert.equal(tool.name, "route_event_unit");
      assert.deepEqual(tool.parameters.required, ["nextEventId"]);
      const args = { nextEventId: "campaign-aftermath" };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "route" }] }
        : reply(tool.name, args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (payload: any) => respond(payload));
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => respond(payload));
    for (const recentStory of ["你攻破敌营，带回俘虏。", "你攻营失败，带余部撤回，失去军械。"])
      assert.equal(await planNextEventUnit(run, world, { callId: "route", actId: run.narrative.actRuntime!.actId,
        outline: run.narrative.actRuntime!.outline!, recentStory, group: { id: "border-campaign", label: "出击", narrativeRole: "统军" },
        candidates: [{ id: "campaign-aftermath", kind: "scene", entry: "此次出击已结束，主角存活。", situation: "处置实际死伤与所得。" }]
      }, { ...context, providerConfig: { ...context.providerConfig, apiPath } }), "campaign-aftermath");
    const system = (payload: any) => apiPath === "/responses" ? payload.instructions : payload.messages.filter((entry: any) => entry.role === "system");
    assert.deepEqual(system(captured[0]), system(captured[1]));
    assert.deepEqual(captured[0].tools, captured[1].tools);
    assert.ok(!JSON.stringify(captured[0].tools).includes("campaign-aftermath"));
  });
});

test("统一军议按实际功过适用处置规则；未授将不发将旗，重试不重复发奖", async (t) => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async (t) => {
    const { run, definition, act } = await fixture(1, "border-campaign"); run.narrative.version = 20;
    currentEventFlowStep(run);
    run.narrative.eventFlow!.eventIndex = run.storyPackSnapshot!.eventFlow!.groups.find((group) => group.id === "border-campaign")!.events.findIndex((event) => event.id === "general-commission");
    const step = currentEventFlowStep(run)!, flowEvent = eventFlowRenderInput(run, step);
    assert.equal(flowEvent.result, undefined);
    assert.equal(flowEvent.rules!.length, 3);
    let resolutionId = "retain-command";
    const requests: any[] = [];
    const respond = (payload: any) => {
      requests.push(payload);
      const tool = apiPath === "/responses" ? payload.tools[0] : payload.tools[0].function;
      assert.equal(tool.name, "render_event_settlement");
      assert.ok(tool.parameters.required.includes("resolutionId"));
      assert.equal(tool.parameters.properties.resolutionId.enum, undefined);
      const args = { narrative: resolutionId === "retain-command" ? "你受命留任校尉，本阶段军议结束，没有获授将旗。" : "镇将授你偏将，交付将旗与一翼防区。", resolutionId, nextClock: "hold" };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "settlement" }] } : reply(tool.name, args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (payload: any) => respond(payload));
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => respond(payload));
    const render = () => generateDynamicNarrativeScene(run, world, { act, presentation: "scene", allowedTurnKinds: ["scene"],
      sceneAge: run.age, backgroundAgeRange: { fromAge: run.age, toAge: run.age }, socialForces: [], storyPatterns: [],
      knownCharacters: [], flowEvent } as any, { ...context, providerConfig: { ...context.providerConfig, apiPath },
        narrativePlan: buildNarrativePromptPlan(run, definition, null, "rendering")! });
    const retained = await render();
    applyEventFlowResultItems(run, eventFlowResult(run, "settlement:" + retained.resolutionId));
    assert.equal(run.items.length, 0);
    resolutionId = "appoint-general";
    const promoted = await render();
    const result = eventFlowResult(run, "settlement:" + promoted.resolutionId);
    applyEventFlowResultItems(run, result); applyEventFlowResultItems(run, result);
    assert.equal(run.items.length, 1); assert.match(run.items[0].id, /command-banner$/);
    assert.equal(result.endsFlow, true);
    assert.deepEqual(requests[0].tools, requests[1].tools);
    resolutionId = "invented-award";
    await assert.rejects(render(), /narrative_outcome_invalid/);
  });
});

test("单元行动与处置新增条件到达两种传输，空情境不补写前情，入口不进入正文", async (t) => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async (t) => {
    const { run, definition, act } = await fixture(1, "regional-alliance", "ancient.sovereign-rise", true);
    const step = currentEventFlowStep(run)!;
    assert.equal(step.event.kind, "settlement");
    if (step.event.kind !== "settlement") return;
    step.event.entry = "ROUTING_ONLY_ENTRY";
    step.event.situation = "";
    step.event.actions = "UNIT_PROCESS：{{rebelAlly}}召开会盟。";
    step.event.rules[0].situation = "RULE_NEW_FACT：{{rebelAlly}}已召集诸军。";
    const flowEvent = eventFlowRenderInput(run, step);
    assert.equal(flowEvent.situation, "");
    assert.equal(flowEvent.actions, "UNIT_PROCESS：实名rebelAlly召开会盟。");
    assert.equal(flowEvent.rules![0].situation, "RULE_NEW_FACT：实名rebelAlly已召集诸军。");
    const requests: any[] = [];
    const respond = (payload: any) => {
      requests.push(payload);
      const tool = payload.tools[0].function ?? payload.tools[0];
      const args = { narrative: "诸军共同部署，主角率本部执行一翼任务。", resolutionId: "allied-wing", nextClock: "hold" };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "rules" }] }
        : reply(tool.name, args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (payload: any) => respond(payload));
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => respond(payload));
    const result = await generateDynamicNarrativeScene(run, world, { act, presentation: "scene", sceneAge: run.age,
      backgroundAgeRange: { fromAge: run.age, toAge: run.age }, socialForces: [], flowEvent,
      attributePolicy: dynamicSceneAttributePolicy() } as any, { ...context, providerConfig: { ...context.providerConfig, apiPath },
      narrativePlan: buildNarrativePromptPlan(run, definition, null, "rendering")! });
    const request = JSON.stringify(requests[0]);
    assert.equal(request.split("UNIT_PROCESS").length - 1, 1);
    assert.equal(request.split("RULE_NEW_FACT").length - 1, 1);
    assert.ok(!request.includes("ROUTING_ONLY_ENTRY") && !request.includes("本段新增条件："));
    assert.equal(result.resolutionId, "allied-wing");
    assert.deepEqual(eventFlowResult(run, "settlement:" + result.resolutionId).nextFlowIds, ["joint-pass-campaign"]);
  });
});

test("封赏或降调与短尾声共同提交，完整战后组才判断人生且恢复不重复结果", async t => {
  for (const scenario of [
    { flow: "decisive-frontier-war", battle: "safe:success", next: "victory-honors", selected: "serve", tail: "honored-later-life", polarity: "good" },
    { flow: "decisive-frontier-war", battle: "safe:success", next: "victory-honors", selected: "retire", tail: "honorable-retirement", polarity: "good" },
    { flow: "decisive-frontier-war", battle: "safe:failure", next: "defeat-transfer", selected: "", tail: "transferred-later-life", polarity: "normal" },
    { flow: "last-frontier-line", battle: "balanced:success", next: "defeat-transfer", selected: "", tail: "transferred-later-life", polarity: "normal" }
  ] as const) for (const apiPath of ["/chat/completions", "/responses"] as const)
    await t.test(scenario.flow + scenario.battle + scenario.selected + apiPath, async t => {
      const setup = await fixture(2, scenario.flow, "ancient.frontier-commander", true);
      let run = setup.run;
      const { definition, act } = setup;
      const group = run.storyPackSnapshot!.eventFlow!.groups.find(group => group.id === scenario.flow)!;
      run.narrative.eventFlow!.eventIndex = group.events.findIndex(event => event.kind === "choice");
      const observations: any[] = [];
      const respond = async (payload: any) => {
        const name = (payload.tools[0].function ?? payload.tools[0]).name;
        assert.equal(name, "observe_act_closure");
        observations.push(payload);
        const args = observations.length === 1 ? { decision: "ongoing", evidence: "" }
          : { decision: "run_ended", evidence: "朝命及此后的晚年已有实际结果。", endingPolarity: scenario.polarity, lifeStatus: "alive" };
        writerChangeFixture(payload, args, "physique");
        return apiPath === "/responses" ? { output: [{ type: "function_call", name, arguments: JSON.stringify(args), call_id: name }] } : reply(name, args);
      };
      if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
      else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
      const ctx = { ...context, providerConfig: { ...context.providerConfig, apiPath } };
      const commit = (outcome: string, narrative: string) => {
        const step = currentEventFlowStep(run)!;
        commitFlowFixtureResult(run, definition, { patternIds: [], forceIds: [], participants: [],
          sceneAge: run.age, narrative, nextClock: "hold", attributeOutcome: { effects: [] },
          eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome } });
        commitNarrativeEpisode(run, { callId: outcome, sourceEventId: run.pendingActFinalization!.sourceEventId,
          turnKind: "scene", age: run.age, actId: act.id });
        run.pendingActFinalization!.assetsAttempted = true;
      };
      commit(scenario.battle, "BATTLE_SOURCE：这次战争已有明确结果。");
      await finishPendingNarrativeActEvent(run, world, definition, ctx, async () => {});
      assert.equal(currentEventFlowStep(run)!.flow.id, scenario.next);
      assert.equal(observations.length, 1);
      assert.equal(run.narrative.confirmedEnding, undefined);
      commit(scenario.selected ? "decision:" + scenario.selected : "experience",
        "POSTWAR_SOURCE：朝廷封赏或处分已经当次交付。");
      assert.equal(run.choiceExecution, undefined);
      await finishPendingNarrativeActEvent(run, world, definition, ctx, async () => {});
      assert.equal(currentEventFlowStep(run)!.event.id, scenario.tail);
      assert.equal(observations.length, 1, "命运转折不能跳过短尾声");
      commit("experience", "LATER_SOURCE：主角已经历此后的生活，人事更替与晚年已有归宿。");
      await assert.rejects(() => finishPendingNarrativeActEvent(run, world, definition, ctx, async () => {
        if (run.pendingActFinalization?.observation) throw new Error("postwar_observation_saved");
      }), /postwar_observation_saved/);
      run = JSON.parse(JSON.stringify(run));
      run.narrative = ensureNarrativeRunState(run.narrative, true);
      const saved = { stats: structuredClone(run.stats), history: run.history.length,
        completed: run.narrative.eventFlow!.completed.length };
      await finishPendingNarrativeActEvent(run, world, definition, ctx, async () => {});
      assert.equal(observations.length, 2);
      const text = JSON.stringify(observations[1]);
      assert.equal(text.split("POSTWAR_SOURCE").length - 1, 1);
      assert.equal(text.split("LATER_SOURCE").length - 1, 1);
      assert.equal(text.includes("BATTLE_SOURCE"), false);
      assert.equal(run.narrative.confirmedEnding!.polarity, scenario.polarity);
      assert.equal(run.pendingActFinalization, undefined);
      assert.deepEqual({ stats: run.stats, history: run.history.length,
        completed: run.narrative.eventFlow!.completed.length }, saved);
    });
});

test("决战战死直接提交终局，不观察也不路由到存活者军议", async (t) => {
  const { run, definition } = await fixture(2, "decisive-frontier-war"); run.narrative.version = 20;
  currentEventFlowStep(run);
  run.narrative.eventFlow!.eventIndex = run.storyPackSnapshot!.eventFlow!.groups.find(group => group.id === "decisive-frontier-war")!.events.findIndex(event => event.id === "war-decision");
  const step = currentEventFlowStep(run)!;
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    assert.fail("明确战死不应再调用模型");
  });
  commitFlowFixtureResult(run, definition, { patternIds: [], forceIds: [], participants: [],
    sceneAge: run.age, narrative: "你在敌后中伏战死，所属主力覆灭，关城陷落。", nextClock: "hold", attributeOutcome: { effects: [] },
    eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "risky:failure" } });
  await finishPendingNarrativeActEvent(run, world, definition, context, async () => {});
  assert.equal(run.narrative.eventFlow!.completed.length, 1);
  assert.equal(run.narrative.confirmedEnding!.polarity, "bad");
  assert.equal(run.outcome, "dead");
});

test("旧顺序组快照不随新素材切换为规划路由", async () => {
  const { run, definition } = await fixture();
  const flow = run.storyPackSnapshot!.eventFlow!.groups[0];
  delete flow.routing;
  flow.events = flow.events.slice(0, 2);
  const restored = JSON.parse(JSON.stringify(run));
  const step = currentEventFlowStep(restored)!;
  advanceWithDynamicNarrativeScene(restored, world, definition, { patternIds: [], forceIds: [], participants: [],
    narrative: "你已经与伙伴共同长大。", nextClock: "hold", attributeOutcome: { effects: [] },
    eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "experience" } });
  await finishPendingNarrativeActEvent(restored, world, definition, context, async () => {});
  assert.equal(currentEventFlowStep(restored)!.event.id, "childhood-drills");
  assert.equal(restored.storyPackSnapshot.eventFlow.groups[0].routing, undefined);
});

test("首组由幕内路由在需要时选择，世界卡不预选且重复调用不重复请求", async (t) => {
  const { run, act, pack } = await fixture(0);
  run.narrative.version = 20;
  run.narrative.eventFlow = { actId: act.id, eventIndex: 0, bindings: {}, completed: [], completedFlows: [] };
  const requests: any[] = [];
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
    requests.push(payload);
    assert.equal(payload.tools[0].function.name, "plan_next_event_flow");
    const text = JSON.stringify(payload.messages);
    assert.ok(!text.includes("人工事件组"));
    assert.ok(!text.includes("候选素材，尚未发生"));
    assert.ok(text.includes("后续候选（尚未发生）"));
    return reply("plan_next_event_flow", { nextFlowId: "border-childhood" });
  });
  assert.ok(!("eventFlows" in run.narrative.actRuntime!.outline!));
  await ensureCurrentEventFlow(run, world, pack.eventFlow, { ...context }, async () => {});
  assert.equal(run.narrative.eventFlow!.flowId, "border-childhood");
  assert.equal(currentEventFlowStep(run)!.event.id, "childhood-games");
  await ensureCurrentEventFlow(run, world, pack.eventFlow, { ...context }, async () => {});
  assert.equal(requests.length, 1);
});

test("旧世界卡的 openingFlowId 迁移到运行态一次，规范化后不再保留名单", async () => {
  const { run, act } = await fixture(0);
  const legacy = JSON.parse(JSON.stringify(run.narrative));
  legacy.actRuntime.outline.eventFlows = { openingFlowId: "ridge-scouts", availableFlowIds: ["ridge-scouts"] };
  legacy.eventFlow = { actId: act.id, eventIndex: 0, bindings: {}, completed: [], completedFlows: [] };
  const restored = ensureNarrativeRunState(legacy, true);
  assert.equal(restored.eventFlow!.flowId, "ridge-scouts");
  assert.ok(!("eventFlows" in restored.actRuntime!.outline!));
});

test("江湖宗师事件组覆盖三幕，首组属于第一幕并可进入首个单元", async () => {
  const base = (await loadNarrativeWorldDefinition("ancient"))!;
  const pack = (await loadNarrativeStoryPack(base, "ancient.jianghu-master"))!;
  assert.ok(pack.eventFlow);
  const actIds = pack.acts.map((act) => act.id);
  for (const actId of actIds) {
    assert.ok(pack.eventFlow!.groups.some((group) => group.actIds.includes(actId)), actId);
  }
  assert.ok(pack.eventFlow!.groups[0].actIds.includes(actIds[0]));
  const definition = resolveNarrativeExperience(base, pack);
  const tuning = createDefaultGameplayTuning();
  tuning.bootstrap.selectedCardMin = 0;
  const run = createRun({ world, difficulty, tuning, cards: [], narrativeEnabled: true, storyPack: pack }, {
    clientId: "jianghu-flow", worldId: world.id, storyPackId: pack.id, difficultyId: difficulty.id,
    personaPrompt: "山脚村镇的少年，跟着师父学剑。", talentPointTotal: 25,
    stats: { intelligence: 5, charisma: 5, family: 5, fortune: 5, physique: 5 }, selectedCardIds: []
  });
  run.age = 20;
  run.narrative.version = 23;
  run.narrative = ensureNarrativeActRuntime(run.narrative, definition, 20);
  const act = definition.mainlineActs![0];
  run.narrative.actRuntime!.actId = act.id;
  run.narrative.actRuntime!.admittedAtAge = 20;
  commitNarrativeActOutline(run.narrative, parseNarrativeActWorldCard({
    ...hostingFixture(),
    flowBindings: eventFlowRoles(pack.eventFlow!, act.id).map((role) => ({ roleId: role.id, name: `实名${role.id}` }))
  }, act.id, { objective: act.objective!, closureMeaning: act.closureMeaning! }));
  const opening = pack.eventFlow!.groups.find((group) => group.actIds.includes(act.id))!;
  run.narrative.eventFlow = { actId: act.id, eventIndex: 0, bindings: {}, flowId: opening.id, completed: [], completedFlows: [] };
  const step = currentEventFlowStep(run)!;
  assert.equal(step.flow.id, opening.id);
  assert.ok(step.event.entry);
  const actGroupIds = new Set(pack.eventFlow!.groups.filter((group) => group.actIds.includes(act.id)).map((group) => group.id));
  assert.ok(availableNextEventFlows(run).every((group) => group.id !== opening.id));
  assert.ok(availableNextEventFlows(run).every((group) => actGroupIds.has(group.id)));
});

test("江湖显式接续保留师承、救援失败和争位失利的实际去向", async () => {
  const { pack } = await fixture(0, undefined, "ancient.jianghu-master", true);
  const flow = pack.eventFlow!;
  assert.equal(eventFlowRuntimeVersion(flow), 24);
  for (const old of [18, 20, 21, 22, 23]) assert.equal(canAdvanceEventFlowVersion(old, flow), false);
  const group = (id: string) => flow.groups.find(group => group.id === id)!;
  const decision = group("choose-school").events.find(event => event.kind === "decision")!;
  assert.equal(decision.kind, "decision");
  if (decision.kind !== "decision") return;
  for (const option of decision.options) {
    assert.deepEqual(option.outcome.nextFlowIds, ["school-" + option.id]);
    assert.ok(group("school-" + option.id).assetRoles?.includes(option.id + "-mentor"));
  }
  const rescue = group("gu-heir-rescue").events.find(event => event.kind === "choice")!;
  if (rescue.kind !== "choice") throw new Error("rescue_kind");
  for (const option of rescue.options) {
    assert.deepEqual(option.success.nextFlowIds, ["legacy-invitation"]);
    assert.deepEqual(option.failure.nextFlowIds, ["school-pressure"]);
  }
  const contest = group("leader-contest").events.find(event => event.kind === "choice")!;
  if (contest.kind !== "choice") throw new Error("contest_kind");
  for (const option of contest.options) {
    assert.deepEqual(option.success.nextFlowIds, ["first-mandate"]);
    assert.deepEqual(option.failure.nextFlowIds, ["after-defeat"]);
  }
  assert.ok(group("home-teaching").events.some(event => event.lifeBefore));
  assert.ok(group("retired-life").events.some(event => event.lifeBefore));
  assert.ok(group("ordinary-later-life").events.some(event => event.lifeBefore?.minYears === 6));
  assert.equal(group("grandmaster-appraisal").entryRequirements?.physique, 48);
  assert.deepEqual(flow.originRoles?.sort(), ["father", "mother", "home", "family-basket"].sort());
  assert.ok(!flow.originRoles?.some(id => id.includes("mentor") || id.includes("manual")));
});

test("江湖三幕入口覆盖全部单元，胜败和直接道路均可退出且不回到已完成单元", async () => {
  const { pack } = await fixture(0, undefined, "ancient.jianghu-master", true);
  const flow = pack.eventFlow!;
  const nodes = new Map(flow.groups.flatMap(group => group.events.map(node => [node.id, { group, node }] as const)));
  const edges = (id: string): string[] => {
    const { node } = nodes.get(id)!;
    const results = node.kind === "choice" ? node.options.flatMap(option => [option.success, option.failure])
      : node.kind === "decision" ? node.options.map(option => option.outcome) : node.kind === "settlement" ? node.rules : [node.outcome];
    return results.flatMap(result => result.endsFlow
      ? (result.nextFlowIds ?? []).map(id => flow.groups.find(group => group.id === id)!.events[0].id) : result.nextEventIds!);
  };
  const reached = new Set<string>(), visiting = new Set<string>();
  const visit = (id: string) => {
    assert.ok(!visiting.has(id), "接续不能循环回到已完成单元: " + id);
    if (reached.has(id)) return;
    visiting.add(id);
    for (const next of edges(id)) visit(next);
    visiting.delete(id); reached.add(id);
  };
  for (const ids of Object.values(flow.actEntries!)) for (const id of ids) visit(flow.groups.find(group => group.id === id)!.events[0].id);
  assert.deepEqual([...nodes.keys()].filter(id => !reached.has(id)), []);
});

test("条件选项按双属性边界过滤，保存后不重算，不泄露未显现内容", async () => {
  for (const [intelligence, fortune, expected] of [[23,16,false],[24,15,false],[24,16,true]] as const) {
    const { run, definition } = await fixture(1, "legacy-invitation", "ancient.jianghu-master", true);
    run.stats.intelligence = intelligence; run.stats.fortune = fortune;
    const step = currentEventFlowStep(run)!;
    const projection = eventFlowRenderInput(run, step);
    assert.equal(projection.options!.some(option => option.id === "trace-legacy"), expected);
    assert.ok(!JSON.stringify(projection).includes("visibleWhen"));
    assert.ok(!JSON.stringify(projection).includes("attributeRewards"));
    const saved = JSON.parse(JSON.stringify(run));
    saved.narrative = ensureNarrativeRunState(saved.narrative, true);
    saved.stats.intelligence = expected ? 0 : 100; saved.stats.fortune = expected ? 0 : 100;
    assert.deepEqual(visibleEventDecisionOptions(saved, currentEventFlowStep(saved)!), visibleEventDecisionOptions(run, step));
    advanceWithDynamicNarrativeScene(saved, world, definition, { patternIds: [], forceIds: [], participants: [],
      narrative: "顾门后人向你交代旧友与师门的实际处境。", createsDecision: true,
      eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "pending" } });
    const publicChoice = toPublicMilestoneChoice(saved)!;
    assert.equal(publicChoice.options.filter(option => option.highlighted).length, expected ? 1 : 0);
    assert.ok(publicChoice.options.every(option => option.probability === undefined));
    if (!expected) assert.throws(() => selectDirectChoice(saved, "trace-legacy"), /choice|option|decision/);
  }
});

test("协议3奖励替代普通提取，绕过年度限额，按100上限记录实际增量并可恢复收尾", async (t) => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async (t) => {
    const { run, definition, act } = await fixture(1, "legacy-study", "ancient.jianghu-master", true);
    run.items.push({ id: run.storyPackSnapshot!.id + ":item:zhaochuan-manual", name: "照川武录", description: "完整遗学", acquiredAtAge: 20 } as any);
    run.stats.physique = 75; run.stats.intelligence = 90; run.stats.charisma = 98;
    const step = currentEventFlowStep(run)!;
    const source = { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "experience" };
    const rewards = eventFlowAttributeRewards(run, source)!;
    assert.deepEqual(rewards, { physique: 40, intelligence: 30, charisma: 20 });
    assert.deepEqual(effectiveAttributeRewards(run.stats, rewards), { physique: 25, intelligence: 10, charisma: 2 });
    const never = async () => { throw new Error("fixed_reward_must_not_extract_attributes"); };
    t.mock.method(OpenAI.Chat.Completions.prototype, "create", never);
    t.mock.method(OpenAI.Responses.prototype, "create", never);
    const scene = { turnKind: "scene", createsDecision: false, narrative: "你已经读通遗学，并在多年练习中融会贯通。", nextClock: "advance",
      flowSource: source } as any;
    const settled = await settleDynamicNarrativeScene(run, world, { act, flowEvent: eventFlowRenderInput(run, step) } as any, scene,
      { ...context, providerConfig: { ...context.providerConfig, apiPath } });
    assert.deepEqual(settled.attributeEffects, []);
    advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
      narrative: scene.narrative, nextClock: "advance", attributeOutcome: { effects: [] }, eventFlow: source });
    assert.equal(run.stats.physique, 100); assert.equal(run.stats.intelligence, 100); assert.equal(run.stats.charisma, 100);
    assert.deepEqual(run.history.at(-1)!.statChanges, { physique: 25, intelligence: 10, charisma: 2 });
    const restored = JSON.parse(JSON.stringify(run));
    restored.narrative = ensureNarrativeRunState(restored.narrative, true);
    t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
      assert.equal(payload.tools[0].function.name, "observe_act_closure");
      return reply("observe_act_closure", { decision: "ongoing", evidence: null });
    });
    await finishPendingNarrativeActEvent(restored, world, definition, context, async () => {});
    assert.equal(currentEventFlowStep(restored)!.flow.id, "school-pressure");
    assert.deepEqual(restored.stats, run.stats);
    assert.equal(restored.narrative.eventFlow!.completed.filter((entry: any) => entry.nodeId === source.nodeId).length, 1);
  });
});

test("直接和检定结果的固定奖励跳过提取，已保存结果与提交重试不重复入账", async t => {
  for (const mode of ["direct", "check"] as const) for (const apiPath of ["/chat/completions", "/responses"] as const)
    await t.test(mode + apiPath, async t => {
      const { run, definition } = await fixture(1, mode === "direct" ? "legacy-invitation" : "legacy-retrieval", "ancient.jianghu-master", true);
      run.stats.physique = 90; run.stats.intelligence = 90; run.stats.fortune = 20;
      const step = currentEventFlowStep(run)!;
      const selected = mode === "direct" ? "continue" : "safe";
      advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
        narrative: "你面对这件事的实际取舍。", createsDecision: true,
        eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "pending" } });
      let selectedResult;
      if (step.event.kind === "decision") {
        selectDirectChoice(run, selected);
        selectedResult = step.event.options.find(option => option.id === selected)!.outcome;
      } else if (step.event.kind === "choice") {
        run.nextMilestoneChoice!.check = prepareChoiceCheck(run, definition, step.event.check);
        const roll = rollChoice(run, "safe");
        selectedResult = step.event.options.find(option => option.id === "safe")![roll.success ? "success" : "failure"];
      } else throw new Error("reward_fixture_kind");
      selectedResult.attributeRewards = { physique: 40, intelligence: 30 };
      let renders = 0;
      const respond = async (payload: any) => {
        const tool = payload.tools[0].function ?? payload.tools[0];
        assert.equal(tool.name, "render_decision_outcome", "固定奖励不能请求普通属性提取");
        assert.ok(JSON.stringify(payload).includes("本次规则所据的实际属性"));
        renders++;
        const args = { narrative: "你已完成本次事件，并取得这次明确的收益。", nextClock: "hold" };
        writerChangeFixture(payload, args, "physique");
        return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "reward" }] } : reply(tool.name, args);
      };
      if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
      else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
      const option = run.nextMilestoneChoice!.options.find(option => option.id === selected)!;
      const execute = (state: typeof run) => runNarrativeAgentDecision({ run: state, world, narrativeWorld: definition,
        context: { ...context, providerConfig: { ...context.providerConfig, apiPath } }, callId: "reward",
        decision: { decision: selected, label: option.label, description: option.description, attributePolicy: { ...dynamicSceneAttributePolicy(), minEffects: 0, maxEffects: 2 } } });
      const generated = await execute(run);
      const restored = JSON.parse(JSON.stringify(run)) as typeof run;
      const reused = await execute(restored);
      assert.equal(renders, 1); assert.deepEqual(reused.outcome, JSON.parse(JSON.stringify(generated.outcome)));
      const options = { narrative: reused.outcome.narrative, narrativeOutcome: { effects: [] }, narrativeWorld: definition, deferCompletion: true };
      const expectedChanges = { physique: 100 - restored.stats.physique, intelligence: 100 - restored.stats.intelligence };
      const commit = () => mode === "direct" ? applyDirectNarrativeDecision(restored, world, selected, options)
        : applyMilestoneDecisionAndAdvance(restored, world, difficulty, "safe", options);
      const first = commit(), historyLength = restored.history.length;
      assert.deepEqual(first.decisionEvent.statChanges, expectedChanges);
      assert.equal(restored.stats.physique, 100); assert.equal(restored.stats.intelligence, 100);
      assert.deepEqual(commit().decisionEvent, first.decisionEvent);
      assert.equal(restored.history.length, historyLength);
      assert.equal(restored.choiceExecution?.roll === undefined, mode === "direct");
    });
});

test("条件可见列表与处置实际属性进入动态材料，两个provider固定前缀不变", async t => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async t => {
    for (const kind of ["decision", "settlement"] as const) {
      const captures: any[] = [];
      const respond = async (payload: any) => {
        captures.push(payload);
        const tool = payload.tools[0].function ?? payload.tools[0];
        assert.equal(tool.name, kind === "decision" ? "render_choice_prose" : "render_event_settlement");
        const args = kind === "decision" ? { narrative: "顾门后人与你谈起这次各自的去处。", participants: [], assetActivity: { locationIds: [], abilityIds: [] }, assetUpdates: { locations: [], abilities: [] } }
          : { narrative: "武林会依当前武艺完成评授。", resolutionId: "master", nextClock: "hold" };
        writerChangeFixture(payload, args, "physique");
        return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "projection" }] } : reply(tool.name, args);
      };
      if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
      else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
      for (const intelligence of [23, 24]) {
        const { run, definition, act } = await fixture(kind === "decision" ? 1 : 2, kind === "decision" ? "legacy-invitation" : "grandmaster-appraisal", "ancient.jianghu-master", true);
        run.stats.intelligence = intelligence; run.stats.fortune = 16;
        const step = currentEventFlowStep(run)!, flowEvent = eventFlowRenderInput(run, step);
        await generateDynamicNarrativeScene(run, world, { act, presentation: "scene", sceneAge: run.age,
          backgroundAgeRange: { fromAge: run.age, toAge: run.age }, socialForces: definition.socialForces,
          flowEvent, attributePolicy: dynamicSceneAttributePolicy() } as any,
          { ...context, providerConfig: { ...context.providerConfig, apiPath }, narrativePlan: buildNarrativePromptPlan(run, definition, null, "rendering")! });
        const request = JSON.stringify(captures.at(-1));
        if (kind === "decision") {
          assert.equal(request.includes("trace-legacy"), intelligence === 24);
          assert.ok(!request.includes("visibleWhen")); assert.ok(!request.includes("attributeRewards"));
        }
        assert.ok(request.includes('intelligence\\\":' + intelligence), "实际属性到达最终发送数据");
      }
      const stable = (p: any) => ({ system: apiPath === "/responses" ? p.instructions : p.messages.filter((m: any) => m.role === "system"), tools: p.tools });
      assert.deepEqual(stable(captures[0]), stable(captures[1]));
    }
  });
});

test("条件与固定奖励仅在协议3合法，拒绝无普通退路和非法数值", async () => {
  const { pack } = await fixture(1, "legacy-invitation", "ancient.jianghu-master", true);
  const raw = structuredClone(pack.eventFlow!);
  raw.protocolVersion = 2;
  assert.throws(() => validateNarrativeEventFlow(raw, pack), /protocol_capability/);
  raw.protocolVersion = 3;
  const node = raw.groups.find(group => group.id === "legacy-invitation")!.events[0];
  if (node.kind !== "decision") throw new Error("node_kind");
  node.options[0].visibleWhen = { minStats: { intelligence: 2 } };
  assert.throws(() => validateNarrativeEventFlow(raw, pack), /unconditional/);
  delete node.options[0].visibleWhen;
  const study = raw.groups.find(group => group.id === "legacy-study")!.events[0];
  if (study.kind !== "scene") throw new Error("study_kind");
  for (const amount of [0, -1, 1.5]) {
    study.outcome.attributeRewards = { physique: amount };
    assert.throws(() => validateNarrativeEventFlow(raw, pack));
  }
});

test("庙堂权臣按生命周期覆盖三幕、失败后续与道具链路", async () => {
  const base = (await loadNarrativeWorldDefinition("ancient"))!;
  const pack = (await loadNarrativeStoryPack(base, "ancient.court-minister"))!;
  const flow = pack.eventFlow!;
  assert.equal(flow.groups.length, 14);
  assert.equal(flow.groups.reduce((total, group) => total + group.events.length, 0), 43);
  const actIds = pack.acts.map((act) => act.id);
  assert.deepEqual(actIds.map((actId) => flow.groups.filter((group) => group.actIds.includes(actId)).length), [5, 5, 4]);
  for (const group of flow.groups) {
    const events = group.events as any[];
    const exits = (event: any) => event.kind === "choice"
      ? event.options.some((option: any) => option.success.endsFlow || option.failure.endsFlow)
      : event.kind === "settlement"
        ? event.rules.some((rule: any) => rule.endsFlow)
        : Boolean(event.outcome.endsFlow);
    assert.ok(exits(events[events.length - 1]), group.id + " exit");
    for (const event of events.slice(0, -1)) assert.ok(!exits(event), group.id + ":" + event.id);
  }
  const networkIds = new Set(flow.groups.filter((group) => group.actIds.includes(actIds[1])).map((group) => group.id));
  for (const id of ["river-works", "faction-struggle", "palace-plot", "faction-purge", "policy-power"]) {
    assert.ok(networkIds.has(id), id);
  }
  const grants = new Set<string>();
  const consumes = new Set<string>();
  for (const group of flow.groups) {
    for (const event of group.events as any[]) {
      const results = event.kind === "choice" ? event.options.flatMap((option: any) => [option.success, option.failure])
        : event.kind === "settlement" ? event.rules : [event.outcome];
      for (const result of results) {
        for (const id of result.grantItems ?? []) grants.add(id);
        for (const id of result.consumeItems ?? []) consumes.add(id);
      }
    }
  }
  assert.ok(grants.has("recommendation-letter") && consumes.has("recommendation-letter"));
  assert.ok(grants.has("official-seal") && grants.has("memorial-draft"));
  assert.ok(flow.originRoles?.includes("father") && flow.originRoles?.includes("mother") && flow.originRoles?.includes("mentor"));
  const entry = flow.groups.find((group) => group.id === "bureaucrat-entry")!;
  assert.ok(entry.assetRoles?.includes("father") && entry.assetRoles?.includes("mother"));
  const basics = entry.events.find((event) => event.id === "entry-basics") as any;
  assert.ok(basics.lifeBefore);
  const verdict = flow.groups.find((group) => group.id === "first-post")!.events.find((event) => event.id === "post-verdict") as any;
  assert.ok(verdict.rules.every((rule: any) => rule.endsFlow));
});

test("商贾世家按生命周期覆盖三幕、商路行会行为与道具链路", async () => {
  const base = (await loadNarrativeWorldDefinition("ancient"))!;
  const pack = (await loadNarrativeStoryPack(base, "ancient.merchant-house"))!;
  const flow = pack.eventFlow!;
  assert.equal(flow.groups.length, 14);
  assert.equal(flow.groups.reduce((total, group) => total + group.events.length, 0), 43);
  const actIds = pack.acts.map((act) => act.id);
  assert.deepEqual(actIds.map((actId) => flow.groups.filter((group) => group.actIds.includes(actId)).length), [5, 5, 4]);
  for (const group of flow.groups) {
    const events = group.events as any[];
    const exits = (event: any) => event.kind === "choice"
      ? event.options.some((option: any) => option.success.endsFlow || option.failure.endsFlow)
      : event.kind === "settlement"
        ? event.rules.some((rule: any) => rule.endsFlow)
        : Boolean(event.outcome.endsFlow);
    assert.ok(exits(events[events.length - 1]), group.id + " exit");
    for (const event of events.slice(0, -1)) assert.ok(!exits(event), group.id + ":" + event.id);
  }
  const creditIds = new Set(flow.groups.filter((group) => group.actIds.includes(actIds[0])).map((group) => group.id));
  for (const id of ["middleman-dispute", "road-blockade", "credit-collapse", "credit-established"]) assert.ok(creditIds.has(id), id);
  const networkIds = new Set(flow.groups.filter((group) => group.actIds.includes(actIds[1])).map((group) => group.id));
  for (const id of ["guild-war", "ferry-rights", "state-gray-trade", "guild-sanction", "trade-network"]) assert.ok(networkIds.has(id), id);
  const grants = new Set<string>();
  const consumes = new Set<string>();
  for (const group of flow.groups) {
    for (const event of group.events as any[]) {
      const results = event.kind === "choice" ? event.options.flatMap((option: any) => [option.success, option.failure])
        : event.kind === "settlement" ? event.rules : [event.outcome];
      for (const result of results) {
        for (const id of result.grantItems ?? []) grants.add(id);
        for (const id of result.consumeItems ?? []) consumes.add(id);
      }
    }
  }
  assert.ok(grants.has("trade-contract") && consumes.has("trade-contract"));
  assert.ok(grants.has("account-ledger") && consumes.has("account-ledger"));
  assert.ok(grants.has("house-seal"));
  assert.ok(flow.originRoles?.includes("father") && flow.originRoles?.includes("mother") && flow.originRoles?.includes("partner"));
  const entry = flow.groups.find((group) => group.id === "first-contract")!;
  assert.ok(entry.assetRoles?.includes("father") && entry.assetRoles?.includes("mother"));
  const basics = entry.events.find((event) => event.id === "contract-basics") as any;
  assert.ok(basics.lifeBefore);
  const established = flow.groups.find((group) => group.id === "credit-established")!;
  const establishedExit = established.events[established.events.length - 1] as any;
  assert.equal(establishedExit.id, "established-aftermath");
  assert.ok(establishedExit.outcome.endsFlow);
});

test("方术教门按生命周期覆盖三幕、疫病教团行为与道具链路", async () => {
  const base = (await loadNarrativeWorldDefinition("ancient"))!;
  const pack = (await loadNarrativeStoryPack(base, "ancient.mystic-order"))!;
  const flow = pack.eventFlow!;
  assert.equal(flow.groups.length, 14);
  assert.equal(flow.groups.reduce((total, group) => total + group.events.length, 0), 43);
  const actIds = pack.acts.map((act) => act.id);
  assert.deepEqual(actIds.map((actId) => flow.groups.filter((group) => group.actIds.includes(actId)).length), [5, 5, 4]);
  for (const group of flow.groups) {
    const events = group.events as any[];
    const exits = (event: any) => event.kind === "choice"
      ? event.options.some((option: any) => option.success.endsFlow || option.failure.endsFlow)
      : event.kind === "settlement"
        ? event.rules.some((rule: any) => rule.endsFlow)
        : Boolean(event.outcome.endsFlow);
    assert.ok(exits(events[events.length - 1]), group.id + " exit");
    for (const event of events.slice(0, -1)) assert.ok(!exits(event), group.id + ":" + event.id);
  }
  const inheritanceIds = new Set(flow.groups.filter((group) => group.actIds.includes(actIds[0])).map((group) => group.id));
  for (const id of ["plague-village", "false-elixir", "heresy-trial", "lineage-recognized"]) assert.ok(inheritanceIds.has(id), id);
  const influenceIds = new Set(flow.groups.filter((group) => group.actIds.includes(actIds[1])).map((group) => group.id));
  for (const id of ["court-debate", "popular-movement", "seal-taboo", "suppression", "influence-established"]) assert.ok(influenceIds.has(id), id);
  const grants = new Set<string>();
  const consumes = new Set<string>();
  for (const group of flow.groups) {
    for (const event of group.events as any[]) {
      const results = event.kind === "choice" ? event.options.flatMap((option: any) => [option.success, option.failure])
        : event.kind === "settlement" ? event.rules : [event.outcome];
      for (const result of results) {
        for (const id of result.grantItems ?? []) grants.add(id);
        for (const id of result.consumeItems ?? []) consumes.add(id);
      }
    }
  }
  assert.ok(grants.has("medical-scroll"));
  assert.ok(grants.has("remedy-formula") && consumes.has("remedy-formula"));
  assert.ok(grants.has("faith-seal"));
  assert.ok(flow.originRoles?.includes("father") && flow.originRoles?.includes("mother") && flow.originRoles?.includes("mentor"));
  const entry = flow.groups.find((group) => group.id === "first-rite")!;
  assert.ok(entry.assetRoles?.includes("father") && entry.assetRoles?.includes("mother"));
  const basics = entry.events.find((event) => event.id === "rite-basics") as any;
  assert.ok(basics.lifeBefore);
  const lineage = flow.groups.find((group) => group.id === "lineage-recognized")!;
  const lineageExit = lineage.events[lineage.events.length - 1] as any;
  assert.equal(lineageExit.id, "lineage-aftermath");
  assert.ok(lineageExit.outcome.endsFlow);
});

test("统一观察出口覆盖全部显式接续素材，字段与所属幕、后续及确定终局相容", async () => {
  for (const id of ["ancient.frontier-commander", "ancient.sovereign-rise", "ancient.jianghu-master"]) {
    const { pack } = await fixture(0, undefined, id, true);
    for (const group of pack.eventFlow!.groups) for (const node of group.events) {
      const results = node.kind === "choice" ? node.options.flatMap(option => [option.success, option.failure])
        : node.kind === "decision" ? node.options.map(option => option.outcome) : node.kind === "settlement" ? node.rules : [node.outcome];
      for (const result of results) {
        if (!result.ending && result.endsFlow && result.nextFlowIds?.length === 0) {
          assert.ok(result.observationScope, id + ":" + node.id);
          for (const actId of group.actIds) {
            if (result.observationScope === "act") assert.notEqual(actId, pack.acts.at(-1)!.id);
            else assert.ok(pack.acts.find(act => act.id === actId)!.endingDirections);
          }
        } else assert.equal(result.observationScope, undefined);
      }
    }
    assert.doesNotThrow(() => validateNarrativeEventFlow(pack.eventFlow, pack));
  }
  const { pack } = await fixture(1, "border-campaign", "ancient.frontier-commander", true);
  const reject = (change: (flow: any) => void, error: RegExp) => {
    const flow = structuredClone(pack.eventFlow!); change(flow);
    assert.throws(() => validateNarrativeEventFlow(flow, pack), error);
  };
  const exit = (flow: any) => flow.groups.find((g: any) => g.id === "border-campaign").events.find((e: any) => e.id === "service-direction").options[0].outcome;
  reject(flow => { delete exit(flow).observationScope; }, /observation_scope_missing/);
  reject(flow => { exit(flow).nextFlowIds = ["retired-life"]; }, /observation_exit_invalid/);
  reject(flow => { exit(flow).nextEventIds = ["service-direction"]; }, /observation_exit_invalid/);
  reject(flow => { exit(flow).endsFlow = false; }, /observation_exit_invalid/);
  reject(flow => { exit(flow).ending = { polarity: "normal", lifeStatus: "alive" }; }, /observation_exit_invalid/);
  reject(flow => { flow.groups.find((g: any) => g.id === "victory-honors").events.at(-1).outcome.observationScope = "act"; }, /observation_scope_invalid/);
  reject(flow => { flow.groups.find((g: any) => g.id === "formal-enlistment").events.at(-1).outcome.observationScope = "run"; }, /observation_scope_invalid/);
});

test("显式出口在保存快照中漏失范围时停止，不回退为混合观察或擅自推进", async t => {
  const { run, definition } = await fixture(1, "border-campaign", "ancient.frontier-commander", true);
  const index = run.storyPackSnapshot!.eventFlow!.groups.find(group => group.id === "border-campaign")!.events.findIndex(event => event.id === "service-direction");
  run.narrative.eventFlow!.eventIndex = index;
  const result = eventFlowResult(run, "decision:remain");
  delete result.observationScope;
  t.mock.method(OpenAI.Chat.Completions.prototype, "create", async () => { assert.fail("缺少出口范围不能请求模型猜测"); });
  commitFlowFixtureResult(run, definition, { patternIds: [], forceIds: [], participants: [],
    narrative: "你接受现职继续服役。", nextClock: "hold", attributeOutcome: { effects: [] },
    eventFlow: { flowId: "border-campaign", eventIndex: index, nodeId: "service-direction", outcome: "decision:remain" } });
  run.pendingActFinalization!.assetsAttempted = true;
  await assert.rejects(() => finishPendingNarrativeActEvent(run, world, definition, context, async () => {}), /observation_scope_missing/);
  assert.equal(run.pendingActFinalization!.observation, undefined);
  assert.equal(run.narrative.confirmedEnding, undefined);
});

test("边境与逐鹿使用同一观察职责和工具，动态标准不改变固定前缀，越权返回进入纠正", async t => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async t => {
    const fixed = new Map<string, unknown>();
    for (const id of ["ancient.frontier-commander", "ancient.sovereign-rise"]) {
      for (const scope of ["act", "run"] as const) {
        const { run, act } = await fixture(scope === "act" ? 1 : 2, undefined, id, true);
        const captures: any[] = [];
        const respond = (payload: any) => {
          captures.push(payload);
          const tool = apiPath === "/responses" ? payload.tools[0] : payload.tools[0].function;
          assert.deepEqual(tool.parameters.properties.decision.enum, ["ongoing", scope === "act" ? "act_closed" : "run_ended"]);
          const text = JSON.stringify(apiPath === "/responses" ? payload.input : payload.messages);
          if (scope === "act") {
            assert.ok(text.includes(act.closureMeaning!));
            if (captures.length === 1) assert.doesNotMatch(JSON.stringify(payload), /endingPolarity|lifeStatus|deathCause|IF 结局标准/);
          } else {
            assert.ok(text.includes((run.storyPackSnapshot as import("@reroll/shared").NarrativeStoryPackDefinition).acts[2].endingDirections!.normal![0]));
            assert.ok(!text.includes(act.closureMeaning!));
            assert.doesNotMatch(JSON.stringify(tool), /act_closed/);
          }
          const args = captures.length === 1
            ? scope === "act" ? { decision: "run_ended", evidence: "越权人生判断", endingPolarity: "normal", lifeStatus: "alive" }
              : { decision: "act_closed", evidence: "越权阶段判断" }
            : { decision: scope === "act" ? "act_closed" : "run_ended", evidence: "实际结果已经成立。",
              ...(scope === "run" ? { endingPolarity: "normal", lifeStatus: "alive" } : {}) };
          writerChangeFixture(payload, args, "physique");
          return apiPath === "/responses" ? { output: [{ type: "function_call", name: tool.name, arguments: JSON.stringify(args), call_id: "scope" }] } : reply(tool.name, args);
        };
        if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (payload: any) => respond(payload));
        else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => respond(payload));
        const result = await observeNarrativeAct(run, world, { callId: "scope", actId: act.id, sourceEventId: "scope:source",
          outline: run.narrative.actRuntime!.outline!, currentSituation: "仅本组实际正文。", eventFlowMode: true, observationScope: scope },
          { ...context, providerConfig: { ...context.providerConfig, apiPath } });
        assert.equal(result.decision, scope === "act" ? "act_closed" : "run_ended");
        assert.equal(captures.length, 2);
        assert.match(JSON.stringify(captures[1]), /observation_scope_exceeded/);
        const prefix = { system: apiPath === "/responses" ? captures[0].instructions : captures[0].messages[0].content, tools: captures[0].tools };
        if (fixed.has(scope)) assert.deepEqual(prefix, fixed.get(scope), "不同IF不改变同一职责的system及工具");
        else fixed.set(scope, prefix);
      }
    }
  });
});

test("实际选中出口贯通观察、跨幕及结局，观察提交中断后恢复不重做正文或请求", async t => {
  const scenarios = [
    { pack: "ancient.frontier-commander", act: 1, flow: "border-campaign", node: "service-direction", outcome: "decision:remain", scope: "act" },
    { pack: "ancient.frontier-commander", act: 1, flow: "border-campaign", node: "general-commission", outcome: "settlement:appoint-general", scope: "act" },
    { pack: "ancient.frontier-commander", act: 1, flow: "retired-life", node: "retired-later-life", outcome: "experience", scope: "run" },
    { pack: "ancient.frontier-commander", act: 2, flow: "victory-honors", node: "honored-later-life", outcome: "experience", scope: "run" },
    { pack: "ancient.frontier-commander", act: 2, flow: "victory-honors", node: "honorable-retirement", outcome: "experience", scope: "run" },
    { pack: "ancient.frontier-commander", act: 2, flow: "defeat-transfer", node: "transferred-later-life", outcome: "experience", scope: "run" },
    { pack: "ancient.sovereign-rise", act: 0, flow: "base-established", node: "base-recognition", outcome: "experience", scope: "act" },
    { pack: "ancient.sovereign-rise", act: 1, flow: "regional-lord", node: "regional-aftermath", outcome: "experience", scope: "act" },
    { pack: "ancient.sovereign-rise", act: 2, flow: "western-settlement", node: "west-retirement", outcome: "experience", scope: "run" },
    { pack: "ancient.sovereign-rise", act: 2, flow: "founder-life", node: "retired-sovereign", outcome: "experience", scope: "run" },
    { pack: "ancient.sovereign-rise", act: 2, flow: "minister-life", node: "minister-retirement", outcome: "experience", scope: "run" }
  ];
  for (const scenario of scenarios) await t.test(scenario.pack + ":" + scenario.node + ":" + scenario.act, async t => {
    const { run, pack, definition } = await fixture(scenario.act, scenario.flow, scenario.pack, true);
    run.narrative.eventFlow!.eventIndex = pack.eventFlow!.groups.find(g => g.id === scenario.flow)!.events.findIndex(e => e.id === scenario.node);
    const step = currentEventFlowStep(run)!;
    assert.equal(eventFlowResult(run, scenario.outcome).observationScope, scenario.scope);
    let calls = 0;
    t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => {
      calls++;
      const tool = payload.tools[0].function;
      assert.equal(tool.name, "observe_act_closure");
      assert.deepEqual(tool.parameters.properties.decision.enum, ["ongoing", scenario.scope === "act" ? "act_closed" : "run_ended"]);
      return reply(tool.name, { decision: scenario.scope === "act" ? "act_closed" : "run_ended", evidence: "本组实际成果。",
        ...(scenario.scope === "run" ? { endingPolarity: "normal", lifeStatus: "alive" } : {}) });
    });
    commitFlowFixtureResult(run, definition, { patternIds: [], forceIds: [], participants: [],
      narrative: "本组已经发生的实际成果。", nextClock: "hold", attributeOutcome: { effects: [] },
      eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: scenario.outcome } });
    run.pendingActFinalization!.assetsAttempted = true;
    await assert.rejects(() => finishPendingNarrativeActEvent(run, world, definition, context, async () => {
      if (run.pendingActFinalization?.observation) throw new Error("after_observation_checkpoint");
    }), /after_observation_checkpoint/);
    const restored = JSON.parse(JSON.stringify(run)) as typeof run;
    restored.narrative = ensureNarrativeRunState(restored.narrative, true);
    const before = { history: restored.history.length, records: restored.turnRecords.length, stats: structuredClone(restored.stats) };
    await finishPendingNarrativeActEvent(restored, world, definition, context, async () => {});
    assert.equal(calls, 1); assert.equal(restored.pendingActFinalization, undefined);
    assert.equal(restored.narrative.eventFlow!.completed.filter(entry => entry.nodeId === scenario.node).length, 1);
    assert.deepEqual({ history: restored.history.length, records: restored.turnRecords.length, stats: restored.stats }, before);
    if (scenario.scope === "run") assert.equal(restored.narrative.confirmedEnding!.polarity, "normal");
    else assert.equal(restored.narrative.confirmedEnding, undefined);
  });
});

test("按幕结局合同拒绝旧根字段、空等级及缺失末幕标准，不向派生模板复制未来标准", async () => {
  const base = (await loadNarrativeWorldDefinition("ancient"))!;
  const { pack, definition } = await fixture(0, "base-established", "ancient.sovereign-rise", true);
  assert.equal(pack.version, 2);
  assert.equal(pack.acts[0].endingDirections, undefined);
  assert.equal(pack.acts[1].endingDirections, undefined);
  const withRoot = structuredClone(pack) as any; withRoot.endingDirections = pack.acts[2].endingDirections;
  assert.throws(() => validateNarrativeStoryPack(withRoot, base), /root_ending_not_supported/);
  const missing = structuredClone(pack); delete missing.acts[2].endingDirections;
  assert.throws(() => validateNarrativeStoryPack(missing, base), /final_ending_missing/);
  const empty = structuredClone(pack); empty.acts[2].endingDirections = { good: [] };
  assert.throws(() => validateNarrativeStoryPack(empty, base), /ending_invalid/);
  const old = structuredClone(pack) as any; old.version = 1;
  assert.throws(() => validateNarrativeStoryPack(old, base), /identity_invalid/);
  const future = pack.acts[2].endingDirections!.good![0];
  assert.ok(!JSON.stringify(definition.endingBlueprints).includes(future));
});

test("边境第二幕的退役结局仅接受本幕等级，两种provider不混入第三幕战争标准", async t => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async t => {
    const { run, definition, act } = await fixture(1, "retired-life", "ancient.frontier-commander", true);
    const standard = (run.storyPackSnapshot as import("@reroll/shared").NarrativeStoryPackDefinition).acts[1].endingDirections!;
    let requests = 0;
    const respond = (payload: any) => {
      requests++;
      const text = JSON.stringify(payload);
      assert.ok(text.includes(standard.normal![0]));
      assert.ok(!text.includes((run.storyPackSnapshot as import("@reroll/shared").NarrativeStoryPackDefinition).acts[2].endingDirections!.good![0]));
      const args = { decision: "run_ended", evidence: "你按制度离军，归乡后授徒谋生并经历晚年。", endingPolarity: requests === 1 ? "good" : "normal", lifeStatus: "alive" };
      writerChangeFixture(payload, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: "observe_act_closure", arguments: JSON.stringify(args), call_id: "retired" }] }
        : reply("observe_act_closure", args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (payload: any) => respond(payload));
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (payload: any) => respond(payload));
    advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
      narrative: "你按制度离军，归乡后授徒谋生并经历晚年。", nextClock: "hold", attributeOutcome: { effects: [] } });
    const pending = run.pendingActFinalization!;
    const observation = await observeNarrativeAct(run, world, { callId: "retired", actId: act.id, sourceEventId: pending.sourceEventId,
      outline: run.narrative.actRuntime!.outline!, currentSituation: "你按制度离军，归乡后授徒谋生并经历晚年。", eventFlowMode: true, observationScope: "run" },
      { ...context, providerConfig: { ...context.providerConfig!, apiPath } });
    const { finalizeNarrativeActEvent } = await import("../engine.js");
    assert.equal(finalizeNarrativeActEvent(run, definition, observation), true);
    assert.equal(run.narrative.confirmedEnding!.polarity, "normal");
    assert.equal(requests, 2, "本幕没有good，第一次返回必须纠正");
    const restored = JSON.parse(JSON.stringify(run)); restored.narrative = ensureNarrativeRunState(restored.narrative, true);
    assert.equal(applyDirectedClosureRequest(restored, "finish", definition), "finished");
    assert.equal(restored.ended, true);
  });
});

test("确定终局在结果保存后提交；中断恢复不重做正文、库存或观察，起兵失败生还也可结束", async t => {
  for (const scenario of [
    { pack: "ancient.frontier-commander", flow: "captive-return", node: "captive-way-out", outcome: "risky:failure", life: "dead" },
    { pack: "ancient.sovereign-rise", flow: "self-rise", node: "scattered-gather", outcome: "balanced:failure", life: "alive" }
  ]) await t.test(scenario.life, async t => {
    const { run, definition, pack } = await fixture(0, scenario.flow, scenario.pack, true);
    run.narrative.eventFlow!.eventIndex = pack.eventFlow!.groups.find(g => g.id === scenario.flow)!.events.findIndex(e => e.id === scenario.node);
    const step = currentEventFlowStep(run)!;
    assert.equal(run.narrative.confirmedEnding, undefined);
    t.mock.method(OpenAI.Chat.Completions.prototype, "create", async () => { assert.fail("无维护批次时，确定终局不应调用模型"); });
    commitFlowFixtureResult(run, definition, { patternIds: [], forceIds: [], participants: [],
      narrative: eventFlowResult(run, scenario.outcome).result, nextClock: "hold", attributeOutcome: { effects: [] },
      eventFlow: { flowId: step.flow.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: scenario.outcome } });
    await assert.rejects(() => finishPendingNarrativeActEvent(run, world, definition, context, async () => { throw new Error("checkpoint_interrupted"); }), /checkpoint_interrupted/);
    const restored = JSON.parse(JSON.stringify(run)); restored.narrative = ensureNarrativeRunState(restored.narrative, true);
    const before = { items: structuredClone(restored.items), history: restored.history.length, records: restored.turnRecords.length };
    await finishPendingNarrativeActEvent(restored, world, definition, context, async () => {});
    assert.equal(restored.narrative.eventFlow.completed.length, 1);
    assert.equal(restored.narrative.lastActObservation, undefined);
    assert.equal(restored.narrative.confirmedEnding.lifeStatus, scenario.life);
    assert.equal(restored.narrative.confirmedEnding.polarity, "bad");
    assert.equal(restored.pendingActFinalization, undefined);
    assert.equal(restored.narrative.sceneClock.mode, "hold");
    await finishPendingNarrativeActEvent(restored, world, definition, context, async () => {});
    assert.equal(applyDirectedClosureRequest(restored, "finish", definition), "finished");
    assert.deepEqual(restored.items, before.items);
    assert.equal(restored.history.length, before.history); assert.equal(restored.turnRecords.length, before.records);
  });
});

test("普通幕的接续纠正仍只允许阶段判断，不补回整局字段", async t => {
  for (const apiPath of ["/chat/completions", "/responses"] as const) await t.test(apiPath, async t => {
    const { run, act } = await fixture(0, "self-rise", "ancient.sovereign-rise", true);
    let calls = 0;
    const respond = (request: any) => {
      calls++;
      assert.doesNotMatch(JSON.stringify(request), /run_ended|endingPolarity|lifeStatus|deathCause|本幕序位|IF 结局标准/);
      const args = { decision: calls === 1 ? "act_closed" : "ongoing", evidence: "本组结束，仍有既定后续。" };
      writerChangeFixture(request, args, "physique");
      return apiPath === "/responses" ? { output: [{ type: "function_call", name: "observe_act_closure", arguments: JSON.stringify(args), call_id: "continuation" }] }
        : reply("observe_act_closure", args);
    };
    if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (request: any) => respond(request));
    else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (request: any) => respond(request));
    const result = await observeNarrativeAct(run, world, { callId: "continuation", actId: act.id, sourceEventId: "source",
      outline: run.narrative.actRuntime!.outline!, currentSituation: "你带出队伍，但尚未取得旧渡寨。", actContinuationPending: true, eventFlowMode: true },
      { ...context, providerConfig: { ...context.providerConfig, apiPath } });
    assert.equal(result.decision, "ongoing"); assert.equal(calls, 2);
  });
});

test("终局字段拒绝终局与接续并存及缺失死因", async () => {
  const { pack } = await fixture(0, "base-established", "ancient.sovereign-rise", true);
  const flow = structuredClone(pack.eventFlow!);
  const event = flow.groups.find(g => g.id === "self-rise")!.events.find(e => e.id === "scattered-gather")!;
  assert.equal(event.kind, "choice"); if (event.kind !== "choice") return;
  const outcome = event.options[0].failure;
  outcome.nextFlowIds = [];
  assert.throws(() => validateNarrativeEventFlow(flow, pack), /ending_has_continuation/);
  delete outcome.nextFlowIds;
  outcome.ending = { polarity: "bad", lifeStatus: "dead" };
  assert.throws(() => validateNarrativeEventFlow(flow, pack), /ending_death_cause_invalid/);
});

test("明确战死关闭结果求生，其他危险失败保留求生且重试不改变已存掷点", async t => {
  for (const terminal of [false, true]) for (const apiPath of ["/chat/completions", "/responses"] as const)
    await t.test(`${terminal}:${apiPath}`, async t => {
      const { run, definition, pack } = await fixture(0, "captive-return", "ancient.frontier-commander", true);
      const group = pack.eventFlow!.groups.find(group => group.id === "captive-return")!;
      run.narrative.eventFlow!.eventIndex = group.events.findIndex(event => event.id === "captive-way-out");
      const step = currentEventFlowStep(run)!;
      assert.equal(step.event.kind, "choice"); if (step.event.kind !== "choice") return;
      if (!terminal) delete step.event.options.find(option => option.id === "risky")!.failure.ending;
      run.stats[step.event.check.stat] = 0;
      advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
        narrative: "你被困在营中，正面临脱逃的取舍。", createsDecision: true,
        eventFlow: { flowId: group.id, eventIndex: step.eventIndex, nodeId: step.event.id, outcome: "pending" } });
      run.nextMilestoneChoice!.check = prepareChoiceCheck(run, definition, step.event.check);
      const roll = rollChoice(run, "risky");
      assert.equal(roll.success, false); assert.equal(canOpenChoiceSurvival(run.nextMilestoneChoice!.check!, roll), true);
      let renders = 0;
      const respond = (request: any) => {
        const name = (request.tools[0].function ?? request.tools[0]).name;
        if (name === "render_decision_outcome") {
          renders++;
          assert.ok(JSON.stringify(request).includes("求生分支权限：" + (terminal ? "不允许" : "允许")));
        }
        const args = name === "render_decision_outcome" ? { narrative: terminal ? "你突围失败，战死在追击中。" : "你突围失败，负伤被困。", nextClock: "hold", survivalThreat: "追兵围截，伤势危重。" } : { effects: [] };
        writerChangeFixture(request, args, "physique");
        return apiPath === "/responses" ? { output: [{ type: "function_call", name, arguments: JSON.stringify(args), call_id: name }] } : reply(name, args);
      };
      if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", async (request: any) => respond(request));
      else t.mock.method(OpenAI.Chat.Completions.prototype, "create", async (request: any) => respond(request));
      const execute = (state: typeof run) => runNarrativeAgentDecision({ run: state, world, narrativeWorld: definition,
        context: { ...context, providerConfig: { ...context.providerConfig, apiPath } }, callId: "terminal-rescue",
        decision: { decision: "risky", label: "夺马脱逃", description: "夺马穿过追兵", attributePolicy: { ...dynamicSceneAttributePolicy(), minEffects: 0, maxEffects: 2 } } });
      const generated = await execute(run);
      assert.equal(Boolean(generated.outcome.survivalThreat), !terminal);
      const restored = JSON.parse(JSON.stringify(run)); await execute(restored);
      assert.equal(renders, 1); assert.deepEqual(restored.choiceExecution.roll, roll);
    });
});

test("真实生成入口的待选来源跨同年、跨年及恢复后只提交一次实际结果", async t => {
  for (const packId of ["ancient.frontier-commander", "ancient.sovereign-rise"])
    for (const mode of ["direct", "check"] as const) for (const clock of ["hold", "advance"] as const)
      for (const apiPath of ["/chat/completions", "/responses"] as const)
        await t.test(`${packId}:${mode}:${clock}:${apiPath}`, async t => {
          const frontier = packId === "ancient.frontier-commander";
          const { run, definition, act } = await fixture(1, frontier ? "border-campaign" : "attack-county", packId, true);
          const nodeId = frontier ? mode === "direct" ? "service-direction" : "campaign-first-defense"
            : mode === "direct" ? "ally-choice" : "county-choice";
          const flow = run.storyPackSnapshot!.eventFlow!.groups.find(group => group.id === run.narrative.eventFlow!.flowId)!;
          run.narrative.eventFlow!.eventIndex = flow.events.findIndex(event => event.id === nodeId);
          run.narrative.sceneClock.mode = clock;
          run.stats.physique = 40;
          const step = currentEventFlowStep(run)!;
          assert.equal(step.event.id, nodeId);
          const requests: string[] = [];
          const respond = async (payload: any) => {
            const name = (payload.tools[0].function ?? payload.tools[0]).name;
            requests.push(name);
            const args = name === "render_choice_prose" ? { narrative: "你来到这次行动的关键取舍前。" }
              : name === "render_decision_outcome" ? { narrative: "你依已选办法完成行动，本次结果已经落定。", nextClock: "hold" }
              : name === "observe_act_closure" ? { decision: "ongoing", evidence: "" }
              : name === "resolve_decision_outcome" ? { effects: [] } : undefined;
            assert.ok(args, "未预期的模型请求：" + name);
            writerChangeFixture(payload, args, "physique");
            return apiPath === "/responses" ? { output: [{ type: "function_call", name, arguments: JSON.stringify(args), call_id: name }] } : reply(name, args);
          };
          if (apiPath === "/responses") t.mock.method(OpenAI.Responses.prototype, "create", respond);
          else t.mock.method(OpenAI.Chat.Completions.prototype, "create", respond);
          const ctx = { ...context, providerConfig: { ...context.providerConfig, apiPath } };
          const generated = await runNarrativeAgentTurn({ run, world, narrativeWorld: definition, context: ctx,
            envelope: { callId: "pending-lifecycle", source: "scene", worldId: run.worldId, currentAge: run.age,
              backgroundAgeRange: { fromAge: run.age, toAge: run.age }, act, actOutline: run.narrative.actRuntime!.outline,
              capabilities: ["scene"], clock: run.narrative.sceneClock } as any,
            buildRenderInput: () => ({ act, presentation: "scene", allowedTurnKinds: ["scene"], socialForces: [],
              knownCharacters: [], statTiers: resolveNarrativeStatTiers(run.stats), attributePolicy: dynamicSceneAttributePolicy(),
              backgroundAttributePolicy: dynamicBackgroundAttributePolicy(run) }) });
          assert.equal(generated.scene.createsDecision, true);
          assert.equal(generated.scene.flowSource!.outcome, "pending");
          assert.equal(generated.time.sceneAge, run.age + Number(clock === "advance"));
          assert.deepEqual(requests, ["render_choice_prose"], "待选背景不提取结果属性");
          const payload = { patternIds: [], forceIds: [], participants: [], narrative: generated.scene.narrative,
            sceneAge: generated.time.sceneAge, createsDecision: true, eventFlow: generated.scene.flowSource };
          for (const invalid of [
            { ...payload, eventFlow: { ...payload.eventFlow!, outcome: "experience" } },
            { ...payload, eventFlow: { ...payload.eventFlow!, nodeId: "another-node" } },
            { ...payload, createsDecision: false, nextClock: "hold" as const }
          ]) {
            const draft = structuredClone(run);
            assert.throws(() => advanceWithDynamicNarrativeScene(draft, world, definition, invalid), /event_flow_scene_(source|phase)_invalid/);
            for (const key of ["age", "stats", "history", "items", "nextMilestoneChoice", "pendingActFinalization"] as const)
              assert.deepEqual(draft[key], run[key], "非法来源不得部分提交：" + key);
          }
          advanceWithDynamicNarrativeScene(run, world, definition, payload);
          if (generated.scene.choiceCheck) run.nextMilestoneChoice!.check = generated.scene.choiceCheck;
          assert.equal(run.pendingDynamicScene!.eventFlow!.outcome, "pending");
          assert.equal(run.pendingActFinalization, undefined);
          assert.equal(run.narrative.eventFlow!.completed.length, 0);
          assert.equal(run.narrative.confirmedEnding, undefined);
          const restored: typeof run = JSON.parse(JSON.stringify(run));
          restored.narrative = ensureNarrativeRunState(restored.narrative, true);
          assert.equal(restored.pendingDynamicScene!.eventFlow!.outcome, "pending");
          await finishPendingNarrativeActEvent(restored, world, definition, ctx, async () => {});
          assert.equal(restored.narrative.eventFlow!.completed.length, 0, "待选不能进入完成、库存或接续消费");
          const selected = mode === "check" ? "safe" : frontier ? "leave" : "mutual";
          const option = restored.nextMilestoneChoice!.options.find(option => option.id === selected)!;
          assert.ok(option);
          const roll = mode === "check" ? rollChoice(restored, "safe") : undefined;
          if (mode === "direct") selectDirectChoice(restored, selected);
          const execute = (state: typeof run) => runNarrativeAgentDecision({ run: state, world, narrativeWorld: definition,
            context: ctx, callId: "pending-result", decision: { decision: selected, label: option.label,
              description: option.description, attributePolicy: { ...dynamicSceneAttributePolicy(), minEffects: 0, maxEffects: 2 } } });
          const first = await execute(restored);
          const resumed: typeof run = JSON.parse(JSON.stringify(restored));
          const reused = await execute(resumed);
          assert.deepEqual(reused.outcome, JSON.parse(JSON.stringify(first.outcome)));
          assert.equal(requests.filter(name => name === "render_decision_outcome").length, 1);
          assert.deepEqual(resumed.choiceExecution!.roll, roll);
          const options = { narrative: reused.outcome.narrative, narrativeOutcome: { effects: reused.outcome.effects },
            narrativeWorld: definition, deferCompletion: true };
          const commit = () => mode === "direct" ? applyDirectNarrativeDecision(resumed, world, selected, options)
            : applyMilestoneDecisionAndAdvance(resumed, world, difficulty, "safe", options);
          const committed = commit(), historyLength = resumed.history.length;
          assert.deepEqual(commit().decisionEvent, committed.decisionEvent);
          assert.equal(resumed.history.length, historyLength);
          completeMilestoneDecision(resumed, committed.decisionEvent, committed.sourceEventId, [], { narrativeWorld: definition });
          const expected = mode === "direct" ? "decision:" + selected : "safe:" + (roll!.success ? "success" : "failure");
          assert.equal(resumed.pendingActFinalization!.eventFlow!.outcome, expected);
          commitNarrativeEpisode(resumed, { callId: "pending-result", sourceEventId: committed.sourceEventId,
            turnKind: "scene", age: resumed.age, actId: act.id });
          await finishPendingNarrativeActEvent(resumed, world, definition, ctx, async () => {});
          const finalState = JSON.stringify({ items: resumed.items, completed: resumed.narrative.eventFlow!.completed,
            age: resumed.age, stats: resumed.stats, history: resumed.history });
          await finishPendingNarrativeActEvent(resumed, world, definition, ctx, async () => {});
          assert.equal(JSON.stringify({ items: resumed.items, completed: resumed.narrative.eventFlow!.completed,
            age: resumed.age, stats: resumed.stats, history: resumed.history }), finalState);
          assert.equal(resumed.narrative.eventFlow!.completed.length, 1);
          assert.equal(resumed.narrative.eventFlow!.completed[0].outcome, expected);
          assert.equal(resumed.nextMilestoneChoice, undefined);
          assert.equal(resumed.pendingActFinalization, undefined);
          assert.equal(resumed.narrative.sceneClock.mode, "hold");
        });
});

test("待选背景不读取固定奖励或终局，跨年仍执行年度低体魄风险", async t => {
  for (const kind of ["choice", "decision"] as const) for (const advance of [false, true])
    await t.test(`${kind}:${advance}`, async () => {
      const { run, definition, act } = await fixture(1, "legacy-invitation", "ancient.jianghu-master", true);
      const group = run.storyPackSnapshot!.eventFlow!.groups.find(group => group.actIds.includes(act.id) && group.events.some(event => event.kind === kind))!;
      const eventIndex = group.events.findIndex(event => event.kind === kind), event = group.events[eventIndex];
      run.narrative.eventFlow!.flowId = group.id; run.narrative.eventFlow!.eventIndex = eventIndex;
      const source = { flowId: group.id, eventIndex, nodeId: event.id, outcome: "pending" };
      assert.equal(eventFlowAttributeRewards(run, source), undefined);
      assert.equal(eventFlowEnding(run, source), undefined);
      run.stats.physique = 0; run.stats.family = 0;
      definition.progression!.survival!.graceYears = 1;
      for (const stage of definition.progression!.survival!.stages) { stage.baseCrisisRisk = 1; stage.maxCrisisRisk = 1; }
      advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
        narrative: "你正面对眼前取舍，行动尚未作答。", createsDecision: true,
        sceneAge: run.age + Number(advance), eventFlow: source });
      assert.equal(Boolean(run.survivalCrisis), advance);
      assert.ok(run.nextMilestoneChoice);
      assert.equal(run.pendingActFinalization, undefined);
    });
});

test("普通和处置单元的确定终局先于年度求生，未配置终局时仍保留年度求生", async t => {
  for (const kind of ["life", "scene", "settlement"] as const) for (const terminal of [false, true])
    await t.test(`${kind}:${terminal}`, async t => {
      const { run, definition, act } = await fixture(kind === "settlement" ? 1 : 0, undefined, "ancient.sovereign-rise", true);
      const group = run.storyPackSnapshot!.eventFlow!.groups.find(group => group.actIds.includes(act.id) && group.events.some(event => event.kind === kind))!;
      const index = group.events.findIndex(event => event.kind === kind), event = group.events[index];
      run.narrative.eventFlow!.flowId = group.id; run.narrative.eventFlow!.eventIndex = index;
      const result = event.kind === "settlement" ? event.rules[0] : event.kind === "life" || event.kind === "scene" ? event.outcome : undefined;
      assert.ok(result);
      if (terminal) {
        result.ending = { polarity: "bad", lifeStatus: "dead", deathCause: "乱军中战死" };
        delete result.nextFlowIds; delete result.nextEventIds;
      }
      run.stats.physique = 0; run.stats.family = 0;
      const survival = definition.progression!.survival!; survival.graceYears = 1;
      for (const stage of survival.stages) { stage.baseCrisisRisk = 1; stage.maxCrisisRisk = 1; }
      advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
        narrative: terminal ? "你在乱军中战死。" : "你经历这一年的行动。", nextClock: "hold", attributeOutcome: { effects: [] },
        sceneAge: run.age + 1, eventFlow: { flowId: group.id, eventIndex: index, nodeId: event.id,
          outcome: event.kind === "settlement" ? "settlement:" + event.rules[0].id : "experience" } });
      assert.equal(Boolean(run.survivalCrisis), !terminal);
      if (terminal) {
        t.mock.method(OpenAI.Chat.Completions.prototype, "create", async () => { assert.fail("确定战死不能观察复判"); });
        await finishPendingNarrativeActEvent(run, world, definition, context, async () => {});
        assert.equal(run.narrative.confirmedEnding!.lifeStatus, "dead");
        assert.equal(applyDirectedClosureRequest(run, "finish", definition), "finished");
      }
    });
});

test("求生失败归入统一确定终局；求生成功保持原事件待收尾", async () => {
  const { resolveSurvivalCrisis } = await import("../engine.js");
  for (const recovered of [false, true]) {
    const { run, definition, act } = await fixture(0, "base-established", "ancient.sovereign-rise", true);
    advanceWithDynamicNarrativeScene(run, world, definition, { patternIds: [], forceIds: [], participants: [],
      narrative: "你在守寨中重伤，驻地仍在。", nextClock: "hold", attributeOutcome: { effects: [] } });
    const source = run.pendingActFinalization!.sourceEventId;
    run.stats.intelligence = recovered ? 100 : 0;
    definition.progression!.survival!.recovery.successRateByTier.low = 0;
    run.survivalCrisis = { id: "rescue", age: run.age, stageId: "youth", stageLabel: "青年", lowPhysiqueMax: 5,
      lowPhysiqueYears: 3, triggerRisk: 1, cause: "守寨重伤", source: "choice" };
    assert.equal(resolveSurvivalCrisis(run, definition, "self_rescue").recovered, recovered);
    if (recovered) {
      assert.equal(run.narrative.confirmedEnding, undefined); assert.equal(run.ended, false);
      assert.equal(run.pendingActFinalization!.sourceEventId, source);
    } else {
      assert.equal(run.narrative.confirmedEnding!.actId, act.id);
      assert.equal(run.narrative.confirmedEnding!.sourceEventId, source);
      assert.equal(run.narrative.confirmedEnding!.lifeStatus, "dead");
      assert.equal(run.narrative.lastActObservation, undefined);
      assert.equal(run.narrative.sceneClock.mode, "hold");
      assert.equal(run.story.closureState, "finished"); assert.equal(run.ended, true);
    }
  }
});

async function filledAuthoringTemplates() {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const templates = path.join(root, "skills/if-story-authoring/assets/templates");
  const read = async (file: string) => JSON.parse(await fs.readFile(path.join(templates, file), "utf8"));
  const worldId = "authoring-fixture", packId = worldId + ".route";
  const tokens = { __WORLD_ID__: worldId, __ROUTE_ID__: "route", __FORCE_ID__: "local", __CARD_ID__: "rules" };
  const fillIds = (value: unknown) => JSON.parse(Object.entries(tokens)
    .reduce((text, [key, replacement]) => text.replaceAll(key, replacement), JSON.stringify(value)));
  const worlds = fillIds(await read("world.example.json"));
  Object.assign(worlds[0], { name: "创作合同校验", intro: "仅供模板加载检查。", yearlyEventHints: ["亲友往来"] });
  for (const stage of worlds[0].ageThresholds) stage.label = stage.id;
  const world = fillIds(await read("story.example.json"));
  world.storyBible = "用于校验共同背景字段。";
  for (const stat of ["intelligence", "charisma", "family", "fortune", "physique"]) world.progression.lifeGrowthActions[stat] = [stat + "的校验行动"];
  world.worldCore = { identity: "共同社会。", powerStructure: "各方有各自权责。", everydayLife: "居民维持日常生计。" };
  Object.assign(world.socialForces[0], { label: "地方社会", summary: "共同生活的居民。", methods: ["协作"] });
  for (const blueprint of world.endingBlueprints) Object.assign(blueprint, {
    title: blueprint.polarity, premise: "共同背景。", finalConflict: "人生回顾。",
    payoffFocus: "实际结果。", epilogueFocus: "实际归宿。"
  });
  const cards = fillIds(await read("world-cards.example.json"));
  Object.assign(cards.cards[0], { title: "共同规则", kind: "world_rule", content: "职责依据已经成立的安排。" });
  cards.cards.push({ ...cards.cards[0], id: worldId + ".practice", title: "协作方法", kind: "practice", content: "参与者共同协作。" });
  const pack = fillIds(await read("story-pack.example.json"));
  Object.assign(pack, { name: "合同校验路线", tagline: "检查文件交接。", summary: "只验证格式与引用。",
    centralConflict: "共同处境中的利益冲突。", entryLens: "出生于地方社会。", worldCardRefs: [cards.cards[0].id] });
  for (const [index, act] of pack.acts.entries()) Object.assign(act, {
    label: "阶段" + (index + 1), objective: "经历本阶段变化。", payoffMeaning: "本阶段结果已经成立。",
    entryRequirements: { physique: index + 1 }
  });
  pack.acts[2].endingDirections = { normal: ["已经历后半生并有归宿。"] };
  const flow = fillIds(await read("event-flow.example.json"));
  flow.roles = [{ id: "companion", kind: "character", identity: "同行者" },
    { id: "token-role", kind: "item", identity: "协作信物" }];
  flow.items = [{ id: "token", roleId: "token-role", description: "协作信物。" }];
  const kinds = ["scene", "life", "choice", "decision", "settlement"] as const;
  const units = [];
  for (const kind of kinds) {
    const unit = await read("units/" + kind + ".json");
    Object.assign(unit, { id: kind, entry: "前一段已经完成。", situation: "",
      actions: "主角与{{companion}}共同处理眼前的事情。", worldCardRefs: [worldId + ".practice"] });
    if (kind === "scene" || kind === "life") unit.outcome = { result: "共同事情已经有了结果。", nextEventIds: [kind === "scene" ? "life" : "choice"] };
    if (kind === "choice") {
      Object.assign(unit, { question: "采取什么办法？", stakes: "同行者与可用资源。", check: { stat: "physique", difficulty: 12 } });
      for (const option of unit.options) Object.assign(option, { label: option.id, action: "按这项办法行动。",
        success: { result: "行动完成并取得成果。", nextEventIds: ["decision"] },
        failure: { result: "行动失败并损失资源。", nextEventIds: ["decision"] } });
    }
    if (kind === "decision") {
      Object.assign(unit, { question: "如何选择合作关系？", stakes: "之后的合作方式。" });
      for (const [index, option] of unit.options.entries()) Object.assign(option, {
        id: "option-" + index, label: "关系" + index, action: "选择这项关系。",
        outcome: { result: "这项关系已经成立。", nextEventIds: ["settlement"] }
      });
    }
    if (kind === "settlement") unit.rules = [{ ...unit.rules[0], id: "applied",
      condition: "关系已经成立。", situation: "对应职责开始生效。", disposition: "各方开始承担职责。",
      grantItems: ["token"], endsFlow: true, nextFlowIds: [], observationScope: "act" }];
    if (kind === "settlement") delete unit.rules[0].nextEventIds;
    units.push(unit);
  }
  const groupTemplate = fillIds(await read("event-group.example.json"));
  for (const [index, act] of pack.acts.entries()) {
    const group = { ...structuredClone(groupTemplate), id: "group-" + index, actIds: [act.id],
      narrativeRole: "本阶段发展", label: "阶段经历", entry: "进入本阶段。",
      assetRoles: ["companion", "token-role"], events: index === 0 ? units : [] };
    if (index > 0) {
      const unit = await read("units/" + (index === 1 ? "life" : "scene") + ".json");
      Object.assign(unit, { id: "later-" + index, entry: "进入后续经历。", actions: "主角与{{companion}}共同生活。",
        outcome: { result: "本阶段生活已有结果。", endsFlow: true, nextFlowIds: [], observationScope: index === 2 ? "run" : "act" } });
      group.events.push(unit);
    }
    flow.groups.push(group);
    flow.actEntries[act.id] = [group.id];
  }
  return { root, worldId, packId, worlds, world, cards, pack, flow, read, fillIds };
}

test("空白模板填稿后经真实目录加载，支持独立世界、IF依赖及组片段合并", async () => {
  const { root, worldId, packId, worlds, world, cards, pack, flow, read, fillIds } = await filledAuthoringTemplates();
  const bundle = await readContentBundle();
  contentBundleSchema.parse({ ...bundle, worlds: [...bundle.worlds, ...worlds] });
  const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "if-contract-"));
  const write = async (relative: string, value: unknown) => {
    const target = path.join(sandbox, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, JSON.stringify(value));
  };
  try {
    await write("data/worlds/" + worldId + ".json", worlds);
    await write("data/narratives/" + worldId + ".story.json", world);
    await write("data/narratives/world-cards/" + worldId + "/rules.json", cards);
    const content = pathToFileURL(path.join(root, "apps/backend/src/content.ts")).href;
    const packs = pathToFileURL(path.join(root, "apps/backend/src/story-packs.ts")).href;
    const execute = (hasPack: boolean) => {
      const code = "import {loadNarrativeWorldDefinition} from " + JSON.stringify(content) + ";"
        + "import {loadNarrativeStoryPack} from " + JSON.stringify(packs) + ";"
        + "const w=await loadNarrativeWorldDefinition(" + JSON.stringify(worldId) + ");if(!w)throw Error('world_not_loaded');"
        + "const p=await loadNarrativeStoryPack(w," + JSON.stringify(packId) + ");"
        + (hasPack ? "if(p?.eventFlow?.protocolVersion!==3)throw Error('flow_not_loaded');" : "if(p)throw Error('unexpected_pack');")
        + "console.log(JSON.stringify({cards:w.worldCards.map(c=>c.id),groups:p?.eventFlow?.groups}));";
      return promisify(execFile)(process.execPath, ["--import",
        pathToFileURL(path.join(root, "node_modules/tsx/dist/loader.mjs")).href, "--input-type=module", "-e", code],
        { cwd: sandbox, timeout: 30000 });
    };
    // A world/card deliverable is loadable before any IF is added.
    const worldOnly = JSON.parse((await execute(false)).stdout);
    assert.deepEqual(worldOnly.cards.sort(), cards.cards.map((card: { id: string }) => card.id).sort());
    await write("data/narratives/story-packs/" + worldId + "/route.json", pack);
    await write("data/narratives/event-flows/" + packId + ".json", flow);
    const loaded = JSON.parse((await execute(true)).stdout);
    assert.deepEqual(loaded.groups, flow.groups);
    assert.deepEqual(new Set(loaded.groups.flatMap((group: { events: Array<{ kind: string }> }) =>
      group.events.map(event => event.kind))), new Set(["life", "scene", "choice", "decision", "settlement"]));

    const originalGroups = structuredClone(flow.groups);
    const fragment = fillIds(await read("event-group.example.json"));
    const event = await read("units/scene.json");
    Object.assign(event, { id: "extra-event", entry: "进入补充事件。", actions: "主角同{{companion}}协作。",
      outcome: { result: "协作完成。", endsFlow: true, nextFlowIds: ["group-1"] } });
    Object.assign(fragment, { id: "extra-group", actIds: [pack.acts[1].id], narrativeRole: "辅助经历",
      label: "补充经历", entry: "本阶段已开始。", events: [event], assetRoles: ["companion"] });
    flow.groups.push(fragment);
    flow.actEntries[pack.acts[1].id] = [fragment.id];
    assert.doesNotMatch(JSON.stringify({ worlds, world, cards, pack, flow }), /__[A-Z0-9_]+__/);
    await write("data/narratives/event-flows/" + packId + ".json", flow);
    const updated = JSON.parse((await execute(true)).stdout);
    assert.deepEqual(updated.groups.slice(0, originalGroups.length), originalGroups);
    assert.deepEqual(updated.groups.at(-1), fragment);
  } finally { await fs.rm(sandbox, { recursive: true, force: true }); }
});

test("填稿后的可选能力与按幕结局通过实际合同校验，错误引用和终局组合被拒绝", async () => {
  const { world, cards, pack, flow } = await filledAuthoringTemplates();
  const choice = flow.groups[0].events.find((event: { kind: string }) => event.kind === "choice");
  const decision = flow.groups[0].events.find((event: { kind: string }) => event.kind === "decision");
  choice.lifeBefore = { minYears: 2, maxYears: 4, purpose: "daily" };
  choice.options[0].success.attributeRewards = { physique: 2 };
  choice.options[0].failure.consumeItems = ["token"];
  decision.options.push({ id: "conditional", label: "另一种合作", action: "依已有能力选择合作。",
    visibleWhen: { minStats: { intelligence: 24, fortune: 16 } },
    outcome: { result: "合作已经成立。", attributeRewards: { intelligence: 30 }, nextEventIds: ["settlement"] } });
  const last = flow.groups[2].events[0].outcome;
  delete last.nextFlowIds;
  delete last.observationScope;
  last.ending = { polarity: "normal", lifeStatus: "alive" };
  const input = { ...pack, eventFlow: flow };
  const sourceWorld = { ...world, worldCards: cards.cards };
  assert.equal(validateNarrativeStoryPack(input, sourceWorld).eventFlow!.protocolVersion, 3);
  const reject = (change: (value: typeof input) => void, message: RegExp) => {
    const invalid = structuredClone(input);
    change(invalid);
    assert.throws(() => validateNarrativeStoryPack(invalid, sourceWorld), message);
  };
  reject(value => { value.acts[2].endingDirections = undefined; }, /story_pack_final_ending_missing/);
  reject(value => { value.acts[2].endingDirections.normal = []; }, /story_pack_ending_invalid/);
  reject(value => { value.eventFlow.groups[2].events[0].outcome.nextFlowIds = []; }, /ending_has_continuation/);
  reject(value => { value.eventFlow.groups[2].events[0].outcome.ending.lifeStatus = "dead"; }, /ending_death_cause_invalid/);
  reject(value => { value.eventFlow.groups[0].events[0].worldCardRefs = ["unknown"]; }, /event_world_card_reference_invalid/);
  reject(value => { value.eventFlow.groups[0].events[0].outcome.nextEventIds = ["unknown"]; }, /continuation_invalid/);
  reject(value => { value.eventFlow.protocolVersion = 2; }, /protocol_capability_invalid/);

  const terminal = structuredClone(input);
  terminal.eventFlow.groups[2].events[0].outcome.ending = { polarity: "bad", lifeStatus: "dead", deathCause: "实际战死。" };
  assert.equal(validateNarrativeStoryPack(terminal, sourceWorld).eventFlow!.groups[2].events[0].kind, "scene");
  const legacy = (await filledAuthoringTemplates()).flow;
  legacy.protocolVersion = 2;
  assert.equal(validateNarrativeStoryPack({ ...pack, eventFlow: legacy }, sourceWorld).eventFlow!.protocolVersion, 2);
});
