// v1.6 功能探针：逐字叠加 / 字号倍率 / CSV 列映射 / 跨 origin 镜像 / 屏幕监听（逐字点亮兼容 v1.6.1 动画引擎）
// 用法：先起 Electron（打包版或 dev 都行）带 --remote-debugging-port，
//   $env:CDP='http://127.0.0.1:9333'; $env:LL_SHOT='1'; node tools/probe-features.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.CDP || 'http://127.0.0.1:9222';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  ' + JSON.stringify(detail) : ''}`);
};

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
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
    const r = await this.send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
    return r.result.value;
  }
  async shot(file) {
    try {
      await this.send('Page.bringToFront');
      const r = await Promise.race([
        this.send('Page.captureScreenshot', { format: 'png' }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000)),
      ]);
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
      return true;
    } catch (e) { console.log(`SKIP  截图（${e.message}）`); return false; }
  }
}
async function attach(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const c = new Cdp(ws);
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  await c.send('DOM.enable');
  return c;
}

const list = await (await fetch(`${BASE}/json/list`)).json();
const appT = list.find((t) => /127\.0\.0\.1:173\d\d/.test(t.url) && !/[?&]mode=/.test(t.url) && !t.url.includes('mixer'));
const app = await attach(appT.webSocketDebuggerUrl);

// ---- 1. 新控件是否在控制台里且能有状态 ----
const ui = await app.eval(`
  const q = (s) => document.querySelector(s);
  return {
    kara: !!q('#swStageKara'),
    karaOn: q('#swStageKara') ? q('#swStageKara').classList.contains('on') : null,
    scale: q('#stageScale') ? q('#stageScale').value : null,
    scaleVal: q('#stageScaleVal') ? q('#stageScaleVal').textContent : null,
    migBox: !!q('#migBox'),
    csvMap: !!q('#csvMap'),
    csvCols: !!q('#csvColT') && !!q('#csvColE') && !!q('#csvColX'),
    watch: typeof ScreenWatch === 'object' && !!ScreenWatch.timer,
    mirrorHook: !!window.LyricMirror,
  };
`);
check('控制台有逐字叠加开关', ui.kara, ui.karaOn);
check('控制台有字号倍率滑杆', ui.scale !== null && !!ui.scaleVal, [ui.scale, ui.scaleVal]);
check('控制台有 CS 映射面板 DOM', ui.csvMap && ui.csvCols);
check('控制台有迁移提示框', ui.migBox);
check('屏幕监听已启动（2s 指纹轮询）', ui.watch);
check('存档镜像钩子已挂上', ui.mirrorHook);

// ---- 2. 逐字叠加：a 版式 + kara 开 → 舞台屏 svCur 出 .kch ----
const stageOk = await app.eval(`
  if (typeof Cast !== 'object') return { err: 'no Cast' };
  S.stage.style = 'a';
  if (S.stage.kara !== false) { S.stage.kara = false; }   // 先关掉，验证开关真的起作用
  saveState(); Bus.send('state', UI.payload());
  const w = Cast.openStage();
  return { opened: !!w };
`);
check('舞台屏窗口可打开', stageOk.opened !== false, stageOk);

await sleep(1200);
const stageT = (await (await fetch(`${BASE}/json/list`)).json()).find((t) => /[?&]mode=stage/.test(t.url));
check('找到舞台屏窗口', !!stageT, stageT && stageT.url);
if (stageT) {
  const st = await attach(stageT.webSocketDebuggerUrl);
  const off = await st.eval(`
    return { kch: document.querySelectorAll('#svCur .kch').length, cls: document.getElementById('stageView').className };
  `);
  check('逐字关闭时 a 版式不出 kch', off.kch === 0, off);

  // 打开逐字叠加
  await app.eval(`
    if (S.stage.kara === false) document.querySelector('#swStageKara').click();
    saveState(); Bus.send('state', UI.payload());
    return 1;
  `);
  await sleep(1500);
  const on = await st.eval(`
    const v = document.getElementById('stageView');
    /* v1.6.1：默认动画引擎是双层 .k-hi + WAAPI clip-path；回退 --p 时看 --p */
    const litOf = (s) => {
      const hi = s.querySelector('.k-hi');
      if (hi) { const a = hi.getAnimations()[0]; return !!a && a.currentTime > 0; }
      return parseFloat(s.style.getPropertyValue('--p')) > 0;
    };
    return { kch: document.querySelectorAll('#svCur .kch').length, kara: v.dataset.kara, cls: v.className,
             lit: Array.from(document.querySelectorAll('#svCur .kch')).filter(litOf).length };
  `);
  check('逐字叠加后 a 版式逐字出 span', on.kch > 0 && on.kara === '1', on);
  check('逐字叠加后已有字被点亮', on.lit > 0, on.lit);

  // ---- 3. 字号倍率：--svk 透到舞台屏，且字实际变大 ----
  await app.eval(`
    const el = document.querySelector('#stageScale');
    el.value = '130'; el.dispatchEvent(new Event('input'));
    el.dispatchEvent(new Event('change'));
    return 1;
  `);
  await sleep(1200);
  const sc = await st.eval(`
    const v = document.getElementById('stageView');
    const b = v.querySelector('#svCur') ? getComputedStyle(v.querySelector('#svCur')).fontSize : null;
    return { svk: v.style.getPropertyValue('--svk'), fs: b };
  `);
  await app.eval(`
    const el = document.querySelector('#stageScale');
    el.value = '100'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change'));
    return 1;
  `);
  await sleep(1200);
  const sc1 = await st.eval(`
    const v = document.getElementById('stageView');
    return { svk: v.style.getPropertyValue('--svk'), fs: v.querySelector('#svCur') ? getComputedStyle(v.querySelector('#svCur')).fontSize : null };
  `);
  check('倍率写成 --svk 且字号随之变化', parseFloat(sc.svk) === 1.3 && parseFloat(sc1.svk) === 1 && parseFloat(sc.fs) > parseFloat(sc1.fs), { at130: sc, at100: sc1 });
  await st.shot(path.resolve('desktop/.shot-stage-kara.png'));
}

