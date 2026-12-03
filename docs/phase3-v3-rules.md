# 暴牙狼人殺 V3 規則契約（第 19～27 項 ＋ 高階玩法「靈魂互換」）

> 本檔是 V3 改版的唯一依據。前版第 1～18 項與 IP 永久封鎖（上一輪）全部保留，不在此重述。
> 本檔同時記錄**查證結論與爭議**，凡查不到官方依據者一律標明，不當成結論使用。

---

## 1. 永久 IP 封鎖（第 19 項）

### 1.1 規則
- 同一 IP 密碼錯誤**超過 5 次**（即第 6 次）→ 該 IP 永久列入黑名單。
- 前 5 次仍回 `401 BAD_PASSWORD`；第 6 次起**直接切斷連線**，不回狀態碼、不回訊息。
- 封鎖後：`/api/login`、`/api/health`、靜態檔、Socket.IO handshake／upgrade 全部不再服務。
- **但「用瀏覽器開啟網頁」例外**：GET 且 `Accept` 含 `text/html` 的一般導覽請求，回 `403` 的
  「已被封鎖」頁面，並帶 `Cache-Control: no-store, no-cache, must-revalidate`、
  `Pragma: no-cache`、`Expires: 0`、`Clear-Site-Data: "cache", "storage"`。
  → 這是第 19 項「網頁一打開就要顯示被 Ban，不能因快取／重整／任何繞過方式看不到」的實作。
- 判定一律在**伺服器**逐請求執行；不使用 localStorage／cookie／Service Worker 判斷（客戶端狀態可被改寫）。

### 1.2 為什麼前端判斷一定可被繞過（查證）
- MDN：請求沒到伺服器時「nothing the server can do once the response is stored」；未設 `Cache-Control` 時快取可**heuristic 快取**。
- `no-cache` **不等於**不快取，且 back/forward cache 會**不重新驗證**直接還原頁面。
- Service Worker 本質是瀏覽器內代理，能攔截並改寫導覽請求，甚至忽略 `no-store`。
- 因此只用 `no-store` + 伺服器逐請求判定；並用 `Clear-Site-Data` 清掉已存在的客戶端快取。
- 來源：https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching 、
  https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control 、
  https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API 、
  https://www.rfc-editor.org/rfc/rfc9111.txt

### 1.3 永久儲存方案（完全免費）
- 採用 **GitHub Repository Contents API**：讀寫 repo 內一個 `ban-list.json`。
- 官方依據：GitHub Free 為 $0 常態方案（https://github.com/pricing ）；
  TOS L.5 明文「**Free Accounts are not required to provide payment information.**」
  （https://docs.github.com/en/site-policy/github-terms/github-terms-of-service ）；
  TOS B.2 只需有效 email，「real name 為選填」→ **不需證件**。
- 可用 Google 帳號登入：官方明載建立**免費帳號**時可用 Google／Apple 社交登入
  （https://docs.github.com/en/account-and-profile/how-tos/account-management/creating-an-account-on-github ）。
- 權杖：fine-grained PAT，僅授權該 repo 的 **Contents: read/write**，只從環境變數 `BAN_STORE_TOKEN` 讀取。
- 速率：已驗證 5,000 req/hr；條件請求回 304 **不計入**主要額度；PUT 之間需間隔 ≥1 秒、需序列化（併發會 409）。
  （https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api 、
  https://docs.github.com/en/rest/repos/contents ）
- 讀取策略：啟動時載入一次 + 封鎖時寫回（**不逐請求打 API**）。原因是 Render Free 官方會暫停
  「initiates an uncommonly high volume of traffic over the public internet」的服務，範例包含
  「Invoking external APIs」（https://render.com/docs/free.md#service-initiated-traffic-threshold ）。
- 失敗策略：讀取失敗沿用記憶體 last-known-good（**不誤放行**）；寫入失敗仍立即在記憶體封鎖並記錄錯誤。

### 1.4 誠實標註（不可宣稱的部分）
- **「永久」的邊界**：GitHub 查無官方「閒置帳號／repo 自動刪除」政策，但也**沒有「保證永不刪除」承諾**；
  TOS M.3 保留隨時終止權、AUP 保留刪 repo 權。故本專案表述為「查無官方刪除期限、無試用到期」，
  **不是**「官方保證永久」。
