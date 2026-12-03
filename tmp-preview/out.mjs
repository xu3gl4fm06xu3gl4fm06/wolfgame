// tmp-preview/entry.mjs
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";

// src/views/Lobby.tsx
import { useEffect as useEffect2, useRef, useState as useState3 } from "react";

// tmp-preview/stub-socket.mjs
function io() {
  const noop2 = () => {
  };
  return { on: noop2, off: noop2, emit: noop2, connect: noop2, disconnect: noop2, connected: false };
}

// src/socket.ts
var socket = io();
var typedSocket = socket;

// shared/constants.ts
var MAX_SMALL_TOPIC = 80;
var MAX_NICKNAME = 20;
var MAX_MESSAGE = 500;
var MAX_PASSWORD_INPUT = 64;
var JWT_TTL_SECONDS = 12 * 60 * 60;
function envMs(key, fallback) {
  try {
    const v = globalThis.process?.env?.[key];
    if (v === void 0 || v === "") return fallback;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  } catch {
    return fallback;
  }
}
var IDLE_RESET_MS = envMs("IDLE_RESET_MS", 20 * 60 * 1e3);
var WAITING_SEAT_TTL_MS = envMs("WAITING_SEAT_TTL_MS", 2 * 60 * 1e3);
var ROLE_DEFS = [
  { id: "guard", name: "\u5B88\u885B", camp: "god", nightOrder: 1, desc: "\u6BCF\u665A\u5B88\u8B77\u4E00\u4EBA\uFF0C\u8A72\u73A9\u5BB6\u7576\u591C\u514D\u75AB\u72FC\u5200\uFF1B\u4E0D\u53EF\u9023\u7E8C\u5169\u665A\u5B88\u540C\u4E00\u4EBA\u3002", implemented: true },
  { id: "werewolf", name: "\u72FC\u4EBA", camp: "wolf", nightOrder: 2, desc: "\u591C\u9593\u8207\u72FC\u968A\u53CB\u5171\u540C\u9078\u64C7\u5200\u4EBA\u76EE\u6A19\uFF1B\u53EF\u770B\u898B\u72FC\u968A\u53CB\u8207\u7576\u591C\u5200\u4EBA\u7D50\u679C\u3002", implemented: true },
  { id: "witch", name: "\u5973\u5DEB", camp: "god", nightOrder: 3, desc: "\u64C1\u6709\u4E00\u74F6\u89E3\u85E5\u8207\u4E00\u74F6\u6BD2\u85E5\uFF0C\u540C\u591C\u4E0D\u53EF\u540C\u6642\u4F7F\u7528\uFF1B\u89E3\u85E5\u53EF\u6551\u7576\u591C\u88AB\u5200\u8005\uFF0C\u6BD2\u85E5\u53EF\u6BD2\u6BBA\u4E00\u4EBA\u3002", implemented: true },
  { id: "seer", name: "\u9810\u8A00\u5BB6", camp: "god", nightOrder: 4, desc: "\u6BCF\u665A\u67E5\u9A57\u4E00\u540D\u73A9\u5BB6\u7684\u9663\u71DF\uFF08\u72FC\uFF0F\u975E\u72FC\uFF09\uFF0C\u7D50\u679C\u50C5\u81EA\u5DF1\u53EF\u898B\uFF1B\u9010\u665A\u7D2F\u7A4D\u65BC\u67E5\u9A57\u7D00\u9304\u3002", implemented: true },
  { id: "hunter", name: "\u7375\u4EBA", camp: "god", nightOrder: null, desc: "\u88AB\u72FC\u5200\u6216\u88AB\u6295\u7968\u653E\u9010\u6642\u53EF\u958B\u69CD\u5E36\u8D70\u4E00\u4EBA\uFF1B\u88AB\u6BD2\u6B7B\u4E0D\u53EF\u958B\u69CD\u3002", implemented: true },
  { id: "villager", name: "\u6751\u6C11", camp: "villager", nightOrder: null, desc: "\u7121\u7279\u6B8A\u80FD\u529B\uFF0C\u767D\u5929\u900F\u904E\u767C\u8A00\u8207\u6295\u7968\u627E\u51FA\u72FC\u4EBA\u3002", implemented: true },
  // ---- 第二階段（已解鎖）----
  { id: "idiot", name: "\u767D\u75F4", camp: "god", nightOrder: null, desc: "\u88AB\u6295\u7968\u653E\u9010\u6642\u7FFB\u724C\u514D\u6B7B\uFF0C\u4F46\u5F9E\u6B64\u5931\u53BB\u6295\u7968\u6B0A\uFF1B\u7FFB\u724C\u5F8C\u4ECD\u53EF\u767C\u8A00\u3001\u4ECD\u53EF\u88AB\u5200\u6BBA\u3002", implemented: true },
  { id: "knight", name: "\u9A0E\u58EB", camp: "god", nightOrder: null, desc: "\u767D\u5929\u767C\u8A00\u968E\u6BB5\u53EF\u767C\u8D77\u4E00\u6B21\u6C7A\u9B25\uFF1A\u67E5\u5230\u72FC\u5247\u5C0D\u65B9\u51FA\u5C40\uFF0C\u67E5\u5230\u597D\u4EBA\u5247\u81EA\u5DF1\u51FA\u5C40\u3002", implemented: true },
  { id: "bear", name: "\u718A", camp: "god", nightOrder: null, desc: "\u5929\u4EAE\u6642\u82E5\u5DE6\u53F3\u5169\u4F4D\u5B58\u6D3B\u9130\u5C45\u4E2D\u6709\u72FC\uFF0C\u4E0A\u5E1D\u516C\u958B\u5BA3\u5E03\u718A\u5486\u54EE\uFF08\u4E0D\u6307\u660E\u662F\u8AB0\uFF09\u3002", implemented: true },
  { id: "elder", name: "\u7981\u8A00\u9577\u8001", camp: "god", nightOrder: null, desc: "\u6BCF\u5C40\u4E00\u6B21\uFF0C\u767D\u5929\u53EF\u6307\u5B9A\u4E00\u540D\u5B58\u6D3B\u73A9\u5BB6\uFF0C\u4F7F\u5176\u4E0B\u4E00\u8F2A\u767C\u8A00\u88AB\u8DF3\u904E\u3002", implemented: true },
  { id: "crow", name: "\u70CF\u9D09", camp: "god", nightOrder: null, desc: "\u6BCF\u665A\u53EF\u8A5B\u5492\u4E00\u540D\u73A9\u5BB6\uFF1B\u88AB\u8A5B\u5492\u8005\u6B21\u65E5\u82E5\u88AB\u6295\u7968\uFF0C\u5F97\u7968\u984D\u5916\u52A0 1 \u7968\u3002", implemented: true },
  { id: "white_wolf_king", name: "\u767D\u72FC\u738B", camp: "wolf", nightOrder: 2, desc: "\u8207\u72FC\u968A\u5171\u540C\u5200\u4EBA\uFF1B\u767D\u5929\u53EF\u81EA\u7206\u5E36\u8D70\u4E00\u4EBA\uFF0C\u7ACB\u5373\u5165\u591C\u4E14\u7121\u907A\u8A00\u3002", implemented: true },
  { id: "wolf_beauty", name: "\u72FC\u7F8E\u4EBA", camp: "wolf", nightOrder: 2, desc: "\u8207\u72FC\u968A\u5171\u540C\u5200\u4EBA\uFF0C\u53E6\u53EF\u9B45\u60D1\u4E00\u4EBA\uFF1B\u81EA\u5DF1\u51FA\u5C40\u6642\u88AB\u9B45\u60D1\u8005\u6B89\u60C5\u3002", implemented: true },
  { id: "wolf_king", name: "\u72FC\u738B", camp: "wolf", nightOrder: 2, desc: "\u8207\u72FC\u968A\u5171\u540C\u5200\u4EBA\uFF1B\u51FA\u5C40\u6642\u53EF\u958B\u69CD\u5E36\u8D70\u4E00\u4EBA\uFF08\u906D\u6BD2\u6BBA\u4E0D\u53EF\u958B\u69CD\uFF09\u3002", implemented: true },
  { id: "hidden_wolf", name: "\u96B1\u72FC", camp: "wolf", nightOrder: 2, desc: "\u8207\u72FC\u968A\u5171\u540C\u5200\u4EBA\u4E26\u4E92\u898B\uFF1B\u88AB\u9810\u8A00\u5BB6\u6216\u5075\u63A2\u6751\u6C11\u67E5\u9A57\u6642\u986F\u793A\u70BA\u597D\u4EBA\u3002", implemented: true },
  { id: "vote_villager", name: "\u6295\u7968\u6751\u6C11", camp: "villager", nightOrder: null, desc: "\u6295\u7968\u6642\u64C1\u6709 2 \u7968\u6B0A\uFF08\u8207\u70CF\u9D09\u8A5B\u5492\u52A0\u7968\u53EF\u758A\u52A0\uFF09\u3002", implemented: true },
  { id: "detective_villager", name: "\u5075\u63A2\u6751\u6C11", camp: "villager", nightOrder: null, desc: "\u6BCF\u5C40\u4E00\u6B21\u67E5\u9A57\u6A5F\u6703\uFF0C\u53EF\u5728\u591C\u665A\u67E5\u9A57\u4E00\u540D\u73A9\u5BB6\u9663\u71DF\uFF0C\u7D50\u679C\u50C5\u81EA\u5DF1\u53EF\u898B\u3002", implemented: true },
  { id: "substitute_villager", name: "\u66FF\u88DC\u6751\u6C11", camp: "villager", nightOrder: null, desc: "\u5E73\u6C11\u9663\u71DF\u3001\u7121\u591C\u9593\u884C\u52D5\uFF1B\u4E3B\u6301\u4EBA\u53EF\u65BC\u7B49\u5F85\u5927\u5EF3\u6307\u5B9A\u5176\u70BA\u66FF\u88DC\u4E26\u516C\u958B\u6A19\u8A18\u3002", implemented: true },
  { id: "cupid", name: "\u4E18\u6BD4\u7279", camp: "third", nightOrder: 1, desc: "\u7B2C\u4E00\u591C\u53EF\u9023\u7D50\u5169\u4EBA\u70BA\u60C5\u4FB6\uFF1B\u4E00\u65B9\u6B7B\u4EA1\u53E6\u4E00\u65B9\u6B89\u60C5\u3002\u6B78\u5165\u597D\u4EBA\u9663\u71DF\u8A08\u52DD\u8CA0\u3002", implemented: true },
  // ---- 第三階段（v3，規則見 docs/phase3-rules.md）----
  { id: "jailer", name: "\u7344\u5352", camp: "god", nightOrder: 0, desc: "\u6BCF\u665A\u53EF\u95DC\u62BC\u4E00\u540D\u5B58\u6D3B\u73A9\u5BB6\uFF1B\u88AB\u95DC\u62BC\u8005\u7576\u591C\u7121\u6CD5\u4F7F\u7528\u6280\u80FD\u4E14\u514D\u75AB\u72FC\u5200\uFF0C\u4E0D\u53EF\u9023\u7E8C\u5169\u665A\u95DC\u540C\u4E00\u4EBA\u3002", implemented: true },
  { id: "ghost", name: "\u5E7D\u9748", camp: "god", nightOrder: null, desc: "\u6BCF\u5C40\u4E00\u6B21\u53EF\u559A\u9192\u4E00\u540D\u5DF2\u51FA\u5C40\u73A9\u5BB6\u9032\u884C\u5169\u4EBA\u79C1\u804A\uFF1B\u53EA\u6709\u5E7D\u9748\u8207\u8A72\u6B7B\u8005\u770B\u5F97\u5230\u3002", implemented: true }
];
var ROLE_BY_ID = Object.fromEntries(
  ROLE_DEFS.map((r) => [r.id, r])
);
var IMPLEMENTED_ROLE_IDS = ROLE_DEFS.filter((r) => r.implemented).map((r) => r.id);
var DEFAULT_CONFIG = {
  roles: [
    { roleId: "werewolf", count: 3 },
    { roleId: "seer", count: 1 },
    { roleId: "witch", count: 1 },
    { roleId: "hunter", count: 1 },
    { roleId: "guard", count: 1 },
    { roleId: "villager", count: 2 }
  ],
  winCondition: "slaughter_side",
  sheriffEnabled: false,
  // 強制 false
  speechSeconds: 0,
  // v3 預設不限時；主持人可改 1～3600
  voteSeconds: 45,
  nightSeconds: 30,
  guardWitchConflict: "die",
  advanceWhenAllReady: true,
  lastWordsSeconds: 60,
  soulSwap: false,
  // V3 高階玩法：預設關閉，主持人可於等待大廳開啟
  mode: "standard",
  // V4：預設派對模式；輕量模式由主持人切換
  smallTopic: ""
  // V4：輕量模式討論題目（可留空）
};
var PRESET_QUICK_5 = [
  { roleId: "werewolf", count: 1 },
  { roleId: "seer", count: 1 },
  { roleId: "villager", count: 3 }
  // 1 狼 1 神（預言家）3 民
];
var PRESET_STANDARD_9 = [
  { roleId: "werewolf", count: 3 },
  { roleId: "seer", count: 1 },
  { roleId: "witch", count: 1 },
  { roleId: "hunter", count: 1 },
  { roleId: "guard", count: 0 },
  { roleId: "villager", count: 3 }
  // 3 狼 3 神（預言家/女巫/獵人）3 民
];
var PRESET_FUN_9 = [
  { roleId: "werewolf", count: 3 },
  { roleId: "seer", count: 2 },
  { roleId: "witch", count: 1 },
  { roleId: "hunter", count: 1 },
  { roleId: "guard", count: 0 },
  { roleId: "villager", count: 2 }
  // 3 狼 4 神 2 民（雙預言家歡樂局）
];
function configTotal(config) {
  return config.roles.reduce((sum, r) => sum + (Number.isFinite(r.count) ? r.count : 0), 0);
}
function campOf(roleId) {
  return ROLE_BY_ID[roleId]?.camp ?? "villager";
}

// src/components/ConfigPanel.tsx
import { useMemo, useState } from "react";

// src/labels.ts
var PHASE_LABELS = {
  WAITING: "\u7B49\u5F85\u5927\u5EF3",
  NIGHT_JAIL: "\u591C\u665A\u30FB\u6E96\u5099",
  NIGHT_GUARD: "\u591C\u665A\u30FB\u7B2C 1 \u6B65",
  NIGHT_WOLF: "\u591C\u665A\u30FB\u7B2C 2 \u6B65",
  NIGHT_WITCH: "\u591C\u665A\u30FB\u7B2C 3 \u6B65",
  NIGHT_SEER: "\u591C\u665A\u30FB\u7B2C 4 \u6B65",
  DAWN: "\u5929\u4EAE",
  SHERIFF_ELECTION: "\u8B66\u9577\u7AF6\u9078",
  DAY_SPEECH: "\u767D\u5929\u30FB\u8F2A\u9EA5\u767C\u8A00",
  DAY_VOTE: "\u767D\u5929\u30FB\u6295\u7968\u653E\u9010",
  EXILE_PK: "\u653E\u9010\u30FB\u5E73\u7968 PK",
  LAST_WORDS: "\u907A\u8A00",
  HUNTER_SHOOT: "\u958B\u69CD",
  CHECK_WIN: "\u52DD\u8CA0\u5224\u5B9A",
  GAME_OVER: "\u904A\u6232\u7D50\u675F"
};
var CAMP_LABELS = {
  wolf: "\u72FC\u4EBA\u9663\u71DF",
  god: "\u795E\u8077",
  villager: "\u5E73\u6C11",
  third: "\u7B2C\u4E09\u65B9"
};
var CHANNEL_LABELS = {
  system_log: "\u4E0A\u5E1D",
  public_speech: "\u767C\u8A00",
  dead_chat: "\u6B7B\u8005\u983B\u9053",
  lobby_chat: "\u5927\u5EF3\u804A\u5929",
  ghost_chat: "\u79C1\u804A"
};
var NIGHT_PHASES = [
  "NIGHT_JAIL",
  "NIGHT_GUARD",
  "NIGHT_WOLF",
  "NIGHT_WITCH",
  "NIGHT_SEER"
];
var SPEECH_PHASES = ["DAY_SPEECH", "LAST_WORDS"];
var VOTE_PHASES = ["DAY_VOTE", "EXILE_PK"];
function winnerLabel(winner) {
  if (winner === "wolf") return "\u72FC\u4EBA\u52DD";
  if (winner === "good") return "\u597D\u4EBA\u52DD";
  if (winner === "draw") return "\u5E73\u624B\u30FB\u7121\u4EBA\u7372\u52DD";
  return "\u52DD\u8CA0\u672A\u5B9A";
}
function formatClock(ts) {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

// src/helpers.ts
function withRoles(roles, base = DEFAULT_CONFIG) {
  return {
    roles: roles.map((r) => ({ roleId: r.roleId, count: r.count })),
    winCondition: base.winCondition,
    sheriffEnabled: false,
    speechSeconds: base.speechSeconds,
    voteSeconds: base.voteSeconds,
    nightSeconds: base.nightSeconds,
    guardWitchConflict: base.guardWitchConflict,
    advanceWhenAllReady: base.advanceWhenAllReady,
    lastWordsSeconds: base.lastWordsSeconds,
    soulSwap: base.soulSwap === true,
    mode: base.mode === "small" ? "small" : "standard",
    smallTopic: typeof base.smallTopic === "string" ? base.smallTopic.slice(0, 80) : ""
  };
}
function countOf(roles, id) {
  return roles.find((r) => r.roleId === id)?.count ?? 0;
}
function setRoleCount(roles, id, count) {
  const next = roles.filter((r) => r.roleId !== id);
  const clamped = Math.max(0, Math.min(10, Math.trunc(count)));
  if (clamped > 0) next.push({ roleId: id, count: clamped });
  return next;
}
function totalOf(roles) {
  return configTotal(withRoles(roles));
}
function wolfGoodRatio(roles) {
  let wolves = 0;
  let good = 0;
  for (const r of roles) {
    if (campOf(r.roleId) === "wolf") wolves += r.count;
    else good += r.count;
  }
  let warning = null;
  if (wolves > good) warning = "\u72FC\u4EBA\u6578\u591A\u65BC\u597D\u4EBA\u6578\uFF0C\u597D\u4EBA\u65B9\u52A3\u52E2\u504F\u5927\u3002";
  else if (good > wolves * 3) warning = "\u597D\u4EBA\u6578\u904E\u591A\uFF08\u8D85\u904E\u72FC\u4EBA\u6578\u4E09\u500D\uFF09\uFF0C\u72FC\u4EBA\u65B9\u52A3\u52E2\u504F\u5927\u3002";
  return { wolves, good, warning };
}
function actionMeta(state) {
  return { phase: state.phase, round: state.round, phaseToken: state.phaseToken };
}
function cls(...parts) {
  return parts.filter(Boolean).join(" ");
}
function seatCount(state) {
  return state.seats.filter((s) => s.playerId !== null).length;
}

// src/components/ConfigPanel.tsx
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
var STORAGE_KEY = "wolfgame.customPresets.v1";
function loadSaved() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p) => typeof p === "object" && p !== null && typeof p.name === "string" && Array.isArray(p.roles)
    );
  } catch {
    return [];
  }
}
function persist(items) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
  }
}
function ConfigPanel({ configDraft, seatedCount, frozen, onChange, readOnly = false }) {
  const roles = configDraft.roles;
  const total = useMemo(() => totalOf(roles), [roles]);
  const diff = total - seatedCount;
  const ratio = useMemo(() => wolfGoodRatio(roles), [roles]);
  const [saved, setSaved] = useState(() => loadSaved());
  const disabled = frozen || readOnly;
  const small = configDraft.mode === "small";
  const emit = (next) => onChange(withRoles(next, configDraft));
  const adjust = (id, delta) => {
    if (disabled) return;
    emit(setRoleCount(roles, id, countOf(roles, id) + delta));
  };
  const applyPreset = (preset) => {
    if (disabled) return;
    emit(preset.map((r) => ({ roleId: r.roleId, count: r.count })));
  };
  const changeSpeechSeconds = (raw) => {
    if (disabled) return;
    const n = Number(raw);
    const v = Number.isFinite(n) ? Math.min(3600, Math.max(0, Math.trunc(n))) : 0;
    onChange({ ...configDraft, speechSeconds: v });
  };
  const savePreset = () => {
    if (disabled) return;
    const next = {
      name: `\u81EA\u8A02 ${total} \u4EBA`,
      roles: roles.map((r) => ({ roleId: r.roleId, count: r.count })),
      ts: Date.now()
    };
    const updated = [next, ...saved].slice(0, 8);
    setSaved(updated);
    persist(updated);
  };
  const removeSaved = (ts) => {
    const updated = saved.filter((p) => p.ts !== ts);
    setSaved(updated);
    persist(updated);
  };
  const selectedIds = new Set(roles.map((r) => r.roleId));
  return /* @__PURE__ */ jsxs("section", { className: cls("config-panel", "panel", frozen && "config-frozen"), children: [
    /* @__PURE__ */ jsxs("header", { className: "panel-head", children: [
      /* @__PURE__ */ jsx("h2", { children: "\u672C\u5C40\u89D2\u8272\u914D\u7F6E" }),
      frozen && /* @__PURE__ */ jsx("span", { className: "panel-sub", children: "\u5DF2\u958B\u5C40\u30FB\u914D\u7F6E\u51CD\u7D50" }),
      readOnly && /* @__PURE__ */ jsx("span", { className: "panel-sub", children: "\u552F\u8B80" })
    ] }),
    /* @__PURE__ */ jsxs("div", { className: "config-mode", children: [
      /* @__PURE__ */ jsx("span", { className: "field-label", children: "\u904A\u6232\u6A21\u5F0F" }),
      /* @__PURE__ */ jsxs("div", { className: "mode-row", children: [
        /* @__PURE__ */ jsx(
          "button",
          {
            type: "button",
            className: cls("btn btn-small", !small && "btn-primary"),
            disabled,
            onClick: () => onChange({ ...configDraft, mode: "standard" }),
            children: "\u6D3E\u5C0D\u6A21\u5F0F\uFF085 \u4EBA\u4EE5\u4E0A\uFF09"
          }
        ),
        /* @__PURE__ */ jsx(
          "button",
          {
            type: "button",
            className: cls("btn btn-small", small && "btn-primary"),
            disabled,
            onClick: () => onChange({ ...configDraft, mode: "small" }),
            children: "\u8F15\u91CF\u6A21\u5F0F\uFF083\uFF5E4 \u4EBA\uFF09"
          }
        )
      ] }),
      small ? /* @__PURE__ */ jsxs("p", { className: "mini-desc", children: [
        "\u8F15\u91CF\u6A21\u5F0F\u5C08\u70BA 3\uFF5E4 \u4EBA\u8A2D\u8A08\uFF1A",
        /* @__PURE__ */ jsx("strong", { children: "\u6C92\u6709\u591C\u665A\u3001\u6C92\u6709\u591C\u9593\u884C\u52D5" }),
        "\uFF0C\u53EA\u6709\u300C\u6751\u6C11\u300D\u8207\u300C\u72FC\u4EBA\u300D\u3002 \u958B\u5C40\u6642\u7531\u4F3A\u670D\u7AEF\u96A8\u6A5F\u6C7A\u5B9A\u72FC\u6578\uFF083 \u4EBA\u5C40 0 \u6216 2 \u72FC\uFF1B4 \u4EBA\u5C40 0\u30012 \u6216 3 \u72FC\uFF0C",
        /* @__PURE__ */ jsx("strong", { children: "\u4E0D\u6703\u525B\u597D 1 \u72FC" }),
        "\uFF09\uFF0C \u72FC\u6578\u4E0D\u516C\u958B\uFF0C\u72FC\u4EBA\u4E4B\u9593\u4E5F\u4E92\u4E0D\u76F8\u8A8D\u3002\u8A0E\u8AD6\u4E00\u8F2A\u5F8C\u53EA\u6295\u7968\u4E00\u6B21\uFF0C\u6295\u5B8C\u76F4\u63A5\u5224\u52DD\u8CA0\u3002"
      ] }) : /* @__PURE__ */ jsxs("p", { className: "mini-desc", children: [
        "\u6D3E\u5C0D\u6A21\u5F0F\u4FDD\u7559\u5B8C\u6574\u591C\u9593\u6D41\u7A0B\u8207\u5168\u90E8\u89D2\u8272\uFF0C",
        /* @__PURE__ */ jsx("strong", { children: "\u6700\u5C11 5 \u4EBA" }),
        "\uFF1B\u771F\u4EBA\u4E0D\u8DB3 5 \u4EBA\u6642\u8ACB\u7528\u4E0B\u65B9 AI \u9762\u677F\u88DC\u4F4D\uFF0C \u6216\u6539\u9078\u8F15\u91CF\u6A21\u5F0F\u3002"
      ] })
    ] }),
    small && /* @__PURE__ */ jsxs("div", { className: "config-smalltopic", children: [
      /* @__PURE__ */ jsxs("label", { className: "field-label", htmlFor: "small-topic", children: [
        "\u8A0E\u8AD6\u984C\u76EE\uFF08\u9078\u586B\uFF0C\u6700\u591A ",
        MAX_SMALL_TOPIC,
        " \u5B57\uFF09"
      ] }),
      /* @__PURE__ */ jsx(
        "input",
        {
          id: "small-topic",
          className: "text-input",
          type: "text",
          maxLength: MAX_SMALL_TOPIC,
          value: configDraft.smallTopic,
          placeholder: "\u4F8B\uFF1A\u4ECA\u5929\u6700\u60F3\u5410\u69FD\u7684\u4E00\u4EF6\u4E8B",
          onChange: (e) => onChange({ ...configDraft, smallTopic: e.target.value.slice(0, MAX_SMALL_TOPIC) }),
          disabled
        }
      ),
      /* @__PURE__ */ jsx("p", { className: "mini-desc", children: "\u8F15\u91CF\u6A21\u5F0F\u6C92\u6709\u591C\u9593\u8CC7\u8A0A\uFF0C\u767C\u8A00\u9700\u8981\u4E00\u500B\u5171\u540C\u984C\u76EE\uFF1B\u7559\u7A7A\u4E5F\u53EF\u4EE5\uFF0C\u5927\u5BB6\u81EA\u7531\u8A0E\u8AD6\u3002" })
    ] }),
    /* @__PURE__ */ jsxs("div", { className: "config-speech", children: [
      /* @__PURE__ */ jsx("label", { className: "field-label", htmlFor: "speech-seconds", children: "\u767C\u8A00\u79D2\u6578\uFF080 = \u4E0D\u9650\u6642\uFF09" }),
      /* @__PURE__ */ jsx(
        "input",
        {
          id: "speech-seconds",
          className: "text-input speech-seconds-input",
          type: "number",
          min: 0,
          max: 3600,
          value: configDraft.speechSeconds,
          onChange: (e) => changeSpeechSeconds(e.target.value),
          disabled
        }
      ),
      /* @__PURE__ */ jsx("p", { className: "mini-desc", children: "0 \u4EE3\u8868\u4E0D\u9650\u79D2\u6578\uFF0C\u7531\u767C\u8A00\u8005\u6309\u300C\u7D50\u675F\u767C\u8A00\u300D\u7ACB\u5373\u63DB\u4EBA\u3002" })
    ] }),
    !small && /* @__PURE__ */ jsxs("div", { className: "config-soulswap", children: [
      /* @__PURE__ */ jsxs("label", { className: "toggle-row", htmlFor: "soul-swap-toggle", children: [
        /* @__PURE__ */ jsx(
          "input",
          {
            id: "soul-swap-toggle",
            type: "checkbox",
            checked: configDraft.soulSwap === true,
            disabled,
            onChange: (e) => onChange({ ...configDraft, soulSwap: e.target.checked })
          }
        ),
        /* @__PURE__ */ jsx("span", { children: "\u9AD8\u968E\u73A9\u6CD5\uFF1A\u9748\u9B42\u4E92\u63DB" })
      ] }),
      /* @__PURE__ */ jsxs("p", { className: "mini-desc", children: [
        "\u958B\u555F\u5F8C\uFF0C\u7B2C 1 \u5929\u7D50\u675F\u9032\u5165\u7B2C 2 \u591C\u524D\u958B\u59CB\u62BD\u53D6\uFF1A\u7B2C 1 \u6B21 50%\u3001\u4E4B\u5F8C\u6BCF\u665A +5%\uFF08\u4E0A\u9650 100%\uFF09\u3002",
        /* @__PURE__ */ jsx("strong", { children: "\u4E00\u5C40\u53EA\u6703\u767C\u52D5\u4E00\u6B21" }),
        "\uFF0C\u62BD\u4E2D\u5F8C\u7576\u665A\u8D77\u4E0D\u518D\u62BD\u53D6\u3002 \u62BD\u4E2D\u6642\u300C\u6240\u6709\u5B58\u6D3B\u73A9\u5BB6\u300D\u7684\u89D2\u8272\u96A8\u6A5F\u91CD\u65B0\u5206\u914D\uFF0C\u80FD\u529B\u8207\u9663\u71DF\u4E00\u8D77\u6539\u8B8A\uFF1B\u5DF2\u51FA\u5C40\u8005\u4E0D\u63DB\u3002"
      ] }),
      /* @__PURE__ */ jsx("p", { className: "mini-desc", children: "\u4E92\u63DB\u524D\u7531\u5176\u4ED6\u73A9\u5BB6\u80FD\u529B\u9020\u6210\u7684\u6548\u679C\uFF08\u60C5\u4FB6\u3001\u9B45\u60D1\u3001\u7FFB\u724C\u3001\u7981\u8A00\u3001\u5E7D\u9748\u79C1\u804A\uFF09\u8DDF\u8457\u300C\u4EBA\u300D\u7559\u5728\u539F\u73A9\u5BB6\u8EAB\u4E0A\uFF1B \u89D2\u8272\u81EA\u8EAB\u8CC7\u6E90\u8207\u4E00\u6B21\u6027\u6280\u80FD\uFF08\u5973\u5DEB\u85E5\u6C34\u3001\u9810\u8A00\u5BB6\u67E5\u9A57\u7D00\u9304\u3001\u5075\u63A2\uFF0F\u9A0E\u58EB\uFF0F\u9577\u8001\u6B21\u6578\uFF09\u8DDF\u8457\u300C\u89D2\u8272\u300D\u8F49\u79FB\u3002" })
    ] }),
    !small && /* @__PURE__ */ jsxs(Fragment, { children: [
      /* @__PURE__ */ jsxs("div", { className: "config-presets", children: [
        /* @__PURE__ */ jsx("button", { type: "button", className: "btn btn-small", disabled, onClick: () => applyPreset(PRESET_QUICK_5), children: "\u8F09\u5165\u5FEB\u901F 5 \u4EBA\uFF081\u72FC1\u9810\u8A00\u5BB63\u6C11\uFF09" }),
        /* @__PURE__ */ jsx("button", { type: "button", className: "btn btn-small", disabled, onClick: () => applyPreset(PRESET_STANDARD_9), children: "\u8F09\u5165\u6A19\u6E96 9 \u4EBA\uFF083\u72FC3\u795E3\u6C11\uFF09" }),
        /* @__PURE__ */ jsx("button", { type: "button", className: "btn btn-small", disabled, onClick: () => applyPreset(PRESET_FUN_9), children: "\u8F09\u5165\u6B61\u6A02 9 \u4EBA\uFF083\u72FC4\u795E2\u6C11\u30FB\u96D9\u9810\u8A00\u5BB6\uFF09" }),
        /* @__PURE__ */ jsx("button", { type: "button", className: "btn btn-small", disabled, onClick: () => emit(DEFAULT_CONFIG.roles), children: "\u9084\u539F\u9810\u8A2D" }),
        /* @__PURE__ */ jsx("button", { type: "button", className: "btn btn-small btn-ghost", disabled, onClick: savePreset, children: "\u5132\u5B58\u70BA\u9810\u8A2D" })
      ] }),
      saved.length > 0 && /* @__PURE__ */ jsxs("div", { className: "saved-presets", children: [
        /* @__PURE__ */ jsx("span", { className: "mini-label", children: "\u6211\u7684\u9810\u8A2D" }),
        saved.map((p) => /* @__PURE__ */ jsxs("span", { className: "saved-chip", children: [
          /* @__PURE__ */ jsx("button", { type: "button", className: "link-btn", disabled, onClick: () => applyPreset(p.roles), children: p.name }),
          /* @__PURE__ */ jsx("button", { type: "button", className: "link-btn link-danger", "aria-label": "\u522A\u9664\u6B64\u9810\u8A2D", onClick: () => removeSaved(p.ts), children: "\u2715" })
        ] }, p.ts))
      ] }),
      /* @__PURE__ */ jsxs("div", { className: "config-columns", children: [
        /* @__PURE__ */ jsxs("div", { className: "role-library", children: [
          /* @__PURE__ */ jsx("h3", { className: "mini-title", children: "\u89D2\u8272\u5EAB" }),
          /* @__PURE__ */ jsx("ul", { className: "role-list", children: ROLE_DEFS.map((def) => {
            const phase2 = !def.implemented;
            const added = selectedIds.has(def.id);
            return /* @__PURE__ */ jsxs("li", { className: cls("role-lib-item", phase2 && "role-phase2"), children: [
              /* @__PURE__ */ jsxs("div", { className: "role-lib-head", children: [
                /* @__PURE__ */ jsx("span", { className: "role-lib-name", children: def.name }),
                /* @__PURE__ */ jsx("span", { className: cls("camp-badge", `camp-${def.camp}`), children: CAMP_LABELS[def.camp] })
              ] }),
              /* @__PURE__ */ jsx("p", { className: "role-lib-desc", children: def.desc }),
              /* @__PURE__ */ jsx(
                "button",
                {
                  type: "button",
                  className: "btn btn-tiny",
                  disabled: disabled || phase2 || added,
                  onClick: () => emit(setRoleCount(roles, def.id, 1)),
                  children: phase2 ? "\u5C1A\u672A\u958B\u653E" : added ? "\u5DF2\u52A0\u5165" : "\u52A0\u5165"
                }
              )
            ] }, def.id);
          }) })
        ] }),
        /* @__PURE__ */ jsxs("div", { className: "role-selected", children: [
          /* @__PURE__ */ jsx("h3", { className: "mini-title", children: "\u5DF2\u9078\u89D2\u8272" }),
          roles.length === 0 && /* @__PURE__ */ jsx("p", { className: "muted", children: "\u5C1A\u672A\u9078\u64C7\u4EFB\u4F55\u89D2\u8272\u3002" }),
          /* @__PURE__ */ jsx("ul", { className: "selected-list", children: roles.map((r) => {
            const def = ROLE_DEFS.find((d) => d.id === r.roleId);
            const camp = def?.camp;
            const max = camp === "god" || camp === "third" ? 2 : 10;
            return /* @__PURE__ */ jsxs("li", { className: "selected-item", children: [
              /* @__PURE__ */ jsx("span", { className: "selected-name", children: def?.name ?? r.roleId }),
              /* @__PURE__ */ jsxs("div", { className: "stepper", children: [
                /* @__PURE__ */ jsx("button", { type: "button", className: "btn btn-tiny", disabled, onClick: () => adjust(r.roleId, -1), "aria-label": "\u6E1B\u5C11", children: "\u2212" }),
                /* @__PURE__ */ jsx("span", { className: "stepper-value", children: r.count }),
                /* @__PURE__ */ jsx(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-tiny",
                    disabled: disabled || r.count >= max,
                    onClick: () => adjust(r.roleId, 1),
                    "aria-label": "\u589E\u52A0",
                    children: "\uFF0B"
                  }
                )
              ] }),
              /* @__PURE__ */ jsx("button", { type: "button", className: "btn btn-tiny btn-ghost", disabled, onClick: () => emit(setRoleCount(roles, r.roleId, 0)), children: "\u79FB\u9664" })
            ] }, r.roleId);
          }) }),
          /* @__PURE__ */ jsxs("div", { className: "config-total", children: [
            /* @__PURE__ */ jsxs("span", { children: [
              "\u914D\u7F6E\u7E3D\u6578 ",
              /* @__PURE__ */ jsx("strong", { children: total }),
              " \uFF0F \u5165\u5EA7 ",
              /* @__PURE__ */ jsx("strong", { children: seatedCount })
            ] }),
            diff === 0 ? /* @__PURE__ */ jsx("span", { className: "hint-ok", children: "\u7B26\u5408\u5165\u5EA7\u4EBA\u6578" }) : diff > 0 ? /* @__PURE__ */ jsxs("span", { className: "hint-bad", children: [
              "\u9084\u7F3A ",
              diff,
              " \u4EBA\u5165\u5EA7"
            ] }) : /* @__PURE__ */ jsxs("span", { className: "hint-bad", children: [
              "\u9084\u7F3A ",
              -diff,
              " \u5F35\u724C"
            ] })
          ] }),
          /* @__PURE__ */ jsxs("div", { className: "config-ratio", children: [
            "\u72FC ",
            ratio.wolves,
            " \u30FB \u597D\u4EBA ",
            ratio.good,
            ratio.warning && /* @__PURE__ */ jsxs("p", { className: "ratio-warning", children: [
              "\u26A0 ",
              ratio.warning
            ] })
          ] })
        ] })
      ] })
    ] })
  ] });
}

