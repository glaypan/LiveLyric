# LiveLyric 交接说明

用于在新项目里继续开发 LiveLyric 时快速建立上下文。**VJ-Studio 属于另一个项目，不在本仓库范围内，任何情况下都不要改它的文件。**

## 一句话定位

舞台实时歌词提词器：控制台负责取词、对时、微调；输出层独立窗口投屏。主程序是单文件 HTML（控制台与输出层同一份代码，靠 `?mode=output` 分身），配套一个零依赖 Node 本地服务（托管页面 + 歌词代理）。时间模型为 `歌曲秒 = 时间码秒 − anchor + offset`，由 LTC / MTC / WebSocket 外部时间码驱动，失锁时按最后一帧自由续走并标红告警。

## 位置

| 项 | 值 |
|---|---|
| 本地目录 | `E:\AI\豆包\vj\LiveLyric` |
| GitHub | https://github.com/glaypan/LiveLyric （公开） |
| 当前版本 | v1.6.1（逐字动画合成）；v1.6.0 的全部功能随本版一起首次发布（Program 多轨引擎桌面版 / 舞台屏升级 / MIDI 自动化 / 第二歌词轨 / 监视墙 / CSV 映射 / 迁移提示）；上一发布 v1.5.0 |
| 最新 Release | https://github.com/glaypan/LiveLyric/releases/tag/v1.6.1 （资产 `LiveLyric-v1.6.1.zip`、`LiveLyric-Desktop-v1.6.1-win-x64.zip`） |
| 分支 | `main`，tag `v1.6.1`（见发行记录）；v1.6.0 未单独打 tag |
| 工作区状态 | v1.6.1 已发布，工作区干净（提交号见发行记录） |

## 目录结构

| 路径 | 作用 |
|---|---|
| `LiveLyric.html` | **构建产物**，282,426 B（SHA256 `3B3579C4…CD07E7`），不要手改（下次构建会覆盖） |
| `src/_p1_head.html` | HTML 头、设计 token、基础布局 |
| `src/_p2_css2.css` | 字幕样式、动画、11 套视觉风格、渐隐遮罩 |
| `src/_p3_console_a.html` | 控制台界面上半（时间码源、MIDI 遥控、偏移、现场工具） |
| `src/_p4_console_b.html` | 控制台界面下半（样式、歌单、投屏/舞台屏、工程） |
| `src/_p5_output.html` | 输出层结构（`lyrwrap` / `lyrstack` / HUD）+ 舞台屏结构（`#stageView`） |
| `src/_p6_js_core.js` | 状态、localStorage 持久化、歌词解析（LRC / TTML / SRT / CSV / `⌚` 歌词库）、SRT 导出 |
| `src/_p7_js_clock.js` | 时钟、`songRaw` / `songShift` / `nowSong`、时间码换算、MTC 收发、MIDI 总线与遥控 |
| `src/_p8_js_out.js` | 投屏渲染、样式应用、渐隐/镜面/描边、舞台屏渲染（`StageApp`） |
| `src/_p9_js_console.js` | 控制台交互、面板轮询、多源取词、CSV/SRT 入口、舞台屏开窗、LTC 解码与发生器 |
| `tests/_test_*.js` | 5 个回归测试，`pwsh -File tools\test.ps1` 一把跑完（任一失败 exit 1），无第三方依赖 |
| `tools/build.ps1` | 重拼构建脚本（九个片段按固定顺序拼接） |
| `engine/src/{main,model,out,decode}.rs` | Rust 多轨引擎：JSON 协议主循环 / 轨模型与插值 / cpal 端点与混音 / symphonia 解码 |
| `docs/ENGINE.md` | 引擎协议与时钟语义、构建、ASIO、限制（改动引擎必须同步它） |
| `desktop/main.js` | Electron 主进程：页面服务复用、引擎 spawn、自写 WS 广播、两窗、IPC |
| `desktop/mixer/index.html` | Program 调音台（设备/通道对/增益/声像/M/S/电平） |
| `tools/{genwav,engine-selftest,ws-probe,e2e-desktop,probe-features,asio-probe}.mjs` | 测试 WAV 生成 + 引擎 20 项 + WS 格式 + 桌面端 18 项 + v1.6.0 新功能 19 项 + ASIO 分道/时钟 |
| `tools/{build,test,package-desktop}.ps1` | 重拼 HTML / 跑 5 个测试 / 零依赖打桌面绿色包（`dist/`） |
| `tests/fixtures/tc-lib-sample.json` | 内置测试夹具（3 首时间码歌词库），不再依赖网盘路径 |
| `LiveLyricServer.js` | 本地服务：托管页面 + 网易云/QQ 歌词代理 + LTC WAV 生成 + `/api/mirror` 跨 origin 存档镜像（零依赖，无需 npm） |
| `启动 LiveLyric.bat` | 一键启动（起服务并开默认浏览器） |
| `debug-LiveLyric.bat` | 独立调试入口：独立 Edge profile（`%LOCALAPPDATA%\LiveLyricDebug\profile`）+ 端口 17321，脚本会先 `netstat` 检查，已在跑就只开窗口 |
| `README.md` | 面向使用者的完整说明书 |
| `CHANGELOG.md` | 逐版根因记录（v1.4.9 / v1.4.10 有详细实测数据） |
| `LiveLyric-v1.x.x.zip` | 历史发行包，不入库（`.gitignore` 已排除） |

根目录下的 `_p1…_p9`、`_test_*.js` 是早期工作残留副本，**已于 2026-12-30 删除**（`.gitignore` 仍保留 `/_p*`、`/_test_*` 规则防止再拷回来），**以 `src/` 与 `tests/` 为准**。

## 构建命令

```powershell
cd "E:\AI\豆包\vj\LiveLyric"
powershell -ExecutionPolicy Bypass -File tools\build.ps1
```

- 只改 `src/_p1…_p9`，改完必须跑构建重拼 `LiveLyric.html`；直接改产物会在下次构建被覆盖。
- 拼接用 `\n` 连接，以 **UTF-8 无 BOM** 写回，打印产物字节数。当前产物 282,426 B。
- 已验证：**v1.6.1 最终产物 282,426 B / `3B3579C49959B69D12B0E9DF509E92401432DF6F1894A417B16BEF5643CD07E7`（2026-12-31，连跑两次同哈希）**；v1.6.0 最终产物 272,809 B / `29B6738238CC789E1827444495ECC7E97E8C26DB24FC673FF0B4C22D1BFECB89`（2026-12-30，连跑两次同哈希）；v1.6.0 早前产物 `9C71B2E24D04379DA8CB46971793917E37DA77E9F7E489299DF33BC854EB6722`（245,372 B，2026-12-10 无引擎/桌面版时）；v1.5.2 产物为 `3E571BF11CB7AFBB274F407364252CA26D3CEB16C82C7679545AFF0F450CBA8B`；v1.5.1 产物为 `8094F196867216551E2C78898403B242CE610EF5C1BF0975D640082F3AB185E9`；v1.5.0 产物为 `6FD038966BA23B9D081D34C96A8A969EB9190902C9608260F2F87B7B35A32E6F`；v1.4.12 产物为 `1EF83B9A…42C5`（177,862 B）；v1.4.11 发布产物为 `458CF0CCC5C7947838DBA7930225B21D2645D948EA4BBC3CD882B0E99D406552`；v1.4.10 产物为 `042B1E40…693830`。
- 也可用 pwsh 7 跑：`pwsh -ExecutionPolicy Bypass -File tools\build.ps1`。
- **注意（本次修）**：`tools/build.ps1` 内含中文注释，原先是无 BOM 的 UTF-8，被 Windows PowerShell 5.1 按 ANSI 解码后引号被吞，报 `Missing closing ')'` 直接构建失败。已改为 UTF-8 **带 BOM**，5.1 与 pwsh 7 均能正常执行，产物字节与哈希不变。以后编辑此脚本请保留 BOM。
- `build.ps1` 支持 `-OutFile` 参数输出到别处（默认仓库根的 `LiveLyric.html`）。

## 端口与启动