- **「一打開就被 Ban」在 Render Free 的硬限制**：服務休眠後的第一個請求由 **Render 自己**回
  loading page，請求不會進到本專案程式（https://render.com/docs/free.md#spinning-down-on-idle ）。
  因此該次請求無法由本專案回應 Ban 頁；冷啟動完成後的**每一次**請求都一定會被擋。
- **IP 本身的限制**：共用 IP／VPN／換 IP 本質上無法單靠 IP 永久封人。
- 其他方案為何不選（查證後）：
  - Render Free Postgres **建立後 30 天過期並刪資料**；Free Key Value **in-memory、重啟即清空**；Free **無 persistent disk**。
  - Supabase Free **7 天無活動暫停**、還原上限 1 年。
  - Cloudflare Workers KV **最終一致性最久 60 秒**，剛封鎖的 IP 仍可能通過 → 與需求衝突。
  - Firebase Spark 超額**當月關站**；JSONBin TOS 保留刪資料權且額度重置語意不明。

---

## 2. AI 陪玩（第 20、21、25 項）

### 2.1 座位與抽角
- 主持人可在**等待大廳**加入 AI，把座位補到 10 人滿（真人人數不限）。
- AI 的 `playerId` 為 `ai:<personaId>`，與真人一樣經 `dealRoles` **洗牌抽角色**，不預先指定、不偷看他人角色。
- AI 座位 `ready = true`（不需主持人代按），且**不可被指派為主持人**。
- 加入 AI 後若板子人數不足，自動補齊（至少 1 狼、其餘補村民）；**不主動縮減**既有配置。
- 遊戲進行中不可加入／移除 AI（回 `PHASE_NOT_ALLOWED`）；非主持人操作回 `NOT_HOST`。

### 2.2 資訊邊界（不可作弊）
- AI 只知道**自己的角色**，以及狼隊友（狼人殺本來就公開給狼的資訊）。
- AI 只讀**公開頻道**：`system_log`、`public_speech`。**不讀** `dead_chat`、`ghost_chat`、
  不讀 `revealedRoles`、不讀他人 `role`。
- AI 不知道誰是 AI、誰是真人（與真人玩家相同）。

### 2.3 行為
- **發言**：輪到自己時**只送一則**訊息，把重點講完；40 字以內、像真人、不複述角色設定、不每句用力演。
- **投票**：`DAY_VOTE`／`EXILE_PK` 自動投票（狼不投自己人）。
- **夜間行動**：依角色合法性自動提交（沿用 `roleCanAct`），並觸發 `onActionComplete` 提前推進，
  不讓真人乾等計時器。
- **降級**：Gemini 失敗時改用該角色的範例台詞，**保證遊戲不卡局**。

### 2.4 9 個角色（第 21 項）
綠谷出久、爆豪勝己（我的英雄學院）→ 殺老師、赤羽業、潮田渚（暗殺教室）→ 竈門炭治郎、我妻善逸（鬼滅之刃）→ 艾連·葉卡（進擊的巨人）→ 成振宇（我獨自升級）。

**重要糾錯**：使用者原寫的第 6 位「陳振宇」**查無《我獨自升級》依據**，為誤寫。
- 正名：**成振宇**（台版繁中）／程肖宇（簡中）／Sung Jin-Woo（英）／水篠旬（日）。
- 反證：中文維基全站搜「陳振宇」20 筆全為香港足球教練等真人，無一與本作相關；
  DuckDuckGo 精確查詢無結果。成因（形近誤記／同名混淆）**屬推測，非結論**。
- 個性以該作設定為準（E 級最弱獵人起步、看重家人、母親醫藥費），**不硬套其他動漫個性**；
  來源未記載固定口癖，語氣屬合理詮釋。

