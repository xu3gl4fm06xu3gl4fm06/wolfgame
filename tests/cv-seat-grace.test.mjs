// CV 輪：等待座位斷線寬限評估實作。
// 狼人殺＋誰是臥底／大富翁：等待／結算短暫斷線保留座位（預設 30 秒，
// WAITING_SEAT_TTL_MS 可覆寫），主持立刻移交在線真人、回來不搶回、
// 斷線清 ready 防離線開局、逾時釋座補號；明確離開／登出仍立即釋座。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';
import { spawnTestServer, sleep, waitFor } from './server-helper.mjs';
import { applyStatePatch } from './state-patch-helper.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

test('CV-1 靜態：寬限預設 30 秒、三款接線、說明書同步', () => {
  const constants = read('shared/constants.ts');
  assert.ok(constants.includes("envMs('WAITING_SEAT_TTL_MS', 30 * 1000)"), '預設 30 秒');
  const idx = read('server/index.ts');
  assert.ok(idx.includes('scheduleSeatTtl(playerId)'), '狼人殺斷線排寬限');
  assert.ok(idx.includes('compactSeatsAfterExit(s, index, isHost)'), '逾時釋座補號＋主持移交');
  const games = read('server/games.ts');
  assert.ok(games.includes('scheduleSeatGrace(game, pid)'), '小遊戲斷線排寬限');
  assert.ok(games.includes('explicit) this.removeSeat(room, pid)'), '明確登出立即離座');
  for (const f of ['src/content/manual.md', 'src/content/undercover-manual.md', 'src/content/monopoly-manual.md']) {
    assert.ok(read(f).includes('座位保留 30 秒'), `${f} 說明寬限`);
  }
});

