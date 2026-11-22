# 世界观文件合同

世界创作可以只改一张资料卡，也可以交付整个新世界。以下模板保留文件结构，故事文字留空；`__WORLD_ID__`、`__FORCE_ID__`、`__CARD_ID__`必须替换，名称与引用一起更新。所有运行文件为UTF-8 JSON，不带注释。

## 文件与边界

| 交付位置 | 模板 | 负责什么 |
| --- | --- | --- |
| `data/worlds/<worldId>.json` | [基础世界](../assets/templates/world.example.json) | 顶层为数组，供世界选择、年龄阶段及基础运行使用 |
| `data/narratives/<worldId>.story.json` | [世界定义](../assets/templates/story.example.json) | 共同背景、世界规律、社会力量及运行配置 |
| `data/narratives/world-cards/<worldId>/**/*.json` | [资料卡](../assets/templates/world-cards.example.json) | 每份为`{worldId,cards}`，提供被引用的制度、组织、空间和行动依据 |

世界资料描述共同条件；特定IF的矛盾写入IF，具体行动和结果写入事件。源世界定义的`worldCards`保持`[]`，不再内嵌同一批卡片。

幕间世界卡的背景、力量格局、地域与压力，以及名称、人物初值和同步状态，是运行时产出。作者交付上述源文件，不填写或挂载幕卡快照。

## 基础世界字段

| 字段 | 类型及约束 | 消费与填写 |
| --- | --- | --- |
| id | 非空、世界间唯一 | 文件定位及跨文件worldId；使用可用于文件名的小写标识 |
| name / intro | 非空字符串 | 世界选择介绍，说明题材与基本生活条件，不重复一条IF的全剧情 |
| endAgeRange | min整数20—120，max整数20—140，max≥min | 基础寿命范围，不是主线必须达到的结局年龄 |
| yearlyEventHints | 非空字符串数组 | 年度事件选题；写适合本世界的题材，不是所有正文逐项执行的任务 |
| ageThresholds | 可选非空数组；id为child/youth/prime/middle/elder，label非空，min整数0—140，max整数0—160，max≥min，相邻区间无断档 | 年龄阶段展示和规则引用；模板区间为可沿用的配置，label须填写 |
| milestoneAges | 可选非空整数数组，每项1—120 | 既有年龄节点；不使用时省略，不填空数组 |

模板中的名称、介绍、题材空项必须填写；寿命和年龄区间是初始配置，可以与作者另行对齐。

## 世界定义的创作字段

| 字段 | 类型／必填 | 实际用途与写法 |
| --- | --- | --- |
| version / worldId | 必填10／已有世界ID | 识别世界格式及归属 |
| storyBible | 必填非空字符串 | 身世、幕初取材的起始时代局势：说明什么时代、哪些矛盾正在发生；不写主角将经历哪场事件 |
| worldCore.identity | 必填非空字符串 | 共同世界的性质与基本秩序，不复述某条人生 |
| worldCore.powerStructure | 必填非空字符串 | 谁掌握什么力量、权限和资源，怎样相互制约 |
| worldCore.everydayLife | 必填非空字符串 | 普通人的生计与生活环境，提供多种可发展的处境，不安排固定动作 |
| worldCore.laws | 可选非空字符串项数组 | 所有路线适用的共同规律；需要按场景引用的详细制度归资料卡，不在两处复制全文 |
| socialForces | 必填非空数组 | 社会力量身份目录及旧流程组织资料，条目结构见下文；不是IF路线目录或主角关系史 |

`socialForces[]`：`id / label / summary`为非空字符串，`methods`为字符串数组，`tensions`为可选字符串数组。id用于组织归属和引用，label是类别名称，summary简述资源基础与利益，methods说明可用手段，tensions说明现存矛盾。人物身份、初值和实际关系不在这里逐次更新；详细组织资料由所需卡片承载。

## 世界定义的结构与配置

| 字段 | 格式 | 作用 |
| --- | --- | --- |
| opening.earlyLife.maxAge | 可选非负数值 | 普通早年生活范围；模板保留3，不是某事件的开始年龄 |
| worldCards | 源文件必须为[] | 加载器从独立目录合并卡片 |
| threads / characters / lore / eventBindings | 必填数组，事件组新世界用[] | 旧静态绑定容器；新人物由事件roles定义，不在这里再写一套 |
| progression | 可选对象；使用时backgroundPacing、completion必填 | 运行配置，非故事提纲 |
| endingBlueprints | 必填数组，good/normal/bad恰好各一项，id唯一且worldId一致 | 结局蓝图登记；IF结局资格和等级标准另见IF合同 |

progression模板保留生活段长、生活行动、属性档位及空的completion对象。属性键统一为`intelligence / charisma / family / fortune / physique`。

| 配置 | 类型与用途 |
| --- | --- |
| backgroundPacing | minYears、maxYears正整数且max≥min；控制普通生活覆盖范围 |
| lifeGrowthActions | 必填五属性对象，每项为非空字符串数组；提供普通日常的简短行动候选，如跑步、采药、种植。引擎先选属性，再稳定抽取一项；正文与结算只接收选中行动，不接收整份目录。允许同类活动再次发生，不预写成果或属性数值。不设年龄分区或IF分幕覆盖；后日谈与组内事件不用这份候选。模板空字符串需填稿后加载。 |
| statTiers | lowMax、highMin数值且lowMax<highMin，可加developingMax、steadyMax；overrides按属性覆盖，survival可另设lowMax/highMin及overrides |
| statTierPresentation | 可选五属性对象，各项low/steady/high字符串，可加developing/advanced；用于属性档位展示，不写事件安排 |
| survival | 可选；startAge、graceYears，stages、recovery、familyPhysiqueSupport。需要时沿用所属世界已核对的配置；省略不会启用这套年度低体魄求生规则 |

