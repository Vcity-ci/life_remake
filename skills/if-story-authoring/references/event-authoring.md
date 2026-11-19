# 事件聚合文件合同

目标 `data/narratives/event-flows/<IF.id>.json`。内部id、IF.id与IF.eventFlowId相同；幕ID来自IF.acts。完整模板 [event-flow.example.json](../assets/templates/event-flow.example.json)，可选能力片段 [event-group.example.json](../assets/templates/event-group.example.json)。

组片段不是独立加载格式。创作单组时合并进目标聚合文件，保留未改内容与ID，交付完整更新版。示例片段加入groups后，将第二幕actEntries改为["optional-library"]；片段的出口进入原workshop组。

## 已确认写作基线

事件单元本身是供模型推演的 prompt。作者确定方向与收敛目标，模型完成具体演绎。

当前加载器已支持 `actions` 与空字符串 `situation`。下面保留作者样稿，填入运行 JSON 时按后文合同补齐 ID、类型和接续，将“空／无”写成 `""`。字段与请求回归不代替完整故事验收。

| 字段 | 已确认的职责 |
| --- | --- |
| `entry` | 供规划器判断适用时机，不承担正文写作指导。 |
| `situation` | 本单元新增的事实条件。没有新条件允许为空，不重复前文结果。 |
| `actions` | 只安排过程，给出行动方向和实现方式；根据事件需要交代演绎重点，结果放在 `outcome.result`。 |
| `outcome.result` | 行动推演后应当形成的新变化，也是本单元的收敛目标。由正文自然体现，成为后续事实，不要求另加成果说明。 |

`actions` 的详细程度取决于事件本身：重要矛盾交代场所、参与者、流程及利益争夺；发展过程给出行动方向和实现方式，留出推演空间，无须另加一套矛盾或细密步骤。字段正文只包含故事条件、行动与结果；开发检查原则、修复说明及接口解释留在合同说明中。

### 作者例子：战后军议

| 字段 | 作者原稿 |
| --- | --- |
| `entry` | 关道反攻已经结束，主角存活并保有部众，进入战后处置 |
| `situation` | 无 |
| `actions` | 主角和各路将领在联军指挥所召开战后议事，由总统领主持；各方依据本次作战的功过，通过‘世界规则’进行利益分配的博弈：谁都想要调拨更多的粮草、获取盐铁产区、提升军衔 |
| `outcome.result` | 军议结束，主角由博弈结果取得新职位和新的驻守范围；有实际的人手调度和物资变化 |

军议的流程组织利益博弈，粮草、产区和职位提供演绎重点，最终收敛到职权与资源的实际变化。

### 作者例子：势力发展

| 字段 | 作者原稿 |
| --- | --- |
| `entry` | 战后军议已经结束，主角开始发展自己统带的部伍。 |
| `situation` | 空 |
| `actions` | 主角在驻地招募人手、筹措粮械，组织各队合练战法、阵型和撤离，命骨干下属操练新兵体魄。 |
| `outcome.result` | 新旧部众能够按号令协同行动，守纪敢战。 |

势力发展给出招募、筹措与训练的方向，结果收敛到部伍的协同与战斗素质。这些动作共同构成一个单元的过程，不因存在多个动作就拆成多个事件。

### 后续逐鹿审读

沿已有主链逐组审读，同时对齐故事内容与字段表达：

1. 确认该组推动的故事阶段，以及各单元分别处理的一件事。
2. 区分已有历史与本单元新增条件。
3. 确定行动方向；需要时再具体展开博弈或冲突重点。
4. 确定行动结束后留下的变化，以及这些变化如何进入共同后续。胜败结果分别推动故事，保留实际处境差异。
5. 作者确认具体字段稿后，再落实运行素材与必要接口。

## 现行可加载格式

以下保留当前加载器使用的字段合同。

## 聚合与身份

| 字段 | 合同 |
| --- | --- |
| id / revision | 必填非空，id与IF一致，revision为素材修订号 |
| protocolVersion | 模板为3，支持显式接续、条件选项与固定奖励；既有2也支持显式接续，不能使用后两项能力，修改时保留其协议 |
| actEntries | 三幕各有非空组ID数组，只指向该幕组 |
| roles | 必填数组，可为空；各项id、kind、identity非空，kind为character/location/item/ability；name为可选固定名称 |
| originRoles | 可选已定义role ID数组，仅出生时成立的对象 |
| items | 必填数组，各项id、roleId、description非空，roleId引用item身份；无物品用[] |
| groups | 必填非空数组，第一组属于第一幕 |

