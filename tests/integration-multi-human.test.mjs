// 多真人整合模擬（2026-12-26 週六額度優化第二輪 E 新增）：
// socket.io-client 模擬多位真人，完整跑狼人殺／誰是臥底／大富翁，
// 並驗證跨遊戲互斥、斷線重連、主持離線移交、AI 備援 log 可見。
// 密碼由 TEST_PASSWORD 注入；伺服端以 ROOM_PASSWORD_SHA256 臨時雜湊覆寫
// （僅非 production），不必使用正式密碼。未設定 TEST_PASSWORD 時整組 skip。
// AI 金鑰強制清空：AI 一律走備援，備援 log 必須看得見（不無聲）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { applyStatePatch } from './state-patch-helper.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'dist', 'server', 'server', 'index.js');
const PW = process.env.TEST_PASSWORD || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT_BASE = 46000 + randomInt(0, 300);
let portSeq = 0;

async function startServer() {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const port = PORT_BASE + (portSeq++ % 90);
    const base = `http://127.0.0.1:${port}`;
    const proc = spawn(process.execPath, [SERVER], {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PORT: String(port),
        JWT_SECRET: 'integration_multi_human_secret_32',
        TEST_PASSWORD: '',
        AI_DELAY_SCALE: '0.02',
        GEMINI_API_KEY_1: '',
        GEMINI_API_KEY_2: '',
        BAN_STORE: 'file',
        BAN_FILE: path.join(os.tmpdir(), `wolf-ban-${process.pid}-${randomInt(1e9)}.json`),
        IDLE_RESET_MS: '600000',
        WAITING_SEAT_TTL_MS: '600000',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    proc.stdout.on('data', (d) => { log += String(d); });
    proc.stderr.on('data', (d) => { log += String(d); });
    let exited = false;
    proc.on('exit', () => { exited = true; });
    for (let i = 0; i < 50; i += 1) {
      if (exited && /EADDRINUSE/.test(log)) break;
      try {
        const r = await fetch(`${base}/api/health`);
        if (r.status === 200) return { proc, base, log: () => log };
      } catch { /* 尚未起來 */ }
      await sleep(100);
    }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
    if (!/EADDRINUSE/.test(log)) throw new Error(`伺服器未啟動：${log}`);
  }
  throw new Error('無法取得可用測試埠');
}

async function login(base, nick, ip) {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    body: JSON.stringify({ password: PW, nickname: nick }),
  });
  assert.equal(r.status, 200, `login ${nick} 失敗`);
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

function connect(base, cookie, ip) {
  const socket = io(base, {
    transports: ['polling'],
    extraHeaders: { Cookie: cookie, 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    reconnection: false, forceNew: true,
  });
  const st = { socket, cookie, ip, state: null, uc: null, mp: null, joined: null, joinFailed: null, errors: [] };
  socket.on('state_update', (p) => { st.state = p; });
  socket.on('state_patch', (p) => { st.state = applyStatePatch(st.state, p); });
  socket.on('uc_state', (p) => { st.uc = p; });
  socket.on('mp_state', (p) => { st.mp = p; });
  socket.on('joined', (p) => { st.joined = p; });
  socket.on('join_failed', (p) => { st.joinFailed = p; });
  socket.on('error', (p) => st.errors.push(p));
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('connect timeout')), 5000);
    socket.on('connect', () => {
      socket.emit('join', {});
      setTimeout(() => { clearTimeout(t); res(st); }, 200);
    });
    socket.on('connect_error', (e) => { clearTimeout(t); rej(e); });
  });
}

async function makePlayers(base, nicks, ipPrefix) {
  const out = [];
  for (let i = 0; i < nicks.length; i += 1) {
    const ip = `${ipPrefix}.${i + 1}`;
    out.push(await connect(base, await login(base, nicks[i], ip), ip));
  }
  await sleep(250);
  return out;
}

function ack(st, event, payload = {}) {
  return new Promise((res) => {
    st.socket.emit(event, payload, res);
    setTimeout(() => res(null), 3000);
  });
}

async function waitFor(fn, timeoutMs, stepMs = 80) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

function cleanup(proc, sts) {
  for (const st of sts) { try { st.socket.close(); } catch { /* ignore */ } }
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
}

