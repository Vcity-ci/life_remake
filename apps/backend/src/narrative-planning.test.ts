import assert from "node:assert/strict";
import { hostingFixture } from "./narrative/hosting-fixture.js";
import test from "node:test";
import { createDefaultGameplayTuning, type WorldConfig, type DifficultyConfig } from "@reroll/shared";
import { narrativeTurnPlanTools, narrativeTurnPlanningPrompt, prepareNarrativeOutcomeRequest } from "./ai.js";
import { loadNarrativeWorldDefinition } from "./content.js";
import { createRun } from "./engine.js";
import { loadNarrativeStoryPack } from "./narrative/legacy-story-fixture.js";
import { resolveNarrativeExperience } from "./narrative-experience.js";
import { buildNarrativePromptPlan, ensureNarrativeActRuntime } from "./narrative.js";
import { composeNarrativeContext } from "./narrative/context/orchestrator.js";
import { commitNarrativeActOutline, parseNarrativeActWorldCard } from "./narrative/act-outline.js";
import type { NarrativeTurnEnvelope } from "./narrative/turn.js";
function envelope(): NarrativeTurnEnvelope {
  return { callId: "recall", source: "scene", worldId: "ancient", currentAge: 20, sceneAge: 21,
    backgroundAgeRange: { fromAge: 21, toAge: 21 }, act: { id: "act.one", label: "守边", prompt: "守边" },
    capabilities: ["scene", "choice"], clock: { mode: "advance", sameAgeTurnCount: 0, maxSameAgeTurns: 3 } };
}
test("幕初准备世界卡，已准备的幕内交接不再开放停用召回工具", () => {
  const first = narrativeTurnPlanTools(envelope())[0].function as any;
  assert.equal(first.name, "plan_act_world_card"); assert.deepEqual(first.parameters.required, ["situation", "actors", "locations", "pressures", "stakes", "worldRuleRefs"]);
  const card = parseNarrativeActWorldCard(hostingFixture("边疆敌情"), "act.one", { objective: "守边", closureMeaning: "危机落定" });
  const input = { ...envelope(), actOutline: card };
  assert.deepEqual(narrativeTurnPlanTools(input), []);
  assert.equal(narrativeTurnPlanningPrompt(input), "");
});
test("幕初输入作者场景，输出仍只承担背景与身份准备", () => {
  const input = { ...envelope(), eventFlowPreparation: {
    eventGroups: [{ id: "act.scene", label: "守关", entry: "抵达边镇", events: [
      { id: "hold-gate", kind: "scene" as const, entry: "守军面临进逼", situation: "", actions: "沿关墙巡察，安排守御。" }
    ] }],
    roles: [{ id: "role.a", kind: "character" as const, identity: "边将" }],
    existingBindings: {},
    initialCharacterIds: ["role.a"],
    namingRoleIds: ["role.a"],
    originRoleIds: [],
    locationReferences: [{ roleId: "role.fort", name: "白石关", identity: "军堡" }]
  } };
  const tool = narrativeTurnPlanTools(input)[0].function as any;
  assert.deepEqual(tool.parameters.required,
    ["situation", "forces", "locations", "pressures", "flowBindings", "characterInitialStates", "introductions"]);
  assert.ok(!("eventFlows" in tool.parameters.properties));
  const prompt = narrativeTurnPlanningPrompt(input);
  assert.ok(prompt.includes("本幕角色身份目录"));
  assert.ok(prompt.includes("本幕事件素材（待展开的作者场景，入口为适用条件）"));
  assert.ok(prompt.includes("沿关墙巡察，安排守御。"));
  assert.ok(!("eventGroups" in tool.parameters.properties));
});
test("三个题材按职责供应同一幕卡，召回不带收束判据和逐拍任务", async (t) => {
  for (const [worldId, packId] of [["ancient", "ancient.frontier-commander"], ["fantasy", "fantasy.sect-ascendant"], ["modern", "modern.career-maker"]]) await t.test(worldId, async () => {
    const base = (await loadNarrativeWorldDefinition(worldId))!, pack = (await loadNarrativeStoryPack(base, packId))!;
    const definition = resolveNarrativeExperience(base, pack);
    const world: WorldConfig = { id: worldId, name: worldId, intro: "测试", milestoneAges: [], endAgeRange: { min: 90, max: 90 }, yearlyEventHints: [] };
    const difficulty: DifficultyConfig = { id: "test", name: "测试", yearlyVolatility: 0, growthBias: 0, riskRewardMultiplier: 1, failurePenaltyMultiplier: 1, description: "测试" };
    const tuning = createDefaultGameplayTuning(); tuning.bootstrap.selectedCardMin = 0;
    const run = createRun({ world, difficulty, cards: [], tuning, narrativeEnabled: true, storyPack: pack }, { clientId: "planning", worldId, storyPackId: packId, difficultyId: "test", personaPrompt: "测试人物", talentPointTotal: 25, stats: { intelligence: 5, charisma: 5, family: 5, fortune: 5, physique: 5 }, selectedCardIds: [] });
    run.narrative = ensureNarrativeActRuntime(run.narrative, definition, run.age);
    const act = definition.mainlineActs![0], card = parseNarrativeActWorldCard(hostingFixture("本局唯一具体背景"), act.id, { objective: pack.acts[0].objective, closureMeaning: pack.acts[0].payoffMeaning });
    commitNarrativeActOutline(run.narrative, card);
    for (const task of ["planning", "rendering", "decision", "observation"] as const) {
      const plan = buildNarrativePromptPlan(run, definition, null, task)!;
      const result = composeNarrativeContext({ plan, task, planningPurpose: task === "planning" ? "execute" : undefined, taskPrompt: "本轮输入" });
      assert.equal(result.renderedContext.split(card.situation).length - 1, 1, task);
      assert.equal(result.renderedContext.includes(card.closureMeaning), task === "observation", task);
    }
    assert.doesNotMatch(narrativeTurnPlanningPrompt({ ...envelope(), act, actOutline: card }), /beatChange|clockRequest|locationDirective|progressGap|下一拍/);
  });
});