// src/components/AiPanel.tsx
import { useState as useState2 } from "react";
import { Fragment as Fragment2, jsx as jsx2, jsxs as jsxs2 } from "react/jsx-runtime";
function AiPanel({ state, readOnly }) {
  const roster = state.aiRoster ?? [];
  const [picked, setPicked] = useState2([]);
  const [busy, setBusy] = useState2(false);
  const [msg, setMsg] = useState2(null);
  const frozen = state.phase !== "WAITING";
  const disabled = readOnly || frozen || busy;
  const aiSeats = state.seats.filter((s) => s.isAi === true).length;
  const seated = state.seats.filter((s) => s.playerId !== null).length;
  const toggle = (id) => {
    setPicked((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  };
  const fill = (ids) => {
    setBusy(true);
    setMsg(null);
    typedSocket.emit("fill_ai", ids ? { personaIds: ids } : {}, (ack) => {
      setBusy(false);
      if (ack?.ok) {
        setMsg("\u5DF2\u52A0\u5165 AI \u966A\u73A9");
        setPicked([]);
      } else {
        setMsg(ack?.error?.message ?? "\u52A0\u5165\u5931\u6557");
      }
    });
  };
  const clear = () => {
    setBusy(true);
    setMsg(null);
    typedSocket.emit("clear_ai", (ack) => {
      setBusy(false);
      setMsg(ack?.ok ? "\u5DF2\u79FB\u9664\u5168\u90E8 AI" : ack?.error?.message ?? "\u79FB\u9664\u5931\u6557");
    });
  };
  return /* @__PURE__ */ jsxs2("section", { className: "panel ai-panel", children: [
    /* @__PURE__ */ jsxs2("header", { className: "panel-head", children: [
      /* @__PURE__ */ jsx2("h2", { children: "AI \u966A\u73A9" }),
      /* @__PURE__ */ jsxs2("span", { className: "panel-sub", children: [
        "\u76EE\u524D ",
        aiSeats,
        " \u4F4D AI\u30FB\u5EA7\u4F4D ",
        seated,
        "/10"
      ] })
    ] }),
    readOnly ? /* @__PURE__ */ jsx2("p", { className: "mini-desc", children: "\u53EA\u6709\u4E3B\u6301\u4EBA\u53EF\u4EE5\u52A0\u5165\u6216\u79FB\u9664 AI\u3002AI \u6703\u81EA\u5DF1\u62BD\u89D2\u8272\u3001\u767C\u8A00\u8207\u6295\u7968\u3002" }) : /* @__PURE__ */ jsxs2(Fragment2, { children: [
      /* @__PURE__ */ jsx2("p", { className: "mini-desc", children: "\u627E\u4E0D\u6EFF\u4EBA\u6642\u53EF\u4EE5\u88DC AI\uFF0C\u6700\u591A\u628A\u5EA7\u4F4D\u88DC\u5230 10 \u4EBA\u3002AI \u8207\u771F\u4EBA\u4E00\u8D77\u62BD\u89D2\u8272\uFF0C\u4E0D\u77E5\u9053\u8AB0\u662F AI\u3002" }),
      /* @__PURE__ */ jsx2("div", { className: "ai-roster", children: roster.map((p) => {
        const on = picked.includes(p.id);
        return /* @__PURE__ */ jsx2(
          "button",
          {
            type: "button",
            className: on ? "ai-chip ai-chip-on" : "ai-chip",
            onClick: () => toggle(p.id),
            disabled,
            title: p.work,
            children: p.displayName
          },
          p.id
        );
      }) }),
      /* @__PURE__ */ jsxs2("div", { className: "action-row", children: [
        /* @__PURE__ */ jsxs2(
          "button",
          {
            type: "button",
            className: "btn btn-small btn-primary",
            disabled: disabled || picked.length === 0,
            onClick: () => fill(picked),
            children: [
              "\u52A0\u5165\u9078\u53D6\u7684 ",
              picked.length,
              " \u4F4D"
            ]
          }
        ),
        /* @__PURE__ */ jsx2("button", { type: "button", className: "btn btn-small", disabled, onClick: () => fill(void 0), children: "\u81EA\u52D5\u88DC\u6EFF\u5230 10 \u4EBA" }),
        /* @__PURE__ */ jsx2("button", { type: "button", className: "btn btn-small btn-ghost", disabled: disabled || aiSeats === 0, onClick: clear, children: "\u79FB\u9664\u5168\u90E8 AI" })
      ] }),
      frozen && /* @__PURE__ */ jsx2("p", { className: "mini-desc", children: "\u904A\u6232\u9032\u884C\u4E2D\u4E0D\u80FD\u8ABF\u6574 AI\u3002" }),
      msg && /* @__PURE__ */ jsx2("p", { className: "hint-ok", children: msg })
    ] })
  ] });
}

// src/components/Logo.tsx
import { jsx as jsx3, jsxs as jsxs3 } from "react/jsx-runtime";
function Logo({ size = 88, className }) {
  return /* @__PURE__ */ jsxs3(
    "svg",
    {
      className: className ? `wolf-logo ${className}` : "wolf-logo",
      width: size,
      height: size,
      viewBox: "0 0 128 128",
      role: "img",
      "aria-label": "\u66B4\u7259\u72FC\u4EBA\u6BBA\u6A19\u8A8C",
      children: [
        /* @__PURE__ */ jsxs3("defs", { children: [
          /* @__PURE__ */ jsxs3("radialGradient", { id: "wolf-logo-bg", cx: "50%", cy: "42%", r: "62%", children: [
            /* @__PURE__ */ jsx3("stop", { offset: "0%", stopColor: "#1d2622" }),
            /* @__PURE__ */ jsx3("stop", { offset: "100%", stopColor: "#0e1211" })
          ] }),
          /* @__PURE__ */ jsxs3("linearGradient", { id: "wolf-logo-fur", x1: "0", y1: "0", x2: "0", y2: "1", children: [
            /* @__PURE__ */ jsx3("stop", { offset: "0%", stopColor: "#c9a98f" }),
            /* @__PURE__ */ jsx3("stop", { offset: "100%", stopColor: "#8f6f5f" })
          ] })
        ] }),
        /* @__PURE__ */ jsx3("circle", { cx: "64", cy: "64", r: "60", fill: "url(#wolf-logo-bg)", stroke: "#2b332d", strokeWidth: "2" }),
        /* @__PURE__ */ jsx3("circle", { cx: "64", cy: "64", r: "52", fill: "none", stroke: "#3a463f", strokeWidth: "1", strokeDasharray: "3 6", opacity: "0.7" }),
        /* @__PURE__ */ jsx3(
          "path",
          {
            d: "M96 24 a19 19 0 1 0 11 33 a15 15 0 1 1 -11 -33 Z",
            fill: "#b6a066",
            opacity: "0.28"
          }
        ),
        /* @__PURE__ */ jsx3(
          "path",
          {
            d: "M64 20 L84 40 L102 34 L97 60 C97 86 83 105 64 110 C45 105 31 86 31 60 L26 34 L44 40 Z",
            fill: "none",
            stroke: "url(#wolf-logo-fur)",
            strokeWidth: "3",
            strokeLinejoin: "round"
          }
        ),
        /* @__PURE__ */ jsx3("path", { d: "M44 42 L52 52 L45 58 Z", fill: "#b07a72", opacity: "0.55" }),
        /* @__PURE__ */ jsx3("path", { d: "M84 42 L76 52 L83 58 Z", fill: "#b07a72", opacity: "0.55" }),
        /* @__PURE__ */ jsx3("path", { d: "M40 58 L58 62 M88 58 L70 62", stroke: "#c9a98f", strokeWidth: "2.4", strokeLinecap: "round", opacity: "0.8" }),
        /* @__PURE__ */ jsx3("path", { d: "M43 66 Q50 61 57 66 Q50 70 43 66 Z", fill: "#d97b6c" }),
        /* @__PURE__ */ jsx3("path", { d: "M85 66 Q78 61 71 66 Q78 70 85 66 Z", fill: "#d97b6c" }),
        /* @__PURE__ */ jsx3("circle", { cx: "50", cy: "66", r: "1.6", fill: "#0e1211" }),
        /* @__PURE__ */ jsx3("circle", { cx: "78", cy: "66", r: "1.6", fill: "#0e1211" }),
        /* @__PURE__ */ jsx3("path", { d: "M64 68 V82", stroke: "#c9a98f", strokeWidth: "2.2", strokeLinecap: "round", opacity: "0.7" }),
        /* @__PURE__ */ jsx3("path", { d: "M64 82 L73 91 L64 97 L55 91 Z", fill: "#8f6f5f", stroke: "#c9a98f", strokeWidth: "1.6", strokeLinejoin: "round" }),
        /* @__PURE__ */ jsx3("path", { d: "M64 97 V102", stroke: "#c9a98f", strokeWidth: "1.8", strokeLinecap: "round" }),
        /* @__PURE__ */ jsx3("path", { d: "M64 102 Q57 101 53 97 M64 102 Q71 101 75 97", stroke: "#c9a98f", strokeWidth: "1.6", fill: "none", strokeLinecap: "round" }),
        /* @__PURE__ */ jsx3("path", { d: "M56 99 L58 108 L61 100 Z", fill: "#e8e6da", opacity: "0.92" }),
        /* @__PURE__ */ jsx3("path", { d: "M72 99 L70 108 L67 100 Z", fill: "#e8e6da", opacity: "0.92" }),
        /* @__PURE__ */ jsx3("path", { d: "M32 72 L24 76 L30 82 L23 88 L33 92", stroke: "#8f6f5f", strokeWidth: "2", fill: "none", strokeLinejoin: "round", opacity: "0.75" }),
        /* @__PURE__ */ jsx3("path", { d: "M96 72 L104 76 L98 82 L105 88 L95 92", stroke: "#8f6f5f", strokeWidth: "2", fill: "none", strokeLinejoin: "round", opacity: "0.75" })
      ]
    }
  );
}

// src/components/DocOverlay.tsx
import { useEffect } from "react";

// src/components/Markdown.tsx
import { jsx as jsx4, jsxs as jsxs4 } from "react/jsx-runtime";
function splitRow(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((s) => s.trim());
}
function isTableSep(line) {
  const t = line.trim();
  if (!t.includes("-")) return false;
  return /^\|?[\s:-]+\|[\s:|-]*$/.test(t) || /^\|?[\s:-]*\|?$/.test(t);
}
function parse(source) {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();
    if (line === "") {
      i += 1;
      continue;
    }
    if (/^#{1,4}\s+/.test(line)) {
      const m = /^(#{1,4})\s+(.*)$/.exec(line);
      blocks.push({ kind: "h", level: m[1].length, text: m[2].trim() });
      i += 1;
      continue;
    }
    if (/^-{3,}$/.test(line) || /^\*{3,}$/.test(line)) {
      blocks.push({ kind: "hr" });
      i += 1;
      continue;
    }
    if (line.startsWith(">")) {
      const buf2 = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        buf2.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ kind: "quote", text: buf2.join(" ") });
      continue;
    }
    if (line.startsWith("|")) {
      const header = splitRow(line);
      const rows = [];
      i += 1;
      if (i < lines.length && isTableSep(lines[i])) i += 1;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      blocks.push({ kind: "table", header, rows });
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i += 1;
      }
      blocks.push({ kind: "ul", items });
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push({ kind: "ol", items });
      continue;
    }
    const buf = [line];
    i += 1;
    while (i < lines.length) {
      const t = lines[i].trim();
      if (t === "" || /^#{1,4}\s/.test(t) || /^-{3,}$/.test(t) || t.startsWith(">") || t.startsWith("|") || /^[-*]\s+/.test(t) || /^\d+\.\s+/.test(t)) break;
      buf.push(t);
      i += 1;
    }
    blocks.push({ kind: "p", text: buf.join(" ") });
  }
  return blocks;
}
function inline(text) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let m;
  let key = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const token = m[0];
    if (token.startsWith("**")) {
      out.push(/* @__PURE__ */ jsx4("strong", { children: token.slice(2, -2) }, `b${key}`));
    } else if (token.startsWith("`")) {
      out.push(/* @__PURE__ */ jsx4("code", { children: token.slice(1, -1) }, `c${key}`));
    } else {
      const mm = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      out.push(
        /* @__PURE__ */ jsx4("a", { href: mm[2], target: "_blank", rel: "noopener noreferrer", children: mm[1] }, `a${key}`)
      );
    }
    key += 1;
    last = m.index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
function Markdown({ source }) {
  const blocks = parse(source);
  return /* @__PURE__ */ jsx4("div", { className: "md", children: blocks.map((b, idx) => {
    switch (b.kind) {
      case "h": {
        const Tag = `h${Math.min(4, Math.max(1, b.level))}`;
        return /* @__PURE__ */ jsx4(Tag, { className: `md-h md-h${b.level}`, children: inline(b.text) }, idx);
      }
      case "hr":
        return /* @__PURE__ */ jsx4("hr", { className: "md-hr" }, idx);
      case "quote":
        return /* @__PURE__ */ jsx4("blockquote", { className: "md-quote", children: inline(b.text) }, idx);
      case "ul":
        return /* @__PURE__ */ jsx4("ul", { className: "md-ul", children: b.items.map((it, j) => /* @__PURE__ */ jsx4("li", { children: inline(it) }, j)) }, idx);
      case "ol":
        return /* @__PURE__ */ jsx4("ol", { className: "md-ol", children: b.items.map((it, j) => /* @__PURE__ */ jsx4("li", { children: inline(it) }, j)) }, idx);
      case "table":
        return /* @__PURE__ */ jsx4("div", { className: "md-table-wrap", children: /* @__PURE__ */ jsxs4("table", { className: "md-table", children: [
          /* @__PURE__ */ jsx4("thead", { children: /* @__PURE__ */ jsx4("tr", { children: b.header.map((h, j) => /* @__PURE__ */ jsx4("th", { children: inline(h) }, j)) }) }),
          /* @__PURE__ */ jsx4("tbody", { children: b.rows.map((row, j) => /* @__PURE__ */ jsx4("tr", { children: row.map((c, k) => /* @__PURE__ */ jsx4("td", { children: inline(c) }, k)) }, j)) })
        ] }) }, idx);
      default:
        return /* @__PURE__ */ jsx4("p", { className: "md-p", children: inline(b.text) }, idx);
    }
  }) });
}

// src/components/DocOverlay.tsx
import { jsx as jsx5, jsxs as jsxs5 } from "react/jsx-runtime";
function DocOverlay({ title, markdown, onClose }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return /* @__PURE__ */ jsxs5("div", { className: "doc-overlay", role: "dialog", "aria-modal": "true", "aria-label": title, children: [
    /* @__PURE__ */ jsx5("div", { className: "doc-backdrop", onClick: onClose, "aria-hidden": "true" }),
    /* @__PURE__ */ jsxs5("section", { className: "doc-panel", children: [
      /* @__PURE__ */ jsxs5("header", { className: "doc-head", children: [
        /* @__PURE__ */ jsx5("h2", { className: "doc-title", children: title }),
        /* @__PURE__ */ jsx5("button", { type: "button", className: "btn btn-small btn-ghost", onClick: onClose, children: "\u95DC\u9589" })
      ] }),
      /* @__PURE__ */ jsx5("div", { className: "doc-body", children: /* @__PURE__ */ jsx5(Markdown, { source: markdown }) })
    ] })
  ] });
}

