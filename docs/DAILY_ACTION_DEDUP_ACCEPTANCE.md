# 普通日常候选去重：实现与验证

日期：2026-11-22。范围：本轮三个目标中的通用抽取与提交交接；故事部分已按作者反馈重新进行[剧情内容与戏份审计](STORY_PACING_REVIEW.md)，上一版逐处改日常的提案停止作为落地依据。

## 已实现

- 维持原成长属性选择，先按既有最大缺口／无缺口种子抽取确定属性。
- 对该属性的配置候选去除首尾空白与重复值。多候选时排除最近一次已提交的普通日常行动，再使用原种子与已提交进度、年龄区间抽取。
- `NarrativeRunState.lastDailyLifeAction` 只保存最近行动、属性及实际来源ID。普通日常完成正文、结算和时间截断后，经现有 episode 提交入口更新；纯生成、失败、后日谈及组内单元不消费。
- 相同来源重复提交不回退最近行动。跨幕、JSON保存恢复及历史窗口裁剪后仍保留该值。不向模型发送此记录。
- 多候选保障相邻普通日常的行动不同，不等于保障正文不复写同一感悟或行为；后者仍须故事与实际输出验收。
- 现代、玄幻的单候选仍可重复，未扩写两世界素材；古代五属性均为多候选，按五项全部连续不重复验收。

## 验证结果

`npm test -w @reroll/backend`：462项通过，0失败。

覆盖古代五属性连续抽取、候选重复字符串、现代／玄幻单候选、未提交重试、事务失败、同来源重试、跨幕读档、截短后的实际提交、后日谈／事件不消费、超出历史保留窗口，以及 chat/completions、responses 两种 provider 的真实日常正文与属性请求。请求中保持一个行动，内部去重来源不泄露到正文材料，固定system及工具保持一致。

`npm run build:shared`、`npm run build:backend`、`npm run build:frontend`：均通过。

按作者随后要求，已在不落实待审剧情改稿的前提下单独完成双线新局：边境60岁、逐鹿83岁，均正常结束。20段、26段普通日常的候选连续重复均为0；正文仍有意象复写与后日谈抢写成果。详见[实际试跑与审读记录](../storage/verification-daily-dedup-20261122-review.md)。这只验收当前去重机制与表现，不视为尚待确认的整幕编排已经通过。

## 本轮文件

- `packages/shared/src/index.ts`：内部最近日常行动字段。
- `apps/backend/src/narrative/life.ts`：多候选排除与恢复规范化。
- `apps/backend/src/narrative/commit.ts`：只随新提交更新。
- `apps/backend/src/narrative.ts`：保存恢复消费。
- `apps/backend/src/index.ts`：将实际生成行动接入最终背景提交。
- `apps/backend/src/narrative/event-flow.test.ts`：抽取、提交与双provider验证。

其余已有未提交改动均保留。本轮未修改IF、事件素材、观察判据、人物同步、属性收益或时间协议；未清洗玩家存档。
