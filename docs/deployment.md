# 试玩环境部署

入口：https://mahjong.nederlands.com.cn

服务器：阿里云北京区 `sisu-dutch-server`。联机理牌首版为 `fd2e5bda055cfe26815568a2fec27531b9a3eab0`；当前实际版本以 `readlink -f /srv/wenzhou-mahjong/current` 为准。

运行方式为官方 Node.js 24.23.0 + systemd + Nginx。该服务器无法连接 Docker Hub，因此本次没有使用容器；运行时通过 Node.js 官方发布的 SHA-256 清单校验。应用依赖安装和构建以独立的 `wenzhou-mahjong` 用户执行。

- 服务名：`wenzhou-mahjong.service`，开机启动、异常退出重启。
- 内部地址：`127.0.0.1:8787`；公网仅通过 Nginx 的 HTTPS 与 WebSocket 代理访问。
- 发布目录：`/srv/wenzhou-mahjong/releases/<commit>`；当前版本链接：`/srv/wenzhou-mahjong/current`。
- Node 路径：`/opt/wenzhou-mahjong/node/bin/node`。
- 房间数据库：`/var/lib/wenzhou-mahjong/mahjong.db`；目录权限 0700，写入文件采用 0077 umask。
- 资源上限：768 MiB 内存、1 个 CPU 核心额度、128 个任务；没有修改原网站服务的资源设置。
- Nginx 配置：`/etc/nginx/sites-available/wenzhou-mahjong`。现有 `nederlands.com.cn` 网站配置保持原样。
- HTTPS 证书：Let's Encrypt；`certbot.timer` 自动续期，部署钩子在证书续期后验证并重载 Nginx。

配置副本见 [systemd 单元](../deploy/wenzhou-mahjong.service) 与 [Nginx 配置](../deploy/nginx.conf)。不包含任何私钥或云账号凭证。

## 房间弹幕

客户端从 0.4.12 起使用同源 WebSocket `/ws/chat`。本地开发和整包启动时，游戏进程直接提供该端点。现有 0.4.8 对局继续使用 `/ws`，线上另由 [聊天服务](../deploy/wenzhou-mahjong-chat.service) 监听 `127.0.0.1:8788`。它以只读方式打开现有数据库，核对房间和在线座位，不会续期或占用游戏座位。聊天文本只经内存转发。

热发布先将 `/srv/wenzhou-mahjong/chat-current` 指向构建完成的版本目录，安装并启动聊天单元。确认其 `/health` 正常，再安装本站 Nginx 配置，执行 `nginx -t` 和 `systemctl reload nginx`，验证聊天和对局两条连接。最后按下方步骤切换客户端。回退时先恢复旧网页入口。已加载新版的页面仍需聊天服务。

## 仅客户端更新

0.4.13 的模型、拖牌和视角改动兼容现有对局和聊天服务。无需变动 `current`、`chat-current`、数据库或 Nginx。可以在同源 HTTPS 的 `/?preview=table&practice=1` 上检查拖牌和收回，无需创建房间。切换网页前分别在 `/ws` 和 `/ws/chat` 打开探测连接，核对切换前后同一连接都能收到 pong。探测完成即断开，不发送房间指令。

客户端版本可在首页 HTML 的 `meta[name="oujian-client"]` 确认。健康接口仍报告运行中的游戏服务端版本。对焦在客户端渲染时完成，鼠标悬停坐标不会发往服务器。右上角滚动播报取本局最近四条公开动态，胡牌展示只使用结束后已经下发的牌墙和行动记录。

仅更新前端时，先在单独目录构建和测试，确认服务端、共享逻辑和未带指纹的资源与线上一致。从正在运行的服务进程工作目录定位 `dist/client`，先添加新构建中带内容指纹的资源，同名文件必须逐字节相同。保留旧资源给仍在对局的页面，同时备份旧入口到站点外。最后在同一文件系统内原子替换 `index.html`，不要停服或切换进程。回退时仅恢复旧入口。验证新旧入口依赖均可加载，并核对服务进程和既有连接。已经打开的页面可在结算后刷新，沿用原座位。

## 运维

```sh
systemctl status wenzhou-mahjong
journalctl -u wenzhou-mahjong -n 100 --no-pager
curl -fsS http://127.0.0.1:8787/api/health
```

更新时在新的发布目录安装、构建，验证成功后更换 `current` 链接，再重启 `wenzhou-mahjong`。保留数据库目录，不能用重新洗牌代替恢复旧房间。回退时将链接指回已验证的旧发布目录后重启；如果未来版本修改数据库格式，需要另行设计迁移与回退。

备份应使用 SQLite 一致性备份，或在短暂停止麻将服务后复制整个数据库目录（含 WAL／SHM），完成后启动服务。不要在运行中只复制主 `.db` 文件。

规则试玩版增加吃碰杠胡、财神、逐项计分、单排手动理牌、俯仰视角和动作反馈。旧理牌房继续原玩法，请新建房体验规则。升级保留旧房间、牌墙和凭证；规则版数据库不能直接交给旧服务，回退代码时需同时恢复备份。

## 公网验收（2026-12-07）

- 在真实 HTTPS 地址执行 5 个 Chrome 场景，均通过：三人／四人开房发牌、鼠标拖动、双指理牌、取消手势、刷新、重连、会话接管和空闲渲染。
- HTTP 返回 308 跳转 HTTPS；健康接口返回 200；数据库文件 URL 返回 404。
- 通过 WSS 创建测试局、发牌并手动调整手牌后，重启实际 systemd 服务；三人的座位、牌墙承诺、骰子与手牌位置完全一致。
- 原 `nederlands.com.cn` 继续返回 200，主页 ETag 与部署前一致。
- 服务与续期计时器处于 active，麻将服务为 enabled；运行内存约 30 MiB（验收时）。

## 温州规则版上线（2026-12-07）

部署源码：`ced21458186931632bf3e706268825cedd0bc31e`，健康接口版本 `0.2.0`。在服务器独立发布目录完成48项测试、类型检查及生产构建后切换。切换前完整停止服务并备份数据库目录，备份位于服务器 `/var/backups/wenzhou-mahjong/20261207T053312Z-before-rules`（0700）。旧的6个房间保留，其中4个已有牌局的完整牌墙和承诺与备份逐项一致。

公网验证：5个浏览器场景全部通过（56.4秒）；另用4个真实WSS客户端完成72步操作，验证离线暂停／恢复、流局逐项零和计分以及4份客户端收据的完整牌墙重放。应用active/enabled，无自动重启，验收内存约37MiB；原站200，数据库URL404。

旧理牌房不会在一局中途转为温州规则。刷新页面后新开一桌即可使用吃碰杠胡。

## 交互修正版上线（2026-12-07）

部署源码 `62262fdb2b274ef80d67e7a566e43fdce50aec4f`，健康版本 `0.2.1`。修正松手落牌回弹、姓名遮挡、副露穿模及大俯视角裁切，精简主菜单。服务器独立构建与51项测试通过后切换；备份为 `/var/backups/wenzhou-mahjong/20261207T062746Z-before-polish`。

切换后原11个房间全部保留，7副已有固定牌墙及其承诺与备份一致；服务 active/enabled、无自动重启，原站200、数据库URL404。本次没有规则或数据库格式更改；刷新原房间即可使用新的布局。

公网5个浏览器场景全部通过（约1.5分钟）：三人／四人鼠标与触控拖放、刷新恢复、会话接管、丢失确认重试与静止渲染。