// ---- 4. CSV 列映射：喂一份「歌词,起点」的怪表，应弹映射面板而不是导 0 行 ----
const csv = '歌词,起点\n' + '第一句歌词,00:00:05.00\n第二句歌词,00:00:09.50\n第三句,00:00:14.00\n';
const csvPath = path.join(os.tmpdir(), 'll-probe-csvmap.csv');
fs.writeFileSync(csvPath, '\uFEFF' + csv, 'utf8');

const doc = await app.send('DOM.getDocument');
const nodeQ = await app.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#csvFile' });
await app.send('DOM.setFileInputFiles', { files: [csvPath], nodeId: nodeQ.nodeId });
await sleep(900);
const map = await app.eval(`
  const q = (s) => document.querySelector(s);
  const box = q('#csvMap');
  return {
    shown: !!box && box.classList.contains('on'),
    head: q('#csvMapHead') ? q('#csvMapHead').textContent : '',
    t: q('#csvColT') ? q('#csvColT').value : null,
    e: q('#csvColE') ? q('#csvColE').value : null,
    x: q('#csvColX') ? q('#csvColX').value : null,
    prev: q('#csvMapPreview') ? q('#csvMapPreview').textContent : '',
  };
`);
check('怪表弹列映射面板', map.shown, map.head);
check('自动猜出 起点=第2列 / 歌词=第1列', map.t === '1' && map.x === '0', { t: map.t, x: map.x });
check('映射预览有行', /共 3 行/.test(map.prev), map.prev.slice(0, 120));

const applied = await app.eval(`
  document.querySelector('#btnCsvApply').click();
  return { n: LINES.length, first: LINES[0] && LINES[0].text, t0: LINES[0] && LINES[0].t, hidden: !document.querySelector('#csvMap').classList.contains('on') };
`);
check('应用映射后歌词进表', applied.n === 3 && applied.hidden, applied);
await app.shot(path.resolve('desktop/.shot-csvmap.png'));

// ---- 5. /api/mirror：存档镜像能被当前 origin 读到 ----
const mir = await app.eval(`
  saveState();                                   // 触发一次 push（内部 2.5s 去抖）
  await new Promise(r => setTimeout(r, 3200));
  const r = await fetch('/api/mirror', { cache: 'no-store' });
  const j = await r.json();
  return { ok: j.ok, origin: j.meta && j.meta.origin, lines: j.meta && j.meta.lines, cur: location.origin };
`);
check('存档镜像已上报且 origin 对得上', mir.ok === 1 && mir.origin === mir.cur, mir);

// ---- 6. 迁移提示：本 origin 没存档、镜像来自别的 origin 时应当提示并能一键导入 ----
const mig = await app.eval(`
  const keep = localStorage.getItem(LS_STATE);
  // 造一份「别的端口存的」镜像（真实场景是 17321 换到 17331 后第一次打开）
  await fetch('/api/mirror', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ origin: 'http://127.0.0.1:17399', state: { S, LINES, LINES2, META, savedAt: Date.now() } })
  });
  localStorage.removeItem(LS_STATE);
  LINES = [];                                    // 清空当前表，才能证明导入真的把行拿回来了
  await Migrate.check();
  const box = document.querySelector('#migBox');
  const out = { shown: box.style.display !== 'none', info: document.querySelector('#migInfo').textContent, before: LINES.length };
  if (out.shown) document.querySelector('#btnMigLoad').click();
  await new Promise(r => setTimeout(r, 600));
  out.after = LINES.length;
  out.hiddenAfter = document.querySelector('#migBox').style.display === 'none';
  localStorage.setItem(LS_STATE, keep);          // 还原，不弄丢用户原存档
  saveState();
  return out;
`);
check('别端口存档 → 提示出现', mig.shown === true, mig.info.slice(0, 110));
check('点「导入上一份存档」把行拿回来了', mig.after > 0 && mig.hiddenAfter === true, { before: mig.before, after: mig.after });

const pass = results.filter((r) => r.ok).length;
console.log(`\nv1.6 探针：${pass}/${results.length}`);
if (pass !== results.length) process.exitCode = 1;
/* CDP 的 WebSocket 不会自己释放，必须显式退出，否则探针跑完还挂在那里 */
process.exit(results.length - pass ? 1 : 0);
