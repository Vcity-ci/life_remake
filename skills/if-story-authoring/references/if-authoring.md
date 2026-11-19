# IF文件合同

目标 `data/narratives/story-packs/<worldId>/<route>.json`，模板 [story-pack.example.json](../assets/templates/story-pack.example.json)。不嵌入worldCards或eventFlow对象；eventFlow由同ID聚合文件加载。

先取得所属世界定义、可用势力与资料卡ID。独立IF创作可以不交付事件组；声明eventFlowId时必须配有对应完整事件文件。

| 字段 | 类型、用途及约束 |
| --- | --- |
| version / id / revision / worldId | 必填2、非空唯一路线ID（最多160字符）、非空修订号、已有世界ID |
| name / tagline / summary | 必填非空字符串，玩家选线介绍 |
| centralConflict | 必填非空字符串，全局主要背景与持续矛盾；三幕围绕它承接 |
| entryLens | 非空字符串，兼容玩家人设与不同出生背景的入口 |
| focusForceIds | 仅非事件组流程使用的可选偏好引用；事件组IF不填写 |
| worldCardRefs | 可选所属世界卡ID数组，只引用，不复制正文 |
| eventFlowId | 可选；采用事件组时与IF.id及事件文件内部id完全一致，只用小写英文字母、数字、点或短横线 |
| acts | 必填，恰好三项，按幕序排列 |

每幕字段：

| 字段 | 合同 |
| --- | --- |
| id | 非空唯一，以`<IF.id>.`开头；事件actIds引用这里 |
| label | 非空幕名 |
| objective | 非空，当前矛盾下的整幕发展目标 |
| payoffMeaning | 非空实际收束标准；运行时原样转为closureMeaning |
| endingDirections | 可选本幕结局标准；good、normal、bad按本幕实际存在的等级填写，至少一项，已填数组非空；closureBoundary可选非空字符串。最后一幕必填 |
| entryRequirements | 非空对象，仅五属性intelligence/charisma/family/fortune/physique，数值有限且>0；是准入而非叙事结果 |
| worldCardRefs | 可选合法资料引用数组；事件组按作者引用供应 |
| focusForceIds | 仅非事件组流程使用的可选社会力量偏好引用 |

具体经历、行动结果和接续写入事件聚合文件。世界资料卡通过worldCardRefs引用，不在IF中复制正文。

事件组模式下，IF全局与当前幕的 `worldCardRefs` 是幕初资料的明确范围，另有世界中显式标记 `contextRole=foundation` 的公共基础资料；不是全库关键词检索的加分项。出生只取得全局引用与公共基础，幕初才加入当前幕引用。范围内 `kind=world_rule` 的规则原文由引擎保存为本幕规则，不让模型再挑一次。当前行动的方法与条件在事件单元 `worldCardRefs` 中引用。未采用事件组的旧流程保持原选择方式。

endingDirections只属于允许结束人生的对应幕，根级不填写。未配置的幕只判断payoffMeaning；新模板在最后一幕配置标准，也允许更早的幕提供适用标准。确定的事件终局使用结果ending字段，不需要把全局结局标准复制到每一幕。旧版本1快照只读，不迁移。

交付时列出所属世界、资料卡、事件文件及修订号，注明依赖由本次提供还是使用已有文件。
