// 连接已运行的无头 Chrome(端口 9344), 打开自测页并读取结果
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 9344;
const URL = 'http://127.0.0.1:5199/webgpu-selftest.html';

const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(URL)}`, { method: 'PUT' })).json();
if (!target.webSocketDebuggerUrl) throw new Error('拿不到调试 ws: ' + JSON.stringify(target));

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws 连接失败')); });

let id = 0;
const pending = new Map();
const consoleMsgs = [];
const exceptions = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  } else if (msg.method === 'Runtime.consoleAPICalled') {
    consoleMsgs.push(msg.params.args.map((a) => a.value ?? a.description ?? a.type).join(' '));
  } else if (msg.method === 'Runtime.exceptionThrown') {
    exceptions.push(msg.params.exceptionDetails.text + ' ' + (msg.params.exceptionDetails.exception?.description ?? ''));
  }
};
const send = (method, params = {}) => new Promise((res) => {
  const myId = ++id;
  pending.set(myId, res);
  ws.send(JSON.stringify({ id: myId, method, params }));
});

await send('Runtime.enable');
await send('Page.enable');
// /json/new 已在目标 URL 打开; 显式再导航一次并等待 load
await send('Page.navigate', { url: URL });
await sleep(1500);

const deadline = Date.now() + 40000;
let text = 'PENDING';
while (Date.now() < deadline) {
  const r = await send('Runtime.evaluate', {
    expression: 'document.getElementById("result")?.textContent ?? "NO_ELEMENT"',
    returnByValue: true,
  });
  text = r.result?.result?.value ?? 'EVAL_ERROR';
  if (text !== 'PENDING' && text !== 'NO_ELEMENT') break;
  await sleep(500);
}

console.log('=== RESULT ===');
console.log(text);
if (consoleMsgs.length) console.log('=== CONSOLE ===\n' + consoleMsgs.join('\n'));
if (exceptions.length) console.log('=== EXCEPTIONS ===\n' + exceptions.join('\n'));
ws.close();