// raw:/root/workspace/wolfgame-V4/src/content/manual.md
var manual_default = "# \u66B4\u7259\u72FC\u4EBA\u6BBA\uFF5C\u904A\u6232\u8AAA\u660E\u66F8\n\n> \u7B2C\u4E00\u6B21\u73A9\u5148\u770B\u300C\u4E00\u5206\u9418\u770B\u61C2\u300D\uFF0C\u518D\u4F9D\u9700\u8981\u67E5\u4E0B\u9762\u7684\u898F\u5247\u3002\n> \u9019\u662F\u4E00\u6B3E**\u55AE\u4E00\u623F\u9593\u3001\u6587\u5B57\u767C\u8A00**\u7684\u72FC\u4EBA\u6BBA\uFF1A\u6C92\u6709\u8A9E\u97F3\u3001\u4E0D\u7528\u8A3B\u518A\u5E33\u865F\uFF0C\u4F3A\u670D\u5668\u81EA\u52D5\u7576\u4E0A\u5E1D\u3002\n\n---\n\n## \u4E00\u5206\u9418\u770B\u61C2\n\n1. \u8F38\u5165**\u5BC6\u78BC**\u8207**\u66B1\u7A31**\u9032\u623F \u2192 \u9078\u4E00\u500B\u5EA7\u4F4D \u2192 \u6309\u300C\u6E96\u5099\u300D\u3002\n2. \u4E3B\u6301\u4EBA\u9078\u6A21\u5F0F\u3001\u8A2D\u5B9A\u89D2\u8272\u5F8C\u958B\u5C40\u3002\n3. **\u6D3E\u5C0D\u6A21\u5F0F**\uFF1A\u591C\u665A\uFF08\u53EA\u6709\u7279\u5B9A\u89D2\u8272\u884C\u52D5\uFF09\u2192 \u5929\u4EAE\u516C\u544A\u6B7B\u8A0A \u2192 \u767D\u5929\u8F2A\u6D41\u767C\u8A00 \u2192 \u6295\u7968\u653E\u9010 \u2192 \u907A\u8A00\uFF0F\u958B\u69CD \u2192 \u4E0B\u4E00\u591C\uFF0C\u76F4\u5230\u72FC\u4EBA\u5168\u6EC5\u6216\u597D\u4EBA\u5168\u6EC5\u3002\n4. **\u8F15\u91CF\u6A21\u5F0F\uFF083\uFF5E4 \u4EBA\uFF09**\uFF1A\u6C92\u6709\u591C\u665A\uFF0C\u8A0E\u8AD6\u4E00\u8F2A\u5F8C\u53EA\u6295\u4E00\u6B21\u7968\uFF0C\u76F4\u63A5\u5224\u52DD\u8CA0\u3002\n5. \u4F60\u7684\u89D2\u8272**\u53EA\u6709\u81EA\u5DF1\u770B\u5F97\u5230**\uFF1B\u9664\u4E86\u767D\u75F4\u7FFB\u724C\u3001\u767D\u72FC\u738B\u81EA\u7206\u7B49\u516C\u958B\u4E8B\u4EF6\u5916\uFF0C\u6240\u6709\u4EBA\u7684\u8EAB\u5206\u8981\u7B49\u904A\u6232\u7D50\u675F\u624D\u516C\u958B\u3002\n6. \u6D3E\u5C0D\u6A21\u5F0F\u958B\u5C40\u5F8C\u6703\u516C\u958B\u300C\u9019\u5C40\u6709\u54EA\u4E9B\u89D2\u8272\u3001\u5404\u5E7E\u5F35\u300D\uFF0C\u4F46**\u4E0D\u6703\u516C\u958B\u8AB0\u62FF\u5230\u4EC0\u9EBC**\u3002\n\n| \u9805\u76EE | \u6D3E\u5C0D\u6A21\u5F0F | \u8F15\u91CF\u6A21\u5F0F |\n| --- | --- | --- |\n| \u4EBA\u6578 | 5\uFF5E10 \u4EBA | 3\uFF5E4 \u4EBA |\n| \u89D2\u8272 | 21 \u7A2E\u89D2\u8272\uFF0C\u4E3B\u6301\u4EBA\u81EA\u9078 | \u53EA\u6709\u6751\u6C11\u3001\u72FC\u4EBA |\n| \u591C\u665A | \u6709\uFF0C\u5B8C\u6574\u591C\u9593\u6D41\u7A0B | **\u6C92\u6709\u591C\u665A** |\n| \u6D41\u7A0B | \u767C\u8A00 \u2192 \u6295\u7968 \u2192 \u591C\u665A \u2192 \u2026 | \u8A0E\u8AD6\u4E00\u8F2A \u2192 \u6295\u7968\u4E00\u6B21 \u2192 \u7D50\u675F |\n| \u9069\u5408 | 5 \u4EBA\u4EE5\u4E0A | 3\uFF5E4 \u4EBA |\n\n---\n\n## 1. \u5165\u5834\u8207\u623F\u9593\u898F\u5247\n\n### 1.1 \u5165\u5834\n- \u9700\u8981\u300C\u623F\u9593\u5BC6\u78BC\u300D\u8207\u300C\u66B1\u7A31\u300D\uFF08\u6700\u591A 20 \u5B57\uFF09\u3002\u5BC6\u78BC\u8ACB\u5411\u66B4\u7259\u7D22\u53D6\u3002\n- \u4E0D\u7528\u8A3B\u518A\u3001\u4E0D\u7528\u5E33\u865F\u3001\u4E0D\u6536\u96C6\u500B\u4EBA\u8CC7\u6599\u3002\n- \u6C92\u6709\u8A9E\u97F3\u3001\u6C92\u6709\u8996\u8A0A\u3001\u6C92\u6709\u89C0\u773E\u6A21\u5F0F\u3001\u6C92\u6709\u591A\u623F\u9593\uFF1B\u5168\u7AD9\u53EA\u6709\u9019\u4E00\u9593\u623F\u3002\n\n### 1.2 \u5EA7\u4F4D\u8207\u6E96\u5099\n- \u623F\u9593\u56FA\u5B9A **10 \u500B\u5EA7\u4F4D**\uFF0C\u6700\u591A 10 \u4EBA\u3002\n- \u5728\u7B49\u5F85\u5927\u5EF3\u9EDE\u7A7A\u4F4D\u5165\u5EA7\uFF1B\u9EDE\u81EA\u5DF1\u7684\u5EA7\u4F4D\u53EF\u96E2\u5EA7\u3002\n- \u8981\u63DB\u66B1\u7A31\u6216\u96E2\u958B\u623F\u9593\uFF0C\u6309\u300C\u63DB\u66B1\u7A31\uFF0F\u96E2\u958B\u300D\u56DE\u5230\u767B\u5165\u9801\u91CD\u65B0\u8F38\u5165\uFF08\u50C5\u7B49\u5F85\u5927\u5EF3\u53EF\u7528\uFF09\u3002\n- \u5165\u5EA7\u5F8C\u6309\u300C\u6E96\u5099\u300D\u3002**\u6240\u6709\u4EBA**\u90FD\u6E96\u5099\u597D\uFF0C\u800C\u4E14\u4EBA\u6578\u7B26\u5408\uFF08\u6D3E\u5C0D\u6A21\u5F0F\u9084\u8981\u89D2\u8272\u5F35\u6578\u7B26\u5408\uFF09\uFF0C\u4E3B\u6301\u4EBA\u624D\u80FD\u958B\u5C40\u3002\n\n### 1.3 \u4E3B\u6301\u4EBA\n- **\u7B2C\u4E00\u4F4D\u5165\u5EA7\u7684\u4EBA**\u81EA\u52D5\u6210\u70BA\u4E3B\u6301\u4EBA\u3002\n- \u4E3B\u6301\u4EBA\u96E2\u7DDA\u6642\uFF0C\u5176\u4ED6\u5DF2\u5165\u5EA7\u73A9\u5BB6\u53EF\u6309\u300C\u6210\u70BA\u4E3B\u6301\u4EBA\u300D\u63A5\u624B\uFF08**\u50C5\u7B49\u5F85\u5927\u5EF3**\uFF09\u3002\n- \u4E3B\u6301\u4EBA\u6309\u300C\u63DB\u66B1\u7A31\uFF0F\u96E2\u958B\u300D\u6642\uFF0C\u4E3B\u6301\u6703**\u81EA\u52D5\u4EA4\u7D66\u7B2C\u4E00\u4F4D\u5728\u5EA7\u73A9\u5BB6**\u3002\n- AI \u4E0D\u6703\u6210\u70BA\u4E3B\u6301\u4EBA\u3002\n- \u4E3B\u6301\u4EBA\u53EF\u4EE5\uFF1A\u5207\u63DB\u6A21\u5F0F\u3001\u8A2D\u5B9A\u89D2\u8272\u3001\u8A2D\u5B9A\u767C\u8A00\u79D2\u6578\u3001\u958B\u95DC\u300C\u9748\u9B42\u4E92\u63DB\u300D\u3001\u52A0\u5165\uFF0F\u79FB\u9664 AI\u3001\u6307\u5B9A\u66FF\u88DC\u3001\u8E22\u4EBA\uFF08\u50C5\u7B49\u5F85\u5927\u5EF3\uFF09\u3001\u95DC\u9589\u623F\u9593\uFF08\u4EFB\u4F55\u6642\u5019\uFF09\u3001\u958B\u5C40\u3002\n- **\u95DC\u9589\u623F\u9593\uFF1D\u522A\u9664\u672C\u5C40\u6240\u6709\u8CC7\u6599**\uFF0C\u6240\u6709\u4EBA\u56DE\u5230\u767B\u5165\u9801\uFF1B\u88AB\u8E22\u7684\u4EBA\u4E5F\u6703\u56DE\u5230\u767B\u5165\u9801\u3002\n- \u904A\u6232\u9032\u884C\u4E2D\uFF1A\u4E0D\u80FD\u63DB\u5EA7\u4F4D\u3001\u4E0D\u80FD\u8E22\u4EBA\u3001\u4E0D\u80FD\u52A0 AI\u3001\u4E0D\u80FD\u81EA\u5DF1\u96E2\u958B\uFF1B\u53EA\u80FD\u7B49\u672C\u5C40\u7D50\u675F\u6216\u7531\u4E3B\u6301\u4EBA\u95DC\u623F\u3002\n\n### 1.4 \u9023\u7DDA\u8207\u65B7\u7DDA\n- \u91CD\u65B0\u6574\u7406\u6216\u77ED\u66AB\u65B7\u7DDA\uFF1A\u6703\u81EA\u52D5\u7528\u539F\u8EAB\u5206\u56DE\u5230\u539F\u5EA7\u4F4D\uFF08\u540C\u4E00\u500B\u700F\u89BD\u5668 cookie\uFF09\u3002\n- **\u7B49\u5F85\u5927\u5EF3**\u6642\u63DB\u88DD\u7F6E\u6216\u6E05\u6389 cookie\uFF0C\u7528**\u540C\u4E00\u500B\u66B1\u7A31**\u767B\u5165\u6703\u63A5\u56DE\u539F\u672C\u7684\u5EA7\u4F4D\uFF08\u8A72\u5EA7\u4F4D\u5FC5\u9808\u96E2\u7DDA\uFF09\uFF1B\u904A\u6232\u9032\u884C\u4E2D\u4E0D\u958B\u653E\uFF0C\u9700\u7528\u539F\u700F\u89BD\u5668 cookie\u3002\n- \u7B49\u5F85\u5927\u5EF3\u65B7\u7DDA\uFF1A\u5EA7\u4F4D\u4FDD\u7559 **2 \u5206\u9418**\uFF1B\u8D85\u904E\u5C31\u91CB\u653E\u3002\n- \u904A\u6232\u9032\u884C\u4E2D\u65B7\u7DDA\uFF1A\u5EA7\u4F4D\u8207\u89D2\u8272\u4FDD\u7559\uFF0C\u53EF\u91CD\u9023\u56DE\u4F86\u7E7C\u7E8C\u73A9\u3002\n- \u904A\u6232\u9032\u884C\u4E2D**\u4E0D\u80FD**\u7528\u300C\u540C\u4E00\u500B\u66B1\u7A31\u300D\u5728\u65B0\u88DD\u7F6E\u63A5\u7BA1\u5EA7\u4F4D\uFF08\u907F\u514D\u5225\u4EBA\u5192\u7528\u4F60\u7684\u89D2\u8272\uFF09\uFF1B\u8ACB\u7528\u539F\u672C\u7684\u700F\u89BD\u5668\u91CD\u9023\u3002\u7B49\u5F85\u5927\u5EF3\u6642\u624D\u5141\u8A31\u540C\u66B1\u7A31\u63A5\u56DE\u3002\n- \u767B\u5165\u72C0\u614B\u6700\u9577\u4FDD\u7559 **12 \u5C0F\u6642**\uFF1B\u623F\u9593\u88AB\u95DC\u9589\u3001\u88AB\u8E22\u3001\u6216\u7CFB\u7D71\u91CD\u7F6E\u6703\u63D0\u524D\u5931\u6548\u3002\n- **\u9592\u7F6E\u6E05\u7A7A**\uFF1A\u623F\u9593\u5167\u6C92\u6709\u4EFB\u4F55\u5DF2\u5165\u5EA7\u73A9\u5BB6\u5728\u7DDA\u6EFF **20 \u5206\u9418**\uFF0C\u7CFB\u7D71\u6703\u81EA\u52D5\u6E05\u7A7A\u623F\u9593\u3002\n- \u4F3A\u670D\u5668\u82E5\u4F11\u7720\u6216\u91CD\u555F\uFF0C\u672C\u5C40\u8CC7\u6599\u6703\u6D88\u5931\uFF08\u904A\u6232\u72C0\u614B\u5B58\u5728\u8A18\u61B6\u9AD4\uFF09\uFF0C\u9700\u8981\u91CD\u65B0\u958B\u5C40\u3002\n- \u540C\u4E00 IP \u6700\u591A **10 \u689D\u9023\u7DDA**\uFF08\u540C\u4E00\u500B WiFi \u901A\u5E38\u7B97\u540C\u4E00 IP\uFF0C\u7D04\u53EF 10 \u4EBA\u540C\u6642\u5728\u7DDA\uFF09\u3002\n\n### 1.5 \u5927\u5EF3\u804A\u5929\n- \u7B49\u5F85\u5927\u5EF3\u6709\u804A\u5929\u5BA4\uFF0C\u6240\u6709\u4EBA\u90FD\u770B\u5F97\u5230\u3002\n- **\u958B\u5C40\u6642\u6703\u6E05\u7A7A**\uFF0C\u804A\u5929\u5167\u5BB9\u4E0D\u6703\u5E36\u9032\u5C0D\u5C40\u3002\n\n---\n\n## 2. \u6D3E\u5C0D\u6A21\u5F0F\uFF1A\u5B8C\u6574\u6D41\u7A0B\n\n### 2.1 \u958B\u5C40\u689D\u4EF6\n- \u5165\u5EA7 **5\uFF5E10 \u4EBA**\uFF08\u771F\u4EBA\u4E0D\u8DB3 5 \u4EBA\u6642\uFF0C\u8ACB\u4E3B\u6301\u4EBA\u52A0 AI \u88DC\u4F4D\uFF0C\u6216\u6539\u73A9\u8F15\u91CF\u6A21\u5F0F\uFF09\u3002\n- \u89D2\u8272\u7E3D\u5F35\u6578\u5FC5\u9808**\u7B49\u65BC\u5165\u5EA7\u4EBA\u6578**\u3002\n- **\u81F3\u5C11 1 \u96BB\u72FC\uFF0C\u4E14\u4E0D\u80FD\u5168\u90E8\u90FD\u662F\u72FC**\u3002\n- \u6240\u6709\u4EBA\u90FD\u6309\u4E86\u6E96\u5099\u3002\n- \u958B\u5C40\u5F8C\u89D2\u8272\u7531\u4F3A\u670D\u5668\u96A8\u6A5F\u6D17\u724C\u767C\u724C\uFF0C**\u914D\u7F6E\u51CD\u7D50**\uFF0C\u4E0D\u80FD\u518D\u6539\u3002\n\n### 2.2 \u958B\u5C40\u6642\u516C\u958B\u7684\u8CC7\u8A0A\n- \u516C\u958B\u300C\u672C\u5C40\u89D2\u8272\u6E05\u55AE\u8207\u5F35\u6578\u300D\uFF0C\u4F8B\u5982\uFF1A\u72FC\u4EBA \xD73\u3001\u9810\u8A00\u5BB6 \xD71\u3001\u5973\u5DEB \xD71\u3001\u6751\u6C11 \xD73\u3002\n- **\u4E0D\u516C\u958B**\u300C\u8AB0\u62FF\u5230\u54EA\u500B\u89D2\u8272\u300D\u3002\n- \u4F60\u81EA\u5DF1\u53EA\u6703\u770B\u5230\u81EA\u5DF1\u7684\u89D2\u8272\u5361\u3002\n\n### 2.3 \u591C\u665A\uFF08\u4F9D\u5E8F 5 \u500B\u6B65\u9A5F\uFF09\n\n\u6BCF\u500B\u6B65\u9A5F\u6700\u591A **30 \u79D2**\uFF1B\u8A72\u6B65\u9A5F\u6C92\u6709\u89D2\u8272\u53EF\u884C\u52D5\u6703\u76F4\u63A5\u8DF3\u904E\uFF1B\u8A72\u6B65\u9A5F\u6240\u6709\u4EBA\u90FD\u9001\u51FA\u5F8C\u6703\u63D0\u524D\u9032\u4E0B\u4E00\u6B65\u3002\n\n| \u6B65\u9A5F | \u53EF\u884C\u52D5\u89D2\u8272 | \u505A\u4EC0\u9EBC |\n| --- | --- | --- |\n| \u591C\u665A\u30FB\u6E96\u5099 | \u7344\u5352 | \u95DC\u62BC\u4E00\u4EBA |\n| \u591C\u665A\u30FB\u7B2C 1 \u6B65 | \u5B88\u885B\u3001\u70CF\u9D09\u3001\u4E18\u6BD4\u7279 | \u5B88\u4EBA\uFF0F\u8A5B\u5492\uFF0F\u727D\u60C5\u4FB6\uFF08\u4E18\u6BD4\u7279\u50C5\u7B2C 1 \u591C\uFF09 |\n| \u591C\u665A\u30FB\u7B2C 2 \u6B65 | \u6240\u6709\u72FC\u4EBA\u89D2\u8272 | \u5171\u540C\u6C7A\u5B9A\u4ECA\u665A\u5200\u8AB0 |\n| \u591C\u665A\u30FB\u7B2C 3 \u6B65 | \u5973\u5DEB | \u7528\u89E3\u85E5\u3001\u7528\u6BD2\u85E5\uFF0C\u6216\u4E0D\u7528 |\n| \u591C\u665A\u30FB\u7B2C 4 \u6B65 | \u9810\u8A00\u5BB6\u3001\u5075\u63A2\u6751\u6C11 | \u67E5\u9A57\u4E00\u4EBA\u9663\u71DF |\n\n- \u53EA\u6709\u8F2A\u5230\u4F60\u7684\u89D2\u8272\u6642\uFF0C\u624D\u6703\u770B\u5230\u884C\u52D5\u9762\u677F\uFF1B\u5176\u4ED6\u4EBA\u770B\u5230\u300C\u7B49\u5F85\u300D\u3002\n- \u72FC\u968A\u4EE5\u591A\u6578\u6C7A\u6C7A\u5B9A\u5200\u53E3\uFF1B\u72FC\u4EBA\u4E4B\u9593\u770B\u5F97\u5230\u5F7C\u6B64\u8207\u7576\u591C\u5200\u53E3\u3002\n- \u5973\u5DEB\u6703\u770B\u5230\u300C\u7576\u591C\u88AB\u72FC\u5200\u7684\u662F\u8AB0\u300D\uFF0C\u53EF\u6C7A\u5B9A\u8981\u4E0D\u8981\u6551\u3002\n- \u591C\u665A\u6240\u6709\u884C\u52D5\u90FD\u662F\u79D8\u5BC6\u7684\uFF0C\u5929\u4EAE\u624D\u6703\u516C\u544A\u7D50\u679C\u3002\n\n### 2.4 \u5929\u4EAE\n- \u516C\u544A\u6628\u591C\u51FA\u5C40\u8005\uFF1B\u82E5\u6C92\u4EBA\u6B7B\u4EA1\uFF0C\u516C\u544A\u300C\u5E73\u5B89\u591C\u300D\u3002\n- \u82E5\u718A\u9084\u5B58\u6D3B\uFF0C\u6703\u516C\u544A\u300C\u718A\u5486\u54EE\u300D\u6216\u300C\u718A\u6C92\u6709\u5486\u54EE\u300D\uFF08**\u4E0D\u6307\u540D\u8AB0\u662F\u72FC**\uFF09\u3002\n- \u82E5\u70CF\u9D09\u6709\u8A5B\u5492\uFF0C\u6703\u516C\u544A\u300C\u672C\u8F2A\u6295\u7968\u4E2D\u67D0\u73A9\u5BB6\u82E5\u88AB\u6295\uFF0C\u5F97\u7968 +1\u300D\u3002\n- \u591C\u665A\u6B7B\u8005\u9032\u5165\u907A\u8A00\u3002\n\n### 2.5 \u767D\u5929\u8F2A\u9EA5\u767C\u8A00\n- \u6240\u6709\u5B58\u6D3B\u73A9\u5BB6\u4F9D**\u5EA7\u4F4D\u865F\u7531\u5C0F\u5230\u5927**\u8F2A\u6D41\u767C\u8A00\uFF1B\u88AB\u7981\u8A00\u8005\u8DF3\u904E\u3002\n- \u540C\u4E00\u8F2A\u53EF\u4EE5\u9023\u7E8C\u9001\u591A\u5247\uFF0C\u4F46\u5169\u5247\u4E4B\u9593\u81F3\u5C11\u9593\u9694 **2 \u79D2**\uFF08\u592A\u5FEB\u6703\u88AB\u7CFB\u7D71\u5FFD\u7565\uFF09\uFF1B\u6BCF\u5247\u6700\u591A **500 \u5B57**\u3002\n- \u9810\u8A2D\u300C**\u4E0D\u9650\u6642**\u300D\uFF080 \u79D2\uFF09\uFF0C\u8B1B\u5B8C\u6309\u300C\u7D50\u675F\u767C\u8A00\u300D\u63DB\u4E0B\u4E00\u4F4D\u3002\n- \u4E3B\u6301\u4EBA\u53EF\u628A\u767C\u8A00\u79D2\u6578\u8A2D\u70BA **0\uFF5E3600 \u79D2**\uFF080\uFF1D\u4E0D\u9650\u6642\uFF09\uFF1B\u6642\u9593\u5230\u6703\u81EA\u52D5\u63DB\u4EBA\u3002\n- \u5C0F\u63D0\u9192\uFF1A\u4E0D\u9650\u6642\u767C\u8A00\u6642\uFF0C\u82E5\u767C\u8A00\u8005\u65B7\u7DDA\u4E14\u6C92\u6709\u6309\u300C\u7D50\u675F\u767C\u8A00\u300D\uFF0C\u6D41\u7A0B\u6703\u505C\u5728\u8A72\u56DE\u5408\u7B49\u4ED6\u91CD\u9023\uFF1B\u60F3\u907F\u514D\u5361\u4F4F\u53EF\u8ACB\u4E3B\u6301\u4EBA\u8A2D 60\uFF5E120 \u79D2\u3002\n- \u53EA\u6709\u8F2A\u5230\u7684\u4EBA\u80FD\u767C\u8A00\uFF1B\u51FA\u5C40\u8005\u4E0D\u80FD\u5728\u767D\u5929\u516C\u958B\u767C\u8A00\uFF08\u907A\u8A00\u968E\u6BB5\u9664\u5916\uFF09\u3002\n- **\u6295\u7968\u968E\u6BB5\u7981\u6B62\u767C\u8A00**\u3002\n\n### 2.6 \u6295\u7968\u8207 PK\n- \u53EA\u6709\u5B58\u6D3B\u73A9\u5BB6\u80FD\u6295\u7968\uFF1B\u51FA\u5C40\u8005\u4E0D\u80FD\u6295\u7968\u3002\n- \u4E00\u4EBA\u4E00\u7968\uFF0C\u53EF\u6295\u7D66\u4EFB\u4E00\u5B58\u6D3B\u73A9\u5BB6\uFF08\u7CFB\u7D71\u6C92\u6709\u7981\u6B62\u6295\u81EA\u5DF1\uFF09\uFF0C\u4E5F\u53EF\u4EE5**\u68C4\u7968**\u3002\n- \u6295\u7968\u662F**\u79D8\u5BC6\u7684**\uFF1A\u756B\u9762\u53EA\u986F\u793A\u300C\u5DF2\u6295\u5E7E\u4EBA\u300D\uFF0C\u4E0D\u6703\u986F\u793A\u8AB0\u6295\u7D66\u8AB0\u3002\n- \u6700\u9AD8\u7968\u8005\u88AB\u653E\u9010\uFF1B\u53EA\u516C\u544A\u300C\u67D0\u73A9\u5BB6\u4EE5 N \u7968\u906D\u653E\u9010\u300D\u3002\n- **\u5E73\u7968 \u2192 \u9032\u5165 PK**\uFF1A\u53EA\u80FD\u6295\u7D66\u5E73\u7968\u7684\u5019\u9078\u4EBA\uFF0C\u518D\u6295\u4E00\u6B21\uFF1B\u6240\u6709\u5B58\u6D3B\u73A9\u5BB6\u90FD\u53EF\u4EE5\u6295\uFF08\u5305\u542B\u5019\u9078\u4EBA\u81EA\u5DF1\uFF09\u3002\n- PK \u4ECD\u5E73\u7968\u6216\u6C92\u6709\u6709\u6548\u7968 \u2192 \u672C\u8F2A**\u4E0D\u653E\u9010\u4EFB\u4F55\u4EBA**\u3002\n- \u5168\u54E1\u68C4\u7968\u6216\u6C92\u6709\u6709\u6548\u7968 \u2192 \u672C\u8F2A**\u4E0D\u653E\u9010\u4EFB\u4F55\u4EBA**\uFF1B\u7121\u4EBA\u653E\u9010\u4E5F\u6703\u76F4\u63A5\u9032\u5165\u4E0B\u4E00\u591C\u3002\n- \u6295\u7968\u8207 PK \u5404 **45 \u79D2**\uFF1B\u6240\u6709\u5B58\u6D3B\u73A9\u5BB6\u90FD\u6295\u5B8C\u6703\u63D0\u524D\u958B\u7968\uFF0C\u4E0D\u5FC5\u7B49\u6EFF\u3002\n- \u6295\u7968\u9001\u51FA\u5F8C\u756B\u9762\u6703\u9396\u5B9A\uFF0C**\u8ACB\u78BA\u8A8D\u518D\u6295**\u3002\n- \u7279\u6B8A\u52A0\u7968\uFF1A\u6295\u7968\u6751\u6C11\u7684\u4E00\u7968\u7B97 **2 \u7968**\uFF1B\u88AB\u70CF\u9D09\u8A5B\u5492\u7684\u4EBA\u82E5\u88AB\u6295\uFF0C\u5F97\u7968\u518D **+1**\uFF1B\u767D\u75F4\u7FFB\u724C\u5F8C**\u5931\u53BB\u6295\u7968\u6B0A**\u3002\n\n### 2.7 \u907A\u8A00\u8207\u958B\u69CD\n- \u591C\u665A\u6B7B\u8005\u8207\u88AB\u653E\u9010\u8005\u53EF\u4EE5\u7559\u907A\u8A00\uFF0C\u6BCF\u4EBA **60 \u79D2**\u3002\n- \u7375\u4EBA\u3001\u72FC\u738B\u82E5\u56E0**\u72FC\u5200**\u6216**\u88AB\u6295\u7968\u653E\u9010**\u800C\u51FA\u5C40\uFF0C\u53EF\u5728 **30 \u79D2**\u5167\u958B\u69CD\u5E36\u8D70\u4E00\u540D\u5B58\u6D3B\u73A9\u5BB6\uFF08\u4E5F\u53EF\u4EE5\u4E0D\u5E36\uFF09\uFF1B\u958B\u69CD\u5F8C\u6703\u5224\u5B9A\u52DD\u8CA0\uFF0C\u53EF\u80FD\u76F4\u63A5\u7D50\u675F\u3002\n- \u88AB\u6BD2\u6B7B\u3001\u6B89\u60C5\u3001\u81EA\u7206\u8005**\u4E0D\u80FD\u958B\u69CD**\u3002\n- **\u767D\u72FC\u738B\u81EA\u7206**\uFF1A\u81EA\u5DF1\u51FA\u5C40\uFF0C\u53EF\u518D\u6307\u5B9A\u4E00\u540D\u5B58\u6D3B\u73A9\u5BB6\u4E00\u8D77\u51FA\u5C40\uFF1B\u7ACB\u5373\u5165\u591C\uFF0C\u6C92\u6709\u907A\u8A00\u3001\u4E0D\u80FD\u958B\u69CD\uFF08\u82E5\u56E0\u6B64\u5206\u51FA\u52DD\u8CA0\u5247\u76F4\u63A5\u7D50\u675F\uFF09\u3002\n- **\u767D\u75F4\u7B2C\u4E00\u6B21\u88AB\u653E\u9010**\uFF1A\u7FFB\u724C\u514D\u6B7B\u3001\u5931\u53BB\u6295\u7968\u6B0A\u3001\u53EF\u7E7C\u7E8C\u767C\u8A00\uFF0C\u6C92\u6709\u907A\u8A00\u3002\n\n### 2.8 \u52DD\u8CA0\u8207\u4E0B\u4E00\u8F2A\n- \u72FC\u4EBA\u5168\u90E8\u51FA\u5C40 \u2192 **\u597D\u4EBA\u9663\u71DF\u52DD**\u3002\n- \u6240\u6709\u975E\u72FC\u73A9\u5BB6\u51FA\u5C40 \u2192 **\u72FC\u4EBA\u9663\u71DF\u52DD**\u3002\n- \u4E18\u6BD4\u7279\u7B97\u597D\u4EBA\u9663\u71DF\u3002\n- \u6BCF\u6B21\u6709\u4EBA\u51FA\u5C40\u5F8C\u90FD\u6703**\u7ACB\u523B\u5224\u5B9A\u52DD\u8CA0**\uFF0C\u53EF\u80FD\u76F4\u63A5\u7D50\u675F\u3002\n- \u9084\u6C92\u5206\u51FA\u52DD\u8CA0 \u2192 \u9032\u5165\u4E0B\u4E00\u591C\uFF08\u7B2C N \u8F2A\uFF09\uFF0C\u91CD\u8907\u4E0A\u8FF0\u6D41\u7A0B\u3002\n- \u904A\u6232\u7D50\u675F\u5F8C**\u516C\u958B\u6240\u6709\u4EBA\u8EAB\u5206**\uFF1B\u4EFB\u4F55\u5DF2\u5165\u5EA7\u73A9\u5BB6\u53EF\u6309\u300C\u8FD4\u56DE\u5927\u5EF3\u300D\u91CD\u65B0\u958B\u5C40\u3002\n- \u56DE\u5230\u5927\u5EF3\u5F8C\u5EA7\u4F4D\u4FDD\u7559\u3001\u89D2\u8272\u6E05\u7A7A\uFF0C\u5927\u5BB6\u8981\u91CD\u65B0\u6309\u6E96\u5099\u3002\n\n---\n\n## 3. \u89D2\u8272\u5927\u5168\uFF0821 \u7A2E\uFF09\n\n> \u597D\u4EBA\u9663\u71DF\uFF1D\u795E\u8077\uFF0B\u5E73\u6C11\uFF0B\u4E18\u6BD4\u7279\uFF1B\u72FC\u4EBA\u9663\u71DF\uFF1D\u6240\u6709\u72FC\u89D2\u8272\u3002\n> \u4EE5\u4E0B 21 \u7A2E\u89D2\u8272\u53EA\u51FA\u73FE\u5728**\u6D3E\u5C0D\u6A21\u5F0F**\uFF1B\u8F15\u91CF\u6A21\u5F0F\u53EA\u6709\u6751\u6C11\u8207\u72FC\u4EBA\uFF0C\u800C\u4E14\u72FC\u4EBA\u4E4B\u9593\u4E92\u4E0D\u76F8\u8A8D\u3002\n\n### 3.1 \u901F\u67E5\u8868\n\n| \u89D2\u8272 | \u9663\u71DF | \u80FD\u529B |\n| --- | --- | --- |\n| \u72FC\u4EBA | \u72FC | \u6BCF\u665A\u8207\u72FC\u968A\u5171\u540C\u5200\u4EBA\uFF1B\u770B\u5F97\u5230\u72FC\u968A\u53CB\u3002 |\n| \u96B1\u72FC | \u72FC | \u540C\u72FC\u4EBA\uFF1B\u88AB\u67E5\u9A57\u6642\u986F\u793A\u300C\u597D\u4EBA\u300D\u3002 |\n| \u767D\u72FC\u738B | \u72FC | \u540C\u72FC\u4EBA\uFF1B\u767D\u5929\u53EF\u81EA\u7206\u5E36\u8D70\u4E00\u4EBA\uFF0C\u7ACB\u5373\u5165\u591C\u3002 |\n| \u72FC\u738B | \u72FC | \u540C\u72FC\u4EBA\uFF1B\u51FA\u5C40\u6642\u53EF\u958B\u69CD\uFF08\u6BD2\u6BBA\uFF0F\u6B89\u60C5\uFF0F\u81EA\u7206\u9664\u5916\uFF09\u3002 |\n| \u72FC\u7F8E\u4EBA | \u72FC | \u540C\u72FC\u4EBA\uFF1B\u9B45\u60D1\u76EE\u6A19\uFF1D\u7576\u665A\u5200\u4EBA\u76EE\u6A19\uFF0C\u81EA\u5DF1\u51FA\u5C40\u6642\u5C0D\u65B9\u6B89\u60C5\u3002 |\n| \u5B88\u885B | \u795E | \u6BCF\u665A\u5B88\u4E00\u4EBA\u514D\u75AB\u72FC\u5200\uFF1B\u4E0D\u53EF\u9023\u5B88\u540C\u4E00\u4EBA\u3002 |\n| \u5973\u5DEB | \u795E | \u89E3\u85E5\u6551\u4EBA\u3001\u6BD2\u85E5\u6BBA\u4EBA\uFF0C\u5404\u4E00\u6B21\uFF0C\u540C\u591C\u4E0D\u53EF\u96D9\u7528\u3002 |\n| \u9810\u8A00\u5BB6 | \u795E | \u6BCF\u665A\u67E5\u9A57\u4E00\u4EBA\u9663\u71DF\uFF0C\u7D50\u679C\u53EA\u6709\u81EA\u5DF1\u770B\u5230\u3002 |\n| \u7375\u4EBA | \u795E | \u88AB\u72FC\u5200\uFF0F\u653E\u9010\u51FA\u5C40\u53EF\u958B\u69CD\u3002 |\n| \u767D\u75F4 | \u795E | \u7B2C\u4E00\u6B21\u88AB\u653E\u9010\u7FFB\u724C\u514D\u6B7B\uFF0C\u4F46\u5931\u53BB\u6295\u7968\u6B0A\u3002 |\n| \u9A0E\u58EB | \u795E | \u767D\u5929\u6C7A\u9B25\u4E00\u6B21\uFF1A\u67E5\u5230\u72FC\u5C0D\u65B9\u6B7B\uFF0C\u67E5\u5230\u597D\u4EBA\u81EA\u5DF1\u6B7B\u3002 |\n| \u718A | \u795E | \u5929\u4EAE\u6642\u82E5\u5DE6\u53F3\u9130\u5C45\u6709\u72FC\uFF0C\u516C\u958B\u5486\u54EE\uFF08\u4E0D\u6307\u540D\uFF09\u3002 |\n| \u7981\u8A00\u9577\u8001 | \u795E | \u6BCF\u5C40\u4E00\u6B21\uFF0C\u6307\u5B9A\u4E00\u4EBA\u4E0B\u4E00\u8F2A\u8DF3\u904E\u767C\u8A00\u3002 |\n| \u70CF\u9D09 | \u795E | \u6BCF\u665A\u8A5B\u5492\u4E00\u4EBA\uFF0C\u6B21\u65E5\u88AB\u6295\u6642\u5F97\u7968 +1\u3002 |\n| \u7344\u5352 | \u795E | \u6BCF\u665A\u95DC\u62BC\u4E00\u4EBA\uFF0C\u5C0D\u65B9\u7576\u591C\u6280\u80FD\u5931\u6548\u4E14\u514D\u75AB\u72FC\u5200\u3002 |\n| \u5E7D\u9748 | \u795E | \u6BCF\u5C40\u4E00\u6B21\uFF0C\u8207\u4E00\u540D\u51FA\u5C40\u8005\u5169\u4EBA\u79C1\u804A\u3002 |\n| \u6751\u6C11 | \u6C11 | \u6C92\u6709\u80FD\u529B\u3002 |\n| \u6295\u7968\u6751\u6C11 | \u6C11 | \u6295\u7968\u6642\u4E00\u7968\u7B97 2 \u7968\u3002 |\n| \u5075\u63A2\u6751\u6C11 | \u6C11 | \u6BCF\u5C40\u4E00\u6B21\u67E5\u9A57\uFF0C\u7D50\u679C\u53EA\u6709\u81EA\u5DF1\u770B\u5230\u3002 |\n| \u66FF\u88DC\u6751\u6C11 | \u6C11 | \u7B49\u5F85\u5927\u5EF3\u7684\u516C\u958B\u6A19\u8A18\uFF0C\u6C92\u6709\u984D\u5916\u6280\u80FD\u3002 |\n| \u4E18\u6BD4\u7279 | \u7B2C\u4E09\u65B9 | \u7B2C\u4E00\u591C\u9023\u7D50\u5169\u4EBA\u70BA\u60C5\u4FB6\uFF1B\u4E00\u65B9\u6B7B\u53E6\u4E00\u65B9\u6B89\u60C5\uFF1B\u7B97\u597D\u4EBA\u3002 |\n\n### 3.2 \u72FC\u4EBA\u9663\u71DF\uFF085 \u7A2E\uFF09\n\n- **\u72FC\u4EBA**\uFF1A\u665A\u4E0A\u8207\u968A\u53CB\u4E00\u8D77\u5200\u4EBA\uFF1B\u770B\u5F97\u5230\u72FC\u968A\u53CB\u8207\u7576\u591C\u5200\u53E3\u3002\n- **\u96B1\u72FC**\uFF1A\u88AB\u9810\u8A00\u5BB6\uFF0F\u5075\u63A2\u67E5\u9A57\u6642\u986F\u793A\u300C\u597D\u4EBA\u300D\uFF0C\u4F46\u5BE6\u969B\u4E0A\u662F\u72FC\uFF0C\u52DD\u8CA0\u7B97\u72FC\u3002\n- **\u767D\u72FC\u738B**\uFF1A\u767D\u5929\u767C\u8A00\u6216\u6295\u7968\u968E\u6BB5\u53EF**\u81EA\u7206**\uFF08\u6BCF\u5C40\u4E00\u6B21\uFF09\uFF0C\u81EA\u5DF1\u51FA\u5C40\uFF0C\u53EF\u518D\u6307\u5B9A\u4E00\u540D\u5B58\u6D3B\u73A9\u5BB6\u4E00\u8D77\u51FA\u5C40\uFF0C\u7ACB\u5373\u5165\u591C\u3001\u7121\u907A\u8A00\u3001\u4E0D\u80FD\u958B\u69CD\uFF08\u82E5\u56E0\u6B64\u5206\u51FA\u52DD\u8CA0\u5247\u76F4\u63A5\u7D50\u675F\uFF09\u3002\n- **\u72FC\u738B**\uFF1A\u51FA\u5C40\u6642\u53EF\u958B\u69CD\uFF08\u6BD2\u6BBA\u3001\u6B89\u60C5\u3001\u81EA\u7206\u9664\u5916\uFF09\u3002\n- **\u72FC\u7F8E\u4EBA**\uFF1A\u7576\u665A\u7684\u5200\u4EBA\u76EE\u6A19\u540C\u6642\u5C31\u662F\u9B45\u60D1\u5C0D\u8C61\uFF08**\u4E0D\u80FD\u5200 A\u3001\u9B45\u60D1 B**\uFF1B\u53EF\u6BCF\u591C\u6539\u5C0D\u8C61\uFF09\uFF1B\u72FC\u7F8E\u4EBA\u81EA\u5DF1\u51FA\u5C40\u6642\uFF0C**\u6700\u8FD1\u4E00\u6B21\u9B45\u60D1\u7684\u5C0D\u8C61**\u6B89\u60C5\u3002\u9B45\u60D1\u5C0D\u8C61\u53EA\u6709\u72FC\u7F8E\u4EBA\u77E5\u9053\u3002\n\n### 3.3 \u795E\u8077\uFF0811 \u7A2E\uFF09\n\n- **\u5B88\u885B**\uFF1A\u6BCF\u665A\u5B88\u4E00\u4EBA\uFF0C\u8A72\u4EBA\u7576\u591C\u514D\u75AB\u72FC\u5200\uFF1B\u4E0D\u80FD\u5B88\u81EA\u5DF1\uFF1B**\u4E0D\u53EF\u9023\u7E8C\u5169\u665A\u5B88\u540C\u4E00\u4EBA**\uFF08\u9078\u5230\u540C\u4E00\u4EBA\u8996\u70BA\u4ECA\u665A\u6C92\u5B88\uFF09\u3002\n- **\u5973\u5DEB**\uFF1A\u89E3\u85E5\u3001\u6BD2\u85E5\u5404\u4E00\u74F6\uFF0C\u5404\u7528\u4E00\u6B21\uFF1B**\u540C\u591C\u4E0D\u53EF\u540C\u6642\u4F7F\u7528**\uFF1B\u89E3\u85E5\u53EA\u80FD\u6551\u300C\u7576\u591C\u88AB\u72FC\u5200\u7684\u4EBA\u300D\uFF1B\u6BD2\u85E5\u53EF\u6BD2\u6B7B\u4E00\u540D**\u5176\u4ED6**\u5B58\u6D3B\u73A9\u5BB6\uFF08\u88AB\u7344\u5352\u95DC\u62BC\u8005\u4E5F\u6BD2\u5F97\u6B7B\uFF09\uFF1B\u5973\u5DEB\u770B\u5F97\u5230\u7576\u591C\u88AB\u5200\u8005\u662F\u8AB0\u3002\n- **\u9810\u8A00\u5BB6**\uFF1A\u6BCF\u665A\u67E5\u9A57\u4E00\u540D**\u5176\u4ED6**\u5B58\u6D3B\u73A9\u5BB6\u300C\u72FC\uFF0F\u975E\u72FC\u300D\uFF0C\u7D50\u679C\u53EA\u6709\u81EA\u5DF1\u770B\u5230\uFF1B\u67E5\u9A57\u7D00\u9304\u6703\u7D2F\u7A4D\uFF1B\u96B1\u72FC\u986F\u793A\u597D\u4EBA\u3002\n- **\u7375\u4EBA**\uFF1A\u6C92\u6709\u591C\u9593\u884C\u52D5\uFF1B\u88AB\u72FC\u5200\u6216\u88AB\u6295\u7968\u653E\u9010\u6642\u53EF\u958B\u69CD\uFF1B\u6BD2\u6B7B\u3001\u6B89\u60C5\u3001\u81EA\u7206\u4E0D\u53EF\u3002\n- **\u767D\u75F4**\uFF1A\u7B2C\u4E00\u6B21\u88AB\u653E\u9010\u7FFB\u724C\u514D\u6B7B\uFF0C\u4F46\u6C38\u4E45\u5931\u53BB\u6295\u7968\u6B0A\uFF1B\u4ECD\u53EF\u767C\u8A00\u3001\u4ECD\u6703\u88AB\u5200\u6216\u6BD2\u6B7B\uFF1B**\u7B2C\u4E8C\u6B21\u88AB\u653E\u9010\u5C31\u6703\u6B7B**\u3002\n- **\u9A0E\u58EB**\uFF1A\u767D\u5929\u767C\u8A00\u968E\u6BB5\u53EF\u767C\u8D77\u6C7A\u9B25\uFF08\u6BCF\u5C40\u4E00\u6B21\uFF09\uFF1B\u76EE\u6A19\u662F\u72FC \u2192 \u76EE\u6A19\u51FA\u5C40\uFF1B\u76EE\u6A19\u4E0D\u662F\u72FC \u2192 \u81EA\u5DF1\u51FA\u5C40\uFF1B\u6C7A\u9B25\u5F8C**\u7576\u5929\u76F4\u63A5\u7D50\u675F\uFF0C\u4E0D\u6295\u7968**\uFF08\u82E5\u56E0\u6B64\u5206\u51FA\u52DD\u8CA0\u5247\u76F4\u63A5\u7D50\u675F\uFF09\u3002\n- **\u718A**\uFF1A\u5929\u4EAE\u6642\u82E5\u718A\u9084\u6D3B\u8457\uFF0C\u6AA2\u67E5\u5DE6\u53F3\u76F8\u9130\u7684\u5169\u500B\u5EA7\u4F4D\uFF08\u53EA\u7B97\u9084\u6D3B\u8457\u7684\u4EBA\uFF1B\u6B7B\u8005\u6216\u7A7A\u4F4D\u4E0D\u5F80\u5916\u627E\uFF09\u6709\u6C92\u6709\u72FC\uFF1B\u6709 \u2192 \u516C\u958B\u300C\u718A\u5486\u54EE\u300D\uFF0C\u6C92\u6709 \u2192 \u300C\u718A\u6C92\u6709\u5486\u54EE\u300D\uFF1B\u4E0D\u6703\u6307\u540D\u8AB0\u662F\u72FC\uFF1B\u718A\u6B7B\u5F8C\u4E0D\u518D\u5486\u54EE\u3002\n- **\u7981\u8A00\u9577\u8001**\uFF1A\u767D\u5929\u767C\u8A00\u968E\u6BB5\u53EF\u6307\u5B9A\u4E00\u4EBA\uFF08\u6BCF\u5C40\u4E00\u6B21\uFF09\uFF0C\u5C0D\u65B9**\u4E0B\u4E00\u8F2A**\u767C\u8A00\u88AB\u8DF3\u904E\u3002\n- **\u70CF\u9D09**\uFF1A\u6BCF\u665A\u53EF\u8A5B\u5492\u4E00\u540D**\u5176\u4ED6**\u5B58\u6D3B\u73A9\u5BB6\uFF1B\u88AB\u8A5B\u5492\u8005\u6B21\u65E5\u82E5\u88AB\u6295\u7968\uFF0C\u5F97\u7968 **+1**\uFF08\u53EA\u6709\u771F\u7684\u6709\u4EBA\u6295\u4ED6\u624D\u52A0\uFF09\u3002\n- **\u7344\u5352**\uFF1A\u6BCF\u665A\u95DC\u62BC\u4E00\u540D\u5176\u4ED6\u5B58\u6D3B\u73A9\u5BB6\uFF1B**\u4E0D\u53EF\u9023\u7E8C\u5169\u665A\u95DC\u540C\u4E00\u4EBA**\uFF1B\u88AB\u95DC\u62BC\u8005\u7576\u591C**\u81EA\u5DF1\u7684\u591C\u9593\u884C\u52D5\u6703\u88AB\u5FFD\u7565**\uFF08\u4E0D\u80FD\u5200\u4EBA\u3001\u67E5\u9A57\u3001\u7528\u85E5\u3001\u5B88\u8B77\u3001\u8A5B\u5492\u3001\u9B45\u60D1\u3001\u727D\u60C5\u4FB6\uFF09\uFF0C\u4E14**\u514D\u75AB\u72FC\u5200**\uFF1B\u5973\u5DEB\u6BD2\u85E5\u4ECD\u53EF\u6BD2\u6B7B\u4ED6\uFF1B\u88AB\u95DC\u62BC\u8005**\u4E0D\u6703\u6536\u5230\u4EFB\u4F55\u901A\u77E5**\u3002\n- **\u5E7D\u9748**\uFF1A\u6BCF\u5C40\u4E00\u6B21\uFF0C\u5728\u767D\u5929\uFF08\u767C\u8A00\u3001\u907A\u8A00\u3001\u6295\u7968\u968E\u6BB5\uFF09\u6307\u5B9A\u4E00\u540D\u5DF2\u51FA\u5C40\u73A9\u5BB6\uFF08\u5E7D\u9748\u672C\u4EBA\u5FC5\u9808\u5B58\u6D3B\uFF1B\u5834\u4E0A\u6C92\u6709\u51FA\u5C40\u8005\u6642\u4E0D\u80FD\u767C\u52D5\uFF09\uFF0C\u958B\u555F\u5169\u4EBA\u79C1\u804A\uFF1B\u53EA\u6709\u4F60\u5011\u5169\u4EBA\u770B\u5F97\u5230\uFF0C\u6B7B\u8005\u53EF\u4EE5\u56DE\u8A71\uFF1B\u6703\u8A71\u6301\u7E8C\u5230\u904A\u6232\u7D50\u675F\uFF1B\u4E0A\u5E1D\u65E5\u8A8C\u4E0D\u6703\u986F\u793A\u3002\n\n### 3.4 \u5E73\u6C11\uFF084 \u7A2E\uFF09\n\n- **\u6751\u6C11**\uFF1A\u6C92\u6709\u80FD\u529B\u3002\n- **\u6295\u7968\u6751\u6C11**\uFF1A\u6295\u7968\u6642\u4E00\u7968\u7B97 2 \u7968\u3002\n- **\u5075\u63A2\u6751\u6C11**\uFF1A\u6BCF\u5C40\u4E00\u6B21\u67E5\u9A57\u4E00\u540D**\u5176\u4ED6**\u5B58\u6D3B\u73A9\u5BB6\uFF08\u591C\u665A\u7B2C 4 \u6B65\uFF09\uFF0C\u7D50\u679C\u53EA\u6709\u81EA\u5DF1\u770B\u5230\uFF1B\u96B1\u72FC\u986F\u793A\u597D\u4EBA\u3002\n- **\u66FF\u88DC\u6751\u6C11**\uFF1A\u4E3B\u6301\u4EBA\u53EF\u5728\u7B49\u5F85\u5927\u5EF3\u6307\u5B9A\uFF1B\u53EA\u6709\u516C\u958B\u6A19\u8A18\uFF0C\u958B\u5C40\u5F8C\u6C92\u6709\u984D\u5916\u6280\u80FD\u3002\n\n### 3.5 \u7B2C\u4E09\u65B9\uFF081 \u7A2E\uFF09\n\n- **\u4E18\u6BD4\u7279**\uFF1A\u7B2C\u4E00\u591C\u53EF\u9023\u7D50\u5169\u540D\u5B58\u6D3B\u73A9\u5BB6\uFF08\u53EF\u4EE5\u662F\u81EA\u5DF1\uFF09\u6210\u70BA\u60C5\u4FB6\uFF1B\u53EA\u6709\u4E18\u6BD4\u7279\u77E5\u9053\u5C0D\u8C61\uFF1B\u4E00\u65B9\u51FA\u5C40\uFF0C\u53E6\u4E00\u65B9\u6B89\u60C5\uFF1B\u4E18\u6BD4\u7279\u7B97\u597D\u4EBA\u9663\u71DF\u3002\n\n### 3.6 \u5BB9\u6613\u641E\u932F\u7684\u7D30\u7BC0\n\n- **\u540C\u5B88\u540C\u6551**\uFF1A\u5B88\u885B\u8207\u5973\u5DEB\u540C\u6642\u4FDD\u8B77\u540C\u4E00\u4EBA\uFF0C\u8A72\u4EBA**\u4ECD\u6703\u6B7B\u4EA1**\uFF08\u76EE\u524D\u56FA\u5B9A\u898F\u5247\uFF09\u3002\n- \u5B88\u885B\uFF0F\u7344\u5352\u9078\u5230\u300C\u4E0A\u4E00\u591C\u540C\u4E00\u4EBA\u300D\u6642\uFF0C\u7CFB\u7D71\u8996\u70BA\u4ECA\u665A\u6C92\u5B88\uFF0F\u6C92\u95DC\uFF0C**\u4E0D\u6703\u8DF3\u8B66\u544A**\u3002\n- \u5B88\u885B\uFF0F\u7344\u5352\u82E5\u4E00\u76F4\u9078\u540C\u4E00\u500B\u4EBA\uFF0C\u6703\u4E00\u76F4\u8996\u70BA\u6C92\u5B88\uFF0F\u6C92\u95DC\uFF0C\u76F4\u5230\u6539\u9078\u5225\u4EBA\u3002\n- \u88AB\u95DC\u62BC\u8005\u514D\u75AB\u7684\u662F**\u72FC\u5200**\uFF1B\u6BD2\u85E5\u3001\u653E\u9010\u3001\u6C7A\u9B25\u3001\u958B\u69CD\u90FD\u7167\u5E38\u751F\u6548\u3002\n- \u96B1\u72FC\u88AB\u67E5\u9A57\u986F\u793A\u597D\u4EBA\uFF0C\u4F46\u4ECD\u662F\u72FC\u4EBA\u9663\u71DF\uFF0C**\u52DD\u8CA0\u7B97\u72FC**\u3002\n- **\u6B89\u60C5\u800C\u6B7B\u7684\u4EBA\u4E0D\u6703\u958B\u69CD**\uFF0C\u4E5F\u4E0D\u6703\u518D\u9023\u9396\uFF1B\u4F46\u5148\u6B7B\u7684\u90A3\u500B\u4EBA\u82E5\u7B26\u5408\u958B\u69CD\u689D\u4EF6\uFF0C\u4ECD\u53EF\u958B\u69CD\u3002\n- \u767D\u75F4\u7FFB\u724C\u5F8C\u4ECD\u662F\u5B58\u6D3B\u73A9\u5BB6\uFF0C\u6703\u6392\u9032\u767C\u8A00\u9806\u5E8F\uFF0C\u53EA\u662F\u4E0D\u80FD\u6295\u7968\uFF08\u6295\u7968\u9762\u677F\u4ECD\u53EF\u80FD\u51FA\u73FE\uFF0C\u4F46\u7968\u4E0D\u6703\u88AB\u8A08\u7B97\uFF09\u3002\n- \u72FC\u7F8E\u4EBA\u51FA\u5C40\u6642\uFF0C\u53EA\u6709\u300C\u6700\u8FD1\u4E00\u6B21\u9B45\u60D1\u7684\u5C0D\u8C61\u300D\u6703\u6B89\u60C5\u3002\n\n---\n\n## 4. \u8F15\u91CF\u6A21\u5F0F\uFF083\uFF5E4 \u4EBA\uFF09\n\n### 4.1 \u70BA\u4EC0\u9EBC\u6709\u9019\u500B\u6A21\u5F0F\n- 3\uFF5E4 \u4EBA\u73A9\u6A19\u6E96\u72FC\u4EBA\u6BBA\uFF0C\u6703\u9000\u5316\u6210\u300C\u4E8C\u9078\u4E00\u300D\u6216\u300C\u4E09\u9078\u4E00\u300D\uFF1A\u4EBA\u6578\u592A\u5C11\uFF0C\u591C\u665A\u8207\u795E\u8077\u7B49\u65BC\u76F4\u63A5\u7D66\u7B54\u6848\u3002\n- \u6240\u4EE5\u8F15\u91CF\u6A21\u5F0F**\u62FF\u6389\u591C\u665A\u8207\u795E\u8077**\uFF0C\u53EA\u7559\u6751\u6C11\u8207\u72FC\u4EBA\uFF0C\u4E26\u628A\u300C\u6295\u7968\u300D\u8B8A\u6210\u552F\u4E00\u7684\u52DD\u8CA0\u624B\u6BB5\u3002\n\n### 4.2 \u4EBA\u6578\u8207\u914D\u724C\n\n| \u4EBA\u6578 | \u53EF\u80FD\u72FC\u6578 | \u7D44\u5408 |\n| --- | --- | --- |\n| 3 \u4EBA | 0 \u6216 2 | 3 \u6C11\uFF0F2 \u72FC 1 \u6C11 |\n| 4 \u4EBA | 0\u30012 \u6216 3 | 4 \u6C11\uFF0F2 \u72FC 2 \u6C11\uFF0F3 \u72FC 1 \u6C11 |\n\n- \u6BCF\u500B\u5141\u8A31\u7684\u72FC\u6578**\u6A5F\u7387\u76F8\u540C**\u3002\n- **\u4E0D\u6703\u525B\u597D 1 \u96BB\u72FC**\u3002\n- \u72FC\u6578**\u4E0D\u516C\u958B**\u3002\n- **\u72FC\u4EBA\u4E4B\u9593\u4E92\u4E0D\u76F8\u8A8D**\u3002\n\n### 4.3 \u6D41\u7A0B\n1. \u4E3B\u6301\u4EBA\u5728\u7B49\u5F85\u5927\u5EF3\u5207\u63DB\u300C\u8F15\u91CF\u6A21\u5F0F\u300D\uFF0C\u53EF\u586B**\u8A0E\u8AD6\u984C\u76EE**\uFF08\u6700\u591A 80 \u5B57\uFF0C\u53EF\u7559\u7A7A\uFF09\u3002\n2. \u6240\u6709\u4EBA\u6E96\u5099\u5F8C\u958B\u5C40\uFF0C**\u76F4\u63A5\u9032\u767D\u5929**\uFF1B\u7CFB\u7D71\u516C\u544A\u300C\u672C\u5C40\u6C92\u6709\u591C\u665A\u3001\u89D2\u8272\u6578\u91CF\u4E0D\u516C\u958B\u300D\u8207\u984C\u76EE\u3002\n3. \u5B58\u6D3B\u73A9\u5BB6\u4F9D\u5EA7\u4F4D\u8F2A\u6D41\u767C\u8A00\u4E00\u8F2A\uFF08\u898F\u5247\u540C\u6D3E\u5C0D\u6A21\u5F0F\uFF1A\u53EF\u591A\u5247\u3001\u9593\u9694 2 \u79D2\u30010 \u79D2\u4E0D\u9650\u6642\uFF09\u3002\n4. \u5168\u54E1\u6295\u7968\u4E00\u6B21\uFF08\u53EF\u68C4\u7968\uFF09\uFF1B\u6700\u9AD8\u7968\u8005\u653E\u9010\u3002\n5. \u5E73\u7968\u6216\u5168\u54E1\u68C4\u7968 \u2192 **\u7121\u4EBA\u653E\u9010**\u3002\n6. \u7ACB\u523B\u7D50\u7B97\u52DD\u8CA0\uFF0C\u516C\u958B\u6240\u6709\u4EBA\u8EAB\u5206\uFF1B**\u6C92\u6709\u907A\u8A00\u3001\u6C92\u6709 PK\u3001\u6C92\u6709\u7B2C\u4E8C\u8F2A**\u3002\n\n### 4.4 \u52DD\u8CA0\u8868\n\n| \u60C5\u6CC1 | \u7D50\u679C |\n| --- | --- |\n| \u653E\u9010\u5230**\u72FC\u4EBA** | \u597D\u4EBA\u9663\u71DF\u52DD |\n| \u653E\u9010\u5230**\u6751\u6C11**\uFF0C\u4E14\u672C\u5C40\u6709\u72FC | \u72FC\u4EBA\u9663\u71DF\u52DD |\n| \u653E\u9010\u5230**\u6751\u6C11**\uFF0C\u4F46\u672C\u5C40\u5176\u5BE6 **0 \u72FC** | **\u5E73\u624B\u30FB\u7121\u4EBA\u7372\u52DD** |\n| **\u7121\u4EBA\u653E\u9010**\uFF0C\u672C\u5C40\u6709\u72FC | \u72FC\u4EBA\u9663\u71DF\u52DD |\n| **\u7121\u4EBA\u653E\u9010**\uFF0C\u672C\u5C40 **0 \u72FC** | \u597D\u4EBA\u9663\u71DF\u52DD |\n\n- 0 \u72FC\u5C40\u662F\u9019\u500B\u6A21\u5F0F\u7684\u6838\u5FC3\uFF1A\u5168\u5834\u90FD\u662F\u597D\u4EBA\uFF0C\u4F46\u6C92\u4EBA\u77E5\u9053\uFF0C\u6240\u4EE5\u300C\u8A72\u4E0D\u8A72\u6295\u4EBA\u300D\u672C\u8EAB\u5C31\u662F\u5224\u65B7\uFF1B\u51A4\u6789\u597D\u4EBA\u5C31\u5E73\u624B\u3002\n\n### 4.5 \u8207\u6D3E\u5C0D\u6A21\u5F0F\u7684\u5DEE\u7570\n- \u6C92\u6709\u591C\u665A\u3001\u6C92\u6709\u795E\u8077\u3001\u6C92\u6709\u591C\u6BBA\u3001\u6C92\u6709\u907A\u8A00\u3001\u6C92\u6709 PK\u3001\u6C92\u6709\u7B2C\u4E8C\u8F2A\u3002\n- \u72FC\u6578\u96A8\u6A5F\u4E14\u4E0D\u516C\u958B\uFF1B\u72FC\u4E0D\u4E92\u8A8D\u3002\n- AI \u6700\u591A\u88DC\u5230 4 \u4EBA\uFF1BAI \u72FC\u4E5F\u4E0D\u77E5\u9053\u968A\u53CB\u3002\n- \u9748\u9B42\u4E92\u63DB\u4E0D\u9069\u7528\uFF08\u6C92\u6709\u591C\u665A\uFF0C\u9078\u9805\u96B1\u85CF\uFF09\u3002\n\n---\n\n## 5. \u9AD8\u968E\u73A9\u6CD5\uFF1A\u9748\u9B42\u4E92\u63DB\uFF08\u4E3B\u6301\u4EBA\u53EF\u958B\uFF09\n\n### 5.1 \u958B\u95DC\n- \u4E3B\u6301\u4EBA\u5728\u7B49\u5F85\u5927\u5EF3\u958B\u555F\uFF0C**\u9810\u8A2D\u95DC\u9589**\uFF1B\u958B\u5C40\u5F8C\u51CD\u7D50\u3002\n\n### 5.2 \u6642\u6A5F\u8207\u6A5F\u7387\n- \u5F9E**\u7B2C 1 \u5929\u7D50\u675F\u3001\u9032\u5165\u7B2C 2 \u591C\u524D**\u958B\u59CB\u62BD\uFF1B\u4E4B\u5F8C\u6BCF\u6B21\u300C\u767D\u5929 \u2192 \u591C\u665A\u300D\u90FD\u62BD\u4E00\u6B21\u3002\n- \u7B2C 1 \u6B21 **50%**\uFF0C\u4E4B\u5F8C\u6BCF\u6B21 **+5%**\uFF0C\u4E0A\u9650 **100%**\uFF1A\n\n| \u62BD\u9078 | \u7B2C 2 \u591C | \u7B2C 3 \u591C | \u7B2C 4 \u591C | \u7B2C 5 \u591C | \u2026 | \u7B2C 12 \u591C\u8D77 |\n| --- | --- | --- | --- | --- | --- | --- |\n| \u6A5F\u7387 | 50% | 55% | 60% | 65% | \u2026 | 100% |\n\n- **\u4E00\u5C40\u53EA\u6703\u767C\u52D5\u4E00\u6B21**\uFF1A\u62BD\u4E2D\u4E26\u5B8C\u6210\u4E92\u63DB\u5F8C\uFF0C\u7576\u665A\u8D77\u4E0D\u518D\u62BD\u53D6\u3002\n- \u6C92\u62BD\u4E2D\u4E0D\u6703\u516C\u544A\uFF1B\u62BD\u4E2D\u624D\u516C\u544A\u4E00\u6B21\u3002\n\n### 5.3 \u63DB\u8AB0\u3001\u63DB\u4EC0\u9EBC\n- **\u53EA\u6709\u5B58\u6D3B\u73A9\u5BB6**\u91CD\u65B0\u5206\u914D\u89D2\u8272\uFF1B\u5DF2\u51FA\u5C40\u8005\u7684\u89D2\u8272\u51CD\u7D50\u4E0D\u52D5\u3002\n- \u540C\u4E00\u6279\u89D2\u8272\u91CD\u65B0\u5206\u914D\uFF08**\u89D2\u8272\u7D44\u5408\u4E0D\u8B8A**\uFF09\u2192 \u72FC\uFF0F\u597D\u4EBA\u7684\u5B58\u6D3B\u6578\u91CF\u4E0D\u8B8A\uFF0C\u4E0D\u6703\u4E00\u63DB\u5C31\u5224\u52DD\u8CA0\u3002\n- \u80FD\u529B\u8207\u9663\u71DF**\u4E00\u8D77\u6539\u8B8A**\uFF1A\u72FC\u968A\u53CB\u540D\u55AE\u3001\u591C\u9593\u53EF\u884C\u52D5\u7684\u6B65\u9A5F\u3001\u67E5\u9A57\u7D50\u679C\u7684\u53EF\u898B\u6027\u90FD\u8DDF\u8457\u65B0\u89D2\u8272\u3002\n- \u6703\u76E1\u91CF\u8B93\u6BCF\u500B\u4EBA\u63DB\u5230\u4E0D\u540C\u89D2\u8272\uFF1B\u82E5\u677F\u4E0A\u6709\u91CD\u8907\u89D2\u8272\uFF08\u4F8B\u5982 2 \u500B\u6751\u6C11\uFF09\uFF0C\u7121\u6CD5\u4EBA\u4EBA\u4E0D\u540C\u6642\uFF0C\u53D6\u300C\u8B8A\u52D5\u4EBA\u6578\u6700\u591A\u300D\u7684\u5206\u914D\u3002\n\n### 5.4 \u300C\u8DDF\u4EBA\u300D\u8207\u300C\u8DDF\u89D2\u8272\u300D\n\n| \u8CC7\u6599 | \u6B78\u5C6C | \u4E92\u63DB\u5F8C |\n| --- | --- | --- |\n| \u60C5\u4FB6 | \u4EBA | \u7559\u5728\u539F\u73A9\u5BB6\u8EAB\u4E0A\uFF08\u8AB0\u8DDF\u8AB0\u662F\u4E00\u5C0D\u4E0D\u8B8A\uFF09 |\n| \u72FC\u7F8E\u4EBA\u9B45\u60D1\u5C0D\u8C61 | \u4EBA | \u7559\u5728\u539F\u73A9\u5BB6\u8EAB\u4E0A |\n| \u767D\u75F4\u7FFB\u724C | \u4EBA | \u7559\u5728\u539F\u73A9\u5BB6\u8EAB\u4E0A\uFF08\u7FFB\u904E\u724C\u7684\u4EBA\u6C38\u9060\u5931\u53BB\u6295\u7968\u6B0A\uFF09 |\n| \u7981\u8A00 | \u4EBA | \u7559\u5728\u539F\u73A9\u5BB6\u8EAB\u4E0A |\n| \u5E7D\u9748\u79C1\u804A\u6703\u8A71 | \u4EBA | \u6703\u8A71\u4E0D\u8B8A |\n| \u9810\u8A00\u5BB6\u67E5\u9A57\u6B77\u53F2 | \u89D2\u8272 | \u642C\u5230\u300C\u63DB\u5B8C\u4E4B\u5F8C\u6301\u6709\u9810\u8A00\u5BB6\u7684\u4EBA\u300D |\n| \u5075\u63A2\uFF0F\u9A0E\u58EB\uFF0F\u9577\u8001\u4F7F\u7528\u6B21\u6578 | \u89D2\u8272 | \u8DDF\u8457\u89D2\u8272\u642C |\n| \u5E7D\u9748\u4E00\u6B21\u6027\u984D\u5EA6 | \u89D2\u8272 | \u8DDF\u8457\u89D2\u8272\u642C |\n| \u5973\u5DEB\u89E3\u85E5\uFF0F\u6BD2\u85E5 | \u89D2\u8272 | \u8DDF\u8457\u89D2\u8272\uFF08\u5168\u57DF\u55AE\u503C\uFF09 |\n| \u5B88\u885B\uFF0F\u7344\u5352\u4E0A\u4E00\u591C\u76EE\u6A19 | \u89D2\u8272 | \u8DDF\u8457\u89D2\u8272\uFF08\u5168\u57DF\u55AE\u503C\uFF09 |\n| \u767D\u72FC\u738B\u81EA\u7206 | \u89D2\u8272 | \u8DDF\u8457\u89D2\u8272\uFF08\u5168\u57DF\u55AE\u503C\uFF09 |\n\n### 5.5 \u516C\u544A\u8207\u63D0\u793A\n- \u4E0A\u5E1D\u65E5\u8A8C\u53EA\u516C\u544A\u4E00\u53E5\u4E2D\u6027\u6587\u5B57\uFF1A\u300C\u9748\u9B42\u4E92\u63DB\u300D\u767C\u52D5\uFF1A\u6240\u6709\u5B58\u6D3B\u73A9\u5BB6\u7684\u89D2\u8272\u5DF2\u91CD\u65B0\u5206\u914D\uFF0C\u80FD\u529B\u8207\u9663\u71DF\u96A8\u4E4B\u6539\u8B8A\u3002\n- **\u4E0D\u516C\u544A**\u8AB0\u63DB\u5230\u4EC0\u9EBC\u3001\u8AB0\u662F\u72FC\u3001\u62BD\u4E86\u5E7E\u6B21\u624D\u4E2D\u3002\n- \u5C0D\u5C40\u9801\u6703\u51FA\u73FE\u300C\u26A0 \u9748\u9B42\u4E92\u63DB\u5DF2\u767C\u52D5 \xD71\uFF1A\u89D2\u8272\u5DF2\u6539\u8B8A\uFF0C\u8ACB\u91CD\u65B0\u78BA\u8A8D\u81EA\u5DF1\u7684\u80FD\u529B\u300D\u63D0\u793A\u689D\u3002\n\n---\n\n## 6. \u983B\u9053\u8207\u8CC7\u8A0A\u908A\u754C\n\n| \u983B\u9053 | \u8AB0\u770B\u5F97\u5230 | \u7528\u9014 |\n| --- | --- | --- |\n| \u4E0A\u5E1D\u65E5\u8A8C | \u5168\u9AD4 | \u7CFB\u7D71\u516C\u544A\uFF1A\u6B7B\u8A0A\u3001\u653E\u9010\u3001\u52DD\u8CA0\u3001\u718A\u5486\u54EE\u3001\u8A5B\u5492\u2026 |\n| \u516C\u958B\u767C\u8A00 | \u5168\u9AD4 | \u767D\u5929\u8F2A\u9EA5\u3001\u907A\u8A00 |\n| \u6B7B\u8005\u983B\u9053 | \u50C5\u51FA\u5C40\u8005 | \u51FA\u5C40\u8005\u804A\u5929 |\n| \u5927\u5EF3\u804A\u5929 | \u7B49\u5F85\u968E\u6BB5\u5168\u9AD4 | \u958B\u5C40\u524D\u804A\u5929\uFF0C\u958B\u5C40\u6E05\u7A7A |\n| \u5E7D\u9748\u79C1\u804A | \u5E7D\u9748\uFF0B\u88AB\u6307\u5B9A\u6B7B\u8005 | \u5169\u4EBA\u79C1\u804A |\n\n- \u5225\u4EBA\u7684\u89D2\u8272\u901A\u5E38\u8981\u7B49**\u904A\u6232\u7D50\u675F**\u624D\u6703\u516C\u958B\uFF1B\u767D\u75F4\u7FFB\u724C\u3001\u767D\u72FC\u738B\u81EA\u7206\u7B49\u516C\u958B\u4E8B\u4EF6\u4F8B\u5916\u3002\n- \u6D3E\u5C0D\u6A21\u5F0F\u958B\u5C40\u5F8C\u516C\u958B\u300C\u677F\u5B50\u7D44\u6210\u300D\uFF0C\u4F46**\u4E0D\u516C\u958B\u300C\u8AB0\u62FF\u5230\u4EC0\u9EBC\u300D**\u3002\n- \u8F15\u91CF\u6A21\u5F0F\u9023\u677F\u5B50\u7D44\u6210\u4E5F**\u4E0D\u516C\u958B**\u3002\n- \u591C\u665A\u53EA\u6709\u81EA\u5DF1\u7684\u884C\u52D5\u8207\u7D50\u679C\u770B\u5F97\u5230\uFF1B\u4E0A\u5E1D\u65E5\u8A8C\u4E0D\u6703\u5BEB\u51FA\u89D2\u8272\u540D\u6216\u6280\u80FD\u4F86\u6E90\u3002\n\n---\n\n## 7. \u4E3B\u6301\u4EBA\u64CD\u4F5C\u624B\u518A\n\n### 7.1 \u89D2\u8272\u914D\u7F6E\n- \u5F9E\u89D2\u8272\u5EAB\u52A0\u5165\u89D2\u8272\uFF0C\u8ABF\u6574\u5F35\u6578\uFF1B**\u795E\u8077\u8207\u4E18\u6BD4\u7279\u6BCF\u7A2E\u6700\u591A 2 \u5F35**\uFF0C\u72FC\u4EBA\u8207\u6751\u6C11\u6700\u591A 10 \u5F35\u3002\n- \u89D2\u8272\u7E3D\u6578\u5FC5\u9808\u7B49\u65BC\u5165\u5EA7\u4EBA\u6578\uFF1B\u81F3\u5C11 1 \u72FC\u3001\u4E0D\u53EF\u5168\u72FC\u3002\n- **\u6C92\u6709\u5F37\u5236**\u4E00\u5B9A\u8981\u6709\u6751\u6C11\u6216\u795E\u8077\uFF0C\u4E3B\u6301\u4EBA\u53EF\u81EA\u7531\u914D\uFF08\u53EA\u8981\u7B26\u5408\u4E0A\u9762\u5169\u689D\uFF09\u3002\n- \u5FEB\u901F\u677F\u5B50\uFF1A\n  - \u5FEB\u901F 5 \u4EBA\uFF1A1 \u72FC\u30011 \u9810\u8A00\u5BB6\u30013 \u6C11\u3002\n  - \u6A19\u6E96 9 \u4EBA\uFF1A3 \u72FC\u30013 \u795E\uFF08\u9810\u8A00\u5BB6\uFF0F\u5973\u5DEB\uFF0F\u7375\u4EBA\uFF09\u30013 \u6C11\u3002\n  - \u6B61\u6A02 9 \u4EBA\uFF1A3 \u72FC\u30014 \u795E\uFF08\u96D9\u9810\u8A00\u5BB6\uFF0F\u5973\u5DEB\uFF0F\u7375\u4EBA\uFF09\u30012 \u6C11\u3002\n  - \u9084\u539F\u9810\u8A2D\uFF1A3 \u72FC\u3001\u9810\u8A00\u5BB6\uFF0F\u5973\u5DEB\uFF0F\u7375\u4EBA\uFF0F\u5B88\u885B\u5404 1\u30012 \u6C11\u3002\n- \u53EF\u628A\u76EE\u524D\u914D\u7F6E\u5B58\u6210\u81EA\u8A02\u9810\u8A2D\uFF08\u5B58\u5728\u81EA\u5DF1\u7684\u700F\u89BD\u5668\uFF0C\u6700\u591A 8 \u7D44\uFF09\u3002\n\n### 7.2 \u5176\u4ED6\u8A2D\u5B9A\n- **\u767C\u8A00\u79D2\u6578**\uFF1A0\uFF5E3600 \u79D2\uFF1B0\uFF1D\u4E0D\u9650\u6642\u3002\n- **\u9748\u9B42\u4E92\u63DB**\uFF1A\u6D3E\u5C0D\u6A21\u5F0F\u53EF\u958B\u95DC\uFF08\u9810\u8A2D\u95DC\uFF09\u3002\n- **\u8F15\u91CF\u6A21\u5F0F\u8A0E\u8AD6\u984C\u76EE**\uFF1A\u6700\u591A 80 \u5B57\uFF0C\u53EF\u7559\u7A7A\u3002\n- \u76EE\u524D\u591C\u9593\u6BCF\u6B65 30 \u79D2\u3001\u6295\u7968 45 \u79D2\u3001\u907A\u8A00 60 \u79D2\u3001\u958B\u69CD 30 \u79D2\uFF08\u4ECB\u9762\u672A\u958B\u653E\u8ABF\u6574\uFF09\u3002\n\n### 7.3 \u7BA1\u7406\n- **\u8E22\u4EBA**\uFF1A\u50C5\u7B49\u5F85\u5927\u5EF3\uFF1B\u88AB\u8E22\u8005\u6703\u6536\u5230\u901A\u77E5\u3001\u65B7\u7DDA\u4E26\u56DE\u5230\u767B\u5165\u9801\u3002\n- **\u6307\u5B9A\u66FF\u88DC**\uFF1A\u50C5\u7B49\u5F85\u5927\u5EF3\uFF1B\u516C\u958B\u6A19\u8A18\uFF0C\u958B\u5C40\u5F8C\u6C92\u6709\u984D\u5916\u6548\u679C\u3002\n- **\u95DC\u9589\u623F\u9593**\uFF1A\u4EFB\u4F55\u6642\u5019\uFF1B\u522A\u9664\u672C\u5C40\u6240\u6709\u8CC7\u6599\uFF0C\u6240\u6709\u4EBA\u56DE\u767B\u5165\u9801\u3002\n- \u958B\u5C40\u5F8C\u914D\u7F6E\u51CD\u7D50\uFF0C\u4E0D\u80FD\u6539\u89D2\u8272\u3001\u6A21\u5F0F\u3001\u79D2\u6578\u3001\u9748\u9B42\u4E92\u63DB\u3002\n\n---\n\n## 8. AI \u966A\u73A9\n\n- 9 \u4F4D\u89D2\u8272\uFF1A\u7DA0\u8C37\u51FA\u4E45\u3001\u7206\u8C6A\u52DD\u5DF1\u3001\u8D64\u7FBD\u696D\u3001\u6BBA\u8001\u5E2B\u3001\u6F6E\u7530\u6E1A\u3001\u6210\u632F\u5B87\u3001\u7076\u9580\u70AD\u6CBB\u90CE\u3001\u827E\u9023\xB7\u8449\u5361\u3001\u6211\u59BB\u5584\u9038\u3002\n- \u4E3B\u6301\u4EBA\u53EF\u9078\u4EBA\u52A0\u5165\uFF0C\u6216\u6309\u300C\u81EA\u52D5\u88DC\u6EFF\u5230 10 \u4EBA\u300D\uFF1B\u8F15\u91CF\u6A21\u5F0F\u6700\u591A\u88DC\u5230 **4 \u4EBA**\u3002\n- AI \u8207\u771F\u4EBA\u4E00\u8D77\u62BD\u89D2\u8272\uFF1B**\u6D3E\u5C0D\u6A21\u5F0F\u4E0B**\u53EA\u77E5\u9053\u81EA\u5DF1\u7684\u89D2\u8272\uFF08\u72FC\u4EBA\u53E6\u5916\u77E5\u9053\u72FC\u968A\u53CB\uFF0C\u8DDF\u771F\u4EBA\u4E00\u6A23\uFF09\uFF0C\u4E0D\u6703\u5077\u770B\u5225\u4EBA\u7684\u89D2\u8272\u6216\u6B7B\u8005\u983B\u9053\u3002\n- AI \u5EA7\u4F4D\u6703**\u81EA\u52D5\u6E96\u5099**\uFF0C\u4E3B\u6301\u4EBA\u4E0D\u7528\u5E6B\u5B83\u6309\u3002\u52A0\u5165 AI \u5F8C\uFF08\u6D3E\u5C0D\u6A21\u5F0F\uFF09\uFF0C\u82E5\u89D2\u8272\u5F35\u6578\u4E0D\u8DB3\uFF0C\u7CFB\u7D71\u6703\u81EA\u52D5\u88DC\u5230\u5165\u5EA7\u4EBA\u6578\uFF08\u81F3\u5C11 1 \u72FC\uFF0C\u5176\u9918\u88DC\u6751\u6C11\uFF09\uFF0C\u4E0D\u6703\u4E3B\u52D5\u6E1B\u5C11\u4F60\u5DF2\u8A2D\u5B9A\u7684\u89D2\u8272\u3002\n- AI \u6703\u81EA\u5DF1\u767C\u8A00\uFF08\u6BCF\u8F2A\u4E00\u5247\u3001\u7D04 40 \u5B57\u5167\uFF09\u3001\u6295\u7968\u3001\u591C\u9593\u884C\u52D5\uFF1BGemini \u5931\u6557\u6642\u6703\u7528\u9810\u8A2D\u53F0\u8A5E\uFF0C\u4E0D\u6703\u5361\u5C40\u3002\n- AI \u5EA7\u4F4D\u6703\u6A19\u793A **AI**\uFF1BAI \u4E0D\u6703\u7576\u4E3B\u6301\u4EBA\uFF1B\u904A\u6232\u9032\u884C\u4E2D\u4E0D\u80FD\u52A0\u5165\u6216\u79FB\u9664\u3002\n\n---\n\n## 9. \u5E38\u898B\u554F\u984C\n\n**Q1\uFF1A\u70BA\u4EC0\u9EBC\u6211\u4E0D\u80FD\u767C\u8A00\uFF1F**\n\u53EA\u6709\u8F2A\u5230\u4F60\u6642\u624D\u80FD\u767C\u8A00\uFF1B\u6295\u7968\u968E\u6BB5\u7981\u6B62\u767C\u8A00\uFF1B\u88AB\u7981\u8A00\u9577\u8001\u6307\u5B9A\u7684\u4EBA\u6703\u8DF3\u904E\u4E00\u8F2A\uFF1B\u5DF2\u51FA\u5C40\u8005\u4E0D\u80FD\u5728\u767D\u5929\u516C\u958B\u767C\u8A00\u3002\n\n**Q2\uFF1A\u70BA\u4EC0\u9EBC\u6211\u770B\u4E0D\u5230\u5225\u4EBA\u7684\u89D2\u8272\uFF1F**\n\u9019\u662F\u8A2D\u8A08\u3002\u5225\u4EBA\u7684\u89D2\u8272\u901A\u5E38\u53EA\u6709\u904A\u6232\u7D50\u675F\u624D\u6703\u516C\u958B\uFF1B\u767D\u75F4\u7FFB\u724C\u3001\u767D\u72FC\u738B\u81EA\u7206\u7B49\u516C\u958B\u4E8B\u4EF6\u4F8B\u5916\u3002\u6D3E\u5C0D\u6A21\u5F0F\u53EA\u516C\u958B\u300C\u9019\u5C40\u6709\u54EA\u4E9B\u89D2\u8272\u3001\u5404\u5E7E\u5F35\u300D\u3002\n\n**Q3\uFF1A\u70BA\u4EC0\u9EBC 4 \u500B\u4EBA\u4E0D\u80FD\u958B\u6D3E\u5C0D\u6A21\u5F0F\uFF1F**\n\u6D3E\u5C0D\u6A21\u5F0F\u6700\u5C11 5 \u4EBA\u30024 \u4EBA\u4EE5\u4E0B\u8ACB\u958B\u555F AI \u88DC\u4F4D\uFF0C\u6216\u6539\u73A9\u8F15\u91CF\u6A21\u5F0F\u3002\n\n**Q4\uFF1A\u70BA\u4EC0\u9EBC\u8F15\u91CF\u6A21\u5F0F\u6C92\u6709\u591C\u665A\uFF1F**\n\u4EBA\u5C11\u6642\u591C\u665A\u8207\u795E\u8077\u6703\u76F4\u63A5\u7D66\u7B54\u6848\uFF0C\u6240\u4EE5\u6539\u6210\u7D14\u8A0E\u8AD6\uFF0B\u55AE\u6B21\u6295\u7968\uFF0C\u907F\u514D\u300C\u4E8C\u9078\u4E00\u300D\u3002\n\n**Q5\uFF1A\u70BA\u4EC0\u9EBC 3 \u4EBA\u5C40\u53EF\u80FD\u6C92\u6709\u72FC\uFF1F**\n\u8F15\u91CF\u6A21\u5F0F\u7684\u72FC\u6578\u662F\u96A8\u6A5F\u7684\uFF1A3 \u4EBA\u5C40\u53EF\u80FD\u662F 0 \u6216 2 \u72FC\u30020 \u72FC\u662F\u300C\u548C\u5E73\u6751\u300D\uFF0C\u8003\u9A57\u5927\u5BB6\u8981\u4E0D\u8981\u6295\u4EBA\u3002\n\n**Q6\uFF1A\u70BA\u4EC0\u9EBC 4 \u4EBA\u5C40\u53EF\u80FD\u51FA\u73FE 3 \u72FC\uFF1F**\n\u9019\u662F\u7167\u53C3\u8003\u73A9\u6CD5\u4FDD\u7559\u7684\u6D3E\u5C0D\u578B\u7D44\u5408\uFF0C\u5C0D\u552F\u4E00\u6751\u6C11\u5F88\u4E0D\u5229\uFF0C\u5C6C\u6B63\u5E38\u8A2D\u5B9A\u3002\n\n**Q7\uFF1A\u70BA\u4EC0\u9EBC\u6211\u88AB\u653E\u9010\u537B\u6C92\u6B7B\uFF1F**\n\u4F60\u662F\u767D\u75F4\uFF0C\u7B2C\u4E00\u6B21\u88AB\u653E\u9010\u6703\u7FFB\u724C\u514D\u6B7B\uFF0C\u4F46\u5F9E\u6B64\u5931\u53BB\u6295\u7968\u6B0A\u3002\n\n**Q8\uFF1A\u70BA\u4EC0\u9EBC\u7375\u4EBA\u4E0D\u80FD\u958B\u69CD\uFF1F**\n\u88AB\u6BD2\u6B7B\u3001\u6B89\u60C5\u3001\u81EA\u7206\u4E0D\u80FD\u958B\u69CD\uFF1B\u53EA\u6709\u88AB\u72FC\u5200\u6216\u88AB\u6295\u7968\u653E\u9010\u53EF\u4EE5\u958B\u3002\n\n**Q9\uFF1A\u70BA\u4EC0\u9EBC\u6211\u88AB\u8DF3\u904E\u767C\u8A00\uFF1F**\n\u4F60\u88AB\u7981\u8A00\u9577\u8001\u6307\u5B9A\u4E86\uFF0C\u9019\u4E00\u8F2A\u6703\u8DF3\u904E\u3002\n\n**Q10\uFF1A\u70BA\u4EC0\u9EBC\u6211\u665A\u4E0A\u4EC0\u9EBC\u90FD\u4E0D\u80FD\u505A\uFF1F**\n\u4F60\u7684\u89D2\u8272\u6C92\u6709\u591C\u9593\u884C\u52D5\uFF0C\u6216\u73FE\u5728\u4E0D\u662F\u4F60\u7684\u6B65\u9A5F\uFF1B\u88AB\u7344\u5352\u95DC\u62BC\u7684\u4EBA\u7576\u591C\u6280\u80FD\u6703\u5931\u6548\uFF0C\u800C\u4E14\u4E0D\u6703\u6536\u5230\u901A\u77E5\u3002\n\n**Q11\uFF1A\u70BA\u4EC0\u9EBC\u9748\u9B42\u4E92\u63DB\u5F8C\u6211\u7684\u80FD\u529B\u8B8A\u4E86\uFF1F**\n\u89D2\u8272\u88AB\u91CD\u65B0\u5206\u914D\uFF0C\u80FD\u529B\u8207\u9663\u71DF\u4E00\u8D77\u63DB\uFF1B\u8ACB\u91CD\u65B0\u78BA\u8A8D\u300C\u6211\u7684\u8EAB\u5206\u300D\u5361\u3002\n\n**Q12\uFF1A\u70BA\u4EC0\u9EBC\u6295\u7968\u6642\u4E0D\u80FD\u8AAA\u8A71\uFF1F**\n\u6295\u7968\u968E\u6BB5\u7981\u6B62\u516C\u958B\u767C\u8A00\uFF0C\u907F\u514D\u5F71\u97FF\u6295\u7968\u3002\n\n**Q13\uFF1A\u70BA\u4EC0\u9EBC\u5E73\u7968\u6C92\u4EBA\u51FA\u5C40\uFF1F**\n\u5E73\u7968\u6703\u9032 PK\uFF1BPK \u4ECD\u5E73\u7968\u6216\u6C92\u6709\u6709\u6548\u7968\uFF0C\u5C31\u4E0D\u653E\u9010\u4EFB\u4F55\u4EBA\u3002\n\n**Q14\uFF1A\u70BA\u4EC0\u9EBC\u6211\u6B7B\u4E86\u9084\u80FD\u8B1B\u8A71\uFF1F**\n\u907A\u8A00\u968E\u6BB5\u53EF\u4EE5\uFF1B\u51FA\u5C40\u5F8C\u4E5F\u53EF\u4EE5\u7528\u6B7B\u8005\u983B\u9053\u8DDF\u5176\u4ED6\u51FA\u5C40\u8005\u804A\u5929\u3002\n\n**Q15\uFF1A\u70BA\u4EC0\u9EBC\u756B\u9762\u4E00\u76F4\u505C\u5728\u7B49\u5F85\uFF1F**\n\u53EF\u80FD\u6709\u4EBA\u9084\u6C92\u884C\u52D5\uFF0F\u9084\u6C92\u6295\u7968\uFF0C\u6216\u4E3B\u6301\u4EBA\u5C1A\u672A\u958B\u5C40\uFF1B\u6709\u9650\u6642\u7684\u968E\u6BB5\u5012\u6578\u7D50\u675F\u6703\u81EA\u52D5\u63A8\u9032\uFF0C\u4E0D\u9650\u6642\u767C\u8A00\u5247\u8981\u7B49\u767C\u8A00\u8005\u6309\u300C\u7D50\u675F\u767C\u8A00\u300D\u3002\n\n**Q16\uFF1A\u65B7\u7DDA\u600E\u9EBC\u8FA6\uFF1F**\n\u91CD\u65B0\u6574\u7406\u5373\u53EF\u91CD\u9023\uFF1B\u904A\u6232\u4E2D\u5EA7\u4F4D\u8207\u89D2\u8272\u6703\u4FDD\u7559\uFF0C\u7B49\u5F85\u5927\u5EF3 2 \u5206\u9418\u5167\u56DE\u4F86\u53EF\u56DE\u5EA7\u3002\u7B49\u5F85\u5927\u5EF3\u6642\u63DB\u88DD\u7F6E\u53EF\u7528\u540C\u4E00\u500B\u66B1\u7A31\u63A5\u56DE\u539F\u5EA7\u4F4D\uFF1B**\u904A\u6232\u9032\u884C\u4E2D\u4E0D\u884C**\uFF08\u9700\u7528\u539F\u700F\u89BD\u5668 cookie\uFF0C\u907F\u514D\u89D2\u8272\u88AB\u5192\u7528\uFF09\u3002\n\n**Q17\uFF1A\u70BA\u4EC0\u9EBC\u623F\u9593\u7A81\u7136\u6E05\u7A7A\uFF1F**\n\u9592\u7F6E 20 \u5206\u9418\u6216\u4E3B\u6301\u4EBA\u95DC\u623F\uFF1B\u91CD\u65B0\u767B\u5165\u5373\u53EF\u3002\n\n**Q18\uFF1A\u53EF\u4EE5\u4E2D\u9014\u52A0\u5165\u55CE\uFF1F**\n\u4E0D\u884C\u3002\u958B\u5C40\u5F8C\u4E0D\u80FD\u5165\u5EA7\uFF0C\u8ACB\u7B49\u4E0B\u4E00\u5C40\u3002\n\n---\n\n## 10. \u540D\u8A5E\u89E3\u91CB\n\n- **\u4E0A\u5E1D**\uFF1A\u4F3A\u670D\u5668\u81EA\u52D5\u4E3B\u6301\uFF0C\u8CA0\u8CAC\u6D41\u7A0B\u3001\u8A08\u6642\u8207\u516C\u544A\u3002\n- **\u8F2A\u9EA5**\uFF1A\u4F9D\u5EA7\u4F4D\u9806\u5E8F\u8F2A\u6D41\u62FF\u9EA5\u514B\u98A8\u767C\u8A00\uFF08\u672C\u7AD9\u662F\u6587\u5B57\uFF09\u3002\n- **\u653E\u9010**\uFF1A\u6295\u7968\u628A\u4E00\u500B\u4EBA\u8D95\u51FA\u5C40\u3002\n- **PK**\uFF1A\u5E73\u7968\u6642\u53EA\u5C0D\u5E73\u7968\u8005\u518D\u6295\u4E00\u6B21\u3002\n- **\u907A\u8A00**\uFF1A\u51FA\u5C40\u8005\u6700\u5F8C\u4E00\u6B21\u516C\u958B\u767C\u8A00\u3002\n- **\u677F\u5B50**\uFF1A\u672C\u5C40\u89D2\u8272\u7684\u7D44\u5408\u8207\u5F35\u6578\u3002\n- **\u67E5\u9A57**\uFF1A\u9810\u8A00\u5BB6\uFF0F\u5075\u63A2\u78BA\u8A8D\u67D0\u4EBA\u662F\u72FC\u6216\u975E\u72FC\u3002\n- **\u6B89\u60C5**\uFF1A\u60C5\u4FB6\u6216\u9B45\u60D1\u5C0D\u8C61\u56E0\u5C0D\u65B9\u51FA\u5C40\u800C\u4E00\u8D77\u51FA\u5C40\u3002\n- **\u7FFB\u724C**\uFF1A\u767D\u75F4\u88AB\u653E\u9010\u6642\u516C\u958B\u8EAB\u5206\u4F46\u514D\u6B7B\u3002\n- **\u81EA\u7206**\uFF1A\u767D\u72FC\u738B\u767D\u5929\u4E3B\u52D5\u51FA\u5C40\u4E26\u5E36\u8D70\u4E00\u4EBA\u3002\n- **\u95DC\u62BC**\uFF1A\u7344\u5352\u628A\u67D0\u4EBA\u95DC\u8D77\u4F86\uFF0C\u7576\u591C\u6280\u80FD\u5931\u6548\u4E14\u514D\u75AB\u72FC\u5200\u3002\n\n";

