# 问道 · 天劫协作开发规范

本仓库实现面向可信局域网的 1～4 人合作生存游戏。以下约定适用于整个仓库。默认用简体中文沟通、编写文档和玩家提示，代码标识符沿用英文。命令均在仓库根目录执行。

## 开始与交接

- 先看 `git status --short --branch` 和相关差异，读目标模块、对应测试及[项目说明](README.md)。保留已有改动，避免整文件格式化和无关重构。
- 分工时明确各自负责的文件和验收场景。涉及共享协议、数据库模型或依赖时，先对齐字段、兼容方式和修改范围，避免多人同时改写同一份定义或锁文件。
- 行为变化要配套更新测试和相关文档。[路线图](docs/roadmap.md)记录后续计划，判断当前行为时核对实现与测试。
- 交接时说明改了什么、运行过哪些命令、结果如何，以及未验证项和原因。涉及迁移或兼容性变化时，补充升级与回退方法。

## GitHub Flow

- `master` 是主分支，保持可部署。每项独立任务从最新的 `master` 创建短期开发分支，已有对应分支时继续使用。分支名简述改动目的，如 `docs/agents-guide`、`fix/room-reconnect`。
- 在开发分支上按逻辑拆分提交，不直接向 `master` 提交或推送。按路径暂存，使用 `git diff --cached` 和 `git diff --cached --check` 复核内容，沿用仓库配置的 Git 身份。
- 推送开发分支后，以 `master` 为目标发起 Pull Request（PR），说明改动目的、影响范围和验证结果。根据评审意见在原分支继续提交，待 CI 通过、评审意见处理完毕后合并。合并后可清理已完成的分支。
- 开发分支通过 PR 触发 CI，同一 PR 的新检查会取消旧检查。推送到 `master` 或推送 `v*` 版本标签时独立运行 CI。
- 自动化助手按用户授权执行 Git 操作。仅要求提交时，完成本地提交即可，推送、创建 PR、合并或删除分支需有相应授权。

## 模块分工

