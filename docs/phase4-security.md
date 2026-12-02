# V4 資安修正（2026-12-03）

本輪針對稽核發現的漏洞逐項修復，並補上回歸測試 `tests/v4-security-fixes.test.mjs`（12 項）。
所有修正都維持原本紅線：單房間、無資料庫、無帳號、伺服器唯一權威、頻道伺服端隔離、
前端相對 `io()`、不新增任何付費服務。

---

## 1. 修正清單

| # | 原問題 | 修正方式 | 位置 |
| --- | --- | --- | --- |
| 1 | 無條件採信 `CF-Connecting-IP`／`X-Forwarded-For`，換標頭即可繞過永久封鎖、還能封鎖任意 IP | 新增 `TRUST_PROXY`（`render`／`cloudflare`／`none`）。預設 `render` 只取 `X-Forwarded-For` **最右邊**（平台代理附加）的合法 IP；`cloudflare` 只信 `CF-Connecting-IP`；`none` 一律用 TCP 來源。非法值一律退回 `remoteAddress` | `server/security.ts` |
| 2 | 遊戲中可用同暱稱接管離線座位（偷角色、搶主持人） | 遊戲進行中（非 WAITING）禁止同暱稱接管；等待大廳可接回，但**不繼承主持人** | `server/index.ts` `attachSeat` |
| 3 | 已出局玩家仍可執行夜間技能（死者女巫下毒、死者守衛守人） | 入口層與狀態機層都加 `alive !== true` 檢查 | `server/index.ts`、`server/game.ts` |
| 4 | 女巫用過解藥後，之後每晚的毒藥都被誤判「同夜雙用」 | 移除跨夜互斥判斷；同夜雙用改由「每夜只能提交一次」擋下；空刀夜使用解藥不再消耗 | `server/index.ts`、`server/game.ts`、`server/roleHandlers.ts` |
| 5 | 任何玩家送 `vote` 就能提前結算、取消獵人／狼王開槍 | `HUNTER_SHOOT` 不再回傳「全部完成」；`vote` 只在投票階段觸發推進 | `server/game.ts`、`server/index.ts` |
| 6 | 投票目標沒驗存活：全投死者可讓當日無人出局、假 id 卡遺言 | 入口層與狀態機層都驗證目標必須存活（PK 必須是候選人）；放逐結算再驗一次 | `server/index.ts`、`server/game.ts` |
| 7 | 未登入訪客可收到 `phase_changed`／`speaker_changed`／`game_over`（含角色表） | 這三種事件只發給已加入房間的玩家；`room_closed` 仍發給所有連線 | `server/broadcast.ts` |
| 8 | 0 秒發言＋持麥者斷線 → 永久卡局 | 持麥者斷線給 8 秒重連寬限，逾時自動換下一位；另新增主持人「強制換人」事件與按鈕 | `server/index.ts`、`src/views/Game.tsx` |
| 9 | AI 座位永遠在線 → 20 分鐘閒置清空永不觸發 | 閒置判定排除 AI 座位 | `server/index.ts` |
| 10 | AI 在 PK 投非候選人、AI 女巫不用藥、AI 丘比特不建情侶、AI 獵人不開槍 | 補齊 AI 行為（PK 只投候選人、女巫用藥、丘比特配對、獵人開槍） | `server/ai.ts`、`server/index.ts` |
| 11 | 無 CSP／X-Frame／nosniff／HSTS 等安全標頭 | 全站加上 CSP、nosniff、DENY、Referrer-Policy、Permissions-Policy、COOP；production 加 HSTS | `server/index.ts` |
| 12 | `set_config` 角色陣列無上限、可重複 roleId | 上限 21 筆（角色種類數）並禁止重複 roleId | `server/security.ts` |
| 13 | `chat_dead`／`ghost_reply` 無節流、訊息陣列無上限 | 兩者加 1 秒節流；訊息只保留最近 1000 筆 | `server/index.ts`、`server/state.ts` |
| 14 | 首次載入登入頁必跳紅字 | 首次載入的 `NO_SESSION` 不再顯示錯誤 | `src/App.tsx` |
| 15 | 出局者仍看到投票按鈕（假成功） | 出局／無座位改顯示「無法投票」 | `src/views/Game.tsx` |
| 16 | 輕量模式提示文字重複 | 移除重複前綴 | `src/views/Lobby.tsx` |
| 17 | 玩家列表「被投票」誤標夜間死者 | 改用 `exileTarget` 判斷 | `src/views/Game.tsx` |
| 18 | BGM 被 autoplay 擋後不再重試 | 首次使用者手勢自動重播 | `src/bgm.ts` |
| 19 | 訊息音效重複播放 | 只保留事件驅動的一次 | `src/views/Game.tsx` |
| 20 | Oracle 部署未設 `NODE_ENV`／`TRUST_PROXY` | `init.sh` 明確帶 `NODE_ENV=production TRUST_PROXY=cloudflare`；`.env.example` 補說明 | `deploy/oracle/init.sh`、`.env.example` |
| 21 | 說明書與實際行為不一致（女巫、換裝置、閒置） | 說明書同步更新 | `src/content/manual.md` |
| 22 | 回應標頭洩漏框架資訊 | 關閉 `x-powered-by` | `server/index.ts` |
| 23 | 不存在的資產路徑也回 200（index.html） | 帶副檔名的路徑不存在一律 404，不把 index.html 當檔案回傳 | `server/index.ts` |

## 2. 部署設定（Render）

- `render.yaml` 新增 `TRUST_PROXY=render`。
- 既有 `NODE_ENV=production`、`JWT_SECRET`、Gemini 金鑰、ban store 設定不變。
- 若前面有 Cloudflare（Oracle 路線），請改 `TRUST_PROXY=cloudflare`。

## 3. 「不要讓使用者按檢查就扒光網站」

瀏覽器 DevTools 無法被網站禁止，但本專案確保：

- production build **不產生 source map**，前端 bundle 不含伺服端程式碼、密碼雜湊、JWT 密鑰、API 金鑰。
- 所有遊戲狀態都由 `projectStateFor` 裁剪後才送到前端；他人角色、查驗結果、狼隊友、幽靈私聊都只送給對應玩家。
- 未登入連線收不到任何對局事件。
- 加了 CSP（禁止外部腳本與內嵌 script）、`X-Frame-Options: DENY`（禁止被嵌入）、`nosniff`。
- 真正敏感的邏輯（發牌、技能結算、勝負）全部只在伺服端執行。

## 4. 測試

- `tests/v4-security-fixes.test.mjs`：12 項（IP 信任、死者行動、女巫跨夜、獵人、投票目標、
  設定驗證、訊息上限、訪客洩漏、座位接管、斷線換人、AI 閒置、安全標頭）。
- 全套 `npm test`：**178 項**（原 166 ＋ 12）。
