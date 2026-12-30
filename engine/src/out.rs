// 输出端点：一条 cpal Stream = 一块物理设备的共享模式流
// 端点内的多轨混音、通道对指派、总线表计都在这里完成
use crate::model::{EpMeters, Shared};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, Stream, StreamConfig};
use std::sync::atomic::Ordering;
use std::sync::Arc;

pub struct DeviceInfo {
    pub idx: usize,
    pub name: String,
    pub ch: usize,
    pub rate: u32,
    pub fmt: String,
    pub is_default: bool,
}

/// 选主机后端：ASIO 需在编译时开 feature，运行时用 LL_HOST=asio 选
/// （macOS 上只有 coreaudio，LL_HOST 无效）
pub fn current_host() -> &'static cpal::Host {
    static HOST: std::sync::OnceLock<cpal::Host> = std::sync::OnceLock::new();
    HOST.get_or_init(|| {
        let want = std::env::var("LL_HOST").unwrap_or_default().to_lowercase();
        #[cfg(all(target_os = "windows", feature = "asio"))]
        if want == "asio" {
            if let Ok(h) = cpal::host_from_id(cpal::HostId::Asio) {
                return h;
            }
            eprintln!(r#"{{"ev":"warn","msg":"ASIO 后端不可用，回退默认主机"}}"#);
        }
        #[cfg(all(target_os = "windows", not(feature = "asio")))]
        if want == "asio" {
            eprintln!(r#"{{"ev":"warn","msg":"这个二进制没编 ASIO（需 --features asio）"}}"#);
        }
        let _ = want;
        cpal::default_host()
    })
}

pub fn list_devices() -> Vec<DeviceInfo> {
    let host = current_host();
    let def_name = host
        .default_output_device()
        .and_then(|d| d.name().ok())
        .unwrap_or_default();

    let mut out = Vec::new();
    if let Ok(devs) = host.output_devices() {
        for (i, d) in devs.enumerate() {
            let name = d.name().unwrap_or_else(|_| format!("设备 {i}"));
            let (ch, rate, fmt) = match d.default_output_config() {
                Ok(c) => (
                    c.channels() as usize,
                    c.sample_rate().0,
                    format!("{:?}", c.sample_format()),
                ),
                Err(_) => (2, 48000, "?".into()),
            };
            out.push(DeviceInfo {
                idx: i,
                is_default: name == def_name,
                name,
                ch,
                rate,
                fmt,
            });
        }
    }
    out
}

fn pick_device(host: &cpal::Host, idx: usize) -> Result<cpal::Device, String> {
    host.output_devices()
        .map_err(|e| format!("枚举失败：{e}"))?
        .nth(idx)
        .ok_or_else(|| format!("没有第 {idx} 块输出设备"))
}

/// 打开指定端点。返回的 Stream 必须由调用线程持有，Drop 即关流。
/// 主端点（时钟由谁推进）记在 Shared.master 上，运行时可变：close 掉主端点后能改选另一块。
pub fn open_endpoint(
    dev_idx: usize,
    shared: Arc<Shared>,
) -> Result<(Stream, Arc<EpMeters>), String> {
    let host = current_host();
    let dev = pick_device(host, dev_idx)?;
    let name = dev.name().unwrap_or_else(|_| format!("设备 {dev_idx}"));
    // ASIO 驱动不总给 default_output_config，退一步取第一条受支持配置
    let cfg = dev.default_output_config().or_else(|_| {
        dev.supported_output_configs()
            .map_err(|e| e.to_string())
            .and_then(|mut it| {
                it.next()
                    .ok_or_else(|| "没有可用输出配置".to_string())
                    .map(|r| r.with_max_sample_rate())
            })
    })
    .map_err(|e| format!("{name} 没有默认输出配置：{e}"))?;
    let fmt = cfg.sample_format();
    let sc: StreamConfig = cfg.into();
    let ch = sc.channels as usize;
    let rate = sc.sample_rate.0;

    let meters = Arc::new(EpMeters::new(dev_idx, name.clone(), ch, rate));
    {
        let mut reg = shared.meters.lock().unwrap();
        reg.retain(|m| m.idx != dev_idx);
        reg.push(meters.clone());
    }

    let err_idx = dev_idx;
    let err_fn = move |e: cpal::StreamError| {
        eprintln!(
            "{}",
            serde_json::json!({"ev":"stream_err","ep":err_idx,"msg":e.to_string()})
        );
    };

    let m = meters.clone();
    let sh = shared.clone();
    let mut carry: f64 = 0.0;
    let mut scratch: Vec<f32> = Vec::new();
    // 时钟锚点：优先用驱动给的硬件时间戳（ASIO/CoreAudio 都有），而不是累加帧数
    let mut anchor = ClockAnchor::default();

    // ASIO 驱动（Prism 就是）默认给 I32，CoreAudio 偶尔给 F64：这几种共用同一套回调骨架，
    // 只有最后一步数值换算不同。用宏写一遍，省得三处 render/meters 调用改漏一个。
    macro_rules! arm {
        ($ty:ty, $to:expr) => {{
            let m2 = m.clone();
            let sh2 = sh.clone();
            dev.build_output_stream(
                &sc,
                move |buf: &mut [$ty], info: &cpal::OutputCallbackInfo| {
                    let frames = buf.len() / ch;
                    if scratch.len() < frames * ch {
                        scratch.resize(frames * ch, 0.0);
                    }
                    render(
                        &sh2,
                        dev_idx,
                        rate,
                        ch,
                        &mut scratch[..frames * ch],
                        frames,
                        &mut carry,
                        &mut anchor,
                        Some(info.timestamp().playback),
                    );
                    meters_update(&m2, ch, &scratch[..frames * ch], frames);
                    let conv = $to;
                    for (i, s) in buf.iter_mut().enumerate() {
                        *s = conv(scratch[i]);
                    }
                },
                err_fn,
                None,
            )
        }};
    }

    let stream = match fmt {
        SampleFormat::F32 => {
            let m2 = m.clone();
            let sh2 = sh.clone();
            dev.build_output_stream(
                &sc,
                move |buf: &mut [f32], info: &cpal::OutputCallbackInfo| {
                    let frames = buf.len() / ch;
                    if scratch.len() < frames * ch {
                        scratch.resize(frames * ch, 0.0);
                    }
                    render(
                        &sh2,
                        dev_idx,
                        rate,
                        ch,
                        &mut scratch[..frames * ch],
                        frames,
                        &mut carry,
                        &mut anchor,
                        Some(info.timestamp().playback),
                    );
                    meters_update(&m2, ch, &scratch[..frames * ch], frames);
                    buf.copy_from_slice(&scratch[..frames * ch]);
                },
                err_fn,
                None,
            )
        }
        SampleFormat::I16 => {
            let m2 = m.clone();
            let sh2 = sh.clone();
            dev.build_output_stream(
                &sc,
                move |buf: &mut [i16], info: &cpal::OutputCallbackInfo| {
                    let frames = buf.len() / ch;
                    if scratch.len() < frames * ch {
                        scratch.resize(frames * ch, 0.0);
                    }
                    render(
                        &sh2,
                        dev_idx,
                        rate,
                        ch,
                        &mut scratch[..frames * ch],
                        frames,
                        &mut carry,
                        &mut anchor,
                        Some(info.timestamp().playback),
                    );
                    meters_update(&m2, ch, &scratch[..frames * ch], frames);
                    for (i, s) in buf.iter_mut().enumerate() {
                        *s = (scratch[i].clamp(-1.0, 1.0) * 32767.0) as i16;
                    }
                },
                err_fn,
                None,
            )
        }
        /* ASIO 的 I32：Prism Sound USB Audio Class 2.0 默认就是它，缺这一条会直接开不了流 */
        SampleFormat::I32 => arm!(i32, |v: f32| (v.clamp(-1.0, 1.0) as f64 * 2147483647.0) as i32),
        SampleFormat::U16 => arm!(u16, |v: f32| ((v.clamp(-1.0, 1.0) * 0.5 + 0.5) * 65535.0).round() as u16),
        SampleFormat::F64 => arm!(f64, |v: f32| v as f64),
        other => return Err(format!("{name} 的采样格式 {other:?} 暂不支持")),
    }
    .map_err(|e| format!("{name} 开流失败：{e}"))?;

    stream
        .play()
        .map_err(|e| format!("{name} 启动失败：{e}"))?;

    Ok((stream, meters))
}

fn meters_update(m: &EpMeters, ch: usize, data: &[f32], frames: usize) {
    m.cb.fetch_add(1, Ordering::Relaxed);
    for c in 0..ch {
        let mut peak = 0.0f32;
        for f in 0..frames {
            let v = data[f * ch + c].abs();
            if v > peak {
                peak = v;
            }
        }
        m.set_peak(c, peak);
    }
}

/// 主时钟锚点：把「驱动报的播放时刻」换算成「曲目位置」
#[derive(Default)]
struct ClockAnchor {
    gen: u64,
    start: Option<cpal::StreamInstant>,
    base_us: u64,
}

/// 算出本回调缓冲区对应的位置区间（微秒）：start 是这段音频应该播放到的位置，end 是播完之后的位置。
/// 主端点优先用驱动给的时间戳（ASIO / CoreAudio 不会漂）；取不到才退回累加帧数。
fn clock_range(
    shared: &Shared,
    rate: u32,
    frames: usize,
    carry: &mut f64,
    anchor: &mut ClockAnchor,
    now: Option<cpal::StreamInstant>,
) -> (u64, u64) {
    let gen = shared.clock_gen.load(Ordering::Relaxed);
    if gen != anchor.gen {
        anchor.gen = gen;
        anchor.start = None;
        anchor.base_us = shared.pos_us.load(Ordering::Relaxed);
    }
    let buf_us = frames as f64 * 1_000_000.0 / rate as f64;
    if let Some(ts) = now {
        if anchor.start.is_none() {
            anchor.start = Some(ts);
            anchor.base_us = shared.pos_us.load(Ordering::Relaxed);
        }
        if let Some(start) = anchor.start {
            if let Some(el) = ts.duration_since(&start) {
                let start_us = anchor.base_us + el.as_micros() as u64;
                return (start_us, start_us + buf_us as u64);
            }
        }
    }
    let adv = buf_us + *carry;
    let whole = adv.floor();
    *carry = adv - whole;
    let start_us = shared.pos_us.load(Ordering::Relaxed);
    (start_us, start_us + whole as u64)
}

/// 端点内混音
fn render(
    shared: &Shared,
    dev_idx: usize,
    rate: u32,
    ch: usize,
    data: &mut [f32],
    frames: usize,
    carry: &mut f64,
    anchor: &mut ClockAnchor,
    now: Option<cpal::StreamInstant>,
) {
    for s in data.iter_mut() {
        *s = 0.0;
    }
    if ch == 0 {
        return;
    }

    let playing = shared.playing.load(Ordering::Relaxed);
    if !playing {
        return;
    }

    /* 先把本回调要播出的位置算出来再混音，混完才把 pos 推到缓冲区末尾。
       旧顺序是先按上一次的 pos 混、混完再按本回调时间戳改 pos，
       结果每一段音频都比时钟晚一个 buffer（ASIO 3~10ms / WASAPI 10~20ms）。 */
    let is_master = shared.is_master(dev_idx);
    let (start_us, end_us) = if is_master {
        clock_range(shared, rate, frames, carry, anchor, now)
    } else {
        (shared.pos_us.load(Ordering::Relaxed), 0)
    };
    let t0 = start_us as f64 / 1_000_000.0;

    if let Ok(tracks) = shared.tracks.try_read() {
        let solo_any = tracks.iter().any(|t| t.solo() && !t.mute());
        let step = 1.0 / rate as f64;
        for tr in tracks.iter() {
            if tr.ep() != Some(dev_idx) {
                continue;
            }
            if tr.mute() || (solo_any && !tr.solo()) {
                tr.set_peak(0.0);
                continue;
            }
            let g = tr.gain();
            if g <= 0.0001 {
                tr.set_peak(0.0);
                continue;
            }
            let (gl, gr) = tr.pan_gains();
            let slot = tr.slot() % ch;
            let single = tr.ch == 1 || tr.mono();
            let right_slot = if slot + 1 < ch { Some(slot + 1) } else { None };
            let mut peak = 0.0f32;

            for f in 0..frames {
                let t = t0 + f as f64 * step;
                if t < 0.0 || t >= tr.dur {
                    continue;
                }
                let (l, r) = tr.at(t);
                let base = f * ch;
                if single {
                    let v = l * g;
                    data[base + slot] += v;
                    let a = v.abs();
                    if a > peak {
                        peak = a;
                    }
                } else {
                    let vl = l * g * gl;
                    let vr = r * g * gr;
                    data[base + slot] += vl;
                    /* 最后一对通道：右声道没有位置就丢掉，绝不回绕到 ch0（会串到别的音轨上） */
                    if let Some(rs) = right_slot {
                        data[base + rs] += vr;
                    }
                    let a = vl.abs().max(if right_slot.is_some() { vr.abs() } else { 0.0 });
                    if a > peak {
                        peak = a;
                    }
                }
            }
            tr.set_peak(peak);
        }
    }

    if is_master {
        commit_end(shared, end_us);
    }
}

/// 把位置推到本回调缓冲区末尾；到结尾则钳住并停
fn commit_end(shared: &Shared, end_us: u64) {
    let dur_us = shared.dur_us();
    let next = if shared.stop_at_end.load(Ordering::Relaxed) && dur_us > 0 && end_us >= dur_us {
        shared.playing.store(false, Ordering::Relaxed);
        eprintln!(r#"{{"ev":"ended"}}"#);
        dur_us
    } else {
        end_us
    };
    shared.pos_us.store(next, Ordering::Relaxed);
}
