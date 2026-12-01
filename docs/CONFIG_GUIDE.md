# 模型与部署配置

Life Remake 使用支持工具调用的 OpenAI 兼容模型服务。后端适配 Chat Completions 与 Responses；实际可用路径取决于服务商。

## local 与 cloud

| | local：自己运行 | cloud：由部署者提供服务 |
| --- | --- | --- |
| 模型连接 | 玩家在设置中保存当前会话连接 | 服务器配置，玩家无需填写密钥 |
| 创作广场 | 可用，作品保存在这台安装中 | 不开放 |
| 模型用量 | 设置中查看 | 设置中查看 |
| 游戏数据 | 所连接后端的 storage 目录 | 部署后端的 storage 目录 |

local 是安装级作品库，不是账户私有云空间；连接同一 local 服务的浏览器可以看到同一作品库。

## 本地连接

在仓库根目录运行 `start-local.bat`，浏览器打开 `http://localhost:5173`。设置中填写：

| 字段 | 填写方式 |
| --- | --- |
| API 地址 | 服务商的兼容接口基础地址 |
| 模型名称 | 服务商实际提供的模型 ID |
| API Key | 该服务的密钥 |
| 接口类型 | Chat Completions 或 Responses，与服务商保持一致 |
| 高级连接 | 按需调整温度与超时 |

点击保存后应用。取消或保存失败会保留之前的连接。连接参数可在本浏览器复用；密钥只保存在后端进程中的会话环境，不写入浏览器配置或游戏存档。重启服务后需要重新提供密钥。

启动脚本会在缺依赖时安装，并在缺少后端环境文件时复制空密钥模板。脚本也会尝试结束占用5173、4000端口的进程；需要自行管理端口时，使用首页的手动启动步骤。

## 云端配置

容器部署可直接使用[Docker与Compose指南](DEPLOYMENT.md)。

在 `apps/backend/.env` 中设置服务器密钥及模型参数。字段骨架见[环境模板](../apps/backend/.env.example)：

```dotenv
DEPLOY_MODE=cloud
CLOUD_MODEL_API_KEY=
DEFAULT_PROVIDER_BASE_URL=https://your-provider.example
DEFAULT_PROVIDER_MODEL=your-model-id
DEFAULT_PROVIDER_API_PATH=/chat/completions
CORS_ORIGIN=https://your-frontend.example
```

将空值和示例地址替换为实际配置。可用 `start-cloud.bat` 启动开发链路；正式部署构建后启动后端并托管前端静态文件。后端端口由 `PORT` 指定，前端 API 地址由其 Vite 环境配置决定。跨域部署保持 `CORS_ORIGIN` 与实际前端来源一致，保留会话 Cookie。

默认模型参数由 `DEFAULT_PROVIDER_*` 环境变量提供；已有安装的 `storage/runtime-config.json` 会优先作为运行配置读取。修改环境默认值时注意这份文件，不要误以为一定覆盖了已有配置。玩家设置不提供全局内容或运行参数编辑。

## 用量与请求

设置中的用量面板沿用服务商返回的统计，展示调用和 token 消耗。一次玩家操作可能包含正文、属性结算、目标观察等多个请求；各职责按需要调用。

模型会接收人设、天赋、属性、当前世界与 IF 材料，以及叙事所需的实际经历。创作调用接收作者填写的背景、目标与素材。费用与数据处理按你配置的服务执行。

## 存档与作品

| 位置 | 内容 |
| --- | --- |
| `storage/anonymous-game-store.json` | 匿名会话、当前人生、存档及恢复所需数据 |
| `storage/local-if/` | local 创作广场的安装级作品库 |
| `storage/runtime-config.json` | 安装的运行配置 |
| `storage/custom-content.json` | 已有内容配置；需要与发布世界配置一同维护 |
| `storage/backups/` | 配置等本地备份 |

默认会话保留30天，运行局7天、手动存档180天，每会话最多5个手动存档，可由 `ANONYMOUS_*` 环境变量调整。到期行为与浏览器会话不同，长期留存请单独备份后端数据。

本地作品不随匿名会话过期或重置而删除。开局后，IF 与自创背景随存档保存，之后删除作品库条目不影响已经开始或保存的人生。

当前文件存储适用于单后端实例。部署时持久化并备份 `storage/`；该目录被 Git 忽略，源码仓库不能代替玩家数据备份。

## 修改世界与路线

内置世界来自 `data/worlds/` 与 `data/narratives/*.story.json`，IF 来自 `data/narratives/story-packs/`。修改后重启后端，以新局使用新内容；进行中的人生沿用自己的快照。

已有安装若曾定制 `storage/custom-content.json`，需同步检查其中的世界列表。新路线的制作与导出见[创作指南](IF_AUTHORING.md)，字段见[内容合同](LIFE_RESTART.md#内容合同)。