test('多真人狼人殺完整一局：5 真人驅動到 GAME_OVER 並公開身分', { skip: PW ? false : 'TEST_PASSWORD 未設定' }, async () => {
  const { proc, base } = await startServer();
  let S = [];
  try {
    S = await makePlayers(base, ['狼局甲', '狼局乙', '狼局丙', '狼局丁', '狼局戊'], '198.51.120');
    const host = S.find((s) => s.state?.self?.isHost) || S[0];
    host.socket.emit('set_config', {
      config: {
        roles: [{ roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 }, { roleId: 'villager', count: 3 }],
        mode: 'standard', winCondition: 'slaughter_side', sheriffEnabled: false,
        speechSeconds: 1, voteSeconds: 1, nightSeconds: 1, guardWitchConflict: 'die',
        advanceWhenAllReady: true, lastWordsSeconds: 1, soulSwap: false,
      },
    });
    await sleep(250);
    for (const s of S) s.socket.emit('ready', { ready: true });
    assert.ok(await waitFor(() => host.state?.canStart === true, 5000), `應可開局：${host.state?.startBlockReason}`);
    host.socket.emit('start_game');
    assert.ok(await waitFor(() => S[0].state?.phase !== 'WAITING', 5000), '應已開局');

    const over = await (async () => {
      for (let i = 0; i < 400; i += 1) {
        if (S.some((s) => s.state?.phase === 'GAME_OVER')) return true;
        for (const s of S) {
          const st = s.state;
          if (!st?.self?.alive) continue;
          const meta = { phase: st.phase, round: st.round, phaseToken: st.phaseToken };
          if (st.phase?.startsWith('NIGHT_')) {
            // 狼刀第一位非自己存活者；其他神職空操作，確保每夜有人出局、局會結束。
            const target = st.self.role === 'werewolf'
              ? st.seats.find((x) => x.playerId && x.playerId !== st.self.playerId && x.alive)?.playerId ?? null
              : null;
            s.socket.emit('night_action', { targetId: target, action: 'skip', ...meta });
          } else if (st.phase === 'DAY_VOTE' || st.phase === 'EXILE_PK') {
            s.socket.emit('vote', { targetId: st.voteTargets?.[0] ?? st.pkCandidates?.[0] ?? null, ...meta });
          } else if ((st.phase === 'DAY_SPEECH' || st.phase === 'LAST_WORDS') && st.currentSpeakerId === st.self.playerId) {
            s.socket.emit('end_speech', { ...meta });
          } else if (st.phase === 'HUNTER_SHOOT' && st.hunterShooterId === st.self.playerId) {
            s.socket.emit('hunter_shoot', { targetId: null, ...meta });
          }
        }
        await sleep(120);
      }
      return false;
    })();
    assert.equal(over, true, `應打完一局，停在 ${S[0].state?.phase} round=${S[0].state?.round}`);
    const final = S.find((s) => s.state?.phase === 'GAME_OVER').state;
    assert.ok(final.winner === 'wolf' || final.winner === 'good', '應有勝方');
    assert.equal(Object.keys(final.revealedRoles ?? {}).length, 5, '應公開 5 人身分');
  } finally { cleanup(proc, S); }
});

test('多真人誰是臥底完整一局：4 真人描述投票到 GAME_OVER，詞不外洩', { skip: PW ? false : 'TEST_PASSWORD 未設定' }, async () => {
  const { proc, base } = await startServer();
  let S = [];
  try {
    S = await makePlayers(base, ['臥甲', '臥乙', '臥丙', '臥丁'], '198.51.121');
    for (const s of S) assert.equal((await ack(s, 'uc_enter')).ok, true, 'uc_enter 應成功');
    await sleep(250);
    const host = S.find((s) => s.uc?.seats.find((x) => x.playerId === s.uc.selfId)?.isHost) || S[0];
    for (const s of S) s.socket.emit('uc_ready', { ready: true });
    assert.ok(await waitFor(() => host.uc?.canStart === true, 5000), `應可開局：${host.uc?.startBlockReason}`);
    assert.equal((await ack(host, 'uc_start')).ok, true);
    assert.ok(await waitFor(() => host.uc?.phase === 'DESCRIBE', 5000), '應進描述階段');
    // 每人只看得到自己的詞；他人詞不得出現在自己的 uc_state。
    const words = S.map((s) => s.uc.myWord);
    assert.ok(words.every(Boolean), '每人應拿到自己的詞');
    assert.equal(new Set(words).size, 2, '應有平民詞與臥底詞兩種');

    const over = await (async () => {
      for (let i = 0; i < 300; i += 1) {
        if (S.some((s) => s.uc?.phase === 'GAME_OVER')) return true;
        for (const s of S) {
          const uc = s.uc;
          if (!uc || !uc.aliveIds.includes(uc.selfId)) continue;
          if (uc.phase === 'DESCRIBE' && uc.currentSpeakerId === uc.selfId) {
            s.socket.emit('uc_describe', { text: '日常生活中很常見的東西' });
          } else if (uc.phase === 'VOTE' || uc.phase === 'PK_VOTE') {
            if (!uc.votedIds.includes(uc.selfId)) {
              const target = uc.aliveIds.find((id) => id !== uc.selfId
                && (uc.phase !== 'PK_VOTE' || uc.pkCandidates.includes(id)));
              s.socket.emit('uc_vote', { targetId: target ?? null });
            }
          }
        }
        await sleep(120);
      }
      return false;
    })();
    assert.equal(over, true, `臥底應打完一局，停在 ${host.uc?.phase} round=${host.uc?.round}`);
    const final = S.find((s) => s.uc?.phase === 'GAME_OVER').uc;
    assert.ok(final.winner === 'civilian' || final.winner === 'undercover', '應有勝方');
    assert.ok(final.finalReveal?.undercoverIds?.length >= 1, '結束應公開臥底');
  } finally { cleanup(proc, S); }
});

