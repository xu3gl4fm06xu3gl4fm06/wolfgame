// V4 第二輪：模式改名（派對／輕量）、說明書與版權聲明入口、狼頭標誌、BGM 分軌。
// 本檔以靜態檢查為主（原始碼與素材檔），不啟動伺服器；真實流程仍由其他測試涵蓋。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

test('V4U-1 模式改名：對外一律「派對模式／輕量模式」，舊名稱不得殘留', () => {
  const codeFiles = ['src/components/ConfigPanel.tsx', 'src/views/Lobby.tsx', 'src/views/Game.tsx', 'server/state.ts', 'server/game.ts'];
  for (const rel of codeFiles) {
    const txt = read(rel);
    assert.equal(txt.includes('少人模式'), false, `${rel} 不應再有「少人模式」`);
    assert.equal(txt.includes('一般模式'), false, `${rel} 不應再有「一般模式」`);
  }
  // 文件只允許在「改名對照」處提到舊名，且必須同時說明新名
  for (const rel of ['docs/phase4-rules.md', 'README.md']) {
    const txt = read(rel);
    for (const line of txt.split('\n')) {
      if (line.includes('少人模式') || line.includes('一般模式')) {
        assert.ok(line.includes('原') || line.includes('舊'), `${rel} 僅能在改名對照處提到舊名：${line}`);
      }
    }
  }
  assert.ok(read('src/components/ConfigPanel.tsx').includes('派對模式（5 人以上）'));
  assert.ok(read('src/components/ConfigPanel.tsx').includes('輕量模式（3～4 人）'));
  const lobbySrc = read('src/views/Lobby.tsx');
  assert.ok(lobbySrc.includes('輕量模式') && lobbySrc.includes('3～4 人'), '大廳應標示輕量模式與人數');
  assert.ok(read('src/views/Game.tsx').includes('輕量模式'));
  // 內部代號保留 standard／small，文件需說明對應關係
  const rules = read('docs/phase4-rules.md');
  assert.ok(rules.includes("mode: 'standard'") && rules.includes("mode: 'small'"), '文件應保留內部代號對照');
});

test('V4U-2 說明書與版權聲明檔案存在，且內容完整（不是空殼）', () => {
  const manual = read('src/content/manual.md');
  assert.ok(manual.includes('# 暴牙狼人殺｜遊戲說明書'), '說明書標題');
  assert.ok(manual.includes('## 一分鐘看懂'), '說明書應有一分鐘看懂');
  assert.ok(manual.includes('## 3. 角色大全（21 種）'), '說明書應有角色大全');
  assert.ok(manual.includes('| 項目 | 派對模式 | 輕量模式 |'), '說明書應有模式比較表');
  assert.ok(manual.length > 8000, '說明書內容不應被截斷');

  const copyright = read('src/content/copyright.md');
  assert.ok(copyright.includes('# 暴牙狼人殺｜著作權與免責聲明'), '版權聲明標題');
  for (const n of ['第一條', '第二條', '第三條', '第四條', '第五條', '第六條', '第七條', '第八條', '第九條', '第十條']) {
    assert.ok(copyright.includes(n), `版權聲明應有${n}`);
  }
  assert.ok(copyright.includes('生效日期：2026-12-02'), '版權聲明應有生效日期');
});

test('V4U-3 登入頁有「遊玩說明」按鈕，點開可讀說明書；不需登入即可看', () => {
  const entry = read('src/views/Entry.tsx');
  assert.ok(entry.includes('遊玩說明'), '登入頁應有遊玩說明按鈕');
  assert.ok(entry.includes('DocOverlay'), '應以覆蓋面板顯示說明書');
  assert.ok(entry.includes("manual.md?raw"), '說明書內容應由 Markdown 檔載入');
  assert.ok(entry.includes('showManual'), '應有開啟狀態');
  // 說明書在 Entry（登入前）即可開啟：DocOverlay 掛在 Entry 內、不依賴登入
  const overlay = read('src/components/DocOverlay.tsx');
  assert.ok(overlay.includes('role="dialog"'), '應為可存取的對話框');
  assert.ok(overlay.includes('Escape'), '應可按 ESC 關閉');
});

