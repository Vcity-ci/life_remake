# 仓库文件与本地数据

Git 保存源码、内置内容和文档；玩家人生、私人作品与模型连接留在本地存储。发布前检查实际差异，不整体添加运行目录。

## 发布什么

| 文件 | 处理 |
| --- | --- |
| apps、packages 中的源码与手写类型 | 提交，关联的新模块与类型一同纳入 |
| data 中的内置世界、IF 与必要回归夹具 | 提交；归档目录不作为新局发布目录 |
| scripts/export-narrative-story.mjs | 提交，保留存档正文导出工具 |
| 其他 .mjs 验证、回放、实验脚本与本地美化 skill | 忽略，本地文件保留 |
| 文档、SVG 与选定截图 | 提交，只加入需要的公开图片 |
| 空密钥 .env.example 与公开前端环境默认值 | 提交 |
| node_modules、dist、缓存、构建生成物 | 忽略 |
| storage、Material、真实 .env 和凭据 | 忽略 |

前端与共享源码旁生成的 .js、.d.ts 不作为源码提交。前端的 vite-env.d.ts、types 中手写声明，以及后端手写类型继续保留，不用全局 *.d.ts、*.txt 或 *.json 隐藏有效文件。

## 数据归属

`storage/anonymous-game-store.json` 保存匿名人生与存档；`storage/local-if/` 是当前安装的创作作品库。作品不是仓库内置内容，也不会因匿名会话重置而删除。两者都需要独立持久化和备份，Git 不备份这些数据。

会话 API Key 保存在后端进程内存中，不写入游戏存档；浏览器保留非密钥连接参数。请求抓包可能包含完整人物设定和故事，即使没有 key，也不整批公开。

本地资料在 .gitignore 中被忽略，不代表已经跟踪过的文件会自动退出索引。用 `git ls-files -ci --exclude-standard` 检查例外，逐项处理，保留需要的本地原件。

## 选取公开截图

发布图片放在 `docs/assets/readme/screenshots/`，在 .gitignore 中逐个允许。检查画面不含密钥、恢复码、模型连接配置、调试载荷或私人信息。

允许裁切、拼版与标注，但不修改实际正文、年龄、属性和掷点。真实对局与模拟界面示意分别说明，记录来源见[截图清单](assets/readme/screenshots/README.md)。不要强制添加整个 Material 或 storage。

## 验证与导出

普通回归和构建不调用付费模型：

```powershell
npm test -w @reroll/backend
npm run build
```

| 工具 | 用途 |
| --- | --- |
| `scripts/export-narrative-story.mjs` | 将已有存档导出为正文；不调用模型 |

在仓库根目录执行导出：

```powershell
node scripts/export-narrative-story.mjs storage/path/to/run.json
```

正文写入存档所在目录的 story.md。导出文件、原始请求与返回、一次性报告及补丁留在 storage。

前端 .mjs 测试、独立试跑和历史回放脚本只在本地保留，不作为仓库运行或发布检查入口；对应的前端 test 命令已退出。正常服务继续使用首页启动步骤，IF 创作使用创作广场或现有补缺接口。

## 检查忽略范围

```powershell
git status --short
git diff --stat
git diff --cached --stat
git ls-files -ci --exclude-standard
git check-ignore --no-index -v Material/ak.txt storage/anonymous-game-store.json apps/frontend/src/App.js
```

公开 SVG 不加载脚本、远程图片或字体。文档只链接可提交的内容，不能依赖个人磁盘绝对路径。更多检查见[发布前核对](GITHUB_RELEASE_CHECKLIST.md)。
