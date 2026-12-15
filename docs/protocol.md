# 通信协议 · 0.7 开发版

HTTP GET /api/health 执行一次数据库检查，正常返回 status=ok 和规则版本。Socket.IO 4 默认路径 /socket.io/，使用同源连接并支持 WebSocket 升级。共享类型见 [packages/protocol](../packages/protocol/index.ts)。访客握手使用 auth.key，已绑定账号使用 auth.account，二者互斥，均为 24 字节随机数的十六进制表示。服务器只将公共玩家 ID 发给同房玩家。不要在日志或分享链接中暴露密钥。

## 客户端发送

除移动指令外均须附带回调。变更成功时回调无错误，失败时返回中文提示。客户端等待四秒。每个包最多 2048 字节，每连接每秒处理最多 100 个入站事件。

| 事件 | 参数与行为 |
| --- | --- |
| account:bind | 在房间外用 key 将当前游客绑定至新账号，保留原玩家 ID |
| room:create | name、可选 solo、sect、relic。单人直接开局，否则进入六位数字房间 |
| room:join | name、code、可选 sect、relic。仅大厅可加入，最多四人 |
| room:loadout | 在大厅设置 sect 和 relic，服务器校验解锁状态，非房主变更后需重新准备 |
| room:ready | 布尔值。房主默认准备 |
| room:leave | 退出并释放席位，主动退出不触发重连 |
| game:start | 限房主且全员在线并已准备 |
| player:input | x、y 为方向分量，可选 at 标记方向变化时间。按键变化、摇杆起步、直角或反向转弯、松手立即发送，同向微调在一个逻辑步内合并。方向变化使用普通发送，持续移动时每 50 ms 重发的相同输入可丢弃。停止后取消待发输入。服务器归一化并在超过 400 ms 未收到输入时停止移动 |
| skill:choose | art 是功法键，ticket 必须等于本人当前牌组序号且选项在候选内 |
| game:again | 结算后仅房主可发。单人直接开新局，多人全队回大厅重新准备 |
| history | 回调返回当前访客最近 20 场，按结算时间倒序 |

## 服务端发送

- welcome 携带公共玩家 ID。profile 提供绑定状态和成就列表，结算写入后按玩家刷新。room:state 包含 code、host、phase 和成员。phase 依次为 lobby、play、end，退出后房间为 null。
- game:snapshot 每两次逻辑更新发一次，可丢弃过期快照。公共字段含 time、players、enemies、shots、zones、fx。各自附加 drops、options、ticket 和可选的 input。客户端只发送移动意图和选择，经验、冷却和战绩均由服务器计算。
- game:result 包括 id、won、reason、seconds、at 和 team。team 按成员给出门派、法宝、伤害、承伤、击杀、救援、治疗、等级、功法和联动贡献。notice 表示可展示的异常信息。
- 断开后立即停止控制该角色，30 秒内凭原密钥返回。房主掉线时转让给首位在线队友。过期后释放成员，空房销毁。当前没有跨进程恢复。

## 移动确认

- 浏览器在方向或幅度变化时生成递增的 `at`，取自本页的 `performance.now()`，单位为整数毫秒。松手也会生成新标记，同方向保活沿用原值。
- 服务端只在本人的快照中回传 `input: { at, tick }`。`tick` 是首次接收这个标记时已完成的逻辑步数，下一步开始使用该方向。重复保活保留原来的 `tick`。断线或输入超时会清空确认。
- `at` 必须是非负安全整数。缺失或无效时仍按有效的方向分量移动，快照省略 `input`。服务器始终按固定步长计算位置，客户端时间不影响速度、碰撞和拾取。
- 旧网页可以继续只发送 `x`、`y`。新网页连旧服务端时沿用快照时间预测。升级或回退无需改库，待对局结束后切换服务端、刷新网页即可。

## 五行联动

联动由服务器按命中顺序和目标状态裁定，沿用已有事件。客户端无需发送联动请求。规则见[玩法说明](game-design.md#五行相生)。

- `game:snapshot.enemies` 沿用 `ice` 和 `fire`，飞花印记和泥沼减速生效时分别附加 `seeded: true` 和 `mired: true`。印记来源、过期时间和冷却保留在战斗核心。
- `fx[].kind` 增加 `conduct`、`wildfire`、`shatter`、`mire`、`melt`。每个受影响目标一条效果，`x`、`y` 为受击位置，`value` 为实际联动伤害，波及目标另带 `from` 表示主目标位置。
- `game:result` 和 `history` 的 `team[].reactions` 按联动类型和协助者合并。触发者为该成员的 `id`，每项含 `kind`、`assist`（队友公共 ID，自行触发时为 `null`）、`count`（触发次数）和 `damage`（含波及伤害）。协助次数取全队 `assist` 等于本人 ID 的条目之和。联动伤害已包含在触发者总伤害中。
- 贡献明细只随结算和历史返回。沿用 `Record.stats` JSON，读取缺少该字段的旧战绩时补空数组。由 0.6 开发版升级或回退时，等对局结束后同步切换前后端并刷新页面即可，无需改表或重写历史。