| 改动 | 代码入口 | 维护要点 |
| --- | --- | --- |
| 玩法与数值 | [game-config](packages/game-config/index.ts)、[game-core](packages/game-core/index.ts)、[realm.ts](packages/game-core/realm.ts) | 共享常量、功法与怪物配置、`Battle` 和三层秘境的路线、投票与试炼。同步[玩法说明](docs/game-design.md)。 |
| 房间与连接 | [service.ts](apps/server/src/service.ts)、[index.ts](apps/server/src/index.ts) | 前者管理 Fastify、Socket.IO、房间和对局调度，后者连接数据库并控制进程启停。 |
| 运营与举报 | [operations.ts](apps/server/src/operations.ts)、[Admin.vue](apps/web/src/Admin.vue)、[ReportPlayer.vue](apps/web/src/ReportPlayer.vue) | 运营统计、席位及告警口径见[部署指南](docs/deployment.md#运营管理)。管理凭据不进入游戏会话。举报核验同局战绩，处理结论不可覆盖。 |
| 通信 | [protocol](packages/protocol/index.ts)、[session.ts](apps/web/src/session.ts)、[commands.ts](apps/web/src/commands.ts) | 共享事件与数据类型，会话层收发消息，移动指令流负责编号、补发和确认历史。同步[通信协议](docs/protocol.md)。 |
| 界面与战场 | [App.vue](apps/web/src/App.vue)、[Party.vue](apps/web/src/Party.vue)、[Arena.vue](apps/web/src/Arena.vue)、[controls.ts](apps/web/src/controls.ts)、[field.ts](apps/web/src/field.ts)、[movement.ts](apps/web/src/movement.ts) | 分别负责菜单与房间、组队与邀请预览、战斗界面与输入事件、方向计算、Phaser 渲染、移动预测与插值。兼顾键盘和触控，卸载时清理监听、定时器和场景。 |
| 战绩 | [database](packages/database/index.ts)、[schema.prisma](packages/database/prisma/schema.prisma) | 用 Prisma 事务保存结算，按对局 ID 幂等写入。修改 `Record.stats` 的 JSON 结构时兼顾旧战绩读取。 |
| 部署 | [开发配置](compose.yml)、[生产配置](compose.prod.yml)、[Dockerfile](deploy/docker/Dockerfile)、[网关](deploy/nginx/gateway.conf) | 生产配置复用部分开发服务。变更时对照[系统架构](docs/architecture.md)和[部署指南](docs/deployment.md)。 |

## 编码与跨模块约定

- 使用严格模式 TypeScript、ESM 和 Vue 3 `<script setup lang="ts">`。遵循 [.prettierrc.json](.prettierrc.json) 的 110 列、单引号、无分号和无尾逗号设置。Shell 脚本保留 LF 换行。
- npm workspaces 共用根目录的 `package-lock.json`。通过 npm 更新依赖和锁文件，不提交 `node_modules/`、构建输出、截图、数据库备份或 `.env`。
- 服务端裁定移动、伤害、升级和结算。战斗核心保持独立，不引入 Vue、Phaser、网络或数据库依赖。用 `RATE` 驱动固定步长，通过 `Battle` 注入随机源，便于固定种子复测。
- 秘境路线和战斗使用独立随机序列。全程复用同一局和递增的逻辑步，投票按对局 ID、轮号和当前候选校验。修改选路时核对 [RouteBallot.vue](apps/web/src/RouteBallot.vue)、房主移交、超时、断线撤票和单人阵眼要求。用 `npm run test:balance -- --realm` 复测 24 局，用 `npm run test:load -- --realm` 测试阵眼试炼负载。
- [秘境统计](packages/game-core/realm-stats.ts)供历练记录与平衡复测共用。按对局汇总，跳过缺少分层数据的旧战绩。用 `npm run test:balance -- --longhu` 对照龙虎山单人两条路线与两种选牌策略，共 48 局。
- 增删功法时同步检查 `game-config` 的 `active`、`passive` 和 `traits`，当前显式列出七种主动功法。验证升级候选、主动功法上限、进化条件和图鉴分类。调整 `reactions` 时核对印记时限、同目标冷却、触发顺序和 [ReactionSummary.vue](apps/web/src/ReactionSummary.vue) 的贡献明细。联动伤害不能再次触发联动。
- 当前逻辑更新为 30 Hz，每两步发送一次快照。`shared()` 只构造公共数据，`frame()` 按玩家附加 `drops`、`options`、`ticket`、输入流 `stream` 和可选的移动确认 `input`。同一步只采用最新方向，执行后才确认 `seq`。输入时间只用于本人画面预测，保留旧网页的 `at` 兼容路径。选功法时校验本人候选项和票号，拒绝重复选择。
- 改 Socket.IO 事件时一起核对 `Requests`、`Notices`、服务端 `sock.use` 的参数数量与回调校验、事件处理函数和客户端调用。新增无载荷请求要检查 `noPayload` 列表。长轮询补发 `POST /api/input` 与 `player:input` 共用连接限频与序号校验。访客密钥 `auth.key` 和补发凭证 `inputToken` 不进日志、链接或广播。
- 前端通过 `shallowRef` 整体替换快照，避免逐帧深度监听实体列表。美术和字体资源随项目本地提供，保留[字体许可证](apps/web/public/art/OFL.txt)。替换精灵图时核对 `field.ts` 中的 `cuts` 裁切坐标。
- 修改数据库结构时，在 [migrations](packages/database/prisma/migrations) 新增迁移，保留已应用的历史文件。更新模型后执行 `npm run generate`。`npm run migrate` 会向目标库应用已有迁移，执行前核对 `DATABASE_URL`。

## 启动与数据保护

- **本地开发** 使用 Node.js 24 与 CI 对齐（项目最低 22.14）。首次安装或锁文件变化后依次运行 `npm ci`、`npm run generate`。类型检查、单元测试和负载测试可独立于 Docker 运行。
- **联机开发** 使用 Docker Compose v2。首次建库前按 [.env.example](.env.example) 配置本地 `.env`，设置随机数据库密码。运行 `docker compose up --build`，默认访问 `http://127.0.0.1:3000`，用 `/api/health` 检查服务和数据库。服务端热重载会中断内存中的对局。
- **切换环境** 开发与生产配置默认共用项目名、端口和战绩卷。先确认没有进行中的对局，再用当前配置执行 `down`。保留数据卷，避免 `down -v`。生产构建验证使用 `docker compose -f compose.prod.yml up -d --build --wait`。

## 按改动选择验证

代码改动先运行 `npm run check` 和 `npm test`。需要验证打包时运行 `npm run build`，其中已包含类型检查。修复缺陷时优先补能复现问题的回归用例。

| 改动范围 | 补充验证 |
| --- | --- |
| 战斗、功法、数值 | 用 [fixture.ts](tests/fixture.ts) 的固定种子在 [game.test.ts](tests/game.test.ts) 覆盖边界和整局结果。用 `npm run test:balance` 对比三门派单人和四人混编的 48 局表现。影响每帧计算或快照大小时运行 `npm run test:load`，比较 tick 耗时与每人流量。联动改动另跑 `npm run test:load -- --reactions` 检查五种联动的负载。 |
| 房间、重连、协议 | 在 [service.test.ts](tests/service.test.ts) 使用注入的内存存储，验证房间隔离、权限、断线恢复和过期释放。改动长轮询时运行 `npm run test:browser`，验证上一个 POST 等待响应期间仍能保活和松手。 |
| 界面、输入、渲染 | [movement.test.ts](tests/movement.test.ts) 验证不同刷新率和快照延迟下的逐帧位移、转向和停步。首次用 `npx playwright install chromium` 准备浏览器。启动网关后运行 `npm run test:browser`，检查桌面和触控截图。用 `node tests/render.mjs` 单独采样角色往返移动时的 Phaser 帧间隔、同步绘制耗时和长帧次数，无需网关。 |
| 结算、持久化、端到端联机 | 在隔离测试环境运行 `node tests/live.mjs`。它会用四名玩家跑一局、写入战绩并校验再战，耗时约五分钟。该脚本和浏览器联测均可通过 `BASE_URL` 指定网关。 |
| 仅文档 | 检查相对链接、命令与配置是否一致，复核差异和空白字符。 |

完整流程见 [CI 工作流](.github/workflows/ci.yml)和[验证记录](docs/testing.md)。脚本、模块边界或开发流程变化时，同步维护本文件。
