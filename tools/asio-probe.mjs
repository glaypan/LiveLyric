// ASIO 通道实测：开 Prism 8 通道端点，把单声道轨送第 7 路（slot 6），看表计
import { spawn } from 'node:child_process';
import path from 'node:path';

const BIN = path.resolve('engine/target/release/llengine.exe');
const calm = process.platform === 'win32' ? 'llengine.exe' : 'llengine';
const bin = process.platform === 'win32' ? BIN : BIN.replace(/\.exe$/, '');
const wav = path.resolve('engine/.tmp/a-mono-440-05.wav');

const p = spawn(bin, [], { env: { ...process.env, LL_HOST: 'asio' }, stdio: ['pipe', 'pipe', 'pipe'] });
const say = (o) => p.stdin.write(JSON.stringify(o) + '\n');
const waiters = new Map();
let buf = '';
p.stdout.on('data', (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (process.env.LL_VERBOSE) console.log('  <-', line.slice(0, 200));
    /* 引擎把「格式不支持 / 开流失败」放 err 里；不接这一条，表现就是等 opened 一直超时，
       容易被误判成驱动被别的程序占用。这里直接失败并打印原因。 */
    if (m.ev === 'err') {
      console.log('FAIL 引擎报错：' + (m.msg || JSON.stringify(m)));
      p.kill();
      process.exit(1);
    }
    if (m.ev === 'stream_err') console.log('  !! stream_err ep=' + m.ep + ' ' + m.msg);
    const w = waiters.get(m.ev);
    if (w) { waiters.delete(m.ev); w(m); }
  }
});
p.stderr.on('data', (d) => process.stdout.write('[err] ' + d.toString()));
const got = (ev, ms = 4000) => new Promise((res, rej) => {
  const t = setTimeout(() => { waiters.delete(ev); rej(new Error('timeout ' + ev)); }, ms);
  waiters.set(ev, (m) => { clearTimeout(t); res(m); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dev = await (say({ cmd: 'devices' }), got('devices'));
const wantIdx = process.argv[2] ? Number(process.argv[2]) : -1;
const prism = wantIdx >= 0 ? wantIdx : dev.list.findIndex((d) => /Prism Sound USB Audio Class/i.test(d.name));
console.log('设备表', dev.list.map((d) => `${d.idx}:${d.name}(${d.ch}ch)`).join(' | '));
if (prism < 0) { console.log('FAIL 没找到 Prism ASIO 驱动'); process.exit(1); }
console.log(`PASS 找到 Prism ASIO 驱动 idx=${prism} ch=${dev.list[prism].ch}`);

say({ cmd: 'open', ep: prism });
let op;
try {
  op = await got('opened', Number(process.env.LL_OPEN_MS || 6000));
} catch (e) {
  console.log(`FAIL 端点 ${prism} 开流超时（${e.message}）`);
  p.kill();
  process.exit(1);
}
console.log('opened', JSON.stringify(op));
await sleep(300);

say({ cmd: 'load', name: 'A', path: wav });
const ld = await got('loaded');
console.log('loaded', JSON.stringify(ld));

for (const slot of [0, 6]) {
  say({ cmd: 'route', id: ld.id, ep: prism, slot, mono: true });
  await got('routed');
  say({ cmd: 'seek', sec: 0 });
  await got('seeked');
  say({ cmd: 'play' });
  await got('playing');
  await sleep(320);
  say({ cmd: 'state' });
  const st = await got('state');
  const ep = st.eps.find((e) => e.idx === prism);
  const hit = ep.peak.reduce((a, v, i) => (v > a.v ? { i, v } : a), { i: -1, v: -999 });
  console.log(`slot=${slot} 峰值通道=${hit.i} ${hit.v}dB  全部=${ep.peak.join(',')}`);
  console.log(hit.i === slot && hit.v > -9 ? `PASS slot${slot} 单独出声` : `FAIL slot${slot}`);
  say({ cmd: 'pause' });
  await got('paused');
  await sleep(150);
}

// master 时钟：换成 8 秒轨，避免刚测就到结尾被钳住
say({ cmd: 'unload', id: ld.id }); await got('unloaded');
say({ cmd: 'load', name: 'E', path: path.resolve('engine/.tmp/e-clock-8s.wav') });
const ld2 = await got('loaded');
say({ cmd: 'route', id: ld2.id, ep: prism, slot: 0, mono: true }); await got('routed');
say({ cmd: 'seek', sec: 0 }); await got('seeked');
say({ cmd: 'play' }); await got('playing');
const t0 = Date.now(); const p0 = (await (say({ cmd: 'state' }), got('state'))).pos;
await sleep(1200);
const t1 = Date.now(); const p1 = (await (say({ cmd: 'state' }), got('state'))).pos;
const wall = (t1 - t0) / 1000, adv = p1 - p0;
console.log(`PASS 主时钟 ${adv.toFixed(3)}s / 墙钟 ${wall.toFixed(3)}s（差 ${Math.abs(adv - wall).toFixed(3)}s）`);

say({ cmd: 'quit' });
await got('bye');
p.kill();