| 项 | 值 |
|---|---|
| 默认端口 | **17321**（刻意避开 3000，后者是 Node/Vite/Next 默认端口，撞了会「页面能开、取词全失败」） |
| 改端口 | `node LiveLyricServer.js --port 端口`，或环境变量 `PORT` |
| 绑定地址 | `127.0.0.1`（仅本机，不对外暴露） |
| 控制台地址 | `http://127.0.0.1:17321/` |
| 输出层地址 | 同址加 `?mode=output`（点顶栏「输出窗口」即自动开）；加 `&fs=1` 直接请求全屏 |
| 舞台屏地址 | 同址加 `?mode=stage`（右栏「打开舞台屏」即自动开）；加 `&full=1` 先试原生全屏，失败铺满 |
| 自检地址 | 加 `?debug=1`，1.2 s 后把自检 JSON 写进页面标题 |
| 健康检查 | `GET /health` → `{"ok":1,"app":"livelyric","port":17321}`（已在 17399 实测返回 200） |

启动方式：

```powershell
# 一键（起服务 + 自动开浏览器）
.\启动 LiveLyric.bat

# 调试（独立 Edge profile，复用已在跑的 17321 实例）
debug-LiveLyric.bat

# 手动（不开浏览器）
node LiveLyricServer.js --port 17321 --no-open
```

- 首次使用只需 Node.js LTS，**不需要 npm install 任何依赖**。
- 服务只做三件事：托管 `LiveLyric.html`、代理 `/lyric`（补 Referer 与 CORS 头）、生成 `/ltc` WAV。页面与接口同源，所以在线取词不用填代理地址。
- 其它接口：`GET /lyric?kw=歌名&src=qq|netease`、`GET /lyric?id=ID&src=qq|netease`、`GET /ltc?start=HH:MM:SS:FF&dur=秒&fps=24|25|30&sr=48000&lvl=0..1`（`dur` 上限 600 s）。
- 控制台与输出层必须**同一个源**：都走 `http://127.0.0.1:17321`，或都用 `file://` 双击打开，混用会两边不同步（BroadcastChannel 与 localStorage 都按 origin 隔离）。用 `file://` 时在线取词要在弹窗里另填代理地址。
- 跨窗口同步依赖 `BroadcastChannel('livelyric')` + localStorage 兜底 + 160 ms 总线轮询。

## 三个 localStorage 键

| 键 | 内容 | 说明 |
|---|---|---|
| `livelyric.state.v1` | `{S, LINES, META, savedAt}` | 页面全量状态：当前歌词、样式、字号、offset、anchor、歌单（含每首歌词快照）、每首偏移等。读档时会修正超范围的 offset |
| `livelyric.cache.v1` | `{歌名: {lrc, title, word, src, ts}}` | 联网取词缓存，含完整 LRC 原文，**上限 24 首**，按最近使用淘汰；断网或服务没起时回退到这里 |
| `livelyric.bus.v1.*` | 各频道最后一条消息副本 | 跨窗口总线的兜底副本，key 后缀是频道名；用于 BroadcastChannel 不可用或晚开窗口补齐状态 |

存储跟着 origin 走：换端口 = 换源，旧端口的存档和缓存不会自动带过来，换之前先在右栏「导出工程」，新端口「导入」。每首偏移也按曲名存在同一份 state 里。

## 已修复并验证的两个缺陷

### 1. offset 的三个入口全部无效（v1.4.9）

**现象**：现场载入音频自己播时，全局 offset 滑块、±100 ms 按钮、播放条那组微调全都没反应。

**根因**：`Clock.nowSong()` 在内部音频源下只有 `return this.audio.currentTime || 0`，**完全没读 `S.offset`，也没读本首偏移**。而歌词索引、投屏渲染、控制台高亮全走这个函数 —— 三个入口都在改一个没人读的数。外部时间码源（LTC/MTC/WS）在 `feed()` 里早已算过 offset，所以只有「载入音频自己播」这条最常用的路径是死的。

**修法（`src/_p7_js_clock.js`）**：把「原始位置」与「歌词位置」拆开。

| 函数 | 返回 | 使用者 |
|---|---|---|
| `songRaw()` | 音频真实位置 / 外部码推算位置，**不含偏移** | HUD 时间码、`posVal` 读数、`nowTc()`、进度基准 |
| `nowSong()` | 内部源 = `songRaw() + songShift()`；外部源 = `songRaw()`（`extSong` 已带过 offset，不双算） | 歌词索引、投屏当前行、控制台高亮 |
| `songShift()` | `(S.offset + 本首偏移)/1000` | `seek` 时补偿，避免对齐后整体偏走 |

连带修掉：内部源「对齐当前行」不再无差别改全局 offset，改为 `seekInternal(行首 − songShift())`；`seekSong` / `alignTo` 的 seek 目标同样减 `songShift()`。

**验证**：`node tests\_test_clock.js` → `{"A":true,"B":true,"C":true,"D":true} PASS`，其中 D 是 v1.4.9 回归用例：`offset +2500 ms` 时 `songRaw=12.30`、`nowSong=14.80`。另有 `node tests\_test_rawsong.js` 校验内部源不扣本首偏移、外部源要扣。

### 2. 竖排叠加渐隐方向错误（v1.4.10）

**现象**：国风竖排 + 边缘渐隐时，两端该淡出的地方没淡出，反而像被裁了一刀。

**根因**：`fade-mask` 的遮罩方向写死 `to bottom`。横排文字上下滚这是对的；但 `s-vertical` 是 `writing-mode:vertical-rl`，文字变成一列列**横向**铺开，上下方向的遮罩在这个维度上等于没做，左右两端仍是硬边。

**修法（`src/_p2_css2.css`）**：新增专用规则

```css
.frame.fade-mask.s-vertical .lyrwrap{
  -webkit-mask-image:linear-gradient(to right,rgba(0,0,0,0) 0%,#000 12%,#000 88%,rgba(0,0,0,0) 100%);
  mask-image:linear-gradient(to right,rgba(0,0,0,0) 0%,#000 12%,#000 88%,rgba(0,0,0,0) 100%);
}
```

横排仍是 `to bottom`（11%/89%），竖排走 `to right`（12%/88%），互不影响。

**验证**：竖排样式下 computed `mask-image` 为 `linear-gradient(to right, …)`；横排仍为 `to bottom`。构建产物 `LiveLyric.html` 第 200 行已含 `.frame.fade-mask.s-vertical .lyrwrap` 规则（`-webkit-mask-image` 与 `mask-image` 两条声明），说明产物与 `src/` 已同步。

## v1.4.12 新增：界面主题与投屏全屏

### 1. 日版 / 夜版 / 自动（只影响控制台）

- 机制：颜色做成语义令牌，`body.th-day` 只覆盖令牌值（`--bg` / `--panel` / `--surface` / `--field` / `--text` / `--dim` / `--mute` / `--acc` / `--line` / `--card-shadow` / `--st-ok` / `--st-warn` / `--st-idle` …），组件规则一条不动。令牌定义在 `src/_p1_head.html` 顶部，`:root` 是夜版，`body.th-day` 是日版。
- 实现位置：`src/_p9_js_console.js` 的 `themeNow()` / `applyTheme()` / `setTheme()`（插在 `ConsoleApp` 之前）。
- 状态：`S.uiTheme` = `'night' | 'day' | 'auto'`，默认 `'night'`，随 `livelyric.state.v1` 持久化；`'auto'` 走 `prefers-color-scheme`。
- **输出窗口绝不加 `th-day`**：`applyTheme()` 首行 `if (IS_OUT) return`。投屏画面永远深色，控制台切日版不影响台上。
- UI 入口：右栏「界面」卡片，`#themeSeg [data-theme=day|night|auto]`，当前档位显示在 `#uiThemeTag`。
- 曾经踩的坑：`.go` 播放键沿用 `#CFFFF7` 硬编码，白底几乎不可见 → 改 `--go-ink` / `--go-run-ink`；在线取词弹窗的服务状态是三处 JS 硬编码色（`#3ddc97` / `#ffb84d` / `#8b96a8`），浅底不可读 → 改 `var(--st-ok|warn|idle)`。**以后加界面文字颜色一律走令牌**，否则日版会漏。

### 2. 投屏 / 全屏设置（副屏定位 + 三种全屏方式）

