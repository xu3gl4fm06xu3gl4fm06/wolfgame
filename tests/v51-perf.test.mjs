// V51 效能：靜態資產 brotli/gzip、join 不重複送全量 state、計時器清理不漏。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'dist', 'server', 'server', 'index.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let portSeq = 0;

async function startServer(prod) {
  const port = 48100 + (portSeq += 7) + Math.floor(Math.random() * 5);
  const base = `http://127.0.0.1:${port}`;
  const pw = 'v51-perf-pw';
  const proc = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: prod ? 'production' : 'development',
      PORT: String(port),
      JWT_SECRET: 'v51_perf_secret_at_least_32_chars_ok',
      ROOM_PASSWORD_SHA256: crypto.createHash('sha256').update(pw).digest('hex'),
      BAN_STORE: 'file',
      BAN_FILE: path.join(os.tmpdir(), `wolf-ban-v51-${process.pid}-${port}.json`),
      IDLE_RESET_MS: '600000',
      WAITING_SEAT_TTL_MS: '600000',
      GEMINI_API_KEY_1: '',
      GEMINI_API_KEY_2: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 80; i += 1) {
    try { const r = await fetch(`${base}/api/health`); if (r.ok) return { proc, base, pw }; } catch { /* 未起來 */ }
    await sleep(100);
  }
  proc.kill('SIGKILL');
  throw new Error('伺服器未啟動');
}

const rawGet = (url, headers = {}) => new Promise((res, rej) => {
  http.get(url, { headers }, (r) => {
    const chunks = [];
    r.on('data', (d) => chunks.push(d));
    r.on('end', () => res({ status: r.statusCode, headers: r.headers, buf: Buffer.concat(chunks) }));
  }).on('error', rej);
});

test('production 靜態 JS/CSS 走 brotli/gzip 且內容可還原，音檔 Range 不受影響', async () => {
  const { proc, base } = await startServer(true);
  try {
    const idx = await rawGet(`${base}/`, { 'Accept-Encoding': 'gzip, br' });
    assert.equal(idx.status, 200);
    const html = idx.headers['content-encoding'] === 'br'
      ? zlib.brotliDecompressSync(idx.buf).toString()
      : idx.buf.toString();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
    assert.ok(assets.length >= 2, 'index 應引用 JS 與 CSS');
    for (const a of assets) {
      const raw = await rawGet(base + a, { 'Accept-Encoding': 'identity' });
      const br = await rawGet(base + a, { 'Accept-Encoding': 'gzip, br' });
      assert.equal(br.headers['content-encoding'], 'br', `${a} 應 brotli`);
      assert.ok(br.buf.length < raw.buf.length * 0.45, `${a} 壓縮後應小於原始 45%`);
      assert.deepEqual(zlib.brotliDecompressSync(br.buf), raw.buf, `${a} 解壓應與原始一致`);
      assert.match(String(br.headers['cache-control']), /immutable/);
      const gz = await rawGet(base + a, { 'Accept-Encoding': 'gzip' });
      assert.equal(gz.headers['content-encoding'], 'gzip');
      assert.deepEqual(zlib.gunzipSync(gz.buf), raw.buf);
      // ETag 條件請求
      const cond = await rawGet(base + a, { 'Accept-Encoding': 'br', 'If-None-Match': br.headers.etag });
      assert.equal(cond.status, 304);
    }
    const bgm = await rawGet(`${base}/audio/bgm-hub-xmas.mp3`, { Range: 'bytes=0-1023', 'Accept-Encoding': 'br' });
    assert.equal(bgm.status, 206, 'BGM Range 串流不可被壓縮中介層攔截');
    assert.equal(bgm.buf.length, 1024);
    assert.equal(bgm.headers['content-encoding'], undefined);
  } finally { proc.kill('SIGKILL'); }
});

test('join 只收到一份全量 state（不重複單點+broadcast）', async () => {
  const { proc, base, pw } = await startServer(false);
  const sockets = [];
  try {
    let total = 0;
    let patches = 0;
    for (let i = 0; i < 3; i += 1) {
      const ip = `198.51.102.${20 + i}`;
      const r = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
        body: JSON.stringify({ password: pw, nickname: `效能測${i}` }),
      });
      assert.equal(r.status, 200);
      const cookie = String(r.headers.getSetCookie()[0]).split(';')[0];
      const s = io(base, {
        transports: ['polling'],
        extraHeaders: { Cookie: cookie, 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
        reconnection: false,
      });
      sockets.push(s);
      s.on('state_update', () => { total += 1; });
      s.on('state_patch', () => { patches += 1; });
      await new Promise((res, rej) => {
        const to = setTimeout(() => rej(new Error('join timeout')), 8000);
        s.on('connect', () => s.emit('join', {}));
        s.on('joined', () => setTimeout(() => { clearTimeout(to); res(); }, 250));
      });
    }
    // AY：3 人依序加入，新加入者各 1 份全量（3 份），既有者收欄位 patch（0+1+2=3 份）；
    // 舊版全量共 6 份、更舊版每人多一份單點 = 9 份。
    assert.equal(total, 3, `全量 state_update 應為 3 份，實際 ${total}`);
    assert.equal(patches, 3, `state_patch 應為 3 份，實際 ${patches}`);
  } finally {
    for (const s of sockets) s.disconnect();
    proc.kill('SIGKILL');
  }
});

test('clearAllTimers 一併清 AI／持麥寬限計時器，BGM 切換釋放舊音檔', () => {
  const index = fs.readFileSync(path.join(ROOT, 'server', 'index.ts'), 'utf8');
  const body = index.match(/function clearAllTimers\(\)[\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(body, /clearAiTimers\(\)/, '關房/重置必須清 AI 計時器');
  assert.match(body, /speakerGraceTimers\.clear\(\)/);
  assert.match(body, /smallDiscussAi\.clear\(\)/);
  const bgm = fs.readFileSync(path.join(ROOT, 'src', 'bgm.ts'), 'utf8');
  assert.match(bgm, /removeAttribute\('src'\)/, '切換曲目應釋放舊音檔下載');
  const games = fs.readFileSync(path.join(ROOT, 'server', 'games.ts'), 'utf8');
  assert.match(games, /resetAll\(\)[\s\S]*?lastChatAt\.clear\(\)/);
});