test('V4U-4 登入後最下方有灰色小字「版權申明」，點開顯示聲明', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('版權申明'), 'App 應有版權申明入口');
  assert.ok(app.includes('copyright.md?raw'), '版權內容應由 Markdown 檔載入');
  assert.ok(app.includes('app-copyright'), '應有專用樣式類別');
  const css = read('src/styles.css');
  assert.ok(/\.copyright-link\s*\{[^}]*font-size:\s*0\.78rem/.test(css), '版權申明應為灰色小字');
  assert.ok(/\.copyright-link\s*\{[^}]*color:\s*#6f756d/.test(css), '版權申明應為灰色');
  // 必須在登入後才出現：footer 以 joined 為條件
  assert.ok(/joined\s*&&\s*\(/.test(app), '版權入口應只在已加入後顯示');
});

test('V4U-5 Markdown 渲染器：支援標題／表格／清單／粗體，且不使用 innerHTML', () => {
  const md = read('src/components/Markdown.tsx');
  assert.ok(md.includes("kind: 'table'"), '應支援表格');
  assert.ok(md.includes("kind: 'ul'") && md.includes("kind: 'ol'"), '應支援清單');
  assert.ok(md.includes('md-table'), '表格應有樣式類別');
  assert.ok(md.includes('**'), '應支援粗體語法');
  assert.equal(md.includes('dangerouslySetInnerHTML'), false, '不得使用 innerHTML 注入');
});

test('V4U-6 網站標誌：有狼頭 SVG 與 favicon，登入頁顯示標誌', () => {
  const logo = read('src/components/Logo.tsx');
  assert.ok(logo.includes('<svg'), '標誌應為 SVG');
  assert.ok(logo.includes('aria-label="暴牙狼人殺標誌"'), '應有無障礙名稱');
  assert.ok(logo.includes('暴牙'), '應保留暴牙元素');
  assert.ok(existsSync(path.join(ROOT, 'public/favicon.svg')), '應有 favicon.svg');
  const html = read('index.html');
  assert.ok(html.includes('rel="icon"') && html.includes('/favicon.svg'), 'index.html 應掛 favicon');
  const entry = read('src/views/Entry.tsx');
  assert.ok(entry.includes('Logo'), '登入頁應顯示標誌');
  assert.ok(entry.includes('entry-logo'), '標誌應有樣式類別');
});

test('V4U-7 BGM：兩個模式的大廳都播第二首，進對局一律第一首', () => {
  const bgm = read('src/bgm.ts');
  assert.ok(bgm.includes("main: { url: '/audio/bgm-main.mp3'"), '第一首應為 bgm-main');
  assert.ok(bgm.includes("partyLobby: { url: '/audio/bgm-party-lobby.mp3'"), '第二首應為 bgm-party-lobby');
  assert.ok(bgm.includes('loop = true'), '應循環播放');
  assert.ok(bgm.includes('FADE_OUT_MS') && bgm.includes('FADE_IN_MS'), '切換應有淡入淡出');
  // 音量比前一版大（V6 調整為 0.52 / 0.48）
  assert.ok(/main: \{ url: '\/audio\/bgm-main\.mp3', volume: 0\.[4-5][0-9]/.test(bgm), '第一首音量應調大');
  assert.ok(/partyLobby: \{ url: '\/audio\/bgm-party-lobby\.mp3', volume: 0\.4/.test(bgm), '第二首音量應調大');

  const app = read('src/App.tsx');
  assert.ok(app.includes("state.phase === 'WAITING' ? 'partyLobby' : 'main'"), '大廳第二首、對局第一首');
  assert.equal(/state\.mode === 'small'[^\n]*setBgmScene/.test(app), false, '不得再依模式切換 BGM');

  for (const f of ['public/audio/bgm-main.mp3', 'public/audio/bgm-party-lobby.mp3']) {
    assert.ok(existsSync(path.join(ROOT, f)), `${f} 應存在`);
    assert.ok(statSync(path.join(ROOT, f)).size > 500000, `${f} 應為正常長度的音檔`);
  }
  assert.equal(bgm.includes('wolf-bgm.mp3'), false, '不得再引用舊素材');
});

test('V4U-7b 靜音按鈕只有喇叭圖示，沒有多餘文字', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('<BgmControl />'), 'BGM 控制應為自繪喇叭圖示（V10）');
  const ctl = read('src/components/BgmControl.tsx');
  assert.ok(ctl.includes('IconSpeaker'), '應以自繪喇叭圖示表示狀態');
  assert.ok(ctl.includes('icon-btn mute-btn'), '應為圖示按鈕');
  assert.ok(ctl.includes('aria-label'), '圖示按鈕應有無障礙名稱');
  assert.equal(app.includes('全部靜音（點擊'), false, '不得再有長文字按鈕');
  assert.equal(app.includes('音效／BGM'), false, '不得再有「音效／BGM」標籤文字');
});

