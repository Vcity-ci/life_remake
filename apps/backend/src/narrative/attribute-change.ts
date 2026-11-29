import type { NarrativeAttributePolicy, StatKey } from "@reroll/shared";

/** A writing choice, not an approved reward. Magnitude is settled separately. */
export interface NarrativeAttributeChange { stat: StatKey; direction: "up" | "down" }

const stats: StatKey[] = ["intelligence", "charisma", "family", "fortune", "physique"];

export const attributeStoryDuty = "依据当前场景、主角当前的处境，构思本次故事怎样发展，选择一项将增加或减少的属性。把这项变化作为组织故事的依据，写出主角的有效行动和事情的发展，以及这段经历带来的具体变化。本单元给定的剧情事实与结果继续有效。";
export const attributeDailyDuty = "按给定行动，用一两句短句交代本段生活。依据实际积累或损耗，决定给定属性增加、减少或没有变化；平淡年份可以平淡地过去。";

export function attributeChangeSchema(required: boolean): Record<string, unknown> {
  const change = { type: "object", additionalProperties: false, required: ["stat", "direction"],
    properties: { stat: { type: "string", enum: stats }, direction: { type: "string", enum: ["up", "down"] } } };
  return { ...(required ? change : { anyOf: [change, { type: "null" }] }),
    description: "本段故事据此组织的属性变化，只提交属性和增减方向；幅度由后续结算请求确定。" };
}

export function validAttributeChange(value: unknown, required: boolean, dailyStat?: StatKey): value is NarrativeAttributeChange | null {
  if (value === null) return !required;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const change = value as Record<string, unknown>;
  return Object.keys(change).length === 2 && stats.includes(change.stat as StatKey) &&
    (!dailyStat || change.stat === dailyStat) && (change.direction === "up" || change.direction === "down");
}

/** The extractor chooses magnitude, while the writer's stat and direction stay fixed. */
export function attributeChangePolicy(base: NarrativeAttributePolicy, change: NarrativeAttributeChange | null): NarrativeAttributePolicy {
  const { requirePositive: _positive, forbidNegativeStats: _negative, ...policy } = base;
  return { ...policy, allowedStats: change ? [change.stat] : base.allowedStats,
    allowedDirections: change ? [change.direction] : base.allowedDirections,
    minEffects: change ? 1 : 0, maxEffects: change ? 1 : 0 };
}

/** Select a fixed writing duty from the actual exposed tools, not an IF identifier. */
export function attributeWritingDuty(tools: Record<string, unknown>[], lifePurpose?: "daily" | "aftermath"): string | undefined {
  const definitions = tools.map(tool => tool.function as { name: string; parameters: { properties: Record<string, any> } });
  const writer = definitions.find(tool => tool.parameters.properties.attributeChange);
  if (!writer) return undefined;
  if (definitions.some(tool => tool.name === "render_choice_prose")) return "写非抉择故事时：" + attributeStoryDuty + "需要玩家决定时，写清当前处境并停在作答前。";
  if (writer.name === "render_background_prose") return lifePurpose === "aftermath"
    ? (writer.parameters.properties.attributeChange.type === "object" ? attributeStoryDuty : "写出本段新变化怎样进入主角的生活；本段没有实际属性变化时可以不选。")
    : attributeDailyDuty;
  return attributeStoryDuty;
}
