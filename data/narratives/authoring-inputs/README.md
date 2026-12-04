# 六条人生IF的创作输入

本目录保存当前内置路线的创作输入，采用现有[创作接口](../../../docs/IF_AUTHORING.md)，不增加运行时字段。规划器读取世界背景、奇遇材料、作者最终目标、可选的人生设想及已有定稿，先组织三段人生发展，再分配特色素材，生成版本5的完整IF。运行时只读取发布目录中的定稿文件。

| 输入 | 素材来源 | 定稿位置 |
| --- | --- | --- |
| [江湖宗师](ancient.jianghu-master.json) | 作者审定的回风剑、六合拳、连环刀、公孙拙、岳沉舟与照川残卷 | [发布IF](../story-packs/ancient/jianghu-master.json) |
| [庙堂权臣](ancient.court-minister.json) | 科举入仕目标，以及周廷玉、曹淳、登闻鼓与许氏船盟 | [发布IF](../story-packs/ancient/court-minister.json) |
| [宗门问道](fantasy.sect-ascendant.json) | 青衡照神经、七曜剑阵、千灯玉树，与玄烛女修亦敌亦侣、携手立道飞升 | [发布IF](../story-packs/fantasy/sect-ascendant.json) |
| [散修天路](fantasy.wandering-cultivator.json) | 渡劫升境、凝元丹、鬼级且无负面效果的照魂镜，以及大敌赵无咎 | [发布IF](../story-packs/fantasy/wandering-cultivator.json) |
| [封祟定苍溟](fantasy.otherkin-bond.json) | 海族、岩族、裂海诡母及三柱、天枢圣所与大狩猎；从修行成长走向团结各族、封印邪祟 | [发布IF](../story-packs/fantasy/otherkin-bond.json) |
| [人生重启](modern.second-start.json) | 1990年东洲背景、南港信息港、天工计算卡、陆景川与LLM | [发布IF](../story-packs/modern/second-start.json) |

输入采用作者审定的目标与奇遇，结合现有世界背景，不复制旧IF正文、收束限制、事件接续或协议说明。现代背景沿用现行1990年东洲设定。路线名称与第三幕目标由作者确定，文风及三幕其余内容由规划器补齐。

江湖采用已批准的《照川归潮录》，散修采用已批准的《散修渡劫录》。结盟路线于2026-12-04采用完整试跑后的《封祟定苍溟》，修订号4.0.0，沿用`fantasy.otherkin-bond`及原幕ID。其余路线保持2026-12-02定稿。结盟路线的原始创作记录与实测分别保留在本地忽略目录`storage/otherkin-seal-goal-20261204/`及`storage/otherkin-seal-goal-play-20261204/`；此前生成记录仍原样保留。本目录中的名称与修订号用于维护当前发布稿，不改写历史调用记录。公开文件不含密钥。

这些输入可作为创作广场或现有补缺接口的素材参考；生成后先预览、再保存为新作品，不自动替换发布IF。生成内容是否有足够的故事厚度、实际会否空转或重复，需要后续真实对局另验。
