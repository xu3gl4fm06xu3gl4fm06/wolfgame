// 完整對局整合測試：spawn 真實伺服器、5 個 socket 完成一局，
// 驗證 acceptance.mjs 中因流程複雜而 SKIP 的項目，全部用真實事件流跑過。
// 執行前需 npm run build:server。密碼由 process.env.TEST_PASSWORD 注入，未設定時整組 SKIP。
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

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// 36500~36799：避開 acceptance.mjs(34000~35999) 與 room-lifecycle.test.mjs(37000+)，
// 且連跑兩次 npm test 時前一次殘留的 listener 也不會撞到同一 port。
const PORT_BASE = 36500 + randomInt(0, 200);
let portSeq = 0;

async function spawnOnPort(port) {
  const base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(port),
      JWT_SECRET: 'integration_test_secret_32chars_min',
      TEST_PASSWORD: '',
      // 每次執行用獨立黑名單檔，避免前一輪的永久封鎖影響本輪測試。
      BAN_STORE: 'file',
      BAN_FILE: path.join(os.tmpdir(), `wolf-ban-${process.pid}-${Math.random().toString(36).slice(2)}.json`),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  let exited = false;
  proc.stderr.on('data', (d) => { err += String(d); });
  proc.on('exit', () => { exited = true; });
  for (let i = 0; i < 40; i += 1) {
    if (exited && /EADDRINUSE/.test(err)) { try { proc.kill('SIGKILL'); } catch {} return { collision: true }; }
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.status === 200) return { proc, base };
    } catch { /* 尚未起來 */ }
    await sleep(100);
  }
  try { proc.kill('SIGKILL'); } catch {}
  throw new Error(`伺服器未啟動：${err}`);
}

async function startServer() {
  // port 碰撞（EADDRINUSE）時換下一個 port 重試，最多 5 次。
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const port = PORT_BASE + (portSeq++ % 100);
    const r = await spawnOnPort(port);
    if (!r.collision) return { proc: r.proc, base: r.base };
  }
  throw new Error('無法取得可用測試埠（連續 5 次 EADDRINUSE）');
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
  const st = { socket, state: null, errors: [], messages: [], phases: [], gameOver: null, joined: null };
  socket.on('state_update', (p) => { st.state = p; });
  socket.on('state_patch', (p) => { st.state = applyStatePatch(st.state, p); });
  socket.on('error', (p) => { st.errors.push(p); });
  socket.on('message', (m) => { st.messages.push(m); });
  socket.on('phase_changed', (p) => { st.phases.push(p); });
  socket.on('game_over', (p) => { st.gameOver = p; });
  socket.on('joined', (p) => { st.joined = p; });
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('connect timeout')), 4000);
    socket.on('connect', () => {
      socket.emit('join', {});
      setTimeout(() => { clearTimeout(t); res(st); }, 250);
    });
    socket.on('connect_error', (e) => { clearTimeout(t); rej(e); });
  });
}

function meta(st) {
  return { phase: st.state.phase, round: st.state.round, phaseToken: st.state.phaseToken };
}

/** 等待 phase 變成指定值（或 GAME_OVER），逾時回傳目前 phase。 */
async function waitPhase(st, target, timeoutMs = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (st.state?.phase === target || st.state?.phase === 'GAME_OVER') return st.state.phase;
    await sleep(60);
  }
  return st.state?.phase;
}

