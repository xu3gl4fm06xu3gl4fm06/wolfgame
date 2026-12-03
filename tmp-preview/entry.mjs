import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import Lobby from '../src/views/Lobby.tsx';
import Game from '../src/views/Game.tsx';
import Entry from '../src/views/Entry.tsx';
import { createInitialState, projectStateFor } from '../dist/server/server/state.js';

const cssFile = fs.readdirSync('dist/client/assets').find((f) => f.endsWith('.css'));
const css = fs.readFileSync('dist/client/assets/' + cssFile, 'utf8');
const noop = () => {};

function lobbyState(n) {
  const s = createInitialState();
  for (let i = 0; i < n; i += 1) {
    s.seats[i].playerId = i === 0 ? 'me' : `p${i + 1}`;
    s.seats[i].nickname = i === 0 ? '我' : ['阿明', '小華', '老王'][i - 1] ?? `玩家${i + 1}`;
    s.seats[i].ready = i % 2 === 0;
    s.seats[i].isHost = i === 0;
    s.seats[i].online = true;
  }
  return projectStateFor(s, 'me');
}
function gameState() {
  const s = createInitialState();
  s.seats.forEach((seat, i) => {
    if (i < 5) {
      seat.playerId = i === 0 ? 'me' : `p${i + 1}`;
      seat.nickname = i === 0 ? '我' : ['', '阿明', '小華', '老王', '阿珍'][i];
      seat.role = ['villager', 'werewolf', 'seer', 'witch', 'hunter'][i];
      seat.alive = i !== 4;
      seat.online = true; seat.ready = true; seat.isHost = i === 0;
    }
  });
  s.started = true; s.phase = 'DAY_SPEECH'; s.round = 1;
  s.config = structuredClone(s.configDraft);
  s.config.roles = [{ roleId: 'werewolf', count: 1 }, { roleId: 'seer', count: 1 }, { roleId: 'witch', count: 1 }, { roleId: 'hunter', count: 1 }, { roleId: 'villager', count: 1 }];
  s.configDraft = structuredClone(s.config);
  s.speechQueue = ['me', 'p2', 'p3', 'p4']; s.currentSpeakerId = 'me';
  const now = Date.now();
  s.messages = [
    { channel: 'system_log', senderId: null, nickname: null, text: '遊戲開始！共 5 人，角色已由伺服端洗牌發牌。', ts: now - 60000 },
    { channel: 'system_log', senderId: null, nickname: null, text: '老王 出局。', ts: now - 30000 },
    { channel: 'public_speech', senderId: 'p2', nickname: '阿明', text: '我覺得 3 號很可疑，他整輪都在附和別人。', ts: now - 20000 },
    { channel: 'public_speech', senderId: 'p3', nickname: '小華', text: '我不是狼，我剛剛只是先聽大家怎麼說。', ts: now - 15000 },
    { channel: 'public_speech', senderId: 'p4', nickname: '老王', text: '3 號的回應很心虛，我這輪想投他。', ts: now - 8000 },
  ];
  return projectStateFor(s, 'me');
}
const wrap = (inner) => `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><div class="app-root"><div class="topbar"><button class="icon-btn mute-btn">🔊</button></div>${inner}</div></body></html>`;
const foot = '<footer class="app-copyright"><button class="copyright-link">版權申明</button></footer>';
fs.mkdirSync('/tmp/wolf-preview', { recursive: true });
fs.writeFileSync('/tmp/wolf-preview/lobby.html', wrap(`<div class="view-slot">${renderToStaticMarkup(createElement(Lobby, { state: lobbyState(4), onCloseRoom: noop, onLeaveRoom: noop, onKickPlayer: noop }))}</div>${foot}`));
fs.writeFileSync('/tmp/wolf-preview/game.html', wrap(`<div class="view-slot">${renderToStaticMarkup(createElement(Game, { state: gameState(), toast: null, onDismissToast: noop, onCloseRoom: noop }))}</div>${foot}`));
fs.writeFileSync('/tmp/wolf-preview/entry.html', wrap(`<div class="view-slot">${renderToStaticMarkup(createElement(Entry, { errorMsg: null, busy: false, onSubmit: async () => ({ ok: true }) }))}</div>`));
console.log('previews written');
