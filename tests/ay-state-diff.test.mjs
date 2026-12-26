// AY 欄位級 diff：入座/ready/階段推進只送 state_patch（變動欄位＋messages append），
// 合併結果必須與 request_state 全量校準逐欄相等；重連第一份永遠全量；
// 無變動的連帶 broadcast（uc 動作連帶 broadcastWolf）不送任何狼人殺 state。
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
  const port = 48700 + Math.floor(Math.random() * 300);
  const base = `http://127.0.0.1:${port}`;
  const pw = 'ay-diff-pw';
  const proc = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: {
      ...process.env, NODE_ENV: 'development', PORT: String(port),
      JWT_SECRET: 'ay-test-secret-0123456789abcdef',
      ROOM_PASSWORD_SHA256: crypto.createHash('sha256').update(pw).digest('hex'),
      BAN_STORE: 'file',
      BAN_FILE: path.join(os.tmpdir(), `wolf-ban-ay-${process.pid}-${port}.json`),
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
  const st = { s, state: null, full: [], patches: [], msgs: [] };
  s.on('state_update', (p) => { st.full.push(p); st.state = p; });
  s.on('state_patch', (p) => { st.patches.push(p); st.state = applyStatePatch(st.state, p); });
  s.on('message', (m) => {
    st.msgs.push(m);
    if (st.state && !st.state.messages.some((x) => x.id === m.id)) {
      st.state = { ...st.state, messages: [...st.state.messages, m] };
    }
  });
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

/** request_state 全量校準後，與 patch 合併出的 state 逐欄比對（stateSeq 除外）。 */
async function assertMatchesFull(st) {
  const merged = st.state;
  const before = st.full.length;
  st.s.emit('request_state');
  for (let i = 0; i < 40 && st.full.length === before; i += 1) await sleep(50);
  assert.ok(st.full.length > before, 'request_state 應回全量');
  const full = st.full.at(-1);
  const strip = ({ stateSeq, ...rest }) => rest;
  assert.deepEqual(strip(merged), strip(full), 'patch 合併結果應與全量校準一致');
  return full;
}

test('ready/入座/階段推進走 patch 且合併等於全量；重連全量校準', async () => {
  const { proc, base, pw } = await startServer();
  const sts = [];
  try {
    const a = await joinPlayer(base, pw, '差分甲', '198.51.104.1'); sts.push(a);
    assert.equal(a.full.length, 1, '第一份必須全量');
    assert.equal(typeof a.state.stateSeq, 'number');
    const b = await joinPlayer(base, pw, '差分乙', '198.51.104.2'); sts.push(b);
    await sleep(300);
    assert.equal(b.full.length, 1, '新加入者第一份全量');
    assert.ok(a.patches.length >= 1, '既有者收到入座 patch 而非全量');
    assert.equal(a.full.length, 1, '既有者不應再收全量');

    // 大廳聊天灌量後，ready 切換 patch 應遠小於全量（messages 不重送）
    for (let i = 0; i < 6; i += 1) {
      a.s.emit('chat_lobby', { text: `灌量訊息${i}：${'內容'.repeat(40)}` });
      await sleep(2100); // 發言節流 2 秒
    }
    await sleep(400);
    const fullBefore = b.full.length;
    const patchBefore = b.patches.length;
    a.s.emit('ready', { ready: true });
    await sleep(500);
    assert.equal(b.full.length, fullBefore, 'ready 不可觸發全量');
    assert.equal(b.patches.length, patchBefore + 1, 'ready 應恰送一份 patch');
    const patch = b.patches.at(-1);
    assert.ok(patch.fields.seats, 'patch 應含 seats 欄位');
    assert.equal(patch.messagesAppend, undefined, 'ready patch 不應重送 messages');
    const full = await assertMatchesFull(b);
    assert.ok(bytes(patch) < bytes(full) / 3,
      `ready patch ${bytes(patch)}B 應小於全量 ${bytes(full)}B 的 1/3`);

    // 階段推進：主持人補 AI 到 5 人、設 5 人牌型、開局 → patch 含 phase 與 system_log append
    b.s.emit('ready', { ready: true });
    await sleep(300);
    const host = a.state.self.isHost ? a : b;
    const cfg = {
      ...host.state.configDraft,
      roles: [
        { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 },
        { roleId: 'witch', count: 1 }, { roleId: 'hunter', count: 1 },
        { roleId: 'villager', count: 1 },
      ],
    };
    host.s.emit('set_config', { config: cfg });
    await sleep(400);
    const personaIds = host.state.aiRoster.slice(0, 3).map((r) => r.id);
    assert.equal((await ack(host, 'fill_ai', { personaIds })).ok, true);
    await sleep(400);
    assert.equal(host.state.seats.filter((x) => x.playerId).length, 5, '應補到 5 人');
    const other = host === a ? b : a;
    const oFull = other.full.length;
    host.s.emit('start_game');
    await sleep(800);
    assert.notEqual(other.state.phase, 'WAITING', '開局後階段應推進');
    assert.equal(other.full.length, oFull, '開局階段推進不可觸發全量（messages 清空走 drop）');
    assert.ok(other.state.messages.some((m) => m.channel === 'system_log'),
      'system_log 應經 messagesAppend 送達');
    assert.ok(!other.state.messages.some((m) => m.channel === 'lobby_chat'),
      '大廳聊天應經 messagesDrop 清掉');
    await assertMatchesFull(other);

    // 重連校準：斷線重連第一份全量，之後 patch base 對齊新序號
    other.s.disconnect();
    await sleep(400);
    const nick = other === a ? '差分甲' : '差分乙';
    const ip = other === a ? '198.51.104.1' : '198.51.104.2';
    const re = await joinPlayer(base, pw, nick, ip); sts.push(re);
    await sleep(300);
    assert.ok(re.full.length >= 1, '重連第一份必須全量');
    assert.equal(re.state.phase, other.state.phase, '重連全量階段應一致');
    await assertMatchesFull(re);
  } finally {
    for (const st of sts) st.s.disconnect();
    proc.kill('SIGKILL');
  }
});

test('無變動連帶 broadcast 不送狼人殺 state（uc ready 連帶 broadcastWolf）', async () => {
  const { proc, base, pw } = await startServer();
  const sts = [];
  try {
    const a = await joinPlayer(base, pw, '連帶甲', '198.51.104.11'); sts.push(a);
    const c = await joinPlayer(base, pw, '旁觀丙', '198.51.104.13'); sts.push(c);
    assert.equal((await ack(a, 'uc_enter')).ok, true);
    await sleep(500);
    const before = { full: c.full.length, patches: c.patches.length };
    a.s.emit('uc_ready', { ready: true });
    await sleep(600);
    assert.equal(c.full.length, before.full, 'uc ready 不應送狼人殺全量');
    assert.equal(c.patches.length, before.patches, '狼人殺欄位無變動時 patch 應省略');
  } finally {
    for (const st of sts) st.s.disconnect();
    proc.kill('SIGKILL');
  }
});

test('前端 patch 合併與 base 不符校準接線（靜態檢查）', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src', 'App.tsx'), 'utf8');
  assert.match(app, /onStatePatch/);
  assert.match(app, /patch\.base !== stateSeqRef\.current/);
  assert.match(app, /typedSocket\.emit\('request_state'\)/);
  assert.match(app, /typedSocket\.on\('state_patch', onStatePatch\)/);
  const broadcast = fs.readFileSync(path.join(ROOT, 'server', 'broadcast.ts'), 'utf8');
  assert.match(broadcast, /MAX_PATCHES_BEFORE_FULL = 64/);
  assert.match(broadcast, /diffMessages/);
});