**其他查證標註**：
- 「完美主義」是**爆豪**的用語，綠谷來源為「自我要求很高、竭盡所能」。
- 赤羽業「恃才傲物」**僅限初期**，後期已能尊重他人長處；「壞笑」來源未記載。
- 殺老師「輕浮」非來源用語，僅喜劇基調／惡作劇有依據 → 標詮釋。
- 潮田渚「**輕聲**」**查無來源依據**（全部來源無音量描寫）；「精準」屬推論。
- 艾連「精神力強」為轉譯非原句、「說話直接」僅間接推論；**「夢想是去看海」是阿爾敏，不可寫入**；
  原作漫畫／日配與英配、真人電影版性格不同，persona 以**原作漫畫／日配**為準。
- 善逸「哀號誇張」為使用者方向、來源只寫「哭哭啼啼／自嘲」→ 標詮釋。
- Fandom 一般條目頁多數 403（只看到搜尋摘要，不作依據）；`attackontitan.fandom.com` API 部分可讀。

### 2.5 Gemini 呼叫（第 25 項）
- 模型：**`gemini-3.5-flash-lite`**。官方 `choosing-a-model` 原文「Our **fastest, lowest-cost** general
  model for high-volume tasks」（https://aistudio.google.com/docs/choosing-a-model.md ）。
- 走 **REST + `x-goog-api-key` header**（官方 api-reference 明文；best-practices 建議 header 勝過 `?key=`），
  **不引入新依賴**。
- 金鑰只從 `GEMINI_API_KEY_1`／`GEMINI_API_KEY_2` 讀，**不進前端、不進檔案、不寫 log**。
- 輪替語義＝**故障備援**：任何時刻只用一把；只在 **401/403** 切換；**429/408/5xx 以 exponential backoff
  重試同一把**；400/402 不重試。

**誠實標註**：
- 「`AQ.` 是 2026 新格式金鑰」**查無官方依據**（官方文件零命中 `AQ.`）。官方確實有新制：
  2026-05-28 起 AI Studio 新建立的金鑰改為 **auth keys**（https://aistudio.google.com/docs/api-key.md ），
  但**未說明字串外觀**。
- 本專案**已實測**：兩把金鑰對 `gemini-3.5-flash-lite` 的 `generateContent` 皆回 **HTTP 200**，
  所以可用；但「格式本身」仍無官方文件依據，此為實測結果非規格保證。
- **兩把金鑰不會增加額度**：官方「Rate limits are applied **per project, not per API key**」、
  且同專案所有金鑰用量合計。以多金鑰**規避**配額違反 Google APIs Terms 4(d)
  （https://developers.google.com/terms ）。故本專案只把它當故障備援。
- 免費方案的逐模型 RPD/RPM/TPM 精確數值**查不到官方公開數字**（官方已改為登入後動態顯示），不引用舊流傳數字。
- 免費方案條款：輸入／輸出會被用於改善 Google 產品，**不要送敏感資料**（本專案只送遊戲對話摘要）。

---

## 3. 全站改名（第 22 項）
- `<title>`、入口頁標題、`package.json` 描述一律為「**暴牙狼人殺**」；不得再出現「私人狼人殺」。

## 4. BGM（第 23 項）
- 素材：`public/audio/wolf-bgm.mp3`（由使用者提供的 `狼人殺BGM.mp3` 處理）。
- 處理：**裁掉最後 1 秒**（183.648s → 182.688s）＋**尾部 3 秒漸弱**（`afade out st=179.648 d=3`）；開頭不動。
- 播放：**登入進房後才開始**，循環播放，音量 0.34；回到輸入密碼畫面（含關房／被踢／離開／登出）立即停止。
- 全域靜音開關同時控制 BGM 與情境音效。**預設開啟**（BGM 是主要音樂），一鍵可全部關閉；
  瀏覽器 autoplay 限制由登入按鈕的使用者互動解除。
- 情境音效沿用前版 6 種（night／dawn／yourTurn／vote／win／message），與 BGM 並存。

## 5. 配色（第 24 項）
- 陰森低對比：墨綠炭黑底（`--bg:#0b0d0c`）、去飽和的暗磚紅／暗金／灰紫點綴。
- **禁止**舊版鮮豔色（`#6ea8fe`、`#3b82f6`、`#4ade80`、`#fbbf24`、`#f87171`、`#c4b5fd`、`#86efac`、`#fcd34d`）。

