# Docker 开发、部署与数据管理

## 首次启动

1. 安装 Docker Engine 或 Docker Desktop，使用 Linux 容器与 Compose v2。进入解压后的 wendao 目录。确保本机 3000 端口空闲；如冲突可在 .env 设置 PORT=3100。
2. 首次创建卷前复制 .env.example 为 .env 并设置随机的 POSTGRES_PASSWORD，建议用 32 位以上十六进制字符串。不要提交 .env。缺省值仅供可信开发环境。已初始化数据库的密码不会因修改 .env 自动更改。
3. 开发运行 `docker compose up --build`。开发应用直接使用 Node 24 Alpine 官方镜像，初始化任务依据锁文件和 Prisma 模型摘要更新共享依赖卷，自动生成客户端并部署迁移，之后启动前后端及网关。开发机修改代码会触发热更新。后端重载中断对局，改动依赖或模型后重新运行启动命令。
4. 生产运行 `docker compose -f compose.prod.yml up -d --build`。此配置通过 extends 引用 compose.yml，保留两份文件和 deploy/nginx/gateway.conf。迁移容器退出码 0 属于正常状态。构建使用 BuildKit；镜像和 npm 依赖下载需联网。完成后游戏资源均在本机。
5. 检查 `docker compose -f compose.prod.yml ps -a` 和 `curl http://127.0.0.1:3000/api/health`。查看日志用 `docker compose -f compose.prod.yml logs --tail=100 server migrate`。开发环境命令省略 -f compose.prod.yml。

## 好友联机

房主用 Windows ipconfig、macOS 网络设置或 Linux hostname -I 查看局域网 IPv4。假如地址为 192.168.1.20，手机连同一 Wi-Fi 后浏览器访问 http://192.168.1.20:3000 。只有房主需要启动 Docker。所有玩家应使用同一个运行实例，六位房间码仅在当前大厅有效。

邀请链接沿用房主浏览器中的地址。跨设备分享时，房主也要使用可达的局域网地址。若浏览器限制剪贴板权限，可手动复制链接或改发房间码。链接仅向受邀者分享，账号密钥须单独保管。

- 网页打不开时先查健康状态，再确认防火墙允许私人网络 TCP 3000 入站。访客 Wi-Fi 常启用设备隔离。手机上的 localhost 指手机自身。
- 能开页面但一直重连时确认网关支持 /socket.io/ 的 Upgrade 与长轮询，查看 server 日志。服务器重启后需要重新建房。
- 若开发服务首次启动出现 TLS 信任问题，请使用公司或平台提供的 CA，通过只读挂载并设置初始化任务 NODE_EXTRA_CA_CERTS。生产构建可使用 Dockerfile 预留的 BuildKit secret proxy_ca。保留 TLS 校验。
- 不要直接将开发端口映射到公网。公开测试前须补齐账号认证、HTTPS/WSS、入口限流、房间访问控制与容量监控。

## 从 0.8 升级至 0.9

等对局结束后备份数据库。确认目标库，使用新版本按上面的启动流程生成 Prisma 客户端并执行迁移，再同步切换服务端和网页，刷新浏览器。[新增迁移](../packages/database/prisma/migrations/20261218000000_account_preferences/migration.sql)只给 Account 增加可空的 preferences 列，旧账号首次同步前没有服务器配装，战绩无需改写。旧网页仍可凭房间码加入。

回退时等待对局结束，切回原版本的前后端及对应 Prisma 客户端。保留新列和迁移记录，旧服务会忽略该列。回退期间道号与配装只在设备上变更，重新升级后登录会读取上一次服务器同步值。

## 停止、备份与恢复

普通停止命令保留卷。不要在需要保留历史战绩时使用 down -v。切换配置前先等待进行中的游戏结束，然后用当前配置执行 down。

```sh
docker compose -f compose.prod.yml exec -T postgres pg_dump -Fc -U wendao -d wendao > wendao.dump
docker compose -f compose.prod.yml down
```

把备份和 .env 分开妥善保管。恢复前先在测试库验证，保留当前库单独备份。以下命令只写入新建的 wendao_check 测试库。

```sh
docker compose -f compose.prod.yml up -d --wait postgres
docker compose -f compose.prod.yml exec -T postgres createdb -U wendao wendao_check
docker compose -f compose.prod.yml exec -T postgres pg_restore --exit-on-error --no-owner -U wendao -d wendao_check < wendao.dump
docker compose -f compose.prod.yml exec -T postgres psql -U wendao -d wendao_check -c 'SELECT count(*) FROM "Battle"'
```

正式恢复时，先停止 gateway、server 和 web，备份当前库并确认目标。以下命令会用备份替换目标库内对应对象。

```sh
docker compose -f compose.prod.yml exec -T postgres pg_restore --clean --if-exists --single-transaction --no-owner -U wendao -d wendao < wendao.dump
docker compose -f compose.prod.yml up -d
```

升级前备份并保留原发布包和镜像标签。若数据库模型兼容，可切回原发布包重新构建。若不兼容，先恢复升级前的数据，再切回对应版本。当前 schema 在 packages/database/prisma，生产迁移按 migrations 目录顺序执行。

[CI](../.github/workflows/ci.yml) 在创建或重新打开 PR、向已有 PR 推送新提交时运行。推送到 `master` 或推送 `v*` 版本标签时独立运行，版本标签还会将三个构建镜像打包为工作流产物。

### 低磁盘环境下分步启动

当机器已具备同版本的全部镜像，且 VFS 无法同时保留迁移和应用容器，可分步执行。先确认镜像来源与版本，确认迁移退出成功后才运行最后一条命令。下列步骤不构建镜像。

```sh
docker compose -f compose.prod.yml up -d --wait --no-build postgres web
docker compose -f compose.prod.yml run --rm --no-deps migrate
docker compose -f compose.prod.yml up -d --no-build --no-deps server gateway
```
