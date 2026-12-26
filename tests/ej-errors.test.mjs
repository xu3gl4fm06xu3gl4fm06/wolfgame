// EJ 輪：錯誤處理/重連 UX 深挖。
// 真問題：錯誤橫幅永遠不清也關不掉（小遊戲尤其）、ack 無逾時且斷線操作被
// socket.io buffer 到重連後才執行過期操作、「立即重連」在退避計時中是 no-op、
// 伺服器主動切斷永不自動重連、登入 fetch 與 joining 無逾時、等待座位文案過時、
// 切背景回來殭屍連線不校準。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('EJ-1 ackOnce/emitWithAck 語意：逾時只觸發一次、遲到 ack 不覆寫、未連線不送', async () => {
  // ackUx 是 TS，用 esbuild 轉譯後在 node 跑純函數（window 計時器以 globalThis 代替）。
  globalThis.window = globalThis;
  const { transformSync } = await import('esbuild');
  const src = read('src/ackUx.ts');
  const { code } = transformSync(src, { loader: 'ts', format: 'esm' });
  const mod = await import(`data:text/javascript,${encodeURIComponent(code)}`);

  // 逾時
  let timedOut = 0; let got = null;
  const cb = mod.ackOnce((r) => { got = r; }, () => { timedOut += 1; }, 20);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(timedOut, 1, '逾時觸發一次');
  cb({ ok: true });
  assert.equal(got, null, '遲到 ack 不覆寫');
  // 正常回呼不逾時
  let timedOut2 = 0; let got2 = null;
  const cb2 = mod.ackOnce((r) => { got2 = r; }, () => { timedOut2 += 1; }, 20);
  cb2({ ok: true });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(got2, { ok: true });
  assert.equal(timedOut2, 0, '已回呼不逾時');

  // emitWithAck 未連線不送、提示斷線
  const sent = [];
  const sock = { connected: false, emit: (...a) => sent.push(a) };
  let err = null;
  const ok = mod.emitWithAck(sock, 'leave_room', () => {}, (m) => { err = m; });
  assert.equal(ok, false);
  assert.equal(sent.length, 0, '斷線操作不 buffer');
  assert.match(err, /斷線/);
  // 已連線有 payload 形狀
  sock.connected = true;
  assert.equal(mod.emitWithAck(sock, 'uc_vote', { targetId: 'x' }, () => {}, () => {}), true);
  assert.equal(sent[0][0], 'uc_vote');
  assert.deepEqual(sent[0][1], { targetId: 'x' });
  assert.equal(typeof sent[0][2], 'function', 'ack 已包裝');
});

test('EJ-2 App：錯誤橫幅自動消失可關閉、小遊戲校準清錯誤、ack 守衛全覆蓋', () => {
  const app = read('src/App.tsx');
  assert.match(app, /const showError = useCallback/, 'showError 自動消失');
  assert.match(app, /6000/, '6 秒自動消失');
  assert.match(app, /error-banner-close/, '可手動關閉');
  assert.match(app, /role="alert"/, '錯誤 aria alert');
  const uc = app.slice(app.indexOf('const onUcState'));
  assert.match(uc.slice(0, 300), /clearError\(\)/, 'uc 全量校準清舊錯誤');
  const mp = app.slice(app.indexOf('const onMpState'));
  assert.match(mp.slice(0, 300), /clearError\(\)/, 'mp 全量校準清舊錯誤');
  assert.match(app, /目前斷線，恢復連線後再操作/, '斷線不送操作');
  for (const ev of ['close_room', 'leave_room', 'leave_wolf', 'kick_player', 'enter_wolf', 'uc_enter', 'mp_enter']) {
    assert.ok(!app.includes(`typedSocket.emit('${ev}', (ack)`), `${ev} 不再裸 emit 等 ack`);
  }
  const css = read('src/styles.css');
  assert.match(css, /\.error-banner-close/);
});

test('EJ-3 重連：立即重連取消退避、伺服器切斷自動重連、回前景校準', () => {
  const sock = read('src/socket.ts');
  assert.match(sock, /export function forceReconnect/, 'forceReconnect 存在');
  assert.match(sock, /socket\.disconnect\(\);\s*\n\s*socket\.connect\(\);/, '先取消退避再連');
  const app = read('src/App.tsx');
  assert.match(app, /onRetry=\{\(\) => forceReconnect\(\)\}/, '立即重連走 forceReconnect');
  assert.match(app, /reason === 'io server disconnect'/, '伺服器切斷主動重連');
  assert.match(app, /visibilitychange/, '回前景處理');
  assert.match(app, /pageshow/, 'pageshow 處理（bfcache）');
  assert.match(app, /typedSocket\.emit\('request_state'\)/, '回前景全量校準');
});

test('EJ-4 登入/加入逾時與座位文案照現行規則', () => {
  const app = read('src/App.tsx');
  assert.match(app, /AbortController/, '登入 fetch 可中止');
  assert.match(app, /伺服器回應太慢/, '登入逾時文案');
  assert.match(app, /加入房間逾時/, 'joining watchdog');
  assert.match(app, /等待座位保留 30 秒，逾時釋放/, 'CV 30 秒寬限文案');
  assert.ok(!app.includes('大廳座位可能已釋放'), '舊文案已移除');
});

test('EJ-5 各畫面 ack 操作走 emitWithAck（技能逾時解鎖）', () => {
  for (const f of ['src/views/Undercover.tsx', 'src/views/Monopoly.tsx', 'src/views/Game.tsx', 'src/views/Lobby.tsx', 'src/components/AiPanel.tsx']) {
    const s = read(f);
    assert.match(s, /emitWithAck/, `${f} 使用 emitWithAck`);
  }
  const game = read('src/views/Game.tsx');
  assert.match(game, /setSkillSentToken\(null\); setSkillError\(m\)/, '技能逾時/斷線解鎖可重試');
  const uc = read('src/views/Undercover.tsx');
  assert.ok(!uc.includes(', ack)'), '臥底無裸 ack emit');
  const mp = read('src/views/Monopoly.tsx');
  assert.ok(!mp.includes(', ack)'), '大富翁無裸 ack emit');
});
