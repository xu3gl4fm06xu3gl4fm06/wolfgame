// CJ 輪：重連/斷線 UX（斷線橫幅、座位保留說明、主持移交提示、離線標記、斷線/接回公告）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { io } from 'socket.io-client';
import { spawnTestServer, waitFor, sleep } from './server-helper.mjs';
import { applyStatePatch } from './state-patch-helper.mjs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('CJ-1 斷線走專用橫幅（非紅字錯誤），含次數/座位說明/立即重連/離線狀態', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('ConnectionBanner'), 'App 使用 ConnectionBanner');
  assert.ok(!app.includes("setErrorMsg('連線已中斷，正在重新連線…')"), '舊紅字錯誤寫法已移除');
  assert.ok(app.includes("socket.io.on('reconnect_attempt'"), '顯示重連次數');
  assert.ok(app.includes("window.addEventListener('online'"), '網路恢復主動重連');
  assert.ok(app.includes('座位保留，AI 接管中'), '對局座位保留說明');
  assert.ok(app.includes('等待座位保留 30 秒，逾時釋放'), '大廳座位說明照 CV 30 秒寬限規則');
  assert.ok(app.includes('已重新連線，座位已接回'), '重連成功提示');
  const banner = read('src/components/ConnectionBanner.tsx');
  assert.ok(banner.includes('role="status"') && banner.includes('aria-live="polite"'), '橫幅 aria-live');
  assert.ok(banner.includes('立即重連'), '立即重連按鈕');
  assert.ok(banner.includes('目前離線'), '瀏覽器離線文案');
});

test('CJ-2 主持移交有提示，toast 在主畫面也渲染（舊版只在登入頁）', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('主持已移交給你，現在由你主持'), '新主持提示');
  assert.ok(app.includes('主持已移交給 ${host.nickname'), '其他人看到新主持是誰');
  assert.ok(app.includes('checkHostTransfer'), '移交偵測');
  // 主畫面 return 區塊也要有 renderToast（關房/被踢/移交提示才看得到）
  const mainReturn = app.slice(app.indexOf('const seatNote'));
  assert.ok(mainReturn.includes('{renderToast}'), '主畫面渲染 toast');
});

test('CJ-3 離線座位標記：大廳/對局/小遊戲都顯示離線，主持與離線可同時顯示', () => {
  const lobby = read('src/views/Lobby.tsx');
  assert.ok(lobby.includes("!s.online && !s.isAi && <span>離線</span>"), '大廳離線標籤');
  assert.ok(lobby.includes("'is-offline'"), '大廳離線樣式');
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes("!s.online && !s.isAi ? '離線'"), '對局離線標籤（不再顯示存活）');
  assert.ok(game.includes('離線，座位保留'), '對局 aria 說明座位保留');
  const mini = read('src/components/MiniShell.tsx');
  assert.ok(mini.includes("{s.isHost && <span>主持</span>}"), '小遊戲主持標籤獨立');
  assert.ok(mini.includes("!s.online && !s.isAi && <span>離線</span>"), '小遊戲離線標籤獨立（主持離線兩者都顯示）');
  const css = read('src/styles.css');
  assert.ok(css.includes('.player-chip.is-offline'), '離線頭像變淡樣式');
  assert.ok(css.includes('.conn-banner-live'), '斷線橫幅樣式');
});

test('CJ-4 伺服端斷線/接回公告文案存在（狼人殺＋小遊戲）', () => {
  const idx = read('server/index.ts');
  assert.ok(idx.includes('連線中斷，座位保留，暫由 AI 接管'), '狼人殺斷線公告');
  assert.ok(idx.includes('已重新連線，接回座位'), '狼人殺接回公告');
  const games = read('server/games.ts');
  assert.ok(games.includes('連線中斷，座位保留，暫由 AI 代打'), '小遊戲斷線公告');
  assert.ok(games.includes('已重新連線，接回座位'), '小遊戲接回公告');
});

