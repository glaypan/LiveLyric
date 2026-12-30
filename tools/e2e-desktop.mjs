// 桌面版端到端：CDP 驱动 Electron 里的两个窗口
// 1) 调音台里加载/指派/播放  2) LiveLyric 控制台把时间码源切到网络桥，验证歌词时钟跟引擎走
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.CDP || 'http://127.0.0.1:9222';
const TMP = path.resolve('engine/.tmp');
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  ' + JSON.stringify(detail) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? rej(new Error(m.error.message)) : res(m.result);
      }
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', {
      expression: `(async()=>{${expr}})()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
    return r.result.value;
  }
  // 截图只作留证：窗口被遮挡/后台节流时 captureScreenshot 会一直等帧，必须带超时，否则整套 e2e 卡死
  async shot(file) {
    try {
      await this.send('Page.bringToFront');
      const r = await Promise.race([
        this.send('Page.captureScreenshot', { format: 'png' }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('screenshot 8s timeout')), 8000)),
      ]);
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
      return true;
    } catch (e) {
      console.log(`SKIP  截图未取到（${e.message}）`);
      return false;
    }
  }
}

async function attach(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  const c = new Cdp(ws);
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  return c;
}

const list = await (await fetch(`${BASE}/json/list`)).json();
const mixerT = list.find((t) => t.url.includes('mixer/index.html'));
const appT = list.find((t) => t.url.includes('127.0.0.1:1732') && !t.url.includes('mixer'));
check('找到调音台窗口', !!mixerT, mixerT && mixerT.url);
check('找到 LiveLyric 主窗口', !!appT, appT && appT.url);

const M = await attach(mixerT.webSocketDebuggerUrl);
const A = await attach(appT.webSocketDebuggerUrl);

const env = await M.eval('return await window.llEngine.env()');
check('引擎进程在线', env.engineAlive, { bin: env.engineBin });

const devs = await M.eval('return await window.llEngine.devices()');
check('拿到设备表', devs.length > 0, { count: devs.length });
const dev = devs.find((d) => d.default) || devs[0];
console.log('端点:', dev.idx, dev.name, dev.ch + 'ch');

await M.eval(`return await window.llEngine.cmd({cmd:'open',ep:${dev.idx}})`);
await sleep(400);

// 清场：上一轮可能已经装过轨道 / 停在结尾
{
  const pre = await M.eval('return await window.llEngine.state()');
  for (const t of pre.tracks || []) await M.eval(`return await window.llEngine.cmd({cmd:'unload',id:${t.id}})`);
  await M.eval(`return await window.llEngine.cmd({cmd:'stop'})`);
  await sleep(300);
}

const files = ['a-mono-440-05.wav', 'b-mono-880-025.wav', 'd-long-3s.wav', 'e-clock-8s.wav'];
for (const f of files) {
  const p = path.join(TMP, f).replace(/\\/g, '\\\\');
  const r = await M.eval(`return await window.llEngine.cmd({cmd:'load',name:'${f.split('-')[0].toUpperCase()}',path:'${p}'})`);
  void r;
}
await sleep(900);
let st = await M.eval('return await window.llEngine.state()');
check('四条音轨装载成功', st.tracks.length === 4, { tracks: st.tracks.map((t) => t.name) });

const ids = {};
for (const t of st.tracks) ids[t.name] = t.id;
await M.eval(`return await window.llEngine.cmd({cmd:'route',id:${ids.A},ep:${dev.idx},slot:0,mono:true})`);
await M.eval(`return await window.llEngine.cmd({cmd:'route',id:${ids.B},ep:${dev.idx},slot:${dev.ch > 1 ? 1 : 0},mono:true})`);
await M.eval(`return await window.llEngine.cmd({cmd:'route',id:${ids.D},ep:${dev.idx},slot:0,mono:true})`);
await M.eval(`return await window.llEngine.cmd({cmd:'route',id:${ids.E},ep:${dev.idx},slot:0,mono:true})`);

// 界面是否真的把行渲染出来
const rowInfo = await M.eval(`return {rows: document.querySelectorAll('.row').length, devOptions: document.querySelectorAll('.dev option').length}`);
check('调音台渲染出 4 行轨', rowInfo.rows === 4, rowInfo);
check('端点下拉有选项', rowInfo.devOptions > 1, rowInfo);

// 直接点界面上的播放键，走真实交互路径
await M.eval(`document.getElementById('bPlay').click(); return 1`);
await sleep(900);
st = await M.eval('return await window.llEngine.state()');
const ep = st.eps.find((e) => e.idx === dev.idx);
check('点界面播放后引擎在走', st.playing === true && st.pos > 0.5, { pos: st.pos, playing: st.playing });
check('端点有电平', ep && ep.peak[0] > -20, { ch0: ep?.peak?.[0], ch1: ep?.peak?.[1] });
const meterW = await M.eval(`return [...document.querySelectorAll('.bar b')].map(b=>b.style.width).slice(0,2)`);
check('调音台电平条有宽度', meterW.some((w) => parseFloat(w) > 0), meterW);
await M.shot('desktop/.shot-mixer-playing.png');

// 下拉里得有真设备
const devOpts = await M.eval(
  `return [...document.querySelectorAll('.row .dev')].map(s=>s.options.length + ':' + (s.options[s.selectedIndex]?.text||'').slice(0,20))`
);
check('每行下拉都有设备并选中', devOpts.every((s) => parseInt(s) > 1), devOpts);

// LiveLyric 侧：切到网络桥，看歌词时钟是否跟着引擎
{
  await M.eval(`return await window.llEngine.cmd({cmd:'seek',sec:0})`);
  await M.eval(`return await window.llEngine.cmd({cmd:'play'})`);
}
const t1 = await A.eval(`
  S.src='ws'; S.wsUrl='ws://127.0.0.1:17322';
  try{ Clock.setSrc('ws'); }catch(e){}
  WsBridge.connect(S.wsUrl);
  return typeof Clock.nowTc === 'function';
