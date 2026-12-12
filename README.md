# Life Remake · 人生重开器

> 🎮 **[进入体验站 · liferemake.win](https://liferemake.win/)**

![选择你的下一世，让 AI 续写这一生](docs/assets/readme/hero.svg)

选择世界、塑造角色、搭配天赋，在关键时刻作出抉择。也可以写下奇遇与目标，创作自己的可玩人生。

**由多 Agent 协作支撑的 AI 人生重开游戏。** 三种世界、八条内置路线，支持本地运行与云端部署。

[开始游玩](#开始游玩) · [选择人生](#选择你的下一世) · [创作路线](#把你的想法变成新人生) · [多 Agent 协作](#背后的多-agent-协作) · [文档](docs/README.md)

## 看看这一生如何展开

![布衣逐鹿真实对局：经历、能力与关键抉择](docs/assets/readme/screenshots/life-story.jpg)

从出生开始，一段段接续人生。平静岁月简短带过，新遭遇展开成故事；需要决定怎样行动时，停下来，由你选择。

*来自 DeepSeek「布衣逐鹿」真实对局的17岁回放。每个人的故事随角色、选择与所用模型而变化。*

## 选择你的下一世

![选择世界与人生路线](docs/assets/readme/screenshots/choose-life.jpg)

- **古代王朝**：布衣逐鹿，从末世起兵争天下；边镇将帅，御敌守疆；江湖宗师，以剑问心；庙堂权臣，从州县走入中枢，位极人臣。
- **诡境仙途**：宗门问道，开创自己的道统；散修天路，独行证道；封祟定苍溟，在修行与征战中团结各族，封印邪祟。
- **现代都市**：人生重启，带着前世记忆回到1990，从组装电脑走向互联网与 AI 浪潮。

每条路线都有三段连续经历与阶段目标。人物、地点、奇物和利器提供故事的抓手，具体遭遇在游玩时生成。[浏览全部路线 →](docs/IF_CATALOG.md)

## 培养角色，面对命运转折

![角色设定、五属性与天赋选择](docs/assets/readme/screenshots/create-character.jpg)

写下你想成为怎样的人，分配智力、魅力、家境、气运和体魄，再选择天赋。经历会带来属性增减；重要行动则通过稳健、均衡、冒险三种办法进行检定。

引擎结合能力、难度和风险掷点，故事接着写出已选行动的成败。等待作答时，自动流转也会暂停。你可以随时存档，之后回来继续这一生。

## 一份人生答卷

![当前结局界面的名望、称号与五属性展示](docs/assets/readme/screenshots/life-ending.jpg)

达成人生目标，立即看到结局文案、名望称号与五项属性。关闭弹窗后，可以继续这段人生，也可以就此落幕。

*同一真实逐鹿局的人生答卷。*

## 把你的想法变成新人生

![本地创作广场：从目标与奇遇生成三幕人生](docs/assets/readme/screenshots/create-life.jpg)

在本地版右上角打开 **创作广场**：选择已有世界，或写下自己的背景；填写人生目标，再补充想遇见的人物、地点、器物与文风。

创作助手补齐三幕，预览满意后保存到“我的作品”，即可选择开局。作品支持导出，保存在当前本地安装中。

**填写想法 → 生成三幕 → 预览与保存 → 开始人生。** [创作指南 →](docs/IF_AUTHORING.md)

*图中为创作界面示例。创作广场目前仅在 local 开放。*

## 背后的多 Agent 协作

![引擎调度叙事、属性结算、目标观察、幕间记忆与档案同步](docs/assets/readme/narrative-agent-flow.svg)

叙事 Agent 讲述经历、提出选项；结算 Agent 整理属性变化；观察 Agent 判断阶段成果；记忆 Agent 整理幕间承接。引擎管理时间、掷点、保存与推进，档案同步另行整理可查看的人物、地点和本领。

创作助手在开局前工作。游玩中的各项职责按需要调度，可以共用同一模型服务。[了解当前架构 →](docs/ARCHITECTURE.md)

## 开始游玩

准备 **Node.js 24.x、npm**，以及支持工具调用的 OpenAI 兼容模型服务。

Windows 在仓库根目录运行：

```powershell
.\start-local.bat
```

打开 [localhost:5173](http://localhost:5173)，在设置中保存模型地址、名称与 API Key，然后选择世界与路线，进入角色创建。

手动启动：

```powershell
npm ci
Copy-Item apps/backend/.env.example apps/backend/.env
npm run dev
```

已有后端 `.env` 时跳过复制。云端部署由服务器提供模型连接，玩家无需填写密钥；服务器可使用 [Docker 部署](docs/DEPLOYMENT.md)。

[游玩指南](docs/USAGE_FLOW.md) · [模型与部署配置](docs/CONFIG_GUIDE.md) · [创作指南](docs/IF_AUTHORING.md) · [开发文档](docs/README.md)

项目持续开发中。生成体验与等待时间受模型服务影响；模型调用使用你配置的服务及额度。存档和本地作品保存在 `storage/`，不随源码发布。

代码采用 [MIT License](LICENSE)。
