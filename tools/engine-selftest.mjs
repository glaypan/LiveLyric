// 引擎验收：node tools/engine-selftest.mjs
// 走真实二进制 + 真实声卡端点，用表计数值验证通道映射 / 增益 / 声像 / 时钟
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

const ROOT = path.resolve('.');
const EXE = path.join(ROOT, 'engine', 'target', 'release', 'llengine.exe');
const TMP = path.join(ROOT, 'engine', '.tmp');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  ' + JSON.stringify(detail) : ''}`);
}

const files = JSON.parse(
  (await import('node:child_process')).execSync(`node tools/genwav.mjs "${TMP}"`, { encoding: 'utf8' })
);

const proc = spawn(EXE, [], { stdio: ['pipe', 'pipe', 'pipe'] });
let buf = '';
const events = [];
const errLines = [];
proc.stdout.on('data', (d) => {
  buf += d.toString('utf8');
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const l = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!l.trim()) continue;
    try {
      events.push(JSON.parse(l));
    } catch {
      errLines.push(l);
    }
  }
});
proc.stderr.on('data', (d) => errLines.push(d.toString('utf8')));

const send = (o) => proc.stdin.write(JSON.stringify(o) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(pred, ms = 4000) {
  const t0 = events.length;
  const t = Date.now();
  while (Date.now() - t < ms) {
    for (let i = t0; i < events.length; i++) if (pred(events[i])) return events[i];
    await sleep(20);
  }
  return null;
}

async function state() {
  const t0 = events.length;
  send({ cmd: 'state' });
  const t = Date.now();
  while (Date.now() - t < 3000) {
    for (let i = t0; i < events.length; i++) if (events[i].ev === 'state') return events[i];
    await sleep(15);
  }
  return null;
}

const got = (name) => waitFor((e) => e.ev === name, 4000);

// 1. 设备
const dv = await state();
send({ cmd: 'devices' });
const devs = await got('devices');
check('引擎启动并给出设备表', !!devs && devs.list.length > 0, { count: devs?.list?.length });

const defDev = devs.list.find((d) => d.default) || devs.list[0];
console.log('使用端点:', defDev.idx, defDev.name, 'ch=' + defDev.ch, 'rate=' + defDev.rate);

// 2. 打开端点
send({ cmd: 'open', ep: defDev.idx });
const opened = await got('opened');
check('打开端点', !!opened, opened);

// 3. 装载三条轨
for (const [k, name] of [
  ['a', 'A-440-mono'],
  ['b', 'B-880-mono'],
  ['c', 'C-stereo'],
  ['long', 'D-long'],
]) {
  send({ cmd: 'load', name, path: files[k] });
  const ld = await got('loaded');
  check(`装载 ${name}`, !!ld, ld && { ch: ld.ch, rate: ld.rate, dur: ld.dur, mem_mb: ld.mem_mb });
}
let st = await state();
const id = {};
for (const t of st.tracks) id[t.name.slice(0, 1)] = t.id;

// A/B 只有 1 秒，任何一步都可能已经放到尾巴，所以每次测电平前先回零重启
async function rewind() {
  send({ cmd: 'seek', sec: 0 });
  await got('seeked');
  send({ cmd: 'play' });
  await got('playing');
  await sleep(220);
}

// 4. 通道映射：A 进 slot0，B 进 slot1
const ch = defDev.ch;
send({ cmd: 'route', id: id.A, ep: defDev.idx, slot: 0 });
await got('routed');
send({ cmd: 'route', id: id.B, ep: defDev.idx, slot: ch > 1 ? 1 : 0 });
await got('routed');
await rewind();
st = await state();
const epNow = st.eps.find((e) => e.idx === defDev.idx);
const pkA = st.tracks.find((t) => t.id === id.A).peak;
const pkB = st.tracks.find((t) => t.id === id.B).peak;
check('A 表计 ≈ -6dB（0.5 振幅）', Math.abs(pkA + 6.02) < 1.5, { peak: pkA });
check('B 表计 ≈ -12dB（0.25 振幅）', Math.abs(pkB + 12.04) < 1.5, { peak: pkB });
if (ch > 1) {
  check('slot0 通道有 A 的信号', epNow.peak[0] > -9, { ch0: epNow.peak[0] });
  check('slot1 通道有 B 的信号', epNow.peak[1] > -15, { ch1: epNow.peak[1] });
}

// 5. 静音 A 后 ch0 应变空、ch1 不变
send({ cmd: 'mute', id: id.A, v: true });
await got('mute');
await rewind();
st = await state();
let ep2 = st.eps.find((e) => e.idx === defDev.idx);
if (ch > 1) {
  check('静音 A → ch0 掉到静音', ep2.peak[0] < -60, { ch0: ep2.peak[0] });
  check('静音 A 不影响 ch1', ep2.peak[1] > -15, { ch1: ep2.peak[1] });
}
send({ cmd: 'mute', id: id.A, v: false });
await got('mute');
send({ cmd: 'unload', id: id.A });
await got('unloaded');
send({ cmd: 'unload', id: id.B });
await got('unloaded');

// 6. 立体声 + 通道对映射：L=0.8(-1.9dB) R=0.2(-14dB)
send({ cmd: 'seek', sec: 0 });
await got('seeked');
send({ cmd: 'route', id: id.C, ep: defDev.idx, slot: 0, mono: false });
await got('routed');
await sleep(300);
st = await state();
ep2 = st.eps.find((e) => e.idx === defDev.idx);
check('立体声左通道 ≈ -1.9dB', Math.abs(ep2.peak[0] + 1.94) < 2.0, { ch0: ep2.peak[0] });
if (ch > 1) check('立体声右通道 ≈ -14dB', Math.abs(ep2.peak[1] + 13.98) < 2.5, { ch1: ep2.peak[1] });

// 7. 增益 -6dB
send({ cmd: 'seek', sec: 0 });
await got('seeked');
send({ cmd: 'gain', id: id.C, db: -6 });
await got('gain');
await sleep(250);
st = await state();
ep2 = st.eps.find((e) => e.idx === defDev.idx);
check('增益 -6dB 后左通道 ≈ -7.9dB', Math.abs(ep2.peak[0] + 7.94) < 2.0, { ch0: ep2.peak[0] });
send({ cmd: 'gain', id: id.C, db: 0 });
await got('gain');

// 8. 单声道压成一路：L+R 都进 slot0，ch1 无新信号
send({ cmd: 'seek', sec: 0 });
await got('seeked');
send({ cmd: 'route', id: id.C, ep: defDev.idx, slot: 0, mono: true });
await got('routed');
await sleep(250);
st = await state();
ep2 = st.eps.find((e) => e.idx === defDev.idx);
check('mono 模式只走 slot0', ep2.peak[0] > -9 && (ch === 1 || ep2.peak[1] < -60), {
  ch0: ep2.peak[0],
  ch1: ep2.peak[1],
});

// 9. 时钟精度：长轨跑 1.2s
send({ cmd: 'route', id: id.D, ep: defDev.idx, slot: 0, mono: true });
await got('routed');
send({ cmd: 'seek', sec: 0 });
await got('seeked');
const t0 = Date.now();
await sleep(1200);
st = await state();
const elapsed = (Date.now() - t0) / 1000;
check(
  '主时钟跟墙钟（1.2s 内误差 < 80ms）',
  Math.abs(st.pos - elapsed) < 0.08,
  { pos: st.pos, wall: elapsed.toFixed(3) }
);

// 10. 暂停后时钟不动
send({ cmd: 'pause' });
await got('paused');
const p1 = (await state()).pos;
await sleep(400);
const p2 = (await state()).pos;
check('暂停后位置冻结', Math.abs(p2 - p1) < 0.005, { p1, p2 });

// 11. seek 生效
send({ cmd: 'seek', sec: 2.0 });
await got('seeked');
await sleep(150);
const p3 = (await state()).pos;
check('seek 到 2.0s 后位置正确', Math.abs(p3 - 2.0) < 0.15, { pos: p3 });

// 12. 走到结尾自动停
send({ cmd: 'play' });
await got('playing');
await sleep(1400);
st = await state();
check('到结尾自动停止', st.playing === false && st.pos <= st.dur + 0.05, {
  playing: st.playing,
  pos: st.pos,
  dur: st.dur,
});

send({ cmd: 'quit' });
await sleep(200);
proc.kill();

const fail = results.filter((r) => !r.ok);
console.log(`\n${results.length - fail.length}/${results.length} 通过`);
if (errLines.length) console.log('stderr:', errLines.join('').slice(0, 800));
process.exit(fail.length ? 1 : 0);