## 6. 檔案位置（第 26 項）
- 工作區：`/root/workspace/wolfgame-V3`
- 手機交付：`/sdcard/DSH-Go/狼人殺專案/wolfgame_V3`（與 `wolfgame_V1`、`wolfgame_V2` 並存，**不覆蓋、不改名**）
- 底線：`wolfgame_V1`、`wolfgame_V2`、`狼人殺BGM.mp3` 原檔**完全不動**。

## 7. 部署（第 27 項）
- **本次不部署**。只交付檔案與測試結果；Render 手動部署與手機實測留待使用者指示。

---

## 8. 本輪同時修正的既有 bug（誠實記錄）

**夜晚有人出局後，白天討論與投票被整段跳過。**
- 現象：`DAWN → LAST_WORDS（夜晚死者遺言）→ CHECK_WIN` 之後，`CHECK_WIN` 直接接回夜晚，
  **不進 `DAY_SPEECH`／`DAY_VOTE`**。
- 影響：只要狼在夜裡殺到人，村民就永遠沒有發言與投票機會，遊戲實質無法正常進行。
- 修正：新增 `RoomState.dayPhaseDoneThisRound`；`setupSpeech` 設為 true；`CHECK_WIN_DONE` 在
  尚未進白天時先進 `DAY_SPEECH`（並 `setupSpeech`），已進過白天才 `startNewRound`。
- 回歸：`tests/phase3-v3.test.mjs` 的 `V3-11` 固定此行為；`tests/ai.test.mjs` 以真實對局驗證
  一局能走完 夜→白天發言→投票→PK→勝負。

---

## 9. 完成定義
`typecheck`／`build`／`npm test`／`acceptance`／`audit` 全綠；金鑰與密碼明文掃描零命中；
前版第 1～18 項與 IP 封鎖不回歸；手機 `wolfgame_V3` 與工作區一致；**不部署**。

---

## 10. 高階玩法：靈魂互換（本輪新增）

### 10.1 主持人開關
- `GameConfig.soulSwap: boolean`，**預設 `false`（關閉）**。
- 只有主持人在 `WAITING` 階段可切換；開局後 `config` 快照凍結，中途不可改
  （與 `speechSeconds`、角色數量同一條規則）。
- 舊版前端若沒帶這個欄位，伺服端一律視為 `false`（`set_config` 內 `cfg.soulSwap = cfg.soulSwap === true`），
  不會因為快取舊頁面而擋下設定。

### 10.2 抽取時機與機率
- 從**第 1 天結束、進入第 2 夜之前**開始，**每一次「白天 → 夜晚」的轉換都抽一次**。
- 第 1 次（第 2 夜）**50%**，之後每次 **+5%**，上限 **100%**。
  - 第 2 夜 50%、第 3 夜 55%、第 4 夜 60% … 第 12 夜起 100%（必然發動）。
  - 機率表由 `shared/constants.ts` 的 `soulSwapChancePct(drawIndex)` 單一來源提供，
    前後端不得各自寫死數字。
- 對應關係：進入第 `r` 夜時 `drawIndex = r - 1`。
- **一局只會發動一次**：抽中並完成互換後 `soulSwapCount` 變成 1，**之後的夜晚不再抽取**。
  因此「每晚都抽、每次 +5%」指的是**直到抽中為止**；抽中就結束，不會一局換兩次以上。
- 抽取失敗不會公告（避免每次入夜都刷一條無意義訊息）；成功才公告一次。

### 10.3 誰被換、換什麼
- **只有存活玩家參與重抽**；已出局者的角色凍結不動。
  - 理由：出局者是用舊角色打完的，事後改寫會讓 `GAME_OVER` 的身分公開與實際經歷不符。
- **角色多重集合完全不變**（只是把同一批角色重新分配給存活玩家）。
  - 因此狼／好人的存活數量不變，**不可能因為一次互換就瞬間分出勝負**、也不會出現 0 狼殘局。
- 洗牌會盡量讓每個存活玩家都換到不同角色；但若板子上有重複角色
  （例如 2 個村民＋1 狼），「人人換」在數學上不可能，此時取「變動人數最多」的一次結果。