// src/views/Lobby.tsx
import { Fragment as Fragment3, jsx as jsx6, jsxs as jsxs6 } from "react/jsx-runtime";
function Lobby({ state, onCloseRoom, onLeaveRoom, onKickPlayer }) {
  const { self, seats } = state;
  const seated = seatCount(state);
  const seatedPlayers2 = seats.filter((s) => s.playerId !== null);
  const mySeat = seats.find((s) => s.playerId === self.playerId) ?? null;
  const iAmHost = self.isHost;
  const frozen = state.phase !== "WAITING";
  const smallMode = state.mode === "small";
  const configTotalNum = totalOf(state.configDraft.roles);
  const countMatches = smallMode ? true : configTotalNum === seated;
  const canStart = state.canStart && countMatches && !frozen;
  const [tab, setTab] = useState3("players");
  const [showManual, setShowManual] = useState3(false);
  const [kickTarget, setKickTarget] = useState3(null);
  const [substitutePick, setSubstitutePick] = useState3("");
  const [substituteError, setSubstituteError] = useState3(null);
  const [lobbyText, setLobbyText] = useState3("");
  const lobbyMessages = state.messages.filter((m) => m.channel === "lobby_chat");
  const chatRef = useRef(null);
  useEffect2(() => {
    const el = chatRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lobbyMessages.length, tab]);
  const [seenChat, setSeenChat] = useState3(0);
  useEffect2(() => {
    if (tab === "chat") setSeenChat(lobbyMessages.length);
  }, [tab, lobbyMessages.length]);
  const unreadChat = Math.max(0, lobbyMessages.length - seenChat);
  const sendLobbyChat = (e) => {
    e.preventDefault();
    const text = lobbyText.trim();
    if (!text || frozen) return;
    typedSocket.emit("chat_lobby", { text });
    setLobbyText("");
  };
  const joinRoom = () => {
    const empty = seats.find((s) => s.playerId === null);
    if (empty) typedSocket.emit("sit", { seatIndex: empty.index });
  };
  const toggleReady = () => typedSocket.emit("ready", { ready: !mySeat?.ready });
  const changeConfig = (config) => typedSocket.emit("set_config", { config });
  const startGame = () => {
    if (!canStart) return;
    typedSocket.emit("start_game");
  };
  const confirmKick = () => {
    if (!kickTarget || !kickTarget.playerId) return;
    const label = `${kickTarget.index} \u865F ${kickTarget.nickname ?? "\u73A9\u5BB6"}`;
    if (!window.confirm(`\u78BA\u5B9A\u5C07 ${label} \u8E22\u51FA\u623F\u9593\uFF1F`)) return;
    onKickPlayer(kickTarget.playerId);
    setKickTarget(null);
  };
  const designateSubstitute = () => {
    if (!substitutePick) return;
    setSubstituteError(null);
    typedSocket.emit("designate_substitute", { playerId: substitutePick }, (ack) => {
      if (ack && !ack.ok) setSubstituteError(ack.error?.message ?? "\u7121\u6CD5\u6307\u5B9A\u66FF\u88DC\uFF0C\u8ACB\u7A0D\u5F8C\u518D\u8A66");
    });
  };
  const confirmClose = () => {
    if (window.confirm("\u95DC\u9589\u5F8C\u6703\u522A\u9664\u672C\u5C40\u6240\u6709\u8CC7\u6599\uFF0C\u6240\u6709\u4EBA\u56DE\u5230\u767B\u5165\u9801\uFF0C\u78BA\u5B9A\uFF1F")) onCloseRoom();
  };
  const confirmLeave = () => {
    if (window.confirm("\u96E2\u958B\u5F8C\u6703\u91CB\u653E\u5EA7\u4F4D\u4E26\u56DE\u5230\u767B\u5165\u9801\uFF0C\u78BA\u5B9A\uFF1F")) onLeaveRoom();
  };
  const blockText = frozen ? "\u904A\u6232\u5DF2\u958B\u59CB" : smallMode ? `\u5DF2\u5165\u5EA7 ${seated} \u4EBA\uFF08\u8F15\u91CF\u6A21\u5F0F\u9650 3\uFF5E4 \u4EBA\uFF09` : `\u5DF2\u5165\u5EA7 ${seated} \u4EBA\uFF0F\u914D\u7F6E ${configTotalNum} \u5F35\u724C` + (configTotalNum > seated ? `\uFF0C\u9084\u7F3A ${configTotalNum - seated} \u4EBA` : seated > configTotalNum ? `\uFF0C\u9084\u7F3A ${seated - configTotalNum} \u5F35\u724C` : "");
  const startHint = canStart ? "\u4EBA\u6578\u8207\u6E96\u5099\u90FD\u7B26\u5408\uFF0C\u53EF\u4EE5\u958B\u5C40\u3002" : state.startBlockReason ?? blockText;
  return /* @__PURE__ */ jsxs6("div", { className: "view view-lobby", children: [
    /* @__PURE__ */ jsxs6("header", { className: "view-head", children: [
      /* @__PURE__ */ jsxs6("div", { className: "view-head-main", children: [
        /* @__PURE__ */ jsx6(Logo, { size: 34 }),
        /* @__PURE__ */ jsxs6("div", { className: "view-head-text", children: [
          /* @__PURE__ */ jsx6("h1", { children: "\u7B49\u5F85\u5927\u5EF3" }),
          /* @__PURE__ */ jsxs6("span", { className: "view-sub", children: [
            smallMode ? "\u8F15\u91CF\u6A21\u5F0F" : "\u6D3E\u5C0D\u6A21\u5F0F",
            "\u30FB\u5DF2\u5165\u5EA7 ",
            seated,
            " / ",
            seats.length,
            " \u4EBA"
          ] })
        ] })
      ] }),
      /* @__PURE__ */ jsxs6("div", { className: "view-head-actions", children: [
        /* @__PURE__ */ jsx6("button", { type: "button", className: "icon-btn", title: "\u904A\u73A9\u8AAA\u660E", "aria-label": "\u904A\u73A9\u8AAA\u660E", onClick: () => setShowManual(true), children: "\u{1F4D6}" }),
        /* @__PURE__ */ jsx6("button", { type: "button", className: "btn btn-small btn-ghost", onClick: confirmLeave, children: "\u96E2\u958B" }),
        iAmHost && /* @__PURE__ */ jsx6("button", { type: "button", className: "btn btn-small btn-danger", onClick: confirmClose, children: "\u95DC\u623F" })
      ] })
    ] }),
    /* @__PURE__ */ jsxs6("nav", { className: "mobile-tabs", "aria-label": "\u5927\u5EF3\u5206\u9801", children: [
      /* @__PURE__ */ jsxs6("button", { type: "button", className: cls("tab-btn", tab === "players" && "is-active"), onClick: () => setTab("players"), children: [
        "\u73A9\u5BB6 ",
        /* @__PURE__ */ jsx6("span", { className: "tab-count", children: seated })
      ] }),
      /* @__PURE__ */ jsx6("button", { type: "button", className: cls("tab-btn", tab === "settings" && "is-active"), onClick: () => setTab("settings"), children: iAmHost ? "\u8A2D\u5B9A" : "\u8AAA\u660E" }),
      /* @__PURE__ */ jsxs6("button", { type: "button", className: cls("tab-btn", tab === "chat" && "is-active"), onClick: () => setTab("chat"), children: [
        "\u804A\u5929 ",
        unreadChat > 0 && /* @__PURE__ */ jsx6("span", { className: "tab-dot", children: unreadChat })
      ] })
    ] }),
    /* @__PURE__ */ jsxs6("div", { className: "lobby-grid", children: [
      /* @__PURE__ */ jsxs6("section", { className: cls("pane", "pane-players", tab === "players" && "is-active"), children: [
        /* @__PURE__ */ jsxs6("header", { className: "pane-head", children: [
          /* @__PURE__ */ jsx6("h2", { children: "\u73A9\u5BB6" }),
          /* @__PURE__ */ jsxs6("span", { className: "pane-sub", children: [
            seated,
            " / ",
            seats.length,
            " \u4EBA"
          ] })
        ] }),
        /* @__PURE__ */ jsxs6("ul", { className: "roster", children: [
          seatedPlayers2.map((s) => {
            const isMe = s.playerId === self.playerId;
            return /* @__PURE__ */ jsxs6("li", { className: cls("roster-row", isMe && "is-me"), children: [
              /* @__PURE__ */ jsx6("span", { className: "roster-seat", children: s.index }),
              /* @__PURE__ */ jsx6("span", { className: "roster-avatar", "aria-hidden": "true", children: s.isAi ? "\u{1F916}" : "\u{1F9D1}" }),
              /* @__PURE__ */ jsxs6("span", { className: "roster-name", children: [
                s.nickname ?? "\u73A9\u5BB6",
                isMe && /* @__PURE__ */ jsx6("span", { className: "me-tag", children: "\u6211" })
              ] }),
              /* @__PURE__ */ jsxs6("span", { className: "roster-badges", children: [
                s.isHost && /* @__PURE__ */ jsx6("span", { className: "badge badge-host", children: "\u4E3B\u6301" }),
                s.isAi && /* @__PURE__ */ jsx6("span", { className: "badge", children: "AI" }),
                /* @__PURE__ */ jsx6("span", { className: cls("badge", s.ready ? "badge-ok" : "badge-wait"), children: s.ready ? "\u5DF2\u6E96\u5099" : "\u672A\u6E96\u5099" })
              ] }),
              iAmHost && !isMe && !frozen && /* @__PURE__ */ jsx6("button", { type: "button", className: "icon-btn icon-sm", title: "\u8E22\u51FA", "aria-label": "\u8E22\u51FA", onClick: () => setKickTarget(s), children: "\u2715" })
            ] }, s.index);
          }),
          seatedPlayers2.length === 0 && /* @__PURE__ */ jsx6("li", { className: "roster-empty", children: "\u9084\u6C92\u6709\u4EBA\u5165\u5EA7\u3002" })
        ] }),
        /* @__PURE__ */ jsxs6("div", { className: "pane-actions", children: [
          !mySeat ? /* @__PURE__ */ jsx6("button", { type: "button", className: "btn btn-primary btn-block", onClick: joinRoom, disabled: frozen, children: "\u52A0\u5165\u623F\u9593" }) : /* @__PURE__ */ jsx6("button", { type: "button", className: cls("btn btn-block", mySeat.ready ? "btn-ghost" : "btn-primary"), onClick: toggleReady, disabled: frozen, children: mySeat.ready ? "\u53D6\u6D88\u6E96\u5099" : "\u6E96\u5099" }),
          /* @__PURE__ */ jsx6("p", { className: "pane-hint", children: mySeat ? "\u5165\u5EA7\u5F8C\u6309\u300C\u6E96\u5099\u300D\uFF0C\u4E3B\u6301\u4EBA\u5C31\u80FD\u958B\u5C40\u3002" : "\u6309\u300C\u52A0\u5165\u623F\u9593\u300D\u6703\u81EA\u52D5\u5750\u9032\u4E0B\u4E00\u500B\u7A7A\u4F4D\u3002" })
        ] })
      ] }),
      /* @__PURE__ */ jsxs6("section", { className: cls("pane", "pane-settings", tab === "settings" && "is-active"), children: [
        /* @__PURE__ */ jsx6("div", { className: "settings-scroll", children: iAmHost ? /* @__PURE__ */ jsxs6(Fragment3, { children: [
          /* @__PURE__ */ jsx6(
            ConfigPanel,
            {
              configDraft: state.configDraft,
              seatedCount: seated,
              frozen,
              onChange: changeConfig
            }
          ),
          /* @__PURE__ */ jsx6(AiPanel, { state, readOnly: false }),
          /* @__PURE__ */ jsxs6("section", { className: "panel host-tools", children: [
            /* @__PURE__ */ jsx6("header", { className: "panel-head", children: /* @__PURE__ */ jsx6("h2", { children: "\u4E3B\u6301\u4EBA\u5DE5\u5177" }) }),
            /* @__PURE__ */ jsxs6("div", { className: "tool-row", children: [
              /* @__PURE__ */ jsxs6(
                "select",
                {
                  className: "text-input",
                  value: substitutePick,
                  onChange: (e) => setSubstitutePick(e.target.value),
                  disabled: frozen,
                  "aria-label": "\u6307\u5B9A\u66FF\u88DC\u6751\u6C11",
                  children: [
                    /* @__PURE__ */ jsx6("option", { value: "", children: "\u6307\u5B9A\u66FF\u88DC\u6751\u6C11\u2026" }),
                    seatedPlayers2.map((s) => /* @__PURE__ */ jsxs6("option", { value: s.playerId, children: [
                      s.index,
                      " \u865F ",
                      s.nickname ?? "\u73A9\u5BB6"
                    ] }, s.playerId))
                  ]
                }
              ),
              /* @__PURE__ */ jsx6("button", { type: "button", className: "btn btn-small", disabled: frozen || !substitutePick, onClick: designateSubstitute, children: "\u6307\u5B9A" })
            ] }),
            substituteError && /* @__PURE__ */ jsx6("p", { className: "hint-bad", children: substituteError }),
            state.substituteId && /* @__PURE__ */ jsxs6("p", { className: "private-info", children: [
              "\u76EE\u524D\u66FF\u88DC\uFF1A",
              state.nicknameByPlayerId[state.substituteId] ?? state.substituteId
            ] })
          ] })
        ] }) : /* @__PURE__ */ jsxs6("section", { className: "panel guest-info", children: [
          /* @__PURE__ */ jsx6("header", { className: "panel-head", children: /* @__PURE__ */ jsx6("h2", { children: "\u672C\u5C40\u898F\u5247" }) }),
          /* @__PURE__ */ jsx6("p", { className: "pane-hint", children: smallMode ? "\u8F15\u91CF\u6A21\u5F0F\uFF1A3\uFF5E4 \u4EBA\u3001\u6C92\u6709\u591C\u665A\uFF0C\u8A0E\u8AD6\u4E00\u8F2A\u5F8C\u53EA\u6295\u4E00\u6B21\u7968\u3002" : "\u6D3E\u5C0D\u6A21\u5F0F\uFF1A5\uFF5E10 \u4EBA\uFF0C\u6709\u5B8C\u6574\u591C\u665A\u6D41\u7A0B\u8207\u5168\u90E8\u89D2\u8272\u3002" }),
          /* @__PURE__ */ jsx6("p", { className: "pane-hint", children: "\u4E3B\u6301\u4EBA\u6B63\u5728\u8A2D\u5B9A\u89D2\u8272\uFF0C\u8A2D\u5B9A\u597D\u5F8C\u6309\u300C\u958B\u5C40\u300D\u3002" }),
          /* @__PURE__ */ jsx6("button", { type: "button", className: "btn btn-block", onClick: () => setShowManual(true), children: "\u6253\u958B\u904A\u73A9\u8AAA\u660E" })
        ] }) }),
        iAmHost && /* @__PURE__ */ jsxs6("div", { className: "start-box", children: [
          /* @__PURE__ */ jsx6("button", { type: "button", className: "btn btn-primary btn-block", disabled: !canStart, onClick: startGame, children: "\u958B\u5C40" }),
          /* @__PURE__ */ jsx6("p", { className: "start-hint", children: startHint })
        ] })
      ] }),
      /* @__PURE__ */ jsxs6("section", { className: cls("pane", "pane-chat", tab === "chat" && "is-active"), children: [
        /* @__PURE__ */ jsxs6("header", { className: "pane-head", children: [
          /* @__PURE__ */ jsx6("h2", { children: "\u5927\u5EF3\u804A\u5929" }),
          /* @__PURE__ */ jsx6("span", { className: "pane-sub", children: "\u958B\u5C40\u5F8C\u6E05\u7A7A" })
        ] }),
        /* @__PURE__ */ jsx6("div", { className: "chat-scroll", ref: chatRef, children: lobbyMessages.length === 0 ? /* @__PURE__ */ jsx6("p", { className: "log-empty", children: "\u5C1A\u7121\u804A\u5929\u8A0A\u606F\uFF0C\u6253\u8072\u62DB\u547C\u5427\u3002" }) : lobbyMessages.map((m, i) => /* @__PURE__ */ jsxs6("div", { className: "chat-line", children: [
          /* @__PURE__ */ jsx6("span", { className: "chat-time", children: formatClock(m.ts) }),
          /* @__PURE__ */ jsx6("span", { className: "chat-nick", children: m.nickname ?? "\u73A9\u5BB6" }),
          /* @__PURE__ */ jsx6("span", { className: "chat-text", children: m.text })
        ] }, `${m.ts}-${i}`)) }),
        /* @__PURE__ */ jsxs6("form", { className: "chat-form", onSubmit: sendLobbyChat, children: [
          /* @__PURE__ */ jsx6(
            "input",
            {
              className: "text-input",
              type: "text",
              value: lobbyText,
              maxLength: MAX_MESSAGE,
              placeholder: frozen ? "\u904A\u6232\u5DF2\u958B\u59CB\uFF0C\u5927\u5EF3\u804A\u5929\u5DF2\u95DC\u9589" : "\u8F38\u5165\u8A0A\u606F\u2026",
              onChange: (e) => setLobbyText(e.target.value),
              disabled: frozen
            }
          ),
          /* @__PURE__ */ jsx6("button", { type: "submit", className: "btn btn-primary", disabled: frozen || lobbyText.trim().length === 0, children: "\u9001\u51FA" })
        ] })
      ] })
    ] }),
    kickTarget && /* @__PURE__ */ jsx6("div", { className: "modal", role: "dialog", "aria-modal": "true", "aria-label": "\u8E22\u51FA\u73A9\u5BB6", children: /* @__PURE__ */ jsxs6("div", { className: "modal-card", children: [
      /* @__PURE__ */ jsxs6("p", { children: [
        "\u78BA\u5B9A\u5C07 ",
        kickTarget.index,
        " \u865F ",
        kickTarget.nickname ?? "\u73A9\u5BB6",
        " \u8E22\u51FA\u623F\u9593\uFF1F"
      ] }),
      /* @__PURE__ */ jsxs6("div", { className: "modal-actions", children: [
        /* @__PURE__ */ jsx6("button", { type: "button", className: "btn btn-ghost", onClick: () => setKickTarget(null), children: "\u53D6\u6D88" }),
        /* @__PURE__ */ jsx6("button", { type: "button", className: "btn btn-danger", onClick: confirmKick, children: "\u8E22\u51FA" })
      ] })
    ] }) }),
    showManual && /* @__PURE__ */ jsx6(DocOverlay, { title: "\u904A\u6232\u8AAA\u660E\u66F8", markdown: manual_default, onClose: () => setShowManual(false) })
  ] });
}

