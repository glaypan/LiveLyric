# llengine —— LiveLyric Program 多轨音频引擎

`engine/` 是一个独立的 Rust 二进制：**一条 cpal Stream = 一块物理输出端点**，每条音轨可以指派到不同端点的不同通道对，端点内实时混音，全局共用一个主时钟。

它是「Program 多轨播放 + 声卡多通道」的实现体，也是浏览器做不到的那部分的唯一补充。LiveLyric.html 本身不需要它，探测不到引擎时一切照旧。

---

## 1. 为什么不在网页里做

| 限制 | 实测/文档结论 |
| --- | --- |
| `AudioContext.destination.maxChannelCount` | 恒为 2，拿不到 4/8/16 通道 |
| `<audio>.setSinkId()` | 只能把整个元素换到另一块设备，不能把单轨送到「这块声卡的第 3、4 路」 |
| WebAudio 输出设备选择 | 同上，只能整图换 sink |

所以真多通道必须落到原生音频栈：Windows 上是 WASAPI（共享/独占），macOS 上是 CoreAudio HAL，专业场景再加 ASIO。

---

## 2. 构建

需要 Rust stable（本机验过 1.100.1 / MSVC 工具链）。`cargo` 若不在 PATH，构建时必须把 toolchain 的 bin 一起加进去，否则 build script 报 `failed to run rustc --version: program not found`。

Windows：

```powershell
cd engine
$env:PATH="$env:USERPROFILE\.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin;$env:PATH"
cargo build --release
# 产物 engine\target\release\llengine.exe
```

macOS（含 10.14.6）：

```bash
cd engine
rustup target add x86_64-apple-darwin     # 2012 MBP 是 Intel，无需交叉
cargo build --release
# 产物 engine/target/release/llengine
```

依赖：`cpal 0.15`（设备与流）、`symphonia 0.5`（纯 Rust 解码 mp3/flac/wav/aiff/pcm/isomp4）、`serde_json 1`。
没有任何 C 依赖，macOS 侧不需要额外框架，最低系统版本由 cpal/CoreAudio 决定（10.12+），10.14.6 可用。

### ASIO（可选，默认关闭）

ASIO SDK 受 Steinberg 许可限制，不能随仓库分发。**官方直链可直接下，不用注册**：

```powershell
# 1. 官方 SDK（Steinberg 自己域名，5.3 MB）
Invoke-WebRequest "https://download.steinberg.net/sdk_downloads/asiosdk_2.3.3_2019-06-14.zip" -OutFile "$env:TEMP\asiosdk.zip"
Expand-Archive "$env:TEMP\asiosdk.zip" -DestinationPath "C:\asio"

# 2. 三个环境变量（名字别写错：cpal 认 CPAL_ASIO_DIR）
$env:CPAL_ASIO_DIR="C:\asio\asiosdk_2.3.3_2019-06-14"   # 里面要有 common\ host\ driver\
$env:LIBCLANG_PATH="C:\Users\<你>\AppData\Local\Programs\Swift\Toolchains\6.3.3+Asserts\usr\bin"  # asio-sys 用 bindgen，要 libclang.dll
$env:PATH="$env:USERPROFILE\.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin;$env:PATH"

# 3. 编译
cargo build --release --features asio

# 4. 运行时选后端
$env:LL_HOST="asio"; .\target\release\llengine.exe --devices
```

踩过的三个坑（都已在代码/文档里消化）：

1. 变量名是 **`CPAL_ASIO_DIR`**，不是 `ASIO_SDK_DIR`；指错了会报 `IO error ... \host: 系统找不到指定的路径`。
2. 缺 libclang 时 asio-sys 的 bindgen 会 panic `Unable to find libclang`。装了 Swift 就有现成的（`...\Swift\Toolchains\*\usr\bin\libclang.dll` 91 MB），指 `LIBCLANG_PATH` 即可，不必单独装 LLVM。
3. `cpal::Host` **没有实现 Clone**，无法塞进 `OnceLock` 后按值返回 —— 只能返回 `&'static Host`。

ASIO 下的真实枚举（本机 Prism Sound USB Audio Class 2.0）：

| 后端 | 看到的端点 | 通道 |
| --- | --- | --- |
| WASAPI | `Analog Out (1+2)` / `Analog Out (3+4)` / `Digital Out` / `Headphone` 四个 2 通道端点 | 每端点 2 |
| ASIO | `Prism Sound USB Audio Class 2.0` **一个端点** | **8** |

也就是说 ASIO 下才真正是「单流多通道 + 通道映射」，WASAPI 只能一块端点一条流。设备名里带 ASIO 的还有 VoiceMeeter（8/22/34 路）、Waves SoundGrid（64 路）、L-ISA（96 路），都可作虚拟通道测试用。

