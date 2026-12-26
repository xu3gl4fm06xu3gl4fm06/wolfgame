// DU 聊天/公告稽核：未入座旁聽、洩詞聊天、離線發言、控制字元、公告洗版、捲動上限。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { sanitizeChatText, validatePayload } from '../dist/server/server/security.js';
import { assertLobbyChatAllowed } from '../dist/server/server/middleware.js';
import { createInitialState, projectStateFor, pushMessage } from '../dist/server/server/state.js';
import { GamesManager } from '../dist/server/server/games.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');

function miniManager() {
  const emitted = [];
  const gm = new GamesManager({
    io: { to: (sid) => ({ emit: (...a) => emitted.push([sid, ...a]) }) },
    getSocketIds: () => new Map([['h', new Set(['s1'])], ['g', new Set(['s2'])]]),
    addSocketId: () => {},
    wolfInGameSeated: () => false,
    releaseWolfSeat: () => {},
    broadcastWolf: () => {},
  });
  return { gm, emitted };
}

test('DU-1 聊天文字：空白/換行/bidi/零寬擋下，正常文字 trim 後放行', () => {
  assert.equal(sanitizeChatText('  你好  ', 500), '你好');
  assert.equal(sanitizeChatText('   ', 500), null, '純空白不送空白泡泡');
  assert.equal(sanitizeChatText('', 500), null);
  assert.equal(sanitizeChatText('好\n系統：遊戲結束', 500), null, '換行偽造公告');
  assert.equal(sanitizeChatText('好\u202E反轉', 500), null, 'bidi 覆寫');
  assert.equal(sanitizeChatText('好\u200B藏字', 500), null, '零寬字元');
  assert.equal(sanitizeChatText(123, 500), null, '型別不對');
  const meta = { phase: 'DAY_SPEECH', round: 1, phaseToken: 1 };
  assert.equal(validatePayload('speak', { ...meta, text: '  ' }).ok, false);
  assert.equal(validatePayload('chat_lobby', { text: 'x\n系統：x' }).ok, false);
  assert.equal(validatePayload('chat_dead', { text: '  遺言  ' }).value.text, '遺言');
  assert.equal(validatePayload('ghost_reply', { text: '\u202E' }).ok, false);
});

test('DU-2 狼人殺：未入座不可大廳聊天、投影不給聊天/公告', () => {
  assert.equal(assertLobbyChatAllowed({ phase: 'WAITING', seats: [] }, 'hub1').ok, false, 'hub 未入座');
  assert.equal(assertLobbyChatAllowed({ phase: 'WAITING', seats: [{ playerId: 'p1' }] }, 'p1').ok, true);
  const s = createInitialState();
  s.seats[0].playerId = 'p1'; s.seats[0].nickname = '甲';
  pushMessage(s, { channel: 'public_speech', senderId: 'p1', nickname: '甲', text: '我是預言家', ts: 1 });
  pushMessage(s, { channel: 'system_log', senderId: null, nickname: null, text: '天亮了', ts: 2 });
  assert.equal(projectStateFor(s, 'hub1').messages.length, 0, '未入座不可旁聽發言與公告');
  assert.equal(projectStateFor(s, 'p1').messages.length, 2, '入座者照常看');
  const bc = read('server/broadcast.ts');
  assert.ok(bc.includes('if (!seat) continue;'), '增量廣播同樣只給入座者');
  assert.ok(bc.includes('entry.msgKeys.splice(0, entry.msgKeys.length - 1000)'), 'diff 快取 msgKeys 有上限');
  // 全量投影不洩 ghostViewers
  s.ghostPair = ['p1', 'p2'];
  pushMessage(s, { channel: 'ghost_chat', senderId: 'p1', nickname: '甲', text: '私聊', ts: 3, ghostViewers: ['p1', 'p2'] });
  const ghost = projectStateFor(s, 'p1').messages.find((m) => m.channel === 'ghost_chat');
  assert.ok(ghost && !('ghostViewers' in ghost), '全量投影剝除 ghostViewers');
});

test('DU-3 臥底聊天不可明示自己的詞；離線不可發言；控制字元擋下', () => {
  const { gm } = miniManager();
  gm.ucEnter('h', '主持', 's1');
  gm.ucEnter('g', '客人', 's2');
  gm.ucFillAi('h');
  gm.ucReady('h', true); gm.ucReady('g', true);
  assert.equal(gm.ucStartGame('h').ok, true);
  const word = gm.uc.words.h;
  const before = gm.uc.messages.length;
  gm.ucChat('h', `我的詞是${word}`);
  assert.equal(gm.uc.messages.length, before, '聊天打自己的詞被擋（繞過 describe 防洩）');
  gm.ucChat('h', '這東西夜市很常見');
  assert.equal(gm.uc.messages.length, before + 1, '正常聊天放行');
  // 節流 1 秒：直接改 lastChatAt 繞過等待（私有欄位，測試專用）
  gm.lastChatAt?.clear?.();
  gm.ucChat('h', '好\u202E統系');
  assert.equal(gm.uc.messages.length, before + 1, 'bidi 擋下');
  gm.lastChatAt?.clear?.();
  gm.ucLeave('h'); // 對局中離開 -> AI 代打
  const afterLeave = gm.uc.messages.length;
  gm.ucChat('h', '場外指揮');
  assert.equal(gm.uc.messages.length, afterLeave, '離線（AI 代打中）不可場外發言');
  // 重複 leave 不洗公告
  gm.ucLeave('h'); gm.ucLeave('h');
  assert.equal(gm.uc.messages.length, afterLeave, '重複 leave 不重複公告');
});

test('DU-4 大富翁聊天型別/長度：物件不轉字串、超長不截斷硬送', () => {
  const { gm } = miniManager();
  gm.mpEnter('h', '主持', 's1');
  const before = gm.mp.messages.length;
  gm.mpChat('h', { toString: () => '偽造' });
  gm.mpChat('h', 'x'.repeat(201));
  gm.mpChat('h', '   ');
  assert.equal(gm.mp.messages.length, before, '非字串/超長/空白都不進聊天');
  gm.mpChat('h', '  正常一句  ');
  assert.equal(gm.mp.messages.at(-1).text, '正常一句');
  const idx = read('server/index.ts');
  assert.ok(idx.includes("games.mpChat(pid, typeof p.text === 'string' ? p.text : '')"), 'mp_chat 型別比照 uc_chat');
});

test('DU-5 前端：訊息達上限仍捲動/提示、key 用訊息 id', () => {
  const hook = read('src/useFeedScroll.ts');
  assert.ok(hook.includes('prevLastKeyRef') && hook.includes('lastKey !== prevLastKeyRef.current'),
    '以最後一則 id 判定新訊息，不只看長度');
  // EE：三處訊息流收斂到共用 FeedList，key 穩定性改驗該元件＋幽靈私聊。
  assert.ok(read('src/components/FeedList.tsx').includes('key={m.id ??'), 'FeedList 訊息 key 穩定');
  assert.ok(read('src/views/Game.tsx').includes('key={m.id ??'), '幽靈私聊 key 穩定');
});