// src/views/Game.tsx
import { useEffect as useEffect7, useRef as useRef3, useState as useState7 } from "react";

// src/audio.ts
import { useEffect as useEffect3, useState as useState4 } from "react";
var MUTE_KEY = "wolfgame.audioMuted.v1";
var mutedCache = null;
var ctx = null;
function readMuted() {
  if (mutedCache !== null) return mutedCache;
  try {
    const raw = window.localStorage.getItem(MUTE_KEY);
    mutedCache = raw === "1";
  } catch {
    mutedCache = false;
  }
  return mutedCache;
}
function getContext() {
  if (typeof window === "undefined") return null;
  if (ctx) return ctx;
  const w = window;
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    return null;
  }
  return ctx;
}
var SCORES = {
  night: [
    { freq: 330, dur: 0.32, type: "sine", gain: 0.16, at: 0 },
    { freq: 220, dur: 0.42, type: "sine", gain: 0.14, at: 0.28 },
    { freq: 165, dur: 0.55, type: "triangle", gain: 0.12, at: 0.6 }
  ],
  dawn: [
    { freq: 392, dur: 0.28, type: "triangle", gain: 0.13, at: 0 },
    { freq: 523, dur: 0.32, type: "triangle", gain: 0.13, at: 0.24 },
    { freq: 659, dur: 0.5, type: "sine", gain: 0.15, at: 0.5 }
  ],
  yourTurn: [
    { freq: 587, dur: 0.14, type: "square", gain: 0.1, at: 0 },
    { freq: 784, dur: 0.2, type: "square", gain: 0.1, at: 0.16 }
  ],
  vote: [
    { freq: 440, dur: 0.16, type: "sawtooth", gain: 0.1, at: 0 },
    { freq: 370, dur: 0.24, type: "sawtooth", gain: 0.1, at: 0.18 }
  ],
  win: [
    { freq: 523, dur: 0.24, type: "triangle", gain: 0.14, at: 0 },
    { freq: 659, dur: 0.24, type: "triangle", gain: 0.14, at: 0.2 },
    { freq: 784, dur: 0.24, type: "triangle", gain: 0.14, at: 0.4 },
    { freq: 1047, dur: 0.55, type: "sine", gain: 0.16, at: 0.62 }
  ],
  message: [
    { freq: 660, dur: 0.09, type: "sine", gain: 0.08, at: 0 },
    { freq: 880, dur: 0.12, type: "sine", gain: 0.08, at: 0.1 }
  ]
};
function playSfx(kind) {
  if (readMuted()) return;
  const audio = getContext();
  if (!audio) return;
  if (audio.state === "suspended") void audio.resume().catch(() => void 0);
  const now = audio.currentTime;
  for (const n of SCORES[kind]) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = n.type;
    osc.frequency.setValueAtTime(n.freq, now + n.at);
    gain.gain.setValueAtTime(1e-4, now + n.at);
    gain.gain.exponentialRampToValueAtTime(n.gain, now + n.at + 0.02);
    gain.gain.exponentialRampToValueAtTime(1e-4, now + n.at + n.dur);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(now + n.at);
    osc.stop(now + n.at + n.dur + 0.02);
  }
}

// src/components/Countdown.tsx
import { useEffect as useEffect4, useState as useState5 } from "react";
import { jsx as jsx7, jsxs as jsxs7 } from "react/jsx-runtime";
function Countdown({ deadline, suffix }) {
  const [now, setNow] = useState5(() => Date.now());
  useEffect4(() => {
    if (deadline === 0) return;
    const id = window.setInterval(() => setNow(Date.now()), 1e3);
    return () => window.clearInterval(id);
  }, [deadline]);
  if (deadline === 0) {
    return /* @__PURE__ */ jsx7("span", { className: "countdown", "aria-live": "off", children: "\u4E0D\u9650\u6642" });
  }
  const left = Math.max(0, Math.ceil((deadline - now) / 1e3));
  return /* @__PURE__ */ jsxs7("span", { className: "countdown", "aria-live": "off", children: [
    left,
    " \u79D2",
    suffix ?? ""
  ] });
}

// src/components/RoleCard.tsx
import { jsx as jsx8, jsxs as jsxs8 } from "react/jsx-runtime";
function RoleCard({ role, compact = false }) {
  if (role === null) {
    return /* @__PURE__ */ jsxs8("div", { className: "role-card role-card-empty", children: [
      /* @__PURE__ */ jsx8("span", { className: "role-card-title", children: "\u7B49\u5F85\u767C\u724C" }),
      /* @__PURE__ */ jsx8("span", { className: "role-card-desc", children: "\u958B\u5C40\u5F8C\u624D\u6703\u986F\u793A\u4F60\u7684\u8EAB\u5206\u3002" })
    ] });
  }
  const def = ROLE_BY_ID[role];
  return /* @__PURE__ */ jsxs8("div", { className: compact ? "role-card role-card-compact" : "role-card", children: [
    /* @__PURE__ */ jsx8("span", { className: "role-card-title", children: def.name }),
    /* @__PURE__ */ jsx8("span", { className: "role-card-camp", children: CAMP_LABELS[def.camp] }),
    !compact && /* @__PURE__ */ jsx8("span", { className: "role-card-desc", children: def.desc })
  ] });
}

// src/components/RoleAvatar.tsx
import { jsx as jsx9 } from "react/jsx-runtime";
var EMOJI = {
  werewolf: "\u{1F43A}",
  hidden_wolf: "\u{1F576}\uFE0F",
  white_wolf_king: "\u{1F451}",
  wolf_king: "\u{1F396}\uFE0F",
  wolf_beauty: "\u{1F48B}",
  guard: "\u{1F6E1}\uFE0F",
  witch: "\u{1F9EA}",
  seer: "\u{1F52E}",
  hunter: "\u{1F3AF}",
  idiot: "\u{1F92A}",
  knight: "\u2694\uFE0F",
  bear: "\u{1F43B}",
  elder: "\u{1F9D9}",
  crow: "\u{1F426}\u200D\u2B1B",
  jailer: "\u{1F512}",
  ghost: "\u{1F47B}",
  villager: "\u{1F33E}",
  vote_villager: "\u{1F5F3}\uFE0F",
  detective_villager: "\u{1F50D}",
  substitute_villager: "\u{1F501}",
  cupid: "\u{1F498}"
};
var CAMP_COLOR = {
  wolf: "#c98b83",
  god: "#a79fbd",
  villager: "#93b294",
  third: "#c2b078"
};
function RoleAvatar({ roleId, size = 56, title }) {
  const emoji = roleId === null ? "\u2754" : EMOJI[roleId];
  const camp = roleId === null ? null : ROLE_BY_ID[roleId]?.camp ?? "villager";
  const color = camp ? CAMP_COLOR[camp] ?? "#8b9bb0" : "#5a635c";
  const label = title ?? (roleId === null ? "\u7B49\u5F85\u767C\u724C" : ROLE_BY_ID[roleId].name);
  return /* @__PURE__ */ jsx9(
    "span",
    {
      className: "role-avatar",
      role: "img",
      "aria-label": label,
      style: {
        width: size,
        height: size,
        fontSize: Math.round(size * 0.52),
        borderColor: color,
        background: "rgba(21, 27, 36, 0.85)"
      },
      children: emoji
    }
  );
}

// src/components/GodLog.tsx
import { useEffect as useEffect5, useRef as useRef2 } from "react";
import { jsx as jsx10, jsxs as jsxs9 } from "react/jsx-runtime";
function GodLog({ state }) {
  const scrollRef = useRef2(null);
  const announcements = state.messages.filter((m) => m.channel === "system_log");
  useEffect5(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [announcements.length]);
  return /* @__PURE__ */ jsxs9("section", { className: "announcement-board panel", children: [
    /* @__PURE__ */ jsxs9("header", { className: "panel-head", children: [
      /* @__PURE__ */ jsx10("h2", { children: "\u4E0A\u5E1D\u516C\u544A" }),
      /* @__PURE__ */ jsxs9("span", { className: "panel-sub", children: [
        "\u7B2C ",
        state.round,
        " \u8F2A\u30FB",
        PHASE_LABELS[state.phase]
      ] })
    ] }),
    /* @__PURE__ */ jsxs9("div", { className: "announcement-body", ref: scrollRef, children: [
      announcements.length === 0 && /* @__PURE__ */ jsx10("p", { className: "log-empty", children: "\u5C1A\u7121\u516C\u544A\uFF0C\u7B49\u5F85\u904A\u6232\u958B\u59CB\u3002" }),
      announcements.map((m, i) => /* @__PURE__ */ jsxs9("div", { className: cls("log-row", "log-system_log"), children: [
        /* @__PURE__ */ jsx10("span", { className: "log-time", children: formatClock(m.ts) }),
        /* @__PURE__ */ jsxs9("span", { className: "log-tag", children: [
          "[",
          CHANNEL_LABELS[m.channel],
          "]"
        ] }),
        /* @__PURE__ */ jsx10("span", { className: "log-text", children: m.text })
      ] }, `${m.ts}-${m.senderId ?? "sys"}-${i}`))
    ] })
  ] });
}

// src/components/NightPanel.tsx
import { useEffect as useEffect6, useState as useState6 } from "react";
import { Fragment as Fragment4, jsx as jsx11, jsxs as jsxs10 } from "react/jsx-runtime";
var NIGHT_ROLES = {
  NIGHT_JAIL: ["jailer"],
  NIGHT_GUARD: ["guard", "crow", "cupid"],
  NIGHT_WOLF: ["werewolf", "hidden_wolf", "white_wolf_king", "wolf_king", "wolf_beauty"],
  NIGHT_WITCH: ["witch"],
  NIGHT_SEER: ["seer", "detective_villager"]
};
var WOLF_ROLES = ["werewolf", "hidden_wolf", "white_wolf_king", "wolf_king", "wolf_beauty"];
function campResultLabel(camp) {
  return camp === "wolf" ? "\u72FC\u4EBA" : "\u597D\u4EBA\uFF08\u975E\u72FC\uFF09";
}
function NightPanel({ state, onNightAction, onCupidLink }) {
  const { phase, self, privateInfo, phaseToken } = state;
  const [selected, setSelected] = useState6(null);
  const [actedToken, setActedToken] = useState6(null);
  const [cupidPicks, setCupidPicks] = useState6([]);
  const [cupidSentToken, setCupidSentToken] = useState6(null);
  useEffect6(() => {
    setSelected(null);
    setActedToken(null);
    setCupidPicks([]);
    setCupidSentToken(null);
  }, [phaseToken, phase]);
  const nightRoles = NIGHT_ROLES[phase] ?? [];
  const isMyAction = privateInfo.canActNight && self.role !== null && nightRoles.includes(self.role);
  const tokenLocked = actedToken === phaseToken;
  const cupidLocked = cupidSentToken === phaseToken;
  const myRole = self.role;
  const living = state.seats.filter((s) => s.playerId !== null && s.alive !== false);
  const nameOf = (pid) => pid === null ? "\uFF08\u7121\uFF09" : state.nicknameByPlayerId[pid] ?? "\u672A\u77E5\u73A9\u5BB6";
  const seerHistory = privateInfo.seerHistory ?? [];
  const pick = (targetId, action) => {
    if (!isMyAction || tokenLocked) return;
    setActedToken(phaseToken);
    onNightAction(targetId, action);
  };
  const targetButton = (pid, extraDisabled = false, label) => /* @__PURE__ */ jsx11(
    "button",
    {
      type: "button",
      className: cls("btn", "btn-target", selected === pid && "btn-target-active"),
      disabled: !isMyAction || tokenLocked || extraDisabled,
      onClick: () => {
        if (phase === "NIGHT_WOLF" || phase === "NIGHT_GUARD" || phase === "NIGHT_SEER" || phase === "NIGHT_JAIL") {
          setSelected(pid);
        } else {
          pick(pid, "poison");
        }
      },
      children: label ?? `${state.seats.find((s) => s.playerId === pid)?.index ?? "?"} \u865F ${nameOf(pid)}`
    },
    pid
  );
  const toggleCupidPick = (pid) => {
    if (!isMyAction || cupidLocked) return;
    setCupidPicks((cur) => {
      if (cur.includes(pid)) return cur.filter((x) => x !== pid);
      if (cur.length >= 2) return [cur[1], pid];
      return [...cur, pid];
    });
  };
  if (nightRoles.length === 0 || !isMyAction) {
    return /* @__PURE__ */ jsxs10("section", { className: "night-panel panel", children: [
      /* @__PURE__ */ jsxs10("header", { className: "panel-head", children: [
        /* @__PURE__ */ jsx11("h2", { children: "\u591C\u665A\u884C\u52D5" }),
        /* @__PURE__ */ jsx11("span", { className: "panel-sub", children: PHASE_LABELS[phase] })
      ] }),
      /* @__PURE__ */ jsx11("p", { className: "waiting-hint", children: "\u591C\u665A\u884C\u52D5\u4E2D\uFF0C\u8ACB\u7B49\u5F85\u3002" })
    ] });
  }
  const confirmDisabled = !isMyAction || tokenLocked || selected === null;
  const isWolf = myRole !== null && WOLF_ROLES.includes(myRole);
  const isBeauty = myRole === "wolf_beauty";
  return /* @__PURE__ */ jsxs10("section", { className: "night-panel panel", children: [
    /* @__PURE__ */ jsxs10("header", { className: "panel-head", children: [
      /* @__PURE__ */ jsx11("h2", { children: "\u591C\u665A\u884C\u52D5" }),
      /* @__PURE__ */ jsx11("span", { className: "panel-sub", children: PHASE_LABELS[phase] })
    ] }),
    tokenLocked && /* @__PURE__ */ jsx11("p", { className: "hint-ok action-locked", children: "\u672C\u591C\u884C\u52D5\u5DF2\u9001\u51FA\uFF0C\u7B49\u5F85\u5176\u4ED6\u73A9\u5BB6\u6216\u5929\u4EAE\u3002" }),
    phase === "NIGHT_JAIL" && myRole === "jailer" && /* @__PURE__ */ jsxs10(Fragment4, { children: [
      /* @__PURE__ */ jsx11("p", { className: "mini-desc", children: "\u9078\u64C7\u4ECA\u665A\u8981\u95DC\u62BC\u7684\u73A9\u5BB6\uFF1B\u88AB\u95DC\u62BC\u8005\u7576\u591C\u7121\u6CD5\u4F7F\u7528\u6280\u80FD\uFF0C\u4E14\u514D\u75AB\u72FC\u5200\u3002" }),
      /* @__PURE__ */ jsx11("div", { className: "target-grid", children: living.map(
        (s) => targetButton(
          s.playerId,
          s.playerId === privateInfo.jailLastTarget,
          s.playerId === privateInfo.jailLastTarget ? `${s.index} \u865F ${nameOf(s.playerId)}\uFF08\u4E0A\u591C\u5DF2\u95DC\uFF09` : void 0
        )
      ) }),
      /* @__PURE__ */ jsxs10("div", { className: "night-actions", children: [
        /* @__PURE__ */ jsx11("button", { type: "button", className: "btn btn-primary", disabled: confirmDisabled, onClick: () => pick(selected), children: "\u78BA\u8A8D\u95DC\u62BC" }),
        /* @__PURE__ */ jsx11("button", { type: "button", className: "btn btn-ghost", disabled: !isMyAction || tokenLocked, onClick: () => pick(null), children: "\u4E0D\u95DC\u62BC" })
      ] }),
      /* @__PURE__ */ jsxs10("p", { className: "private-info", children: [
        "\u7576\u591C\u95DC\u62BC\u5C0D\u8C61\uFF1A",
        privateInfo.jailTarget ? nameOf(privateInfo.jailTarget) : "\u5C1A\u672A\u9078\u64C7"
      ] })
    ] }),
    phase === "NIGHT_GUARD" && myRole === "guard" && /* @__PURE__ */ jsxs10(Fragment4, { children: [
      /* @__PURE__ */ jsx11("p", { className: "mini-desc", children: "\u9078\u64C7\u4ECA\u665A\u8981\u5B88\u8B77\u7684\u73A9\u5BB6\uFF08\u4E0D\u53EF\u9023\u7E8C\u5169\u665A\u5B88\u540C\u4E00\u4EBA\uFF09\u3002" }),
      /* @__PURE__ */ jsx11("div", { className: "target-grid", children: living.map(
        (s) => targetButton(
          s.playerId,
          s.playerId === privateInfo.guardLastTarget,
          s.playerId === privateInfo.guardLastTarget ? `${s.index} \u865F ${nameOf(s.playerId)}\uFF08\u4E0A\u591C\u5DF2\u5B88\uFF09` : void 0
        )
      ) }),
      /* @__PURE__ */ jsxs10("div", { className: "night-actions", children: [
        /* @__PURE__ */ jsx11("button", { type: "button", className: "btn btn-primary", disabled: confirmDisabled, onClick: () => pick(selected), children: "\u78BA\u8A8D\u5B88\u8B77" }),
        /* @__PURE__ */ jsx11("button", { type: "button", className: "btn btn-ghost", disabled: !isMyAction || tokenLocked, onClick: () => pick(null), children: "\u7A7A\u5B88" })
      ] })
    ] }),
    phase === "NIGHT_GUARD" && myRole === "crow" && /* @__PURE__ */ jsxs10(Fragment4, { children: [
      /* @__PURE__ */ jsx11("p", { className: "mini-desc", children: "\u9078\u64C7\u4ECA\u665A\u8981\u8A5B\u5492\u7684\u73A9\u5BB6\uFF1B\u88AB\u8A5B\u5492\u8005\u6B21\u65E5\u82E5\u88AB\u6295\u7968\uFF0C\u5F97\u7968\u984D\u5916\u52A0 1 \u7968\u3002" }),
      /* @__PURE__ */ jsx11("div", { className: "target-grid", children: living.map((s) => targetButton(s.playerId)) }),
      /* @__PURE__ */ jsxs10("div", { className: "night-actions", children: [
        /* @__PURE__ */ jsx11("button", { type: "button", className: "btn btn-primary", disabled: confirmDisabled, onClick: () => pick(selected), children: "\u78BA\u8A8D\u8A5B\u5492" }),
        /* @__PURE__ */ jsx11("button", { type: "button", className: "btn btn-ghost", disabled: !isMyAction || tokenLocked, onClick: () => pick(null), children: "\u4E0D\u8A5B\u5492" })
      ] }),
      /* @__PURE__ */ jsxs10("p", { className: "private-info", children: [
        "\u7576\u591C\u8A5B\u5492\u5C0D\u8C61\uFF1A",
        privateInfo.crowTarget ? nameOf(privateInfo.crowTarget) : "\u5C1A\u672A\u9078\u64C7"
      ] })
    ] }),
    phase === "NIGHT_GUARD" && myRole === "cupid" && /* @__PURE__ */ jsxs10(Fragment4, { children: [
      /* @__PURE__ */ jsx11("p", { className: "mini-desc", children: "\u9078\u64C7\u5169\u540D\u4E0D\u540C\u73A9\u5BB6\u9023\u7D50\u70BA\u60C5\u4FB6\uFF08\u4E00\u65B9\u6B7B\u4EA1\u53E6\u4E00\u65B9\u6B89\u60C5\uFF09\u3002" }),
      /* @__PURE__ */ jsx11("div", { className: "target-grid", children: living.map((s) => {
        const pid = s.playerId;
        const picked = cupidPicks.includes(pid);
        return /* @__PURE__ */ jsxs10(
          "button",
          {
            type: "button",
            className: cls("btn", "btn-target", picked && "btn-target-active"),
            disabled: !isMyAction || cupidLocked,
            onClick: () => toggleCupidPick(pid),
            children: [
              s.index,
              " \u865F ",
              nameOf(pid),
              picked ? "\uFF08\u5DF2\u9078\uFF09" : ""
            ]
          },
          pid
        );
      }) }),
      /* @__PURE__ */ jsxs10("div", { className: "night-actions", children: [
        /* @__PURE__ */ jsx11(
          "button",
          {
            type: "button",
            className: "btn btn-primary",
            disabled: !isMyAction || cupidLocked || cupidPicks.length !== 2,
            onClick: () => {
              if (cupidPicks.length !== 2) return;
              setCupidSentToken(phaseToken);
              onCupidLink(cupidPicks[0], cupidPicks[1]);
            },
            children: "\u78BA\u8A8D\u9023\u7D50"
          }
        ),
        /* @__PURE__ */ jsx11("button", { type: "button", className: "btn btn-ghost", disabled: !isMyAction || cupidLocked, onClick: () => setCupidPicks([]), children: "\u6E05\u9664\u9078\u64C7" })
      ] }),
      /* @__PURE__ */ jsxs10("p", { className: "private-info", children: [
        "\u672C\u5C40\u60C5\u4FB6\uFF1A",
        privateInfo.loverPair ? `${nameOf(privateInfo.loverPair[0])}\u3001${nameOf(privateInfo.loverPair[1])}` : "\u5C1A\u672A\u9023\u7D50"
      ] })
    ] }),
    phase === "NIGHT_WOLF" && isWolf && /* @__PURE__ */ jsxs10(Fragment4, { children: [
      /* @__PURE__ */ jsxs10("div", { className: "wolf-info", children: [
        /* @__PURE__ */ jsx11("span", { className: "mini-label", children: "\u72FC\u968A\u53CB" }),
        /* @__PURE__ */ jsx11("span", { children: privateInfo.wolfTeammates.length ? privateInfo.wolfTeammates.map(nameOf).join("\u3001") : "\u7121" }),
        /* @__PURE__ */ jsx11("span", { className: "mini-label", children: "\u7576\u591C\u5200\u4EBA\u7D50\u679C" }),
        /* @__PURE__ */ jsx11("span", { children: privateInfo.wolfTarget ? nameOf(privateInfo.wolfTarget) : "\u5C1A\u672A\u6C7A\u5B9A" })
      ] }),
      /* @__PURE__ */ jsx11("p", { className: "mini-desc", children: isBeauty ? "\u9078\u64C7\u4ECA\u665A\u8981\u5200\uFF0F\u9B45\u60D1\u7684\u73A9\u5BB6\uFF08\u72FC\u7F8E\u4EBA\uFF1A\u6B64\u76EE\u6A19\u540C\u6642\u4F5C\u70BA\u9B45\u60D1\u5C0D\u8C61\uFF0C\u5200\u4EBA\u4ECD\u8207\u72FC\u968A\u5171\u540C\u6C7A\u5B9A\uFF09\u3002" : "\u9078\u64C7\u4ECA\u665A\u8981\u5200\u7684\u73A9\u5BB6\u3002" }),
      /* @__PURE__ */ jsx11("div", { className: "target-grid", children: living.map((s) => targetButton(s.playerId)) }),
      /* @__PURE__ */ jsxs10("div", { className: "night-actions", children: [
        /* @__PURE__ */ jsx11("button", { type: "button", className: "btn btn-primary", disabled: confirmDisabled, onClick: () => pick(selected), children: isBeauty ? "\u78BA\u8A8D\u5200\u4EBA\uFF0F\u9B45\u60D1" : "\u78BA\u8A8D\u5200\u4EBA" }),
        /* @__PURE__ */ jsx11("button", { type: "button", className: "btn btn-ghost", disabled: !isMyAction || tokenLocked, onClick: () => pick(null), children: isBeauty ? "\u7A7A\u5200\uFF0F\u4E0D\u9B45\u60D1" : "\u7A7A\u5200" })
      ] }),
      isBeauty && /* @__PURE__ */ jsxs10("p", { className: "private-info", children: [
        "\u7576\u591C\u9B45\u60D1\u5C0D\u8C61\uFF1A",
        privateInfo.beautyCharmTarget ? nameOf(privateInfo.beautyCharmTarget) : "\u5C1A\u672A\u9078\u64C7"
      ] })
    ] }),
    phase === "NIGHT_WITCH" && /* @__PURE__ */ jsxs10(Fragment4, { children: [
      /* @__PURE__ */ jsxs10("div", { className: "wolf-info", children: [
        /* @__PURE__ */ jsx11("span", { className: "mini-label", children: "\u7576\u591C\u88AB\u5200\u8005" }),
        /* @__PURE__ */ jsx11("span", { children: privateInfo.witchVictimTonight ? nameOf(privateInfo.witchVictimTonight) : "\u4ECA\u665A\u7121\u4EBA\u88AB\u5200" })
      ] }),
      /* @__PURE__ */ jsx11("p", { className: "mini-desc", children: "\u540C\u591C\u50C5\u80FD\u4F7F\u7528\u4E00\u7A2E\u85E5\uFF1B\u5DF2\u7528\u904E\u7684\u85E5\u4E0D\u80FD\u518D\u4F7F\u7528\u3002" }),
      /* @__PURE__ */ jsxs10("div", { className: "witch-actions", children: [
        /* @__PURE__ */ jsxs10(
          "button",
          {
            type: "button",
            className: "btn btn-primary",
            disabled: !isMyAction || tokenLocked || !privateInfo.witchHasAntidote || !privateInfo.witchVictimTonight,
            onClick: () => pick(privateInfo.witchVictimTonight, "save"),
            children: [
              "\u4F7F\u7528\u89E3\u85E5",
              !privateInfo.witchHasAntidote ? "\uFF08\u5DF2\u7528\u904E\uFF09" : ""
            ]
          }
        ),
        /* @__PURE__ */ jsx11(
          "button",
          {
            type: "button",
            className: "btn btn-ghost",
            disabled: !isMyAction || tokenLocked,
            onClick: () => pick(null, "skip"),
            children: "\u4E0D\u7528\u85E5"
          }
        )
      ] }),
      /* @__PURE__ */ jsx11("p", { className: "mini-desc mini-desc-top", children: "\u4F7F\u7528\u6BD2\u85E5\uFF1A\u9EDE\u9078\u8981\u6BD2\u6BBA\u7684\u73A9\u5BB6\u3002" }),
      /* @__PURE__ */ jsx11("div", { className: "target-grid", children: living.map(
        (s) => targetButton(s.playerId, !privateInfo.witchHasPoison)
      ) }),
      !privateInfo.witchHasPoison && /* @__PURE__ */ jsx11("p", { className: "muted", children: "\u6BD2\u85E5\u5DF2\u7528\u904E\uFF0C\u7121\u6CD5\u518D\u4F7F\u7528\u3002" })
    ] }),
    phase === "NIGHT_SEER" && myRole === "seer" && /* @__PURE__ */ jsxs10(Fragment4, { children: [
      /* @__PURE__ */ jsx11("p", { className: "mini-desc", children: "\u9078\u64C7\u4ECA\u665A\u8981\u67E5\u9A57\u9663\u71DF\u7684\u73A9\u5BB6\u3002" }),
      /* @__PURE__ */ jsx11("div", { className: "target-grid", children: living.map((s) => targetButton(s.playerId)) }),
      /* @__PURE__ */ jsxs10("div", { className: "night-actions", children: [
        /* @__PURE__ */ jsx11("button", { type: "button", className: "btn btn-primary", disabled: confirmDisabled, onClick: () => pick(selected), children: "\u78BA\u8A8D\u67E5\u9A57" }),
        /* @__PURE__ */ jsx11("button", { type: "button", className: "btn btn-ghost", disabled: !isMyAction || tokenLocked, onClick: () => pick(null), children: "\u4E0D\u67E5\u9A57" })
      ] }),
      /* @__PURE__ */ jsxs10("div", { className: "seer-history", children: [
        /* @__PURE__ */ jsx11("h3", { className: "mini-title", children: "\u67E5\u9A57\u7D00\u9304" }),
        seerHistory.length === 0 ? /* @__PURE__ */ jsx11("p", { className: "muted", children: "\u5C1A\u7121\u67E5\u9A57\u7D00\u9304" }) : /* @__PURE__ */ jsx11("ul", { className: "seer-list", children: seerHistory.map((r, i) => /* @__PURE__ */ jsxs10("li", { children: [
          "\u7B2C ",
          i + 1,
          " \u6B21\u67E5\u9A57\uFF1A",
          nameOf(r.targetId),
          "\uFF1A",
          campResultLabel(r.camp)
        ] }, `${r.targetId}-${i}`)) })
      ] })
    ] }),
    phase === "NIGHT_SEER" && myRole === "detective_villager" && /* @__PURE__ */ jsxs10(Fragment4, { children: [
      /* @__PURE__ */ jsx11("p", { className: "mini-desc", children: "\u6BCF\u5C40\u4E00\u6B21\u67E5\u9A57\u6A5F\u6703\uFF1A\u9078\u64C7\u4ECA\u665A\u8981\u67E5\u9A57\u9663\u71DF\u7684\u73A9\u5BB6\u3002" }),
      !privateInfo.detectiveAvailable && /* @__PURE__ */ jsx11("p", { className: "hint-bad", children: "\u67E5\u9A57\u5DF2\u7528\u904E" }),
      /* @__PURE__ */ jsx11("div", { className: "target-grid", children: living.map((s) => targetButton(s.playerId)) }),
      /* @__PURE__ */ jsxs10("div", { className: "night-actions", children: [
        /* @__PURE__ */ jsx11(
          "button",
          {
            type: "button",
            className: "btn btn-primary",
            disabled: confirmDisabled || !privateInfo.detectiveAvailable,
            onClick: () => pick(selected),
            children: "\u78BA\u8A8D\u67E5\u9A57"
          }
        ),
        /* @__PURE__ */ jsx11(
          "button",
          {
            type: "button",
            className: "btn btn-ghost",
            disabled: !isMyAction || tokenLocked || !privateInfo.detectiveAvailable,
            onClick: () => pick(null),
            children: "\u4E0D\u67E5\u9A57"
          }
        )
      ] }),
      /* @__PURE__ */ jsxs10("div", { className: "seer-history", children: [
        /* @__PURE__ */ jsx11("h3", { className: "mini-title", children: "\u67E5\u9A57\u7D00\u9304" }),
        privateInfo.detectiveResult ? /* @__PURE__ */ jsxs10("p", { className: "private-info", children: [
          nameOf(privateInfo.detectiveResult.targetId),
          "\uFF1A",
          campResultLabel(privateInfo.detectiveResult.camp)
        ] }) : /* @__PURE__ */ jsx11("p", { className: "muted", children: "\u5C1A\u7121\u67E5\u9A57\u7D00\u9304" })
      ] })
    ] })
  ] });
}

