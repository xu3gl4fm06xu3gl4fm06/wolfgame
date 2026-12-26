// AY/BE 欄位級 diff：測試 harness 共用的 patch 合併（鏡像 src/App.tsx onStatePatch/onUcStatePatch/onMpStatePatch）。
// base 對不上時回傳原 state 並標記 mismatch，呼叫端可據此 request_state 校準。
export function applyStatePatch(state, patch, cap = 1000) {
  if (!state || patch.base !== state.stateSeq) return state;
  let messages = state.messages;
  if (patch.messagesDrop) messages = messages.slice(patch.messagesDrop);
  if (patch.messagesAppend) {
    for (const m of patch.messagesAppend) {
      const dup = m.id !== undefined
        ? messages.some((x) => x.id === m.id)
        : messages.some((x) => x.ts === m.ts && x.senderId === m.senderId && x.text === m.text);
      if (!dup) messages = [...messages, m];
    }
    if (messages.length > cap) messages = messages.slice(messages.length - cap);
  }
  return { ...state, ...patch.fields, messages, stateSeq: patch.seq };
}
