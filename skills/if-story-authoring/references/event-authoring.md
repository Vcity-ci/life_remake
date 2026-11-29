# 事件聚合文件合同

交付`data/narratives/event-flows/<IF.id>.json`。内部id、IF.id与IF.eventFlowId相同，actIds来自IF.acts。先取得IF、必要世界规则及资料卡ID，再填写事件。

## 模板怎样组合

- [聚合骨架](../assets/templates/event-flow.example.json)：放身份、物品、三幕入口和groups。
- [事件组片段](../assets/templates/event-group.example.json)：填入groups。
- 单元片段：[life](../assets/templates/units/life.json)、[scene](../assets/templates/units/scene.json)、[choice](../assets/templates/units/choice.json)、[decision](../assets/templates/units/decision.json)、[settlement](../assets/templates/units/settlement.json)，按需填入组的events。

片段是编辑材料，不是独立加载格式。只改一个组也交付目标聚合文件的完整更新版，保留未改内容。

模板故事文字为空；`__GROUP_ID__ / __EVENT_ID__ / __NEXT_EVENT_ID__ / __OPTION_1_ID__ / __OPTION_2_ID__ / __RULE_ID__`均须替换。choice.check.stat留空待选五属性，difficulty的0是待定占位、必须改为正数。聚合模板的空幕入口、空groups和组模板的空events均须填齐，不能直接挂载。

## 故事组织

先与作者确认各幕主链，再确定等价经历、辅助经历、共同后续及阶段结果。等价经历是同一阶段的不同亲历，不自动做成直接选择菜单。成败可以进入同一后续，处境与所得仍不同；失败同样推进故事，不例行另造漫长补考线。

每单元处理一件事。招募、筹措、合练可以同属势力发展；重要军议则需要场所、参与者、制度流程和博弈重点。多个主事或成果难分主次时先向作者对齐，不因动作多就拆单元，也不将多场独立事件塞进一个actions。

## 聚合与身份

运行时身世请求只提交正文。幕初统一命名和初始化，并以 `introductions: [{roleId}]` 登记出生正文实际出现的候选；后续幕该数组为空。名称和私有人物初值不代表已经登场，作者无需另外填写这些运行时输出。

| 字段 | 格式 | 消费与填写 |
| --- | --- | --- |
| id / revision | 必填非空，id与IF一致 | 素材定位与修订；修改现有素材更新revision |
| protocolVersion | 新模板3；既有2可保留 | 2支持显式接续，3另支持条件直接选项和固定奖励；不按具体IF选择执行逻辑 |
| actEntries | 三幕ID到非空组ID数组 | 引擎限定该幕入口，候选只属于该幕，不以全幕自由抽取补缺 |
| roles | 必填数组，可空 | 预设character/location/item/ability身份；不写当前经历或未来授职 |
| originRoles | 可选role ID数组 | 出生登记候选。身世不必逐个写出；首幕依据实际出生正文命名，并只登记、启用已经出现的对象。未出现的身份保留为后续事件素材 |
| items | 必填数组，无库存物品填[] | 玩法物品及其身份关联，不是所有叙事道具都须设关卡 |
| groups | 必填非空数组，第一组属于第一幕 | 组组织完整发展，接续由实际结果指定 |

身份条目为`{id,kind,identity,name?}`：前三项必填非空，kind选四种；name为可选固定名称。未固定名称由幕初命名。identity写对象基本身份，不写“日后任将军”等未来成果。运行时人物初值、启用与状态由系统维护，不作为作者字段加入roles。

物品条目为`{id,roleId,description}`，均非空；roleId引用kind=item的身份，description说明物品是什么。物品门槛、发放与消耗分别使用requiresItems、grantItems、consumeItems；展示道具不因保留名称就必须新增使用任务。

role、item、group及全部event的ID分别在各自范围唯一，event跨组唯一。文本用`{{roleId}}`替换名称，所有占位引用须有定义；ID占位符`__...__`用于编辑，不能与运行时名称占位混淆。

## 组字段

| 字段 | 格式 | 谁读取、怎样写 |
| --- | --- | --- |
| id / label | 必填非空 | 组定位、名称；label简述这一段经历 |
| actIds | 必填非空，引用IF幕ID | 引擎限定所属幕 |
| narrativeRole | 必填非空 | 路由理解该组的阶段作用，不进入正文；不另写一份剧情 |
| entry | 必填非空 | 路由判断组是否适用，简短且只依据已有事实；不能以本组新条件或成果为前提 |
| routing | 模板planned | 按合法候选组织单元，使用时每单元entry必填，至少一个结果结束组或终局 |
| assetRoles | 可选role ID数组 | 当前组涉及的预设身份范围；不是声明全部已登场 |
| requiresItems | 可选item ID数组 | 引擎开组前检查的库存条件 |
| entryRequirements | 可选五属性非负数映射 | 用于特殊资格的候选筛选；普通事件组省略，不因属性不足插入准备生活。 |
| events | 必填非空数组 | 具体单元；结果显式指定接续，不依赖数组位置自动走完 |