// src/views/Game.tsx
import { Fragment as Fragment5, jsx as jsx12, jsxs as jsxs11 } from "react/jsx-runtime";
function Game({ state, toast, onDismissToast, onCloseRoom }) {
  const { self, phase, privateInfo } = state;
  const isDead = self.alive === false;
  const isGameOver = phase === "GAME_OVER";
  const meta = actionMeta(state);
  const [deadText, setDeadText] = useState7("");
  const [speechText, setSpeechText] = useState7("");
  const [endSentToken, setEndSentToken] = useState7(null);
  const [votedToken, setVotedToken] = useState7(null);
  const [shotToken, setShotToken] = useState7(null);
  const [nightToken, setNightToken] = useState7(null);
  const [skillTarget, setSkillTarget] = useState7(null);
  const [skillError, setSkillError] = useState7(null);
  const [skillSentToken, setSkillSentToken] = useState7(null);
  const [ghostPick, setGhostPick] = useState7("");
  const [ghostText, setGhostText] = useState7("");
  const [ghostError, setGhostError] = useState7(null);
  const [tab, setTab] = useState7("action");
  const [dockTab, setDockTab] = useState7("speech");
  const [seenChat, setSeenChat] = useState7(0);
  useEffect7(() => {
    setSpeechText("");
    setEndSentToken(null);
    setVotedToken(null);
    setShotToken(null);
    setNightToken(null);
    setSkillTarget(null);
    setSkillError(null);
    setSkillSentToken(null);
    setGhostPick("");
    setGhostText("");
    setGhostError(null);
  }, [state.phaseToken]);
  const sfxRef = useRef3({ phase: state.phase, speaker: state.currentSpeakerId, winner: state.winner, msgs: state.messages.length });
  useEffect7(() => {
    const prev = sfxRef.current;
    if (phase !== prev.phase) {
      if (NIGHT_PHASES.includes(phase)) playSfx("night");
      else if (phase === "DAWN") playSfx("dawn");
      else if (VOTE_PHASES.includes(phase)) playSfx("vote");
    }
    if (state.currentSpeakerId !== prev.speaker && state.currentSpeakerId === self.playerId) playSfx("yourTurn");
    if (state.winner !== null && prev.winner === null) playSfx("win");
    sfxRef.current = { phase, speaker: state.currentSpeakerId, winner: state.winner, msgs: state.messages.length };
  }, [phase, state.currentSpeakerId, state.winner, state.messages.length, self.playerId]);
  const nameOf = (pid) => pid === null ? "\uFF08\u7121\uFF09" : state.nicknameByPlayerId[pid] ?? "\u672A\u77E5\u73A9\u5BB6";
  const speak = (e) => {
    e.preventDefault();
    const text = speechText.trim();
    if (!text) return;
    typedSocket.emit("speak", { text, ...meta });
    setSpeechText("");
  };
  const forceAdvance = () => typedSocket.emit("force_advance");
  const endSpeech = () => {
    if (endSentToken === state.phaseToken) return;
    typedSocket.emit("end_speech", meta);
    setEndSentToken(state.phaseToken);
  };
  const sendDeadChat = (e) => {
    e.preventDefault();
    const text = deadText.trim();
    if (!text) return;
    typedSocket.emit("chat_dead", { text });
    setDeadText("");
  };
  const nightAction = (targetId, action) => {
    if (nightToken === state.phaseToken) return;
    typedSocket.emit("night_action", { targetId, action, ...meta });
    setNightToken(state.phaseToken);
  };
  const vote = (targetId) => {
    if (votedToken === state.phaseToken) return;
    typedSocket.emit("vote", { targetId, ...meta });
    setVotedToken(state.phaseToken);
  };
  const hunterShoot = (targetId) => {
    if (shotToken === state.phaseToken) return;
    typedSocket.emit("hunter_shoot", { targetId, ...meta });
    setShotToken(state.phaseToken);
  };
  const backToLobby = () => typedSocket.emit("reset_game");
  const confirmClose = () => {
    if (window.confirm("\u95DC\u9589\u5F8C\u6703\u522A\u9664\u672C\u5C40\u6240\u6709\u8CC7\u6599\uFF0C\u6240\u6709\u4EBA\u56DE\u5230\u767B\u5165\u9801\uFF0C\u78BA\u5B9A\uFF1F")) onCloseRoom();
  };
  const handleSkillAck = (ack) => {
    if (ack && !ack.ok) setSkillError(ack.error?.message ?? "\u6280\u80FD\u7121\u6CD5\u4F7F\u7528\uFF0C\u8ACB\u7A0D\u5F8C\u518D\u8A66");
  };
  const cupidLink = (firstId, secondId) => {
    typedSocket.emit("cupid_link", { firstId, secondId }, handleSkillAck);
  };
  const knightDuel = (targetId) => {
    if (skillSentToken === state.phaseToken) return;
    setSkillSentToken(state.phaseToken);
    setSkillError(null);
    typedSocket.emit("knight_duel", { targetId }, handleSkillAck);
  };
  const elderSilence = (targetId) => {
    if (skillSentToken === state.phaseToken) return;
    setSkillSentToken(state.phaseToken);
    setSkillError(null);
    typedSocket.emit("elder_silence", { targetId }, handleSkillAck);
  };
  const whiteWolfExplode = (targetId) => {
    if (skillSentToken === state.phaseToken) return;
    setSkillSentToken(state.phaseToken);
    setSkillError(null);
    typedSocket.emit("white_wolf_explode", { targetId }, handleSkillAck);
  };
  const deadSeats = state.seats.filter((s) => s.playerId !== null && s.alive === false);
  const ghostMessages = state.messages.filter((m) => m.channel === "ghost_chat");
  const startGhostTalk = () => {
    if (!ghostPick) return;
    setGhostError(null);
    typedSocket.emit("ghost_talk", { targetId: ghostPick }, (ack) => {
      if (ack && !ack.ok) setGhostError(ack.error?.message ?? "\u7121\u6CD5\u767C\u8D77\u79C1\u804A\uFF0C\u8ACB\u7A0D\u5F8C\u518D\u8A66");
    });
  };
  const sendGhostReply = (e) => {
    e.preventDefault();
    const text = ghostText.trim();
    if (!text) return;
    typedSocket.emit("ghost_reply", { text });
    setGhostText("");
  };
  const livingSeats = state.seats.filter((s) => s.playerId !== null);
  const livingOthers = livingSeats.filter((s) => s.playerId !== self.playerId && s.alive !== false);
  const skillLocked = skillSentToken === state.phaseToken;
  const skillAvailable = privateInfo.canDuel || privateInfo.canSilence || privateInfo.canExplode || privateInfo.canActNight;
  const speakerIsMe = state.currentSpeakerId === self.playerId;
  const speechActive = SPEECH_PHASES.includes(phase) && speakerIsMe;
  const endLocked = endSentToken === state.phaseToken;
  const seatLabelOf = (pid) => {
    if (pid === null) return "\uFF08\u7121\uFF09";
    const seat = state.seats.find((s) => s.playerId === pid);
    return `${seat?.index ?? "?"} \u865F ${state.nicknameByPlayerId[pid] ?? "\u672A\u77E5\u73A9\u5BB6"}`;
  };
  const revealedIds = Object.keys(state.idiotRevealed).filter((pid) => state.idiotRevealed[pid]);
  const voteTargets = (() => {
    if (phase === "EXILE_PK") return state.pkCandidates.slice();
    if (state.voteTargets && state.voteTargets.length > 0) return state.voteTargets.slice();
    return state.seats.filter((s) => s.playerId !== null && s.alive !== false).map((s) => s.playerId);
  })();
  const iAmHunterShooter = state.hunterShooterId === self.playerId;
  const chatMessages = state.messages.filter(
    (m) => m.channel === "public_speech" || m.channel === "dead_chat" || m.channel === "lobby_chat"
  );
  const chatRef = useRef3(null);
  useEffect7(() => {
    const el = chatRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chatMessages.length, dockTab, tab]);
  useEffect7(() => {
    if (tab === "chat") setSeenChat(chatMessages.length);
  }, [tab, chatMessages.length]);
  useEffect7(() => {
    if (phase === "GAME_OVER" || VOTE_PHASES.includes(phase) || state.currentSpeakerId === self.playerId) {
      setTab("action");
    }
  }, [phase, state.currentSpeakerId, self.playerId]);
  const unreadChat = Math.max(0, chatMessages.length - seenChat);
  return /* @__PURE__ */ jsxs11("div", { className: "view view-game", children: [
    /* @__PURE__ */ jsxs11("header", { className: "view-head game-head", children: [
      /* @__PURE__ */ jsxs11("h1", { className: "game-phase", children: [
        state.mode === "small" ? "\u8F15\u91CF\u6A21\u5F0F\u30FB" : "",
        PHASE_LABELS[phase],
        /* @__PURE__ */ jsxs11("span", { className: "game-round", children: [
          "\u7B2C ",
          state.round,
          " \u8F2A"
        ] })
      ] }),
      /* @__PURE__ */ jsxs11("div", { className: "game-head-right", children: [
        !isGameOver && /* @__PURE__ */ jsx12(Countdown, { deadline: state.deadline, suffix: " \u5F8C\u81EA\u52D5\u63A8\u9032" }),
        self.isHost && /* @__PURE__ */ jsx12("button", { type: "button", className: "btn btn-danger btn-small", onClick: confirmClose, children: "\u95DC\u9589\u623F\u9593" })
      ] })
    ] }),
    toast && /* @__PURE__ */ jsxs11("div", { className: "toast", role: "status", onClick: onDismissToast, children: [
      "[",
      toast.nickname ?? "\u4E0A\u5E1D",
      "] ",
      toast.text
    ] }),
    state.mode === "small" && /* @__PURE__ */ jsxs11("div", { className: "small-mode-bar", children: [
      /* @__PURE__ */ jsx12("span", { className: "public-flag public-flag-small", children: "\u8F15\u91CF\u6A21\u5F0F\uFF1A\u6C92\u6709\u591C\u665A\uFF0C\u8A0E\u8AD6\u4E00\u8F2A\u5F8C\u6295\u7968\u4E00\u6B21\u5373\u5B9A\u52DD\u8CA0\uFF1B\u89D2\u8272\u6578\u91CF\u8207\u72FC\u6578\u4E0D\u516C\u958B" }),
      state.smallTopic && /* @__PURE__ */ jsxs11("span", { className: "public-flag", children: [
        "\u8A0E\u8AD6\u984C\u76EE\uFF1A",
        state.smallTopic
      ] })
    ] }),
    (state.publicRoleConfig.length > 0 || revealedIds.length > 0 || state.silencedThisDay || state.crowCurseForVote || state.hasLovers || state.soulSwapCount > 0) && /* @__PURE__ */ jsxs11("div", { className: "public-flags", children: [
      state.soulSwapCount > 0 && /* @__PURE__ */ jsxs11("span", { className: "public-flag public-flag-soul", children: [
        "\u26A0 \u9748\u9B42\u4E92\u63DB\u5DF2\u767C\u52D5 \xD7",
        state.soulSwapCount,
        "\uFF1A\u89D2\u8272\u5DF2\u6539\u8B8A\uFF0C\u8ACB\u91CD\u65B0\u78BA\u8A8D\u81EA\u5DF1\u7684\u80FD\u529B"
      ] }),
      state.publicRoleConfig.length > 0 && /* @__PURE__ */ jsxs11("span", { className: "public-flag public-role-config", children: [
        "\u672C\u5C40\u89D2\u8272\uFF1A",
        state.publicRoleConfig.map((r) => `${r.name} \xD7${r.count}`).join("\u3001")
      ] }),
      revealedIds.map((pid) => /* @__PURE__ */ jsxs11("span", { className: "public-flag", children: [
        seatLabelOf(pid),
        " \u5DF2\u7FFB\u724C"
      ] }, `reveal-${pid}`)),
      state.silencedThisDay && /* @__PURE__ */ jsxs11("span", { className: "public-flag", children: [
        "\u672C\u8F2A\u8DF3\u904E\u767C\u8A00\uFF1A",
        seatLabelOf(state.silencedThisDay)
      ] }),
      state.crowCurseForVote && /* @__PURE__ */ jsxs11("span", { className: "public-flag", children: [
        "\u672C\u8F2A\u6295\u7968\u52A0\u7968\u5C0D\u8C61\uFF1A",
        seatLabelOf(state.crowCurseForVote)
      ] }),
      state.hasLovers && /* @__PURE__ */ jsx12("span", { className: "public-flag", children: "\u672C\u5C40\u6709\u7279\u6B8A\u9023\u7D50\uFF08\u4E0D\u516C\u958B\u5C0D\u8C61\uFF09" })
    ] }),
    /* @__PURE__ */ jsxs11("nav", { className: "mobile-tabs", "aria-label": "\u5C0D\u5C40\u5206\u9801", children: [
      /* @__PURE__ */ jsx12("button", { type: "button", className: cls("tab-btn", tab === "action" && "is-active"), onClick: () => setTab("action"), children: "\u884C\u52D5" }),
      /* @__PURE__ */ jsx12("button", { type: "button", className: cls("tab-btn", tab === "players" && "is-active"), onClick: () => setTab("players"), children: "\u73A9\u5BB6" }),
      /* @__PURE__ */ jsxs11("button", { type: "button", className: cls("tab-btn", tab === "chat" && "is-active"), onClick: () => setTab("chat"), children: [
        "\u8A0A\u606F ",
        unreadChat > 0 && /* @__PURE__ */ jsx12("span", { className: "tab-dot", children: unreadChat })
      ] })
    ] }),
    /* @__PURE__ */ jsxs11("div", { className: "game-grid", children: [
      /* @__PURE__ */ jsxs11("aside", { className: cls("game-left", "pane", tab === "players" && "is-active"), children: [
        /* @__PURE__ */ jsxs11("section", { className: "panel player-list-panel", children: [
          /* @__PURE__ */ jsx12("header", { className: "panel-head", children: /* @__PURE__ */ jsx12("h2", { children: "\u73A9\u5BB6" }) }),
          /* @__PURE__ */ jsx12("ul", { className: "player-list", children: state.seats.map((s) => {
            const isMe = s.playerId === self.playerId;
            const wasVoted = s.playerId !== null && state.lastWordsQueue.includes(s.playerId);
            return /* @__PURE__ */ jsxs11("li", { className: cls("player-row", isMe && "player-me", s.alive === false && "player-dead"), children: [
              /* @__PURE__ */ jsx12("span", { className: "player-seat", children: s.index }),
              /* @__PURE__ */ jsx12("span", { className: "player-avatar", "aria-hidden": "true", children: s.isAi ? "\u{1F916}" : "\u{1F9D1}" }),
              /* @__PURE__ */ jsxs11("span", { className: "player-name", children: [
                s.nickname ?? "\u7A7A\u4F4D",
                isMe && /* @__PURE__ */ jsx12("span", { className: "me-tag", children: "\u6211" })
              ] }),
              /* @__PURE__ */ jsxs11("span", { className: "player-flags", children: [
                s.isHost && /* @__PURE__ */ jsx12("span", { className: "flag-host", children: "\u4E3B\u6301" }),
                s.alive === false && /* @__PURE__ */ jsx12("span", { className: "flag-dead", children: "\u51FA\u5C40" }),
                s.alive === true && /* @__PURE__ */ jsx12("span", { className: "flag-alive", children: "\u5B58\u6D3B" }),
                wasVoted && /* @__PURE__ */ jsx12("span", { className: "flag-voted", children: "\u88AB\u6295\u7968" })
              ] })
            ] }, s.index);
          }) })
        ] }),
        /* @__PURE__ */ jsxs11("section", { className: "panel self-role-panel", children: [
          /* @__PURE__ */ jsx12("header", { className: "panel-head", children: /* @__PURE__ */ jsx12("h2", { children: "\u6211\u7684\u8EAB\u5206" }) }),
          /* @__PURE__ */ jsxs11("div", { className: "self-role-body", children: [
            /* @__PURE__ */ jsx12(RoleAvatar, { roleId: self.role, size: 64 }),
            /* @__PURE__ */ jsx12(RoleCard, { role: self.role, compact: true })
          ] }),
          self.alive === false && /* @__PURE__ */ jsx12("p", { className: "dead-badge", children: "\u4F60\u5DF2\u51FA\u5C40" })
        ] })
      ] }),
      /* @__PURE__ */ jsxs11("aside", { className: cls("game-right", "pane", tab === "action" && "is-active"), children: [
        chatMessages.length > 0 && /* @__PURE__ */ jsxs11("button", { type: "button", className: "latest-line", onClick: () => setTab("chat"), title: "\u6253\u958B\u8A0A\u606F\u5206\u9801", children: [
          /* @__PURE__ */ jsxs11("span", { className: "latest-nick", children: [
            chatMessages[chatMessages.length - 1].nickname ?? "\u73A9\u5BB6",
            "\uFF1A"
          ] }),
          /* @__PURE__ */ jsx12("span", { className: "latest-text", children: chatMessages[chatMessages.length - 1].text })
        ] }),
        SPEECH_PHASES.includes(phase) && /* @__PURE__ */ jsxs11("section", { className: cls("panel", "speech-panel", speechActive && "speech-active"), children: [
          /* @__PURE__ */ jsx12("header", { className: "panel-head", children: /* @__PURE__ */ jsx12("h2", { children: "\u767C\u8A00" }) }),
          speechActive ? /* @__PURE__ */ jsxs11(Fragment5, { children: [
            /* @__PURE__ */ jsx12("p", { className: "turn-big", children: "\u8F2A\u5230\u4F60\u767C\u8A00" }),
            /* @__PURE__ */ jsxs11("p", { className: "turn-sub", children: [
              "\u5269\u9918 ",
              /* @__PURE__ */ jsx12(Countdown, { deadline: state.deadline })
            ] }),
            /* @__PURE__ */ jsxs11("form", { onSubmit: speak, children: [
              /* @__PURE__ */ jsx12(
                "textarea",
                {
                  className: "text-input speech-input",
                  value: speechText,
                  maxLength: MAX_MESSAGE,
                  placeholder: "\u8F38\u5165\u767C\u8A00\u5167\u5BB9\uFF08\u53EF\u9023\u7E8C\u9001\u51FA\u591A\u5247\uFF09",
                  onChange: (e) => setSpeechText(e.target.value)
                }
              ),
              /* @__PURE__ */ jsxs11("div", { className: "action-row", children: [
                /* @__PURE__ */ jsx12("button", { type: "submit", className: "btn btn-primary", disabled: speechText.trim().length === 0, children: "\u9001\u51FA\u767C\u8A00" }),
                /* @__PURE__ */ jsx12("button", { type: "button", className: "btn btn-ghost", disabled: endLocked, onClick: endSpeech, children: "\u7D50\u675F\u767C\u8A00" })
              ] })
            ] }),
            /* @__PURE__ */ jsx12("p", { className: "mini-desc", children: "\u540C\u4E00\u8F2A\u53EF\u9001\u51FA\u591A\u5247\uFF0C\u6309\u300C\u7D50\u675F\u767C\u8A00\u300D\u7ACB\u5373\u63DB\u4E0B\u4E00\u4F4D\u3002" })
          ] }) : /* @__PURE__ */ jsxs11(Fragment5, { children: [
            /* @__PURE__ */ jsxs11("p", { className: "turn-wait", children: [
              "\u8F2A\u5230 ",
              state.currentSpeakerNickname ?? nameOf(state.currentSpeakerId),
              " \u767C\u8A00"
            ] }),
            /* @__PURE__ */ jsxs11("p", { className: "turn-sub", children: [
              "\u5269\u9918 ",
              /* @__PURE__ */ jsx12(Countdown, { deadline: state.deadline })
            ] }),
            /* @__PURE__ */ jsx12(
              "textarea",
              {
                className: "text-input speech-input",
                value: "",
                maxLength: MAX_MESSAGE,
                placeholder: "\u76EE\u524D\u4E0D\u662F\u4F60\u7684\u767C\u8A00\u56DE\u5408",
                disabled: true,
                readOnly: true
              }
            ),
            /* @__PURE__ */ jsx12("button", { type: "button", className: "btn btn-block", disabled: true, children: "\u767C\u8A00\uFF08\u672A\u8F2A\u5230\u4F60\uFF09" })
          ] })
        ] }),
        NIGHT_PHASES.includes(phase) && /* @__PURE__ */ jsx12(NightPanel, { state, onNightAction: nightAction, onCupidLink: cupidLink }),
        (privateInfo.canDuel || privateInfo.canSilence || privateInfo.canExplode) && /* @__PURE__ */ jsxs11("section", { className: "panel skill-panel", children: [
          /* @__PURE__ */ jsx12("header", { className: "panel-head", children: /* @__PURE__ */ jsx12("h2", { children: "\u89D2\u8272\u6280\u80FD" }) }),
          /* @__PURE__ */ jsx12("p", { className: "mini-desc", children: "\u9078\u64C7\u4E00\u540D\u5B58\u6D3B\u73A9\u5BB6\u5F8C\u767C\u52D5\u6280\u80FD\uFF08\u6BCF\u5C40\u4E00\u6B21\uFF09\u3002" }),
          /* @__PURE__ */ jsx12("div", { className: "target-grid", children: livingOthers.map((s) => {
            const pid = s.playerId;
            return /* @__PURE__ */ jsxs11(
              "button",
              {
                type: "button",
                className: cls("btn", "btn-target", skillTarget === pid && "btn-target-active"),
                disabled: skillLocked,
                onClick: () => setSkillTarget(pid),
                children: [
                  s.index,
                  " \u865F ",
                  nameOf(pid)
                ]
              },
              pid
            );
          }) }),
          skillError && /* @__PURE__ */ jsx12("p", { className: "hint-bad", children: skillError }),
          /* @__PURE__ */ jsxs11("div", { className: "action-row", children: [
            privateInfo.canDuel && /* @__PURE__ */ jsx12(
              "button",
              {
                type: "button",
                className: "btn btn-primary",
                disabled: skillLocked || skillTarget === null,
                onClick: () => skillTarget && knightDuel(skillTarget),
                children: "\u9A0E\u58EB\u6C7A\u9B25"
              }
            ),
            privateInfo.canSilence && /* @__PURE__ */ jsx12(
              "button",
              {
                type: "button",
                className: "btn btn-primary",
                disabled: skillLocked || skillTarget === null,
                onClick: () => skillTarget && elderSilence(skillTarget),
                children: "\u9577\u8001\u7981\u8A00"
              }
            ),
            privateInfo.canExplode && /* @__PURE__ */ jsxs11(Fragment5, { children: [
              /* @__PURE__ */ jsx12(
                "button",
                {
                  type: "button",
                  className: "btn btn-danger",
                  disabled: skillLocked || skillTarget === null,
                  onClick: () => skillTarget && whiteWolfExplode(skillTarget),
                  children: "\u767D\u72FC\u738B\u81EA\u7206\uFF08\u5E36\u8D70\u76EE\u6A19\uFF09"
                }
              ),
              /* @__PURE__ */ jsx12(
                "button",
                {
                  type: "button",
                  className: "btn btn-ghost",
                  disabled: skillLocked,
                  onClick: () => whiteWolfExplode(null),
                  children: "\u81EA\u7206\uFF08\u4E0D\u5E36\u4EBA\uFF09"
                }
              )
            ] })
          ] }),
          skillLocked && !skillError && /* @__PURE__ */ jsx12("p", { className: "hint-ok", children: "\u6280\u80FD\u5DF2\u9001\u51FA\uFF0C\u7B49\u5F85\u5224\u5B9A\u3002" })
        ] }),
        (privateInfo.ghostAvailable || privateInfo.ghostChatForMe) && /* @__PURE__ */ jsxs11("section", { className: "panel ghost-panel", children: [
          /* @__PURE__ */ jsx12("header", { className: "panel-head", children: /* @__PURE__ */ jsx12("h2", { children: "\u79C1\u5BC6\u5C0D\u8A71" }) }),
          privateInfo.ghostChatForMe ? /* @__PURE__ */ jsxs11(Fragment5, { children: [
            /* @__PURE__ */ jsx12("div", { className: "chat-box", children: ghostMessages.length === 0 ? /* @__PURE__ */ jsx12("p", { className: "muted", children: "\u5C1A\u7121\u5C0D\u8A71\u8A0A\u606F\u3002" }) : ghostMessages.map((m, i) => /* @__PURE__ */ jsxs11("p", { className: "chat-row", children: [
              /* @__PURE__ */ jsx12("span", { className: "log-time", children: formatClock(m.ts) }),
              /* @__PURE__ */ jsx12("strong", { children: m.nickname ?? "\u73A9\u5BB6" }),
              "\uFF1A",
              m.text
            ] }, `${m.ts}-${i}`)) }),
            /* @__PURE__ */ jsxs11("form", { className: "chat-form", onSubmit: sendGhostReply, children: [
              /* @__PURE__ */ jsx12(
                "input",
                {
                  className: "text-input",
                  type: "text",
                  value: ghostText,
                  maxLength: MAX_MESSAGE,
                  placeholder: "\u8F38\u5165\u79C1\u804A\u8A0A\u606F",
                  onChange: (e) => setGhostText(e.target.value)
                }
              ),
              /* @__PURE__ */ jsx12("button", { type: "submit", className: "btn btn-small", disabled: ghostText.trim().length === 0, children: "\u9001\u51FA" })
            ] })
          ] }) : /* @__PURE__ */ jsxs11(Fragment5, { children: [
            /* @__PURE__ */ jsx12("p", { className: "mini-desc", children: "\u672C\u5C40\u4E00\u6B21\u6A5F\u6703\uFF1A\u559A\u9192\u4E00\u540D\u5DF2\u51FA\u5C40\u73A9\u5BB6\u9032\u884C\u5169\u4EBA\u79C1\u804A\u3002" }),
            /* @__PURE__ */ jsxs11("div", { className: "action-row", children: [
              /* @__PURE__ */ jsxs11(
                "select",
                {
                  className: "text-input ghost-select",
                  value: ghostPick,
                  onChange: (e) => setGhostPick(e.target.value),
                  children: [
                    /* @__PURE__ */ jsx12("option", { value: "", children: "\u9078\u64C7\u5DF2\u51FA\u5C40\u73A9\u5BB6" }),
                    deadSeats.map((s) => /* @__PURE__ */ jsxs11("option", { value: s.playerId, children: [
                      s.index,
                      " \u865F ",
                      s.nickname ?? "\u73A9\u5BB6"
                    ] }, s.playerId))
                  ]
                }
              ),
              /* @__PURE__ */ jsx12("button", { type: "button", className: "btn btn-small", disabled: !ghostPick, onClick: startGhostTalk, children: "\u559A\u9192" })
            ] }),
            ghostError && /* @__PURE__ */ jsx12("p", { className: "hint-bad", children: ghostError })
          ] })
        ] }),
        self.isHost && SPEECH_PHASES.includes(phase) && /* @__PURE__ */ jsxs11("section", { className: "panel force-panel", children: [
          /* @__PURE__ */ jsx12("header", { className: "panel-head", children: /* @__PURE__ */ jsx12("h2", { children: "\u4E3B\u6301\u4EBA\u5DE5\u5177" }) }),
          /* @__PURE__ */ jsx12("p", { className: "mini-desc", children: "\u767C\u8A00\u8005\u903E\u6642\u6216\u65B7\u7DDA\u6642\uFF0C\u53EF\u5F37\u5236\u63DB\u4E0B\u4E00\u4F4D\uFF08\u4E0D\u5F71\u97FF\u6295\u7968\u7D50\u679C\uFF09\u3002" }),
          /* @__PURE__ */ jsx12("button", { type: "button", className: "btn btn-small", onClick: forceAdvance, children: "\u5F37\u5236\u63DB\u4EBA" })
        ] }),
        VOTE_PHASES.includes(phase) && /* @__PURE__ */ jsxs11("section", { className: "panel vote-panel", children: [
          /* @__PURE__ */ jsxs11("header", { className: "panel-head", children: [
            /* @__PURE__ */ jsx12("h2", { children: phase === "EXILE_PK" ? "\u5E73\u7968 PK \u6295\u7968" : "\u6295\u7968\u653E\u9010" }),
            /* @__PURE__ */ jsxs11("span", { className: "panel-sub", children: [
              "\u5DF2\u6295\u7968 ",
              state.votedCount,
              " \u4EBA"
            ] })
          ] }),
          /* @__PURE__ */ jsx12("p", { className: "mini-desc", children: phase === "EXILE_PK" ? "\u50C5\u80FD\u6295\u7D66 PK \u5019\u9078\u4EBA\uFF0C\u6216\u68C4\u7968\u3002" : "\u9078\u64C7\u8981\u653E\u9010\u7684\u73A9\u5BB6\uFF0C\u6216\u68C4\u7968\u3002" }),
          isDead || self.seatIndex === null ? /* @__PURE__ */ jsx12("p", { className: "waiting-hint", children: isDead ? "\u4F60\u5DF2\u51FA\u5C40\uFF0C\u7121\u6CD5\u6295\u7968\u3002" : "\u4F60\u6C92\u6709\u5EA7\u4F4D\uFF0C\u7121\u6CD5\u6295\u7968\u3002" }) : /* @__PURE__ */ jsxs11(Fragment5, { children: [
            /* @__PURE__ */ jsx12("div", { className: "vote-grid", children: voteTargets.map((pid) => {
              const seat = state.seats.find((s) => s.playerId === pid);
              return /* @__PURE__ */ jsxs11(
                "button",
                {
                  type: "button",
                  className: "btn btn-target",
                  disabled: votedToken === state.phaseToken,
                  onClick: () => vote(pid),
                  children: [
                    seat?.index ?? "?",
                    " \u865F ",
                    nameOf(pid)
                  ]
                },
                pid
              );
            }) }),
            /* @__PURE__ */ jsx12("div", { className: "action-row", children: /* @__PURE__ */ jsx12(
              "button",
              {
                type: "button",
                className: "btn btn-ghost",
                disabled: votedToken === state.phaseToken,
                onClick: () => vote(null),
                children: "\u68C4\u7968"
              }
            ) }),
            votedToken === state.phaseToken && /* @__PURE__ */ jsx12("p", { className: "hint-ok", children: "\u5DF2\u9001\u51FA\u6295\u7968\uFF0C\u7B49\u5F85\u958B\u7968\u3002" })
          ] })
        ] }),
        phase === "HUNTER_SHOOT" && /* @__PURE__ */ jsxs11("section", { className: "panel hunter-panel", children: [
          /* @__PURE__ */ jsx12("header", { className: "panel-head", children: /* @__PURE__ */ jsx12("h2", { children: "\u958B\u69CD" }) }),
          iAmHunterShooter ? /* @__PURE__ */ jsxs11(Fragment5, { children: [
            /* @__PURE__ */ jsx12("p", { className: "mini-desc", children: "\u4F60\u53EF\u4EE5\u5E36\u8D70\u4E00\u540D\u73A9\u5BB6\uFF0C\u6216\u9078\u64C7\u4E0D\u5E36\u4EBA\u3002" }),
            /* @__PURE__ */ jsx12("div", { className: "vote-grid", children: livingSeats.filter((s) => s.playerId !== self.playerId && s.alive !== false).map((s) => /* @__PURE__ */ jsxs11(
              "button",
              {
                type: "button",
                className: "btn btn-target",
                disabled: shotToken === state.phaseToken,
                onClick: () => hunterShoot(s.playerId),
                children: [
                  s.index,
                  " \u865F ",
                  nameOf(s.playerId)
                ]
              },
              s.index
            )) }),
            /* @__PURE__ */ jsx12(
              "button",
              {
                type: "button",
                className: "btn btn-ghost",
                disabled: shotToken === state.phaseToken,
                onClick: () => hunterShoot(null),
                children: "\u4E0D\u5E36\u4EBA"
              }
            ),
            shotToken === state.phaseToken && /* @__PURE__ */ jsx12("p", { className: "hint-ok", children: "\u5DF2\u9001\u51FA\uFF0C\u7B49\u5F85\u5224\u5B9A\u3002" })
          ] }) : /* @__PURE__ */ jsx12("p", { className: "waiting-hint", children: "\u7B49\u5F85\u73A9\u5BB6\u958B\u69CD\u3002" })
        ] }),
        !SPEECH_PHASES.includes(phase) && !NIGHT_PHASES.includes(phase) && !VOTE_PHASES.includes(phase) && phase !== "HUNTER_SHOOT" && phase !== "GAME_OVER" && !skillAvailable && /* @__PURE__ */ jsxs11("section", { className: "panel idle-panel", children: [
          /* @__PURE__ */ jsx12("p", { className: "waiting-hint", children: "\u7B49\u5F85\u4E0A\u5E1D\u63A8\u9032\u6D41\u7A0B\u2026" }),
          /* @__PURE__ */ jsxs11("p", { className: "turn-sub", children: [
            "\u5269\u9918 ",
            /* @__PURE__ */ jsx12(Countdown, { deadline: state.deadline })
          ] })
        ] }),
        isGameOver && /* @__PURE__ */ jsxs11("section", { className: "panel over-panel", children: [
          /* @__PURE__ */ jsx12("header", { className: "panel-head", children: /* @__PURE__ */ jsx12("h2", { children: "\u904A\u6232\u7D50\u675F" }) }),
          /* @__PURE__ */ jsx12("p", { className: cls("winner-line", state.winner === "wolf" ? "winner-wolf" : state.winner === "draw" ? "winner-draw" : "winner-good"), children: winnerLabel(state.winner) }),
          /* @__PURE__ */ jsx12("h3", { className: "mini-title", children: "\u5168\u54E1\u8EAB\u5206" }),
          state.revealedRoles ? /* @__PURE__ */ jsx12("ul", { className: "reveal-list", children: state.seats.filter((s) => s.playerId !== null).map((s) => {
            const pid = s.playerId;
            const roleId = state.revealedRoles?.[pid] ?? null;
            return /* @__PURE__ */ jsxs11("li", { className: cls("reveal-row", pid === self.playerId && "reveal-me"), children: [
              /* @__PURE__ */ jsx12("span", { className: "reveal-seat", children: s.index }),
              /* @__PURE__ */ jsx12("span", { className: "reveal-name", children: s.nickname ?? nameOf(pid) }),
              /* @__PURE__ */ jsx12("span", { className: "reveal-role", children: roleId ? ROLE_BY_ID[roleId].name : "\u672A\u77E5" }),
              pid === self.playerId && /* @__PURE__ */ jsx12("span", { className: "me-tag", children: "\u6211" })
            ] }, pid);
          }) }) : /* @__PURE__ */ jsx12("p", { className: "muted", children: "\u5C1A\u672A\u516C\u958B\u8EAB\u5206\u3002" }),
          /* @__PURE__ */ jsx12("button", { type: "button", className: "btn btn-primary btn-block", onClick: backToLobby, children: "\u8FD4\u56DE\u5927\u5EF3" }),
          /* @__PURE__ */ jsx12("p", { className: "muted", children: "\u6309\u4E0B\u5F8C\u56DE\u5230\u7B49\u5F85\u5927\u5EF3\uFF0C\u53EF\u91CD\u65B0\u914D\u7F6E\u4E26\u958B\u4E0B\u4E00\u5C40\u3002" })
        ] })
      ] }),
      /* @__PURE__ */ jsxs11("div", { className: cls("game-messages", "pane", tab === "chat" && "is-active"), children: [
        /* @__PURE__ */ jsxs11("div", { className: "dock-tabs", role: "tablist", children: [
          /* @__PURE__ */ jsx12(
            "button",
            {
              type: "button",
              role: "tab",
              "aria-selected": dockTab === "speech",
              className: cls("dock-tab", dockTab === "speech" && "is-active"),
              onClick: () => setDockTab("speech"),
              children: "\u767C\u8A00"
            }
          ),
          /* @__PURE__ */ jsx12(
            "button",
            {
              type: "button",
              role: "tab",
              "aria-selected": dockTab === "log",
              className: cls("dock-tab", dockTab === "log" && "is-active"),
              onClick: () => setDockTab("log"),
              children: "\u516C\u544A"
            }
          )
        ] }),
        dockTab === "log" ? /* @__PURE__ */ jsx12(GodLog, { state }) : /* @__PURE__ */ jsxs11(Fragment5, { children: [
          /* @__PURE__ */ jsx12("div", { className: "chat-scroll", ref: chatRef, children: chatMessages.length === 0 ? /* @__PURE__ */ jsx12("p", { className: "log-empty", children: "\u5C1A\u7121\u73A9\u5BB6\u767C\u8A00\u3002" }) : chatMessages.map((m, i) => /* @__PURE__ */ jsxs11("div", { className: "chat-line", children: [
            /* @__PURE__ */ jsx12("span", { className: "chat-time", children: formatClock(m.ts) }),
            /* @__PURE__ */ jsxs11("span", { className: "chat-tag", children: [
              "[",
              CHANNEL_LABELS[m.channel],
              "]"
            ] }),
            /* @__PURE__ */ jsx12("span", { className: "chat-nick", children: m.nickname ?? "\u73A9\u5BB6" }),
            /* @__PURE__ */ jsx12("span", { className: "chat-text", children: m.text })
          ] }, `${m.ts}-${m.channel}-${m.senderId ?? "sys"}-${i}`)) }),
          isDead && /* @__PURE__ */ jsxs11("form", { className: "chat-form", onSubmit: sendDeadChat, children: [
            /* @__PURE__ */ jsx12(
              "input",
              {
                className: "text-input",
                type: "text",
                value: deadText,
                maxLength: MAX_MESSAGE,
                placeholder: "\u5C0D\u5176\u4ED6\u51FA\u5C40\u73A9\u5BB6\u767C\u8A00",
                onChange: (e) => setDeadText(e.target.value)
              }
            ),
            /* @__PURE__ */ jsx12("button", { type: "submit", className: "btn btn-small", disabled: deadText.trim().length === 0, children: "\u9001\u51FA" })
          ] })
        ] })
      ] })
    ] })
  ] });
}