**注意：ASIO 的设备序号每次枚举都可能变**（驱动加载顺序影响），所以 `open` 支持 `{"cmd":"open","name":"Prism"}` 按名字子串匹配，别写死 `ep`。

### 主时钟：从「累加帧数」改成「驱动硬件时间戳」

原来主时钟按 `每次回调帧数 / 采样率` 累加，在 ASIO 下只走到墙钟的 **0.57 倍**。原因是 ASIO 的缓冲大小不由我们决定（`BufferSize::Default` 时由驱动给），回调节奏和真实时间脱钩，帧数累加必然偏。

解法不是改 ASIO，而是用 cpal 本来就给了的东西：输出回调的第二个参数 `OutputCallbackInfo::timestamp().playback` 是 **驱动的播放时刻**（ASIO 里由 `asio_info.system_time` 换算，CoreAudio/WASAPI 同样给硬件时间戳）。拿它减去 play/seek 那一刻的锚点，就是真实位置：

```rust
if let Some(el) = ts.duration_since(&start) {
    commit_pos(shared, base_us + el.as_micros() as u64);
}
```

`play / pause / stop / seek` 会自增 `Shared.clock_gen`，回调发现代数变了就重置锚点，所以跳转、暂停、切歌都不会串。取不到时间戳时自动退回原来的帧数累加。

实测（`tools/asio-probe.mjs`，VoiceMeeter 22 通道端点，8 秒轨）：**1.189 s / 1.200 s 墙钟，差 11 ms**；WASAPI 侧 `engine-selftest` 仍是 1.22 / 1.215。桌面端 18/18、引擎自测 20/20 全部复跑通过。

**仍未复测**：真机 Prism ASIO 被 VoiceMeeter 占着打不开，8 通道硬件路径的时钟精度待你在现场确认一次。

---

## 3. CLI

```
llengine --devices      # 打印 {"ev":"devices","list":[...]} 后退出
llengine --version      # {"ev":"version","ver":"0.2.0"}
llengine --help
llengine                # 进入 stdin/stdout 逐行 JSON 协议模式
```

`devices` 每一项：`{idx, name, ch, rate, fmt, default}`。`idx` 是后续所有命令里引用的端点号。

---

## 4. 协议（stdin 一行一条 JSON 命令，stdout 一行一条 JSON 事件）

### 4.1 命令

| 命令 | 参数 | 说明 |
| --- | --- | --- |
| `devices` | — | 回 `devices` 事件 |
| `open` | `ep` | 打开端点。第一条打开的端点成为 master（主时钟源） |
| `close` | `ep` | 关闭端点；该端点上的轨自动变回未指派；关掉 master 后时钟停止推进 |
| `load` | `name`, `path` | 解码整文件到内存，返回 `id` |
| `unload` | `id` | 卸下音轨 |
| `route` | `id`, `ep`, `slot`, `mono` | 指派到端点 `ep`、起始通道 `slot`；`mono=true` 时只走 `slot` 这一路（默认 false，即占 `slot`、`slot+1`） |
| `gain` | `id`, `db` | 增益，-120..+12 dB |
| `pan` | `id`, `v` | 声像 -1..1（平衡律：居中不衰减） |
| `mute` / `solo` | `id`, `v` | 布尔 |
| `play` / `pause` / `stop` | — | `stop` 同时把位置归零 |
| `seek` | `sec` | 改时钟，不改任何音频缓冲 |
| `state` | — | 回完整 `state` 快照 |
| `quit` | — | 回 `bye` 并退出 |

### 4.2 事件

`ready` `devices` `opened` `closed` `loaded` `unloaded` `routed` `gain` `pan` `mute` `solo` `playing` `paused` `stopped` `seeked` `state` `tick` `ended` `err` `stream_err` `bye`

- `tick`：20 Hz，`{ev:"tick",pos,playing}`，给前端做歌词时钟。
- `ended`：`stop_at_end` 且位置到达最长轨末尾时发出，同时 `playing=false`。
- `err`：`{ev:"err",msg,...}`，参数错、文件解码失败、端点未打开等都会走这里，**不会退出进程**。
- 表计一律返回 dB，`-120` 表示静音。

`state` 形状：

```json
{"ev":"state","pos":12.345,"playing":true,"dur":238.4,"master":3,
 "tracks":[{"id":0,"name":"A","ch":1,"rate":44100,"dur":1.0,
            "gain":0.0,"pan":0.0,"mute":false,"solo":false,
            "ep":3,"slot":0,"mono":true,"peak":-6.02}],
 "eps":[{"idx":3,"name":"Analog Out (1+2)","ch":2,"rate":48000,
         "open":true,"cb":512,"peak":[-1.35,-12.04]}]}
```

