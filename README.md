# 问道 · 天劫

1～4 人合作的国风修仙生存游戏。选一个门派进入青云竹海，收集自己的灵气，挑选功法。当前开发规则为 `0.8.0-dev`。

- **快速渡劫**默认开启。第 240 秒青鳞蛟王现身，五分钟内斩灭它即可渡劫。
- **[秘境寻仙](docs/game-design.md#秘境寻仙)** 约 15～21 分钟。主菜单切换后点「单人修炼」或「多人组队 → 创建房间」。每层投票选路三次，再挑战守关蛟王。留空种子随机开局，填入 `2026` 可在第一轮体验商人和阵眼试炼的选择。队友凭房间码加入即可。

试试让一位道友以玄冰诀减速，再由另一位用五雷正法传导。单人也能兼修两门功法接招。功法图鉴列出五种[五行联动](docs/game-design.md#五行相生)，结算和历练记录可展开查看联动伤害与协助。

## 用 Docker 启动

宿主机只需要 Docker Engine 或 Docker Desktop 和 Docker Compose v2，建议使用近期版本并启用 BuildKit。先进入项目根目录。开发环境首次启动需要联网下载镜像和 npm 依赖。

```sh
docker compose up --build
```

看到 gateway 启动后打开 http://localhost:3000 。想直接试玩成品，可改用下面的生产构建。两个环境使用相同的项目名、端口和战绩卷，切换前用当前环境的 down 命令停止服务。

```sh
docker compose -f compose.prod.yml up -d --build
docker compose -f compose.prod.yml ps
```

- 单人直接选「单人修炼」。多人由房主点「多人组队 → 创建房间」，队友在同一 Wi-Fi 下打开 http://房主电脑的局域网IPv4:3000 ，输入六位房间码并准备。浏览器地址中的主机以运行 Docker 的电脑为准。相同昵称也能加入。
- 电脑用 WASD 或方向键，手机在空白处拖动。自动攻击，走近青色灵气拾取。升级时点击选项或按 1 / 2 / 3，点「稍后」可收起。移动、出招和倒计时在选择期间继续。队友倒地后靠近三秒救援。
- 游客记录绑定当前站点的浏览器访客标识。换设备或清理站点数据前，可在「修行账号」绑定并妥善保管账号密钥。多开时额外标签页使用临时身份。刷新页面有 30 秒重连窗口。主动退出不能重入。对局存在服务器内存，重启会中断进行中的游戏。
- 网页、美术、字体和音效均本地提供。题字使用 Ma Shan Zheng 字体字形子集，许可证见 apps/web/public/art/OFL.txt。场景与精灵为本项目生成的原创游戏素材，音效由 Web Audio 合成。

## 开发与验证

```sh
docker compose logs -f server
docker compose exec server npm test
docker compose exec server npm run test:load
docker compose exec -e BASE_URL=http://gateway server node tests/live.mjs
docker compose down
```

容器内运行 live 测试时设置 BASE_URL 指向网关，详见测试报告。浏览器联测使用测试机上的 Chromium。依赖由 npm workspaces 管理，生产镜像用 Docker 多阶段构建。

- [安装、联机、备份和升级](docs/deployment.md)
- [玩法与数值](docs/game-design.md)
- [架构设计](docs/architecture.md) · [通信协议](docs/protocol.md)
- [玩法与公开运营路线](docs/roadmap.md)
- [验证报告](docs/testing.md)

当前面向可信局域网。公网服务、匹配、更多秘境场景和跨节点恢复列入后续版本。