test('V4U-8 音效：按鈕不做任何點擊音效；既有情境音效保留', () => {
  const audio = read('src/audio.ts');
  const kinds = /export type SfxKind = ([^;]+);/.exec(audio)?.[1] ?? '';
  assert.ok(kinds.includes("'night'") && kinds.includes("'dawn'") && kinds.includes("'vote'") && kinds.includes("'win'"), '情境音效應保留');
  assert.equal(kinds.includes('click'), false, '不得有按鈕點擊音效');
  assert.equal(kinds.includes('button'), false, '不得有按鈕音效');
  // 不得在全域捕捉點擊事件播放音效
  const srcs = ['src/App.tsx', 'src/views/Entry.tsx', 'src/views/Lobby.tsx', 'src/views/Game.tsx', 'src/components/ConfigPanel.tsx'];
  for (const rel of srcs) {
    const txt = read(rel);
    assert.equal(/addEventListener\(\s*'click'[^)]*playSfx/.test(txt), false, `${rel} 不應有全域點擊音效`);
  }
});

test('V4U-9 建置產物包含新入口（若已 build）', () => {
  const dir = path.join(ROOT, 'dist/client/assets');
  if (!existsSync(dir)) return; // 未 build 時略過（npm test 前通常已 build）
  const js = readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => readFileSync(path.join(dir, f), 'utf8')).join('\n');
  assert.ok(js.includes('遊玩說明'), '前端 bundle 應含遊玩說明按鈕');
  assert.ok(js.includes('版權申明'), '前端 bundle 應含版權申明入口');
  assert.ok(js.includes('派對模式') && js.includes('輕量模式'), '前端 bundle 應使用新模式名稱');
});

test('V4U-10 角色立繪：以程式碼 SVG 繪製（不使用 AI 圖、不使用圖片檔）', () => {
  const avatar = read('src/components/RoleAvatar.tsx');
  assert.ok(avatar.includes('<svg'), '角色立繪應為 SVG');
  assert.ok(avatar.includes('ART'), '每個角色都應有自己的立繪（V10）');
  assert.ok(avatar.includes("werewolf:"), '應包含狼人立繪');
  assert.ok(avatar.includes("seer:"), '應包含預言家立繪');
  assert.ok(avatar.includes('viewBox="0 0 96 96"'), '應為統一尺寸的幾何實色立繪');
  assert.equal(avatar.includes('emoji'), false, '不使用 emoji 當角色圖');
  assert.equal(avatar.includes('.png'), false, '不使用圖片檔');
  assert.equal(existsSync(path.join(ROOT, 'src/components/SeatCard.tsx')), false, '舊座位卡應移除');
});

