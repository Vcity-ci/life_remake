# Docker 服务器部署

提供两个镜像目标：Node.js 后端和 Nginx 前端。Compose 默认以 cloud 运行，前后端同源，存档使用独立数据卷。游戏协议、模型职责和数值机制沿用项目实现。

## 启动

服务器需要 Docker Engine 与 Compose v2。在仓库根目录执行：

```sh
cp deploy/.env.example .env
# 编辑 .env，填写 CLOUD_MODEL_API_KEY、PUBLIC_ORIGIN 及模型参数
docker compose config --quiet
docker compose up -d --build
docker compose ps
```

不要用真实密钥构建镜像。根目录 .env 仅供 Compose 启动时读取，构建上下文不包含它；后端密钥不进入前端。多阶段构建只将编译产物和生产依赖放入运行镜像，后端使用 node 用户。

Compose 将前端发布在服务器的 `127.0.0.1:8080`，后台4000端口不发布。外部访问通过服务器上的 HTTPS 反向代理。PUBLIC_ORIGIN 填写玩家实际访问的来源，例如 `https://life.example.com`，不带路径或末尾斜杠。

## HTTPS 入口

cloud 的匿名会话 Cookie 带 Secure 标记。直接用公网 HTTP 访问不能正确维持会话，需先配置域名和 TLS。

例如，服务器已有 Nginx 和域名证书时，在其 HTTPS server 中转发：

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_read_timeout 600s;
    proxy_send_timeout 600s;
}
```

外层也需要关闭流式缓冲，并为请求保留足够超时。容器 Nginx 保留真实协议头，关闭 API 缓冲，转发 /health，并阻止公开访问管理接口；cloud 同时禁用本地作品库接口。

这份配置面向单台服务器。若 HTTPS 代理本身在其他容器，需调整网络和入口地址，不能把它的127.0.0.1当成宿主机。

## 数据、更新与备份

`life-data` 命名卷挂载到后端 `/app/storage`，保存匿名会话、人生与存档。它不会被打包进镜像。不要在更新时执行 `docker compose down -v`，除非确实要删除玩家数据。

更新代码后：

```sh
docker compose up -d --build
docker compose logs --tail=100 backend web
```

正式更新前，停止后端写入并备份数据卷；恢复备份时保留后端 node 用户对目录的写权限。运行中使用内容快照的存档不会因镜像中的IF变化而重写过去。

已有 storage/runtime-config.json 会优先于环境默认值，迁入旧数据时也要检查这份运行配置。新部署使用新数据卷即可从环境初始化。

当前存储为单实例文件库，不要将后端扩成多个共享同一卷的副本。公网玩家使用服务器配置的模型额度；GLOBAL_FLOW_CONCURRENCY 控制同时生成数量，访问控制和费用策略由部署者配置。

## 构建与验证

```sh
docker build --target backend -t life-remake-backend .
docker build --target web -t life-remake-web .
curl --fail http://127.0.0.1:8080/health
```

健康检查不调用模型。启用真实生成前，先核对页面、8条路线目录、cloud 的创作与管理接口关闭状态，以及浏览器经 HTTPS 建立会话的情况。实际生成会使用已配置的模型额度。

实现参考：[Docker 多阶段构建](https://docs.docker.com/build/building/multi-stage/)、[构建密钥](https://docs.docker.com/build/building/secrets/)、[Nginx 代理缓冲](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering)。
