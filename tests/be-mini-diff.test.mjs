// BE 小遊戲欄位級 diff：uc/mp 入座後 ready/開局只送 uc_state_patch/mp_state_patch
// （變動欄位＋messages drop/append），合併結果與 request_state 全量校準逐欄相等；
// DT：未入座 join 不送小遊戲 state，入座/重連（有座位）第一份全量；
// 聊天增量不重送；無變動 broadcast 不送；關房後非入座不再送。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyStatePatch } from './state-patch-helper.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'dist', 'server', 'server', 'index.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bytes = (o) => Buffer.byteLength(JSON.stringify(o));

async function startServer() {
  const port = 49000 + Math.floor(Math.random() * 300);
  const base = `http://127.0.0.1:${port}`;
  const pw = 'be-diff-pw';
  const proc = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: {
      ...process.env, NODE_ENV: 'development', PORT: String(port),
      JWT_SECRET: 'be-test-secret',
      ROOM_PASSWORD_SHA256: crypto.createHash('sha256').update(pw).digest('hex'),
      BAN_STORE: 'file',
      BAN_FILE: path.join(os.tmpdir(), `wolf-ban-be-${process.pid}-${port}.json`),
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
    s, uc: null, mp: null, ucFull: [], mpFull: [], ucPatches: [], mpPatches: [],
  };
  s.on('uc_state', (p) => { st.ucFull.push(p); st.uc = p; });
  s.on('mp_state', (p) => { st.mpFull.push(p); st.mp = p; });
  s.on('uc_state_patch', (p) => { st.ucPatches.push(p); st.uc = applyStatePatch(st.uc, p, 120); });
  s.on('mp_state_patch', (p) => { st.mpPatches.push(p); st.mp = applyStatePatch(st.mp, p, 160); });
  const mergeChat = (key, cap) => (m) => {
    const cur = st[key];
    if (cur && !cur.messages.some((x) => x.id === m.id)) {
      st[key] = { ...cur, messages: [...cur.messages, m].slice(-cap) };
    }
  };
  s.on('uc_message', mergeChat('uc', 120));
  s.on('mp_message', mergeChat('mp', 160));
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

/** request_state 全量校準（狼人殺＋uc＋mp）後，與 patch 合併結果逐欄比對（stateSeq 除外）。 */
async function assertMiniMatchesFull(st, game) {
  const merged = st[game];
  const fulls = game === 'uc' ? st.ucFull : st.mpFull;
  const before = fulls.length;
  st.s.emit('request_state');
  for (let i = 0; i < 40 && fulls.length === before; i += 1) await sleep(50);
  assert.ok(fulls.length > before, 'request_state 應回小遊戲全量');
  const full = fulls.at(-1);
  const strip = ({ stateSeq, ...rest }) => rest;
  assert.deepEqual(strip(merged), strip(full), `${game} patch 合併結果應與全量校準一致`);
  return full;
}

test('uc 入座全量、ready/開局走 patch 且合併等於全量；重連全量校準', async () => {
  const { proc, base, pw } = await startServer();
  const sts = [];
  try {
    const a = await joinPlayer(base, pw, '臥底差分甲', '198.51.105.1'); sts.push(a);
    assert.equal(a.ucFull.length, 0, 'DT：未入座 join 不送 uc state');
    assert.equal(a.mpFull.length, 0, 'DT：未入座 join 不送 mp state');
    const b = await joinPlayer(base, pw, '臥底差分乙', '198.51.105.2'); sts.push(b);
    await sleep(300);

    // 入座：入座者收全量，既有入座者收 patch（seats＋加入公告 append）
    assert.equal((await ack(a, 'uc_enter')).ok, true);
    assert.equal((await ack(b, 'uc_enter')).ok, true);
    await sleep(400);
    assert.equal(b.ucFull.length, 1, '入座第一份必須全量');
    assert.equal(typeof b.uc.stateSeq, 'number');
    assert.equal(b.mpFull.length, 0, 'DT：臥底入座者不收 mp state');
    assert.ok(a.ucPatches.length >= 1, '既有入座者應走 uc_state_patch');
    assert.equal(b.uc.seats.length, 2);
    assert.ok(b.uc.messages.some((m) => m.text.includes('加入大廳')), '加入公告應經 messagesAppend 送達');
    await assertMiniMatchesFull(b, 'uc');

    // 無變動 broadcast 不送給其他入座者：已入座者重複 uc_enter
    // （入座者本人強制全量校準，其他人 online/暱稱未變、無公告）
    const noChange = { full: b.ucFull.length, patches: b.ucPatches.length };
    assert.equal((await ack(a, 'uc_enter')).ok, true);
    await sleep(400);
    assert.equal(b.ucFull.length, noChange.full, '無變動不可送 uc 全量');
    assert.equal(b.ucPatches.length, noChange.patches, '無變動 patch 應省略');

    // 聊天灌量後 ready 切換 patch 應遠小於全量（messages 不重送、不重複）
    for (let i = 0; i < 3; i += 1) {
      a.s.emit('uc_chat', { text: `灌量訊息甲${i}：${'內容'.repeat(40)}` });
      b.s.emit('uc_chat', { text: `灌量訊息乙${i}：${'內容'.repeat(40)}` });
      await sleep(1100); // 小遊戲聊天節流每玩家 1 秒
    }
    await sleep(300);
    const chatCount = b.uc.messages.filter((m) => m.text.startsWith('灌量訊息')).length;
    assert.equal(chatCount, 6, '聊天增量應各到一次');
    const beforeReady = { full: b.ucFull.length, patches: b.ucPatches.length };
    a.s.emit('uc_ready', { ready: true });
    await sleep(400);
    assert.equal(b.ucFull.length, beforeReady.full, 'ready 不可觸發全量');
    assert.equal(b.ucPatches.length, beforeReady.patches + 1, 'ready 應恰送一份 patch');
    const readyPatch = b.ucPatches.at(-1);
    assert.ok(readyPatch.fields.seats, 'patch 應含 seats 欄位');
    assert.equal(readyPatch.messagesAppend, undefined, 'ready patch 不應重送聊天 messages');
    const full = await assertMiniMatchesFull(b, 'uc');
    assert.ok(bytes(readyPatch) < bytes(full) / 3,
      `ready patch ${bytes(readyPatch)}B 應小於全量 ${bytes(full)}B 的 1/3`);

    // 開局：主持人補 AI、乙 ready、開局 → patch 含 phase/myWord 與開局公告 append
    b.s.emit('uc_ready', { ready: true });
    await sleep(300);
    const host = a.uc.seats.find((x) => x.isHost)?.playerId === a.uc.selfId ? a : b;
    const other = host === a ? b : a;
    assert.equal((await ack(host, 'uc_fill_ai')).ok, true);
    await sleep(400);
    const beforeStart = { full: other.ucFull.length, patches: other.ucPatches.length };
    assert.equal((await ack(host, 'uc_start')).ok, true);
    await sleep(600);
    assert.equal(other.uc.phase, 'DESCRIBE', '開局後應進描述階段');
    assert.ok(other.uc.myWord, '自己的詞應經 patch fields 送達');
    assert.equal(other.ucFull.length, beforeStart.full, '開局不可觸發全量');
    assert.ok(other.ucPatches.length > beforeStart.patches, '開局應走 patch');
    assert.ok(other.uc.messages.some((m) => m.text.includes('開局')), '開局公告應經 append 送達');
    await assertMiniMatchesFull(other, 'uc');

    // 重連校準：有臥底座位者重連第一份 uc 全量；無大富翁座位不送 mp
    other.s.disconnect();
    await sleep(400);
    const re = await joinPlayer(base, pw, other === a ? '臥底差分甲' : '臥底差分乙',
      other === a ? '198.51.105.1' : '198.51.105.2');
    sts.push(re);
    await sleep(300);
    assert.ok(re.ucFull.length >= 1, '重連 uc 第一份必須全量');
    assert.equal(re.mpFull.length, 0, 'DT：無大富翁座位重連不送 mp state');
    assert.equal(re.uc.phase, 'DESCRIBE', '重連全量階段應一致');
    await assertMiniMatchesFull(re, 'uc');
  } finally {
    for (const st of sts) st.s.disconnect();
    proc.kill('SIGKILL');
  }
});

test('mp 入座全量、ready/速度/開局走 patch 且合併等於全量；關房後停送、重進新全量', async () => {
  const { proc, base, pw } = await startServer();
  const sts = [];
  try {
    const a = await joinPlayer(base, pw, '大富翁差分甲', '198.51.106.1'); sts.push(a);
    const b = await joinPlayer(base, pw, '大富翁差分乙', '198.51.106.2'); sts.push(b);
    await sleep(300);
    assert.equal((await ack(a, 'mp_enter')).ok, true);
    assert.equal((await ack(b, 'mp_enter')).ok, true);
    await sleep(400);
    assert.equal(b.mpFull.length, 1, '入座第一份必須全量');
    assert.ok(a.mpPatches.length >= 1, '既有入座者應走 mp_state_patch');
    assert.equal(b.mp.seats.length, 2);
    await assertMiniMatchesFull(b, 'mp');

    // 速度設定：patch fields.speed＋公告 append
    const host = a.mp.seats.find((x) => x.isHost)?.playerId === a.mp.selfId ? a : b;
    const other = host === a ? b : a;
    const beforeSpeed = { full: other.mpFull.length, patches: other.mpPatches.length };
    host.s.emit('mp_set_speed', { speed: 'quick' });
    await sleep(400);
    assert.equal(other.mp.speed, 'quick');
    assert.equal(other.mpFull.length, beforeSpeed.full, '速度設定不可觸發全量');
    assert.equal(other.mpPatches.at(-1).fields.speed, 'quick', 'patch 應含 speed 欄位');

    // ready＋開局：phase/players/currentPlayerId 經 patch，公告 append
    a.s.emit('mp_ready', { ready: true });
    b.s.emit('mp_ready', { ready: true });
    await sleep(300);
    const beforeStart = { full: other.mpFull.length, patches: other.mpPatches.length };
    assert.equal((await ack(host, 'mp_start')).ok, true);
    await sleep(600);
    assert.equal(other.mp.phase, 'PLAYING', '開局後應進 PLAYING');
    assert.equal(other.mp.players.length, 2);
    assert.ok(other.mp.currentPlayerId, '目前玩家應經 patch 送達');
    assert.equal(other.mpFull.length, beforeStart.full, '開局不可觸發全量');
    assert.ok(other.mpPatches.length > beforeStart.patches, '開局應走 patch');
    await assertMiniMatchesFull(other, 'mp');

    // 關房（DT）：全員離座，之後不再送 mp state/patch（前端靠 mini_closed
    // 清本地畫面）；request_state 也要不回來。重進才是全新房全量。
    const beforeClose = { full: other.mpFull.length, patches: other.mpPatches.length };
    assert.equal((await ack(host, 'mp_close')).ok, true);
    await sleep(500);
    assert.equal(other.mpFull.length, beforeClose.full, 'DT：關房後非入座不送 mp 全量');
    assert.equal(other.mpPatches.length, beforeClose.patches, 'DT：關房後非入座不送 mp patch');
    other.s.emit('request_state');
    await sleep(400);
    assert.equal(other.mpFull.length, beforeClose.full, 'DT：關房後 request_state 不回 mp 全量');
    assert.equal((await ack(other, 'mp_enter')).ok, true);
    await sleep(400);
    assert.equal(other.mpFull.length, beforeClose.full + 1, '關房後重進應收新全量');
    assert.equal(other.mp.phase, 'WAITING');
    assert.equal(other.mp.seats.length, 1, '新房只有自己');
    assert.ok(!other.mp.messages.some((m) => m.text.includes('開局')), '新房不帶舊房訊息');
  } finally {
    for (const st of sts) st.s.disconnect();
    proc.kill('SIGKILL');
  }
});

test('前端小遊戲 patch 合併與 base 不符校準接線（靜態檢查）', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src', 'App.tsx'), 'utf8');
  assert.match(app, /onUcStatePatch/);
  assert.match(app, /onMpStatePatch/);
  assert.match(app, /patch\.base !== ucSeqRef\.current/);
  assert.match(app, /patch\.base !== mpSeqRef\.current/);
  assert.match(app, /typedSocket\.on\('uc_state_patch', onUcStatePatch\)/);
  assert.match(app, /typedSocket\.on\('mp_state_patch', onMpStatePatch\)/);
  const games = fs.readFileSync(path.join(ROOT, 'server', 'games.ts'), 'utf8');
  assert.match(games, /computeDiff<S, MiniMessage>/);
  assert.match(games, /sendStatesTo/);
  const index = fs.readFileSync(path.join(ROOT, 'server', 'index.ts'), 'utf8');
  assert.match(index, /games\.sendStatesTo\(socket\.id, socket\.data\.playerId\)/,
    'request_state 應一併全量校準小遊戲');
});
