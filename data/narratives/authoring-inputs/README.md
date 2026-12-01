# 六条人生IF的创作输入

本目录保存2026-12-01作者确认后的补缺输入，采用现有[创作接口](../../../docs/IF_AUTHORING.md)，不增加运行时字段。规划器读取世界背景、以下奇遇材料、作者最终目标及已有名称，生成版本5的完整IF。运行时只读取发布目录中的定稿文件。

| 输入 | 素材来源 | 定稿位置 |
| --- | --- | --- |
| [江湖宗师](ancient.jianghu-master.json) | 古代江湖资料中的三家师承、鸣岳、丹溪医舍、顾照川遗学与武林会 | [发布IF](../story-packs/ancient/jianghu-master.json) |
| [庙堂权臣](ancient.court-minister.json) | 古代中枢人物、任官资料、宫禁与东洲海商 | [发布IF](../story-packs/ancient/court-minister.json) |
| [宗门问道](fantasy.sect-ascendant.json) | 天枢旧盟、三大道统、镇诡司、尸岭与表里世界 | [发布IF](../story-packs/fantasy/sect-ascendant.json) |
| [散修天路](fantasy.wandering-cultivator.json) | 沧溟海眼、海外仙山、散修坊市、修行与器物资料 | [发布IF](../story-packs/fantasy/wandering-cultivator.json) |
| [异族盟约](fantasy.otherkin-bond.json) | 冥荒、海族、荒民、异种、跨族通路与诡域危机 | [发布IF](../story-packs/fantasy/otherkin-bond.json) |
| [人生重启](modern.second-start.json) | 作者定稿的1990年东洲背景、带记忆出生，以及互联网、移动互联网、AI机遇 | [发布IF](../story-packs/modern/second-start.json) |

来源为旧稿的具体世界事实及相容的事物补充，不复制旧收束限制、事件接续或协议说明。现代背景按作者本轮1990年原文采用，不使用前案中的2007年。路线名称与第三幕目标由作者确定，其他缺项由规划器生成。

每份输入各完成一次有效DeepSeek调用，关闭思考。完整请求、返回和用量保存在本地忽略目录`storage/if-catalog-20261201/generated/`；前面三份沙箱连接失败记录另留`error.json`，未取得模型返回。公开文件不含密钥。

这些输入可作为创作广场或现有补缺接口的素材参考；生成后先预览、再保存为新作品，不自动替换发布IF。生成内容是否有足够的故事厚度、实际会否空转或重复，需要后续真实对局另验。
