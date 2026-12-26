// DB 輪：主持設定／房間管理稽核（踢人／關房／設定邊界）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createInitialState, canStartGame, cloneConfig, compactSeatsAfterExit, releaseSeat } from '../dist/server/server/state.js';
import { validatePayload } from '../dist/server/server/security.js';
import { clearAiSeats, fillWithAi } from '../dist/server/server/ai.js';
import { GamesManager } from '../dist/server/server/games.js';
import { DEFAULT_CONFIG } from '../dist/server/shared/constants.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

function seat(s, i, pid, opts = {}) {
  const seat = s.seats[i];
  Object.assign(seat, {
    playerId: pid, nickname: pid, online: true, ready: true,
    isHost: false, isAi: false, presence: 'wolf', ...opts,
  });
  return seat;
}

test('DB-1 canStartGame 對局中／結算一律 false，等待才查人數', () => {
  const s = createInitialState();
  for (let i = 0; i < 9; i += 1) seat(s, i, `p${i}`, { isHost: i === 0 });
  s.configDraft = structuredClone(DEFAULT_CONFIG); // 9 張
  assert.equal(canStartGame(s).ok, true, '等待＋人數符合可開');
  s.phase = 'DAY_SPEECH';
  assert.equal(canStartGame(s).ok, false, '對局中不可再開（ready 仍 true 也不行）');
  s.phase = 'GAME_OVER';
  assert.equal(canStartGame(s).ok, false, '結算不可直接開，要先回大廳');
});

test('DB-2 cloneConfig 白名單：夾帶的額外欄位不存不廣播', () => {
  const cfg = {
    ...structuredClone(DEFAULT_CONFIG),
    junk: 'x'.repeat(100000),
    roles: DEFAULT_CONFIG.roles.map((r) => ({ ...r, evil: 'y'.repeat(1000) })),
  };
  const out = cloneConfig(cfg);
  assert.equal('junk' in out, false, '頂層額外欄位被丟棄');
  assert.ok(out.roles.every((r) => !('evil' in r)), 'roles 額外欄位被丟棄');
  assert.deepEqual(Object.keys(out).sort(), Object.keys(DEFAULT_CONFIG).sort(), '只剩 GameConfig 欄位');
  assert.equal(cloneConfig(null), null);
});

test('DB-3 設定秒數須整數、題目擋控制字元', () => {
  const base = structuredClone(DEFAULT_CONFIG);
  assert.equal(validatePayload('set_config', { config: base }).ok, true);
  assert.equal(validatePayload('set_config', { config: { ...base, speechSeconds: 0.5 } }).ok, false, '發言小數秒拒絕');
  assert.equal(validatePayload('set_config', { config: { ...base, voteSeconds: 1.5 } }).ok, false, '投票小數秒拒絕');
  assert.equal(validatePayload('set_config', { config: { ...base, smallDiscussSeconds: 60.5 } }).ok, false, '討論小數秒拒絕');
  assert.equal(validatePayload('set_config', { config: { ...base, speechSeconds: 0 } }).ok, true, '0 不限時仍合法');
  assert.equal(validatePayload('set_config', { config: { ...base, smallTopic: '正常題目' } }).ok, true);
  assert.equal(validatePayload('set_config', { config: { ...base, smallTopic: '壞\n題目' } }).ok, false, '題目換行拒絕');
  assert.equal(validatePayload('set_config', { config: { ...base, smallTopic: '壞\u202E題目' } }).ok, false, '題目 bidi 拒絕');
});

test('DB-4 替補標記指向的人離座後清除', () => {
  const s = createInitialState();
  seat(s, 0, 'host', { isHost: true });
  const sub = seat(s, 1, 'sub');
  seat(s, 2, 'p3');
  s.substituteId = 'sub';
  releaseSeat(sub);
  compactSeatsAfterExit(s, 2, false);
  assert.equal(s.substituteId, null, '被踢／離座後標記清除');
  // 還在座位上不誤清
  s.substituteId = 'p3';
  compactSeatsAfterExit(s, 1, false);
  assert.equal(s.substituteId, 'p3');
});

