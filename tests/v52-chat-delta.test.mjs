// AS 增量聊天：純聊天只送 message/uc_message/mp_message 增量，不再全量 broadcast；
// 訊息帶單調 id 供前端去重；重連 join 全量校準（含聊天歷史）。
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

async function startServer() {
  const pw = 'v52-delta-pw';
  return { ...(await spawnTestServer({ env: {
      NODE_ENV: 'development', JWT_SECRET: 'v52-test-secret-0123456789abcdef',
      ROOM_PASSWORD_SHA256: crypto.createHash('sha256').update(pw).digest('hex'),
      BAN_STORE: 'file',
      BAN_FILE: path.join(os.tmpdir(), `wolf-ban-v52-${process.pid}-${Math.random().toString(36).slice(2)}.json`),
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
  const st = { s, cookie, ip, state: null, uc: null, mp: null, msgs: [], ucMsgs: [], mpMsgs: [], counts: {} };
  for (const ev of ['state_update', 'state_patch', 'uc_state', 'mp_state', 'uc_state_patch', 'mp_state_patch', 'message', 'uc_message', 'mp_message']) {
    st.counts[ev] = 0;
    s.on(ev, (p) => {
      st.counts[ev] += 1;
      if (ev === 'state_update') st.state = p;
      if (ev === 'state_patch') st.state = applyStatePatch(st.state, p);
      if (ev === 'uc_state') st.uc = p;
      if (ev === 'mp_state') st.mp = p;
      if (ev === 'uc_state_patch') st.uc = applyStatePatch(st.uc, p, 120);
      if (ev === 'mp_state_patch') st.mp = applyStatePatch(st.mp, p, 160);
      if (ev === 'message') st.msgs.push(p);
      if (ev === 'uc_message') st.ucMsgs.push(p);
      if (ev === 'mp_message') st.mpMsgs.push(p);
    });
  }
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

test('狼人殺大廳聊天只送增量 message、無全量 state_update，id 單調遞增', async () => {
  const { proc, base, pw } = await startServer();
  const sts = [];
  try {
    const a = await joinPlayer(base, pw, '增量甲', '198.51.103.1'); sts.push(a);
    const b = await joinPlayer(base, pw, '增量乙', '198.51.103.2'); sts.push(b);
    await waitQuiet(() => Object.values(b.counts).reduce((x, y) => x + y, 0), { label: '入座廣播' });
    const before = { ...b.counts };
    a.s.emit('chat_lobby', { text: '增量測試一' });
    await waitFor(() => b.msgs.some((m) => m.text === '增量測試一'), { label: 'B 收到增量一' });
    b.s.emit('chat_lobby', { text: '增量測試二' }); // 不同發送者避開 2 秒發言節流
    await waitFor(() => b.msgs.some((m) => m.text === '增量測試二'), { label: 'B 收到增量二' });
    await waitQuiet(() => b.counts.state_update + b.counts.state_patch, { label: '聊天後 state 計數' });
    const got = b.msgs.filter((m) => m.text.startsWith('增量測試'));
    assert.equal(got.length, 2, `B 應收到 2 則增量，實際 ${got.length}`);
    assert.ok(got.every((m) => Number.isInteger(m.id)), '增量訊息須帶整數 id');
    assert.ok(got[1].id > got[0].id, 'id 須單調遞增');
    assert.equal(b.counts.state_update, before.state_update, '純聊天不可觸發全量 state_update');
    assert.equal(b.counts.state_patch, before.state_patch, '純聊天不可觸發 state_patch');
    // 重連校準：新連線 join 後全量 state 應含兩則歷史（且 id 一致，前端去重依據）
    b.s.disconnect();
    await waitFor(() => !b.s.connected, { label: '舊連線斷開' });
    const b2 = await joinPlayer(base, pw, '增量乙', '198.51.103.2'); sts.push(b2);
    const hist = (b2.state?.messages ?? []).filter((m) => m.text.startsWith('增量測試'));
    assert.equal(hist.length, 2, '重連全量校準應含聊天歷史');
    assert.deepEqual(hist.map((m) => m.id), got.map((m) => m.id));
  } finally {
    for (const st of sts) st.s.disconnect();
    proc.kill('SIGKILL');
  }
});

test('小遊戲聊天只送 uc_message/mp_message 增量給入座者，無全量 state', async () => {
  const { proc, base, pw } = await startServer();
  const sts = [];
  try {
    const a = await joinPlayer(base, pw, '小遊戲甲', '198.51.103.11'); sts.push(a);
    const b = await joinPlayer(base, pw, '小遊戲乙', '198.51.103.12'); sts.push(b);
    const c = await joinPlayer(base, pw, '旁觀丙', '198.51.103.13'); sts.push(c);
    assert.equal((await ack(a, 'uc_enter')).ok, true);
    assert.equal((await ack(b, 'uc_enter')).ok, true);
    await waitFor(() => b.uc !== null, { label: 'B 收到 uc_state' });
    await waitQuiet(() => Object.values(b.counts).reduce((x, y) => x + y, 0)
      + Object.values(c.counts).reduce((x, y) => x + y, 0), { label: 'uc_enter 廣播' });
    const beforeB = { ...b.counts }; const beforeC = { ...c.counts };
    a.s.emit('uc_chat', { text: '臥底增量一' });
    await waitFor(() => b.ucMsgs.some((m) => m.text === '臥底增量一'), { label: 'B 收到 uc 增量' });
    await waitQuiet(() => b.counts.uc_state + b.counts.state_update + c.ucMsgs.length,
      { label: 'uc 聊天後計數' });
    assert.equal(b.ucMsgs.filter((m) => m.text === '臥底增量一').length, 1);
    assert.ok(Number.isInteger(b.ucMsgs.at(-1).id));
    assert.equal(b.counts.uc_state, beforeB.uc_state, 'uc 聊天不可全量 uc_state');
    assert.equal(b.counts.uc_state_patch, beforeB.uc_state_patch, 'uc 聊天不可觸發 uc_state_patch');
    assert.equal(b.counts.state_update, beforeB.state_update, 'uc 聊天不可全量狼人殺 state');
    assert.equal(c.ucMsgs.length, 0, '未入座者不應收到 uc 聊天增量');
    assert.equal(c.counts.uc_state, beforeC.uc_state);

    assert.equal((await ack(a, 'mp_enter')).ok, true);
    assert.equal((await ack(b, 'mp_enter')).ok, true);
    await waitFor(() => b.mp !== null, { label: 'B 收到 mp_state' });
    await waitQuiet(() => Object.values(b.counts).reduce((x, y) => x + y, 0), { label: 'mp_enter 廣播' });
    const beforeB2 = { ...b.counts };
    a.s.emit('mp_chat', { text: '大富翁增量一' });
    await waitFor(() => b.mpMsgs.some((m) => m.text === '大富翁增量一'), { label: 'B 收到 mp 增量' });
    await waitQuiet(() => b.counts.mp_state + b.counts.state_update, { label: 'mp 聊天後計數' });
    assert.equal(b.mpMsgs.filter((m) => m.text === '大富翁增量一').length, 1);
    assert.equal(b.counts.mp_state, beforeB2.mp_state, 'mp 聊天不可全量 mp_state');
    assert.equal(b.counts.mp_state_patch, beforeB2.mp_state_patch, 'mp 聊天不可觸發 mp_state_patch');
    assert.equal(b.counts.state_update, beforeB2.state_update, 'mp 聊天不可全量狼人殺 state');
  } finally {
    for (const st of sts) st.s.disconnect();
    proc.kill('SIGKILL');
  }
});

test('前端合併去重與重連校準接線（靜態檢查）', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src', 'App.tsx'), 'utf8');
  assert.match(app, /function mergeMessage/);
  assert.match(app, /typedSocket\.on\('uc_message', onUcMessage\)/);
  assert.match(app, /typedSocket\.on\('mp_message', onMpMessage\)/);
  assert.match(app, /mergeMessage\(cur\.messages, m, 120\)/);
  assert.match(app, /mergeMessage\(cur\.messages, m, 160\)/);
  const index = fs.readFileSync(path.join(ROOT, 'server', 'index.ts'), 'utf8');
  assert.doesNotMatch(index, /pushMessage\(state, msg\);\s*\n\s*broadcaster\.broadcast\(\);/,
    '純聊天路徑不可再全量 broadcast');
  const broadcast = fs.readFileSync(path.join(ROOT, 'server', 'broadcast.ts'), 'utf8');
  assert.match(broadcast, /ghostViewers: _gv/, 'ghostViewers 不上線路');
});
