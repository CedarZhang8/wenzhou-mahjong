# 画面工具

在仓库根目录运行命令。工具使用 Node.js 24、项目的开发依赖和 Chromium 系浏览器，编码需要支持 libx264 的 FFmpeg。Windows 默认用 Edge，其他系统默认用 Chrome。可以通过 `BROWSER_CHANNEL` 和 `FFMPEG` 指定浏览器通道和可执行文件位置。

## 拍摄同一局面

```sh
npm ci
node --import tsx tools/capture/record.mts
node tools/capture/run.mjs lobby window view discard draw deal
```

第一条录制命令在内存里开四个测试座位，照正常服务流程随机开局并留下动作。再次录制会得到另一副牌。复查同一次动作请保留 `artifacts/capture/replay.json`，只重复第二条命令。整个测试都不需要真实玩家的房间、凭证或数据库。

第二条命令在回环地址临时启动 Vite。浏览器载入实际组件，使用固定间隔的时钟拍摄。拍摄速度由机器决定，成片帧率不用于估算交互帧率。默认在 `artifacts/capture/` 保存视频、首帧和每段的渲染统计。结束后自动关闭浏览器和服务。

| 参数 | 画面 |
| --- | --- |
| `lobby` | 带输入框的开房页 |
| `window` | 隐藏表单，检查整段窗边画面 |
| `view` | 缓慢改变俯仰和水平转角 |
| `sequence` | 在同一个客户端里连续录制 15 秒。按全桌、俯视、近桌的顺序切换镜头，接续三次出牌和三次摸牌。 |
| `handling` | 9.25 秒。通过浏览器指针理牌、旋转并打出五万、改变视角，再用两次模拟碰牌检查亮牌、取牌和归位。 |
| `discard` | 侧面出牌、对面摸牌 |
| `draw` | 右侧出牌、自己摸牌 |
| `deal` | 掷骰及发牌 |
| `claim` | 这次随机发牌中出现吃或碰的机会时，可按需录制 |
| `still` | 同一张静态牌桌 |

牌桌片段使用对局里的 TableScene，单独显示画布。评审只看各自镜头的录像或按时间抽取的帧。完整界面及事件响应另外用 Playwright 检查。

单独录制这两个片段时，默认使用仓库里的公开回放，不需要先开测试局。要换成独立录制的局面可用 `REPLAY` 指定路径。`handling` 依赖公开回放中特定的五万和五条，换局面需要同步调整动作。

```sh
W=960 H=540 FPS=24 node tools/capture/run.mjs sequence handling
node tools/capture/gestures.mjs
```

第二条命令在 1280 × 720 的 Chromium 窗口中注入相同的指针轨迹，跨过四张牌再向桌心拖动，松手后模拟出牌被拒。输出 `artifacts/gestures/metrics.json` 和对应静帧。可用 `CAPTURE_DIR` 换目录。比较版本时用相同浏览器、机器和脚本。脚本记录牌心投影位移、旋转、实例矩阵上传量，并单独测量连续 128 份弃牌位置快照的场景更新耗时。提牌的前五个采样时刻另检查牌左侧与相邻牌的穿插，每次抽查 41 × 25 个点。

在动作测试分支上可运行 `node tools/capture/gestures.mjs --check`。脚本额外检查提牌间隙、逐帧位移和转角，要求松手时牌心偏移小于 1 个 CSS 像素，撤回后位置和朝向完全复原。它也限制这段轨迹的牌实例矩阵上传量，检查单纯移动弃牌时是否重建了静态牌墙。对照旧版本时省略 `--check`，保留原始数据。不同机器的计时结果只供参考。

在安装了 WebKit 的环境中运行 `npx playwright test --config playwright.tablet.config.ts`，单独检查横屏试手、触屏切换视角和收回。测试使用双倍像素密度和模拟触摸，仍需用真机评估帧率和温度。

可用环境变量 `W`、`H`、`DPR`、`FPS` 控制分辨率和帧率，用 `PITCH`、`YAW`、`ZOOM` 控制取景，`OFFSET` 指定开房影片的起始秒数。设置 `FRAMES=0,12,25` 另存指定帧，`ONLY=1` 只留这些静帧。设置 `SOFTWARE=1` 在隔离的本机测试浏览器中使用软件渲染。

录制时可设置 `DESKTOP=1` 固定为桌面画质。在软件绘图设备上也会启用桌面版的抗锯齿、阴影分辨率和镜头采样，并关闭动态降分辨率，避免把录像的帧间隔当成设备过载。片段的 `metrics.json` 记录实际绘图设备和画质参数。线上玩家仍自动适配设备。