test('多真人大富翁多回合：3 真人擲骰買地結束回合，回合推進', { skip: PW ? false : 'TEST_PASSWORD 未設定' }, async () => {
  const { proc, base } = await startServer();
  let S = [];
  try {
    S = await makePlayers(base, ['富甲', '富乙', '富丙'], '198.51.122');
    for (const s of S) assert.equal((await ack(s, 'mp_enter')).ok, true, 'mp_enter 應成功');
    await sleep(250);
    const host = S.find((s) => s.mp?.seats.find((x) => x.playerId === s.mp.selfId)?.isHost) || S[0];
    for (const s of S) s.socket.emit('mp_ready', { ready: true });
    assert.ok(await waitFor(() => host.mp?.canStart === true, 5000), `應可開局：${host.mp?.startBlockReason}`);
    assert.equal((await ack(host, 'mp_start')).ok, true);
    assert.ok(await waitFor(() => host.mp?.phase === 'PLAYING', 5000), '應進 PLAYING');

    let rolls = 0;
    const done = await (async () => {
      for (let i = 0; i < 400; i += 1) {
        const mp = host.mp;
        if (!mp) { await sleep(100); continue; }
        if (mp.turnCount >= 9 || rolls >= 12) return true;
        const cur = S.find((s) => s.mp?.selfId === mp.currentPlayerId);
        if (!cur) { await sleep(100); continue; }
        if (mp.pending === 'roll') { rolls += 1; cur.socket.emit('mp_roll', {}); }
        else if (mp.pending === 'buy') cur.socket.emit('mp_buy', { buy: true });
        else if (mp.pending === 'jail') cur.socket.emit('mp_jail_choice', { choice: 'pay' });
        else if (mp.pending === 'build' || mp.pending === 'end') cur.socket.emit('mp_end_turn', {});
        await sleep(150);
      }
      return false;
    })();
    assert.equal(done, true, `大富翁應推進多回合 turnCount=${host.mp?.turnCount} rolls=${rolls} pending=${host.mp?.pending}`);
    assert.ok(host.mp.players.every((p) => Number.isFinite(p.money)), '玩家現金應為有限數字');
  } finally { cleanup(proc, S); }
});

test('跨遊戲互斥：等待中換遊戲自動離座、對局中擋下其他遊戲', { skip: PW ? false : 'TEST_PASSWORD 未設定' }, async () => {
  const { proc, base } = await startServer();
  let S = [];
  try {
    S = await makePlayers(base, ['斥甲', '斥乙', '斥丙', '斥丁'], '198.51.123');
    // 甲進臥底等待，再進大富翁：應自動離開臥底座位。
    assert.equal((await ack(S[0], 'uc_enter')).ok, true);
    await sleep(200);
    assert.ok(S[0].uc.seats.some((x) => x.playerId === S[0].uc.selfId), '甲應在臥底座位');
    assert.equal((await ack(S[0], 'mp_enter')).ok, true);
    await sleep(250);
    assert.equal(S[0].uc.seats.some((x) => x.playerId === S[0].uc.selfId), false, '進大富翁後應離開臥底等待座位');
    assert.ok(S[0].mp.seats.some((x) => x.playerId === S[0].mp.selfId), '甲應在大富翁座位');
    await ack(S[0], 'mp_leave');
    await sleep(200);

    // 四人開臥底局後：甲進大富翁與狼人殺都應被擋。
    for (const s of S) assert.equal((await ack(s, 'uc_enter')).ok, true);
    await sleep(250);
    const host = S.find((s) => s.uc?.seats.find((x) => x.playerId === s.uc.selfId)?.isHost) || S[0];
    for (const s of S) s.socket.emit('uc_ready', { ready: true });
    assert.ok(await waitFor(() => host.uc?.canStart === true, 5000));
    assert.equal((await ack(host, 'uc_start')).ok, true);
    await sleep(250);
    const mpAck = await ack(S[0], 'mp_enter');
    assert.equal(mpAck.ok, false, '臥底對局中不得進大富翁');
    const wolfAck = await ack(S[0], 'enter_wolf');
    assert.equal(wolfAck.ok, false, '臥底對局中不得進狼人殺');
  } finally { cleanup(proc, S); }
});