const PW = `cv-${randomUUID()}`;
async function login(base, nick, ip) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    body: JSON.stringify({ password: PW, nickname: nick }),
  });
  assert.equal(r.status, 200, `login ${nick}`);
  return String(r.headers.getSetCookie?.()[0] ?? r.headers.get('set-cookie')).split(';')[0];
}
function connect(base, cookie, ip) {
  return new Promise((res, rej) => {
    const socket = io(base, {
      transports: ['polling'], reconnection: false,
      extraHeaders: { Cookie: cookie, 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    });
    const st = { socket, state: null, uc: null, cookie, ip };
    const t = setTimeout(() => rej(new Error('connect timeout')), 20000);
    socket.on('state_update', (p) => { st.state = p; });
    socket.on('state_patch', (p) => { st.state = applyStatePatch(st.state, p); });
    socket.on('uc_state', (p) => { st.uc = p; });
    socket.on('uc_state_patch', (p) => { st.uc = applyStatePatch(st.uc, p); });
    socket.on('connect', () => { socket.emit('join', {}); setTimeout(() => { clearTimeout(t); res(st); }, 300); });
    socket.on('connect_error', (e) => { clearTimeout(t); rej(e); });
  });
}
const ack = (st, ev, payload) => new Promise((resolve) => {
  const t = setTimeout(() => resolve(null), 10000);
  const cb = (r) => { clearTimeout(t); resolve(r); };
  if (payload === undefined) st.socket.emit(ev, cb);
  else st.socket.emit(ev, payload, cb);
});
async function start(ttlMs) {
  return spawnTestServer({
    env: {
      JWT_SECRET: 'cv_test_secret_32chars_minimum_ok',
      ROOM_PASSWORD_SHA256: createHash('sha256').update(PW).digest('hex'),
      BAN_STORE: 'file',
      BAN_FILE: path.join(os.tmpdir(), `wolf-ban-cv-${process.pid}-${ttlMs}.json`),
      IDLE_RESET_MS: '600000', WAITING_SEAT_TTL_MS: String(ttlMs),
      GEMINI_API_KEY_1: '', GEMINI_API_KEY_2: '',
    },
  });
}
async function players(base, nicks, ipPrefix, conns) {
  const made = [];
  for (let i = 0; i < nicks.length; i += 1) {
    const ip = `${ipPrefix}.${10 + i}`;
    const st = await connect(base, await login(base, nicks[i], ip), ip);
    conns.push(st); made.push(st);
  }
  await waitFor(() => made.every((c) => c.state?.seats?.filter((s) => s.playerId).length === nicks.length),
    { label: '全員入座' });
  return made;
}

test('CV-2 狼人殺等待寬限：斷線保留原座位＋清 ready、回來接回、逾時釋座補號', async () => {
  const { proc, base } = await start(1500);
  const conns = [];
  try {
    const [a, b, c] = await players(base, ['CV甲', 'CV乙', 'CV丙'], '198.51.140', conns);
    const bPid = b.state.self.playerId;
    const bIndex = b.state.self.seatIndex;
    b.socket.emit('ready', { ready: true });
    await waitFor(() => a.state?.seats.find((s) => s.playerId === bPid)?.ready === true, { label: '乙已準備' });

    b.socket.close();
    await waitFor(() => {
      const seat = a.state?.seats.find((s) => s.playerId === bPid);
      return seat?.online === false && seat?.index === bIndex && seat?.ready === false;
    }, { label: '寬限保留原座位、離線、清 ready' });
    assert.equal(a.state.seats.filter((s) => s.playerId).length, 3, '寬限內不釋座不補號');
    assert.ok(a.state.messages?.some((m) => m.text.includes('CV乙 連線中斷，座位保留')), '斷線寬限公告');

    // 寬限內回來接回原座位
    const back = await connect(base, b.cookie, b.ip);
    conns.push(back);
    await waitFor(() => back.state?.self?.seatIndex === bIndex
      && a.state?.seats.find((s) => s.playerId === bPid)?.online === true, { label: '接回原座位' });

    // 再斷線且逾時：釋座、後面補號
    back.socket.close();
    await waitFor(() => !a.state?.seats.some((s) => s.playerId === bPid), { label: '逾時釋座' });
    const seated = a.state.seats.filter((s) => s.playerId);
    assert.deepEqual(seated.map((s) => s.index), [1, 2], '逾時後補號連續');
    assert.equal(c.state.self.seatIndex, 2, '丙往前補到 2 號');
    assert.ok(a.state.messages?.some((m) => m.text.includes('CV乙 離線逾時，座位已釋放')), '逾時公告');
  } finally {
    for (const x of conns) { try { x.socket.close(); } catch { /* ignore */ } }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});

test('CV-3 主持配合＋明確離開：主持斷線立刻移交、回來不搶回；leave_wolf 立即釋座', async () => {
  const { proc, base } = await start(60000);
  const conns = [];
  try {
    const [a, b, c] = await players(base, ['CV主持', 'CV乙二', 'CV丙二'], '198.51.141', conns);
    const host = [a, b, c].find((x) => x.state?.self?.isHost) || a;
    const others = [a, b, c].filter((x) => x !== host);
    host.socket.close();
    await waitFor(() => others.some((x) => x.state?.self?.isHost === true), { label: '主持立刻移交' });
    const back = await connect(base, host.cookie, host.ip);
    conns.push(back);
    await waitFor(() => back.state?.self?.seatIndex != null, { label: '原主持回來' });
    assert.equal(back.state.self.isHost, false, '原主持回來不搶回');
    assert.equal(others.filter((x) => x.state?.self?.isHost).length, 1, '只有一位主持');

    // 明確離開不等寬限，立即釋座
    const leaver = others[1];
    const leaverPid = leaver.state.self.playerId;
    await ack(leaver, 'leave_wolf');
    await waitFor(() => !back.state?.seats.some((s) => s.playerId === leaverPid), { label: 'leave_wolf 立即釋座' });
  } finally {
    for (const x of conns) { try { x.socket.close(); } catch { /* ignore */ } }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});

test('CV-4 誰是臥底等待寬限：主持斷線保留座位＋移交、回來接回不搶主持、逾時釋座', async () => {
  const { proc, base } = await start(1500);
  const conns = [];
  try {
    const made = await players(base, ['CV臥甲', 'CV臥乙', 'CV臥丙'], '198.51.142', conns);
    for (const x of made) assert.equal((await ack(x, 'uc_enter')).ok, true);
    await waitFor(() => made.every((x) => x.uc?.seats?.length === 3), { label: '臥底全員入座' });
    const host = made.find((x) => x.uc.seats.find((s) => s.playerId === x.uc.selfId)?.isHost) || made[0];
    const hostId = host.uc.selfId;
    const hostIndex = host.uc.seats.find((s) => s.playerId === hostId).index;
    const others = made.filter((x) => x !== host);
    for (const x of made) x.socket.emit('uc_ready', { ready: true });
    await sleep(200);

    host.socket.close();
    await waitFor(() => {
      const seat = others[0].uc?.seats.find((s) => s.playerId === hostId);
      const newHost = others[0].uc?.seats.find((s) => s.isHost);
      return seat?.online === false && seat?.index === hostIndex && seat?.ready === false
        && newHost && newHost.playerId !== hostId && newHost.online === true;
    }, { label: '臥底主持寬限保留＋移交＋清 ready' });
    assert.equal(others[0].uc.canStart, false, '離線座位未準備，不能開局');

    const back = await connect(base, host.cookie, host.ip);
    conns.push(back);
    assert.equal((await ack(back, 'uc_enter')).ok, true);
    await waitFor(() => {
      const seat = back.uc?.seats.find((s) => s.playerId === hostId);
      return seat?.online === true && seat?.index === hostIndex && seat?.isHost === false;
    }, { label: '接回原座位不搶主持' });

    back.socket.close();
    await waitFor(() => !others[0].uc?.seats.some((s) => s.playerId === hostId), { label: '臥底逾時釋座' });
    assert.deepEqual(others[0].uc.seats.map((s) => s.index), [1, 2], '逾時後補號');
  } finally {
    for (const x of conns) { try { x.socket.close(); } catch { /* ignore */ } }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});
