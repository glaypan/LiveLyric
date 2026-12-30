// llengine —— LiveLyric 多轨 Program 音频引擎
// 协议：stdin/stdout 逐行 JSON，详见 docs/ENGINE.md
mod decode;
mod model;
mod out;

use cpal::Stream;
use model::{Shared, Track};
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

const VER: &str = "0.2.0";

fn stdout_lock() -> &'static Mutex<std::io::Stdout> {
    static O: OnceLock<Mutex<std::io::Stdout>> = OnceLock::new();
    O.get_or_init(|| Mutex::new(std::io::stdout()))
}

pub fn emit(v: &Value) {
    let mut o = stdout_lock().lock().unwrap();
    let _ = writeln!(o, "{}", v);
    let _ = o.flush();
}

fn db_to_lin(db: f32) -> f32 {
    if db <= -120.0 {
        0.0
    } else {
        10f32.powf(db / 20.0)
    }
}

fn lin_to_db(v: f32) -> f64 {
    if v <= 0.000_001 {
        -120.0
    } else {
        let d = 20.0 * (v as f64).log10();
        (d * 100.0).round() / 100.0
    }
}

fn state_json(shared: &Shared, open: &[usize], master: Option<usize>) -> Value {
    let pos = shared.pos_sec();
    let playing = shared.playing.load(Ordering::Relaxed);
    let mut tracks = Vec::new();
    if let Ok(ts) = shared.tracks.read() {
        for t in ts.iter() {
            tracks.push(json!({
                "id": t.id,
                "name": t.name,
                "ch": t.ch,
                "rate": t.rate,
                "dur": (t.dur * 1000.0).round() / 1000.0,
                "gain": lin_to_db(t.gain()),
                "pan": t.pan(),
                "mute": t.mute(),
                "solo": t.solo(),
                "ep": t.ep(),
                "slot": t.slot(),
                "mono": t.mono(),
                "peak": lin_to_db(t.get_peak()),
            }));
        }
    }
    let mut eps = Vec::new();
    if let Ok(reg) = shared.meters.lock() {
        for m in reg.iter() {
            let pk: Vec<f64> = (0..m.ch).map(|c| lin_to_db(m.get_peak(c))).collect();
            eps.push(json!({
                "idx": m.idx,
                "name": m.name,
                "ch": m.ch,
                "rate": m.rate,
                "open": open.contains(&m.idx),
                "cb": m.cb.load(Ordering::Relaxed),
                "peak": pk,
            }));
        }
    }
    json!({
        "ev": "state",
        "pos": (pos * 1000.0).round() / 1000.0,
        "playing": playing,
        "dur": (shared.max_dur() * 1000.0).round() / 1000.0,
        "master": master,
        "tracks": tracks,
        "eps": eps,
    })
}