test('V4U-11 大廳只顯示已入座玩家、加入即自動坐進空位', () => {
  const lobby = read('src/views/Lobby.tsx');
  assert.ok(lobby.includes('seats.filter((s) => s.playerId !== null)'), '只列出已入座者');
  assert.equal(lobby.includes('SeatCard'), false, '不再畫 10 個空位卡');
  assert.ok(lobby.includes("typedSocket.emit('sit', { seatIndex: empty.index })"), '加入時自動坐第一個空位');
  assert.ok(lobby.includes('roster'), '應為玩家名單樣式');
  // 一進來就自動入座＋準備
  const app = read('src/App.tsx');
  assert.ok(app.includes('autoSeatedRef'), 'App 應自動入座');
  assert.ok(app.includes("typedSocket.emit('ready', { ready: true })"), '入座後自動準備');
});

test('V4U-12 訊息自動捲到最新、介面不整頁滾動（分頁＋固定高度）', () => {
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('scrollTop = el.scrollHeight'), '發言訊息應自動捲到底');
  assert.ok(game.includes('chatRef'), '應有聊天捲動容器');
  assert.ok(game.includes('mobile-tabs'), '應有手機分頁');
  const lobby = read('src/views/Lobby.tsx');
  assert.ok(lobby.includes('scrollTop = el.scrollHeight'), '大廳聊天也應自動捲到底');
  const css = read('src/styles.css');
  assert.ok(/\.app-root\s*\{[^}]*height:\s*100dvh/.test(css), '整個 App 應固定視窗高度');
  assert.ok(/\.app-root\s*\{[^}]*overflow:\s*hidden/.test(css), '整頁不應滾動');
  assert.ok(css.includes('@media (max-width: 1024px)'), '手機／平板應切換成分頁');
});

test('V4U-13 版面骨架：網格列高固定、對齊 stretch，訊息不會被壓成 0 高', () => {
  const css = read('src/styles.css');
  assert.ok(/\.game-grid\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\)/.test(css), '對局網格要有明確列高');
  assert.ok(/\.lobby-grid\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\)/.test(css), '大廳網格要有明確列高');
  assert.ok(/\.game-grid\s*\{[^}]*align-items:\s*stretch/.test(css), '對局網格要 stretch（避免舊 align-items:start 壓扁）');
  assert.ok(/\.lobby-grid\s*\{[^}]*align-items:\s*stretch/.test(css), '大廳網格要 stretch');
  assert.ok(css.includes('.chat-scroll { flex: 1; min-height: 0; overflow-y: auto'), '聊天區要能撐滿並內部滾動');
  assert.ok(css.includes('@media (max-width: 1024px)'), '手機／平板分頁斷點');
});

test('V4U-14 手機行動分頁可看到最新一則發言（AI 發言不會看不到）', () => {
  const game = read('src/views/Game.tsx');
  assert.ok(game.includes('latest-line'), '行動分頁應有最新發言條');
  assert.ok(game.includes('chatMessages[chatMessages.length - 1]'), '要取最後一則訊息');
  assert.ok(game.includes("setTab('chat')"), '點擊可跳到訊息分頁');
  const css = read('src/styles.css');
  assert.ok(/\.latest-line\s*\{[^}]*display:\s*none/.test(css), '桌機隱藏（桌機三欄已看得到）');
  assert.ok(/@media \(max-width: 1024px\)[\s\S]*\.latest-line\s*\{\s*display:\s*block/.test(css), '手機顯示');
});

test('V4U-15 BGM 兩首沒有再顛倒：第一首較短（182 秒）、第二首較長（218 秒）', () => {
  const main = statSync(path.join(ROOT, 'public/audio/bgm-main.mp3')).size;
  const lobby = statSync(path.join(ROOT, 'public/audio/bgm-party-lobby.mp3')).size;
  // 160kbps：182 秒 ≈ 4.27MB、218 秒 ≈ 5.37MB
  assert.ok(main > 3.9e6 && main < 4.7e6, `第一首大小應約 4.2MB，實際 ${main}`);
  assert.ok(lobby > 4.9e6 && lobby < 5.8e6, `第二首大小應約 5.3MB，實際 ${lobby}`);
  assert.ok(lobby > main, '第二首（218 秒）應比第一首（182 秒）長');
});
