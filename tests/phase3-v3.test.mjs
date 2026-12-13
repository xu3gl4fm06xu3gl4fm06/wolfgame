// V3 規則／資產檢查：把第 19～26 項中「可用靜態檢查保證」的部分固定下來，
// 避免日後改動時無聲回歸。這裡只讀檔案，不啟動伺服器。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

// ---------- 第 21 項：9 個 AI 角色名單與正確寫法 ----------
test('V3-1 AI 角色名單為 9 位，且使用查證後的正確名稱', () => {
  const src = read('server/aiPersonas.ts');
  const expected = [
    '綠谷出久', '爆豪勝己', '殺老師', '赤羽業', '潮田渚',
    '竈門炭治郎', '我妻善逸', '艾連·葉卡', '成振宇',
  ];
  for (const name of expected) {
    assert.ok(src.includes(`displayName: '${name}'`), `應包含角色 ${name}`);
  }
  // V4：名稱必須是「竈門炭治郎」，不是「灶門」
  assert.equal(src.includes('灶門'), false, '不得使用錯誤的「灶門」');
  // V4：依原作分組排序（MHA → 暗殺教室 → 鬼滅 → 進巨 → 我獨自升級）
  const order = expected.map((n) => src.indexOf(`displayName: '${n}'`));
  assert.deepEqual(order.slice().sort((a, b) => a - b), order, '角色必須依原作分組排序');
  const works = ['我的英雄學院', '暗殺教室', '鬼滅之刃', '進擊的巨人', '我獨自升級'];
  const workPos = works.map((w) => src.indexOf(`work: '${w}'`));
  assert.deepEqual(workPos.slice().sort((a, b) => a - b), workPos, '作品分組順序：MHA→暗殺教室→鬼滅→進巨→我獨自升級');
  // 使用者原寫的「陳振宇」查無《我獨自升級》依據，不得當成正式名稱；
  // 只允許出現在「說明這是誤寫」的註解裡。
  const asName = /displayName: '陳振宇'/.test(src);
  assert.equal(asName, false, '「陳振宇」不得作為角色顯示名稱（查證為誤寫，正名為「成振宇」）');
  assert.ok(src.includes('陳振宇'), '應保留一處說明「陳振宇」為誤寫的註記，避免日後又被改回去');

  const count = (src.match(/^\s{2}\{/gm) ?? []).length;
  assert.ok(count >= 9, `AI_PERSONAS 至少應有 9 筆資料，實際 ${count}`);
});

test('V3-2 每個 AI 角色都有可用的系統提示詞與範例台詞（Gemini 失敗時可降級）', () => {
  const src = read('server/aiPersonas.ts');
  assert.ok(src.includes('export function buildPersonaSystemPrompt'), '應提供 buildPersonaSystemPrompt');
  assert.ok(src.includes('sampleLines'), '每個角色應有 sampleLines 作為降級台詞');
  // 提示詞要明確要求「一則訊息講完、不冗長、不演設定」
  assert.ok(/簡短|精簡|一則|40 字|40字/.test(src), '提示詞應要求發言精簡');
});

// ---------- 第 25 項：Gemini 金鑰只能在伺服端、不得硬編碼 ----------
test('V3-3 Gemini 金鑰只從環境變數讀取，程式碼中不得出現任何金鑰字面值', () => {
  const src = read('server/gemini.ts');
  assert.ok(src.includes('process.env.GEMINI_API_KEY_1'), '應從 GEMINI_API_KEY_1 讀取');
  assert.ok(src.includes('process.env.GEMINI_API_KEY_2'), '應從 GEMINI_API_KEY_2 讀取');
  // 不得出現 AQ. 開頭的金鑰字面值
  assert.equal(/AQ\.[A-Za-z0-9_-]{20,}/.test(src), false, '不得硬編碼 AQ. 金鑰');
  // 不得走前端：整個 src/ 目錄不可出現金鑰讀取
  const clientFiles = ['src/App.tsx', 'src/audio.ts', 'src/bgm.ts', 'src/socket.ts'];
  for (const f of clientFiles) {
    if (!existsSync(path.join(ROOT, f))) continue;
    const c = read(f);
    assert.equal(c.includes('GEMINI_API_KEY'), false, `${f} 不得讀取 Gemini 金鑰`);
    assert.equal(/AQ\.[A-Za-z0-9_-]{20,}/.test(c), false, `${f} 不得包含金鑰字面值`);
  }
});

test('V3-4 使用官方指定的最便宜最快模型，且 429 走 backoff、只有 401/403 才換 key', () => {
  const src = read('server/gemini.ts');
  assert.ok(src.includes('gemini-3.5-flash-lite'), '應使用 gemini-3.5-flash-lite（官方 fastest, lowest-cost）');
  assert.ok(src.includes('x-goog-api-key'), '應使用官方建議的 x-goog-api-key 標頭');
  assert.ok(/401/.test(src) && /403/.test(src), '401/403 才切換備援金鑰');
  assert.ok(/429/.test(src), '429 應以 backoff 重試同一把金鑰');
  // 必須在原始碼記錄「配額以專案為單位，輪替不是增加額度的手段」
  assert.ok(/per project/i.test(src), '應註明官方「配額以專案為單位」的限制');
  assert.ok(/Google APIs Terms|4\(d\)|circumvent/.test(src), '應註明不得以多金鑰規避配額的條款依據');
});

// ---------- 第 22 項：全站改名「暴牙狼人殺」 ----------
test('V3-5 網站標題與入口標題皆為「暴牙狼人殺」，不得再有「私人狼人殺」', () => {
  const html = read('index.html');
  assert.ok(html.includes('<title>暴牙狼人殺</title>'), 'index.html 標題應為「暴牙狼人殺」');
  const entry = read('src/views/Entry.tsx');
  assert.ok(entry.includes('暴牙遊戲室'), 'V11 入口頁標題應為「暴牙遊戲室」');
  for (const f of ['index.html', 'src/views/Entry.tsx', 'package.json']) {
    assert.equal(read(f).includes('私人狼人殺'), false, `${f} 不得再出現「私人狼人殺」`);
  }
});

// ---------- 第 24 項：陰森低對比配色 ----------
test('V3-6 配色為陰森低對比：不得使用鮮豔高飽和色', () => {
  const css = read('src/styles.css');
  // 舊版的亮藍／亮綠／亮黃等明顯高對比色不得再出現
  const banned = ['#6ea8fe', '#3b82f6', '#4ade80', '#fbbf24', '#f87171', '#c4b5fd', '#86efac', '#fcd34d'];
  for (const c of banned) {
    assert.equal(css.includes(c), false, `不得使用舊版鮮豔色 ${c}`);
  }
  // 底色應為近黑（明度低）
  const m = css.match(/--bg:\s*(#[0-9a-fA-F]{6})/);
  assert.ok(m, '應定義 --bg');
  const hex = m[1];
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  assert.ok((r + g + b) / 3 < 40, `底色應為近黑，實際 ${hex}`);
});

// ---------- 第 23 項（V4 更新）：BGM 素材存在、已裁尾，且依模式分軌 ----------
test('V3-7 BGM 素材存在、為專案內檔案，且已裁尾（V4：兩首分軌）', () => {
  const main = path.join(ROOT, 'public/audio/bgm-main.mp3');
  const lobby = path.join(ROOT, 'public/audio/bgm-party-lobby.mp3');
  assert.ok(existsSync(main), '應有處理過的 BGM 素材 public/audio/bgm-main.mp3');
  assert.ok(existsSync(lobby), '應有派對模式大廳 BGM public/audio/bgm-party-lobby.mp3');
  assert.ok(statSync(main).size > 100000, 'BGM 檔案不應為空');
  assert.ok(statSync(lobby).size > 100000, '大廳 BGM 檔案不應為空');
  const src = read('src/bgm.ts');
  assert.ok(src.includes('/audio/bgm-main.mp3'), 'BGM 模組應指向第一首');
  assert.ok(src.includes('/audio/bgm-party-lobby.mp3'), 'BGM 模組應指向第二首');
  assert.ok(src.includes('loop'), 'BGM 應循環播放');
  assert.ok(src.includes("'partyLobby'"), '應有派對大廳場景');
  // 進密碼畫面之前不得播放：App 在未登入時呼叫 stopBgm、登入後依模式設定場景
  const app = read('src/App.tsx');
  assert.ok(app.includes('setBgmScene'), 'App 應在進房後依模式／相位設定 BGM 場景');
  assert.ok(app.includes('stopBgm'), 'App 應在回入口時呼叫 stopBgm');
});

// ---------- 第 19 項：永久 Ban 的儲存與不可快取 ----------
test('V3-8 永久黑名單使用免費外部儲存，且 Ban 頁不可被快取繞過', () => {
  const store = read('server/banStore.ts');
  assert.ok(store.includes('api.github.com'), '應以 GitHub Contents API 作為免費永久儲存');
  assert.ok(store.includes('BAN_STORE_TOKEN'), '權杖只從環境變數讀取');
  assert.equal(/ghp_[A-Za-z0-9]{20,}/.test(store), false, '不得硬編碼 GitHub 權杖');

  const idx = read('server/index.ts');
  assert.ok(idx.includes('no-store'), 'Ban 回應必須 no-store');
  assert.ok(idx.includes('Clear-Site-Data'), 'Ban 回應應清掉前端快取');
  assert.ok(idx.includes('loadBannedIps'), '啟動時應載入永久黑名單');
  assert.ok(idx.includes('persistBan'), '封鎖時應寫回永久儲存');
});

// ---------- 第 20 項：AI 不可作弊、不搶主持、一輪一則 ----------
test('V3-9 AI 只使用合法資訊（不偷看他人角色），且不可成為主持人', () => {
  const ai = read('server/ai.ts');
  // 只讀公開頻道
  assert.ok(ai.includes("'system_log'") && ai.includes("'public_speech'"), 'AI 應只讀公開頻道');
  assert.equal(ai.includes('dead_chat'), false, 'AI 不得讀死者頻道');
  assert.equal(ai.includes('ghost_chat'), false, 'AI 不得讀幽靈私聊');
  // 不可用 revealedRoles / 他人 role 做決策
  assert.equal(ai.includes('revealedRoles'), false, 'AI 不得讀取全員角色表');

  const st = read('server/state.ts');
  assert.ok(st.includes('seat.isAi !== true'), 'AI 不得被指派為主持人');
});

test('V3-10 AI 發言一輪只送一則，且一定推進流程（不會卡局）', () => {
  const idx = read('server/index.ts');
  assert.ok(idx.includes('SPEECH_NEXT'), 'AI 發言後應推進到下一位');
  assert.ok(idx.includes('LAST_WORDS_NEXT'), 'AI 遺言後應推進');
  assert.ok(idx.includes('broadcastMessage'), 'AI 訊息應與真人一樣廣播給前端');
  assert.ok(idx.includes('onActionComplete'), 'AI 行動後應觸發提前推進，避免乾等計時器');
});

// ---------- 流程正確性：夜晚死訊後必須回到白天討論與投票 ----------
test('V3-11 夜晚有人出局後，遺言結束應回到白天發言（不可直接跳回夜晚）', () => {
  const game = read('server/game.ts');
  assert.ok(game.includes('dayPhaseDoneThisRound'), '應有「本輪已進白天」旗標');
  assert.ok(
    /!state\.dayPhaseDoneThisRound[\s\S]{0,200}DAY_SPEECH/.test(game),
    'CHECK_WIN 後若尚未進白天，應先進 DAY_SPEECH',
  );
  const types = read('shared/types.ts');
  assert.ok(types.includes('dayPhaseDoneThisRound'), 'RoomState 應有此欄位');
});

// ---------- 高階玩法：靈魂互換（主持人開關 + 一局一次 + 規則文件） ----------
test('V3-12 靈魂互換：主持人可開關、預設關閉、一局只發動一次、機率 50% 起每次 +5%', () => {
  const types = read('shared/types.ts');
  assert.ok(/soulSwap:\s*boolean/.test(types), 'GameConfig 應有 soulSwap 開關');
  assert.ok(/soulSwapCount:\s*number/.test(types), 'RoomState／PublicState 應有 soulSwapCount');

  const constants = read('shared/constants.ts');
  assert.ok(/soulSwap:\s*false/.test(constants), '預設必須關閉（主持人自行開啟）');
  assert.ok(constants.includes('SOUL_SWAP_BASE_PCT = 50'), '第一次抽取應為 50%');
  assert.ok(constants.includes('SOUL_SWAP_STEP_PCT = 5'), '每次應 +5%');
  assert.ok(/Math\.min\(100,/.test(constants), '機率必須夾在 100% 以內');

  const game = read('server/game.ts');
  assert.ok(game.includes('state.soulSwapCount === 0'), '一局只會發動一次：抽中後不得再抽');
  assert.ok(/state\.round >= 2/.test(game), '第一次抽取不得早於進入第 2 夜');
  assert.ok(/soulSwapChancePct\(state\.round - 1\)/.test(game), '機率必須依「第幾次抽取」計算');

  // 只換存活玩家：已出局者角色凍結
  assert.ok(game.includes('livingPlayers(state)'), '互換對象應為存活玩家');

  // 「跟人不跟角色」：這些欄位不得出現在搬移清單裡
  const swapFn = game.slice(game.indexOf('export function applySoulSwap'));
  const body = swapFn.slice(0, swapFn.indexOf('\nfunction shuffleCopy'));
  for (const keep of ['state.lovers', 'state.idiotRevealed', 'state.beautyCharmTarget', 'state.silencedNextDay', 'state.ghostPair', 'state.substituteId']) {
    assert.equal(body.includes(`${keep} = move(`), false, `${keep} 屬於「跟人」，不得搬移`);
  }
  for (const move of ['state.seerHistory', 'state.detectiveUsed', 'state.knightDuelUsed', 'state.elderSilenceUsed', 'state.ghostUsed']) {
    assert.ok(body.includes(`${move} = move(`), `${move} 屬於「跟角色」，必須搬移`);
  }
});

test('V3-13 靈魂互換前端：主持人大廳有開關、對局頁有公開提示、設定往返不丟欄位', () => {
  const panel = read('src/components/ConfigPanel.tsx');
  assert.ok(panel.includes('soulSwap'), 'ConfigPanel 應有主持人開關');
  assert.ok(panel.includes('靈魂互換'), '開關文字應為「靈魂互換」');

  const helpers = read('src/helpers.ts');
  assert.ok(/soulSwap:\s*base\.soulSwap === true/.test(helpers), 'withRoles 必須保留 soulSwap，否則每次改角色都會被重設');

  const gameView = read('src/views/Game.tsx');
  assert.ok(gameView.includes('soulSwapCount'), '對局頁應顯示靈魂互換提示');

  const security = read('server/security.ts');
  assert.ok(security.includes('c.soulSwap'), 'set_config 白名單應接受 soulSwap（舊前端省略時視為關閉）');

  const doc = read('docs/phase3-v3-rules.md');
  assert.ok(doc.includes('靈魂互換'), '規則文件應有靈魂互換章節');
  assert.ok(doc.includes('跟人不跟角色'), '規則文件應寫明「跟人不跟角色」裁決');
  assert.ok(doc.includes('一局只會發動一次'), '規則文件應寫明一局只發動一次');
  assert.ok(doc.includes('自訂玩法'), '規則文件應標明這是自訂玩法、非官方規則');
});
