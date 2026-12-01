# Life Remake 文档

想先看看游戏？返回[产品首页](../README.md)。

## 玩家

| 文档 | 你可以在这里找到 |
| --- | --- |
| [游玩指南](USAGE_FLOW.md) | 选择世界、创建角色、作出抉择、存档与查看结局 |
| [八条人生路线](IF_CATALOG.md) | 三个世界的题材与路线特色 |
| [模型与部署配置](CONFIG_GUIDE.md) | local／cloud 的连接方式、模型用量与数据保存 |

## 创作者

| 文档 | 你可以在这里找到 |
| --- | --- |
| [创作自己的 IF](IF_AUTHORING.md) | 创作广场、作品库、导出与补缺接口 |
| [世界与 IF 内容合同](LIFE_RESTART.md#内容合同) | 当前字段、JSON 骨架及材料供应 |
| [创作输入示例](../data/narratives/authoring-inputs/README.md) | 六条内置路线使用的世界、奇遇与目标输入 |

## 开发者

| 文档 | 内容 |
| --- | --- |
| [多 Agent 协作架构](ARCHITECTURE.md) | 职责、调度、引擎裁决、记忆与展示隔离 |
| [Docker 部署](DEPLOYMENT.md) | cloud 镜像、HTTPS反向代理、流式响应与数据卷 |
| [人生循环与内容合同](LIFE_RESTART.md) | 生效版本、请求、提交、换幕、检定和终局 |
| [前端说明](../apps/frontend/README.md) | 连接、界面状态、创作入口与旧存档显示 |
| [仓库文件与数据](REPOSITORY_HYGIENE.md) | 源码、私有作品、凭据、构建产物与验证脚本 |
| [发布前检查](GITHUB_RELEASE_CHECKLIST.md) | 链接、图片、构建与提交范围检查 |
| [更新日志](CHANGELOG.md) | 带时间标记的历史变更 |

当前新局使用运行版本29、世界合同10、IF合同5。旧实现通过 Git 历史查阅；保留的旧代码、素材及回归夹具不属于新局创作流程。