- 真因：`requestFullscreen()` 需要**调用方文档内**的用户手势。原实现是控制台按钮去调输出窗的 `requestFullscreen`，跨窗口一律被拒。这解释了 macOS 上"能投屏、不能全屏"，与设备/权限无关。
- 输出层自身入口：`#btnOutFs`（⛶，`src/_p5_output.html`）+ `F` 键；`src/_p8_js_out.js` 的 `FS` / `OutApp.enterFullscreen()` / `showFsHint()`，标准与 `webkit` 前缀链式尝试，失败退化为 `resizeTo/moveTo` 的「窗口铺满」并 toast 指引 `⌃⌘F`（macOS）/ `F11`。
- 跨窗口能力显式挂载：`window.LyricOut = {fullscreen, fill, isFullscreen, showHint}`。顶层 `const` 不进入 `window`，跨窗口必须显式挂。
- 控制台卡片（`src/_p4_console_b.html` + `src/_p9_js_console.js` 的 `Cast` 模块：`init/screens/scan/renderSelect/syncUI/targetRect/open/apply/monitor`）：
  - 目标屏幕：`getScreenDetails()`（Window Management API，Chrome/Edge 支持）；Safari 无此 API → 退化手动坐标。
  - 全屏方式：自动 / 原生全屏 / 窗口铺满。
  - 手动坐标：可为负（副屏在左填 `-1920`）；单屏机器上 OS 会把负坐标夹回 0，属系统限制。
  - 「打开并投屏」→ 带 `cast=1` 开窗定位；**铺满由输出窗口自己执行**（`src/_p9_js_console.js` 的 `IS_OUT` 初始化分支读 `QS.get('cast')`；跨窗口替它调 `resizeTo` 会被浏览器时好时坏地忽略，实测出现过窗口已就位但 `fs-fill` 未设上的情况）。
  - 顶栏「输出全屏」→ 发 `fsreq` 总线消息，由输出窗口在 `OutApp.onBus` 里执行 `enterFullscreen('auto')`；输出窗未开才走 `cast=1` 开窗路径。
- 状态：`S.cast = {screen, mode, manual, manualX, manualY, autoOpen}`；`loadState` 用 `DEF_STATE.cast` 浅合并，老存档缺字段也不会炸。
- 曾经踩的坑：`#btnOutFs` 首版是 `opacity:0; pointer-events:none`，只在 hover 时 `.show`，真实点击被 `<div id="stage"> intercepts pointer events` 拦下（等于看不见也点不着）。现为常驻可点、`opacity:.22`，hover/`.show` 提亮，`z-index:6`，原生全屏后 `body.fs-on` 隐藏。
- `Cast.scan()` 在授权弹窗挂起时会无限等待 → 已加 8 s 超时竞赛 + 「检测中…」按钮禁用反馈。

## v1.5.0 新增：五件现场对接

时间模型 `歌曲秒 = 时间码秒 − anchor + offset` 一行未动，五项全是新的入口与出口。落地位置按「读哪个文件」列，改之前先看这张表。

| 能力 | 主要位置 | 一句话机制 |
|---|---|---|
| MTC 输出 | `_p7` `MtcOut` + `_p3` MTC 面板下半 + `_p9` `#swMtcOut` / `refreshMidiPorts()` | 每 4 ms 校「应发四分帧序号」，变了才发 `0xF1`；起点/跑停翻转补整帧码 |
| MIDI 遥控 | `_p7` `MidiHub` / `MidiCtl` + `_p3`「MIDI 遥控」卡 + `_p9` `renderMidiBinds()` | 一次 access 两用；note/CC 按下才触发，Learn 写 `S.midiMap` |
| 舞台屏 | `_p5` `#stageView` + `_p1` `body.is-stage` + `_p8` `StageApp` + `_p9` `Cast.openStage()` | `?mode=stage` 第三窗口，只吃总线推送，不读存档 |
| 多源逐字 | `_p9` `fetchOnline()` / `fetchLrclib()` / `fetchAmllFile()` / `tryAmllUpgrade()` + `_p5` `#olSrc` | 四源；行级结果按 ID 去 AMLL 补逐字，补不到静默 |
| CSV / SRT | `_p6` `parseCSV()` / `buildSRT()` + `_p4` 工程卡两个按钮 + `_p9` 两个 handler | 列形自适应、引号安全；SRT 按 `dur` 或下一行起点结账 |

### 1. MTC 输出（原来只收不发）

- `MtcOut.start(portId)`：`MidiHub.ensure()` → 取输出口（默认第一个）→ 发一帧整帧码 → `setInterval(tick, 4)`。
- `tick()` **不是定频硬发**：算 `qi = floor(tc × fps × 4)`，只有 `qi` 变化才发一条，`type = qi % 8`，`value` 按标准位域取；定时器抖动因此不会累积成漂移。
- `Clock.running` 翻转时补整帧 + 同步 `qf`，接收端立刻对齐。
- 端口选择存 `S.mtcOut.port`（端口 id），列表由 `MidiHub.onPorts` 回调重刷；换端口会 `stop()` 并提示重开，因为已打开的流绑在旧口。
- **输入/输出互不影响**：`Mtc.enabled` 管解码，`MtcOut.on` 管发送，可同时开。
- `Mtc.connect(portId)` 现在也支持指定输入口；不传仍是第一个（向后兼容）。`Mtc.disconnect()` 只停解码、不断端口（遥控还要用）。

### 2. MIDI 遥控

- `MidiHub` 是唯一的 `requestMIDIAccess` 持有者，`onmidimessage` 挂在**所有输入**上，先喂 `Mtc.onMsg`（若是 MTC 帧），再过 `MidiCtl.handle`。
- `MidiCtl.keyOf()`：`0x90/0x80` → `note:<num>`，`0xB0` → `cc:<num>:on|off`（≥64 为 on）。
- 只认「按下」：`isPress()` 对 note 看 velocity>0、对 CC 看 ≥64。松开事件被显式丢弃，避免一次踩踏绑两条 / 触发两次。
- Learn：`MidiCtl.learn = 动作`，下一条按下的消息写入 `S.midiMap` 并 `saveState()`；`onBind` 回调负责恢复按钮与重绘。15 s 超时自动退出。
- 动作：`go` / `next` / `prev` / `clear` / `cd`（`onCd` 回调到控制台倒计时按钮）。`MidiCtl.fire()` 整段包在 try 里，遥控异常不能把主循环带崩。
- **注意**：`MidiCtl` 里调用的 `Transport` 定义在 `_p9`。这是运行期调用，不是加载期依赖，顺序没问题；但如果以后把遥控逻辑搬到输出层，`Transport` 在那里不存在。

### 3. 舞台屏（`?mode=stage`，v1.5.2 加卡拉 OK 逐字）

- 启动分支在 `_p9` 末尾：`IS_OUT` → `OutApp.init()`；`IS_STAGE` → `body.is-stage` + `loadState()` + `StageApp.init()`；否则控制台。
- `body.is-stage` 下 `.app` / `.out` / `#toast` 全部 `display:none`，`#stageView` 为 `block`。
- 结构只剩两件：`.sv-main`（`#svCur` 当前行 + `#svNext` 下一行）与绝对定位的 `.sv-left`（`#svLeft` 剩余秒数）。歌名、时间码、状态、进度条已删，不要按旧版找对应 id。
- 排版：`#stageView` 的类名 `sv-a / sv-b / sv-c / sv-d / sv-k` 决定版式（居中 / 提词 / 上下 / 单行 / 逐字），来源是 `S.stage.style`；`StageApp.applyStyle()` 每帧比对 `dataset.sv`，不同才换类，同时清 `_v` 与 `_kKey`（因为 `#svCur` 的 DOM 形态会在纯文本与逐字 span 之间切换）。
- **逐字（`sv-k`）**：`paintCur(line, t)` 把当前行拆成 `.kch` span，每字 `background-clip:text` + `linear-gradient(90deg,#FFF var(--p),rgba(255,255,255,.32) var(--p))`；有 `line.words` 用每字 `{t,d}`，没有就按 `(t-line.t)/dur` 乘字数均分。`kpSet()` 写前比对，只写变化的字。切回非逐字版走 `textCur()`，它会把 span 拆掉恢复纯文本。
- `StageApp` 收 `clock` / `state` / `lines` 三类总线消息；`state` 到达时整份替换 `S`（`Object.assign({}, DEF_STATE, msg.S)`），保证 `indexAt` 用的是控制台的 tcMode / fps。
- 剩余时间：有下一行 → `next.t - t`；末行 → `cur.t + dur - t`；无当前行时整块隐藏（`.sv-left.off`）。**只有 `snap.running && left<=5` 才加 `.warn`**（待命时标黄会让人误判为告警）。
- 渲染循环：rAF + 120 ms 定时器兜底（后台节流时 rAF 会停）。
- 开窗：`Cast.openStage()` 复制当前 URL、删 `mode/cast/fs/full/debug/r/opt`、加 `mode=stage&full=1`，按 `S.stage.screen` 用 `Cast.rectFor()` 定矩形；窗口名 `livelyric_stage` 固定复用；开窗后 0/300/1000 ms 各推一次 state/lines。
- 全屏：`StageApp.enterFs()` 先试 `FS.enter()`，失败 `FS.fill()` + `hint()`；`F` 键切换。
- 控制台侧收到 `{type:'hello', from:'stage'}` → `onStageConnected()` 补推 state/lines；改排版走 `#stageStyle` 五格 → 写 `S.stage.style` → `Bus.send('state', UI.payload())`，舞台屏无需重开。