- 角色一換，**能力與陣營一起改變**：狼隊友名單、夜間可行動的相位、白天技能、
  查驗結果的可見性全部由 `role` 推導，投影時自動跟著換。

### 10.4 「跟人不跟角色」與「跟角色不跟人」的裁決
這是本功能最容易出錯的地方，逐條寫死：

| 資料 | 歸屬 | 互換後行為 |
| --- | --- | --- |
| 情侶 `lovers` | 人 | 留在原玩家身上（誰跟誰是一對不變） |
| 狼美人魅惑 `beautyCharmTarget` | 人 | 留在原玩家身上 |
| 白痴翻牌 `idiotRevealed` | 人 | 留在原玩家身上（翻過牌的人永遠失去投票權） |
| 禁言 `silencedNextDay` / `silencedThisDay` | 人 | 留在原玩家身上 |
| 幽靈私聊 `ghostPair` / `ghostUsed` 會話 | 人 | 會話不變（`ghostUsed` 屬角色資源，見下） |
| 替補標記 `substituteId` | 人 | 留在原玩家身上 |
| 烏鴉加票 `crowCurseForVote` | 人 | 留在原玩家身上（本來就每輪清空） |
| 預言家查驗歷史 `seerHistory` | 角色 | 搬到「換完之後持有預言家的人」 |
| 偵探查驗次數 `detectiveUsed` | 角色 | 跟著角色搬 |
| 騎士決鬥次數 `knightDuelUsed` | 角色 | 跟著角色搬 |
| 長老禁言次數 `elderSilenceUsed` | 角色 | 跟著角色搬 |
| 幽靈一次性私聊 `ghostUsed` | 角色 | 跟著角色搬 |
| 女巫解藥／毒藥 `witchSaveUsed` / `witchPoisonUsed` | 角色 | 全域單值，天然跟著角色 |
| 守衛／獄卒上一夜目標 `lastGuardTarget` / `lastJailTarget` | 角色 | 全域單值，天然跟著角色 |
| 白狼王自爆 `whiteWolfExploded` | 角色 | 全域單值，天然跟著角色 |

- 重複角色（例如 2 個預言家）的資源搬移，依**座位順序**配對，結果確定、可重現。
- 實作在 `server/game.ts` 的 `applySoulSwap()`；`startNewRound()` 在
  `clearNightForNewRound()` **之後**才抽，確保上一夜的暫存查驗結果不會被搬到新角色身上。

### 10.5 資訊邊界
- 公開公告只有一句中性文字：
  「「靈魂互換」發動：所有存活玩家的角色已重新分配，能力與陣營隨之改變。」
- 不公告誰換到什麼、不公告誰是狼、不公告抽了幾次才中。
- 每個玩家自己的新角色由既有的 `state_update` → `self.role` 送達，不需要新事件。
- 前端在對局頁顯示公開提示條：`⚠ 靈魂互換已發動 ×N`，提醒玩家重新確認能力。

### 10.6 測試專用開關（正式環境請勿設定）
- `SOUL_SWAP_ROLL=always` / `never`：強制抽取結果，僅供自動測試。
- `setSoulSwapRngForTest(fn)`：單元測試注入點，可記錄每次實際使用的機率百分比，
  用來驗證 50%→55%→60% 的遞增與「每晚都抽」。
- 兩者在正式執行時都不存在（環境變數未設定、注入點為 `null`），行為只由 `crypto.randomInt` 決定。

### 10.7 誠實標註
- 這是**自訂玩法**，不是任何官方狼人殺板子規則，沒有外部規則可查。
  上面 10.3／10.4 的每一條都是本專案依使用者指示所做的**裁決**，不是「查證結果」。
- 「角色隨機重新抽取」本專案實作為**保留角色多重集合的重新分配**，不是從完整牌堆重抽新牌。
  原因見 10.3：從完整牌堆重抽會讓狼數變動，可能一瞬間判出勝負或出現 0 狼／全狼殘局。
  若使用者要的是「狼數也會變」的版本，必須另外定義勝負與殘局規則。