role、item、group、全部event的ID各在自身范围唯一（event跨组唯一）。正文用`{{roleId}}`绑定名称，所有占位引用必须定义；固定组织名可用role.name。身份是对象性质，不是经历或未来成果。

每组字段：

| 字段 | 类型与用途 |
| --- | --- |
| id / narrativeRole / label / entry | 必填非空字符串，分别为身份、路由所用叙事作用、名称和入口依据；narrativeRole不进入正文 |
| actIds | 必填非空数组，引用所属IF幕ID |
| routing | 模板用planned；使用时每个单元entry必填，组内至少一个结果结束本组 |
| events | 必填非空单元数组，类型见下表 |
| assetRoles / requiresItems | 可选已定义role ID数组／玩法item ID数组，分别为本组身份范围和开组道具条件 |
| entryRequirements | 可选五属性非负数映射，组前准入条件；准备方向由引擎按缺口确定 |

## 单元与结果

所有单元必填非空id、kind；situation为必填字符串，无新增条件填`""`；routing=planned时entry也必填。actions为可选非空字符串，新创作按上述基线将过程与新增条件、结果分开填写。带actions的组内life按本单元行动与结果演绎，不套用外部日常职责；既有无actions素材保留原消费方式。

可选lifeBefore为`{minYears,maxYears,purpose?}`，年数为非负整数且max≥min；purpose为daily或aftermath，缺省daily。它只配置外部生活间隔的年数与用途，不写另一份生活任务。

单元可选 `worldCardRefs: string[]`，引用所属世界已存在的资料卡。作者指定本次行动所需资料，引擎直接供应卡片原文；非法引用在加载时报错。资料仅供当前单元，抉择结果与重试复用创建时原文，不成为整幕规则，不自动带入外部生活或下一单元。无对应资料时可省略或用 `[]`。

| kind | 特有必填字段 |
| --- | --- |
| life / scene | outcome结果对象 |
| choice | question、stakes；check为`{stat,difficulty}`，stat仅五属性、difficulty>0；options恰好safe/balanced/risky各一项 |
| decision | question、stakes；options至少两项无条件选项，ID唯一；协议3可另有条件选项 |
| settlement | rules非空数组，规则ID唯一 |

检定选项必填id、label、action、success、failure；label/action是行动与当下风险，success/failure才是成败结果。直接选项必填id、label、action、outcome；不填写check或成败分支。文本字段均非空。

处置规则必填非空id、condition、disposition，分别为规则身份、适用条件和实际处置；规则ID在该单元内唯一。可选situation只写该规则对应的新增事实条件；通用行动写在单元actions，处置后的变化写在disposition。规则和结果共享以下物品、奖励与出口字段。

结果对象：

- result：必填非空，已确定的本次实际结果。settlement使用disposition替代result。
- ending：可选确定终局，格式为`{polarity:"good"|"normal"|"bad",lifeStatus:"alive"|"dead",deathCause?:string}`。死亡必须填写非空死因，存活不能填写死因；不同时填写nextEventIds或nextFlowIds。引擎保存正文与结算后直接确认终局，不再观察；明确死亡不开放求生。普通危险失败不填写此字段。
- grantItems / consumeItems：可选已定义item ID数组，发放或消耗玩法库存。
- attributeRewards：协议3可选五属性正整数映射，不能为空；替代本事件普通属性结算，不受年度增量上限限制，仍受总属性100限制。
- 继续组内：nextEventIds必须非空并引用本组事件；不填nextFlowIds，不填endsFlow或设false。
- 结束本组：endsFlow=true、nextFlowIds必须存在，不填nextEventIds。数组只引用同幕已有组；[]表示没有预设后续，交给观察器判断换幕或结局，不能当作自动完成本幕。

协议2/3每个结果都要明确出口（组内接续、结束本组或确定终局），不能依赖数组位置。采用[]时，结果必须与IF的幕收束或对应幕结局标准对应；还欠后续经历时应填写实际接续。文件校验通过不证明这一语义对应已经成立。

## 两项可选能力

直接选项可加`visibleWhen:{minStats:{intelligence:24,fortune:16}}`。映射非空、仅五属性正整数，所有条件同时满足才显示，并自动高亮；保留至少两项无条件普通选项。choice不支持此字段，仍为三个风险选项。

attributeRewards可放在outcome、success、failure或处置规则中。条件本身不发奖励；奖励依赖成败时写入对应结果。两项能力都可省略，不要求设置隐藏线。

## 交付核对

列明目标IF、素材revision、幕入口、全部结果出口及依赖身份／道具。修改现有文件时更新revision；节点、组、占位引用和外部依赖均须闭合。事件定义采用严格字段校验，不加入未声明的自定义键。