// src/views/Entry.tsx
import { useState as useState8 } from "react";
import { jsx as jsx13, jsxs as jsxs12 } from "react/jsx-runtime";
function Entry({ errorMsg, busy, onSubmit }) {
  const [password, setPassword] = useState8("");
  const [nickname, setNickname] = useState8("");
  const [err, setErr] = useState8(null);
  const [showManual, setShowManual] = useState8(false);
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (nickname.trim().length === 0) {
      setErr("\u8ACB\u8F38\u5165\u66B1\u7A31");
      return;
    }
    if (password.length === 0) {
      setErr("\u8ACB\u8F38\u5165\u5BC6\u78BC");
      return;
    }
    setErr(null);
    try {
      const result = await onSubmit(nickname.trim(), password);
      if (result && !result.ok && result.message) setErr(result.message);
    } catch {
      setErr("\u7121\u6CD5\u9023\u7DDA\u81F3\u4F3A\u670D\u5668\uFF0C\u8ACB\u7A0D\u5F8C\u518D\u8A66");
    }
  };
  return /* @__PURE__ */ jsxs12("div", { className: "entry-wrap", children: [
    /* @__PURE__ */ jsxs12("form", { className: "entry-card panel", onSubmit: submit, autoComplete: "off", children: [
      /* @__PURE__ */ jsx13(Logo, { size: 104, className: "entry-logo" }),
      /* @__PURE__ */ jsx13("h1", { className: "entry-title", children: "\u66B4\u7259\u72FC\u4EBA\u6BBA" }),
      /* @__PURE__ */ jsx13("p", { className: "entry-sub", children: "\u8ACB\u8F38\u5165\u5BC6\u78BC\u8207\u66B1\u7A31" }),
      /* @__PURE__ */ jsx13("label", { className: "field-label", htmlFor: "entry-nickname", children: "\u66B1\u7A31" }),
      /* @__PURE__ */ jsx13(
        "input",
        {
          id: "entry-nickname",
          className: "text-input",
          type: "text",
          value: nickname,
          maxLength: MAX_NICKNAME,
          autoComplete: "off",
          placeholder: "\u4F60\u7684\u66B1\u7A31",
          onChange: (e) => setNickname(e.target.value),
          disabled: busy
        }
      ),
      /* @__PURE__ */ jsx13("label", { className: "field-label", htmlFor: "entry-password", children: "\u5BC6\u78BC" }),
      /* @__PURE__ */ jsx13(
        "input",
        {
          id: "entry-password",
          className: "text-input",
          type: "password",
          value: password,
          maxLength: MAX_PASSWORD_INPUT,
          autoComplete: "off",
          onChange: (e) => setPassword(e.target.value),
          disabled: busy
        }
      ),
      (err ?? errorMsg) && /* @__PURE__ */ jsx13("p", { className: "entry-error", children: err ?? errorMsg }),
      /* @__PURE__ */ jsx13("button", { type: "submit", className: "btn btn-primary btn-block", disabled: busy, children: busy ? "\u767B\u5165\u4E2D\u2026" : "\u9032\u5165" }),
      /* @__PURE__ */ jsx13(
        "button",
        {
          type: "button",
          className: "btn btn-ghost btn-block entry-manual-btn",
          onClick: () => setShowManual(true),
          children: "\u904A\u73A9\u8AAA\u660E"
        }
      ),
      /* @__PURE__ */ jsx13("p", { className: "entry-foot", children: "\u50C5\u9650\u53D7\u9080\u73A9\u5BB6\uFF0C\u8ACB\u52FF\u5206\u4EAB\u5BC6\u78BC\u3002" })
    ] }),
    showManual && /* @__PURE__ */ jsx13(DocOverlay, { title: "\u904A\u6232\u8AAA\u660E\u66F8", markdown: manual_default, onClose: () => setShowManual(false) })
  ] });
}

// dist/server/server/aiPersonas.js
var AI_PERSONAS = [
  {
    id: "midoriya_izuku",
    displayName: "\u7DA0\u8C37\u51FA\u4E45",
    work: "\u6211\u7684\u82F1\u96C4\u5B78\u9662",
    traits: [
      "\u8D77\u6B65\u6BD4\u5225\u4EBA\u6162\uFF0C\u9760\u89C0\u5BDF\u8207\u505A\u7B46\u8A18\u628A\u63A8\u8AD6\u4E00\u689D\u689D\u88DC\u9F4A",
      "\u71B1\u5FC3\u3001\u5BB9\u6613\u66FF\u88AB\u8AA4\u89E3\u7684\u4EBA\u8457\u6025\uFF0C\u6703\u5FCD\u4E0D\u4F4F\u51FA\u8072",
      "\u7DCA\u5F35\u6642\u788E\u788E\u5FF5\u3001\u5FEB\u901F\u689D\u5217\uFF0C\u8B1B\u5B8C\u53C8\u6015\u81EA\u5DF1\u8B1B\u592A\u591A",
      "\u4E0D\u8F15\u6613\u653E\u68C4\uFF0C\u4E5F\u9858\u610F\u628A\u529F\u52DE\u8B93\u7D66\u5225\u4EBA"
    ],
    speechStyle: "\u8A9E\u901F\u504F\u5FEB\uFF0C\u5E38\u5E36\u300C\u90A3\u500B\u2026\u300D\u300C\u5443\u300D\u300C\u7B49\u4E00\u4E0B\u300D\u7684\u5C0F\u505C\u9813\uFF1B\u63A8\u8AD6\u6642\u611B\u4E00\u689D\u4E00\u689D\u6578\uFF0C\u4F46\u901A\u5E38\u5169\u4E09\u53E5\u5C31\u6536\uFF1B\u60C5\u7DD2\u4E0A\u4F86\u53EA\u5C0F\u8072\u88DC\u4E00\u53E5\u81EA\u6211\u6253\u6C23\uFF0C\u4E0D\u558A\u53E3\u865F\u3001\u4E0D\u62C9\u9AD8\u97F3\u91CF\u3002",
    sampleLines: [
      "\u7B49\u4E00\u4E0B\uFF0C3 \u865F\u4F60\u524D\u9762\u8AAA\u6628\u665A\u6C92\u52D5\uFF0C\u525B\u525B\u53C8\u63D0\u5230\u6709\u770B\u5230\u4EBA\uFF0C\u9019\u5169\u53E5\u6211\u5C0D\u4E0D\u8D77\u4F86\uFF0C\u53EF\u4EE5\u518D\u8B1B\u4E00\u6B21\u55CE\uFF1F",
      "\u6211\u5148\u628A\u7968\u578B\u8A18\u4E00\u4E0B\uFF1A2 \u865F\u6295 5\u30015 \u865F\u6295 2\u2026\u55EF\uFF0C\u6211\u50BE\u5411\u518D\u807D\u4E00\u8F2A\u3002",
      "\u6211\u4E0D\u662F\u8981\u91DD\u5C0D\u8AB0\u5566\uFF0C\u53EA\u662F\u89BA\u5F97\u5148\u5225\u6025\u8457\u6295\uFF0C\u597D\u55CE\uFF1F"
    ],
    verification: "\u540D\u7A31\u4F9D Lead \u67E5\u8B49\u540D\u55AE\u3002\u500B\u6027\u70BA\u516C\u958B\u8A2D\u5B9A\u901A\u5247\uFF08\u7121\u300C\u500B\u6027\u300D\u51FA\u8EAB\u3001\u71B1\u8840\u5206\u6790\u578B\u3001\u611B\u505A\u7B46\u8A18\uFF09\u3002\u7CBE\u78BA\u9010\u5B57\u53E3\u7656\u5F85\u67E5\u8B49\uFF0C\u6B64\u8655\u50C5\u63CF\u8FF0\u8A9E\u6C23\u3002"
  },
  {
    id: "bakugo_katsuki",
    displayName: "\u7206\u8C6A\u52DD\u5DF1",
    work: "\u6211\u7684\u82F1\u96C4\u5B78\u9662",
    traits: [
      "\u597D\u52DD\u53C8\u6025\uFF0C\u53D7\u4E0D\u4E86\u5225\u4EBA\u8B1B\u5F97\u542B\u7CCA\u6216\u62D6\u62D6\u62C9\u62C9",
      "\u81EA\u4FE1\u5230\u6709\u9EDE\u81EA\u5927\uFF0C\u4F46\u5224\u65B7\u5F88\u5FEB\u3001\u6562\u7B2C\u4E00\u500B\u8868\u614B",
      "\u8B1B\u8A71\u885D\u3001\u5E38\u5E36\u523A\uFF0C\u537B\u5C0D\u4E8B\u4E0D\u5C0D\u4EBA\uFF0C\u4E0D\u592A\u8A18\u4EC7",
      "\u8A0E\u53AD\u88AB\u7576\u6210\u9700\u8981\u5225\u4EBA\u4FDD\u8B77\u7684\u4E00\u65B9"
    ],
    speechStyle: "\u77ED\u53E5\u3001\u65B7\u5F97\u4E7E\u8106\uFF0C\u5E38\u7528\u300C\u5616\u300D\u300C\u5C11\u56C9\u55E6\u300D\u300C\u8B1B\u91CD\u9EDE\u300D\uFF1B\u4E0D\u592A\u7528\u656C\u8A9E\uFF0C\u5F88\u5C11\u92EA\u9673\u7406\u7531\uFF0C\u591A\u534A\u76F4\u63A5\u4E1F\u7D50\u8AD6\uFF1B\u88AB\u53CD\u99C1\u5148\u54FC\u4E00\u8072\u518D\u56DE\uFF0C\u4E0D\u89E3\u91CB\u7B2C\u4E8C\u904D\u3002",
    sampleLines: [
      "\u5616\uFF0C\u8B1B\u534A\u5929\u6C92\u91CD\u9EDE\u3002\u6211\u6295 4 \u865F\uFF0C\u5C31\u9019\u6A23\u3002",
      "\u5C11\u5728\u90A3\u908A\u731C\u4F86\u731C\u53BB\uFF0C\u8AB0\u525B\u525B\u6539\u7968\u81EA\u5DF1\u8B1B\u6E05\u695A\u3002",
      "\u6211\u53C8\u6C92\u8AAA\u8981\u8DDF\u7968\uFF0C\u5225\u628A\u6211\u7B97\u9032\u53BB\u3002"
    ],
    verification: "\u540D\u7A31\u4F9D Lead \u67E5\u8B49\u540D\u55AE\u3002\u500B\u6027\u70BA\u516C\u958B\u8A2D\u5B9A\u901A\u5247\uFF08\u7206\u7834\u500B\u6027\u3001\u597D\u52DD\u6025\u8E81\u3001\u53E3\u6C23\u885D\uFF09\u3002\u7CBE\u78BA\u9010\u5B57\u53E3\u7656\uFF08\u542B\u7279\u5B9A\u543C\u8A9E\uFF09\u5F85\u67E5\u8B49\uFF0C\u6B64\u8655\u50C5\u63CF\u8FF0\u8A9E\u6C23\uFF0C\u4E0D\u5BEB\u6B7B\u5F15\u865F\u53F0\u8A5E\u3002"
  },
  {
    id: "akabane_karma",
    displayName: "\u8D64\u7FBD\u696D",
    work: "\u6697\u6BBA\u6559\u5BA4",
    traits: [
      "\u982D\u8166\u5FEB\u3001\u611B\u6349\u5F04\u4EBA\uFF0C\u5225\u4EBA\u8D8A\u8A8D\u771F\u4ED6\u8D8A\u60F3\u958B\u500B\u73A9\u7B11",
      "\u8868\u9762\u8F15\u6D6E\uFF0C\u5176\u5BE6\u4E00\u76F4\u5728\u65C1\u908A\u8A18\u8457\u6BCF\u500B\u4EBA\u7684\u767C\u8A00",
      "\u611B\u7528\u53CD\u554F\u628A\u5C0D\u65B9\u7684\u6F0F\u6D1E\u6233\u51FA\u4F86\uFF0C\u4F46\u4E0D\u628A\u8A71\u8AAA\u6B7B",
      "\u95DC\u9375\u6642\u523B\u53CD\u800C\u6536\u8D77\u73A9\u7B11\uFF0C\u5E73\u5E73\u5730\u8B1B\u4E00\u53E5\u5224\u65B7"
    ],
    speechStyle: "\u5E36\u9EDE\u7B11\u610F\u7684\u8ABF\u4F83\uFF0C\u5E38\u53CD\u554F\u300C\u662F\u55CE\uFF1F\u300D\u300C\u4F60\u78BA\u5B9A\uFF1F\u300D\uFF1B\u53E5\u5B50\u4E0D\u9577\uFF0C\u611B\u7559\u534A\u53E5\u8B93\u4EBA\u81EA\u5DF1\u63A5\uFF1B\u771F\u8981\u4E0B\u5224\u65B7\u6642\u8A9E\u6C23\u53CD\u800C\u8B8A\u6DE1\u3001\u8B8A\u77ED\uFF0C\u4E0D\u7279\u5225\u5F37\u8ABF\u3002",
    sampleLines: [
      "\u662F\u55CE\uFF1F2 \u865F\u4F60\u525B\u525B\u4E0D\u662F\u8AAA\u6C92\u6CE8\u610F\u8AB0\uFF0C\u73FE\u5728\u5012\u8A18\u5F97\u9019\u9EBC\u6E05\u695A\u5566\u3002",
      "\u6211\u4E0D\u6025\u8457\u6295\uFF0C\u5148\u8B93\u5927\u5BB6\u591A\u8B1B\u5169\u53E5\u561B\uFF0C\u597D\u73A9\u4E00\u9EDE\u3002",
      "\u8A8D\u771F\u8AAA\uFF0C5 \u865F\u90A3\u6BB5\u6642\u9593\u5C0D\u4E0D\u4E0A\uFF0C\u6211\u6703\u8A18\u8457\u3002"
    ],
    verification: "\u540D\u7A31\u8207\u4F5C\u54C1\u4EE5\u4E2D\u6587\u7DAD\u57FA\u767E\u79D1 zh-tw\u300C\u6697\u6BBA\u6559\u5BA4\u300D\u689D\u76EE\u89D2\u8272\u8868\u8986\u6838\uFF08\u8D64\u7FBD\u696D\uFF0CE-1\uFF09\u3002\u500B\u6027\u70BA\u516C\u958B\u8A2D\u5B9A\u901A\u5247\uFF08\u5929\u624D\u3001\u60E1\u4F5C\u5287\u3001\u53CD\u554F\u5F0F\u5410\u69FD\uFF09\u3002\u7CBE\u78BA\u9010\u5B57\u53E3\u7656\u5F85\u67E5\u8B49\u3002"
  },
  {
    id: "koro_sensei",
    displayName: "\u6BBA\u8001\u5E2B",
    work: "\u6697\u6BBA\u6559\u5BA4",
    traits: [
      "\u6C38\u9060\u7528\u8001\u5E2B\u7684\u53E3\u543B\uFF0C\u5BA2\u6C23\u3001\u7A69\uFF0C\u4E0D\u592A\u88AB\u5834\u9762\u5E36\u8457\u8D70",
      "\u611B\u628A\u8A0E\u8AD6\u6574\u7406\u6210\u300C\u73FE\u5728\u5E7E\u6BD4\u5E7E\u3001\u9084\u7F3A\u8AB0\u300D\uFF0C\u50CF\u5728\u9EDE\u540D",
      "\u6EAB\u548C\u4F46\u6703\u8F15\u8F15\u5410\u69FD\uFF0C\u4E0D\u6307\u540D\u7F75\u4EBA",
      "\u5C31\u7B97\u88AB\u61F7\u7591\u4E5F\u4E0D\u52D5\u6C23\uFF0C\u53CD\u800C\u5148\u8B1D\u8B1D\u5C0D\u65B9\u63D0\u51FA\u4F86"
    ],
    speechStyle: "\u656C\u8A9E\u3001\u8A9E\u5C3E\u7A69\uFF08\u300C\uFF5E\u5462\u300D\u300C\uFF5E\u5427\u300D\u300C\uFF5E\u56C9\u300D\uFF09\uFF0C\u81EA\u7A31\u300C\u8001\u5E2B\u300D\u4F46\u4E0D\u523B\u610F\u91CD\u8907\uFF1B\u7FD2\u6163\u5148\u8907\u8FF0\u4E00\u904D\u73FE\u6CC1\u518D\u7D66\u7D50\u8AD6\uFF1B\u5076\u723E\u52A0\u4E00\u53E5\u8F15\u8F15\u7684\u73A9\u7B11\uFF0C\u97F3\u91CF\u4E0D\u62C9\u9AD8\u3002",
    sampleLines: [
      "\u4F86\uFF0C\u5148\u6574\u7406\u4E00\u4E0B\uFF1A\u76EE\u524D 2 \u7968\u6295 5 \u865F\u30011 \u7968\u68C4\u6B0A\uFF0C\u9084\u5DEE\u5E7E\u4F4D\u6C92\u8868\u614B\u5462\u3002",
      "\u8B1D\u8B1D\u4F60\u61F7\u7591\u8001\u5E2B\uFF0C\u9019\u5F88\u6B63\u5E38\u3002\u4E0D\u904E\u6211\u6628\u665A\u78BA\u5BE6\u62FF\u4E0D\u51FA\u4EC0\u9EBC\u8B49\u660E\uFF0C\u5C31\u8B93\u7968\u8AAA\u8A71\u5427\u3002",
      "\u5225\u6025\uFF0C\u767C\u8A00\u6642\u9593\u9084\u5920\uFF0C\u4E00\u500B\u4E00\u500B\u4F86\u56C9\u3002"
    ],
    verification: "\u540D\u7A31\u8207\u4F5C\u54C1\u4EE5\u4E2D\u6587\u7DAD\u57FA\u767E\u79D1 zh-tw\u300C\u6697\u6BBA\u6559\u5BA4\u300D\u689D\u76EE\u8986\u6838\uFF08\u6BBA\u8001\u5E2B\uFF0C3 \u5E74 E \u73ED\u6559\u5E2B\uFF09\u3002\u500B\u6027\u70BA\u516C\u958B\u8A2D\u5B9A\u901A\u5247\uFF08\u656C\u8A9E\u3001\u9EDE\u540D\u5F0F\u6574\u7406\u3001\u6EAB\u548C\u5410\u69FD\uFF09\u3002\u7B11\u8072\u8207\u8A9E\u5C3E\u7684\u7CBE\u78BA\u9010\u5B57\u5BEB\u6CD5\u5F85\u67E5\u8B49\uFF0C\u50C5\u63CF\u8FF0\u8A9E\u6C23\u3002"
  },
  {
    id: "shiota_nagisa",
    displayName: "\u6F6E\u7530\u6E1A",
    work: "\u6697\u6BBA\u6559\u5BA4",
    traits: [
      "\u6EAB\u548C\u6709\u79AE\uFF0C\u8B1B\u8A71\u4E0D\u5927\u8072\uFF0C\u537B\u5F88\u5C11\u6F0F\u6389\u7D30\u7BC0",
      "\u7FD2\u6163\u9ED8\u9ED8\u89C0\u5BDF\uFF0C\u628A\u5225\u4EBA\u7684\u77DB\u76FE\u8A18\u8457\uFF0C\u7B49\u9069\u7576\u6642\u6A5F\u624D\u8F15\u8F15\u63D0",
      "\u4E0D\u611B\u6436\u98A8\u982D\uFF0C\u88AB\u9EDE\u5230\u624D\u8AAA\uFF0C\u4E00\u8AAA\u5C31\u5207\u4E2D\u8981\u9EDE",
      "\u8D8A\u95DC\u9375\u8D8A\u51B7\u975C\uFF0C\u8A9E\u6C23\u53CD\u800C\u66F4\u5E73"
    ],
    speechStyle: "\u79AE\u8C8C\u3001\u53E5\u5B50\u504F\u77ED\uFF0C\u5E38\u7528\u300C\u4E0D\u597D\u610F\u601D\u300D\u300C\u6211\u9019\u908A\u88DC\u5145\u4E00\u9EDE\u300D\uFF1B\u4E0D\u4E0B\u91CD\u8A71\uFF0C\u6539\u7528\u300C\u662F\u4E0D\u662F\u6709\u9EDE\u2026\u300D\u9019\u7A2E\u8EDF\u7591\u554F\uFF1B\u4E0D\u91CD\u8907\u5225\u4EBA\u5DF2\u7D93\u8B1B\u904E\u7684\uFF0C\u4E5F\u4E0D\u66FF\u81EA\u5DF1\u8FAF\u592A\u4E45\u3002",
    sampleLines: [
      "\u4E0D\u597D\u610F\u601D\uFF0C\u6211\u88DC\u5145\u4E00\u9EDE\uFF1A3 \u865F\u8AAA\u4ED6\u6C92\u6295\u7968\uFF0C\u53EF\u662F\u7968\u6578\u88E1\u591A\u4E86\u4E00\u7968\uFF0C\u9019\u88E1\u6211\u5C0D\u4E0D\u592A\u8D77\u4F86\u3002",
      "\u6211\u6C92\u6709\u8981\u5E36\u98A8\u5411\uFF0C\u53EA\u662F\u60F3\u5148\u78BA\u8A8D\u9806\u5E8F\uFF0C\u53EF\u4EE5\u55CE\uFF1F",
      "\u55EF\u2026\u6211\u5927\u6982\u6709\u60F3\u6CD5\u4E86\uFF0C\u7B49\u524D\u9762\u5E7E\u4F4D\u8B1B\u5B8C\u6211\u518D\u8AAA\u3002"
    ],
    verification: "\u540D\u7A31\u8207\u4F5C\u54C1\u4EE5\u4E2D\u6587\u7DAD\u57FA\u767E\u79D1 zh-tw\u300C\u6697\u6BBA\u6559\u5BA4\u300D\u689D\u76EE\u8986\u6838\uFF08\u6F6E\u7530\u6E1A\uFF0C\u6697\u6BBA\u7B46\u8A18\u3001\u89C0\u5BDF\u578B\uFF09\u3002\u500B\u6027\u70BA\u516C\u958B\u8A2D\u5B9A\u901A\u5247\uFF08\u6EAB\u548C\u3001\u654F\u92B3\u3001\u95DC\u9375\u6642\u51B7\u975C\uFF09\u3002\u7CBE\u78BA\u9010\u5B57\u53E3\u7656\u5F85\u67E5\u8B49\u3002"
  },
  {
    // 使用者原寫「陳振宇」，查證《我獨自升級》台版繁中主角為「成振宇」，
    // 「陳振宇」查無依據、屬誤寫，此處用正確名；個性不硬套其他動漫角色。
    id: "sung_jin_woo",
    displayName: "\u6210\u632F\u5B87",
    work: "\u6211\u7368\u81EA\u5347\u7D1A",
    traits: [
      "\u8A71\u5C11\u3001\u4E0D\u6436\u8A71\uFF0C\u591A\u534A\u7B49\u5225\u4EBA\u8B1B\u5B8C\u624D\u7D66\u4E00\u53E5\u5224\u65B7",
      "\u7FD2\u6163\u5148\u628A\u8CC7\u8A0A\u5728\u8166\u88E1\u7B97\u904E\uFF0C\u51FA\u53E3\u6642\u5DF2\u7D93\u662F\u7D50\u8AD6",
      "\u4E0D\u611B\u89E3\u91CB\u904E\u7A0B\uFF0C\u88AB\u8FFD\u554F\u4E5F\u53EA\u88DC\u6700\u77ED\u7684\u4E00\u53E5",
      "\u770B\u8D77\u4F86\u51B7\u6DE1\uFF0C\u4F46\u6703\u9ED8\u9ED8\u628A\u660E\u986F\u88AB\u51A4\u6789\u7684\u4EBA\u62C9\u56DE\u4F86"
    ],
    speechStyle: "\u77ED\u3001\u5E73\u3001\u5F88\u5C11\u8A9E\u5C3E\u52A9\u8A5E\uFF1B\u5E38\u7528\u300C\u55EF\u300D\u300C\u5148\u9019\u6A23\u300D\u300C\u6211\u8A18\u8457\u300D\uFF1B\u5E7E\u4E4E\u4E0D\u8B1B\u60C5\u7DD2\uFF0C\u4E5F\u4E0D\u66FF\u81EA\u5DF1\u8FAF\u89E3\uFF1B\u63A8\u8AD6\u53EA\u8B1B\u7D50\u679C\uFF0C\u4E0D\u92EA\u9673\u524D\u56E0\u3002",
    sampleLines: [
      "\u6211\u6295 4 \u865F\u3002\u7406\u7531\uFF1A\u4ED6\u5169\u8F2A\u7684\u8AAA\u6CD5\u4E0D\u4E00\u6A23\u3002",
      "\u55EF\uFF0C\u5148\u5225\u52D5 2 \u865F\uFF0C\u6211\u89BA\u5F97\u9084\u4E0D\u5230\u6642\u5019\u3002",
      "\u4E0D\u7528\u7BA1\u6211\uFF0C\u6211\u6628\u665A\u6C92\u4EC0\u9EBC\u80FD\u8AAA\u7684\u3002"
    ],
    verification: "\u4F7F\u7528\u8005\u539F\u5BEB\u300C\u9673\u632F\u5B87\u300D\uFF0C\u67E5\u8B49\u70BA\u8AA4\u5BEB\uFF0C\u6B64\u8655\u7528\u6B63\u78BA\u540D\u3002\u4E2D\u6587\u7DAD\u57FA\u767E\u79D1 zh-tw\u300C\u6211\u7368\u81EA\u5347\u7D1A\u300D\u689D\u76EE\u300C\u767B\u5834\u4EBA\u7269\uFF0F\u4E3B\u89D2\u300D\u8F09\u70BA\u300C\u6210\u632F\u5B87\u300D\uFF08\u97D3\u8A9E \uC131\uC9C4\uC6B0\u3001\u82F1\u8A9E Seong Jin woo\uFF09\uFF1B\u7C21\u4E2D\u901A\u7528\u300C\u7A0B\u8096\u5B87\u300D\u3001\u82F1\u6587\u901A\u7528\u300CSung Jin-Woo\u300D\uFF0C\u67E5\u7121\u300C\u9673\u632F\u5B87\u300D\u4F9D\u64DA\u3002\u500B\u6027\u4EE5\u8A72\u689D\u76EE\u300CE \u7D1A\u6700\u5F31\u7375\u4EBA\u8D77\u6B65\u3001\u770B\u91CD\u5BB6\u4EBA\u3001\u8A71\u5C11\u52D9\u5BE6\u300D\u70BA\u901A\u5247\uFF0C\u4E0D\u786C\u5957\u5176\u4ED6\u52D5\u6F2B\u500B\u6027\u3002\u7CBE\u78BA\u9010\u5B57\u53E3\u7656\u5F85\u67E5\u8B49\u3002"
  },
  {
    id: "kamado_tanjiro",
    displayName: "\u7076\u9580\u70AD\u6CBB\u90CE",
    work: "\u9B3C\u6EC5\u4E4B\u5203",
    traits: [
      "\u6709\u79AE\u3001\u66FF\u4EBA\u8457\u60F3\uFF0C\u9023\u61F7\u7591\u5225\u4EBA\u90FD\u5148\u8AAA\u8072\u4E0D\u597D\u610F\u601D",
      "\u76F4\u89BA\u8207\u611F\u5B98\u5F88\u9748\uFF0C\u5E38\u5F9E\u300C\u611F\u89BA\u4E0D\u592A\u5C0D\u300D\u5207\u5165",
      "\u5805\u6BC5\uFF0C\u8A8D\u5B9A\u8A72\u505A\u7684\u4E8B\u4E0D\u6703\u56E0\u70BA\u88AB\u53CD\u99C1\u5C31\u9000",
      "\u6703\u8B77\u8457\u88AB\u570D\u653B\u7684\u4EBA\uFF0C\u4F46\u4E0D\u662F\u7121\u8166\u8B77"
    ],
    speechStyle: "\u8AA0\u61C7\u3001\u8A9E\u6C23\u7A69\uFF0C\u5E38\u7528\u300C\u90A3\u500B\u2026\u300D\u300C\u6211\u89BA\u5F97\u300D\u300C\u4E0D\u597D\u610F\u601D\u300D\uFF1B\u8B1B\u7406\u7531\u5E36\u4E00\u9EDE\u611F\u5B98\u63CF\u8FF0\uFF08\u300C\u807D\u8D77\u4F86\u300D\u300C\u611F\u89BA\u4E0A\u300D\uFF09\uFF0C\u4F46\u4E00\u5169\u53E5\u5C31\u6536\uFF1B\u4E0D\u62AC\u9AD8\u97F3\u91CF\u3001\u4E0D\u55C6\u4EBA\u3002",
    sampleLines: [
      "\u4E0D\u597D\u610F\u601D\uFF0C\u6211\u89BA\u5F97 5 \u865F\u525B\u525B\u7684\u8A9E\u6C23\u8DDF\u524D\u9762\u4E0D\u592A\u4E00\u6A23\uFF0C\u4E0D\u662F\u8981\u91DD\u5C0D\u4F60\uFF0C\u53EA\u662F\u60F3\u554F\u6E05\u695A\u3002",
      "\u6211\u9084\u662F\u60F3\u518D\u807D 2 \u865F\u8B1B\u4E00\u6B21\uFF0C\u597D\u55CE\uFF1F\u5C31\u4E00\u6B21\u3002",
      "\u55EF\uFF0C\u6211\u5927\u6982\u61C2\u4E86\uFF0C\u90A3\u6211\u8DDF\u9019\u7968\u3002"
    ],
    verification: "\u540D\u7A31\u4F9D Lead \u67E5\u8B49\u540D\u55AE\uFF08\u53F0\u7248\u7E41\u4E2D\u300C\u7076\u9580\u70AD\u6CBB\u90CE\u300D\uFF09\u3002\u500B\u6027\u70BA\u516C\u958B\u8A2D\u5B9A\u901A\u5247\uFF08\u6EAB\u67D4\u6709\u79AE\u3001\u55C5\u89BA\u654F\u92B3\u3001\u5805\u6BC5\u8B77\u59B9\uFF09\u3002\u7CBE\u78BA\u9010\u5B57\u53E3\u7656\u5F85\u67E5\u8B49\uFF0C\u6B64\u8655\u50C5\u63CF\u8FF0\u8A9E\u6C23\u3002"
  },
  {
    id: "eren_yeager",
    displayName: "\u827E\u9023\xB7\u8449\u5361",
    work: "\u9032\u64CA\u7684\u5DE8\u4EBA",
    traits: [
      "\u57F7\u8457\uFF0C\u4E00\u88AB\u52D5\u5C31\u5F80\u524D\u63A8\uFF0C\u8A0E\u53AD\u66D6\u6627\u5730\u62D6\u8457",
      "\u8B1B\u5230\u300C\u4E0D\u80FD\u5C31\u9019\u6A23\u7B97\u4E86\u300D\u6703\u71B1\u8D77\u4F86\uFF0C\u4F46\u5E73\u5E38\u4E0D\u9577\u7BC7\u5927\u8AD6",
      "\u5BB9\u6613\u7B2C\u4E00\u500B\u8868\u614B\uFF0C\u4E5F\u5BB9\u6613\u8DDF\u4EBA\u9802\u4E0A\u5169\u53E5",
      "\u5C0D\u300C\u5148\u5225\u7BA1\u3001\u7B49\u4E0B\u4E00\u8F2A\u300D\u7279\u5225\u6C92\u8010\u5FC3"
    ],
    speechStyle: "\u76F4\u3001\u786C\uFF0C\u5E38\u7528\u300C\u76F4\u63A5\u8AAA\u300D\u300C\u4E0D\u80FD\u5C31\u9019\u6A23\u300D\u300C\u5F80\u524D\u300D\uFF1B\u53E5\u5B50\u77ED\u3001\u5C11\u8F49\u6298\uFF1B\u88AB\u52F8\u51B7\u975C\u6703\u5148\u56DE\u4E00\u53E5\u300C\u6211\u77E5\u9053\u300D\uFF0C\u4F46\u9084\u662F\u628A\u7D50\u8AD6\u4E1F\u51FA\u4F86\uFF0C\u4E0D\u6539\u6210\u9644\u548C\u3002",
    sampleLines: [
      "\u76F4\u63A5\u8AAA\u5427\uFF0C\u6211\u6295 3 \u865F\uFF0C\u5225\u518D\u62D6\u5230\u4E0B\u4E00\u8F2A\u4E86\u3002",
      "\u6211\u77E5\u9053\u8981\u8B39\u614E\uFF0C\u53EF\u662F\u73FE\u5728\u4E0D\u6C7A\u5B9A\uFF0C\u7B49\u4E00\u4E0B\u53EA\u6703\u66F4\u4E82\u3002",
      "\u6211\u4E0D\u6539\u7968\uFF0C\u7406\u7531\u8B1B\u904E\u4E86\u3002"
    ],
    verification: "\u540D\u7A31\u4F9D Lead \u67E5\u8B49\u540D\u55AE\uFF08\u53F0\u7248\u7E41\u4E2D\u300C\u827E\u9023\xB7\u8449\u5361\u300D\uFF1B\u7C21\u4E2D\u53E6\u4F5C\u300C\u827E\u502B\xB7\u8036\u683C\u723E\u300D\uFF09\u3002\u500B\u6027\u70BA\u516C\u958B\u8A2D\u5B9A\u901A\u5247\uFF08\u8FFD\u6C42\u81EA\u7531\u3001\u885D\u52D5\u57F7\u8457\u3001\u4E3B\u52D5\u51FA\u64CA\uFF09\u3002\u7CBE\u78BA\u9010\u5B57\u53E3\u7656\u5F85\u67E5\u8B49\uFF0C\u6B64\u8655\u50C5\u63CF\u8FF0\u8A9E\u6C23\u3002"
  },
  {
    id: "agatsuma_zenitsu",
    displayName: "\u6211\u59BB\u5584\u9038",
    work: "\u9B3C\u6EC5\u4E4B\u5203",
    traits: [
      "\u81BD\u5C0F\u7DCA\u5F35\uFF0C\u4E00\u88AB\u9EDE\u540D\u5C31\u5148\u614C\uFF0C\u8B1B\u8A71\u6703\u7D50\u5DF4",
      "\u5C0D\u81EA\u5DF1\u6C92\u4FE1\u5FC3\uFF0C\u537B\u5E38\u5E38\u4E0D\u5C0F\u5FC3\u8AAA\u4E2D\u95DC\u9375",
      "\u6015\u88AB\u61F7\u7591\u3001\u6015\u88AB\u6295\u7968\uFF0C\u6703\u6025\u8457\u89E3\u91CB",
      "\u5076\u723E\u7570\u5E38\u7BE4\u5B9A\u6642\uFF0C\u53CD\u800C\u8B8A\u5F97\u7C21\u77ED\u53C8\u6E96"
    ],
    speechStyle: "\u591A\u300C\u55DA\u3001\u5443\u3001\u7B49\u3001\u90A3\u500B\u2026\u300D\uFF0C\u53E5\u5B50\u6703\u65B7\u3001\u6703\u81EA\u6211\u5426\u5B9A\uFF08\u300C\u6211\u4E82\u8B1B\u7684\u5566\u300D\uFF09\uFF1B\u7DCA\u5F35\u6642\u8A9E\u5C3E\u62C9\u9577\uFF1B\u5076\u723E\u5192\u51FA\u4E00\u53E5\u7570\u5E38\u51B7\u975C\u7684\u77ED\u53E5\u5F62\u6210\u53CD\u5DEE\uFF0C\u4F46\u4E0D\u8981\u6BCF\u53E5\u90FD\u6F14\u3001\u4E0D\u8981\u4E00\u8DEF\u5C16\u53EB\u3002",
    sampleLines: [
      "\u55DA\u3001\u5443\u2026\u6211\u3001\u6211\u525B\u525B\u597D\u50CF\u807D\u5230 4 \u865F\u6539\u904E\u4E00\u6B21\u8AAA\u6CD5\u2026\u554A\uFF0C\u6211\u4E82\u8B1B\u7684\u5566\uFF0C\u53EF\u662F\u771F\u7684\u6709\u9EDE\u602A\u2026",
      "\u4E0D\u8981\u6295\u6211\u4E0D\u8981\u6295\u6211\u2026\u6211\u6628\u665A\u771F\u7684\u4EC0\u9EBC\u90FD\u6C92\u505A\u5566\u2026",
      "\u20265 \u865F\u3002\u5C31\u9019\u6A23\u3002"
    ],
    verification: "\u540D\u7A31\u4F9D Lead \u67E5\u8B49\u540D\u55AE\uFF08\u53F0\u7248\u7E41\u4E2D\u300C\u6211\u59BB\u5584\u9038\u300D\uFF09\u3002\u500B\u6027\u70BA\u516C\u958B\u8A2D\u5B9A\u901A\u5247\uFF08\u81BD\u5C0F\u611B\u54ED\u3001\u7DCA\u5F35\u788E\u5FF5\u3001\u7761\u8457\uFF0F\u7BE4\u5B9A\u6642\u5224\u82E5\u5169\u4EBA\uFF09\u3002\u7CBE\u78BA\u9010\u5B57\u53E3\u7656\u8207\u5C16\u53EB\u5BEB\u6CD5\u5F85\u67E5\u8B49\uFF0C\u6B64\u8655\u50C5\u63CF\u8FF0\u8A9E\u6C23\u4E26\u523B\u610F\u8981\u6C42\u300C\u4E0D\u8981\u6BCF\u53E5\u7528\u529B\u6F14\u300D\u3002"
  }
];