### 4. 多源逐字

| 源 | 实现 | 依赖 |
|---|---|---|
| 网易云 / QQ | `fetchPlatform()`（原来那段循环抽成方法） | 内置服务或自定义接口 |
| LRCLIB | `fetchLrclib()` → `https://lrclib.net/api/search?q=` | 公网，CORS `*` |
| AMLL | `fetchAmllFile(id)` → `raw.githubusercontent.com/amll-dev/amll-ttml-db/refs/heads/main/<dir>/<id>.<ext>` | 公网，CORS `*` |

- `amllDirs(id)`：纯数字 → `ncm-lyrics`；否则 `qq-lyrics` → `am-lyrics` → `spotify-lyrics`。
- 每个目录先试 `.ttml` 再试 `.lrc`；解析后统计带 `words` 的行数，`word = words > 0`。
- `tryAmllUpgrade(id)`：`S.useAmll` 且拿到行级结果时调用，只接受 `word=true` 的版本；失败返回 null，不抛。
- `fetchAmllByInput()`：纯数字直接用；否则借内置服务 `/lyric?kw=&src=netease` 换 ID。
- **探测 404 是正常的**：AMLL 库里没有该 ID 时，控制台会出现 `ncm-lyrics/<id>.ttml` 与 `.lrc` 两条 404，结果按原样返回。
- LRCLIB 只取 `syncedLyrics`，纯文本版直接判失败——不给「均分时间轴」的假同步。

### 5. CSV / SRT

- `looksCsv()`：≥2 行、每行至少 2 列且有可解析时间；首行是 `[mm:ss` 或全文含 `-->` 时直接否决，避免把 LRC / SRT 误判。
- `parseLyric()` 顺序：`⌚` 库 → TTML → SRT → **CSV** → LRC → 纯文本。
- `csvSplit()` 支持双引号转义（`""` → `"`）；`csvTime()` 收 `mm:ss(.xx)` / `hh:mm:ss(.xx)` / 纯秒。
- `parseCSV()` 在前 3 列里找 1–2 个时间列：第一个是起点，第二个是终点；其余非时间列合并为歌词。
- `buildSRT()`：`dur > 0.05` 用 `dur`，否则 `lineSpan(i)`；末行有 0.25 s 下限；`srtClock()` 输出 `HH:MM:SS,mmm`。
- 导入后 `META = {title: 文件名去后缀, source: 'CSV · 文件名'}`，并清 `_slotCache` / `_cueRows`。

### 状态新增（都在 `livelyric.state.v1` 里，键还是三个）

- `S.midiMap`：`{'note:60':'go'}`，持久化。
- `S.mtcOut = {on, port}`：**`on` 不持久化**，`loadState` 里强制置 false，避免刷新后后台偷偷占端口；`port` 保留。
- `S.stage = {screen, style}`：舞台屏目标屏，默认 `'auto'`；`style` 为七种排版 `a/b/c/d/k/v/e`：居中/提词/上下/单行/逐字/竖排/双语，默认 `'a'`。
- `S.midiAuto = {on, port, by}`（v1.6.0）：`on` 不持久化（同 `mtcOut`），`port` 存端口 id，`by` 以 `songKey()` 为键存事件数组 `{t, kind, ch, a, b}`。
- `S.sub = {on, offset, target, title}`（v1.6.0）：第二轨开关 / 偏移 / 上屏位置（`out|stage|both`）；歌词本体在 **顶层 `LINES2`**，与 `LINES` 一起进存档与工程 JSON。
- `S.useAmll`：默认 true。
- `loadState` 对 `mtcOut` / `stage` 做 `DEF_STATE` 浅合并，`midiMap` 非对象时重置为 `{}`。

### v1.5.0 验证记录（Playwright，`127.0.0.1:17321`，本机 Windows 单屏）

- MTC 输出：桩端口 9 个 tick → `f1 05 / 10 / 21 / 30 / 41 / 50 / 61 / 70 / 07`，解码侧拼回 `01:01:01:07`，与 `3661.28 s @25fps` 一致；整帧码 `240,127,127,1,1,1,0,0,0,247`。
- MIDI 遥控：`learn` + `[0x90,60,100]` → `{"note:60":"next"}`；note-off 不触发；未绑定 CC 不触发；刷新后绑定仍在。
- 舞台屏：`?mode=stage&full=1` → `body='is-stage'`；10 行示例歌词，当前行/下一行/剩余时间/时间码均有值；GO 后 TC 从 `01:00:00:00` 走到 `01:00:14:13`，剩余 `3.6 → 3.1`，进度条同步。
- 多源：`fetchAmllFile('186016')` 29,077 B、62 行全逐字；LRCLIB「晴天 周杰伦」42 行；UI 选 AMLL 源得 62 行逐字；UI 选网易云 + `186016` 自动升级为 62 行逐字，标题带 `· AMLL 逐字`。
- CSV/SRT：4 行混合样例解析正确；真实 `File` 走 `#csvFile` → 3 行、标题「测试导入」；点「导出 SRT」下载 `测试导入.srt`。
- 回归：输出层仍正常接收并渲染；控制台 / 舞台屏无 JS 报错（仅一条预期的 `requestFullscreen` 非手势警告，随后铺满）。
- 5 个测试全部 PASS：`_test_clock`（D 用例 offset +2500ms → raw 12.30 / nowSong 14.80）、`_test_rawsong`、`_test_slot`、`_test_parse_tc`、`_test_embed`。

### v1.5.1 验证记录（同上环境）

- 四种排版逐个截图：`sv-a` 居中双行、`sv-b` 左对齐提词（读数在右上）、`sv-c` 当前行居中 + 下一行贴底、`sv-d` 单行最大字；换版后 `#stageView.className` 即时变为对应 `sv-*`。
- 跨窗口：控制台点「提词」→ `S.stage.style='b'` → 舞台屏收到 `state` 自动换版，无需重开窗口；控制台 0 error / 0 warning。
- 待命与运行两态：预滚时当前行为 `…` 且剩余块隐藏；GO 后当前行 / 下一行 / 秒数连续更新，≤5 s 转黄。
- 产物 217,443 B，SHA256 `8094F196867216551E2C78898403B242CE610EF5C1BF0975D640082F3AB185E9`。

### v1.5.2 验证记录（同上环境）

- 逐字（有 words）：注入每字 2 s 的逐字时间，`t=106.6` 时前 3 字 `100.0%`、第 4 字 `30.0%`、其余 `0.0%`，与 `{t:106,d:2}` 吻合。
- 逐字（无 words，均分）：6 字 / 4 s，`t=1.9` 时第 3 字约 `85%`，截图呈字内左白右灰的 KTV 效果；下一行弱化小字正常。
- 真实示例歌词：跑 18 s 采样 60 次，44 次有 `.kch` 节点且 `--p` 连续推进（其余为预滚空档）。
- 跨窗口：控制台点「逐字」→ `#stageView` 变 `sv-k`；点「居中」→ `.kch` 清零、纯文本恢复，无残留。
- 控制台 0 error / 0 warning；5 个回归测试全 PASS。
- 产物 220,858 B，SHA256 `3E571BF11CB7AFBB274F407364252CA26D3CEB16C82C7679545AFF0F450CBA8B`。

### v1.6.0 机制（三块新面板）

