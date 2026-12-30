// 生成测试用 WAV：tools\genwav.mjs
// node tools/genwav.mjs <outdir>
import fs from 'node:fs';
import path from 'node:path';

const outdir = process.argv[2] || '.';
fs.mkdirSync(outdir, { recursive: true });

function wav(file, { rate = 44100, ch = 1, sec = 1.0, amps = [0.5], freqs = [440] }) {
  const frames = Math.round(rate * sec);
  const data = Buffer.alloc(frames * ch * 2);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      const a = amps[c % amps.length];
      const f = freqs[c % freqs.length];
      const v = Math.sin((2 * Math.PI * f * i) / rate) * a;
      data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), (i * ch + c) * 2);
    }
  }
  const hdr = Buffer.alloc(44);
  hdr.write('RIFF', 0);
  hdr.writeUInt32LE(36 + data.length, 4);
  hdr.write('WAVE', 8);
  hdr.write('fmt ', 12);
  hdr.writeUInt32LE(16, 16);
  hdr.writeUInt16LE(1, 20);
  hdr.writeUInt16LE(ch, 22);
  hdr.writeUInt32LE(rate, 24);
  hdr.writeUInt32LE(rate * ch * 2, 28);
  hdr.writeUInt16LE(ch * 2, 32);
  hdr.writeUInt16LE(16, 34);
  hdr.write('data', 36);
  hdr.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([hdr, data]));
  return file;
}

const files = {
  a: wav(path.join(outdir, 'a-mono-440-05.wav'), { rate: 44100, ch: 1, sec: 1.0, amps: [0.5], freqs: [440] }),
  b: wav(path.join(outdir, 'b-mono-880-025.wav'), { rate: 44100, ch: 1, sec: 1.0, amps: [0.25], freqs: [880] }),
  c: wav(path.join(outdir, 'c-stereo-482.wav'), { rate: 48000, ch: 2, sec: 1.0, amps: [0.8, 0.2], freqs: [440, 880] }),
  long: wav(path.join(outdir, 'd-long-3s.wav'), { rate: 48000, ch: 1, sec: 3.0, amps: [0.4], freqs: [660] }),
  clock: wav(path.join(outdir, 'e-clock-8s.wav'), { rate: 48000, ch: 1, sec: 8.0, amps: [0.3], freqs: [550] }),
};
console.log(JSON.stringify(files, null, 2));
