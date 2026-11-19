# 世界观文件合同

按创作范围选取下列文件；只增加一张资料卡时不重建整个世界。模板采用示例ID `tideport`，改名时同步修改文件名、worldId和引用。文件为UTF-8合法JSON，不带注释。

## 基础配置

交付 `data/worlds/<worldId>.json`，模板 [world.example.json](../assets/templates/world.example.json)，顶层是世界配置数组。

| 字段 | 类型及约束 |
| --- | --- |
| id / name / intro | 必填非空字符串；id在所有世界中唯一 |
| endAgeRange | 必填对象；min整数20—120、max整数20—140且max≥min |
| yearlyEventHints | 必填非空字符串数组，提供日常题材 |
| milestoneAges | 可选非空整数数组，每项1—120；不配置时省略，不能填空数组 |
| ageThresholds | 可选非空数组；各项id为child/youth/prime/middle/elder，label非空、min整数0—140、max整数0—160且max≥min；按min排序后相邻区间不能断档。模板采用互不重叠的连续区间 |

基础寿命与年龄阶段是世界配置，不是剧情结束年龄门槛。使用现有世界只创作规则卡时，不必再交付基础配置。

## 世界定义

交付 `data/narratives/<worldId>.story.json`，模板 [story.example.json](../assets/templates/story.example.json)。

| 字段 | 合同 |
| --- | --- |
| version / worldId | 必填10、对应世界id |
| storyBible | 必填非空字符串，起始时代局势；不预写主角行动 |
| worldCore | 必填对象；identity、powerStructure、everydayLife均非空字符串；laws为可选字符串数组，每项非空 |
| socialForces | 非空数组；各项id、label、summary非空，methods字符串数组，tensions可选字符串数组；旧流程可按IF偏好引用，事件组按作者资料引用供应 |
| opening | 可选对象；earlyLife可选，使用时maxAge为非负年龄数值，表示普通早年的范围 |
| progression | 可选运行配置对象；使用时backgroundPacing、completion必填，其余字段见下表 |
| worldCards | 源文件必须为[]，详情单独存放，加载器合并 |
| threads / characters / lore / eventBindings | 必填数组；事件组新世界无旧静态绑定时用[] |
| mainlineFacts / sceneArchetypes | 可选旧入口数组；事件组模板用[] |
| endingBlueprints | 必填数组，恰好good/normal/bad各一项；worldId一致、id唯一 |

progression中的属性键仅为intelligence/charisma/family/fortune/physique；未调整数值规则时沿用模板。

| 字段 | 类型与内容 |
| --- | --- |
| backgroundPacing | minYears、maxYears为正整数且max≥min |
| completion | 对象；可选布尔字段requireCommittedDirection、requireDecisionConsequence、requireClimax、requirePayoff、requireResolvedCoreFacts、requireNoActiveScene、requireAllMainlineActs；minCompletedSceneInstances为可选非负整数。保留格式，不作为事件组出口 |
| growthFocuses | 可选数组；各项仅id、label、description三个字符串，表示成长方式 |
| statTiers | 可选对象；lowMax、highMin为数值且lowMax<highMin；developingMax、steadyMax为可选中间档数值；overrides可按属性覆盖同结构；survival可另设lowMax、highMin及按属性的overrides |
| statTierPresentation | 可选对象；五属性各有low、steady、high字符串，可另有developing、advanced字符串 |
| gates | 可选对象；opening/escalation/pressure/climax各项为weights属性数值映射、threshold正数 |
| actGateThresholds | 可选数组；各项为上述四种gate名称到数值的映射 |
| choiceDifficulties | 可选数值数组，按幕序配置 |
| routes | 可选数组；各项directionId及可选gates，引用基础世界已有路线 |
| survival | 可选对象；startAge、graceYears为数值；stages各项有id、label、ageStageIds及baseCrisisRisk、additionalYearRisk、maxCrisisRisk；recovery有successRateByTier及restoreBuffer；familyPhysiqueSupport按low/steady/high提供outcomes，每项含delta、weight。省略时采用项目默认 |

endingBlueprints各项必填id、worldId、polarity、title、premise、finalConflict、payoffFocus、epilogueFocus、statWeights和requiredThreadIds；文本字段非空，polarity为good/normal/bad，statWeights为属性数值映射，requiredThreadIds为已有线程ID数组。可选favorableFlags、adverseFlags为字符串数组。v10世界级蓝图不填写directionId。

## 世界资料卡

交付 `data/narratives/world-cards/<worldId>/**/*.json`，每份为 `{worldId,cards}`。模板 [world-cards.example.json](../assets/templates/world-cards.example.json)。

| 字段 | 类型及合法值 |
| --- | --- |
| id / content | 必填非空字符串；id世界内唯一、不含竖线；content写制度、力量、空间和条件 |
| title | 可选作者标题，不承担模型指导 |
| kind | 必填world_rule/setting/geography/institution/culture/faction/character/location/ability/social_role/practice/conflict/consequence/motif |
| priority | 必填数值0—100 |
| contextRole | 可选foundation/situation/knowledge；领域知识通常knowledge |
| placement | 可选，格式合法值为world/scenario/example/author_note；新资料采用world或scenario，其余为旧表现手法位置 |
| order | 可选有限数值 |
| activation | 可选对象，下列条件均可省略 |
| inclusionGroup / relatedCardIds | 可选字符串／同世界卡ID数组 |
| recursive / preventFurtherRecursion | 可选布尔 |
| stickyTurns / cooldownTurns | 可选整数0—8／0—16 |

activation.tasks合法值为origin/background/planning/horizon/rendering/dynamic/decision。keys与secondaryKeys为字符串数组（每项非空、最长120字符；斜线形式须为合法正则），selectiveLogic为and_any/and_all/not_any/not_all，scanDepth为整数0—12。还支持actIds、routeIds、factionIds、factIds、characterIds、locationIds、abilityIds字符串数组及factStatuses的open/resolved/blocked数组。

其中actIds、routeIds分别校验基础世界的mainlineActs、routeArcs，不能填IF幕ID或IF路线ID；未定义这些基础世界入口时省略。factionIds引用socialForces或narrativeFactions，relatedCardIds引用同世界已有卡。独立制度规则采用kind=world_rule、contextRole=knowledge。

事件组模式由作者引用供应：IF全局及当前幕引用用于幕初，事件单元引用用于本次行动；不经过 activation 关键词、关联扩展或 sticky 续留。`foundation` 仅用于所有路线都适用的公共基础；`world_rule` 表示制度规律，不表示全库常驻或更高的 system 权重。行动资料保持原类型，仅随当前单元进入动态材料。

## 粘贴位置

开发者自行放置上述文件。已有项目已经初始化时，还需手工把同一基础世界配置对象加入 `storage/custom-content.json` 的worlds数组；保留已有其他配置。新IF由目录发现，不需要在世界里登记路线列表。重启后端加载新资料。

交付时列明世界ID、资料卡ID及所需外部文件。只创作世界可以不创作IF；可游玩世界仍需至少一份有效IF及其引用的事件文件。