test("幕初只供应唯一 IF 矛盾与当前幕目标，旧字段及未来幕不经恢复或公共组装回流", async (t) => {
  for (const packId of ["ancient.frontier-commander", "ancient.sovereign-rise"]) await t.test(packId, async () => {
    const base = (await loadNarrativeWorldDefinition("ancient"))!, pack = (await loadNarrativeStoryPack(base, packId))!;
    assert.ok(pack.eventFlow);
    pack.centralConflict = "唯一的全局主要矛盾";
    pack.acts.forEach((act, index) => { act.objective = `第${index + 1}幕独有的发展方向`; act.payoffMeaning = `第${index + 1}幕独有的收束标准`; });
    // Old snapshot keys may still exist on disk, but are never a prompt source.
    Object.assign(pack, { routePromise: "旧路线承诺不得供应", protagonistTrajectory: "旧成长路线不得供应" });
    Object.assign(pack.acts[0], { adventureSeeds: [{ crisis: "旧冒险不得供应" }] });
    const definition = resolveNarrativeExperience(base, pack);
    const world: WorldConfig = { id: "ancient", name: "古代", intro: "测试", milestoneAges: [], endAgeRange: { min: 90, max: 90 }, yearlyEventHints: [] };
    const difficulty: DifficultyConfig = { id: "test", name: "测试", yearlyVolatility: 0, growthBias: 0, riskRewardMultiplier: 1, failurePenaltyMultiplier: 1, description: "测试" };
    const tuning = createDefaultGameplayTuning(); tuning.bootstrap.selectedCardMin = 0;
    const run = createRun({ world, difficulty, cards: [], tuning, narrativeEnabled: true, storyPack: pack }, { clientId: "seed-supply", worldId: world.id, storyPackId: pack.id, difficultyId: difficulty.id, personaPrompt: "乡里出生", talentPointTotal: 25, stats: { intelligence: 5, charisma: 5, family: 5, fortune: 5, physique: 5 }, selectedCardIds: [] });
    run.narrative = ensureNarrativeActRuntime(run.narrative, definition, run.age);
    const act = definition.mainlineActs![0], input = { ...envelope(), act, currentAge: run.age };
    const plan = buildNarrativePromptPlan(run, definition, null, "planning")!;
    const request = prepareNarrativeOutcomeRequest(run, world, { apiKey: "mock-only", promptPack: {}, narrativePlan: plan,
      providerConfig: { provider: "openai-compatible", baseUrl: "https://example.invalid", model: "mock", apiPath: "/chat/completions", temperature: .7, maxTokens: 2000, timeoutMs: 1000 } },
      narrativeTurnPlanTools(input), narrativeTurnPlanningPrompt(input, plan), { task: "planning", planningPurpose: "initial" });
    const messages = request.history.map(entry => entry.content).join("\n");
    assert.equal(messages.split(pack.centralConflict).length - 1, 1, "最终幕初消息只供应一份全局矛盾");
    assert.equal(messages.split(act.objective!).length - 1, 1, "只供应当前幕目标一次");
    const firstContext = request.history.find(entry => entry.role === "user")!.content;
    assert.ok(firstContext.includes(pack.centralConflict), "IF 主链位于历史之前的稳定材料");
    assert.ok(!narrativeTurnPlanningPrompt(input, plan).includes("当前年龄"));
    assert.equal(plan.protagonist?.currentState, "");
    const previousSystem = request.conversation.headCore;
    const previousTools = structuredClone(request.tools);
    run.age += 8; run.stats.physique += 5;
    const changedPlan = buildNarrativePromptPlan(run, definition, null, "planning")!;
    const changed = prepareNarrativeOutcomeRequest(run, world, { apiKey: "mock-only", promptPack: {}, narrativePlan: changedPlan,
      providerConfig: { provider: "openai-compatible", baseUrl: "https://example.invalid", model: "mock", apiPath: "/chat/completions", temperature: .7, maxTokens: 2000, timeoutMs: 1000 } },
      narrativeTurnPlanTools(input), narrativeTurnPlanningPrompt(input, changedPlan), { task: "planning", planningPurpose: "initial" });
    assert.equal(changed.conversation.headCore, previousSystem);
    assert.deepEqual(changed.tools, previousTools);
    assert.equal(changed.history.find(entry => entry.role === "user")!.content, firstContext);
    for (const absent of ["旧路线承诺不得供应", "旧成长路线不得供应", "旧冒险不得供应", pack.acts[1].objective, pack.acts[2].objective, pack.acts[0].payoffMeaning]) {
      assert.ok(!messages.includes(absent), absent);
      assert.ok(!request.conversation.headCore.includes(absent), absent);
      assert.ok(!JSON.stringify(request.tools).includes(absent), absent);
    }
    assert.ok(!request.conversation.headCore.includes(pack.centralConflict));
    assert.ok(!JSON.stringify(request.tools).includes(act.objective!));
    const card = parseNarrativeActWorldCard(hostingFixture("已选定的整幕局势"), act.id, { objective: pack.acts[0].objective, closureMeaning: pack.acts[0].payoffMeaning });
    commitNarrativeActOutline(run.narrative, card);
    for (const task of ["planning", "rendering", "decision"] as const) {
      const later = composeNarrativeContext({ task, planningPurpose: task === "planning" ? "execute" : undefined,
        plan: buildNarrativePromptPlan(run, definition, null, task), taskPrompt: "继续当前任务" }).renderedContext;
      assert.ok(!later.includes(pack.centralConflict), task + " 不再追加 IF 全局主链");
      assert.equal(later.split(card.situation).length - 1, 1);
    }
  });
});