fn devices_json() -> Value {
    let list: Vec<Value> = out::list_devices()
        .iter()
        .map(|d| {
            json!({"idx":d.idx,"name":d.name,"ch":d.ch,"rate":d.rate,"fmt":d.fmt,"default":d.is_default})
        })
        .collect();
    json!({"ev":"devices","list":list})
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();

    if args.iter().any(|a| a == "--devices" || a == "--list") {
        emit(&devices_json());
        return;
    }
    if args.iter().any(|a| a == "--version" || a == "-V") {
        emit(&json!({"ev":"version","ver":VER}));
        return;
    }
    if args.iter().any(|a| a == "--help" || a == "-h") {
        println!("llengine {VER}");
        println!("  --devices   列出输出设备（JSON）后退出");
        println!("  --version   版本");
        println!("  无参数     进入 stdin/stdout 的 JSON 协议模式");
        return;
    }

    let shared = Arc::new(Shared::new());
    let mut streams: Vec<(usize, Stream)> = Vec::new();
    let mut master: Option<usize> = None;

    emit(&json!({"ev":"ready","ver":VER,"host":format!("{:?}", out::current_host().id())}));

    // 位置推送线程：20 Hz，供前端做歌词时钟
    {
        let sh = shared.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_millis(50));
            emit(&json!({
                "ev":"tick",
                "pos": (sh.pos_sec() * 1000.0).round() / 1000.0,
                "playing": sh.playing.load(Ordering::Relaxed),
            }));
        });
    }

    let stdin = std::io::stdin();
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(l) => l,
            Err(_) => break,
        };
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let v: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(e) => {
                emit(&json!({"ev":"err","msg":format!("JSON 解析失败：{e}")}));
                continue;
            }
        };
        let cmd = v["cmd"].as_str().unwrap_or("");

        match cmd {
            "devices" => emit(&devices_json()),

            "open" => {
                // ASIO 的设备序号每次枚举都可能变，所以支持按名字打开
                let by_name = v["name"].as_str().map(|s| s.to_lowercase());
                let idx = match by_name {
                    Some(n) => match out::list_devices()
                        .into_iter()
                        .find(|d| d.name.to_lowercase().contains(&n))
                    {
                        Some(d) => d.idx,
                        None => {
                            emit(&json!({"ev":"err","msg":format!("没有名字含「{n}」的端点")}));
                            continue;
                        }
                    },
                    None => v["ep"].as_u64().unwrap_or(0) as usize,
                };
                if streams.iter().any(|(i, _)| *i == idx) {
                    emit(&json!({"ev":"opened","ep":idx,"master":master}));
                    continue;
                }
                let want_master = master.is_none() || streams.is_empty();
                match out::open_endpoint(idx, shared.clone()) {
                    Ok((s, _m)) => {
                        if want_master {
                            master = Some(idx);
                            shared.set_master(Some(idx));
                        }
                        streams.push((idx, s));
                        emit(&json!({"ev":"opened","ep":idx,"master":master}));
                        emit(&state_json(&shared, &open_idx(&streams), master));
                    }
                    Err(e) => emit(&json!({"ev":"err","msg":e,"ep":idx})),
                }
            }

            "close" => {
                let idx = v["ep"].as_u64().unwrap_or(0) as usize;
                streams.retain(|(i, _)| *i != idx);
                if master == Some(idx) {
                    /* 主端点被关：改选剩余端点里第一块当主，不然时钟会停走、其它端点还在出声 */
                    master = streams.first().map(|(i, _)| *i);
                    shared.set_master(master);
                }
                if let Ok(mut reg) = shared.meters.lock() {
                    reg.retain(|m| m.idx != idx);
                }
                if let Ok(ts) = shared.tracks.read() {
                    for t in ts.iter() {
                        if t.ep() == Some(idx) {
                            t.set_ep(None);
                        }
                    }
                }
                emit(&json!({"ev":"closed","ep":idx}));
            }

            "load" => {
                let name = v["name"].as_str().unwrap_or("track").to_string();
                let path = v["path"].as_str().unwrap_or("").to_string();
                let mem_now: usize = shared
                    .tracks
                    .read()
                    .map(|t| t.iter().map(|x| x.pcm.len() * 4).sum())
                    .unwrap_or(0);
                match decode::decode(&path) {
                    Ok(d) => {
                        let mem = d.pcm.len() * 4;
                        let id = shared.next_id.fetch_add(1, Ordering::Relaxed);
                        let track = Arc::new(Track::new(
                            id,
                            name,
                            path.clone(),
                            d.pcm,
                            d.ch,
                            d.rate,
                        ));
                        let info = json!({
                            "ev":"loaded","id":id,"ch":track.ch,"rate":track.rate,
                            "dur":(track.dur*1000.0).round()/1000.0,
                            "mem_mb":(mem as f64/(1024.0*1024.0)*10.0).round()/10.0,
                            "total_mb":((mem_now+mem) as f64/(1024.0*1024.0)*10.0).round()/10.0,
                        });
                        if let Ok(mut ts) = shared.tracks.write() {
                            ts.push(track);
                        }
                        shared.recalc_dur();
                        emit(&info);
                        emit(&state_json(&shared, &open_idx(&streams), master));
                    }
                    Err(e) => emit(&json!({"ev":"err","msg":e,"path":path})),
                }
            }

            "unload" => {
                let id = v["id"].as_u64().unwrap_or(0) as u32;
                if let Ok(mut ts) = shared.tracks.write() {
                    ts.retain(|t| t.id != id);
                }
                shared.recalc_dur();
                emit(&json!({"ev":"unloaded","id":id}));
            }

            "route" => {
                let id = v["id"].as_u64().unwrap_or(0) as u32;
                let found = shared
                    .tracks
                    .read()
                    .ok()
                    .and_then(|ts| ts.iter().find(|t| t.id == id).cloned());
                match found {
                    None => emit(&json!({"ev":"err","msg":"没有这条轨"})),
                    Some(t) => {
                        /* 端点还没打开：只报错，不改这条轨的路由。
                           旧逻辑 err 之后仍把 ep 写成 None，等于用户换个下拉框就把这轨静音了 */
                        let ep = match v["ep"].as_u64() {
                            Some(e) => {
                                let e = e as usize;
                                if streams.iter().any(|(i, _)| *i == e) {
                                    Some(e)
                                } else {
                                    emit(&json!({"ev":"err","msg":format!("端点 {e} 还没打开"),"id":id}));
                                    continue;
                                }
                            }
                            None => None,
                        };
                        let slot = v["slot"].as_u64().unwrap_or(0) as usize;
                        let mono = v["mono"].as_bool().unwrap_or(false);
                        t.set_ep(ep);
                        t.set_slot(slot);
                        t.set_mono(mono);
                        emit(&json!({"ev":"routed","id":id,"ep":ep,"slot":slot,"mono":mono}));
                    }
                }
            }

            "gain" => {
                let id = v["id"].as_u64().unwrap_or(0) as u32;
                let db = v["db"].as_f64().unwrap_or(0.0) as f32;
                if let Some(t) = find_id(&shared, id) {
                    t.set_gain(db_to_lin(db.clamp(-120.0, 12.0)));
                    emit(&json!({"ev":"gain","id":id,"db":db}));
                }
            }

            "pan" => {
                let id = v["id"].as_u64().unwrap_or(0) as u32;
                let p = v["v"].as_f64().unwrap_or(0.0) as f32;
                if let Some(t) = find_id(&shared, id) {
                    t.set_pan(p);
                    emit(&json!({"ev":"pan","id":id,"v":p}));
                }
            }

            "mute" => {
                let id = v["id"].as_u64().unwrap_or(0) as u32;
                let on = v["v"].as_bool().unwrap_or(true);
                if let Some(t) = find_id(&shared, id) {
                    t.set_mute(on);
                    emit(&json!({"ev":"mute","id":id,"v":on}));
                }
            }

            "solo" => {
                let id = v["id"].as_u64().unwrap_or(0) as u32;
                let on = v["v"].as_bool().unwrap_or(true);
                if let Some(t) = find_id(&shared, id) {
                    t.set_solo(on);
                    emit(&json!({"ev":"solo","id":id,"v":on}));
                }
            }

            "play" => {
                /* 播完停在结尾时，再按播放等于停在原地：位置已到末尾就先归零重来 */
                let dur_us = shared.dur_us();
                if dur_us > 0 && shared.pos_us.load(Ordering::Relaxed) >= dur_us {
                    shared.pos_us.store(0, Ordering::Relaxed);
                }
                shared.clock_gen.fetch_add(1, Ordering::Relaxed);
                shared.playing.store(true, Ordering::Relaxed);
                emit(&json!({"ev":"playing","pos":shared.pos_sec()}));
            }

            "pause" => {
                shared.clock_gen.fetch_add(1, Ordering::Relaxed);
                shared.playing.store(false, Ordering::Relaxed);
                emit(&json!({"ev":"paused","pos":shared.pos_sec()}));
            }

            "stop" => {
                shared.clock_gen.fetch_add(1, Ordering::Relaxed);
                shared.playing.store(false, Ordering::Relaxed);
                shared.pos_us.store(0, Ordering::Relaxed);
                emit(&json!({"ev":"stopped"}));
            }

            "seek" => {
                let sec = v["sec"].as_f64().unwrap_or(0.0).max(0.0);
                shared.clock_gen.fetch_add(1, Ordering::Relaxed);
                shared
                    .pos_us
                    .store((sec * 1_000_000.0) as u64, Ordering::Relaxed);
                emit(&json!({"ev":"seeked","pos":sec}));
            }

            "state" => emit(&state_json(&shared, &open_idx(&streams), master)),

            "quit" => {
                emit(&json!({"ev":"bye"}));
                break;
            }

            _ => emit(&json!({"ev":"err","msg":format!("未知命令：{cmd}")})),
        }
    }

    streams.clear();
}

fn open_idx(streams: &[(usize, Stream)]) -> Vec<usize> {
    streams.iter().map(|(i, _)| *i).collect()
}

fn find_id(shared: &Shared, id: u32) -> Option<Arc<Track>> {
    shared
        .tracks
        .read()
        .ok()
        .and_then(|ts| ts.iter().find(|t| t.id == id).cloned())
}
