# 通信协议 · 0.5

HTTP GET /api/health 执行一次数据库检查，正常返回 status=ok 和版本。Socket.IO 4 默认路径 /socket.io/，使用同源连接并支持 WebSocket 升级。共享类型见 packages/protocol。握手 auth.key 是客户端安全随机生成的 24 字节十六进制访客密钥。服务器只将 SHA-256 截断后的公共 ID 发给同房玩家。不要在日志或分享链接中暴露密钥。

## 客户端发送

除移动指令外均须附带回调。变更成功时回调无错误，失败时返回中文提示。客户端等待四秒。每个包最多 2048 字节，每连接每秒处理最多 100 个入站事件。

| 事件 | 参数与行为 |
| --- | --- |
| room:create | name、可选 solo。单人直接开局，否则进入六位数字房间 |
| room:join | name、code。仅大厅可加入，最多四人 |
| room:ready | 布尔值。房主默认准备 |
| room:leave | 退出并释放席位，主动退出不触发重连 |
| game:start | 限房主且全员在线并已准备 |
| player:input | x、y 为方向分量。按键变化、摇杆起步、直角或反向转弯、松手立即发送，同向微调在一个逻辑步内合并。方向变化使用普通发送，持续移动时每 50 ms 重发的相同输入可丢弃。停止后取消待发输入。服务器归一化并在超过 400 ms 未收到输入时停止移动 |
| skill:choose | art 是功法键，ticket 必须等于本人当前牌组序号且选项在候选内 |
| game:again | 结算后仅房主可发。单人直接开新局，多人全队回大厅重新准备 |
| history | 回调返回当前访客最近 20 场，按结算时间倒序 |

## 服务端发送

- welcome 携带公共玩家 ID。room:state 包含 code、host、phase 和成员。phase 依次为 lobby、play、end，退出后房间为 null。
- game:snapshot 每两次逻辑更新发一次，可丢弃过期快照。公共字段含 time、players、enemies、shots、zones、fx。各自附加 drops、options 和 ticket。客户端只发送移动意图和选择，经验、冷却和战绩均由服务器计算。
- game:result 包括 id、won、reason、seconds、at 和 team。team 按成员给出伤害、承伤、击杀、救援、等级和功法。notice 表示可展示的异常信息。
- 断开后立即停止控制该角色，30 秒内凭原密钥返回。房主掉线时转让给首位在线队友。过期后释放成员，空房销毁。当前没有跨进程恢复。