- **MIDI 自动化**（`_p9` 的 `MidiAuto`）：`list()` / `setList()` 读写 `S.midiAuto.by[songKey()]`；`start()` 走 `MidiHub.ensure()` 取输出端口（按 `S.midiAuto.port` 匹配 id 或 name，找不到退第一个）；`tick(now, running)` 由 `UI.tick()` 每帧调用，只处理 `prev < e.t ≤ now`，单帧跨度 > 1.5 s 视为跳转直接跳过；`fire()` 发 `0x90|ch / 0xB0|ch / 0xC0|ch`，Note 120 ms 后补 `0x80`。切歌时 `switchToSong()` 清 `lastSong` / `lastT` 并重绘列表。
- **第二歌词轨**（`_p6` 的 `LINES2` + `_p8` 的 `subLineAt()` / `subWants()`）：`subLineAt(t)` 用 `indexAt(t + offset, LINES2)`，取不到返回空串；输出层 `#subTrk`（`--fs` 的 0.5 倍，压底部 8%）、舞台屏 `#svSub`（`1.5vw`，压左下）。`payload()` 与所有 `lines` 广播都带 `lines2`，输出层/舞台屏按 `msg.lines2` 更新，`state` 里也带。
- **监视墙**（`_p8` 的 `OutApp.hb()` / `StageApp.hb()` + `_p9` 的 `Mon`）：两窗口每秒 `Bus.send('hb', {from, song, idx, txt, running, fs, bo})`；控制台 `Mon.seen()` 收、`Mon.refresh()` 渲染，`age > 3 s` 判离线并在标签上显示「信号中断 Ns」；另起 1 s 定时器强制刷新，保证没有新心跳时老化也会刷新。
- 事件按曲目存、第二轨按工程存 —— 这是两者的边界，别混。

### v1.6.0 验证记录（同上环境）

- MIDI 触发（桩端口）：跨过 `3.20` 的 Note → `[0x91,64,100]`，120 ms 后 `[0x81,64,0]`；跨过 `1.50` 的 CC → `[0xB1,11,127]`；`tick(9.0)` 大跳不补发。
- 列表与存档：加两条（`00:01.50 CH2 CC11=127` / `00:03.20 CH2 Note 64·100`），刷新后仍在，标签 `2 条`。
- 第二轨：`on + target='both'` → 输出层 `#subTrk`（42.7 px，opacity 1）与舞台屏 `#svSub` 同时出字；切 `target='out'` → 舞台屏 `#svSub` 立即 `off`。
- 监视墙：输出 + 舞台同时在线 → `2/2 在线`，两行绿点、行文本与时间码正确，未全屏显示 `WIN`。
- 控制台 0 error / 0 warning；5 个回归测试全 PASS。
- 产物 245,372 B，SHA256 `9C71B2E24D04379DA8CB46971793917E37DA77E9F7E489299DF33BC854EB6722`。

## 桌面版：Program 多轨引擎（beta，随 v1.6.x 分包）

网页侧的死结先说清：`AudioContext.destination.maxChannelCount` 恒为 2，`setSinkId` 只能整条元素换设备，所以「每轨送声卡不同通道」在浏览器里不可能实现。这一块整体搬到原生：

- **`engine/`（Rust，llengine 0.2.0）**：cpal 0.15 + symphonia 0.5（mp3/flac/wav/aiff/pcm/isomp4，纯 Rust）+ serde_json。**一条 cpal Stream = 一块物理端点**；`Track` 用原子量 `ep`（`NO_EP=usize::MAX` 表示未指派）/ `slot`（起始通道）/ `mono` 定位到端点内通道；端点回调内混音。
- **时钟**：`Shared.pos_us`（`AtomicU64` 微秒）单点推进，只有当前 master 端点（`Shared.master` = idx+1，运行时可变）推进它，其它端点每 buffer 读同一值。回调里**先用驱动时间戳算本缓冲区起点再混音**、混完写末尾（2026-12-25 修：旧顺序让音频比时钟晚一个 buffer）。采样按**时间取样**（`at(t)` 用 `t*rate` 线性插值），所以 44.1k 轨放 48k 端点上不漂、seek 只改时钟。到 `Shared.dur_us`（原子量，load/unload 后 `recalc_dur()` 重算）且 `stop_at_end` 时钳末尾、`playing=false`、发 `ended`。`play` 时位置已在结尾会先归零。`route` 到未打开端点只回 `err`，不改原路由。立体声 `slot` 在最后一对通道时右声道丢弃不回绕。
- **实时安全**：所有可调量（gain/pan/mute/solo/ep/slot/mono/peak）原子化；音频回调只 `try_read()` 拿快照，拿不到就静音，绝不阻塞；`scratch` 复用、回调内无分配；声像用平衡律（居中 1.0/1.0，早前等功率律导致立体声居中掉 3 dB）。
- **协议**：stdin/stdout 逐行 JSON。命令 `devices/open{ep}/close{ep}/load{name,path}/unload{id}/route{id,ep,slot,mono}/gain{id,db}/pan{id,v}/mute{id,v}/solo{id,v}/play/pause/stop/seek{sec}/state/quit`；事件 `ready/devices/opened/closed/loaded/unloaded/routed/gain/pan/mute/solo/playing/paused/stopped/seeked/state/tick(20Hz)/ended/err/stream_err/bye`。表计一律 dB，`-120` 为静音。完整文档见 `docs/ENGINE.md`。
- **`desktop/`（Electron 26.6.10）**：选 26 是因为 27 起移除 macOS 10.13/10.14 支持（Mojave 最后可用主线）；Tauri 不可行——WKWebView 没有 Web MIDI，会打死遥控/MTC/MIDI 自动化。`main.js` 负责：探测并复用 `127.0.0.1:17321` 页面服务（否则用 `ELECTRON_RUN_AS_NODE` 起 `LiveLyricServer.js`）、spawn 引擎、**自写零依赖 WS 广播（只发不收，33 ms 一帧 `{"song":pos,"playing":bool}`，从 17322 起最多试 21 个端口）**、主窗 + 调音台窗、IPC（`env/devices/cmd/state/pickFiles/openMixer`）。`Menu.setApplicationMenu(null)`。
- **与 HTML 的接法（未改任何 src）**：控制台把时间码源选「网络桥」、填 `ws://127.0.0.1:17322`，`_p7_js_clock.js` 的 `WsBridge` 已支持 `{"song":n}` → `Clock.feed(S.anchor+n)`。所以浏览器单文件模式完全不受影响：没有引擎就没有音频面板。
- **`desktop/mixer/index.html`**：深色调音台。每轨：设备下拉（`min-width` 196 px）/ 通道对 / 增益 -60..+6 / 声像 -100..100（显示 L/R/C）/ M / S / 双格电平；顶栏大号时间码 `00:00.000 / 00:00.000` + ■▶⏸ + ws 药丸 + 刷新设备 + 加载音轨。

### 桌面版验证记录（本机 Windows，Prism Sound WDM）

- 引擎自测 `node tools\engine-selftest.mjs` **20/20 PASS**：A 0.5 振幅 → `-6.02 dB`、B 0.25 → `-12.04 dB`；slot0/slot1 分别取到 A/B；静音 A 后 ch0 `-120` 而 ch1 仍 `-12.04`；立体声 L0.8/R0.2 → `-1.94/-13.98`；-6 dB 增益 → `-7.94`；`mono` 只走 slot0；1.2 s 主时钟误差 <80 ms；暂停冻结；seek 2.0 正确；到结尾自动停。
- WS 广播 `node tools\ws-probe.mjs`：连 `17322` 收 12 条，格式 `{song:number,playing:boolean}` 全对。
- 桌面端到端 `node tools\e2e-desktop.mjs`（CDP 驱动真实 Electron）**18/18 PASS**：引擎在线、11 个设备、端点 3 = `Analog Out (1+2)` 2ch、4 轨装载、调音台 4 行、每行下拉 12 项且默认选中端点、点界面 `#bPlay` 后 pos 在走、端点电平 `-1.35/-12.04`、电平条 97.75%/79.93%、控制台切 ws 源成功、**歌词时钟 1x 跟随（delta 1.203）**、时间码锚点仍 `01:00:0x`、**暂停后歌词停下（Δ<0.12 s，证明跟引擎不跟墙钟）**。
- 两个踩过的 UI bug：`$('engDot').className = 'dot ' + cond ? ...` 优先级错（永远 `dot ok`）→ 改显式三元；设备下拉初始为空（boot 时引擎未就绪）→ `ensureDevices()` 按 400 ms×12 兜底重试；M/S 换行 → `.ctl{flex-wrap:nowrap}` + 滑杆 94 px。

