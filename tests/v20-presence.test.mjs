// V20 Bug 2：主頁狼人殺卡人數只算已進入狼人殺等待大廳的其他在線玩家。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, projectStateFor } from '../dist/server/server/state.js';

function seat(s, i, pid, { online = true, presence = 'hub' } = {}) {
  s.seats[i].playerId = pid;
  s.seats[i].nickname = pid;
  s.seats[i].online = online;
  s.seats[i].ready = true;
  s.seats[i].presence = presence;
}

test('V20-P1 自己一人在主頁：count=0（不把自己算成「1 人在大廳等你」）', () => {
  const s = createInitialState();
  seat(s, 0, 'me', { presence: 'hub' });
  assert.equal(projectStateFor(s, 'me').wolfLobbyWaitingCount, 0);
});

test('V20-P2 他人 presence=wolf 才計數，回 hub 扣掉', () => {
  const s = createInitialState();
  seat(s, 0, 'me', { presence: 'hub' });
  seat(s, 1, 'other1', { presence: 'hub' });
  seat(s, 2, 'other2', { presence: 'wolf' });
  assert.equal(projectStateFor(s, 'me').wolfLobbyWaitingCount, 1);
  s.seats[1].presence = 'wolf';
  assert.equal(projectStateFor(s, 'me').wolfLobbyWaitingCount, 2);
  s.seats[2].presence = 'hub';
  assert.equal(projectStateFor(s, 'me').wolfLobbyWaitingCount, 1);
});

test('V20-P3 自己 presence=wolf 不把自己算給自己', () => {
  const s = createInitialState();
  seat(s, 0, 'me', { presence: 'wolf' });
  seat(s, 1, 'other', { presence: 'wolf' });
  assert.equal(projectStateFor(s, 'me').wolfLobbyWaitingCount, 1);
  assert.equal(projectStateFor(s, 'other').wolfLobbyWaitingCount, 1);
});

test('V20-P4 非 WAITING 時 count=0；離線者不計；新座位預設 hub', () => {
  const s = createInitialState();
  seat(s, 0, 'me', { presence: 'hub' });
  seat(s, 1, 'other', { presence: 'wolf' });
  seat(s, 2, 'offline', { presence: 'wolf', online: false });
  assert.equal(projectStateFor(s, 'me').wolfLobbyWaitingCount, 1, '離線者不計');
  s.phase = 'DAY_SPEECH';
  assert.equal(projectStateFor(s, 'me').wolfLobbyWaitingCount, 0, '對局中恆 0');
  s.phase = 'GAME_OVER';
  assert.equal(projectStateFor(s, 'me').wolfLobbyWaitingCount, 0);
  const fresh = createInitialState();
  assert.ok(fresh.seats.every((x) => x.presence === 'hub'), '新入座預設 presence=hub');
});