const PW = `cj-${randomUUID()}`;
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
    const st = { socket, state: null, joined: false };
    const t = setTimeout(() => rej(new Error('connect timeout')), 20000);
    socket.on('state_update', (p) => { st.state = p; });
    socket.on('state_patch', (p) => { st.state = applyStatePatch(st.state, p); });
    socket.on('joined', () => { st.joined = true; });
    socket.on('connect', () => { socket.emit('join', {}); setTimeout(() => { clearTimeout(t); res(st); }, 300); });
    socket.on('connect_error', (e) => { clearTimeout(t); rej(e); });
  });
}

test('CJ-5 整合：對局中斷線公告座位保留、重連公告接回原座位', async () => {
  const { proc, base } = await spawnTestServer({
    env: {
      JWT_SECRET: randomUUID() + randomUUID(),
      ROOM_PASSWORD_SHA256: createHash('sha256').update(PW).digest('hex'),
      BAN_STORE: 'file',
      BAN_FILE: path.join(os.tmpdir(), `wolf-ban-cj-${process.pid}.json`),
      IDLE_RESET_MS: '600000', WAITING_SEAT_TTL_MS: '600000',
      GEMINI_API_KEY_1: '', GEMINI_API_KEY_2: '',
    },
  });
  const conns = [];
  try {
    const nicks = ['CJ甲', 'CJ乙', 'CJ丙', 'CJ丁', 'CJ戊'];
    for (let i = 0; i < nicks.length; i += 1) {
      const ip = `198.51.110.${10 + i}`;
      const st = await connect(base, await login(base, nicks[i], ip), ip);
      conns.push(st);
      st.socket.emit('sit', { seatIndex: i + 1 });
      await sleep(120);
      st.socket.emit('ready', { ready: true });
    }
    const host = conns[0];
    await waitFor(() => host.state?.self?.isHost === true, { label: '主持就位' });
    host.socket.emit('set_config', {
      config: {
        roles: [
          { roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 },
          { roleId: 'witch', count: 1 }, { roleId: 'hunter', count: 1 },
          { roleId: 'villager', count: 1 },
        ],
        winCondition: 'slaughter_side', sheriffEnabled: false,
        speechSeconds: 60, voteSeconds: 60, nightSeconds: 60,
        guardWitchConflict: 'die', advanceWhenAllReady: false, lastWordsSeconds: 60,
      },
    });
    await waitFor(() => host.state?.canStart === true, { label: '可開局' });
    host.socket.emit('start_game');
    await waitFor(() => host.state?.phase !== 'WAITING', { label: '已開局' });

    const bSeat = conns[1].state.self.seatIndex;
    conns[1].socket.close();
    await waitFor(
      () => host.state?.messages?.some((m) => m.text.includes('CJ乙 連線中斷，座位保留')),
      { label: '斷線公告' },
    );
    const seat = host.state.seats.find((s) => s.index === bSeat);
    assert.equal(seat.online, false, '座位標離線');
    assert.equal(seat.aiTakeover, true, 'AI 接管標示');
    assert.equal(seat.nickname, 'CJ乙', '座位保留不釋放');

    const b2 = await connect(base, await login(base, 'CJ乙', '198.51.110.99'), '198.51.110.99');
    conns.push(b2);
    assert.equal(b2.state.self.seatIndex, bSeat, '接回原座位');
    await waitFor(
      () => host.state?.messages?.some((m) => m.text.includes('CJ乙 已重新連線，接回座位')),
      { label: '接回公告' },
    );
    const seat2 = host.state.seats.find((s) => s.index === bSeat);
    assert.equal(seat2.online, true, '接回後在線');
    assert.equal(seat2.aiTakeover, false, 'AI 接管結束');
  } finally {
    for (const c of conns) { try { c.socket.close(); } catch { /* ignore */ } }
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  }
});