## 单元字段与写法

单元是供模型演绎的prompt。作者给条件、过程和收敛目标，模型写具体经历。字段内只写故事，不放开发检查原则、修复说明或“不要补发”等免责声明。

| 字段 | 格式 | 谁读取、怎样写 |
| --- | --- | --- |
| id / kind | 必填非空；kind见下表 | 引擎识别单元和工具类型 |
| entry | planned组必填非空 | 路由判断适用时机，不作为正文写作任务。不能预知当前单元将带来的新事实 |
| situation | 必填字符串，无新条件填`""` | 正文收到的新增有效条件。前文已交付的事实由历史承接，不换个字段再强调 |
| actions | 格式允许省略；新创作填写非空过程 | 正文的行动方向、实现方式及必要重点。只安排过程，不泄露结果 |
| outcome.result | life/scene必填非空；其他类型见下文 | 行动造成的新变化、演绎的收敛目标；正文自然体现，成为后续事实，不另要求成果说明 |
| worldCardRefs | 可选合法世界卡ID数组 | 当前行动的方法与条件，引擎直接供原文；本单元结束不自动延续到下一个 |
| lifeBefore | 可选`{minYears,maxYears,purpose?,aftermathFocuses?}` | 外部生活间隔；年数非负整数、max≥min，purpose为daily或aftermath，缺省daily |

actions细度随事件需要。发展单元给实现方式即可；重要矛盾交代流程与博弈内容。过程里预先写“夺得县城、获任主将”，会使选项未定前就泄露成果，应移到对应结果。

组内life有自己的actions与outcome，写本单元要发生的发展；外部daily负责普通生活／属性准备，aftermath写前事后的生活变化。lifeBefore只安排间隔，不放责任清单、不要求作者再写日常system。年数按故事内容与作者确认，不设置结束人生的年龄门槛。

`aftermathFocuses` 仅用于 `purpose: "aftermath"`。按顺序写一组互不重复的主事，每项交付一件进入主角生活的新变化。以 `{{roleId}}` 引用涉及的预设人物。引擎将抽定年数均分给各项，余数从第一项起分配，每段只供应本项。`minYears` 至少等于项数，`maxYears` 至多等于项数乘以世界的 `backgroundPacing.maxYears`。

## 五类单元及选择字段

| kind | 特有结构 | 写作作用 |
| --- | --- | --- |
| life | outcome | 跨生活过程交付具体变化，如部伍成长；不能只写泛泛“过了几年” |
| scene | outcome | 直接演绎的一件完整事件，如军议、授职、交接 |
| choice | question、stakes、check、三档options | 玩家选行动办法，确定性检定裁定同一目标的成败 |
| decision | question、stakes、至少两项无条件options | 玩家决定实际道路或关系，不附加掷点 |
| settlement | 非空rules | 根据既有事实选择适用处置规则，正文演绎，不让路由另造结果 |

question是此刻要回答的具体问题；stakes是本件事涉及的利益和风险，不泄露未来等级。check为`{stat,difficulty}`，stat为intelligence/charisma/family/fortune/physique之一，difficulty>0；数值需与作者确认。

检定options恰好safe、balanced、risky各一项，必填id、label、action、success、failure。label是行动名称，action是这项办法；三档仍处理同一事件目标，不能一项攻城、另一项改去救无关的人。成败各写确定变化，不写“有收获但还不够”的模糊四分支。

直接options必填id、label、action、outcome，ID唯一，至少两项无条件。目标或政治道路由玩家作答；结果不通过一次检定替玩家改立场。两类选择的背景只接收可选行动，结果请求才取得已选结果，未选结果不供应正文。

### 处置规则

rules每项必填非空`id / condition / disposition`，ID在单元内唯一。condition依据既有事实说明何时适用；可选situation是这条规则带来的新事实，通用过程写单元actions，实际变化写disposition。disposition替代普通结果的result，不能同时填result。

普通历史差异可由同一actions与result自然承接；只有确实存在不同处置才列多条规则。不要把一场军议重复写成胜／败乘主盟／部将四份近似过程，也不能把一个分支的新事实同时写成全单元共同事实。

## 结果与出口

普通outcome、success、failure共用结果结构，settlement规则使用disposition并共享以下配置：

| 字段 | 合同与消费 |
| --- | --- |
| result／disposition | 非空；当前动作实际造成的新变化。成功与失败各自确定，不混入未发生成果或下一场行动 |
| nextEventIds | 非空时只引用本组单元，继续组内；不填nextFlowIds，endsFlow省略或false |
| endsFlow / nextFlowIds | 结束本组用true及同幕合法组ID数组，不填nextEventIds。`[]`表示无预设后续，组末交观察器判断，**不是自动换幕或结局** |
| observationScope | 无后续的观察出口填写`act`或`run`：前者只按本幕payoffMeaning判断跨幕，后者只按本幕endingDirections判断人生收束。普通结果、选项结果和处置规则共用，不按IF或协议版本另设格式 |
| ending | 可选`{polarity,lifeStatus,deathCause?}`，polarity为good/normal/bad，lifeStatus为alive/dead；死亡必填死因，存活不填。不同时配置任何后续引用 |
| grantItems / consumeItems | 可选已定义item ID数组，实际结果发放／消耗库存；文本结果同时体现对应变化 |
| attributeRewards | 协议3可选五属性正整数映射，非空；替代普通属性提取，不受年度增量上限裁剪，仍受总属性100限制 |

