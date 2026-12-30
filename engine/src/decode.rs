// 音频解码：WAV / AIFF / FLAC / MP3 / M4A → f32 交错 PCM（原始采样率）
use std::fs::File;
use std::path::Path;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::errors::Error as SError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

pub struct Decoded {
    pub pcm: Vec<f32>,
    pub ch: usize,
    pub rate: u32,
    pub dur: f64,
}

pub fn decode(path: &str) -> Result<Decoded, String> {
    let file = File::open(path).map_err(|e| format!("打不开文件：{e}"))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());

    let mut hint = Hint::new();
    if let Some(ext) = Path::new(path).extension().and_then(|s| s.to_str()) {
        hint.with_extension(&ext.to_ascii_lowercase());
    }

    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions {
                enable_gapless: true,
                ..Default::default()
            },
            &MetadataOptions::default(),
        )
        .map_err(|e| format!("无法识别的音频格式：{e}"))?;

    let mut format = probed.format;
    let track = format
        .default_track()
        .ok_or_else(|| "文件里没有音轨".to_string())?;
    let track_id = track.id;
    let mut rate = track.codec_params.sample_rate.unwrap_or(48000);
    let mut ch = track
        .codec_params
        .channels
        .map(|c| c.count())
        .unwrap_or(2)
        .max(1);

    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("没有可用的解码器：{e}"))?;

    let mut pcm: Vec<f32> = Vec::new();
    let mut sbuf: Option<SampleBuffer<f32>> = None;

    loop {
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(SError::ResetRequired) => break,
            Err(e) => return Err(format!("读包失败：{e}")),
        };
        if packet.track_id() != track_id {
            continue;
        }
        match decoder.decode(&packet) {
            Ok(buf) => {
                let spec = *buf.spec();
                rate = spec.rate;
                ch = spec.channels.count().max(1);
                let need = buf.capacity() as u64;
                let refill = match &sbuf {
                    Some(s) => (s.samples().len() / ch) < need as usize,
                    None => true,
                };
                if refill {
                    sbuf = Some(SampleBuffer::<f32>::new(need * 2, spec));
                }
                let sb = sbuf.as_mut().unwrap();
                sb.copy_interleaved_ref(buf);
                pcm.extend_from_slice(sb.samples());
            }
            Err(SError::DecodeError(_)) => continue,
            Err(e) => return Err(format!("解码失败：{e}")),
        }
    }

    if pcm.is_empty() {
        return Err("解出来是空的".into());
    }

    // 单声道文件按 ch=1 存；双声道以上只保留前两个通道（Program 分轨不会超过立体声）
    if ch > 2 {
        let frames = pcm.len() / ch;
        let mut out = Vec::with_capacity(frames * 2);
        for f in 0..frames {
            out.push(pcm[f * ch]);
            out.push(pcm[f * ch + 1]);
        }
        pcm = out;
        ch = 2;
    }

    let frames = pcm.len() / ch;
    Ok(Decoded {
        pcm,
        ch,
        rate,
        dur: frames as f64 / rate as f64,
    })
}
