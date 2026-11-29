# 项目文档

公开仓库保留使用、配置、架构和内容创作所需文档。作者草稿、分支审读、历史试点、审计和模型验收记录保留在本地，由 `.gitignore` 排除。

## 使用与维护

| 文档 | 内容 |
| --- | --- |
| [轻量三幕人生版本27](LIFE_RESTART.md) | 三段发展与目标、幕间概述、连续回合、通关继续、结算及展示同步 |
| [使用流程](USAGE_FLOW.md) | 开局、准备、选择、存档与结局 |
| [配置指南](CONFIG_GUIDE.md) | 模型服务、世界配置、存档与生效范围 |
| [架构与运行链路](ARCHITECTURE.md) | 身世、幕初、事件提交、收束、接组与历史供应 |
| [事件组实现](EVENT_FLOW_IMPLEMENTATION.md) | 事件协议、直接选择、检定、结果及接续 |
| [世界资料与幕间背景](NARRATIVE_WORLD_CARD_DESIGN.md) | 世界、IF、事件材料与人物状态的分工 |
| [仓库文件管理](REPOSITORY_HYGIENE.md) | 忽略规则、可复用验证脚本与本地运行产物 |
| [提交前核对](GITHUB_RELEASE_CHECKLIST.md) | 暂存内容、构建和本地文件检查 |
| [更新日志](CHANGELOG.md) | 已记录的版本变更 |

## 内容创作

版本27以世界与版本4 IF 为最小交付；下列事件组合同和 skill 保留供旧素材查阅，暂不作为新局必填流程。

- [属性含义与天赋资质](STAT_TALENT_ALIGNMENT.md)：统一解释、作者定稿描述、旧数值机制及实际请求对照。
- [创作 skill](../skills/if-story-authoring/SKILL.md)：与作者确认内容，再按合同与模板产出文件。
- [世界合同](../skills/if-story-authoring/references/world-authoring.md)、[IF 合同](../skills/if-story-authoring/references/if-authoring.md)、[事件合同](../skills/if-story-authoring/references/event-authoring.md)。
- [空白模板](../skills/if-story-authoring/assets/templates)与[单元片段](../skills/if-story-authoring/assets/templates/units)：按合同填入已确认内容，合并为完整文件后校验；逐鹿字段实例见三份合同。
- [从小说与设定整理素材](NOVEL_DISTILLATION_GUIDE.md)：识别原作事实、世界规律及可改编的经历。

实际世界和剧情文件位于 `data/`。本地作者表不属于运行材料；请求抓包、完整生成故事、存档和密钥不随仓库发布。
