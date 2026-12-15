# V0.5 验证记录

测试环境为 Linux x86_64、Docker Engine 29.9.2（rootless VFS）、Compose 2.40.3、Node 24、PostgreSQL 17 及无头 Chromium。容器使用 node:24-alpine。以下为本轮观察结果，不承诺特定设备的性能。

## 功能

- Vitest 的 11 项测试通过。包括移动边界、独立拾取和三选一、三条进化、重复选择、满级候选、打断救援、胜负超时、固定种子完整单人通关、房间隔离、准备、转让、掉线重连和过期释放。
- Chromium 在四个独立存储上下文创建并加入房间，三名队友准备，房主开局。覆盖键盘与触控尺寸、重载恢复、退出后再开单人局。截图输出在 screenshots 目录。
- 通过 Nginx 与四个 Socket.IO 客户端按真实时钟跑完整局。第 240 秒蛟王现身，第 260 秒通关，四端结算一致。history 接口返回匹配的对局 UUID，数据库查到一场胜利与四条个人记录，原队再次准备开局成功。掉落与技能抽取含随机性，再次测试可能战败。

## 性能

- tests/bench.ts 在单房间持续补充至 150 只怪，四名角色同时施法，模拟 45 秒。包括每两次逻辑更新为各玩家生成 JSON。一次隔离测试的 tick 耗时中位数 0.48 ms、p95 1.05 ms、p99 2.16 ms，最大 4.20 ms。并行构建镜像时另一次 p95 1.95 ms，最大 29.32 ms。30 Hz 每步预算约 33.3 ms。JSON 平均每名玩家约 254 KiB/s，不含传输协议开销。公网前应优先压缩和裁剪可见对象。
- [移动回归测试](../tests/movement.test.ts) 按模拟时钟检查本机和队友逐帧位移，覆盖快照迟到、合并到达、断流、松手即停、直角转弯、反向键重叠、摇杆轻推与长拖回拨。
- tests/render.mjs 使用相同 Phaser 渲染器和合成的 15 Hz 位置快照，四个角色、150 只怪，预热后采样五秒。脚本现让本机角色往返移动，覆盖镜头跟随。此前角色静止时，1366×768 视口约 56.5 次动画帧回调/秒，390×844 约 55.5 次/秒。这是浏览器调度采样，不代表实体手机的 GPU、发热或弱网表现。桌面稳定 60 FPS 仍需实机调优。
- 尚未验证跨物理设备局域网、移动网络切换、百人以上并发和多节点容灾。

## 复测

开发容器可直接运行 npm test 和 npm run test:load。若使用本地 Node 24，先在项目根目录执行以下命令。浏览器和实时联测要求已启动 Docker 服务。可用 BASE_URL 指向其他端口，默认 http://127.0.0.1:3000 。浏览器测试优先使用 CHROMIUM 指定路径，随后尝试 /usr/bin/chromium 或 Playwright 自带浏览器。

```sh
npm ci
npm run generate
npm run build
npm test
npm run test:load
npx playwright install chromium
npm run test:browser
node tests/render.mjs
node tests/live.mjs
```

实时联测最长需约五分钟，会在本地数据库写入测试访客和战绩。CI 使用隔离实例。

## CI 触发验证

在 GitHub Actions 的 `Verify Wendao` 运行记录中，按分支、提交和事件核对以下场景。

- 推送尚未创建 PR 的开发分支时不触发检查。创建或重新打开 PR 时，各触发一次 `pull_request`。
- 向已有 PR 的开发分支推送新提交时，只触发一次 `pull_request`。同一 PR 的旧检查若仍在运行，应被取消，其他 PR 的检查继续运行。
- 合并到 `master` 后单独触发一次 `push`。推送 `v*` 版本标签时触发一次 `push`，成功后应有包含 `images.tar.gz` 的 `wendao` 产物。其他标签不触发检查。

## 容器与恢复验证

开发环境初始化任务成功执行初始迁移。生产构建中的 npm ci、Prisma 生成、类型检查、Vue 与服务端编译、生产依赖裁剪均通过。云机使用约 8 GiB 的共享磁盘和逐层复制的 VFS。BuildKit 在写入并标记三份本地镜像后，保存临时描述符时报 no space left on device，构建命令返回非零。没有在这台机器上验证生产的一条命令从空缓存到启动。使用已有标签依次启动生产数据库、前端、迁移任务，等待迁移成功并移除已退出的迁移容器，再启动 server 和 gateway。生产环境四个长期服务全部 healthy，页面、健康接口和四浏览器用例均通过。

验证从开发切换到生产后战绩表仍有 4 行。使用 pg_dump -Fc 备份，在独立 wendao_check 库执行 pg_restore --exit-on-error，并核对恢复后的 Record 表同样有 4 行。生产镜像的运行时与迁移任务采用同一个构建目标。若在类似的小型 VFS 环境部署，请优先预留充足磁盘或改用支持写时复制的 Docker 存储驱动。不要删除数据卷排查构建问题。
