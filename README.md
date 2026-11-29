# Life Remake

![Life Remake — AI 人生叙事原型](./docs/assets/readme/hero.svg)

**Life Remake** 是一个正在开发中的 AI 人生叙事游戏。玩家塑造人物、选择天赋，在完整事件的关键取舍上作出决定；模型讲述故事，规则引擎处理属性、时间、掷点、道具、提交和存档。

[快速开始](#快速开始) · [当前运行链路](#当前运行链路) · [扩展内容](#扩展内容) · [文档索引](./docs/README.md)

![人生时间线、属性与抉择](./docs/assets/readme/screenshots/3badb820dfa99846396fb1babed6769d.png)

截图来自历史版本，界面和生成内容以当前代码与实际对局为准。

## 当前实现

新局统一使用**运行版本28的轻量三幕人生链路**，目前开放布衣逐鹿：世界与 IF 提供背景、特色素材、文风及三段发展与目标；正文接续经历或提出三个风险办法，关键行动统一检定，引擎处理时间、独立结算与保存。幕间概述替换前幕历史，最终通关后可继续游玩或结束。同步只维护前端展示；规划器、生成幕卡、事件组及资料卡继续冻结。旧存档保留查看。

完整链路、最小内容合同和验证方式见[轻量三幕版本28](./docs/LIFE_RESTART.md)。工程交接、完整推进与叙事质量分别验收。

### 冻结的旧版内容

下面保留的是版本18—24的事件组与主持流程资料，不是当前新局行为。

仓库提供古代权谋、奇幻世界、现代都市三个基础世界，每个世界有六条 IF 人生路线。古代世界的**六条 IF**均已配置人工事件组：边镇将帅与布衣逐鹿共用协议 2，江湖宗师使用协议 3；庙堂权臣、商贾世家、方术教门为首轮推广。其余世界的路线仍使用整幕主持推进。项目仍有幕末观察误判、生活重复等已知问题。

| 范围 | 当前行为 |
| --- | --- |
| 边镇将帅，运行版本 24 | 协议 2，16 组、48 单元；军议后的去留、低军职参战、战后生活与退役，见[事件素材](./data/narratives/event-flows/ancient.frontier-commander.json) |
| 江湖宗师，运行版本 24 | 协议 3，26 组、48 单元；三种师承、跨门派经历、争位／授艺／退居及后半生，含可选遗学，见[事件素材](./data/narratives/event-flows/ancient.jianghu-master.json) |
| 庙堂权臣，运行版本 24 | 人工预写 14 个事件组、43 个单元；入局、执衡、临极三幕，含受挫重整与败势收束 |
| 商贾世家，运行版本 24 | 人工预写 14 个事件组、43 个单元；立信、通衢、成业三幕，含行会制裁、抄家清算与继承 |
| 方术教门，运行版本 24 | 人工预写 14 个事件组、43 个单元；受法、入世、定教三幕，含妖言审问、镇压与教禁 |
| 布衣逐鹿，运行版本 24 | 协议 2，以夺县、争西洲、入京后平定主要对手为主轴，保留留守与败后撤守人生，见[事件素材](./data/narratives/event-flows/ancient.sovereign-rise.json) |
| 其他世界 IF，运行版本 18 | 使用整幕主持资料与实际历史推进，观察器判断本幕或整局是否收束 |
| 时间 | 正文和独立抉择结果明确交接同年或跨年；换组、换幕不覆盖交接 |
| 普通生活 | 配置事件组的路线在适合的衔接处配置生活年数范围，引擎一次选定并保存；不因属性达标就跳过，也不在连续战斗中插入 |
| 抉择 | 行动检定持久化一次掷点；直接选择保存稳定选项 ID，没有随机成败，结果落实对应后果 |
| 连续性 | 事件组组末整理预设状态并启用实际登场人物；正文仅取得已启用人物最新状态，私有初值与完整档案不反复供应 |
| 历史 | 十年、幕末和终局提供压缩机会；只压缩本批未覆盖正文，各时段摘要独立保存 |
| 收束 | 观察器依据实际历史和 IF 标准判断继续、换幕或整局结束；提前结局不要求补完其余幕 |

本轮没有图记忆、五节拍任务链或逐轮导演式规划。角色卡与玩法库存分开：展示同步不能发放或消耗道具。

当前仍有实测问题：训练、值守和清点意象会反复出现，压缩有时仍保留过程细节，确定结果也有被正文改写的样本。完成一局、测试通过与叙事质量分别验收。各轮作者稿与详细实测记录仅在本地保留。

## 旧版事件组链路（冻结）

![边镇事件组、独立观察与接组、分时段历史](./docs/assets/readme/narrative-agent-flow.svg)

1. **身世**：依据人设、天赋和 IF 家庭入口写出生环境，登记预设身份名称。没有独立身世摘要。
2. **幕初组织**：异步生成本幕社会背景、力量格局、地域与宏观压力；名称绑定、私有人物初值独立保存。本幕目的和收束依据取自 IF，背景整幕固定，适用制度原文由引用选入。
3. **准备与生活**：关键属性分别达标后取得准入，组内不因属性下降重新锁住。合适的事件之间仍有素材配置的普通生活，准备期间经过的年份计入间隔；不再只有属性不足才能生活。
4. **故事与选择**：正文读取本幕资料、人物基础、同一份历史和当前节点；只接收当前节点或已选结果，未来分支不作为已发生事实供应。
5. **确定性提交**：结算属性、保存正文、已选行动、结果、时间交接与玩法库存。重试复用已保存结果和掷点，不重开已完成事件。
6. **路由与收束**：组内完整单元提交后，规划仅返回接续单元 ID；军议在原正文请求中依据规则处理实际功过。组结束后观察实际收束。协议 2 按素材入口与结果接续筛选，单候选直接承接；存在同幕后续时不提前换幕或总结存活的好／普通人生，真实死亡或事业败亡仍可提前结束。候选为空保留待处理来源，不扩大成全幕抽取。
7. **展示维护与历史压缩**：连续性按既定频率整理角色卡，失败保留批次；历史压缩后台处理一个未覆盖时段。新摘要只替换准确覆盖的来源，同年新增经历保留原文。

固定职责、工具与本幕资料置前；历史、年龄、属性、候选和本轮任务置后。动态数据不改写 system 或工具 schema。

### 核心职责

| 工具／模块 | 职责 |
| --- | --- |
| `render_origin` | 出生正文与预设身份命名 |
| `plan_act_world_card` | 幕初组织主持资料与事件组角色的名称绑定；不选择事件组或开场组 |
| `render_background_prose / render_scene_prose / render_choice_prose` | 生活、事件正文或待玩家作答的抉择 |
| `render_decision_outcome` | 落实已选行动与确定成败 |
| `route_event_unit` | 根据实际历史选择本组下一单元 ID，不改写材料或奖惩 |
| `render_event_settlement` | 按适用规则写完军议，提交规则 ID 与正文 |
| 属性结算工具 | 从最终正文提取规则允许的属性变化 |
| `sync_event_assets` | 配置事件组的路线整理预设角色卡展示状态；其他路线保留其连续性协议 |
| `observe_act_closure` | 本幕／整局收束、结局等级及适用时的主角生死 |
| `plan_next_event_flow` | 尚未收束时选择后续事件组，不裁定结局 |
| `curate_narrative_memory` | 生成当前时段的大事概要，由引擎替换对应历史 |

观察与规划不在每段正文后机械地全部执行。请求数、耗时和 token 以实际日志为准；Setting 中区分本地结果复用与服务商上报的前缀缓存。

## 快速开始

### 环境与启动

- Windows 10/11，Node.js 24.x、npm。
- 支持工具调用的 OpenAI 兼容模型服务；后端适配 Chat Completions 与 Responses，实际可用接口以服务商为准。

在项目根目录执行：

```powershell
.\start-local.bat
```

脚本在依赖缺失时安装依赖，并在缺少后端环境文件时从 `apps/backend/.env.example` 创建 `.env`。浏览器访问 `http://localhost:5173`，在 Setting 填写 API Key、地址及模型并确认本局环境，然后选择世界、IF、属性和天赋开局。

启动脚本会尝试释放本项目使用的 5173、4000 端口。`start-cloud.bat` 使用服务端模型配置，玩家不填写服务器密钥。详细配置见[配置指南](./docs/CONFIG_GUIDE.md)。

默认模型模板：

```dotenv
DEFAULT_PROVIDER_BASE_URL=https://api.deepseek.com
DEFAULT_PROVIDER_MODEL=deepseek-v4-flash
DEFAULT_PROVIDER_API_PATH=/chat/completions
```

也可手动启动：

```powershell
npm ci
if (-not (Test-Path apps/backend/.env)) { Copy-Item apps/backend/.env.example apps/backend/.env }
npm run dev
```

已有 `.env` 时沿用该文件。运行时密钥不进入持久化游戏存档；模型请求会发送人物设定、相关世界资料和实际故事历史给配置的服务商。

### 构建与验证

```powershell
npm test -w @reroll/backend
npm run build
```

版本28通过后端535项回归、三端构建和两种 provider 的HTTP模拟循环。真实逐鹿局在14、33岁换段、44岁通关，继续后于45岁主动结束；前中段军事行动增多，但后段重新转向量地、晒账和念册，叙事重复仍未通过验收。版本27的144岁试跑保留为历史证据。具体机制见[当前链路说明](./docs/LIFE_RESTART.md)。

`scripts/` 保存可复用的完整对局与原文回放脚本。模型实测会消耗 API 额度，需要手动执行；不会随普通回归运行。具体入口与记录方式见[仓库文件与验证记录](./docs/REPOSITORY_HYGIENE.md)。

## 匿名存档与本地文件

浏览器使用 HttpOnly 匿名会话 Cookie。当前局、存档槽和分支快照保存在 `storage/anonymous-game-store.json`；运行配置、自定义内容、备份与模型抓包也位于 `storage/`。

默认运行局保留 7 天、会话 30 天、存档 180 天，每会话最多 5 个手动存档；可通过 `ANONYMOUS_*` 配置。恢复存档创建新的当前分支。旧运行协议的存档保留查看，不自动迁移或重写历史。

`storage/` 与 `Material/` 不入库。部署时需要单独持久化和备份运行数据；当前文件存储适用于单后端实例。Git 保存源码、静态素材、脚本和文档，不能替代玩家存档备份。

## 扩展内容

| 内容 | 位置 |
| --- | --- |
| 基础世界配置 | `data/worlds/<worldId>.json` |
| 共同设定与力量目录 | `data/narratives/<worldId>.story.json` |
| 制度、地域及局部知识 | `data/narratives/world-cards/<worldId>/**/*.json` |
| IF 各段特色素材、发展与目标 | `data/narratives/story-packs/**/*.json`（新局版本5） |
| 人工事件组 | `data/narratives/event-flows/*.json` |

版本28的最小内容为基础世界、共同设定和版本5 IF 文件。加载器发现 IF，不按路线名绑定执行逻辑；新局不解析冻结的事件文件与资料引用。编辑文件不回改进行中的故事。

世界与 IF 填写说明见[版本28](./docs/LIFE_RESTART.md)。[创作 skill](./skills/if-story-authoring/SKILL.md)、事件合同及模板作为冻结的事件组创作资料保留，本轮不要求为新局制作事件组或资料卡，也不重写这些旧规范。格式加载通过不等于故事验收通过。

首次运行会初始化 `storage/custom-content.json`；已有安装增加世界时需同步其世界列表。修改静态内容后重启后端，新规则以新局验证。

## 工程结构

```text
apps/backend/src/
  ai.ts                       模型适配、固定工具与最终请求
  engine.ts                   属性、时间、掷点、库存与提交规则
  narrative.ts                世界资料、状态和任务投影
  narrative/life-restart.ts    版本28新局的世界与当前幕IF投影
  narrative/task-contracts.ts  各请求固定职责
  narrative/event-flow.ts      事件组游标、候选与道具结果
  narrative/finalization.ts    收束观察与独立接组交接
  narrative/event-assets.ts    预设角色卡状态
  narrative/story-history.ts   唯一历史供应
  narrative/curator.ts         分时段摘要与精确覆盖
  narrative/context/          材料组装与职责投影
  store.ts                    匿名会话与文件存档
apps/frontend/                React、TypeScript、Vite 阅读与操作界面
packages/shared/src/          共享类型的 TypeScript 源码
data/                         可提交的静态世界和事件素材
scripts/                      可提交的验证、回放及统计脚本
docs/                         公开使用与开发文档、选定图片；过程记录仅留本地
storage/                      忽略：本地运行数据、抓包与备份
Material/                     忽略：私人参考素材与测试密钥
```

前端和共享包源码旁的 `.js / .d.ts` 为当前 TypeScript 构建产物，已取消跟踪并忽略。后端手写类型声明继续入库，不使用全局 `*.d.ts` 或 `*.txt` 忽略规则。详见[文件清单与边界](./docs/REPOSITORY_HYGIENE.md)。

## 项目文档

[文档索引](./docs/README.md)集中提供使用、开发和内容创作入口。优先阅读：

- [当前架构与完整运行链路](./docs/ARCHITECTURE.md)
- [事件协议与交接](./docs/EVENT_FLOW_IMPLEMENTATION.md)
- [使用流程](./docs/USAGE_FLOW.md)
- [配置指南](./docs/CONFIG_GUIDE.md)
- [仓库文件与验证记录](./docs/REPOSITORY_HYGIENE.md)
- [更新日志](./docs/CHANGELOG.md)

## 许可

代码采用 [MIT License](./LICENSE)。模型服务由使用者自行配置，相关费用与数据处理遵循服务商条款；依赖保留各自许可证。
