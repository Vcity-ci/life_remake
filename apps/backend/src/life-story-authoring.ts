import type { NarrativeStagedLifeStoryPackDefinition, NarrativeWorldDefinition } from "@reroll/shared";
import { z } from "zod";
import { validateNarrativeStoryPack } from "./story-packs.js";

export const LIFE_STORY_AUTHORING_SYSTEM = `你是人生重开模拟器的IF卡创作助手。依据作者提供的世界背景、奇遇材料和最终目标，补齐一份由三段连续人生组成的IF卡。

世界背景提供共同环境与时代条件，奇遇材料提供可以遇见的人物、地点、器物、力量与特殊现象，最终目标决定这段人生的去向。

沿用作者已经填写的字段原文，补齐待补字段。将奇遇安排到适合的发展阶段；材料不足时，可以依据世界背景补充相容的具体事物。

按以下含义填写：

setting：本阶段可能遇见的事物。写清名称、鲜明性质及具体作用，让正文能够据此构思经历。

development：这一阶段的人生怎样发展。简短交代先后关系，连接此前处境与本阶段目标，留出具体经历的演绎空间。

goal：这一阶段已经达成的成果。前两阶段的目标承接人生发展，第三阶段使用作者最终目标的原文。

style：整条人生的叙事文风，简洁表达语言、节奏与题材气质。

name、tagline、summary：分别填写路线名称、简短介绍与整体梗概。

三个阶段应当连续发展，各自提供相应的奇遇、经历方向与阶段成果。特色事物写入setting，发展顺序写入development，达成结果写入goal。

调用指定工具提交完整内容。`;

type Act = NarrativeStagedLifeStoryPackDefinition["acts"][number];
export type LifeStoryDraft = Partial<Pick<NarrativeStagedLifeStoryPackDefinition, "name" | "tagline" | "summary" | "style">> & {
  acts?: Array<Partial<Act>>;
};
export interface LifeStoryAuthoringInput {
  id: string;
  revision: string;
  encounters?: string;
  finalGoal?: string;
  draft?: LifeStoryDraft;
}

const text = z.string().refine(value => Boolean(value.trim()), "nonempty_text_required");
const actSchema = z.object({ label: text, setting: text, development: text, goal: text }).strict();
export const lifeStoryContentSchema = z.object({
  name: text, tagline: text, summary: text, style: text,
  acts: z.array(actSchema).length(3)
}).strict();
export const lifeStoryAuthoringTool = {
  type: "function" as const,
  function: {
    name: "complete_life_story_pack",
    description: "提交补齐后的三幕人生IF内容。",
    parameters: {
      type: "object", additionalProperties: false,
      required: ["name", "tagline", "summary", "style", "acts"],
      properties: {
        ...Object.fromEntries(["name", "tagline", "summary", "style"].map(key => [key, { type: "string", minLength: 1 }])),
        acts: { type: "array", minItems: 3, maxItems: 3, items: {
          type: "object", additionalProperties: false, required: ["label", "setting", "development", "goal"],
          properties: Object.fromEntries(["label", "setting", "development", "goal"].map(key => [key, { type: "string", minLength: 1 }]))
        } }
      }
    }
  }
};

const rootKeys = ["name", "tagline", "summary", "style"] as const;
const actKeys = ["label", "setting", "development", "goal"] as const;
const filled = (value: unknown): value is string => typeof value === "string" && Boolean(value.trim());

export function prepareLifeStoryAuthoring(input: LifeStoryAuthoringInput, world: NarrativeWorldDefinition) {
  if (!filled(input.id) || !/^[a-z0-9.-]+$/.test(input.id) || !filled(input.revision) || !filled(world.storyBible)) {
    throw new Error("life_story_authoring_input_invalid");
  }
  const draft = structuredClone(input.draft ?? {});
  if (draft.acts && (draft.acts.length > 3 || draft.acts.some(act => !act || typeof act !== "object"))) {
    throw new Error("life_story_authoring_acts_invalid");
  }
  const existingGoal = draft.acts?.[2]?.goal;
  if (filled(input.finalGoal) && filled(existingGoal) && input.finalGoal !== existingGoal) {
    throw new Error("life_story_authoring_goal_conflict");
  }
  const finalGoal = filled(input.finalGoal) ? input.finalGoal : existingGoal;
  if (!filled(finalGoal)) throw new Error("life_story_authoring_goal_required");
  const acts: Array<Partial<Act>> = Array.from({ length: 3 }, (_, i) => ({ ...draft.acts?.[i], ...(i === 2 ? { goal: finalGoal } : {}) }));
  const base = {
    version: 5 as const, id: input.id, revision: input.revision, worldId: world.worldId,
    ...Object.fromEntries(rootKeys.filter(key => filled(draft[key])).map(key => [key, draft[key]])),
    acts: acts.map((act, i) => ({ ...Object.fromEntries(actKeys.filter(key => filled(act[key])).map(key => [key, act[key]])),
      id: filled(act.id) ? act.id : `${input.id}.act-${i + 1}` }))
  };
  const missing = rootKeys.filter(key => !filled(draft[key])).map(String);
  acts.forEach((act, i) => actKeys.forEach(key => { if (!filled(act[key])) missing.push(`acts[${i}].${key}`); }));
  // style is optional in a complete version5 IF. No model call is needed merely to add it.
  const existing = missing.every(key => key === "style")
    ? validateNarrativeStoryPack(base as NarrativeStagedLifeStoryPackDefinition, world, { lifeRestart: true }) : undefined;
  const authorText = {
    ...Object.fromEntries(rootKeys.filter(key => filled(draft[key])).map(key => [key, draft[key]])),
    acts: acts.map((act, i) => Object.fromEntries(actKeys.filter(key => filled(act[key]) && !(key === "goal" && i === 2)).map(key => [key, act[key]])))
  };
  const hasAuthorText = Object.keys(authorText).length > 1 || authorText.acts.some(act => Object.keys(act).length > 0);
  const userPrompt = [
    `【世界背景】\n${world.storyBible}`,
    `【作者提供的奇遇】\n${filled(input.encounters) ? input.encounters : "无"}`,
    `【最终目标】\n${finalGoal}`,
    `【已经填写的IF内容】\n${hasAuthorText ? JSON.stringify(authorText, null, 2) : "无"}`,
    `【待补字段】\n${existing ? "无" : missing.join("\n")}`
  ].join("\n\n");
  return { systemPrompt: LIFE_STORY_AUTHORING_SYSTEM, userPrompt, tool: lifeStoryAuthoringTool, existing,
    finish(raw: unknown): NarrativeStagedLifeStoryPackDefinition {
      if (existing) return structuredClone(existing);
      const generated = lifeStoryContentSchema.parse(raw);
      const result = {
        ...base,
        ...Object.fromEntries(rootKeys.map(key => [key, filled(draft[key]) ? draft[key] : generated[key]])),
        acts: base.acts.map((act, i) => ({ ...generated.acts[i], ...act }))
      } as NarrativeStagedLifeStoryPackDefinition;
      return validateNarrativeStoryPack(result, world, { lifeRestart: true });
    }
  };
}