---

## 5. 时钟与同步语义（关键）

- **位置只有一个来源**：`Shared.pos_us`（`AtomicU64`，微秒）。只有当前 master 端点（`Shared.master`，idx+1，运行时可变）的回调推进它，其它端点每个 buffer 读同一个值。
- **采样先于推进（2026-12-25 修）**：回调里先用驱动时间戳算出本缓冲区**起点** `start_us`，按它取样混音，混完才把 `pos_us` 写成**末尾** `end_us`。旧顺序是先按上一次的 `pos` 混、混完再改 `pos`，每段音频都比时钟晚一个 buffer（ASIO 3–10 ms / WASAPI 10–20 ms）。
- **采样按时间取样**：`Track::at(t)` 用 `t * rate` 定位并线性插值。因此 44.1k 的轨放 48k 的端点上不漂移；`seek` 只改时钟，所有轨立刻对齐。
- 多块端点跑在各自硬件的时钟域里，共享模式下彼此有 ±10–30 ms 的相位差，**本引擎不做跨端点锁相**（需要时用 ASIO 单设备多通道，或外部字时钟）。
- 关掉 master 端点后会立刻改选剩余端点里第一块当 master，时钟不停走。
- `play` 时若位置已在结尾会先归零（否则播完后再按播放会立刻再次 `ended`）。

## 6. 参数热更新与实时安全

所有可调量（gain/pan/mute/solo/ep/slot/mono/peak）都是原子量。音频回调只 `try_read()` 拿一次轨列表快照，拿不到就输出静音，**绝不阻塞音频线程**；`scratch` 缓冲复用、回调内无分配。尾端钳位用的最长轨时长 `Shared.dur_us` 也是原子量，由 `load/unload` 后调用 `recalc_dur()` 重算，回调里不再碰 `tracks` 读锁。

路由到未打开的端点时 `route` 只回 `err`，**不改**这条轨的原有路由（桌面调音台在切换端点前会先 `open`）。立体声轨的 `slot` 落在最后一对通道时右声道没有位置就丢弃，不会回绕到 ch0。

## 7. 与 LiveLyric 的接法

桌面壳（`desktop/`）负责三件事：起页面服务、起引擎、把引擎位置广播成 WebSocket。

LiveLyric 控制台把**时间码源**选成「网络桥」，地址填 `ws://127.0.0.1:17322`，歌词就跟着引擎走（`_p7_js_clock.js` 的 `WsBridge` 认 `{"song": number}`）。暂停引擎，歌词立刻停——证明它跟的是引擎而不是墙钟。

## 8. 采样格式

端点回调按 `default_output_config()`（取不到退第一条 `supported_output_configs()` 的最高采样率）决定写出的样本类型，目前支持 **F32 / I16 / I32 / U16 / F64**，三种新加的（2026-12-30）共用同一个 `arm!` 宏骨架，只有末尾数值换算不同。

不支持的格式回 `{"ev":"err","msg":"<设备> 的采样格式 XX 暂不支持"}`，**不会挂住**。排查时先看 `err`：`tools/asio-probe.mjs` 以前只等 `opened`，Prism 的 I32 就表现成「开流超时」，容易被误判成驱动被别的程序占用。

## 9. 验证

```powershell
node tools\genwav.mjs engine\.tmp        # 生成 5 个测试 WAV
node tools\engine-selftest.mjs           # 引擎 20 项：电平/路由/静音/声像/增益/时钟/暂停/seek/到结尾停
node tools\e2e-desktop.mjs               # 桌面端 18 项（需先起 electron 并带 9222 或 CDP 指过去）
node tools\probe-features.mjs            # v1.6.0 新功能 19 项（逐字叠加/字号倍率/CSV 映射/镜像/迁移）
node tools\asio-probe.mjs [ep]           # ASIO 通道分道 + 主时钟（需 --features asio 编译）
node tools\ws-probe.mjs                  # WS 广播格式
```

## 10. 已知限制

1. 整文件解码驻留内存：5 分钟立体声 ≈ 53 MB/轨，未做流式。
2. 无跨端点延迟补偿（见 5）。
3. ASIO 已能编、能枚举、能开流、通道精确、主时钟对齐：**2026-12-30 真机 Prism Sound USB Audio Class 2.0 8 通道开流通过**，`slot=0` / `slot=6` 各 `-6.02 dB`（其余 `-120`），主时钟 1.208 s / 墙钟 1.200 s。ASIO 设备序号会变，别写死 `ep`，用 `open{name}` 子串匹配。
4. macOS 侧代码不含平台专有调用，但尚未在 10.14.6 真机编译运行过。
5. `ended` 事件仍从音频回调线程 `eprintln!` 写 stderr（只在到结尾触发一次）。