`);
check('控制台可切到网络桥源', t1 === true);
await sleep(1200);
const s1 = await A.eval(`return {tc: Clock.nowTc(), song: Clock.songRaw(), lock: !!Clock.locked}`);
const e1 = await M.eval('return await window.llEngine.state()');
await sleep(1200);
const s2 = await A.eval(`return {tc: Clock.nowTc(), song: Clock.songRaw()}`);
const e2 = await M.eval('return await window.llEngine.state()');
const webDelta = s2.song - s1.song;
check('歌词时钟按 1x 走', Math.abs(webDelta - 1.2) < 0.12, { delta: +webDelta.toFixed(3) });
check('歌词时钟与引擎量级一致（1s 内）', Math.abs(s2.song - e2.pos) < 1.0, {
  web: +s2.song.toFixed(3),
  eng: e2.pos,
});
check('歌词在推进', s2.song > s1.song + 0.8, { from: +s1.song.toFixed(2), to: +s2.song.toFixed(2) });
check('时间码在 01:00:00 附近（内部锚点不变）', s1.tc > 3600 && s1.tc < 3700, { tc: +s1.tc.toFixed(2) });
void e1;

// 暂停后歌词必须停住（证明它跟的是引擎，不是本地墙钟）
await M.eval(`return await window.llEngine.cmd({cmd:'pause'})`);
await sleep(500);
const p1 = await A.eval('return Clock.songRaw()');
await sleep(700);
const p2 = await A.eval('return Clock.songRaw()');
check('引擎暂停后歌词停下（差 < 0.12s）', Math.abs(p2 - p1) < 0.12, { p1: +p1.toFixed(3), p2: +p2.toFixed(3) });

// 截图留证
const shotOk = (await M.shot('desktop/.shot-mixer.png')) & (await A.shot('desktop/.shot-console.png')) ? 1 : 0;
check('调音台截图落盘', shotOk === 1 && fs.existsSync('desktop/.shot-mixer.png'));

// 收尾
await M.eval(`return await window.llEngine.cmd({cmd:'pause'})`);
await A.eval(`try{ WsBridge.disconnect(); }catch(e){} return 1`);

const fail = results.filter((r) => !r.ok);
console.log(`\n${results.length - fail.length}/${results.length} 通过`);
process.exit(fail.length ? 1 : 0);
