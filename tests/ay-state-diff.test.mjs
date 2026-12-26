// AY 欄位級 diff：入座/ready/階段推進只送 state_patch（變動欄位＋messages append），
// 合併結果必須與 request_state 全量校準逐欄相等；重連第一份永遠全量；
// 無變動的連帶 broadcast（uc 動作連帶 broadcastWolf）不送任何狼人殺 state。
import test from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyStatePatch } from './state-patch-helper.mjs';
import { spawnTestServer, waitFor, waitQuiet } from './server-helper.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bytes = (o) => Buffer.byteLength(JSON.stringify(o));

async function startServer() {
  const pw = 'ay-diff-pw';
  return { ...(await spawnTestServer({ env: {
      NODE_ENV: 'development', JWT_SECRET: 'ay-test-secret-0123456789abcdef',
      ROOM_PASSWORD_SHA256: crypto.createHash('sha256').update(pw).digest('hex'),
      BAN_STORE: 'file',
      BAN_FILE: path.join(os.tmpdir(), `wolf-ban-ay-${process.pid}-${Math.random().toString(36).slice(2)}.json`),
      IDLE_RESET_MS: '600000', WAITING_SEAT_TTL_MS: '600000',
      GEMINI_API_KEY_1: '', GEMINI_API_KEY_2: '',
    } })), pw };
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
  const st = { s, state: null, uc: null, full: [], patches: [], msgs: [] };
  s.on('state_update', (p) => { st.full.push(p); st.state = p; });
  s.on('state_patch', (p) => { st.patches.push(p); st.state = applyStatePatch(st.state, p); });
  s.on('uc_state', (p) => { st.uc = p; });
  s.on('uc_state_patch', (p) => { st.uc = applyStatePatch(st.uc, p); });
  s.on('message', (m) => {
    st.msgs.push(m);
    if (st.state && !st.state.messages.some((x) => x.id === m.id)) {
      st.state = { ...st.state, messages: [...st.state.messages, m] };
    }
  });
  await new Promise((res, rej) => {
    const to = setTimeout(() => rej(new Error('join timeout')), 20000);
    s.on('connect', () => s.emit('join', {}));
    s.on('joined', () => { clearTimeout(to); res(); });
    s.on('connect_error', (e) => { clearTimeout(to); rej(e); });
  });
  await waitFor(() => st.state !== null, { label: `${nick} 第一份全量 state` });
  return st;
}

const ack = (st, ev, payload) => new Promise((res, rej) => {
  const to = setTimeout(() => rej(new Error(`ack timeout: ${ev}`)), 15000);
  const done = (r) => { clearTimeout(to); res(r); };
  if (payload === undefined) st.s.emit(ev, done); else st.s.emit(ev, payload, done);
});

