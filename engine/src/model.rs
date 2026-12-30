// 轨道模型与共享状态
// 所有可调参数用原子量，音频回调只读共享引用、不拿写锁
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Mutex, RwLock};

pub const NO_EP: usize = usize::MAX;

pub struct Track {
    pub id: u32,
    pub name: String,
    pub path: String,
    pub pcm: Vec<f32>, // 交错，原始采样率
    pub ch: usize,     // 1 或 2
    pub rate: u32,
    pub dur: f64,

    gain_bits: AtomicU32, // 线性增益（f32 位）
    pan_bits: AtomicU32,  // -1..1
    mute: AtomicBool,
    solo: AtomicBool,
    ep: AtomicUsize,
    slot: AtomicUsize,
    mono: AtomicBool,
    peak: AtomicU32,
}

impl Track {
    pub fn new(id: u32, name: String, path: String, pcm: Vec<f32>, ch: usize, rate: u32) -> Self {
        let frames = pcm.len() / ch.max(1);
        let dur = frames as f64 / rate as f64;
        Self {
            id,
            name,
            path,
            pcm,
            ch,
            rate,
            dur,
            gain_bits: AtomicU32::new(1.0f32.to_bits()),
            pan_bits: AtomicU32::new(0.0f32.to_bits()),
            mute: AtomicBool::new(false),
            solo: AtomicBool::new(false),
            ep: AtomicUsize::new(NO_EP),
            slot: AtomicUsize::new(0),
            mono: AtomicBool::new(false),
            peak: AtomicU32::new(0),
        }
    }

    #[inline]
    pub fn gain(&self) -> f32 {
        f32::from_bits(self.gain_bits.load(Ordering::Relaxed))
    }
    pub fn set_gain(&self, v: f32) {
        self.gain_bits.store(v.to_bits(), Ordering::Relaxed);
    }
    #[inline]
    pub fn pan(&self) -> f32 {
        f32::from_bits(self.pan_bits.load(Ordering::Relaxed))
    }
    pub fn set_pan(&self, v: f32) {
        self.pan_bits.store(v.clamp(-1.0, 1.0).to_bits(), Ordering::Relaxed);
    }
    #[inline]
    pub fn mute(&self) -> bool {
        self.mute.load(Ordering::Relaxed)
    }
    pub fn set_mute(&self, v: bool) {
        self.mute.store(v, Ordering::Relaxed);
    }
    #[inline]
    pub fn solo(&self) -> bool {
        self.solo.load(Ordering::Relaxed)
    }
    pub fn set_solo(&self, v: bool) {
        self.solo.store(v, Ordering::Relaxed);
    }
    #[inline]
    pub fn ep(&self) -> Option<usize> {
        match self.ep.load(Ordering::Relaxed) {
            NO_EP => None,
            v => Some(v),
        }
    }
    pub fn set_ep(&self, v: Option<usize>) {
        self.ep
            .store(v.unwrap_or(NO_EP), Ordering::Relaxed);
    }
    #[inline]
    pub fn slot(&self) -> usize {
        self.slot.load(Ordering::Relaxed)
    }
    pub fn set_slot(&self, v: usize) {
        self.slot.store(v, Ordering::Relaxed);
    }
    #[inline]
    pub fn mono(&self) -> bool {
        self.mono.load(Ordering::Relaxed)
    }
    pub fn set_mono(&self, v: bool) {
        self.mono.store(v, Ordering::Relaxed);
    }

    pub fn set_peak(&self, v: f32) {
        self.peak.store(v.to_bits(), Ordering::Relaxed);
    }
    pub fn get_peak(&self) -> f32 {
        f32::from_bits(self.peak.load(Ordering::Relaxed))
    }

    pub fn frames(&self) -> usize {
        self.pcm.len() / self.ch.max(1)
    }

    /// 声像用「平衡」律：居中不衰减（立体声 Program 不该无故掉 3 dB），
    /// 往一边推就压另一边，推到底只剩一边。
    pub fn pan_gains(&self) -> (f32, f32) {
        if self.ch == 1 || self.mono() {
            return (1.0, 1.0);
        }
        let p = self.pan();
        let gl = if p > 0.0 { 1.0 - p } else { 1.0 };
        let gr = if p < 0.0 { 1.0 + p } else { 1.0 };
        (gl, gr)
    }

