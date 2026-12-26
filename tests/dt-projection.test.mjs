// DT 小遊戲 state 投影收斂：非入座者（hub／狼人殺／另一款小遊戲／離座／
// 被踢／關房後）不收 uc_state/mp_state 與 patch/message；入座第一份全量；
// request_state 只校準本人有座位的那款；重進拿新全量不套舊 base。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyStatePatch } from './state-patch-helper.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'dist', 'server', 'server', 'index.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startServer() {
  const port = 49300 + Math.floor(Math.random() * 300);
  const base = `http://127.0.0.1:${port}`;
  const pw = 'dt-proj-pw';
  const proc = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: {
      ...process.env, NODE_ENV: 'development', PORT: String(port),
      JWT_SECRET: 'dt-test-secret',
      ROOM_PASSWORD_SHA256: crypto.createHash('sha256').update(pw).digest('hex'),
      BAN_STORE: 'file',
      BAN_FILE: path.join(os.tmpdir(), `wolf-ban-dt-${process.pid}-${port}.json`),
      IDLE_RESET_MS: '600000', WAITING_SEAT_TTL_MS: '600000',
      GEMINI_API_KEY_1: '', GEMINI_API_KEY_2: '',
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

async function joinPlayer(base, pw, nick, ip) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    body: JSON.stringify({ password: pw, nickname: nick }),
  });
  assert.equal(r.status, 200);
  const cookie = String(r.headers.getSetCookie()[0]).split(';')[0];
  const s = io(base, {
    transports: ['polling'],
    extraHeaders: { Cookie: cookie, 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    reconnection: false, forceNew: true,
  });
  const st = {
    s, uc: null, mp: null, joined: null,
    counts: { uc_state: 0, uc_state_patch: 0, uc_message: 0, mp_state: 0, mp_state_patch: 0, mp_message: 0 },
    miniKicked: [], miniClosed: [],
  };
  s.on('joined', (p) => { st.joined = p; });
  s.on('uc_state', (p) => { st.counts.uc_state += 1; st.uc = p; });
  s.on('mp_state', (p) => { st.counts.mp_state += 1; st.mp = p; });
  s.on('uc_state_patch', (p) => { st.counts.uc_state_patch += 1; st.uc = applyStatePatch(st.uc, p, 120); });
  s.on('mp_state_patch', (p) => { st.counts.mp_state_patch += 1; st.mp = applyStatePatch(st.mp, p, 160); });
  s.on('uc_message', () => { st.counts.uc_message += 1; });
  s.on('mp_message', () => { st.counts.mp_message += 1; });
  s.on('mini_kicked', (p) => st.miniKicked.push(p));
  s.on('mini_closed', (p) => st.miniClosed.push(p));
  await new Promise((res, rej) => {
    const to = setTimeout(() => rej(new Error('join timeout')), 8000);
    s.on('connect', () => s.emit('join', {}));
    s.on('joined', () => setTimeout(() => { clearTimeout(to); res(); }, 300));
  });
  return st;
}

const ack = (st, ev, payload) => new Promise((res) => {
  if (payload === undefined) st.s.emit(ev, res); else st.s.emit(ev, payload, res);
});
const miniTotal = (st) => Object.values(st.counts).reduce((a, b) => a + b, 0);