/** request_state 全量校準後，與 patch 合併出的 state 逐欄比對（stateSeq 除外）。 */
async function assertMatchesFull(st) {
  let merged; let full;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    merged = st.state;
    const before = st.full.length;
    const patchesBefore = st.patches.length;
    // request_state 伺服端 250ms 節流：被節流吞掉時週期重送（比照 App.tsx 重試）。
    const t0 = Date.now();
    for (;;) {
      st.s.emit('request_state');
      try {
        await waitFor(() => st.full.length > before, { timeoutMs: 2000, label: 'request_state 全量校準' });
        break;
      } catch {
        if (Date.now() - t0 > 20000) throw new Error('request_state 全量校準逾時（20 秒重送仍無回應）');
      }
    }
    full = st.full.at(-1);
    // 校準期間若有 patch 先到，merged 快照已過時，重校準一次而非誤判不一致。
    if (st.patches.length === patchesBefore) break;
    merged = null;
  }
  assert.ok(merged, '校準期間持續有 patch，無法取得穩定快照');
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
    await waitFor(() => a.patches.length >= 1, { label: '既有者收到入座 patch' });
    await waitQuiet(() => a.full.length + a.patches.length, { label: '入座廣播' });
    assert.equal(b.full.length, 1, '新加入者第一份全量');
    assert.ok(a.patches.length >= 1, '既有者收到入座 patch 而非全量');
    assert.equal(a.full.length, 1, '既有者不應再收全量');

    // 大廳聊天灌量後，ready 切換 patch 應遠小於全量（messages 不重送）
    for (let i = 0; i < 6; i += 1) {
      const sentAt = Date.now();
      a.s.emit('chat_lobby', { text: `灌量訊息${i}：${'內容'.repeat(40)}` });
      await waitFor(() => b.msgs.some((m) => m.text.startsWith(`灌量訊息${i}：`)),
        { label: `B 收到灌量訊息${i}` });
      const waitMs = 2100 - (Date.now() - sentAt); // 發言節流 2 秒
      if (waitMs > 0) await sleep(waitMs);
    }
    await waitQuiet(() => b.full.length + b.patches.length + b.msgs.length, { label: '聊天灌量廣播' });
    const fullBefore = b.full.length;
    const patchBefore = b.patches.length;
    a.s.emit('ready', { ready: true });
    await waitFor(() => b.patches.length >= patchBefore + 1, { label: 'ready patch 送達 B' });
    await waitQuiet(() => b.full.length + b.patches.length, { label: 'ready 廣播' });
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
    await waitFor(() => a.state.seats.every((x) => !x.playerId || x.ready || x.isAi),
      { label: '雙方 ready 狀態同步' });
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
    await waitFor(() => host.state.configDraft.roles.length === 5, { label: '牌型設定同步' });
    const personaIds = host.state.aiRoster.slice(0, 3).map((r) => r.id);
    assert.equal((await ack(host, 'fill_ai', { personaIds })).ok, true);
    await waitFor(() => host.state.seats.filter((x) => x.playerId).length === 5,
      { label: '補 AI 到 5 人' });
    const other = host === a ? b : a;
    const oFull = other.full.length;
    host.s.emit('start_game');
    await waitFor(() => other.state.phase !== 'WAITING'
      && other.state.messages.some((m) => m.channel === 'system_log'),
    { label: '開局階段推進＋system_log append' });
    await waitQuiet(() => other.full.length + other.patches.length, { label: '開局廣播' });
    assert.equal(other.full.length, oFull, '開局階段推進不可觸發全量（messages 清空走 drop）');
    assert.ok(other.state.messages.some((m) => m.channel === 'system_log'),
      'system_log 應經 messagesAppend 送達');
    assert.ok(!other.state.messages.some((m) => m.channel === 'lobby_chat'),
      '大廳聊天應經 messagesDrop 清掉');
    await assertMatchesFull(other);

    // 重連校準：斷線重連第一份全量，之後 patch base 對齊新序號
    other.s.disconnect();
    await waitFor(() => !other.s.connected, { label: '舊連線斷開' });
    const nick = other === a ? '差分甲' : '差分乙';
    const ip = other === a ? '198.51.104.1' : '198.51.104.2';
    const re = await joinPlayer(base, pw, nick, ip); sts.push(re);
    assert.ok(re.full.length >= 1, '重連第一份必須全量');
    // 對局不因斷線暫停（AI 夜間行動會推進階段），不能跟斷線前凍結的 phase 比；
    // 改與仍在線的另一名真人比對，兩邊都靠 patch 同步、應收斂一致。
    const remaining = other === a ? b : a;
    await waitFor(() => re.state.phase === remaining.state.phase && re.state.phase !== 'WAITING',
      { label: '重連階段與在線玩家一致' });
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
    await waitQuiet(() => c.full.length + c.patches.length, { label: 'uc_enter 連帶廣播' });
    const before = { full: c.full.length, patches: c.patches.length };
    a.s.emit('uc_ready', { ready: true }); // 無 ack：以 a 收到 uc ready 狀態為已處理證據
    await waitFor(() => a.uc?.seats?.some((x) => x.nickname === '連帶甲' && x.ready),
      { label: 'uc ready 狀態同步回 a' });
    await waitQuiet(() => c.full.length + c.patches.length, { label: 'uc_ready 連帶廣播' });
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
  const engine = fs.readFileSync(path.join(ROOT, 'server', 'stateDiff.ts'), 'utf8');
  assert.match(engine, /MAX_PATCHES_BEFORE_FULL = 512/);
  assert.match(engine, /diffMessages/);
});
