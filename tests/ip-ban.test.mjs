// IP 永久封鎖整合測試：第 6 次密碼錯誤後，該 IP 的 HTTP 與 Socket.IO
// handshake 都被靜默切斷（不回狀態碼、不回訊息、不再服務），別的 IP 不受影響。
// 密碼一律由 process.env.TEST_PASSWORD 注入；本檔不含任何密碼明文。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'dist', 'server', 'server', 'index.js');
const WRONG = `wrong-${randomInt(1e9)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startServer() {
  const port = 41000 + randomInt(0, 300);
  const base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(port),
      JWT_SECRET: 'ip_ban_test_secret_32chars_minimum',
      TEST_PASSWORD: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  proc.stderr.on('data', (d) => { err += String(d); });
  for (let i = 0; i < 50; i += 1) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.status === 200) return { proc, base };
    } catch { /* 尚未起來 */ }
    await sleep(100);
  }
  proc.kill('SIGKILL');
  throw new Error(`伺服器未啟動：${err}`);
}

function postLogin(base, ip, password, nickname) {
  return fetch(`${base}/api/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': ip,
      'X-Forwarded-For': ip,
    },
    body: JSON.stringify({ password, nickname }),
    signal: AbortSignal.timeout(3000),
  }).then((r) => r.status).catch(() => 0);
}

function trySocket(base, ip) {
  return new Promise((resolve) => {
    const s = io(base, {
      transports: ['polling'],
      extraHeaders: { 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
      reconnection: false, forceNew: true, timeout: 2500,
    });
    let connected = false;
    s.on('connect', () => { connected = true; });
    s.on('connect_error', () => { /* 伺服器不回訊息，這是用戶端自己的逾時描述 */ });
    setTimeout(() => { s.close(); resolve(connected); }, 2600);
  });
}

test('IP ban：密碼錯誤第 6 次即靜默永久封鎖 HTTP 與 Socket.IO，其他 IP 正常', async () => {
  const { proc, base } = await startServer();
  const bannedIp = '198.51.100.222';
  const freshIp = '198.51.100.223';
  try {
    const statuses = [];
    for (let i = 0; i < 6; i += 1) {
      statuses.push(await postLogin(base, bannedIp, WRONG, `P${i}`));
    }
    assert.deepEqual(statuses, [401, 401, 401, 401, 401, 0],
      '前 5 次錯誤 401，第 6 次連線直接被切斷（status=0，非 429）');

    const healthBanned = await postLogin(base, bannedIp, WRONG, 'X').catch(() => 0);
    assert.equal(healthBanned, 0, '封鎖後 /api/login 不再服務該 IP');
    const health = await fetch(`${base}/api/health`, {
      headers: { 'CF-Connecting-IP': bannedIp, 'X-Forwarded-For': bannedIp },
      signal: AbortSignal.timeout(3000),
    }).then((r) => r.status).catch(() => 0);
    assert.equal(health, 0, '封鎖後連 /api/health 都不再服務該 IP');

    assert.equal(await trySocket(base, bannedIp), false, '被封 IP 的 Socket.IO handshake 不得建立連線');
    assert.equal(await trySocket(base, freshIp), true, '其他 IP 的 Socket.IO 連線應正常');

    const freshLogin = await postLogin(base, freshIp, WRONG, 'Fresh');
    assert.equal(freshLogin, 401, '其他 IP 仍可正常收到 401，不受影響');
  } finally {
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});
