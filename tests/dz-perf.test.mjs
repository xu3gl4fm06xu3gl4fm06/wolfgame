// DZ 效能/記憶體：無界佇列與快取上限、長局廣播成本守門。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  revokeSession, isSessionRevoked, clearRevokedSessions,
  loadBannedIps, bannedIpList, resetBanForTest,
} from '../dist/server/server/security.js';
import { createInitialState, projectStateFor, pushMessage } from '../dist/server/server/state.js';
import { makeDiffCache, computeDiff } from '../dist/server/server/stateDiff.js';

test('DZ-1 revokedSessions 有上限：灌 6000 筆只留最新 5000', () => {
  clearRevokedSessions();
  for (let i = 0; i < 6000; i += 1) revokeSession(`dz-sid-${i}`);
  assert.equal(isSessionRevoked('dz-sid-0'), false, '最舊被淘汰');
  assert.equal(isSessionRevoked('dz-sid-999'), false);
  assert.equal(isSessionRevoked('dz-sid-1000'), true);
  assert.equal(isSessionRevoked('dz-sid-5999'), true, '最新保留');
  clearRevokedSessions();
});

test('DZ-2 loadBannedIps 不繞過上限 2000', () => {
  resetBanForTest();
  const ips = Array.from({ length: 3000 }, (_, i) => `10.${(i >> 8) & 255}.${i & 255}.1`);
  loadBannedIps(ips);
  assert.ok(bannedIpList().length <= 2000, `實際 ${bannedIpList().length}`);
  resetBanForTest();
});

test('DZ-3 AI/pace 佇列與前端佇列都有硬上限（源碼守門）', () => {
  const ai = fs.readFileSync(new URL('../server/ai.ts', import.meta.url), 'utf8');
  assert.match(ai, /AI_QUEUE_MAX = 24/);
  assert.match(ai, /ai_queue_full/);
  assert.match(ai, /strategiesUsed\.length > 20/);
  const gem = fs.readFileSync(new URL('../server/gemini.ts', import.meta.url), 'utf8');
  assert.match(gem, /PACE_QUEUE_MAX = 32/);
  assert.match(gem, /pace_queue_full/);
  const input = fs.readFileSync(new URL('../src/inputUx.ts', import.meta.url), 'utf8');
  assert.match(input, /queue\.current\.length >= 10/);
  const games = fs.readFileSync(new URL('../server/games.ts', import.meta.url), 'utf8');
  assert.match(games, /分頁 churn 殘留快取清理/);
});

test('DZ-4 前端長局：content-visibility + memo/useMemo 守門', () => {
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /content-visibility: auto/);
  const game = fs.readFileSync(new URL('../src/views/Game.tsx', import.meta.url), 'utf8');
  assert.match(game, /const chatMessages = useMemo/);
  assert.match(game, /aiTakeoverIds/);
  const icons = fs.readFileSync(new URL('../src/components/Icons.tsx', import.meta.url), 'utf8');
  assert.match(icons, /PlayerAvatar = memo/);
  const xmas = fs.readFileSync(new URL('../src/components/Christmas.tsx', import.meta.url), 'utf8');
  assert.match(xmas, /Snowfall = memo/);
  assert.match(xmas, /LightString = memo/);
});

test('DZ-5 長局廣播成本：1000 則/12 人投影+diff 單次 < 20ms，patch 遠小於全量', () => {
  const s = createInitialState();
  s.phase = 'DAY_SPEECH';
  s.seats.forEach((st, i) => {
    st.playerId = `p${i}`; st.nickname = `n${i}`; st.alive = i > 2; st.online = true;
  });
  for (let i = 0; i < 1000; i += 1) {
    pushMessage(s, {
      channel: i % 5 ? 'public_speech' : 'dead_chat',
      senderId: `p${i % 12}`, nickname: 'n', text: 'x'.repeat(200), ts: Date.now(),
    });
  }
  assert.equal(s.messages.length, 1000, '訊息上限 1000');
  const caches = s.seats.map((st) => makeDiffCache(st.playerId, 1, projectStateFor(s, st.playerId)));
  const fullBytes = JSON.stringify(projectStateFor(s, 'p5')).length;
  s.deadline = 12345;
  const t0 = performance.now();
  let patchBytes = 0;
  for (let p = 0; p < 12; p += 1) {
    const r = computeDiff(caches[p], `p${p}`, projectStateFor(s, `p${p}`));
    if (r.kind === 'patch') patchBytes += JSON.stringify(r.patch).length;
  }
  const ms = performance.now() - t0;
  assert.ok(ms < 20, `單次廣播 ${ms.toFixed(2)}ms`);
  assert.ok(patchBytes < fullBytes * 0.05, `patch ${patchBytes}B vs full ${fullBytes}B`);
});