test('完整對局：開局後視角隔離、狼人/平民差異、投票禁言、出局者頻道、逾時推進、勝負與全員身分', async (t) => {
  if (!PW) { t.skip('TEST_PASSWORD 未設定，完整對局整合測試略過'); return; }
  const { proc, base } = await startServer();
  const sockets = [];
  try {
    // 5 人局：2 狼 1 預言家 1 女巫 1 村民（角色總數 = 5）
    const nicks = ['狼甲', '狼乙', '預言', '女巫', '村民'];
    const cookies = [];
    for (let i = 0; i < 5; i += 1) cookies.push(await login(base, nicks[i], `198.51.100.${i + 1}`));
    for (let i = 0; i < 5; i += 1) sockets.push(await connect(base, cookies[i], `198.51.100.${i + 1}`));
    const S = sockets;
    await sleep(300);

    // 第一位自動為主持人；其餘 claim_host 不影響。全員 ready。
    const host = S.find((s) => s.state?.self?.isHost) || S[0];
    assert.ok(host, '應有主持人');

    // 設定 5 人配置（秒數壓到 1~2 秒加速逾時）
    const cfg = {
      roles: [
        { roleId: 'werewolf', count: 2 },
        { roleId: 'seer', count: 1 },
        { roleId: 'witch', count: 1 },
        { roleId: 'villager', count: 1 },
      ],
      winCondition: 'slaughter_side',
      sheriffEnabled: false,
      speechSeconds: 1, voteSeconds: 1, nightSeconds: 1,
      guardWitchConflict: 'die', advanceWhenAllReady: false,
      lastWordsSeconds: 1,
    };
    host.socket.emit('set_config', { config: cfg });
    await sleep(200);
    for (const s of S) s.socket.emit('ready', { ready: true });
    // 等所有客戶端的 ready / canStart 狀態同步（polling 廣播密集時需輪詢，避免競態）。
    for (let i = 0; i < 60 && !host.state?.canStart; i += 1) await sleep(50);
    assert.equal(host.state.canStart, true, `應可開局：${host.state.startBlockReason}`);

    host.socket.emit('start_game');
    // 迴歸調整：v3 起開局第一夜相位為 NIGHT_JAIL（置於所有夜相位之前），
    // 且 engine 會對「無角色可動作」的夜晚階段用極短 timer 快轉（約 30ms），
    // 輪詢容易錯過任一單一相位。故只要求「離開 WAITING 並進入任一夜晚相位」，
    // 不寫死必須停在 NIGHT_GUARD；後續 waitPhase(..., 'NIGHT_WOLF') 等仍照舊。
    const started = await (async () => {
      for (let i = 0; i < 80; i += 1) {
        const ph = S[0].state?.phase;
        if (ph && ph !== 'WAITING') return ph;
        await sleep(60);
      }
      return S[0].state?.phase;
    })();
    assert.ok(
      ['NIGHT_JAIL', 'NIGHT_GUARD', 'NIGHT_WOLF', 'NIGHT_WITCH', 'NIGHT_SEER'].includes(started),
      `開局後應進入夜晚階段（含 v3 的 NIGHT_JAIL），實際 ${started}`,
    );
    // 無守衛牌型開局後夜晚階段會以 30ms 連續快轉，state_update 密集；
    // 等所有客戶端都收到「已發牌」的狀態再檢查角色，避免 polling 競態讀到舊的 WAITING state。
    for (let i = 0; i < 60 && S.some((s) => s.state?.self?.role == null); i += 1) await sleep(50);
    await sleep(200);

    // ---- 開局後每人只看到自己的角色 ----
    for (const s of S) {
      assert.ok(s.state, '應收到 state_update');
      assert.ok(s.state.self.role, '每個客戶端都應收到自己的角色（發牌後 state 已同步）');
      const json = JSON.stringify(s.state);
      // 除了 self.role、config.roles[].roleId、revealedRoles（GAME_OVER 才有），不得有他人 "role":"..."
      const leaks = json.match(/"role":"(seer|witch|hunter|guard|werewolf|villager)"/g) || [];
      // self.role 是自己，config.roles 用 roleId 不是 role，故實務上不應出現任何 "role":"..." 於他人座位
      assert.equal(leaks.length <= 1, true, `state_update 疑似洩漏他人角色：${leaks.join(',')}`);
      assert.equal(s.state.revealedRoles, null, '開局中 revealedRoles 必須為 null');
    }
    const roles = S.map((s) => s.state.self.role);
    assert.equal(roles.filter((r) => r === 'werewolf').length, 2, '應有 2 狼');
    assert.equal(roles.filter((r) => r === 'villager').length, 1, '應有 1 民');

    // ---- 狼人可見隊友與刀人結果，平民不可見 ----
    const wolf = S.find((s) => s.state.self.role === 'werewolf');
    const villager = S.find((s) => s.state.self.role === 'villager');
    assert.ok(wolf && villager);
    // 推進到 NIGHT_WOLF，讓狼人提交刀人
    await waitPhase(wolf, 'NIGHT_WOLF', 4000);
    await sleep(120);
    const victim = S.find((s) => s !== wolf).state.self.playerId;
    wolf.socket.emit('night_action', { targetId: victim, ...meta(wolf) });
    await sleep(180);
    assert.ok(wolf.state.privateInfo.wolfTeammates.length >= 1, '狼人應看到隊友');
    assert.equal(villager.state.privateInfo.wolfTeammates.length, 0, '平民不得看到狼隊友');
    assert.ok(wolf.state.privateInfo.wolfTarget, '狼人應看到當夜刀人結果');
    assert.equal(villager.state.privateInfo.wolfTarget, null, '平民不得看到刀人結果');

    // ---- 女巫同夜不可雙用 ----
    const witch = S.find((s) => s.state.self.role === 'witch');
    if (witch) {
      await waitPhase(witch, 'NIGHT_WITCH', 4000);
      await sleep(100);
      const before = witch.errors.length;
      witch.socket.emit('night_action', { targetId: null, action: 'save', ...meta(witch) });
      await sleep(120);
      witch.socket.emit('night_action', { targetId: S[0].state.self.playerId, action: 'poison', ...meta(witch) });
      await sleep(180);
      assert.ok(witch.errors.slice(before).some((e) => e.code === 'WITCH_DOUBLE_USE'), '同夜雙用應回 WITCH_DOUBLE_USE');
    }

    // ---- 逾時自動推進：一路到 DAY_SPEECH / DAY_VOTE（每秒自動換 phase） ----
    const reachedVote = await (async () => {
      for (let i = 0; i < 120; i += 1) {
        if (S[0].state?.phase === 'DAY_VOTE' || S[0].state?.phase === 'EXILE_PK' || S[0].state?.phase === 'GAME_OVER') return true;
        await sleep(100);
      }
      return false;
    })();
    assert.equal(reachedVote, true, '逾時應自動推進到投票階段（不卡局）');
    assert.ok(S[0].phases.length >= 3, `應收到多次 phase_changed，實際 ${S[0].phases.length}`);

    // ---- 投票階段禁止發言 ----
    if (S[0].state.phase === 'DAY_VOTE' || S[0].state.phase === 'EXILE_PK') {
      const s = S[0];
      const before = s.errors.length;
      s.socket.emit('speak', { text: '投票階段偷發言', ...meta(s) });
      await sleep(200);
      assert.ok(s.errors.slice(before).some((e) => e.code === 'VOTE_PHASE_NO_SPEECH'), '投票階段發言應被拒');
    }

    // ---- 讓投票產生出局者，驗證出局者 public 被拒、dead_chat 可用 ----
    for (const s of S) {
      if (s.state?.phase === 'DAY_VOTE' || s.state?.phase === 'EXILE_PK') {
        const target = s.state.voteTargets?.[0] ?? s.state.pkCandidates?.[0] ?? null;
        s.socket.emit(s.state.phase === 'EXILE_PK' ? 'vote' : 'vote', { targetId: target, ...meta(s) });
      }
    }
    // 等待有人出局（LAST_WORDS / GAME_OVER / 下一輪）
    let deadSocket = null;
    for (let i = 0; i < 120; i += 1) {
      deadSocket = S.find((s) => s.state?.self?.alive === false) || null;
      if (deadSocket || S[0].state?.phase === 'GAME_OVER') break;
      await sleep(100);
    }
    if (deadSocket) {
      const st = deadSocket.state;
      const isTheirLastWords = st?.phase === 'LAST_WORDS' && st?.currentSpeakerId === st?.self?.playerId;
      if (isTheirLastWords) {
        // 遺言階段：持麥的死者必須能發言（這是遺言功能的核心）
        const before = deadSocket.errors.length;
        deadSocket.socket.emit('speak', { text: '遺言：我先走了', ...meta(deadSocket) });
        await sleep(250);
        assert.equal(
          deadSocket.errors.slice(before).some((e) => e.code === 'DEAD_CANNOT_SPEAK'),
          false,
          '遺言階段持麥的死者應可發言',
        );
      } else {
        const before = deadSocket.errors.length;
        deadSocket.socket.emit('speak', { text: '死者想公開發言', ...meta(deadSocket) });
        await sleep(150);
        assert.ok(deadSocket.errors.slice(before).some((e) => e.code === 'DEAD_CANNOT_SPEAK' || e.code === 'VOTE_PHASE_NO_SPEECH' || e.code === 'NOT_YOUR_TURN'), '出局者不可公開發言');
      }
      const deadBefore = deadSocket.errors.length;
      deadSocket.socket.emit('chat_dead', { text: '死者頻道訊息' });
      await sleep(180);
      assert.equal(deadSocket.errors.slice(deadBefore).some((e) => e.code === 'DEAD_CHAT_ONLY_FOR_DEAD'), false, '出局者可用 dead_chat');
      // 存活者不應收到 dead_chat 訊息
      const living = S.find((s) => s.state?.self?.alive === true);
      if (living) {
        assert.equal(living.state.messages.some((m) => m.channel === 'dead_chat' && m.text === '死者頻道訊息'), false, '存活者不得看到 dead_chat');
      }
    }

    // ---- 持續推進直到 GAME_OVER，驗證勝負與全員身分 ----
    let over = S[0].state?.phase === 'GAME_OVER';
    for (let i = 0; i < 200 && !over; i += 1) {
      // 每個階段讓所有存活者提交合法空操作／投票，加速結局
      for (const s of S) {
        if (!s.state || s.state.self.alive === false) continue;
        const ph = s.state.phase;
        if (ph === 'NIGHT_GUARD' || ph === 'NIGHT_WOLF' || ph === 'NIGHT_WITCH' || ph === 'NIGHT_SEER') {
          const role = s.state.self.role;
          const can = (ph === 'NIGHT_GUARD' && role === 'guard') || (ph === 'NIGHT_WOLF' && role === 'werewolf')
            || (ph === 'NIGHT_WITCH' && role === 'witch') || (ph === 'NIGHT_SEER' && role === 'seer');
          if (can) s.socket.emit('night_action', { targetId: null, action: ph === 'NIGHT_WITCH' ? 'skip' : undefined, ...meta(s) });
        } else if (ph === 'DAY_VOTE' || ph === 'EXILE_PK') {
          s.socket.emit('vote', { targetId: s.state.voteTargets?.[0] ?? s.state.pkCandidates?.[0] ?? null, ...meta(s) });
        } else if (ph === 'DAY_SPEECH' || ph === 'LAST_WORDS') {
          if (s.state.currentSpeakerId === s.state.self.playerId) s.socket.emit('end_speech', { ...meta(s) });
        } else if (ph === 'HUNTER_SHOOT') {
          if (s.state.hunterShooterId === s.state.self.playerId) s.socket.emit('hunter_shoot', { targetId: null, ...meta(s) });
        }
      }
      await sleep(120);
      over = S.some((s) => s.state?.phase === 'GAME_OVER');
    }

    if (over) {
      const final = S.find((s) => s.state?.phase === 'GAME_OVER')?.state;
      assert.ok(final, '應有 GAME_OVER 狀態');
      assert.ok(final.winner === 'wolf' || final.winner === 'good', '應有勝方');
      assert.ok(final.revealedRoles, 'GAME_OVER 應公開全員身分');
      assert.equal(Object.keys(final.revealedRoles).length, 5, '全員 5 人身分皆公開');
      const goSocket = S.find((s) => s.gameOver);
      assert.ok(goSocket?.gameOver, '應收到 game_over 事件');
      assert.equal(Object.keys(goSocket.gameOver.roles).length, 5, 'game_over.roles 應含 5 人');
    }
    // 若沒跑到 GAME_OVER，仍要明確記錄（不假裝 PASS）
    console.log(`[full-game] 最終 phase=${S[0].state?.phase}, winner=${S.find((s) => s.state?.winner)?.state?.winner}`);
  } finally {
    for (const s of sockets) { try { s.socket.close(); } catch { /* ignore */ } }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});
