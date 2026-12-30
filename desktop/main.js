// LiveLyric 桌面版主进程
// 职责：起页面服务、起音频引擎、把引擎的位置用 WebSocket 广播出去（现有歌词页当作 WS 时间码源就能跟上）
const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const isWin = process.platform === 'win32';
const APP_DIR = __dirname;
const ROOT = path.join(APP_DIR, '..');

function firstExisting(list) {
  for (const p of list) if (p && fs.existsSync(p)) return p;
  return null;
}

function engineBin() {
  const name = isWin ? 'llengine.exe' : 'llengine';
  return firstExisting([
    path.join(process.resourcesPath || '', 'engine', name),
    path.join(ROOT, 'engine', 'target', 'release', name),
    path.join(ROOT, 'engine', 'target', 'debug', name),
  ]);
}

function serverScript() {
  return firstExisting([
    path.join(process.resourcesPath || '', 'LiveLyricServer.js'),
    path.join(ROOT, 'LiveLyricServer.js'),
  ]);
}

/* ---------------- 引擎进程 ---------------- */

class EngineLink {
  constructor() {
    this.proc = null;
    this.buf = '';
    this.pos = 0;
    this.playing = false;
    this.state = null;
    this.devices = [];
    this.onTick = null;
    this.onState = null;
    this.onLog = null;
    this.pending = [];
    this.devWaiters = [];
  }

  alive() {
    return !!this.proc && this.proc.exitCode === null && !this.proc.killed;
  }

  start(bin) {
    if (!bin) {
      this.onLog && this.onLog({ level: 'err', msg: '找不到音频引擎 llengine，先跑 build' });
      return false;
    }
    this.proc = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    /* spawn 失败（文件不存/无权限）走 'error' 事件，不监听就是主进程未捕获异常直接崩 */
    this.proc.on('error', (e) => {
      this.onLog && this.onLog({ level: 'err', msg: `音频引擎启动失败：${e.message}` });
      this.proc = null;
    });
    /* 引擎异常退出后往 stdin 写会 EPIPE，同样必须以 error 事件接住 */
    this.proc.stdin.on('error', () => {});
    this.proc.stdout.on('data', (d) => this._feed(d.toString('utf8')));
    this.proc.stderr.on('data', (d) => {
      const s = d.toString('utf8').trim();
      if (s) this.onLog && this.onLog({ level: 'err', msg: s });
    });
    this.proc.on('exit', (code) => {
      this.proc = null;
      this.playing = false;
      this.onLog && this.onLog({ level: 'err', msg: `音频引擎退出（code=${code}）` });
    });
    return true;
  }

  _feed(s) {
    this.buf += s;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let v;
      try {
        v = JSON.parse(line);
      } catch {
        continue;
      }
      if (v.ev === 'tick') {
        this.pos = v.pos;
        this.playing = v.playing;
        this.onTick && this.onTick(v);
      } else if (v.ev === 'state') {
        this.state = v;
        this.onState && this.onState(v);
      } else if (v.ev === 'devices') {
        this.devices = v.list;
        /* 等设备表的调用方：收到事件就放行，不再靠固定 sleep 猜时间（ASIO 枚举比 250ms 慢） */
        const ws = this.devWaiters.splice(0);
        for (const fn of ws) fn(this.devices);
      } else if (v.ev === 'stream_err' || v.ev === 'ended') {
        this.onLog && this.onLog({ level: 'info', msg: JSON.stringify(v) });
      }
    }
  }

  send(o) {
    if (!this.alive()) return false;
    try {
      this.proc.stdin.write(JSON.stringify(o) + '\n');
      return true;
    } catch {
      return false;
    }
  }

  /* 发 devices 并等引擎真的回 devices 事件；超时返回上次缓存 */
  requestDevices(timeoutMs = 1500) {
    return new Promise((resolve) => {
      if (!this.alive()) { resolve(this.devices); return; }
      let done = false;
      const t = setTimeout(() => {
        if (done) return;
        done = true;
        this.devWaiters = this.devWaiters.filter((f) => f !== onList);
        resolve(this.devices);
      }, timeoutMs);
      const onList = (list) => {
        if (done) return;
        done = true;
        clearTimeout(t);
        resolve(list);
      };
      this.devWaiters.push(onList);
      if (!this.send({ cmd: 'devices' })) {
        clearTimeout(t);
        this.devWaiters = this.devWaiters.filter((f) => f !== onList);
        resolve(this.devices);
      }
    });
  }

  stop() {
    if (this.proc) {
      try {
        this.send({ cmd: 'quit' });
      } catch {}
      setTimeout(() => {
        try {
          this.proc.kill();
        } catch {}
      }, 300);
    }
  }
}

/* ---------------- 极简 WebSocket 服务（只发不收） ---------------- */