设置 `PROFILE=fit` 录制 `still`，在该镜头目录生成 `fit.json`。它用 WebGL 2 的变换反馈读回人物顶点，采样前 20 秒每秒 12 次、后 100 秒每秒 6 次，加上终点共 841 个姿势。用 `cloth.hits`、`jaw.hits` 查找手指越过衣服或下巴表面超过 0.032 个场景单位的采样点。`cup.hits`、`lapel.hits` 分别检查茶杯与脸、茶杯与外套的间隙。`base` 记录杯底离桌面的高度，`water` 记录茶面最高点与最低点的高度差。坐标系朝向左家，沿身体前向检测间距，非全空间碰撞检测。这条检查路径不会打包进客户端。

用 `PROFILE=contact` 可以密采放杯和再次端起的动作，输出同样结构的 239 个姿势。每条记录的 `gaps` 依次表示手与瓷杯、杯托、木框、手牌区以及杯与木框的估算最小间距，`closest` 存对应顶点。杯壁用带锥度的截面近似，桌边用包围盒估算。负值表示接触或穿入。指腹会按压到杯壁，检查时需区分这种接触和大面积穿模。以上两种采样都使用确定的回放，只影响离线检查。

## 不占座的预览

直接打开 `/?preview=table`，客户端使用与实战相同的三维牌桌回放一段测试对局。按钮可切换取景。回放结束后停止刷新。启用了减少动态效果时，默认直接显示最后的桌面。预览不连接房间服务。带房间码的邀请链接始终优先。

`/?preview=table&practice=1` 直接进入试手。点击「重摆」恢复回放末帧，出牌后可点「收回」保留手动牌序继续操作。该模式只在当前标签页处理一张弃牌及其碰撞，不计算对手响应。

要换这段回放，先用上面的 `record.mts` 生成临时测试局，再运行 `node --import tsx tools/capture/preview.mts`。脚本只截取测试局第 25 至 28 次弃牌之间单个座位能看到的状态，用临时编号替换标识，写入 `client/preview/positions.json`。正式对局的发牌和校验逻辑不会读取这份文件。

## 对比抓牌动作

在两份实现使用相同手模型和轨迹的前提下，从仓库根目录执行以下命令，把参数换成另一份已安装依赖的检出目录内的文件。

```sh
node --import tsx tools/capture/grip-check.mjs ../reference/client/grasp.ts
```

八个动作各取 137 个姿势。脚本逐字节对比各顶点的位置、法线和受力值。每次轮换两个实现的执行先后，扣除最初 40 个姿势后，输出手指变形和防穿模的 CPU 耗时。比较不启动浏览器，不包含绘制时间。

## 联机与性能

```sh
node --import tsx tools/capture/check.mts browser
node --import tsx tools/capture/check.mts benchmark
```

本机起一对临时服务，使用内存数据库和独立浏览器上下文。基准测试每组报告连续帧间隔、场景更新耗时、绘制调用、三角形数和浏览器报告的图形设备。不同机器的结果不能直接比较。

需要测量右家出牌、自己摸牌的整段动作时，先生成一次测试回放，再将环境变量 `BENCH_REPLAY` 设为 `artifacts/capture/replay.json` 后运行 `benchmark`。脚本使用浏览器的实际时钟，只统计手部动作期间有新画面的帧。最后检查静止 600 毫秒内触发的额外渲染次数。

## 再生成素材

游戏已经包含成品。需要改动资产时再执行下面的命令。

- 手和头像的打包工具有独立的依赖。先执行 `npm ci --prefix tools/models`，再从仓库根目录分别运行 `node tools/models/hand.mjs` 和 `node tools/models/heads.mjs`。默认下载对应的 CC0 模型，也可以用 `MODEL_DIR` 指向包含源文件的目录。文件名使用源站的短名称和 `.glb` 扩展名。输入哈希不符时停止转换。
- 保留头像贴图、只更新几何时，执行 `MESH_ONLY=1 node tools/models/heads.mjs`。简化网格时在鼻尖、嘴唇和下颌附近提高法线权重，以保留侧脸轮廓。
- 窗边循环影片需要先用 `npx vite --host 127.0.0.1` 在 5173 端口启动客户端。另开终端运行 `node tools/window/bake.mjs`。默认覆盖 `client/art/window.mp4`，可设置 `OUT` 另存测试版。默认长度 12 秒，24 帧／秒。
- [美术来源及渲染方法](../docs/research/2026-12-12-light.md)