### 桌面版已知限制

- 整文件解码常驻内存（5 分钟立体声 ≈ 53 MB/轨），未做流式。
- 多端点间无锁相：共享模式 ±10–30 ms 相位差；要严格对齐用 ASIO 单设备多通道或外部字时钟。
- ASIO 已实编译并实测（2026-12-25 复测主时钟 1.201s / 1.200s；2026-12-24 用 `CPAL_ASIO_DIR` + `LIBCLANG_PATH` 编 `--features asio`）。**2026-12-30 真机 Prism 8ch 开流验证通过**：原先开不了是 `out.rs` 只支持 F32/I16、而 Prism ASIO 默认是 I32（不是被 VoiceMeeter 占用，VoiceMeeter 在本机只有 Stream Deck 插件进程，没有音频引擎）；补 I32/U16/F64 后 slot0/slot6 各 `-6.02 dB`、主时钟 1.208s / 墙钟 1.200s。
- macOS 侧代码无平台专有调用，但**未在 10.14.6 真机编译运行**；2012 MBP 为 x64，CoreAudio 单设备可直接给 N 通道。
- Windows 专业声卡在 WDM 下常被拆成多个 2 通道端点（Analog 1+2 / 3+4 / Headphone），多通道＝每端点一条流。
- 桌面壳 2026-12-25 加固：`spawn`/`stdin` 都挂 `error` 监听（引擎缺失或异常退出不再崩主进程），`exit` 后置 `proc=null`、`engineAlive` 看 `exitCode`；`eng:devices` 改为等 `devices` 事件（1.5 s 超时回缓存）；调音台设备名/轨名做了 HTML 转义，切输出端点时未打开会先 `open`，加载后按 `state` 里新 id 挂路由（不再固定等 260 ms）。

### 2026-12-25 审查修复记录（字幕侧）

- **逐字错位根因**：TTML/AMLL 构建 `words` 时把空格滤掉、显示文本却保留空格 → 任何带空格的英文行逐字整体错一格。新增 `alignWordSegs()` 统一生成与显示文本逐字符一一对应的词表（空格记 `null` 占位），增强 LRC 同一函数；英文词标 `gw=1` **整词同步推进**，中文仍逐字。
- **改参数投屏闪黑**：控制台 `UI.payload()` 不再带 `lines`；输出层/舞台屏只认 `'lines'` 消息，state 不再替换歌词数组引用（旧实现每次改样式/偏移都触发 240 ms 黑场淡入）。
- **逐字性能**：`Renderer.updateWords` 与舞台 `kpSet` 加 0.5% 档去重；去掉逐字 `drop-shadow` 滤镜（改整行 `text-shadow`）与上下行 `blur`（改纯透明度）；`hud()` 写前比对。
- **切音频**：`pause` + `running=false`，`currentTime=0` 改到 `loadedmetadata` 后设，旧 blob 延迟 2 s 回收。
- **总线去重**：`Bus.listen` 对 BroadcastChannel 与 localStorage 轮询做原文去重，同一条 state/lines 不再处理两遍。
- **舞台屏排版**：新增 `v` 竖排（`writing-mode: vertical-rl` + `text-orientation: upright`）与 `e` 双语（第二轨贴在当前行正下方静态排版）；纯文版式长句按 canvas 实际字宽均衡断成两行，优先断在标点/空格后。
- 验收：`engine/.tmp/` 下临时脚本（不入库）parse-check 9/9、fix-check 6/6、ui-check 13/13；引擎自测 20/20、ASIO 探针时钟 1.201/1.200、桌面 e2e 18/18。

### 2026-12-30 增补记录（v1.6.0 收尾）

**舞台字号**：`#stageView` 引入 `--svu: min(1vw,1.78vh)` 与 `--svk: 1`，a/b/c/d/k/v/e 与 `.sv-left b` / `.sv-next .txt` / `.sv-sub` 全部字号改 `calc(var(--svu) * N * var(--svk))`；竖屏 `@media (orientation:portrait){--svu:1.15vh}`。控制台「字号倍率」滑杆写 `S.stage.scale`（0.7–1.5）→ `applyStyle()` 只在变化时写 `--svk` 并清断行缓存。4K 与 1080p 同观感，超宽不撑爆。

**逐字叠加**：`.kch` 从 `.sv-k .sv-cur .kch` 提到 `.sv-cur .kch`；`StageApp.karaActive()` 决定当前版式是否逐字——`k` 恒真，`a/b/c/d` 看 `S.stage.kara !== false`，`v/e` 不叠加。`paintCur()` 的缓存 key 加入版式（`st + '|' + …`），非 k 版式用 `cutAt()` 找均衡断点并在那里插 `<br>`，逐字单元照常按时间点亮。

**CSV 列映射**：`_p6` 新增 `csvNormHead()` / `csvMapFromHeader()` / `csvColHit()` / `detectCsvMap()` / `parseCSV(raw, map)`；`_p9` 的 `#csvFile` 处理器改成：常规形态（无表头、`map.t===0`、能解析出行）一键直进；否则 `showCsvMap()` 填充 `#csvColT/E/X` 下拉 + `#csvMapPreview` 前 3 行与总行数，`#btnCsvApply` 才 `applyCsv()` 落表（原 handler 里的 LINES/META/saveState/广播逻辑抽成 `applyCsv`）。表头文本只走 `textContent`。

**屏幕热插拔**：`_p9` 新增 `ScreenWatch`（`screenschange` 事件 + 2 s 指纹比对：副屏 label/尺寸/坐标 + `screen.*` + `devicePixelRatio`），变化后重枚举、`renderSelect()`、广播 `state`。`ConsoleApp.init()` 里 `Cast.init()` 之后调用 `ScreenWatch.init()`。

**跨 origin 迁移**：`LiveLyricServer.js` 加 `GET/POST /api/mirror`（落 `os.tmpdir()/livelyric-mirror.json`，8 MB 上限，缺 `state` 回 400，CORS 全开）；`_p6` 的 `saveState()` 末尾 `window.LyricMirror && push()`；`_p9` 的 `Migrate`（2.5 s 去抖 POST / GET 检测 / 提示文案 / `apply()` 还原 S+LINES+LINES2+META 并重放 state+lines），按钮 `#btnMigLoad` / `#btnMigSkip` 在「工程」卡片 `#migBox`。

**引擎 I32**：`out.rs` 的采样格式 match 补 `I32` / `U16` / `F64`，回调骨架收成 `arm!` 宏；`tools/asio-probe.mjs` 收 `err` / `stream_err` 事件 fail-fast。

**工程化**：根目录 15 个 `_p*` / `_test_*` 旧快照已删（`src/` 唯一真源）；`tests/fixtures/tc-lib-sample.json` 内置；5 个测试统一 `RESULT` + `process.exitCode`；新增 `tools/test.ps1`（汇总，失败 exit 1）与 `tools/package-desktop.ps1`（零依赖打包到 `dist/`，已 gitignore）；`tools/e2e-desktop.mjs` 截图加 `bringToFront` + 8 s 超时；`desktop/main.js` 支持 `LL_SHOT=1` 关后台节流。

**验证**：构建 272,809 B / `29B6738…FECB89`（两次同哈希）；`tools/test.ps1` 5/5；引擎自测 20/20；ASIO Prism 8ch PASS；打包版 `dist/LiveLyric-Desktop-v1.6.0-win-x64`（80 files / 250,223,610 B；zip 105,591,721 B / `635017B16630FC4FFFF4E26B40D1A6248E7CA31B2CA1D7053CC8E43F2D5AC1BC`）上 e2e 18/18、`tools/probe-features.mjs` 19/19。

**踩坑**：① Prism 开流失败的真因是 I32 未支持，`err` 事件没被探针接住，表现成「超时 / 驱动被占用」——以后加格式先看 `err`。② 打包版被遮挡时 `Page.captureScreenshot` 会永远等帧，必须 `bringToFront` + 超时 + `disable-backgrounding-occluded-windows`。③ 探针脚本用的 CDP WebSocket 不会自己关，末尾必须 `process.exit()`，否则 `node xxx.mjs` 跑完不返回。

### 2026-12-31 增补记录（v1.6.1 逐字动画合成）