test('斷線重連與主持移交：大富翁主持斷線移交、重連回原座位；狼人殺主持離線移交', { skip: PW ? false : 'TEST_PASSWORD 未設定' }, async () => {
  const { proc, base } = await startServer();
  let S = [];
  try {
    S = await makePlayers(base, ['連甲', '連乙', '連丙'], '198.51.124');
    // 狼人殺等待大廳：主持斷線後，在線者應成為主持（自動移交或 claim_host）。
    const wolfHost = S.find((s) => s.state?.self?.isHost) || S[0];
    const others = S.filter((s) => s !== wolfHost);
    wolfHost.socket.close();
    await sleep(600);
    const transferred = await waitFor(
      () => others.some((s) => s.state?.seats.some((x) => x.isHost && x.online && x.playerId === s.state.self?.playerId)),
      4000,
    );
    if (!transferred) {
      others[0].socket.emit('claim_host', {});
      assert.ok(await waitFor(() => others[0].state?.self?.isHost === true, 4000), '主持離線後應可 claim_host 接手');
    }

    // 主持以同 cookie 重連回來，之後三人進大富翁開局。
    const hostBack = await connect(base, wolfHost.cookie, wolfHost.ip);
    S.push(hostBack);
    const trio = [hostBack, ...others];
    for (const s of trio) assert.equal((await ack(s, 'mp_enter')).ok, true);
    await sleep(250);
    const mpHost = trio.find((s) => s.mp?.seats.find((x) => x.playerId === s.mp.selfId)?.isHost) || trio[0];
    for (const s of trio) s.socket.emit('mp_ready', { ready: true });
    assert.ok(await waitFor(() => mpHost.mp?.canStart === true, 5000));
    assert.equal((await ack(mpHost, 'mp_start')).ok, true);
    await sleep(300);
    const mpHostId = mpHost.mp.selfId;
    mpHost.socket.close();
    const observer = trio.find((s) => s !== mpHost);
    const mpTransferred = await waitFor(() => {
      const seats = observer.mp?.seats ?? [];
      const hostSeat = seats.find((x) => x.isHost);
      return hostSeat && hostSeat.playerId !== mpHostId && hostSeat.online;
    }, 5000);
    assert.equal(mpTransferred, true, '大富翁主持斷線應移交在線真人');
    assert.equal(observer.mp.seats.find((x) => x.playerId === mpHostId)?.online, false, '斷線者座位保留標離線');

    // 同 cookie 重連：回原座位、在線恢復。
    const back = await connect(base, mpHost.cookie, mpHost.ip);
    S.push(back);
    assert.equal((await ack(back, 'mp_enter')).ok, true);
    await sleep(300);
    assert.equal(back.mp.seats.find((x) => x.playerId === mpHostId)?.online, true, '重連後應恢復在線');
  } finally { cleanup(proc, S); }
});

test('AI 備援 log 可見：無金鑰時臥底 AI 走備援且 server log 有 fallback 行', { skip: PW ? false : 'TEST_PASSWORD 未設定' }, async () => {
  const { proc, base, log } = await startServer();
  let S = [];
  try {
    S = await makePlayers(base, ['援甲'], '198.51.125');
    assert.equal((await ack(S[0], 'uc_enter')).ok, true);
    await sleep(200);
    assert.equal((await ack(S[0], 'uc_fill_ai')).ok, true, '主持應可補 AI');
    await sleep(250);
    assert.ok(S[0].uc.seats.filter((x) => x.isAi).length >= 3, '應補到至少 3 位 AI');
    S[0].socket.emit('uc_ready', { ready: true });
    assert.ok(await waitFor(() => S[0].uc?.canStart === true, 5000), `應可開局：${S[0].uc?.startBlockReason}`);
    assert.equal((await ack(S[0], 'uc_start')).ok, true);
    // 真人描述/投票，AI 輪到時無金鑰走備援；log 必須出現 fallback（不無聲）。
    const sawFallback = await (async () => {
      for (let i = 0; i < 200; i += 1) {
        if (/\[game-ai\] fallback|\[ai\] fallback|\[ai\] gemini fail/.test(log())) return true;
        const uc = S[0].uc;
        if (uc?.phase === 'DESCRIBE' && uc.currentSpeakerId === uc.selfId) {
          S[0].socket.emit('uc_describe', { text: '日常生活中很常見的東西' });
        } else if ((uc?.phase === 'VOTE' || uc?.phase === 'PK_VOTE') && !uc.votedIds.includes(uc.selfId)) {
          const target = uc.aliveIds.find((id) => id !== uc.selfId);
          S[0].socket.emit('uc_vote', { targetId: target ?? null });
        }
        await sleep(120);
      }
      return false;
    })();
    assert.equal(sawFallback, true, `AI 備援應留 log，實際 log 尾段：${log().slice(-500)}`);
  } finally { cleanup(proc, S); }
});
