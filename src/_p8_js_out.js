/* =====================================================================
   逐字填充引擎（v1.6.1）
   旧路：JS 每帧算每个字的进度，写 --p 让渐变重新上色（每帧触发整行重绘）。
   新路：每个字两层 —— .c-lo / .k-lo（底字）+ .c-hi / .k-hi（高亮字），给高亮层建一条
   clip-path: inset(0 100% 0 0 → 0 0 0 0) 的 WAAPI 动画，创建后由浏览器动画时间轴自己走；
   JS 每帧只做一次算术判断，只在「跳转 / 暂停 / 漂移 >140ms」时才改 currentTime。
   不支持 Element.animate（KAnim.ok()=false）或开关关掉（S.keng='css'）时回落 --p。
   ===================================================================== */
const KAnim = {
  ok() { return typeof Element !== 'undefined' && !!Element.prototype.animate; },
  /* 当前是否走动画引擎：开关开着且环境支持 */
  on() { return S.keng !== 'css' && this.ok(); },

  /* 每个字的起点与时长（歌曲秒），与 Renderer.wordProgress 完全同口径 */
  times(line, n) {
    const ws = line.words;
    const out = new Array(n);
    if (ws && ws.length) {
      for (let c = 0; c < n; c++) {
        const w = ws[c];
        if (!w) { out[c] = null; continue; }   /* 没给时间的字：直接亮满（同 wordProgress 返回 1） */
        if (w.gw) out[c] = { t0: w.gt, d: Math.max(0.01, w.gd) };
        else out[c] = { t0: (w.t == null ? line.t : w.t), d: Math.max(0.01, w.d || 0.01) };
      }
    } else {
      /* 无逐字时间：整行时长均分到每个字，和旧的兜底一致 */
      const dur = Math.max(0.1, line.dur || 2.5), step = dur / Math.max(1, n);
      for (let c = 0; c < n; c++) out[c] = { t0: line.t + step * c, d: step };
    }
    return out;
  },

  /* hiEls：每个字的高亮层元素。返回 [{a, t0, d, ms}]；无时间的字该项为 null（已置全亮） */
  build(hiEls, line, n) {
    const tm = this.times(line, n);
    const list = [];
    for (let c = 0; c < n; c++) {
      const el = hiEls && hiEls[c], t = tm[c];
      if (!el) { list.push(null); continue; }
      if (!t) { el.style.clipPath = 'inset(0 0 0 0)'; list.push(null); continue; }
      const ms = Math.max(30, t.d * 1000);
      let a = null;
      try {
        a = el.animate(
          [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
          { duration: ms, fill: 'both', easing: 'linear' });
        a.pause();
        a.currentTime = -1;
      } catch (e) { a = null; }
      if (a) list.push({ a, t0: t.t0, d: t.d, ms });
      else { el.style.clipPath = 'inset(0 0 0 0)'; list.push(null); }  /* 建失败宁可全亮，别让字黑着 */
    }
    return list;
  },

  /* 每帧调用也要便宜：暂停时只在时间真的变了（拖动 / 调偏移）才写 currentTime；
     播放中先看歌曲时间是否跟着真实时间走，不跟就是跳转（seek / 换时钟源），立刻整体重定位 */
  sync(list, time, playing, st) {
    if (!list || !list.length) return;
    const now = Date.now();
    if (!playing) {
      if (st.run !== false) { st.run = false; st.sig = null; }
      if (st.sig === time) return;
      st.sig = time;
      for (let i = 0; i < list.length; i++) {
        const it = list[i]; if (!it) continue;
        try { it.a.pause(); it.a.currentTime = (time - it.t0) * 1000; } catch (e) { }
      }
      return;
    }
    let jump = st.run !== true;
    if (!jump) {
      const dSong = time - st.pt, dt = (now - st.pat) / 1000;
      if (Math.abs(dSong - dt) > 0.12) jump = true;
    }
    st.pt = time; st.pat = now;
    if (jump) {
      st.run = true; st.chk = now;
      for (let i = 0; i < list.length; i++) {
        const it = list[i]; if (!it) continue;
        try { it.a.currentTime = (time - it.t0) * 1000; it.a.play(); } catch (e) { }
      }
      return;
    }
    if (now - (st.chk || 0) < 250) return;
    st.chk = now;
    for (let i = 0; i < list.length; i++) {
      const it = list[i]; if (!it) continue;
      const want = (time - it.t0) * 1000;
      if (want >= it.ms) continue;                  /* 已唱完的字停在 100%，不再碰 */
      const cur = it.a.currentTime;
      if (cur == null) continue;
      if (Math.abs(cur - want) > 140) {
        try { it.a.currentTime = want; if (it.a.playState !== 'running') it.a.play(); } catch (e) { }
      }
    }
  }
};

/* =====================================================================
   输出渲染器
   ===================================================================== */
const Renderer = {
  frame: null, stack: null, stage: null,
  domLines: [], curIdx: -2, wordEls: [],
  bgType: '', bgCanvas: null, bgRaf: 0, bgMediaEl: null,
  lastLinesRef: null,

  init() {
    this.frame = $('#frame');
    this.stack = $('#stack');
    this.stage = $('#stage');
    this.layout();
  },

  applyStyle() {
    if (!this.stack) return;
    const kEng = (S.style === 'karaoke' && KAnim.on()) ? 'anim' : 'css';
    /* 换引擎：当前行 DOM 结构要换（双层 ↔ 单层），下一帧重建 */
    if (this._kEng !== kEng) { this._kEng = kEng; this.curIdx = -2; }
    this.stack.className = 'lyrstack';
    this.frame.className = 'frame s-' + S.style
      + (kEng === 'anim' ? ' k-anim' : '')
      + (S.fade === false ? '' : ' fade-mask')
      + (S.focus ? ' focus-zoom' : '');
    const h = this.frame.clientHeight || 800;
    const fs = Math.max(18, h * 0.088 * (S.fs / 100));
    this.stack.style.setProperty('--fs', fs.toFixed(1) + 'px');
    /* 第二轨按 --fs 缩一号；变量放到 frame 上，两条歌词层都能算 */
    this.frame.style.setProperty('--fs', fs.toFixed(1) + 'px');
    this.stack.style.setProperty('--lh', (S.lh / 100).toFixed(3));
    /* 字距：每种样式有自己的基准，再乘用户倍数（100 = 原样） */
    const baseTr = S.style === 'vertical' ? 0.18
      : (S.style === 'neon' ? 0.03
      : (S.style === 'type' ? 0.04
      : (S.style === 'duo' ? 0.02
      : (S.style === 'marquee' ? 0.03
      : (S.style === 'glow' ? 0.04 : (S.style === 'minimal' ? 0.02 : 0.01))))));
    this.stack.style.letterSpacing = (baseTr * ((+S.tracking || 100) / 100)).toFixed(3) + 'em';
    /* 镜面只翻歌词层；HUD 与背景不动 */
    if (S.mirror === 'x') this.frame.classList.add('mir-x');
    else if (S.mirror === 'y') this.frame.classList.add('mir-y');
  },

  /* 逐行文字效果：描边与阴影。逐字填充的字符是透明字身，阴影不可见，描边仍有效 */
  applyFx(el) {
    if (!el) return;
    const w = +S.strokeW || 0;
    el.style.webkitTextStroke = w > 0 ? (w + 'px ' + (S.strokeC || '#000000')) : '';
    const b = +S.shadowB || 0;
    el.style.textShadow = b > 0 ? ('0 2px ' + b + 'px ' + (S.shadowC || '#000000')) : '';
  },

  layout() {
    if (!this.frame || !this.stage) return;
    const W = this.stage.clientWidth || window.innerWidth;
    const H = this.stage.clientHeight || window.innerHeight;
    let w, h;
    if (S.ratio === 'fit') { w = W; h = H; }
    else {
      const [a, b] = S.ratio.split(':').map(Number);
      if (W / H > a / b) { h = H; w = H * a / b; }
      else { w = W; h = W * b / a; }
    }
    this.frame.style.width = Math.floor(w) + 'px';
    this.frame.style.height = Math.floor(h) + 'px';
    this.applyStyle();
    if (this.bgCanvas) { this.bgCanvas.width = Math.floor(w); this.bgCanvas.height = Math.floor(h); }
  },

  build() {
    if (!this.stack) return;
    this.stack.innerHTML = '';
    this.curEl = null;
    this.curIdx = -2;
    this._ka = null; this._hiEls = null;
  },

  fill(idx) {
    const stack = this.stack;
    stack.innerHTML = '';
    this._wP = [];
    this._ka = null; this._hiEls = [];
    const cap = S.cap;
    const from = cap ? -1 : 0;
    const to = cap ? 1 : 0;
    for (let d = from; d <= to; d++) {
      const i = idx + d;
      const line = (i >= 0 && i < LINES.length) ? LINES[i] : null;
      const div = document.createElement('div');
      div.className = 'lyrline ' + (d === 0 ? 'cur' : (line ? 'ctx' : 'ghost'));
      if (line) { this.fillText(div, line, d === 0); this.applyFx(div); }
      else div.innerHTML = '&nbsp;';
      if (d === 0) this.curEl = div;
      stack.appendChild(div);
    }
  },

  fillText(div, line, isCur) {
    /* 逐字样式都要拆成字符：逐字填充靠逐字进度推进，弹入与打字机靠 --i 递延 */
    if (S.style === 'karaoke' || S.style === 'bounce' || S.style === 'type') {
      const frag = document.createDocumentFragment();
      const chars = Array.from(line.text);
      /* 逐字填充 + 动画引擎：当前行每个字拆成 底字(.c-lo) + 高亮字(.c-hi) 两层 */
      const anim = isCur && S.style === 'karaoke' && KAnim.on();
      for (let c = 0; c < chars.length; c++) {
        const sp = document.createElement('span');
        sp.className = 'char';
        const ch = chars[c] === ' ' ? '\u00A0' : chars[c];
        sp.style.setProperty('--i', c);
        if (anim) {
          const lo = document.createElement('span'); lo.className = 'c-lo'; lo.textContent = ch;
          const hi = document.createElement('span'); hi.className = 'c-hi'; hi.textContent = ch;
          sp.appendChild(lo); sp.appendChild(hi);
          this._hiEls.push(hi);
        } else {
          sp.style.setProperty('--p', '0%');
          sp.textContent = ch;
        }
        frag.appendChild(sp);
      }
      div.appendChild(frag);
    } else {
      div.textContent = line.text;
    }
  },

  render(time, blackout, playing) {
    this._playing = !!playing;
    if (!LINES.length) return;
    if (blackout) {
      if (this.curIdx !== -3) { this.curIdx = -3; this.stack.style.opacity = '0'; }
      return;
    }
    /* 换歌过渡：整首歌词换了引用，先压黑再线性淡入，避免硬切闪跳 */
    if (LINES !== this.lastLinesRef) {
      this.lastLinesRef = LINES;
      this.curIdx = -2;
      this.transAt = Date.now();
    }
    /* 用 Date.now 而不是 performance.now：后者在后台标签/部分内嵌环境里会停走 */
    const since = Date.now() - (this.transAt || -1e9);
    this.stack.style.opacity = since < 240 ? Math.max(0, since / 240).toFixed(3) : '1';
    const idx = indexAt(time);
    const geo = idx < 0 ? -1 : idx;
    if (geo !== this.curIdx) {
      this.curIdx = geo;
      this.fill(geo);
    }
    this.updateWords(time, idx);
  },

  /* 一个字的填充进度 0..1。words[c] 由解析器保证与显示字符一一对应；
     gw=1 表示整词同步推进（英文词不再被拆成逐字母拖尾）。 */
  wordProgress(w, time, fallbackT) {
    if (!w) return 1;
    if (w.gw) return Math.min(1, Math.max(0, (time - w.gt) / Math.max(0.01, w.gd)));
    return Math.min(1, Math.max(0, (time - (w.t == null ? fallbackT : w.t)) / Math.max(0.01, w.d || 0.01)));
  },

  updateWords(time, idx) {
    if (idx < 0 || !this.curEl) return;
    const line = LINES[idx];
    if (!line) return;
    const chars = this.curEl.children;
    if (!chars.length || !chars[0].classList.contains('char')) return;
    if (S.style !== 'karaoke') return;
    /* 动画引擎：首帧给当前行整行建 clip-path 动画，之后每帧只做状态比对，不写任何样式 */
    if (KAnim.on() && this._hiEls && this._hiEls.length === chars.length) {
      if (!this._ka) {
        this._ka = KAnim.build(this._hiEls, line, chars.length);
        this._kaSt = { run: null, sig: null };
      }
      KAnim.sync(this._ka, time, this._playing, this._kaSt);
      return;
    }
    /* 写前比对：0.5% 一档，没变就不碰 style（旧实现每帧对每个字无条件 setProperty，
       叠加逐字渐变 + 滤镜，老机器上每帧重绘整行） */
    const last = this._wP || (this._wP = []);
    const put = (c, p) => {
      const v = Math.round(p * 200) / 2;
      if (last[c] === v) return;
      last[c] = v;
      chars[c].style.setProperty('--p', v.toFixed(1) + '%');
    };
    const ws = line.words;
    if (!ws || !ws.length) {
      const n = chars.length;
      const p = Math.min(1, Math.max(0, (time - line.t) / Math.max(0.1, line.dur)));
      for (let c = 0; c < n; c++) put(c, Math.min(1, Math.max(0, (p * n) - c)));
    } else {
      for (let c = 0; c < chars.length; c++) put(c, this.wordProgress(ws[c], time, line.t));
    }
  },

  setBackground() {
    const layer = $('#bgLayer');
    if (!layer) return;
    if (this.bgRaf) { cancelAnimationFrame(this.bgRaf); this.bgRaf = 0; }
    this.bgCanvas = null; this.bgMediaEl = null;
    layer.className = 'bglayer';
    layer.innerHTML = '';
    $('#bgScrim').style.display = (S.bg === 'none') ? 'none' : 'block';

    if (S.bg === 'none') { layer.classList.add('bg-none'); return; }
    if (S.bg === 'grad') { layer.classList.add('bg-grad'); return; }

    if (S.bg === 'media') {
      const src = S.mediaSrc;
      if (!src) { layer.classList.add('bg-none'); return; }
      if (S.mediaType === 'video') {
        const v = document.createElement('video');
        v.src = src; v.loop = true; v.muted = true; v.autoplay = true; v.playsInline = true;
        v.className = 'bg-media';
        layer.appendChild(v);
        v.play().catch(() => { });
        this.bgMediaEl = v;
      } else {
        const img = document.createElement('img');
        img.src = src; img.className = 'bg-media';
        layer.appendChild(img);
        this.bgMediaEl = img;
      }
      return;
    }

    const cv = document.createElement('canvas');
    cv.className = 'bg-canvas';
    cv.width = this.frame.clientWidth || 1280;
    cv.height = this.frame.clientHeight || 720;
    layer.appendChild(cv);
    this.bgCanvas = cv;
    const ctx = cv.getContext('2d');
    const kind = S.bg;
    let t0 = performance.now();

    const draw = (now) => {
      const W = cv.width, H = cv.height;
      const t = (now - t0) / 1000;
      ctx.clearRect(0, 0, W, H);
      if (kind === 'aurora') {
        const g = ctx.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, '#04070A'); g.addColorStop(1, '#020304');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        for (let k = 0; k < 5; k++) {
          const cx = W * (0.5 + 0.34 * Math.sin(t * 0.18 + k * 1.3));
          const cy = H * (0.55 + 0.2 * Math.cos(t * 0.13 + k * 0.9));
          const r = Math.max(W, H) * (0.34 + 0.05 * Math.sin(t * 0.4 + k));
          const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
          const hue = 168 + k * 12;
          rg.addColorStop(0, 'hsla(' + hue + ',82%,60%,' + (0.34 - k * 0.035) + ')');
          rg.addColorStop(0.5, 'hsla(' + (hue + 26) + ',70%,44%,' + (0.16 - k * 0.016) + ')');
          rg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = rg;
          ctx.fillRect(0, 0, W, H);
        }
      } else if (kind === 'dust') {
        ctx.fillStyle = '#04060A'; ctx.fillRect(0, 0, W, H);
        const n = 90;
        for (let k = 0; k < n; k++) {
          const seed = k * 37.17;
          const x = ((seed * 13.3 + t * (8 + (k % 7) * 3)) % (W + 80)) - 40;
          const y = (H * ((seed % 97) / 97) + H * 0.07 * Math.sin(t * 0.3 + k)) % H;
          const r = 0.5 + (k % 4) * 0.45;
          const a = 0.10 + 0.3 * Math.abs(Math.sin(t * 0.55 + k * 2.1));
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(150,235,225,' + a.toFixed(3) + ')';
          ctx.fill();
        }
      } else if (kind === 'wave') {
        ctx.fillStyle = '#04060A'; ctx.fillRect(0, 0, W, H);
        const rows = 3;
        for (let r = 0; r < rows; r++) {
          ctx.beginPath();
          for (let x = 0; x <= W; x += 3) {
            const ph = x / W * Math.PI * 4 + t * (0.5 + r * 0.18) + r * 1.7;
            const amp = H * (0.045 + r * 0.012);
            const y = H * 0.5 + Math.sin(ph) * amp + Math.sin(ph * 2.3 + t * 0.4) * amp * 0.36;
            if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = 'rgba(59,227,198,' + (0.30 - r * 0.06) + ')';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
        const g = ctx.createRadialGradient(W * 0.5, H * 0.5, 0, W * 0.5, H * 0.5, Math.max(W, H) * 0.6);
        g.addColorStop(0, 'rgba(59,227,198,0.05)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      }
      this.bgRaf = requestAnimationFrame(draw);
    };
    this.bgRaf = requestAnimationFrame(draw);
  },

  hud(tc, srcName, stateName, showTc, locked) {
    const tl = $('#hudTL'), br = $('#hudBR');
    if (!tl) return;
    /* 每帧调用：先比对再写，读数没变不碰 DOM */
    const h = this._hud || (this._hud = {});
    const put = (el, val) => { if (el && h[el.id] !== val) { h[el.id] = val; el.textContent = val; } };
    tl.style.display = 'flex';
    const bd = showTc ? 'flex' : 'none';
    if (h.brDisp !== bd) { h.brDisp = bd; br.style.display = bd; }
    put($('#hudSrc'), srcName || 'INTERNAL');
    const st = $('#hudState');
    const stTxt = stateName || 'STANDBY';
    if (h.hudState !== stTxt) { h.hudState = stTxt; st.textContent = stTxt; }
    /* 外部时间码失锁时把状态标红，台上扫一眼就能看见 */
    const stColor = (locked === false) ? '#ff5a5a' : '';
    if (h.stateColor !== stColor) { h.stateColor = stColor; st.style.color = stColor; }
    put($('#hudTc'), tc);
    put($('#hudFps'), S.fps + 'FPS');
  },

  /* 倒计时与临时上屏：独立于歌词层，不参与歌词渲染的换行判断 */
  overlay() {
    const wrap = $('#cdWrap');
    if (!wrap) return;
    const left = S.cdEndAt ? Math.max(0, (S.cdEndAt - Date.now()) / 1000) : 0;
    const on = !!S.cdEndAt && left > 0;
    if (wrap.classList.contains('on') !== on) wrap.classList.toggle('on', on);
    const full = !!(on && S.cdFull);
    if (this.frame && this.frame.classList.contains('cdfull') !== full) {
      this.frame.classList.toggle('cdfull', full);
    }
    if (on) {
      const mm = Math.floor(left / 60), ss = Math.floor(left % 60);
      const label = pad2(mm) + ':' + pad2(ss);
      const el = $('#cdVal');
      if (el) {
        if (el.textContent !== label) el.textContent = label;
        const warn = left <= 10;
        if (el.classList.contains('warn') !== warn) el.classList.toggle('warn', warn);
      }
    }
    const sub = $('#subWrap');
    if (sub) {
      const want = !!(S.subOn && S.subText);
      if (sub.classList.contains('on') !== want) sub.classList.toggle('on', want);
      const tx = $('#subTxt');
      if (tx && tx.textContent !== (S.subText || '')) tx.textContent = S.subText || '';
    }
  }
};

/* =====================================================================
   第二歌词轨（v1.6.0）
   双语翻译 / 和声 / 提示语：自己的时间轴（LINES2）与偏移，取不到就空着，
   绝不回退去显示主歌词 —— 两条轨的内容本来就是两回事。
   ===================================================================== */
function subLineAt(t) {
  if (!(S.sub && S.sub.on) || !LINES2.length) return '';
  const tt = t + (Number(S.sub.offset) || 0) / 1000;
  const i = indexAt(tt, LINES2);
  return i >= 0 ? LINES2[i].text : '';
}
function subWants(where) {
  const v = (S.sub && S.sub.target) || 'both';
  return v === 'both' || v === where;
}

/* =====================================================================
   输出窗口主循环
   ===================================================================== */
/* =====================================================================
   全屏能力（v1.4.12）
   浏览器要求 requestFullscreen 由「本窗口内的用户手势」触发，控制台隔窗调用会被拒。
   所以输出层自己保留一个入口：先试标准 API，再试 webkit 前缀，全部失败则退化为「铺满当前屏」。
   ===================================================================== */
const FS = {
  isNative() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement);
  },
  async enter() {
    if (this.isNative()) return true;
    const el = document.documentElement;
    const fn = el.requestFullscreen || el.webkitRequestFullscreen || el.webkitRequestFullScreen || el.msRequestFullscreen;
    if (!fn) return false;
    try {
      const r = fn.call(el, { navigationUI: 'hide' });
      if (r && typeof r.then === 'function') await r;
      return true;
    } catch (e) {
      return false;
    }
  },
  async exit() {
    const fn = document.exitFullscreen || document.webkitExitFullscreen || document.webkitCancelFullScreen || document.msExitFullscreen;
    if (!fn) return;
    try { await fn.call(document); } catch (e) { /* 已退出或权限问题，忽略 */ }
  },
  /* 伪全屏：把窗口撑到所在屏幕的可用区。脚本不能隐藏浏览器标题栏，但内容区能铺满 */
  fill() {
    const s = window.screen || {};
    const left = Number.isFinite(s.availLeft) ? s.availLeft : 0;
    const top = Number.isFinite(s.availTop) ? s.availTop : 0;
    try {
      window.moveTo(left, top);
      window.resizeTo(s.availWidth || s.width, s.availHeight || s.height);
      return true;
    } catch (e) { return false; }
  }
};

const OutApp = {
  snap: { song: 0, tc: 0, running: false, locked: false, at: 0 },
  blackout: false,
  linesRef: null,
  _sub: null,

  init() {
    Renderer.init();
    window.addEventListener('resize', () => Renderer.layout());
    Renderer.build();
    Renderer.setBackground();
    Bus.listen(msg => this.onBus(msg));
    Bus.send('hello', { from: 'output' });
    const frame = () => {
      const t = this.now();
      Renderer.render(t, this.blackout, this.snap.running);
      Renderer.overlay();
      this.renderSub(t);
      const tc = secToTc(this.nowTc(t), S.fps);
      const ext = S.src !== 'internal';
      const st = !this.snap.running ? 'STANDBY' : (ext && this.snap.locked ? 'RUN · LOCK' : (ext ? 'RUN · FREE' : 'RUN'));
      Renderer.hud(tc, S.src.toUpperCase(), st, S.showTc, ext ? !!this.snap.locked : null);
    };
    const loop = () => {
      this.lastRaf = Date.now();
      frame();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    /* 投屏窗口被切到后台时 rAF 会被节流甚至停摆，定时器兜底保证画面继续走 */
    setInterval(() => {
      if (Date.now() - (this.lastRaf || 0) > 200) frame();
    }, 100);
    document.addEventListener('keydown', e => {
      if (e.key === 'f' || e.key === 'F') this.toggleFullscreen();
      if (e.key === 'Escape') Bus.send('cmd', { cmd: 'clear' });
    });
    /* 输出窗口自己的全屏入口：只在鼠标活动时浮现，避免常驻在投屏画面上 */
    const fsBtn = document.getElementById('btnOutFs');
    if (fsBtn) {
      fsBtn.onclick = () => this.toggleFullscreen();
      const show = () => {
        if (FS.isNative()) return;
        fsBtn.classList.add('show');
        clearTimeout(this._fsBtnT);
        this._fsBtnT = setTimeout(() => fsBtn.classList.remove('show'), 3400);
      };
      document.addEventListener('mousemove', show);
      show();
    }
    const onFsChange = () => {
      const on = FS.isNative();
      document.body.classList.toggle('fs-on', on);
      if (on) document.body.classList.remove('fs-fill');
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    /* 监视墙心跳：每秒一条，控制台靠它判断这块屏还在不在、停在哪一行 */
    setInterval(() => this.hb(), 1000);
    this.hb();
  },

  hb() {
    const t = this.now();
    const idx = LINES.length ? indexAt(t) : -1;
    Bus.send('hb', {
      from: 'output', song: t, idx: idx, running: !!this.snap.running,
      fs: FS.isNative(), bo: !!this.blackout,
      txt: idx >= 0 ? LINES[idx].text : ''
    });
  },

  /* 第二轨：内容变了才写 DOM，帧循环里每帧比一次字符串比改 textContent 便宜 */
  renderSub(t) {
    const el = $('#subTrk');
    if (!el) return;
    const txt = subWants('out') ? subLineAt(t) : '';
    if (this._sub === txt) return;
    this._sub = txt;
    el.textContent = txt;
    el.classList.toggle('on', !!txt);
  },

  now() {
    if (!this.snap.running) return this.snap.song;
    return this.snap.song + (Date.now() - this.snap.at) / 1000;
  },
  /* 时间码只跟「真实位置」走：snap.tc 是控制台用 songRaw 算出的真时间码，
     song 已含偏移，所以差值仍是流逝量，HUD 不会因为调 offset 而跳 */
  nowTc(song) {
    return this.snap.tc + (song - this.snap.song);
  },

  onBus(msg) {
    if (msg.type === 'fsreq') {
      /* 控制台点「输出全屏」：指令过来，由本窗口执行（跨窗口直接调会被浏览器拒） */
      this.enterFullscreen('auto');
      return;
    }
    if (msg.type === 'clock') {
      this.snap.song = msg.song || 0;
      this.snap.tc = msg.tc || 0;
      this.snap.running = !!msg.running;
      this.snap.locked = !!msg.locked;
      this.snap.at = msg.t || Date.now();
    } else if (msg.type === 'state') {
      const prevStyle = S.style, prevBg = S.bg, prevRatio = S.ratio;
      if (msg.S) S = Object.assign({}, DEF_STATE, msg.S);
      if (Array.isArray(msg.lines2)) LINES2 = msg.lines2;
      /* 歌词只认 'lines' 消息：state 里若也带 lines，每次改样式/偏移都会换成一个新数组，
         Renderer 的换歌淡入（LINES !== lastLinesRef）就被误触发，投屏整屏闪黑 240ms。 */
      if (prevStyle !== S.style) { Renderer.build(); }
      if (prevBg !== S.bg) Renderer.setBackground();
      if (prevRatio !== S.ratio) Renderer.layout();
      Renderer.applyStyle();
    } else if (msg.type === 'lines') {
      LINES = msg.lines || [];
      if (Array.isArray(msg.lines2)) LINES2 = msg.lines2;
      META = msg.meta || META;
      Renderer.build();
    } else if (msg.type === 'blackout') {
      this.blackout = !!msg.on;
    }
  },

  toggleFullscreen() {
    return this.enterFullscreen('manual');
  },

  /* kind: manual（用户点按钮/按键）| auto（带 fs=1 打开或控制台请求） */
  async enterFullscreen(kind) {
    if (FS.isNative()) { await FS.exit(); document.body.classList.remove('fs-on'); return { ok: 1, action: 'exit' }; }
    const native = await FS.enter();
    if (native) {
      document.body.classList.add('fs-on');
      Bus.send('fs', { ok: 1, action: 'native' });
      return { ok: 1, action: 'native' };
    }
    /* 原生被拒：不硬失败，退到「窗口铺满」，至少内容区能占满屏幕 */
    const filled = FS.fill();
    document.body.classList.toggle('fs-fill', filled);
    this.showFsHint(filled
      ? '已铺满当前屏幕。要隐藏标题栏的真全屏：macOS 按 ⌃⌘F，Windows 按 F11'
      : '此浏览器不允许脚本全屏：macOS 请按 ⌃⌘F，Windows 请按 F11');
    Bus.send('fs', { ok: 0, action: filled ? 'window' : 'none', kind: kind || 'manual' });
    return { ok: 0, action: filled ? 'window' : 'none' };
  },

  showFsHint(text) {
    const el = document.getElementById('fsHint');
    if (!el) return;
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(this._fsHintT);
    this._fsHintT = setTimeout(() => el.classList.remove('on'), 5200);
  }
};

/* =====================================================================
   舞台屏（v1.5.2）
   第三窗口，给乐手 / 主唱：只有当前行、下一行和到下一行的剩余时间。
   排版（居中 / 提词 / 上下 / 单行 / 逐字 / 竖排 / 双语）靠 #stageView 上的 sv-* 类切换，
   样式键在 S.stage.style，控制台改完随 state 一起推过来。
   ===================================================================== */
const StageApp = {
  snap: { song: 0, tc: 0, running: false, locked: false, at: 0 },
  _v: {},
  _kOn: false, _kKey: null, _kChars: null, _kp: [],
  _ka: null, _kaSt: null, _hiEls: null,

  init() {
    Bus.listen(msg => this.onBus(msg));
    Bus.send('hello', { from: 'stage' });
    const loop = () => { this.lastRaf = Date.now(); this.frame(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    /* 后台节流兜底：舞台屏被切到后台时 rAF 会停，定时器接着刷 */
    setInterval(() => { if (Date.now() - (this.lastRaf || 0) > 200) this.frame(); }, 120);
    /* 监视墙心跳：舞台屏在后台被节流时，这条仍按秒走 */
    setInterval(() => this.hb(), 1000);
    this.hb();
    document.addEventListener('keydown', e => {
      if (e.key === 'f' || e.key === 'F') this.enterFs();
      if (e.key === 'Escape' && FS.isNative()) FS.exit();
    });
    this.applyStyle();
    this.frame();
  },

  /* 排版：a 居中双行 / b 提词 / c 上下 / d 单行 / k 逐字 / v 竖排 / e 双语 */
  stageStyle() { return (S.stage && S.stage.style) || 'a'; },

  applyStyle() {
    const v = document.getElementById('stageView');
    if (!v) return;
    /* 字号倍率（v1.6.0）：控制台随时推过来；只在变化时写一次，不跟每帧抢样式 */
    const k = String((S.stage && S.stage.scale) || 1);
    if (v.dataset.svk !== k) {
      v.dataset.svk = k;
      v.style.setProperty('--svk', k);
      this._v = {}; this._kKey = null; this._ccKey = '';
    }
    const want = 'sv-' + this.stageStyle();
    const kara = this.karaActive() ? '1' : '0';
    const animOn = this.karaActive() && KAnim.on();
    const eng = animOn ? 'anim' : 'css';
    if (v.dataset.sv === want && v.dataset.kara === kara && v.dataset.keng === eng) return;
    v.dataset.sv = want;
    v.dataset.kara = kara;
    v.dataset.keng = eng;
    v.className = want + (animOn ? ' k-anim' : '');
    /* 换版式 / 换逐字引擎后 svCur 结构会变（纯文本 / 逐字单层 / 逐字双层），缓存全部作废，下一帧重建 */
    this._v = {};
    this._kKey = null; this._ka = null; this._hiEls = null;
  },

  isKaraoke() { return this.stageStyle() === 'k'; },

  /* 逐字点亮：k 版式天生逐字；a/b/c/d 在「逐字点亮（叠加）」打开时也逐字，不必换版式。
     竖排 / 双语不叠加：竖排是列方向填充、双语要给第二轨留位置，硬叠会互相打架。 */
  karaActive() {
    const st = this.stageStyle();
    if (st === 'k') return true;
    if (S.stage && S.stage.kara === false) return false;
    return st === 'a' || st === 'b' || st === 'c' || st === 'd';
  },

  hb() {
    const t = this.now();
    const idx = LINES.length ? indexAt(t) : -1;
    Bus.send('hb', {
      from: 'stage', song: t, idx: idx, running: !!this.snap.running,
      fs: FS.isNative(), txt: idx >= 0 ? LINES[idx].text : ''
    });
  },

  now() {
    if (!this.snap.running) return this.snap.song;
    return this.snap.song + (Date.now() - this.snap.at) / 1000;
  },

  onBus(msg) {
    if (msg.type === 'clock') {
      this.snap.song = msg.song || 0;
      this.snap.tc = msg.tc || 0;
      this.snap.running = !!msg.running;
      this.snap.locked = !!msg.locked;
      this.snap.at = msg.t || Date.now();
    } else if (msg.type === 'state') {
      if (msg.S) S = Object.assign({}, DEF_STATE, msg.S);
      /* 同 OutApp：歌词只走 'lines' 消息，state 不带 lines，否则每次改参数都会清缓存重建 */
      if (Array.isArray(msg.lines2)) LINES2 = msg.lines2;
    } else if (msg.type === 'lines') {
      LINES = msg.lines || [];
      if (Array.isArray(msg.lines2)) LINES2 = msg.lines2;
      META = msg.meta || META;
      this._v = {};
    }
  },

  setText(id, txt) {
    const el = document.getElementById(id);
    if (!el) return;
    if (this._v[id] === txt) return;
    this._v[id] = txt;
    el.textContent = txt;
  },

  frame() {
    this.applyStyle();
    const t = this.now();

    const idx = LINES.length ? indexAt(t) : -1;
    const cur = idx >= 0 ? LINES[idx] : null;
    const nxt = idx >= 0 ? (LINES[idx + 1] || null) : (LINES[0] || null);
    if (this.karaActive()) this.paintCur(cur, t);
    else this.textCur(cur);
    this.setText('svNext', nxt ? nxt.text : '');
    /* 第二轨（双语 / 和声）：压左下，只在这块屏被选中时显示 */
    const subTxt = subWants('stage') ? subLineAt(t) : '';
    if (this._sub !== subTxt) {
      this._sub = subTxt;
      const sb = document.getElementById('svSub');
      if (sb) { sb.textContent = subTxt; sb.classList.toggle('on', !!subTxt); }
    }

    /* 剩余时间：有下一行就到下一行起点，末行给到本行结束 */
    let left = 0;
    if (cur) left = nxt ? Math.max(0, nxt.t - t) : Math.max(0, cur.t + (cur.dur || 2.5) - t);
    const leftTxt = !cur ? '--.-'
      : left >= 60
        ? Math.floor(left / 60) + ':' + pad2(Math.floor(left % 60))
        : left.toFixed(1);
    this.setText('svLeft', leftTxt);
    const wrap = document.getElementById('svLeftWrap');
    if (wrap) {
      const off = !cur;
      if (wrap.classList.contains('off') !== off) wrap.classList.toggle('off', off);
    }
    const leftEl = document.getElementById('svLeft');
    if (leftEl) {
      /* 待命时剩余时间是静态读数，标黄会让人以为是告警；只在真跑起来且快到时才黄 */
      const warn = !!cur && this.snap.running && left <= 5;
      if (leftEl.classList.contains('warn') !== warn) leftEl.classList.toggle('warn', warn);
    }
  },

  /* 纯文本版式：从逐字版切回来时先把 span 结构拆掉，再走旧的字串缓存 */
  textCur(cur) {
    if (this._kOn) {
      this._kOn = false; this._kKey = null; this._kChars = null; this._kp = [];
      this._ka = null; this._hiEls = null;
      this._v = {};
      const el = document.getElementById('svCur');
      if (el) { el.textContent = ''; el.classList.remove('dim'); }
    }
    const el0 = document.getElementById('svCur');
    this.setText('svCur', cur && el0 ? this.wrapBalanced(cur.text, el0) : (cur ? cur.text : (LINES.length ? '…' : '—')));
    const el = document.getElementById('svCur');
    if (el) {
      const wantDim = !cur;
      if (el.classList.contains('dim') !== wantDim) el.classList.toggle('dim', wantDim);
    }
  },

  /* 长行断成两行：按实际字宽测量，优先落在标点或空格后，且两行尽量等长。
     浏览器自带的折行会在中文词中间硬断，主唱一眼扫过去容易卡壳。
     返回值只在文本/宽度/字号变化时重算（按 key 缓存）。 */
  _wc: null,
  _cc: -1,
  /* 均衡断点：返回断在第几个字（-1 = 不断）。纯文本版式插 \n，逐字版式插 <br>，共用同一套测量 */
  cutAt(s, el) {
    const maxPx = el && el.clientWidth || 0;
    if (!el || maxPx < 80 || String(s).length < 9) return -1;
    const cs = window.getComputedStyle ? getComputedStyle(el) : null;
    if (!cs) return -1;
    const key = 'C|' + cs.fontSize + '|' + cs.fontWeight + '|' + cs.fontFamily + '|' + cs.letterSpacing + '|' + maxPx + '|' + s;
    if (this._ccKey === key) return this._cc;
    let cut = -1;
    const cv = this._mc || (this._mc = document.createElement('canvas'));
    const c = cv.getContext('2d');
    try {
      c.font = (cs.fontWeight || '800') + ' ' + cs.fontSize + ' ' + cs.fontFamily;
      const ls = parseFloat(cs.letterSpacing) || 0;
      const chars = Array.from(s);
      const total = c.measureText(s).width + ls * chars.length;
      if (total > maxPx) {
        const half = total / 2;
        let acc = 0;
        for (let i = 0; i < chars.length - 1; i++) {
          acc += c.measureText(chars[i]).width + ls;
          if (acc >= half) { cut = i + 1; break; }
        }
        if (cut > 0 && cut < chars.length) {
          /* 在均衡点附近找标点 / 空格，优先断在标点后 */
          const PUNC = '，。、；：！？,.;:!?…—）)】」』 ';
          for (let d = 0; d <= 3; d++) {
            const a = cut + d, b = cut - d;
            if (a < chars.length - 1 && PUNC.indexOf(chars[a - 1]) >= 0) { cut = a; break; }
            if (b > 1 && PUNC.indexOf(chars[b - 1]) >= 0) { cut = b; break; }
          }
        } else cut = -1;
      }
    } catch (e) { cut = -1; }
    this._ccKey = key; this._cc = cut;
    return cut;
  },
  wrapBalanced(text, el) {
    const s = String(text == null ? '' : text);
    if (!el || s.length < 9 || s.indexOf('\n') >= 0) return s;
    const cut = this.cutAt(s, el);
    if (cut <= 0 || cut >= s.length) return s;
    const chars = Array.from(s);
    return chars.slice(0, cut).join('').replace(/\s+$/, '') + '\n' + chars.slice(cut).join('').replace(/^\s+/, '');
  },

  /* 逐字版式：像 KTV，唱到哪亮到哪。
     有 words 用逐字时间；没有就按行进度把整行均分到每个字（和观众层的兜底一致） */
  paintCur(line, t) {
    const el = document.getElementById('svCur');
    if (!el) return;
    const st = this.stageStyle();
    const animOn = KAnim.ok() && KAnim.on();
    /* 版式进 key：同一行在「逐字」与「逐字叠加」下结构不同，必须重建；渲染引擎也进 key */
    const key = st + '|' + (animOn ? 'A' : 'P') + '|' + (line ? 'L' + line.t + '|' + line.text : 'N');
    if (!this._kOn || this._kKey !== key) {
      this._kOn = true; this._kKey = key;
      el.textContent = '';
      const wantDim = !line;
      if (el.classList.contains('dim') !== wantDim) el.classList.toggle('dim', wantDim);
      this._kChars = null; this._kp = []; this._ka = null; this._hiEls = [];
      if (!line) { el.textContent = LINES.length ? '…' : '—'; return; }
      /* a/b/c/d 叠加逐字时仍要均衡断两行：断点插 <br>，逐字单元照样按时间点亮 */
      const cut = st === 'k' ? -1 : this.cutAt(line.text, el);
      const frag = document.createDocumentFragment();
      const chars = [];
      Array.from(line.text).forEach((ch, i) => {
        if (i === cut) frag.appendChild(document.createElement('br'));
        const sp = document.createElement('span');
        sp.className = 'kch';
        const txt = ch === ' ' ? '\u00A0' : ch;
        if (animOn) {
          /* 动画引擎：底字 + 高亮字两层，高亮层由 WAAPI clip-path 推进 */
          const lo = document.createElement('span'); lo.className = 'k-lo'; lo.textContent = txt;
          const hi = document.createElement('span'); hi.className = 'k-hi'; hi.textContent = txt;
          sp.appendChild(lo); sp.appendChild(hi);
          this._hiEls.push(hi);
        } else {
          sp.style.setProperty('--p', '0%');
          sp.textContent = txt;
        }
        frag.appendChild(sp);
        chars.push(sp);
      });
      el.appendChild(frag);
      this._kChars = chars;
    }
    if (!line || !this._kChars) return;
    const chars = this._kChars;
    const n = chars.length;
    if (animOn && this._hiEls && this._hiEls.length === n) {
      if (!this._ka) {
        this._ka = KAnim.build(this._hiEls, line, n);
        this._kaSt = { run: null, sig: null };
      }
      KAnim.sync(this._ka, t, !!this.snap.running, this._kaSt);
      return;
    }
    const ws = line.words;
    if (!ws || !ws.length) {
      const p = Math.min(1, Math.max(0, (t - line.t) / Math.max(0.1, line.dur || 2.5)));
      for (let c = 0; c < n; c++) this.kpSet(chars, c, Math.min(1, Math.max(0, p * n - c)));
    } else {
      for (let c = 0; c < n; c++) {
        this.kpSet(chars, c, Renderer.wordProgress(ws[c], t, line.t));
      }
    }
  },

  /* 每字的填充进度只写变化的那几个，60fps 下别整行重排；0.5% 一档，肉眼无差 */
  kpSet(chars, c, p) {
    const v = (Math.round(p * 200) / 2).toFixed(1) + '%';
    if (this._kp[c] === v) return;
    this._kp[c] = v;
    chars[c].style.setProperty('--p', v);
  },

  async enterFs() {
    if (FS.isNative()) { await FS.exit(); return; }
    const ok = await FS.enter();
    if (ok) return;
    const filled = FS.fill();
    this.hint(filled
      ? '已铺满当前屏幕。要隐藏标题栏的真全屏：macOS 按 ⌃⌘F，Windows 按 F11'
      : '此浏览器不允许脚本全屏：请按 ⌃⌘F（macOS）/ F11');
  },

  hint(text) {
    const el = document.getElementById('svHint');
    if (!el) return;
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(this._hintT);
    this._hintT = setTimeout(() => el.classList.remove('on'), 5200);
  }
};

/* 控制台要能隔着窗口调用这个能力：顶层 const 不会挂到 window 上，必须显式暴露 */
window.LyricOut = {
  fullscreen: () => OutApp.enterFullscreen('auto'),
  fill: () => { const ok = FS.fill(); document.body.classList.toggle('fs-fill', ok); return ok; },
  isFullscreen: () => FS.isNative(),
  showHint: (t) => OutApp.showFsHint(t)
};