    /// t 秒处的（左, 右），线性插值，立体声源；单声道源左右相同
    #[inline]
    pub fn at(&self, t: f64) -> (f32, f32) {
        if t < 0.0 || t >= self.dur {
            return (0.0, 0.0);
        }
        let pos = t * self.rate as f64;
        let i = pos as usize;
        let n = self.frames();
        if i >= n {
            return (0.0, 0.0);
        }
        let frac = (pos - i as f64) as f32;
        let c = self.ch;
        let base = i * c;
        if i + 1 >= n {
            let l = self.pcm[base];
            let r = if c > 1 { self.pcm[base + 1] } else { l };
            return (l, r);
        }
        let nx = base + c;
        let (l0, l1) = (self.pcm[base], self.pcm[nx]);
        let l = l0 + (l1 - l0) * frac;
        if c > 1 {
            let (r0, r1) = (self.pcm[base + 1], self.pcm[nx + 1]);
            (l, r0 + (r1 - r0) * frac)
        } else {
            (l, l)
        }
    }
}

/// 端点的实时表计，回调和控制侧共享
pub struct EpMeters {
    pub idx: usize,
    pub name: String,
    pub ch: usize,
    pub rate: u32,
    pub cb: AtomicU64,
    pub peak: Vec<AtomicU32>,
}

impl EpMeters {
    pub fn new(idx: usize, name: String, ch: usize, rate: u32) -> Self {
        Self {
            idx,
            name,
            ch,
            rate,
            cb: AtomicU64::new(0),
            peak: (0..ch).map(|_| AtomicU32::new(0)).collect(),
        }
    }
    pub fn set_peak(&self, ch: usize, v: f32) {
        if let Some(p) = self.peak.get(ch) {
            p.store(v.to_bits(), Ordering::Relaxed);
        }
    }
    pub fn get_peak(&self, ch: usize) -> f32 {
        self.peak
            .get(ch)
            .map(|p| f32::from_bits(p.load(Ordering::Relaxed)))
            .unwrap_or(0.0)
    }
}

pub struct Shared {
    pub tracks: RwLock<Vec<std::sync::Arc<Track>>>,
    /// 主时钟，单位微秒；只有主端点回调推进，所有端点读同一个值
    pub pos_us: AtomicU64,
    pub playing: AtomicBool,
    pub stop_at_end: AtomicBool,
    /// play / pause / seek / stop 时自增，让音频回调知道该重置时钟锚点
    pub clock_gen: AtomicU64,
    /// 全部轨道的最大时长（微秒）。音频回调里要用它钳位尾端点，
    /// 不能去读 tracks 锁（load/unload 持写锁时会把实时线程卡住）——由控制线程维护
    pub dur_us: AtomicU64,
    /// 当前主端点：idx + 1，0 = 没有主端点；时钟只由主端点回调推进
    pub master: AtomicUsize,
    pub meters: Mutex<Vec<std::sync::Arc<EpMeters>>>,
    pub next_id: AtomicU32,
}

impl Shared {
    pub fn new() -> Self {
        Self {
            tracks: RwLock::new(Vec::new()),
            pos_us: AtomicU64::new(0),
            playing: AtomicBool::new(false),
            stop_at_end: AtomicBool::new(true),
            clock_gen: AtomicU64::new(0),
            dur_us: AtomicU64::new(0),
            master: AtomicUsize::new(0),
            meters: Mutex::new(Vec::new()),
            next_id: AtomicU32::new(1),
        }
    }

    pub fn pos_sec(&self) -> f64 {
        self.pos_us.load(Ordering::Relaxed) as f64 / 1_000_000.0
    }

    /// 只在非实时线程调用（load / unload 之后）：重算最长轨时长写进原子量
    pub fn recalc_dur(&self) {
        let d = self
            .tracks
            .read()
            .map(|t| t.iter().map(|x| x.dur).fold(0.0_f64, f64::max))
            .unwrap_or(0.0);
        self.dur_us.store((d * 1_000_000.0) as u64, Ordering::Relaxed);
    }

    /// 读最长轨时长（秒），不拿锁，可在音频回调里调用
    pub fn max_dur(&self) -> f64 {
        self.dur_us.load(Ordering::Relaxed) as f64 / 1_000_000.0
    }

    /// 最长轨时长（微秒），音频回调钳位用
    pub fn dur_us(&self) -> u64 {
        self.dur_us.load(Ordering::Relaxed)
    }

    pub fn set_master(&self, ep: Option<usize>) {
        self.master.store(ep.map(|i| i + 1).unwrap_or(0), Ordering::Relaxed);
    }

    pub fn is_master(&self, ep: usize) -> bool {
        self.master.load(Ordering::Relaxed) == ep + 1
    }
}