协议2／3每个结果都须有明确出口：组内、组间或确定终局。多个候选由路由依据实际历史选择；单候选直接承接。跨幕不靠nextFlowIds引用另一幕，当前幕尾组无后续后由观察器判断。

使用nextFlowIds=[]时必须填写observationScope，并核对当前组的实际结果能够对照所选标准。act出口须有下一幕；run出口所在幕须配置结局标准。该字段只选择判断职责，不宣布成果成立，也不替玩家选择道路；人生取舍由decision作答后接续。还欠一场事件就配置真正后续，不等到运行时用无候选迫使结局。

observationScope不与ending或任何后续同时使用；有同幕后续的结果不填该字段。上述出口合同对协议2／3相同，不需要升级素材协议。例：`{"result":"主角接受现职继续服役。","endsFlow":true,"nextFlowIds":[],"observationScope":"act"}`；离军选项应先接归乡与晚年组，该组末尾再使用run出口。

ending仅用于故事已确定的终局，引擎保存正文与结算后确认，明确死亡不再求生或观察复判；普通危险失败保留现有求生逻辑，不一律加死亡标记。生还后仍有归乡生活的失败，继续已确认接续。

## 可选能力

- 协议3直接选项可加`visibleWhen:{minStats:{intelligence:24,fortune:16}}`。映射非空、五属性正整数，全部条件同时满足才显示并高亮；仍保留至少两项无条件选项。choice不支持此字段。
- 固定奖励可放outcome、success、failure或处置规则中。条件选项本身不发奖励，奖励依实际选中结果提交。
- 可在单元添加`lifeBefore:{minYears:2,maxYears:4,purpose:"aftermath"}`，例值仅说明格式，实际年数与用途由作者确定。

上述可选能力不要求每条IF都有隐藏线或固定奖励。新协议3模板可不用它们；修改协议2素材时不顺手升级。

## 逐鹿实例

以下为[逐鹿事件原文件](../../../data/narratives/event-flows/ancient.sovereign-rise.json)的字段摘录。未列出的ID、引用及其他分支仍在原文件；这些表是写法示例，不是独立可加载JSON。

### 重要矛盾：战后军议 regional-verdict

| 字段 | 已确认文字 |
| --- | --- |
| entry | 关道反攻已经结束，主角存活并保有部众，进入战后处置 |
| situation | `""` |
| actions | 主角和各路将领在联军指挥所召开战后议事，由总统领主持；各方依据本次作战的功过，通过‘世界规则’进行利益分配的博弈：谁都想要调拨更多的粮草、获取盐铁产区、提升军衔 |
| outcome.result | 军议结束，主角由博弈结果取得新职位和新的驻守范围；有实际的人手调度和物资变化 |

场所和流程服务于利益博弈，具体职位与资源变化落在结果；制度原文通过worldCardRefs引用，不把同一军议在规则卡再写一遍。

### 发展过程：势力发展 regional-aftermath

| 字段 | 已确认文字 |
| --- | --- |
| entry | 战后军议已经结束，主角开始发展自己统带的部伍。 |
| situation | `""` |
| actions | 主角在驻地招募人手、筹措粮械，组织各队合练战法、阵型和撤离，命骨干下属操练新兵体魄。 |
| outcome.result | 新旧部众能够按号令协同行动，守纪敢战。 |

一个生活单元完成势力发展，无须把招募和训练拆成独立组，也无须增添另一场矛盾。

### 检定与直接选择：同一行动的结果、真实道路的取舍

| 来源字段 | 原文 |
| --- | --- |
| county-choice.safe.action | 分兵围城，截住外来粮道，以轮换守驻压迫守军。 |
| county-choice.safe.success.result | 守军粮尽开城，主角的部众进驻城门、官署与仓场，取得县城；参战部伍伤亡较少。 |
| county-choice.safe.failure.result | 围城拖延，本部粮秣先耗尽，主角收兵退回{{base}}，伤者交由亲友照护；县城仍由县军掌握。 |
| future-choice.capital.action | 以会盟共同旗号参与东进，商定本部与各军的协作。 |
| future-choice.capital.outcome.result | 主角以会盟成员身份参加共同战争，本部与诸军按已成立的联合军令协作。 |

检定的成败改变地盘与实力，但不改变“夺县”这个目标；直接选择则决定以什么政治身份继续。其他检定选项及道路结果仍需作者逐条确认，不能从一条成功示例推导全部分支。

## 交付核对

列出目标IF、修订号、完整文件及依赖；核对全部身份、卡片、物品与出口引用，及作者对每个结果的确认。严格字段中不加入审读意见或自造键。文件格式通过、阶段判据咬合和实际故事效果分别报告。