test('DB-5 移除 AI 補號連續、主持保留、替補 AI 標記清除', () => {
  const s = createInitialState();
  seat(s, 0, 'host', { isHost: true });
  fillWithAi(s, ['midoriya_izuku', 'bakugo_katsuki']);
  seat(s, 3, 'guest');
  const aiId = s.seats[1].playerId;
  s.substituteId = aiId;
  assert.equal(clearAiSeats(s), 2);
  const seated = s.seats.filter((x) => x.playerId !== null);
  assert.deepEqual(seated.map((x) => x.index), [1, 2], '座位補號連續不留洞');
  assert.deepEqual(seated.map((x) => x.playerId), ['host', 'guest']);
  assert.equal(seated[0].isHost, true, '主持保留');
  assert.equal(s.substituteId, null, '替補 AI 被移除標記清除');
  assert.equal(clearAiSeats(s), 0, '沒有 AI 回 0');
});

function miniManager() {
  const emitted = [];
  const gm = new GamesManager({
    io: { to: () => ({ emit: (...a) => emitted.push(a) }) },
    getSocketIds: () => new Map(),
    addSocketId: () => {},
    wolfInGameSeated: () => false,
    releaseWolfSeat: () => {},
    broadcastWolf: () => {},
  });
  return { gm, emitted };
}

test('DB-6 小遊戲補位／移除 AI no-op 回錯誤、大富翁同模式不洗公告', () => {
  const { gm } = miniManager();
  assert.equal(gm.ucEnter('h', '主持', 's1').ok, true);
  assert.equal(gm.ucClearAi('h').ok, false, '沒有 AI 移除回錯誤');
  assert.equal(gm.ucFillAi('h').ok, true, '補滿 10 人');
  assert.equal(gm.uc.seats.length, 10);
  const before = gm.uc.messages.length;
  assert.equal(gm.ucFillAi('h').ok, false, '已滿座再補位回錯誤');
  assert.equal(gm.uc.messages.length, before, 'no-op 不洗公告');
  assert.equal(gm.ucClearAi('h').ok, true);
  assert.equal(gm.uc.seats.length, 1);

  assert.equal(gm.mpEnter('h', '主持', 's1').ok, true);
  const speed = gm.mp.speed;
  const msgs = gm.mp.messages.length;
  gm.mpSetSpeed('h', speed); // 點已選中的模式
  assert.equal(gm.mp.messages.length, msgs, '同模式不重複公告');
  gm.mpSetSpeed('h', speed === 'quick' ? 'standard' : 'quick');
  assert.equal(gm.mp.messages.length, msgs + 1, '切換模式才公告');
  gm.mpSetSpeed('guest', 'quick'); // 非主持
  assert.notEqual(gm.mp.speed, undefined);
});

test('DB-7 關房／被踢不拉走小遊戲畫面、大廳顯示系統公告、踢人有公告', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes("const inWolf = viewRef.current === 'lobby' || viewRef.current === 'game';"),
    'room_closed/kicked 有 view 守衛');
  assert.ok(app.includes('if (!inWolf) return;'), '不在狼人殺層不切畫面不跳 toast');
  const lobby = read('src/views/Lobby.tsx');
  assert.ok(lobby.includes("m.channel === 'lobby_chat' || m.channel === 'system_log'"),
    '大廳訊息流含系統公告');
  assert.ok(read('src/components/FeedList.tsx').includes('feed-system'), '系統公告中央顯示（EE 共用 FeedList）');
  const index = read('server/index.ts');
  assert.ok(index.includes('被主持人移出大廳。'), '踢人寫系統公告給留下來的人');
  assert.ok(index.includes('JSON.stringify(cfg) === JSON.stringify(state.configDraft)'),
    '相同設定不重廣播');
  assert.ok(index.includes('if (state.substituteId === data.playerId) return;'),
    '重複指定替補 no-op');
});