**问题**：旧逐字填充是 JS 每帧写 `--p` 让 `background: linear-gradient(... var(--p))` + `background-clip:text` 重新上色，每次写入触发整行样式重算与重绘；帧率低时进度由 JS 驱动会掉队。

**实现**：`_p8_js_out.js` 顶层新增 `KAnim`（全页共用）。`KAnim.on()` = `S.keng !== 'css' && Element.prototype.animate 存在`；`KAnim.times(line, n)` 产出每字 `{t0, d}`，与 `Renderer.wordProgress` 同口径（`gw` 整词 / `t,d` 逐字 / 无字级时间按行评分 / `words[c]` 为空直接亮满）；`KAnim.build(hiEls, line, n)` 给每个高亮层元素 `el.animate([inset(0 100% 0 0), inset(0 0 0 0)], {duration: d*1000, fill:'both', easing:'linear'})` 并 `pause()`，失败则该字直接 `clipPath='inset(0 0 0 0)'` 不黑字；`KAnim.sync(list, time, playing, st)` 暂停时只在 `time !== st.sig` 才写 `currentTime`，播放时首帧/检测到 `|Δsong − Δwall| > 0.12` 即整体重定位并 `play()`，之后每 250ms 巡检一次、单字偏差 >140ms 才校 `currentTime`。

**结构**：输出层 `Renderer.fillText(div, line, isCur)` 在 `S.style==='karaoke' && isCur && KAnim.on()` 时把 `.char` 拆成 `.c-lo + .c-hi`（`this._hiEls`），`fill()` 清空 `_ka/_hiEls` 并重置 `_wP`；`updateWords()` 命中动画引擎时首帧 `KAnim.build` + 每帧 `KAnim.sync`，不再走旧 `--p` 循环；`render(time, blackout, playing)` 新增第三参，`OutApp` 的 `frame()` 传 `this.snap.running`，存到 `Renderer._playing`。`applyStyle()` 加 `k-anim` 类并比较 `_kEng`，变了下帧重建当前行。

**舞台屏**：`StageApp.applyStyle()` 把引擎写进 `data-keng`，`#stageView` 类名加 `k-anim`，变了清 `_v/_kKey/_ka/_hiEls`；`paintCur()` 的 key 加引擎位 `A|P`，`animOn` 时 `.kch` 拆 `.k-lo + .k-hi`，重建后建 `_ka` 并 `KAnim.sync(..., !!this.snap.running, ...)`；`textCur()` 也清 `_ka/_hiEls`。`kpSet()` 旧路保留。

**CSS**：`_p2_css2.css` 在 `.s-karaoke .lyrline.cur .char` 之后加 `.frame.k-anim .lyrline.cur .char`（去渐变、`position:relative`、`color:inherit`）、`.c-lo`（`rgba(255,255,255,.40)`）、`.c-hi`（绝对定位、`#fff`、`clip-path:inset(0 100% 0 0)`、`will-change:clip-path`、`pointer-events:none`）；`_p1_head.html` 在 `.sv-cur .kch` 之后加 `.k-anim .sv-cur .kch` / `.k-lo` / `.k-hi`（`.k-lo` 用 `.32`）。选择器优先级大于旧 `--p` 规则，旧规则原样保留。

**状态与开关**：`DEF_STATE` 加 `keng:'anim'`；`loadState()` 里 `if (S.keng !== 'css') S.keng = 'anim'`；`_p4` 输出设置加「逐字动画合成」开关 `#swKeng`（`title` 带说明）；`_p9` 在 `sw('#swFocus')` 之后单独绑定：`!KAnim.ok()` 时 toast 并拒绝切换，否则切 `S.keng` + `saveState()` + `Bus.send('state', UI.payload())` + `Renderer.applyStyle()`。

**工具**：`tools/probe-features.mjs` 的「逐字叠加后已有字被点亮」由只认 `--p` 改为 `.k-hi` 动画 `currentTime > 0` 或 `--p > 0` 二选一。

**验证**：`engine/.tmp/kanim-check.mjs`（临时不入库）19/19，`engine/.tmp/keng-switch.mjs` 开关往返 PASS；截图 `engine/.tmp/kanim-{out,stage}-{css,anim}.png` 对照一致；构建 282,426 B / `3B3579C4…CD07E7`（两次同哈希）；`tools/test.ps1` 5/5、`tools/e2e-desktop.mjs` 18/18、`tools/probe-features.mjs` 19/19。两引擎 3 s 对比：都 60 FPS（本机 vsync 上限，FPS 无差异）；`Renderer.render` JS 0.049–0.072 → 0.033–0.041 ms/帧；`--p` 写入 190 → 0；`currentTime` 写入 0（播放中未触发校时）；样式重算耗时 11.8–17.6 → 7.3–12.3 ms。

**未验证 / 边界**：只在 Windows Electron 26（Chromium 116）跑过；macOS 10.14.6 未真机；没有度量 `clip-path` 动画是否进合成线程；低配老机器上的帧率收益未实测。

## 当前能力速览

- 11 种字幕样式：classic / karaoke / glow / bounce / vertical / minimal / type / neon / duo / marquee / persp；4 组组合预设。**v1.6.1 起** karaoke 逐字填充（输出层与舞台屏逐字）默认走双层 `clip-path` + WAAPI 动画（`KAnim`，`S.keng='anim'`），控制台「逐字动画合成」关掉或环境无 `Element.animate` 时回退旧 `--p` 渐变。
- 时间码源：LTC（自带解码器，跨零间隔判位 + bit cell 相位跟踪）、MTC（quarter/full frame 收发双向）、WS（断线指数退避重连 + 5 s 心跳）。
- MIDI 遥控（v1.5.0）：note/CC，Learn 绑定，5 个动作，绑定持久化。
- 舞台屏（v1.5.2）：独立第三窗口，只有当前行 / 下一行 / 到下一行剩余秒数；七种排版（居中 / 提词 / 上下 / 单行 / 逐字 / 竖排 / 双语），逐字按时间轴像卡拉 OK 点亮、英文整词同步推进，竖排为垂直列，双语把第二轨贴到当前行正下方，长句按字宽均衡断两行；独立目标屏与全屏。**v1.6.0 增**：字号按 `min(1vw,1.78vh)` 换算（竖屏 1.15vh）+ 0.7–1.5 倍率滑杆；居中/提词/上下/单行 可叠加逐字点亮；屏幕热插拔与 DPI 变化自动重算。
- MIDI 自动化（v1.6.0）：按时间轴到点发 Note / CC / PC，事件按曲目存，跳转不补发，Note 自动松键。
- 第二歌词轨（v1.6.0）：双语 / 和声独立一轨，独立偏移，可选上输出层 / 舞台屏 / 两边。
- 监视墙（v1.6.0）：输出层与舞台屏每秒心跳，3 s 无回报转黄，带当前行 / 时间码 / 全屏标记。
- Program 多轨引擎（beta）：Rust 原生 + Electron 26 桌面壳，一条流一块端点、每轨指派通道对、端点内混音、全局微秒主时钟；调音台可改增益/声像/静音/独奏并看电平；歌词走 WS 网络桥跟随。
- 每首独立偏移、歌单连续累计（含每首间隔）、Cue 打点模式、`⌚` 绝对码歌词库导入导出。
- 舞台可读性：字距 / 描边 / 阴影 / 镜面 / 倒计时 / 临时上屏；工程 JSON 导出导入。
- 在线取词：网易云 / QQ（内置服务）+ LRCLIB / AMLL TTML（公网直取，v1.5.0），成功即写缓存，失败回退缓存。
- 多源逐字（v1.5.0）：行级结果按 ID 自动补 AMLL 逐字，补不到静默维持行级。
- CSV 导入 / SRT 导出（v1.5.0）；**列映射面板（v1.6.0）**：`歌词,起点` 这类列序自动猜列、可手改、先预览再应用。
- 跨 origin 存档迁移（v1.6.0）：存档镜像到本地服务 `/api/mirror`，换端口/换机器第一次打开会提示「导入上一份」。
- 界面日版 / 夜版 / 自动（v1.4.12），只切控制台与弹窗，投屏画面不受影响。
- 投屏 / 全屏设置（v1.4.12）：副屏定位（Window Management API 或手动坐标）+ 三种全屏方式 + 失败自动铺满。

## 已知边界