survival.stages各项为`id、label、ageStageIds、baseCrisisRisk、additionalYearRisk、maxCrisisRisk`；recovery为`successRateByTier:{low,steady,high}、restoreBuffer`；familyPhysiqueSupport按low/steady/high提供`outcomes:[{delta,weight}]`。这些是数值规则，新增或改变时与作者对齐，不用剧情文字替代。

旧流程可用的`gates / actGateThresholds / choiceDifficulties / routes`及completion内的高潮、收尾等要求不进入新模板。新事件的准入、检定和收束分别写在IF、事件组和结果中；修改旧配置时保留其真实用途，不自行改引擎。

### endingBlueprints的保留字段

每项必填`id / worldId / polarity / title / premise / finalConflict / payoffFocus / epilogueFocus / statWeights / requiredThreadIds`。文本非空，polarity为good/normal/bad，statWeights是五属性数值映射，requiredThreadIds引用旧线程，无线程填`[]`。可选favorableFlags、adverseFlags为字符串数组；v10不填directionId。

title是蓝图名；premise是背景，组合IF后由centralConflict替换；finalConflict、payoffFocus、epilogueFocus保留世界级结局表达方向。**当前事件组结局请求不展开这些蓝图文字，也不按statWeights重新判级**，因此不在此另写一套路线结局或未来经历。当前结局标准来自适用幕的endingDirections，结局正文依据实际人生收束。

## 资料卡字段与供应

| 字段 | 类型及合法值 | 写法／实际消费 |
| --- | --- | --- |
| worldId | 所属世界ID | 与目录、世界定义一致 |
| cards | 数组 | 只增加所需卡，不因一个动作拆出一组重复卡 |
| id | 非空、同世界唯一、不含竖线 | IF或单元worldCardRefs引用的完整ID |
| title | 可选字符串 | 名称，填写时应能区分卡片内容 |
| content | 必填非空字符串 | 可复用的规则、组织、空间或行动条件；不安排玩家必经剧情、不规定已取得成果 |
| kind | 必填枚举，模板留空待选 | world_rule/setting/geography/institution/culture/faction/character/location/ability/social_role/practice/conflict/consequence/motif |
| contextRole | 可选foundation/situation/knowledge | foundation仅用于各路线共同基础；领域与行动资料通常knowledge |
| priority | 必填0—100，模板80 | 保留排序配置，不代表system权重，也不替代作者引用 |
| placement | 可选world/scenario/example/author_note | 新资料用world或scenario；后两种是旧表现手法位置，不用于新故事指导 |
| order | 可选有限数值 | 排列资料，不规定剧情先后 |

事件组模式下：

- 公共`foundation`加IF全局引用供身世；幕初再加入当前幕引用。
- 范围内`world_rule`原文由引擎保存为本幕规则；其他幕初资料用于组织背景，不保证全文长期供应。
- 当前事件单元的`worldCardRefs`直接供应行动资料；不自动带到后续单元或外部生活。抉择结果沿用创建时的材料。
- 引用不复制content。world_rule写规律，practice等保持本来类型，不为了持续出现而改成规则卡。

`activation / inclusionGroup / relatedCardIds / recursive / preventFurtherRecursion / stickyTurns / cooldownTurns`属于旧筛选链；事件组作者引用不使用关键词、关联扩展或黏滞选卡，新模板不填写。若维护旧卡，原值保留；其activation.actIds/routeIds引用基础世界mainlineActs/routeArcs，不能填写IF幕ID或IF路线ID。

## 逐鹿实例：制度与行动资料各有落点

以下为[现有军旅资料](../../../data/narratives/world-cards/ancient/domains/military.json)的字段摘录，不是完整交付文件：

| 卡片 | 原文摘录 | 对应作用 |
| --- | --- | --- |
| ancient.domain.military.ranks_and_merit，world_rule | 军职决定实际所属部伍和调度范围，爵位与将号不自行附带兵权。 | 解释权力怎样成立；军议单元另写实际博弈和结果 |
| ancient.domain.military.training_command，practice | 队内练枪盾相护、弓弩射击、负重行军和同伍救护；多队合练时，队官分别带枪盾、弓弩和骑哨，按旗鼓完成接战、换阵、追击与撤回。 | 给势力发展提供可用方法；不是所有单元都要执行全部动作 |

这些片段展示字段写法，其他题材依据自己的制度和行动填写；不复制古代军职作为通用规则。

## 交付位置

开发者自行将文件放入开头目录。已有项目已初始化时，新增基础世界还需手工把该配置对象加入`storage/custom-content.json`的worlds数组，保留其他配置；新IF由目录发现，无须在世界里新增路线列表。重启后端加载。

只交付资料卡时列出已有世界和卡片ID即可，不重建世界定义。新世界可以独立创作；要游玩仍需一份有效IF及它声明的事件文件。