function startWsServer(wantPort, getPayload) {
  const clients = new Set();
  const server = http.createServer((req, res) => {
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }
    const accept = crypto
      .createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    socket.setNoDelay(true);
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    socket.on('error', () => clients.delete(socket));
    socket.on('data', () => {});
  });

  function frame(str) {
    const b = Buffer.from(str, 'utf8');
    if (b.length < 126) return Buffer.concat([Buffer.from([0x81, b.length]), b]);
    const h = Buffer.alloc(4);
    h[0] = 0x81;
    h[1] = 126;
    h.writeUInt16BE(b.length, 2);
    return Buffer.concat([h, b]);
  }

  return new Promise((resolve) => {
    const tryListen = (port, left) => {
      server.once('error', (e) => {
        if (e.code === 'EADDRINUSE' && left > 0) tryListen(port + 1, left - 1);
        else resolve(null);
      });
      server.listen(port, '127.0.0.1', () => {
        const timer = setInterval(() => {
          if (!clients.size) return;
          const msg = frame(JSON.stringify(getPayload()));
          for (const s of clients) {
            try {
              s.write(msg);
            } catch {
              clients.delete(s);
            }
          }
        }, 33);
        resolve({
          port,
          clients,
          close() {
            clearInterval(timer);
            try {
              server.close();
            } catch {}
          },
        });
      });
    };
    tryListen(wantPort, 20);
  });
}

/* ---------------- 页面服务 ---------------- */

function probe(url, timeout = 600) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout }, (res) => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function startPageServer(script) {
  // 已有一个在跑就复用
  if (!script) return Promise.resolve({ port: 17321, reused: false, child: null });
  const ports = [17321, 17331, 17341];
  return (async () => {
    for (const p of ports) {
      if (await probe(`http://127.0.0.1:${p}/health`)) return { port: p, reused: true, child: null };
    }
    const port = ports[0];
    const child = spawn(process.execPath, [script, '--port', String(port), '--no-open'], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    child.stdout.on('data', () => {});
    child.stderr.on('data', (d) => console.error('[server]', d.toString()));
    child.on('error', (e) => console.error('[server] 启动失败', e.message));
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 200));
      if (await probe(`http://127.0.0.1:${port}/health`)) return { port, reused: false, child };
    }
    return { port, reused: false, child };
  })();
}

/* ---------------- 应用 ---------------- */

const engine = new EngineLink();
let mainWin = null;
let mixWin = null;
let ws = null;
let pageInfo = null;

function createMainWindow(port) {
  mainWin = new BrowserWindow({
    width: 1440,
    height: 900,
    backgroundColor: '#0B0D10',
    title: 'LiveLyric Desktop',
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  mainWin.loadURL(`http://127.0.0.1:${port}/?r=${Date.now()}`);
  mainWin.on('closed', () => {
    mainWin = null;
  });
}

function createMixer() {
  if (mixWin) {
    mixWin.focus();
    return;
  }
  mixWin = new BrowserWindow({
    width: 1180,
    height: 720,
    minWidth: 900,
    minHeight: 520,
    backgroundColor: '#0E1114',
    title: 'Program 调音台',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(APP_DIR, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mixWin.setMenuBarVisibility(false);
  mixWin.loadFile(path.join(APP_DIR, 'mixer', 'index.html'));
  mixWin.on('closed', () => {
    mixWin = null;
  });
}

Menu.setApplicationMenu(null);

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
/* 自动化验收（tools/e2e-desktop.mjs）时窗口常被别的窗口挡住，Chromium 判定 occluded 后停帧，
   CDP 的 Page.captureScreenshot 会一直等帧而挂死。只在 LL_SHOT=1 时关掉后台节流，平时保持省电行为。 */
if (process.env.LL_SHOT === '1') {
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
}

app.whenReady().then(async () => {
  const script = serverScript();
  pageInfo = await startPageServer(script);

  engine.onTick = (t) => {
    if (mixWin && !mixWin.isDestroyed()) mixWin.webContents.send('eng:tick', t);
  };
  engine.onState = (s) => {
    if (mixWin && !mixWin.isDestroyed()) mixWin.webContents.send('eng:state', s);
  };
  engine.onLog = (l) => {
    if (mixWin && !mixWin.isDestroyed()) mixWin.webContents.send('eng:log', l);
    console.log('[engine]', l.level, l.msg);
  };
  engine.start(engineBin());
  setTimeout(() => engine.send({ cmd: 'devices' }), 400);

  ws = await startWsServer(17322, () => ({
    song: Math.round(engine.pos * 1000) / 1000,
    playing: engine.playing,
  }));
  if (ws) console.log(`[ws] 时间码广播 ws://127.0.0.1:${ws.port}`);

  setInterval(() => engine.send({ cmd: 'state' }), 100);

  createMainWindow(pageInfo.port);
  createMixer();

  app.on('activate', () => {
    if (!mainWin) createMainWindow(pageInfo.port);
  });
});

app.on('window-all-closed', () => {
  engine.stop();
  if (ws) ws.close();
  if (pageInfo && pageInfo.child) {
    try {
      pageInfo.child.kill();
    } catch {}
  }
  app.quit();
});

/* ---------------- IPC ---------------- */

ipcMain.handle('env', () => ({
  platform: process.platform,
  engineAlive: engine.alive(),
  engineBin: engineBin(),
  pagePort: pageInfo ? pageInfo.port : 0,
  wsPort: ws ? ws.port : 0,
}));

ipcMain.handle('eng:devices', () => engine.requestDevices());

ipcMain.handle('eng:cmd', (_e, o) => {
  engine.send(o);
  return true;
});

ipcMain.handle('eng:state', () => engine.state);

ipcMain.handle('eng:pickFiles', async () => {
  const r = await dialog.showOpenDialog({
    title: '选择音轨文件',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: '音频', extensions: ['wav', 'aiff', 'aif', 'flac', 'mp3', 'm4a', 'aac'] }],
  });
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('eng:openMixer', () => createMixer());