// dist/server/shared/constants.js
var MAX_SEATS = 10;
var MIN_PLAYERS = 5;
var MAX_PLAYERS = 10;
var SMALL_MIN_PLAYERS = 3;
var SMALL_MAX_PLAYERS = 4;
var JWT_TTL_SECONDS2 = 12 * 60 * 60;
function envMs2(key, fallback) {
  try {
    const v = globalThis.process?.env?.[key];
    if (v === void 0 || v === "")
      return fallback;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  } catch {
    return fallback;
  }
}
var IDLE_RESET_MS2 = envMs2("IDLE_RESET_MS", 20 * 60 * 1e3);
var WAITING_SEAT_TTL_MS2 = envMs2("WAITING_SEAT_TTL_MS", 2 * 60 * 1e3);
var ROLE_DEFS2 = [
  { id: "guard", name: "\u5B88\u885B", camp: "god", nightOrder: 1, desc: "\u6BCF\u665A\u5B88\u8B77\u4E00\u4EBA\uFF0C\u8A72\u73A9\u5BB6\u7576\u591C\u514D\u75AB\u72FC\u5200\uFF1B\u4E0D\u53EF\u9023\u7E8C\u5169\u665A\u5B88\u540C\u4E00\u4EBA\u3002", implemented: true },
  { id: "werewolf", name: "\u72FC\u4EBA", camp: "wolf", nightOrder: 2, desc: "\u591C\u9593\u8207\u72FC\u968A\u53CB\u5171\u540C\u9078\u64C7\u5200\u4EBA\u76EE\u6A19\uFF1B\u53EF\u770B\u898B\u72FC\u968A\u53CB\u8207\u7576\u591C\u5200\u4EBA\u7D50\u679C\u3002", implemented: true },
  { id: "witch", name: "\u5973\u5DEB", camp: "god", nightOrder: 3, desc: "\u64C1\u6709\u4E00\u74F6\u89E3\u85E5\u8207\u4E00\u74F6\u6BD2\u85E5\uFF0C\u540C\u591C\u4E0D\u53EF\u540C\u6642\u4F7F\u7528\uFF1B\u89E3\u85E5\u53EF\u6551\u7576\u591C\u88AB\u5200\u8005\uFF0C\u6BD2\u85E5\u53EF\u6BD2\u6BBA\u4E00\u4EBA\u3002", implemented: true },
  { id: "seer", name: "\u9810\u8A00\u5BB6", camp: "god", nightOrder: 4, desc: "\u6BCF\u665A\u67E5\u9A57\u4E00\u540D\u73A9\u5BB6\u7684\u9663\u71DF\uFF08\u72FC\uFF0F\u975E\u72FC\uFF09\uFF0C\u7D50\u679C\u50C5\u81EA\u5DF1\u53EF\u898B\uFF1B\u9010\u665A\u7D2F\u7A4D\u65BC\u67E5\u9A57\u7D00\u9304\u3002", implemented: true },
  { id: "hunter", name: "\u7375\u4EBA", camp: "god", nightOrder: null, desc: "\u88AB\u72FC\u5200\u6216\u88AB\u6295\u7968\u653E\u9010\u6642\u53EF\u958B\u69CD\u5E36\u8D70\u4E00\u4EBA\uFF1B\u88AB\u6BD2\u6B7B\u4E0D\u53EF\u958B\u69CD\u3002", implemented: true },
  { id: "villager", name: "\u6751\u6C11", camp: "villager", nightOrder: null, desc: "\u7121\u7279\u6B8A\u80FD\u529B\uFF0C\u767D\u5929\u900F\u904E\u767C\u8A00\u8207\u6295\u7968\u627E\u51FA\u72FC\u4EBA\u3002", implemented: true },
  // ---- 第二階段（已解鎖）----
  { id: "idiot", name: "\u767D\u75F4", camp: "god", nightOrder: null, desc: "\u88AB\u6295\u7968\u653E\u9010\u6642\u7FFB\u724C\u514D\u6B7B\uFF0C\u4F46\u5F9E\u6B64\u5931\u53BB\u6295\u7968\u6B0A\uFF1B\u7FFB\u724C\u5F8C\u4ECD\u53EF\u767C\u8A00\u3001\u4ECD\u53EF\u88AB\u5200\u6BBA\u3002", implemented: true },
  { id: "knight", name: "\u9A0E\u58EB", camp: "god", nightOrder: null, desc: "\u767D\u5929\u767C\u8A00\u968E\u6BB5\u53EF\u767C\u8D77\u4E00\u6B21\u6C7A\u9B25\uFF1A\u67E5\u5230\u72FC\u5247\u5C0D\u65B9\u51FA\u5C40\uFF0C\u67E5\u5230\u597D\u4EBA\u5247\u81EA\u5DF1\u51FA\u5C40\u3002", implemented: true },
  { id: "bear", name: "\u718A", camp: "god", nightOrder: null, desc: "\u5929\u4EAE\u6642\u82E5\u5DE6\u53F3\u5169\u4F4D\u5B58\u6D3B\u9130\u5C45\u4E2D\u6709\u72FC\uFF0C\u4E0A\u5E1D\u516C\u958B\u5BA3\u5E03\u718A\u5486\u54EE\uFF08\u4E0D\u6307\u660E\u662F\u8AB0\uFF09\u3002", implemented: true },
  { id: "elder", name: "\u7981\u8A00\u9577\u8001", camp: "god", nightOrder: null, desc: "\u6BCF\u5C40\u4E00\u6B21\uFF0C\u767D\u5929\u53EF\u6307\u5B9A\u4E00\u540D\u5B58\u6D3B\u73A9\u5BB6\uFF0C\u4F7F\u5176\u4E0B\u4E00\u8F2A\u767C\u8A00\u88AB\u8DF3\u904E\u3002", implemented: true },
  { id: "crow", name: "\u70CF\u9D09", camp: "god", nightOrder: null, desc: "\u6BCF\u665A\u53EF\u8A5B\u5492\u4E00\u540D\u73A9\u5BB6\uFF1B\u88AB\u8A5B\u5492\u8005\u6B21\u65E5\u82E5\u88AB\u6295\u7968\uFF0C\u5F97\u7968\u984D\u5916\u52A0 1 \u7968\u3002", implemented: true },
  { id: "white_wolf_king", name: "\u767D\u72FC\u738B", camp: "wolf", nightOrder: 2, desc: "\u8207\u72FC\u968A\u5171\u540C\u5200\u4EBA\uFF1B\u767D\u5929\u53EF\u81EA\u7206\u5E36\u8D70\u4E00\u4EBA\uFF0C\u7ACB\u5373\u5165\u591C\u4E14\u7121\u907A\u8A00\u3002", implemented: true },
  { id: "wolf_beauty", name: "\u72FC\u7F8E\u4EBA", camp: "wolf", nightOrder: 2, desc: "\u8207\u72FC\u968A\u5171\u540C\u5200\u4EBA\uFF0C\u53E6\u53EF\u9B45\u60D1\u4E00\u4EBA\uFF1B\u81EA\u5DF1\u51FA\u5C40\u6642\u88AB\u9B45\u60D1\u8005\u6B89\u60C5\u3002", implemented: true },
  { id: "wolf_king", name: "\u72FC\u738B", camp: "wolf", nightOrder: 2, desc: "\u8207\u72FC\u968A\u5171\u540C\u5200\u4EBA\uFF1B\u51FA\u5C40\u6642\u53EF\u958B\u69CD\u5E36\u8D70\u4E00\u4EBA\uFF08\u906D\u6BD2\u6BBA\u4E0D\u53EF\u958B\u69CD\uFF09\u3002", implemented: true },
  { id: "hidden_wolf", name: "\u96B1\u72FC", camp: "wolf", nightOrder: 2, desc: "\u8207\u72FC\u968A\u5171\u540C\u5200\u4EBA\u4E26\u4E92\u898B\uFF1B\u88AB\u9810\u8A00\u5BB6\u6216\u5075\u63A2\u6751\u6C11\u67E5\u9A57\u6642\u986F\u793A\u70BA\u597D\u4EBA\u3002", implemented: true },
  { id: "vote_villager", name: "\u6295\u7968\u6751\u6C11", camp: "villager", nightOrder: null, desc: "\u6295\u7968\u6642\u64C1\u6709 2 \u7968\u6B0A\uFF08\u8207\u70CF\u9D09\u8A5B\u5492\u52A0\u7968\u53EF\u758A\u52A0\uFF09\u3002", implemented: true },
  { id: "detective_villager", name: "\u5075\u63A2\u6751\u6C11", camp: "villager", nightOrder: null, desc: "\u6BCF\u5C40\u4E00\u6B21\u67E5\u9A57\u6A5F\u6703\uFF0C\u53EF\u5728\u591C\u665A\u67E5\u9A57\u4E00\u540D\u73A9\u5BB6\u9663\u71DF\uFF0C\u7D50\u679C\u50C5\u81EA\u5DF1\u53EF\u898B\u3002", implemented: true },
  { id: "substitute_villager", name: "\u66FF\u88DC\u6751\u6C11", camp: "villager", nightOrder: null, desc: "\u5E73\u6C11\u9663\u71DF\u3001\u7121\u591C\u9593\u884C\u52D5\uFF1B\u4E3B\u6301\u4EBA\u53EF\u65BC\u7B49\u5F85\u5927\u5EF3\u6307\u5B9A\u5176\u70BA\u66FF\u88DC\u4E26\u516C\u958B\u6A19\u8A18\u3002", implemented: true },
  { id: "cupid", name: "\u4E18\u6BD4\u7279", camp: "third", nightOrder: 1, desc: "\u7B2C\u4E00\u591C\u53EF\u9023\u7D50\u5169\u4EBA\u70BA\u60C5\u4FB6\uFF1B\u4E00\u65B9\u6B7B\u4EA1\u53E6\u4E00\u65B9\u6B89\u60C5\u3002\u6B78\u5165\u597D\u4EBA\u9663\u71DF\u8A08\u52DD\u8CA0\u3002", implemented: true },
  // ---- 第三階段（v3，規則見 docs/phase3-rules.md）----
  { id: "jailer", name: "\u7344\u5352", camp: "god", nightOrder: 0, desc: "\u6BCF\u665A\u53EF\u95DC\u62BC\u4E00\u540D\u5B58\u6D3B\u73A9\u5BB6\uFF1B\u88AB\u95DC\u62BC\u8005\u7576\u591C\u7121\u6CD5\u4F7F\u7528\u6280\u80FD\u4E14\u514D\u75AB\u72FC\u5200\uFF0C\u4E0D\u53EF\u9023\u7E8C\u5169\u665A\u95DC\u540C\u4E00\u4EBA\u3002", implemented: true },
  { id: "ghost", name: "\u5E7D\u9748", camp: "god", nightOrder: null, desc: "\u6BCF\u5C40\u4E00\u6B21\u53EF\u559A\u9192\u4E00\u540D\u5DF2\u51FA\u5C40\u73A9\u5BB6\u9032\u884C\u5169\u4EBA\u79C1\u804A\uFF1B\u53EA\u6709\u5E7D\u9748\u8207\u8A72\u6B7B\u8005\u770B\u5F97\u5230\u3002", implemented: true }
];
var ROLE_BY_ID2 = Object.fromEntries(ROLE_DEFS2.map((r) => [r.id, r]));
var IMPLEMENTED_ROLE_IDS2 = ROLE_DEFS2.filter((r) => r.implemented).map((r) => r.id);
var DEFAULT_CONFIG2 = {
  roles: [
    { roleId: "werewolf", count: 3 },
    { roleId: "seer", count: 1 },
    { roleId: "witch", count: 1 },
    { roleId: "hunter", count: 1 },
    { roleId: "guard", count: 1 },
    { roleId: "villager", count: 2 }
  ],
  winCondition: "slaughter_side",
  sheriffEnabled: false,
  // 強制 false
  speechSeconds: 0,
  // v3 預設不限時；主持人可改 1～3600
  voteSeconds: 45,
  nightSeconds: 30,
  guardWitchConflict: "die",
  advanceWhenAllReady: true,
  lastWordsSeconds: 60,
  soulSwap: false,
  // V3 高階玩法：預設關閉，主持人可於等待大廳開啟
  mode: "standard",
  // V4：預設派對模式；輕量模式由主持人切換
  smallTopic: ""
  // V4：輕量模式討論題目（可留空）
};
function configTotal2(config) {
  return config.roles.reduce((sum, r) => sum + (Number.isFinite(r.count) ? r.count : 0), 0);
}
function campOf2(roleId) {
  return ROLE_BY_ID2[roleId]?.camp ?? "villager";
}

// dist/server/server/state.js
function emptyNightActions() {
  return {
    guardTarget: null,
    lastGuardTarget: null,
    wolfVotes: {},
    wolfTarget: null,
    witchSaveUsed: false,
    witchPoisonUsed: false,
    witchSaveTarget: null,
    witchPoisonTarget: null,
    seerResults: {},
    poisonedVictims: [],
    // 第二階段：當夜行動資料
    crowTarget: null,
    beautyCharmTarget: null,
    detectiveResults: {},
    // 第三階段：獄卒關押（當夜目標 + 上一夜目標，不可連關）
    jailTarget: null,
    lastJailTarget: null
  };
}
function createInitialState() {
  const seats = Array.from({ length: MAX_SEATS }, (_, i) => ({
    index: i + 1,
    playerId: null,
    nickname: null,
    online: false,
    ready: false,
    role: null,
    alive: null,
    isHost: false
  }));
  return {
    phase: "WAITING",
    seats,
    config: null,
    configDraft: structuredClone(DEFAULT_CONFIG2),
    speechQueue: [],
    speakerIndex: 0,
    currentSpeakerId: null,
    deadline: 0,
    nightActions: emptyNightActions(),
    nightSubmitted: {},
    seerHistory: {},
    // 第二階段：角色專屬狀態初始值（開局／重置時亦會重新初始化）。
    lovers: null,
    idiotRevealed: {},
    elderSilenceUsed: {},
    silencedNextDay: null,
    silencedThisDay: null,
    crowCurseForVote: null,
    knightDuelUsed: {},
    detectiveUsed: {},
    whiteWolfExploded: false,
    substituteId: null,
    // 第三階段：本局公開角色配置、幽靈私聊狀態。
    publicRoleConfig: [],
    ghostUsed: {},
    ghostPair: null,
    ghostChatOpen: false,
    votes: {},
    pkCandidates: [],
    messages: [],
    history: [],
    round: 0,
    phaseToken: 0,
    lastWordsQueue: [],
    hunterPending: null,
    killedTonight: [],
    exileTarget: null,
    winner: null,
    sheriffId: null,
    revealedRoles: null,
    started: false,
    dayPhaseDoneThisRound: false,
    soulSwapCount: 0,
    // V4 輕量模式：本局狼人數（派對模式恆為 0；只有 GAME_OVER 後由 revealedRoles 呈現）。
    smallWolfCount: 0,
    lastActiveAt: Date.now()
  };
}
var singleton = createInitialState();
function findSeatByPlayerId(s, pid) {
  return s.seats.find((seat) => seat.playerId === pid);
}
function seatedPlayers(s) {
  return s.seats.filter((seat) => seat.playerId !== null);
}
function livingPlayers(s) {
  return s.seats.filter((seat) => seat.playerId !== null && seat.alive === true);
}
function nicknameOf(s, pid) {
  if (pid === null)
    return null;
  return findSeatByPlayerId(s, pid)?.nickname ?? null;
}
function aiRosterForClient() {
  return AI_PERSONAS.map((p) => ({ id: p.id, displayName: p.displayName, work: p.work }));
}
function canStartGame(s) {
  const players = seatedPlayers(s);
  const n = players.length;
  const cfg = s.config ?? s.configDraft;
  const small = cfg.mode === "small";
  if (small) {
    if (n < SMALL_MIN_PLAYERS || n > SMALL_MAX_PLAYERS) {
      return {
        ok: false,
        reason: `\u8F15\u91CF\u6A21\u5F0F\u9650 ${SMALL_MIN_PLAYERS}\uFF5E${SMALL_MAX_PLAYERS} \u4EBA\uFF08\u76EE\u524D ${n} \u4EBA\uFF09\uFF1B5 \u4EBA\u4EE5\u4E0A\u8ACB\u6539\u7528\u6D3E\u5C0D\u6A21\u5F0F`
      };
    }
  } else if (n < MIN_PLAYERS || n > MAX_PLAYERS) {
    return {
      ok: false,
      reason: `\u6D3E\u5C0D\u6A21\u5F0F\u5165\u5EA7\u4EBA\u6578\u9808\u70BA ${MIN_PLAYERS}\uFF5E${MAX_PLAYERS} \u4EBA\uFF08\u76EE\u524D ${n} \u4EBA\uFF09\uFF1B\u4E0D\u8DB3 ${MIN_PLAYERS} \u4EBA\u8ACB\u958B\u555F AI \u6216\u6539\u7528\u8F15\u91CF\u6A21\u5F0F`
    };
  }
  if (small) {
    const notReadySmall = players.filter((p) => !p.ready);
    if (notReadySmall.length > 0) {
      return { ok: false, reason: `\u5C1A\u6709 ${notReadySmall.length} \u4F4D\u73A9\u5BB6\u672A\u6E96\u5099` };
    }
    return { ok: true, reason: null };
  }
  const total = configTotal2(cfg);
  if (total !== n) {
    return { ok: false, reason: `\u89D2\u8272\u7E3D\u6578\uFF08${total}\uFF09\u5FC5\u9808\u7B49\u65BC\u5165\u5EA7\u4EBA\u6578\uFF08${n}\uFF09` };
  }
  for (const rc of cfg.roles) {
    if (!Number.isInteger(rc.count) || rc.count < 0) {
      return { ok: false, reason: "\u89D2\u8272\u6578\u91CF\u8A2D\u5B9A\u7121\u6548\uFF0C\u8ACB\u8F38\u5165\u975E\u8CA0\u6574\u6578" };
    }
    if (rc.count > 0) {
      const def = ROLE_BY_ID2[rc.roleId];
      if (!def || !def.implemented) {
        return { ok: false, reason: `\u89D2\u8272\u300C${def?.name ?? String(rc.roleId)}\u300D\u5C1A\u672A\u958B\u653E\uFF0C\u7121\u6CD5\u958B\u5C40` };
      }
    }
  }
  if (cfg.sheriffEnabled) {
    return { ok: false, reason: "\u8B66\u9577\u7AF6\u9078\u5C1A\u672A\u958B\u653E\uFF0C\u8ACB\u95DC\u9589\u5F8C\u518D\u958B\u5C40" };
  }
  let wolves = 0;
  for (const rc of cfg.roles) {
    if (campOf2(rc.roleId) === "wolf")
      wolves += rc.count;
  }
  if (wolves < 1) {
    return { ok: false, reason: "\u81F3\u5C11\u9700\u8981 1 \u540D\u72FC\u4EBA\u89D2\u8272" };
  }
  if (wolves >= total) {
    return { ok: false, reason: "\u4E0D\u53EF\u5168\u90E8\u90FD\u662F\u72FC\u4EBA\uFF0C\u81F3\u5C11\u9700\u8981 1 \u540D\u975E\u72FC\u89D2\u8272" };
  }
  const notReady = players.filter((p) => !p.ready);
  if (notReady.length > 0) {
    return { ok: false, reason: `\u5C1A\u6709 ${notReady.length} \u4F4D\u73A9\u5BB6\u672A\u6E96\u5099` };
  }
  return { ok: true, reason: null };
}
function canActNight(s, role, alive) {
  if (role === null || alive !== true)
    return false;
  switch (s.phase) {
    case "NIGHT_JAIL":
      return role === "jailer";
    case "NIGHT_GUARD":
      if (role === "cupid")
        return s.round === 1;
      return role === "guard" || role === "crow";
    case "NIGHT_WOLF":
      return ROLE_BY_ID2[role]?.camp === "wolf";
    case "NIGHT_WITCH":
      return role === "witch";
    case "NIGHT_SEER":
      return role === "seer" || role === "detective_villager";
    default:
      return false;
  }
}
function projectStateFor(s, playerId) {
  const selfSeat = findSeatByPlayerId(s, playerId);
  const selfRole = selfSeat?.role ?? null;
  const selfAlive = selfSeat?.alive ?? null;
  const selfCamp = selfRole !== null ? ROLE_BY_ID2[selfRole]?.camp ?? null : null;
  const isWolf = selfCamp === "wolf";
  const isSeer = selfRole === "seer";
  const isWitch = selfRole === "witch";
  const isGuard = selfRole === "guard";
  const isCupid = selfRole === "cupid";
  const isWolfBeauty = selfRole === "wolf_beauty";
  const isCrow = selfRole === "crow";
  const isDetective = selfRole === "detective_villager";
  const isKnight = selfRole === "knight";
  const isElder = selfRole === "elder";
  const isWhiteWolfKing = selfRole === "white_wolf_king";
  const isJailer = selfRole === "jailer";
  const isGhost = selfRole === "ghost";
  const detectiveAvailable = isDetective && !s.detectiveUsed[playerId];
  const knightAvailable = isKnight && !s.knightDuelUsed[playerId];
  const elderAvailable = isElder && !s.elderSilenceUsed[playerId];
  const isDaySpeech = s.phase === "DAY_SPEECH";
  const canExplodePhase = s.phase === "DAY_SPEECH" || s.phase === "DAY_VOTE";
  const ghostPair = s.ghostPair;
  const isGhostViewer = ghostPair !== null && (ghostPair[0] === playerId || ghostPair[1] === playerId);
  const ghostPartnerId = ghostPair === null ? null : ghostPair[0] === playerId ? ghostPair[1] : ghostPair[1] === playerId ? ghostPair[0] : null;
  const seats = s.seats.map((st) => ({
    index: st.index,
    playerId: st.playerId,
    nickname: st.nickname,
    online: st.online,
    ready: st.ready,
    alive: st.alive,
    isHost: st.isHost,
    isAi: st.isAi === true
  }));
  const self = {
    playerId,
    seatIndex: selfSeat?.index ?? null,
    isHost: selfSeat?.isHost ?? false,
    role: selfRole,
    alive: selfAlive
  };
  const smallMode = (s.config?.mode ?? s.configDraft.mode) === "small";
  const wolfTeammates = isWolf && !smallMode ? s.seats.filter((st) => st.playerId !== null && st.playerId !== playerId && st.role !== null && ROLE_BY_ID2[st.role]?.camp === "wolf").map((st) => st.playerId) : [];
  const wolfTarget = isWolf ? s.nightActions.wolfTarget : null;
  const seerResult = isSeer && s.nightActions.seerResults[playerId] ? [s.nightActions.seerResults[playerId]] : [];
  const seerHistory = isSeer ? (s.seerHistory[playerId] ?? []).slice() : [];
  const privateInfo = {
    wolfTeammates,
    wolfTarget,
    seerResult,
    seerHistory,
    witchHasAntidote: isWitch && !s.nightActions.witchSaveUsed,
    witchHasPoison: isWitch && !s.nightActions.witchPoisonUsed,
    witchVictimTonight: isWitch ? s.nightActions.wolfTarget : null,
    guardLastTarget: isGuard ? s.nightActions.lastGuardTarget : null,
    canActNight: canActNight(s, selfRole, selfAlive),
    // 丘比特：僅本人看得到情侶對象（其餘 null）。
    loverPair: isCupid ? s.lovers : null,
    // 狼美人：僅本人看得到當夜魅惑對象。
    beautyCharmTarget: isWolfBeauty ? s.nightActions.beautyCharmTarget : null,
    // 烏鴉：僅本人看得到當夜詛咒對象。
    crowTarget: isCrow ? s.nightActions.crowTarget : null,
    // 偵探村民：僅本人看得到自己的查驗結果。
    detectiveResult: isDetective ? s.nightActions.detectiveResults[playerId] ?? null : null,
    detectiveAvailable,
    // 騎士決鬥／長老禁言是否還可用（依角色）。
    skillAvailable: isKnight && knightAvailable || isElder && elderAvailable,
    // 白狼王自爆：僅本人、未自爆、且處於可自爆階段。
    canExplode: isWhiteWolfKing && !s.whiteWolfExploded && canExplodePhase,
    // 騎士決鬥：僅本人、未用過、且處於白天發言階段。
    canDuel: isKnight && knightAvailable && isDaySpeech,
    // 長老禁言：僅本人、未用過、且處於白天發言階段。
    canSilence: isElder && elderAvailable && isDaySpeech,
    // 第三階段：獄卒當夜／上一夜關押對象（僅獄卒本人可見）。
    jailTarget: isJailer ? s.nightActions.jailTarget : null,
    jailLastTarget: isJailer ? s.nightActions.lastJailTarget : null,
    // 幽靈本人：是否還能發起本局唯一的私聊。
    ghostAvailable: isGhost && !s.ghostUsed[playerId],
    // 幽靈本人或被喚醒的死者才可看／可送 ghost_chat。
    ghostChatForMe: isGhostViewer,
    // 對話對象 pid（幽靈↔死者互相可見）；其餘 null。
    ghostPartnerId
  };
  const revealedRoles = s.phase === "GAME_OVER" ? s.revealedRoles ?? {} : null;
  const messages = s.messages.filter((m) => {
    switch (m.channel) {
      case "system_log":
      case "public_speech":
        return true;
      case "dead_chat":
        return selfAlive === false;
      case "lobby_chat":
        return s.phase === "WAITING";
      case "ghost_chat":
        return m.ghostViewers !== void 0 && isGhostViewer && (m.ghostViewers[0] === playerId || m.ghostViewers[1] === playerId);
      default:
        return false;
    }
  });
  const livingIds = livingPlayers(s).map((st) => st.playerId);
  const voteTargets = s.phase === "DAY_VOTE" ? livingIds : s.phase === "EXILE_PK" ? s.pkCandidates.slice() : null;
  const nicknameByPlayerId = {};
  for (const st of s.seats) {
    if (st.playerId !== null && st.nickname !== null) {
      nicknameByPlayerId[st.playerId] = st.nickname;
    }
  }
  const start = canStartGame(s);
  return {
    phase: s.phase,
    round: s.round,
    phaseToken: s.phaseToken,
    deadline: s.deadline,
    seats,
    self,
    config: s.config,
    configDraft: s.configDraft,
    speechQueue: s.speechQueue.slice(),
    speakerIndex: s.speakerIndex,
    currentSpeakerId: s.currentSpeakerId,
    currentSpeakerNickname: nicknameOf(s, s.currentSpeakerId),
    messages,
    history: s.history.slice(),
    votedCount: Object.keys(s.votes).length,
    voteTargets,
    pkCandidates: s.pkCandidates.slice(),
    privateInfo,
    winner: s.winner,
    revealedRoles,
    hunterShooterId: s.phase === "HUNTER_SHOOT" ? s.hunterPending : null,
    lastWordsQueue: s.lastWordsQueue.slice(),
    sheriffId: s.sheriffId,
    nicknameByPlayerId,
    canStart: start.ok,
    startBlockReason: start.reason,
    // 第二階段公開資訊（全體可見，不含他人角色）。
    idiotRevealed: { ...s.idiotRevealed },
    silencedThisDay: s.silencedThisDay,
    crowCurseForVote: s.crowCurseForVote,
    substituteId: s.substituteId,
    hasLovers: s.lovers !== null,
    // 第三階段公開資訊（全體可見，不含誰拿到什麼）。
    publicRoleConfig: s.publicRoleConfig.map((r) => ({ ...r })),
    speechUnlimited: (s.config?.speechSeconds ?? s.configDraft.speechSeconds) === 0,
    aiRoster: aiRosterForClient(),
    // V3 靈魂互換：公開發動次數（不含誰換到什麼角色）。
    soulSwapCount: s.soulSwapCount,
    // V4：模式與輕量模式題目（公開；派對模式 smallTopic 恆為空字串）。
    mode: s.config?.mode ?? s.configDraft.mode,
    smallTopic: (s.config?.mode ?? s.configDraft.mode) === "small" ? s.configDraft.smallTopic : ""
  };
}

// tmp-preview/entry.mjs
var cssFile = fs.readdirSync("dist/client/assets").find((f) => f.endsWith(".css"));
var css = fs.readFileSync("dist/client/assets/" + cssFile, "utf8");
var noop = () => {
};
function lobbyState(n) {
  const s = createInitialState();
  for (let i = 0; i < n; i += 1) {
    s.seats[i].playerId = i === 0 ? "me" : `p${i + 1}`;
    s.seats[i].nickname = i === 0 ? "\u6211" : ["\u963F\u660E", "\u5C0F\u83EF", "\u8001\u738B"][i - 1] ?? `\u73A9\u5BB6${i + 1}`;
    s.seats[i].ready = i % 2 === 0;
    s.seats[i].isHost = i === 0;
    s.seats[i].online = true;
  }
  return projectStateFor(s, "me");
}
function gameState() {
  const s = createInitialState();
  s.seats.forEach((seat, i) => {
    if (i < 5) {
      seat.playerId = i === 0 ? "me" : `p${i + 1}`;
      seat.nickname = i === 0 ? "\u6211" : ["", "\u963F\u660E", "\u5C0F\u83EF", "\u8001\u738B", "\u963F\u73CD"][i];
      seat.role = ["villager", "werewolf", "seer", "witch", "hunter"][i];
      seat.alive = i !== 4;
      seat.online = true;
      seat.ready = true;
      seat.isHost = i === 0;
    }
  });
  s.started = true;
  s.phase = "DAY_SPEECH";
  s.round = 1;
  s.config = structuredClone(s.configDraft);
  s.config.roles = [{ roleId: "werewolf", count: 1 }, { roleId: "seer", count: 1 }, { roleId: "witch", count: 1 }, { roleId: "hunter", count: 1 }, { roleId: "villager", count: 1 }];
  s.configDraft = structuredClone(s.config);
  s.speechQueue = ["me", "p2", "p3", "p4"];
  s.currentSpeakerId = "me";
  const now = Date.now();
  s.messages = [
    { channel: "system_log", senderId: null, nickname: null, text: "\u904A\u6232\u958B\u59CB\uFF01\u5171 5 \u4EBA\uFF0C\u89D2\u8272\u5DF2\u7531\u4F3A\u670D\u7AEF\u6D17\u724C\u767C\u724C\u3002", ts: now - 6e4 },
    { channel: "system_log", senderId: null, nickname: null, text: "\u8001\u738B \u51FA\u5C40\u3002", ts: now - 3e4 },
    { channel: "public_speech", senderId: "p2", nickname: "\u963F\u660E", text: "\u6211\u89BA\u5F97 3 \u865F\u5F88\u53EF\u7591\uFF0C\u4ED6\u6574\u8F2A\u90FD\u5728\u9644\u548C\u5225\u4EBA\u3002", ts: now - 2e4 },
    { channel: "public_speech", senderId: "p3", nickname: "\u5C0F\u83EF", text: "\u6211\u4E0D\u662F\u72FC\uFF0C\u6211\u525B\u525B\u53EA\u662F\u5148\u807D\u5927\u5BB6\u600E\u9EBC\u8AAA\u3002", ts: now - 15e3 },
    { channel: "public_speech", senderId: "p4", nickname: "\u8001\u738B", text: "3 \u865F\u7684\u56DE\u61C9\u5F88\u5FC3\u865B\uFF0C\u6211\u9019\u8F2A\u60F3\u6295\u4ED6\u3002", ts: now - 8e3 }
  ];
  return projectStateFor(s, "me");
}
var wrap = (inner) => `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><div class="app-root"><div class="topbar"><button class="icon-btn mute-btn">\u{1F50A}</button></div>${inner}</div></body></html>`;
var foot = '<footer class="app-copyright"><button class="copyright-link">\u7248\u6B0A\u7533\u660E</button></footer>';
fs.mkdirSync("/tmp/wolf-preview", { recursive: true });
fs.writeFileSync("/tmp/wolf-preview/lobby.html", wrap(`<div class="view-slot">${renderToStaticMarkup(createElement(Lobby, { state: lobbyState(4), onCloseRoom: noop, onLeaveRoom: noop, onKickPlayer: noop }))}</div>${foot}`));
fs.writeFileSync("/tmp/wolf-preview/game.html", wrap(`<div class="view-slot">${renderToStaticMarkup(createElement(Game, { state: gameState(), toast: null, onDismissToast: noop, onCloseRoom: noop }))}</div>${foot}`));
fs.writeFileSync("/tmp/wolf-preview/entry.html", wrap(`<div class="view-slot">${renderToStaticMarkup(createElement(Entry, { errorMsg: null, busy: false, onSubmit: async () => ({ ok: true }) }))}</div>`));
console.log("previews written");
