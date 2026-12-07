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