- 浏览器直连网易云 / QQ 官方歌词接口会被同源与防盗链拦，必须走本地服务。
- 网易云同时请求新旧两个接口并按行数择优：新版接口毫秒精度但匿名态正文可能被版权过滤残缺；旧接口百分秒精度、正文完整。
- 网易云匿名态基本拿不到 `yrc` 字级时间，逐字请用 QQ 源或打开「自动补 AMLL 逐字」。
- LRCLIB / AMLL 走公网，现场无外网时只剩网易云 / QQ（内置服务）与离线缓存。
- AMLL TTML 库按平台 ID 收录，覆盖不全；补不到逐字不报错，静默维持行级（控制台会有 2 条 404 探测，属正常）。
- MTC 输出依赖系统里的虚拟 MIDI 端口（IAC / loopMIDI）；Web MIDI 只在 Chromium 系可用，Safari 不支持。
- `requestMIDIAccess` 在少数环境会既不弹窗也不拒绝，`MidiHub.ensure()` 加了 10 s 超时兜底；超时后需在地址栏允许「MIDI 设备」再点一次。
- MIDI 遥控只绑「按下」，不支持长按连发；同一条消息只能绑一个动作。
- 舞台屏与输出层一样受 `requestFullscreen` 手势限制；脚本失败靠铺满 + `⌃⌘F` / `F11`。
- 舞台屏不读存档：控制台关掉、或用另一个 origin 打开，它会停在最后一帧。
- 输出层全屏依赖 `requestFullscreen`，且必须是**输出窗口自身**的用户手势；控制台隔着窗口调用会被拒，自动退铺满。macOS 上 `⌃⌘F` 是可靠退路（Safari 桌面版 Fullscreen API 不全）。
- 副屏枚举依赖 Window Management API：Chrome / Edge 可用，Safari 不可用，只能手动填坐标；自动化环境里授权弹窗会挂起，靠 8 s 超时兜底。
- 单屏机器上 `moveTo` 负坐标会被 OS 夹到 0；真实双屏/异 DPI 下的落位未在真机实测。
- 竖排样式下拉丁字母按 CJK 竖排规则逐字成列，属该排版固有表现，不做拉丁特例。
- 缓存与状态只存本机浏览器、且按 origin 隔离，换机器/清缓存/换端口都要重新取词或导入工程。
- 面板「写前比对」假设状态字段只由控制台自己写；以后别处改同一行文字要同时清缓存，否则停在旧值。
- LTC 是满幅音频，只能进声卡输入，绝不能送扬声器。
- 逐字动画合成（v1.6.1）只在 Windows Electron 26 / Chromium 116 验证；macOS 10.14.6 未真机跑过；`clip-path` 动画是否进合成线程、老机器帧率收益都未实测（本机两引擎都锁 60 FPS）。
- 时间码断链不会停走：按最后帧自由续走并标红 `RUN · FREE`，这是演出取舍而非缺陷。

## 待办

1. **版本与发行**：v1.6.1 已发布（tag `v1.6.1`，两个资产已上传）。下一版发版流程：`APP_VER` + `<title>` → README/CHANGELOG/`RELEASE-vX.md` → 构建核对字节与哈希 → 5 文件 `LiveLyric-vX.zip` + `pwsh -File tools\package-desktop.ps1` 绿色包 → commit + annotated tag + `gh release create`（用户要求发版前先说一声）。
2. **真机验证缺口**：macOS 10.14.6（引擎与 Electron 壳都还没在目标机编译运行）、真实双屏/异 DPI 下的副屏落位与舞台屏字号、`getScreenDetails` 授权后的多屏枚举、真实 MIDI 硬件（IAC / loopMIDI / 脚踏 / 打击垫）的 MTC 收发与遥控、macOS 上舞台窗原生全屏——都只在本机 Windows + 单屏 + 桩端口验证过。
3. **网易云逐字**：匿名态拿不到 `yrc`，靠 AMLL TTML 兜底；要更稳得带登录 cookie 走 eapi（服务端已留签名路径，未接登录态）。
4. **VJ-Studio 交叉核对**：v1.4.10 的 CHANGELOG 提到与 VJ-Studio v3.11.1 做过双软件对照，结论散落在当次对话里，没形成文档。补一份到 README 或 `docs/`（**只写文档，不碰 VJ-Studio 代码**）。
5. **MTC 输出精度**：`setInterval(4ms)` 在 Windows 上实际粒度约 15.6 ms，靠「序号变化才发」不漂，但连续帧间有 ±1 帧抖动；敏感场合可改 `AudioWorklet` 或 rAF + 高精度时间戳。
6. **桌面分发**：现在只有绿色包（`dist/…-win-x64.zip`，解压 250 MB / 压缩 105 MB），没做安装器、代码签名、自动更新；Electron 体积是主要成本，考虑过 Tauri 但 WKWebView 没有 Web MIDI，否决。
7. **迁移镜像只有一份**：`/api/mirror` 只保留最近一次上报（覆盖写），没有历史多份；要「按工程回滚」得先区分出多份存档的键。

## 发行记录

| 版本 | 日期 | 提交 | tag | 资产 |
|---|---|---|---|---|
| v1.6.1 | 2027-01-02 | PENDING_SHA（逐字动画合成；v1.6.0 全部功能随本版首次发布） | `v1.6.1` | `LiveLyric-v1.6.1.zip`（156,880 B，SHA256 `7D3905C5…6AAA7A`）+ `LiveLyric-Desktop-v1.6.1-win-x64.zip`（105,594,637 B，SHA256 `D8ACE584…D5244B`） |
| v1.6.0 | 2026-12-30 | `f47c57f`（MIDI 自动化 + 第二轨 + 监视墙 + 舞台字号/逐字叠加/CSV 映射 + Program 多轨引擎） | 未发布 | 本地绿色包 `dist/LiveLyric-Desktop-v1.6.0-win-x64.zip`（105,591,721 B，SHA256 `635017B1…5AC1BC`，未上传） |
| v1.5.2 | 2026-12-06 | `418375d`（舞台屏逐字排版） | 未发布 | — |
| v1.5.1 | 2026-12-03 | `dab3516`（舞台屏纯歌词 + 四排版） | 未发布 | — |
| v1.5.0 | 2026-12-03 | `f8bae4a`（功能） | `v1.5.0` | `LiveLyric-v1.5.0.zip`（120,448 B） |
| v1.4.12 | 2026-11-22 | `82d216f` / `c705c4c`（发布） | `v1.4.12` → `c705c4c` | `LiveLyric-v1.4.12.zip`（100,047 B） |
| v1.4.11 | 2026-11-21 | `e3b3550` | `v1.4.11` | — |

## 接手须知（约束）

- 源码**只改 `src/_p1…_p9`**，改完跑 `tools\build.ps1` 重拼 `LiveLyric.html`，并核对字节数与哈希。
- **唯一允许动 `LiveLyricServer.js` 的场景**：v1.6.0 加的 `/api/mirror`（跨 origin 迁移镜像）。其它服务端改动先问。
- **不要动 VJ-Studio 的任何文件**（含其仓库、配置、运行时目录）。
- 不要直接改 `LiveLyric.html`、不要改根目录副本（根目录的 `_p*` / `_test_*` 已于 2026-12-30 删除，别再拷回来）。
- 改完跑 `pwsh -File tools\test.ps1`（5 个测试，任一失败 exit 1）；动引擎再跑 `node tools\engine-selftest.mjs`；动桌面壳/打包再跑 `node tools\e2e-desktop.mjs` 与 `node tools\probe-features.mjs`（都需先起带 `--remote-debugging-port` 的 Electron，`CDP` 环境变量指过去）。
- 打包：`pwsh -File tools\package-desktop.ps1` → `dist\LiveLyric-Desktop-v<ver>-win-x64\` 与同名 zip（`dist/` 已 gitignore，别入库）。
- 提交前看一眼 `git status`，发行包 zip 不入库。

## 新项目第一条消息（可直接粘贴）

> 接手 LiveLyric 项目。本地目录 `E:\AI\豆包\vj\LiveLyric`，仓库 https://github.com/glaypan/LiveLyric，当前 v1.6.1。先读 `README.md` 和 `HANDOFF.md`。源码只改 `src/_p1…_p9`，改完跑 `tools\build.ps1` 重拼 `LiveLyric.html`。不要动 VJ-Studio 的任何文件。