test('非入座者不收 uc/mp state；入座全量；離座/被踢/關房後停送；重進新全量', async () => {
  const { proc, base, pw } = await startServer();
  const sts = [];
  try {
    const a = await joinPlayer(base, pw, '投影甲', '198.51.107.1'); sts.push(a);
    const b = await joinPlayer(base, pw, '投影乙', '198.51.107.2'); sts.push(b);
    const c = await joinPlayer(base, pw, '投影丙', '198.51.107.3'); sts.push(c);
    await sleep(300);
    // join 當下三人皆未入座：不送任何小遊戲 state，joined 明示無座位。
    for (const st of [a, b, c]) {
      assert.equal(miniTotal(st), 0, '未入座 join 不應收 uc/mp state');
      assert.deepEqual(st.joined.miniSeats, { undercover: false, monopoly: false });
    }
    // request_state 也不能把小遊戲全量要出來。
    c.s.emit('request_state');
    await sleep(400);
    assert.equal(miniTotal(c), 0, '未入座 request_state 不應回 uc/mp state');

    // 甲乙進臥底：入座者收全量，丙（hub）什麼都收不到。
    assert.equal((await ack(a, 'uc_enter')).ok, true);
    assert.equal((await ack(b, 'uc_enter')).ok, true);
    await sleep(400);
    assert.ok(a.uc && b.uc, '入座者應收到 uc_state');
    assert.equal(b.counts.uc_state, 1, '入座第一份應為全量');
    assert.equal(a.counts.mp_state + b.counts.mp_state, 0, '臥底入座者不應收 mp state');
    assert.equal(miniTotal(c), 0, 'hub 的丙不應收 uc/mp state');

    // 房內聊天/ready/開局：丙仍收不到任何 uc 事件。
    a.s.emit('uc_chat', { text: '房內秘密聊天' });
    a.s.emit('uc_ready', { ready: true });
    b.s.emit('uc_ready', { ready: true });
    await sleep(400);
    const host = a.uc.seats.find((x) => x.isHost)?.playerId === a.uc.selfId ? a : b;
    assert.equal((await ack(host, 'uc_fill_ai')).ok, true);
    await sleep(300);
    assert.equal((await ack(host, 'uc_start')).ok, true);
    await sleep(600);
    assert.equal(a.uc.phase, 'DESCRIBE');
    assert.ok(a.uc.myWord && b.uc.myWord, '入座者看得到自己的詞');
    assert.equal(miniTotal(c), 0, '臥底對局中 hub 的丙不應收 uc/mp state');
    c.s.emit('request_state');
    await sleep(400);
    assert.equal(miniTotal(c), 0, '對局中未入座 request_state 仍不應回 uc state');

    // 丙進大富翁：只收 mp，甲乙（臥底對局中）不收 mp。
    assert.equal((await ack(c, 'mp_enter')).ok, true);
    await sleep(400);
    assert.ok(c.mp, '大富翁入座者應收到 mp_state');
    assert.equal(c.counts.uc_state + c.counts.uc_state_patch + c.counts.uc_message, 0,
      '大富翁入座者不應收 uc state');
    assert.equal(a.counts.mp_state + a.counts.mp_state_patch + a.counts.mp_message, 0,
      '臥底入座者不應收 mp state');

    // 丙離開大富翁後：丁進大富翁聊天/ready，丙不再收 mp 事件；
    // 丙重進拿新全量（含丁與歷史），不是舊 base patch。
    assert.equal((await ack(c, 'mp_leave')).ok, true);
    await sleep(300);
    const cAfterLeave = { ...c.counts };
    const d = await joinPlayer(base, pw, '投影丁', '198.51.107.4'); sts.push(d);
    assert.equal((await ack(d, 'mp_enter')).ok, true);
    await sleep(300);
    d.s.emit('mp_chat', { text: '離座後不該看到' });
    d.s.emit('mp_ready', { ready: true });
    await sleep(500);
    assert.deepEqual(c.counts, cAfterLeave, '離座後不應再收 mp state/patch/message');
    const cFullBefore = c.counts.mp_state;
    assert.equal((await ack(c, 'mp_enter')).ok, true);
    await sleep(400);
    assert.equal(c.counts.mp_state, cFullBefore + 1, '重進大富翁應收新全量');
    assert.equal(c.mp.seats.length, 2, '重進全量應含現有座位');
    assert.ok(c.mp.messages.some((m) => m.text === '離座後不該看到'), '重進全量帶歷史訊息');

    // 被踢：主持人踢掉另一人，被踢者只收 mini_kicked，之後房內動靜不再送。
    const mpHost = c.mp.seats.find((x) => x.isHost)?.playerId === c.mp.selfId ? c : d;
    const kicked = mpHost === c ? d : c;
    const kickedId = kicked.mp.selfId;
    assert.equal((await ack(mpHost, 'mp_kick', { playerId: kickedId })).ok, true);
    await sleep(400);
    assert.equal(kicked.miniKicked.length, 1, '被踢者應收 mini_kicked');
    const kickedCounts = { ...kicked.counts };
    mpHost.s.emit('mp_chat', { text: '踢人後房內話' });
    mpHost.s.emit('mp_ready', { ready: true });
    await sleep(500);
    assert.deepEqual(kicked.counts, kickedCounts, '被踢後不應再收 mp state/patch/message');
    kicked.s.emit('request_state');
    await sleep(400);
    assert.deepEqual(kicked.counts, kickedCounts, '被踢後 request_state 不應回 mp state');

    // 關房：房內人收 mini_closed，之後不再收 mp state；重進是全新房全量。
    assert.equal((await ack(mpHost, 'mp_close')).ok, true);
    await sleep(400);
    assert.equal(mpHost.miniClosed.length, 1, '關房應收 mini_closed');
    const hostCounts = { ...mpHost.counts };
    mpHost.s.emit('request_state');
    await sleep(400);
    assert.deepEqual(mpHost.counts, hostCounts, '關房後 request_state 不應回 mp state');
    assert.equal((await ack(mpHost, 'mp_enter')).ok, true);
    await sleep(400);
    assert.equal(mpHost.counts.mp_state, hostCounts.mp_state + 1, '關房後重進應收新全量');
    assert.equal(mpHost.mp.seats.length, 1, '新房只有自己');
    assert.ok(!mpHost.mp.messages.some((m) => m.text === '踢人後房內話'), '新房不帶舊房訊息');
  } finally {
    for (const st of sts) st.s.disconnect();
    proc.kill('SIGKILL');
  }
});
