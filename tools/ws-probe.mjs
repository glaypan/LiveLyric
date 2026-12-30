// 连上桌面版的 WS 时间码广播，验证握手/帧格式/内容
const url = process.argv[2] || 'ws://127.0.0.1:17322';
const ws = new WebSocket(url);
let n = 0;
const got = [];
ws.onopen = () => console.log('open', url);
ws.onmessage = (e) => {
  n++;
  if (got.length < 3) got.push(e.data);
  if (n >= 12) {
    console.log('messages:', n);
    console.log('sample:', got.join(' | '));
    const ok = got.every((s) => {
      try {
        const d = JSON.parse(s);
        return typeof d.song === 'number' && typeof d.playing === 'boolean';
      } catch {
        return false;
      }
    });
    console.log(ok ? 'PASS ws 时间码格式正确' : 'FAIL ws 内容不符');
    ws.close();
    process.exit(ok ? 0 : 1);
  }
};
ws.onerror = (e) => {
  console.log('FAIL ws 连接失败', e.message || '');
  process.exit(1);
};
setTimeout(() => {
  console.log(`FAIL 3s 内只收到 ${n} 条`);
  process.exit(1);
}, 3000);
