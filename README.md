# 遊戲室（wolfgame V47）

> **現行狀態（2026-12-26，V47 commit `54dcd99`）**：私人遊戲網站「遊戲室」，
> 三款可玩——狼人殺（派對 5～10 人／輕量 One Night 式 3～6 人）、
> 誰是臥底（4～10 人、80 組詞、Beta）、大富翁（2～6 人、原創 32 格、
> 速戰／標準、Beta）；第三張卡仍只寫「即將推出」。登入先進遊戲選擇頁、
> 按卡才入座；關房／被踢／離開只回選擇頁保留登入，只有選擇頁登出回登入頁。
> 聖誕季節主題現行強制套用（`src/theme.ts` 的 `SEASONAL_THEME='christmas'`，
> 舊 8 主題／BGM／logo 全保留，等管理人喊換回才切）。AI 模型
> `gemini-3.1-flash-lite`。大富翁平衡：同色組過半可蓋房（租金加倍需集齊）、
> 山頂別墅售價 4000／蓋房 3000、回合上限整輪走完才結算。投票不限時。
> 開發鎖站機制已於 V24 整套刪除。線上：https://wolfgame-dqvd.onrender.com
> （Render Free；部署狀態以 Render 後台與線上實查為準）。
>
> 本機整合測試（不需正式密碼）：非 production 可用 `ROOM_PASSWORD_SHA256`
> （自設臨時密碼的 SHA-256 雜湊）覆寫驗證、`AI_DELAY_SCALE`（0–1）縮短
> AI 節奏，配合 `TEST_PASSWORD` 跑 `npm test`／`npm run acceptance`；
> production 一律忽略這兩個開關。測試 import dist，先 `npm run build` 再測。
>
> **以下內容為 V4 起的歷史紀錄**，與現行狀態衝突時以上面這段、程式碼與
> `src/content/` 三份說明書為準；歷史段落中的輕量 3～4 人、舊模型名、
> 即將推出卡數量等皆為當時狀態，不要照著改現行程式。

單房間、文字輪麥的狼人殺網頁。前後端即時同步，伺服端全自動上帝（發牌、夜晚結算、白天輪麥、投票、勝負判定），前端以 `state_update` 的 `PublicState` 為唯一真值來源，自己不推導他人角色。入場需密碼門禁，最多 10 人入座，兩種模式：

- **派對模式**：5～10 人，完整夜間流程與全部角色（V4 把最少人數由 4 人**改回 5 人**）。真人不足 5 人時須開啟 AI 陪玩補位。
- **輕量模式**：3～6 人，One Night 式（一夜行動＋3 張中央牌、自由討論、同時投票一次定勝負）。

> 本專案狀態保存在**伺服器記憶體**（單例 `RoomState`）。這對免費部署的休眠／重啟行為影響很大，請務必讀「15.6 休眠與保活」與「查證更正與爭議」h 點；另注意**應用程式本身的 20 分鐘閒置清空**與 Render Free 的 15 分鐘休眠是兩個不同觸發點，見第八節與「本次改版功能與操作」。

> **本次改版（2026-11）**：登入狀態機、最少開局 4 人與快速 4 人板子、同 IP 連線上限放寬到 10、主持人關閉房間／踢人、個人換暱稱／離開、閒置清空與座位 TTL、session epoch、多項 Bug 修復。完整對照見「十二、本次改版功能與操作」。

---

## 一、技術棧

- **執行環境**：Node.js ≥ 20（LTS；Oracle init.sh 裝 Node.js 22 LTS）。
- **後端**：Express 4（HTTP `/api/login`、`/api/health`、`/api/logout`、dev-only `/api/test/reset`）、Socket.IO 4（即時事件）。
- **前端**：React 19 + Vite 7 + TypeScript（ESM，`"type": "module"`）。登入採明確狀態機（`idle / loggingIn / joining`），解決過去「輸入一次後跳出連線中斷、必須填兩次」。
- **安全**：SHA-256 密碼雜湊 + `timingSafeEqual`、以 `JWT_SECRET` 簽章的 session cookie（附 **session epoch**，關閉房間／閒置清空／重啟後舊 cookie 失效）、IP 登入失敗永久封鎖（密碼錯誤**超過 5 次**，即第 6 次，直接靜默切斷該 IP 的所有 HTTP／Socket.IO 連線，不回狀態碼、不回訊息、不再服務；`MAX_ATTEMPTS=5`，無 15 分鐘視窗）與連線數限制（**同 IP 10 條**、`MAX_TOTAL=20`）、伺服端視角裁剪（`projectStateFor`）。
- **共用契約**：`shared/types.ts`、`shared/constants.ts`；`CONTRACT.md` 為內部介面契約。本次改版常數：`MIN_PLAYERS=5`（派對模式）、`SMALL_MIN_PLAYERS=3`／`SMALL_MAX_PLAYERS=6`（輕量模式）、`MAX_PER_IP=10`、`IDLE_RESET_MS`（20 分）、`WAITING_SEAT_TTL_MS`（2 分）、`PRESET_QUICK_5`（舊 `PRESET_QUICK_4` 僅保留常數相容）。
- **部署**：Oracle Cloud Always Free ARM + Cloudflare Tunnel（首選）／**Render Free Web Service（保底，目前實際上線）**。現行對外網址 `https://wolfgame-dqvd.onrender.com`。

## 二、本地啟動

```bash
npm ci                 # 依 lockfile 安裝依賴
npm run typecheck      # 前後端 TypeScript 型別檢查（建議放在 build 前）
npm run build          # = build:server (tsc) + build:client (vite build)
npm test               # node --test tests/*.test.mjs
npm run acceptance     # 第 12 節自動驗收（需先 npm run build，詳見第九節）
npm run dev            # 開發模式：同時跑 server + Vite（詳見 scripts/dev.mjs）
npm start              # production 啟動：node dist/server/server/index.js
npm run audit          # npm audit --omit=dev
```

建議的完整順序：`npm ci` → `npm run typecheck` → `npm run build` → `npm test` → `npm run acceptance`。

本地預設 `http://localhost:3000`，健康檢查 `GET /api/health` 應回 200。

`npm test` 與 `npm run acceptance` 的正向登入／完整對局案例需要正確密碼，請用 `TEST_PASSWORD='<正確密碼>' npm test`／`TEST_PASSWORD='<正確密碼>' npm run acceptance` 注入（**不寫死在任何檔案**）；未注入時該些案例明確輸出 SKIP，其餘仍全數執行。僅 `NODE_ENV=development` 才存在的 `POST /api/test/reset` 供驗收案例重置記憶體房間，production 無此端點。

測試檔案（以 repo 當下實際存在者為準）：

- `tests/unit.test.mjs`：純函式規則單元測試（含 session epoch、revokedSessions、`MIN_PLAYERS=5`、陣營驗證、預言家查驗歷史、`allActionsSubmitted` 空行動也算提交、連線常數等）。
- `tests/small-mode.test.mjs`：V4 輕量模式測試（常數、開局條件、配牌、無夜晚流程、單次投票勝負、0 狼和平村、平票、狼人不互見、AI 補位上限、真實 3 人 socket 對局）。
- `tests/v4-ui.test.mjs`：V4 第二／三輪（模式改名、說明書／版權入口、狼頭標誌、BGM 分軌、無按鈕音效、表情符號、不滾動版面、自動捲動）靜態檢查。
- `tests/ai-behavior.test.mjs`：AI 行為（不重複發言、依對話改變投票、狼人不投隊友、預言家依查驗投票、不洩漏 AI 身分、角色能力進提示）。
- `tests/full-game.test.mjs`：真實完整對局整合測試（跑到 `GAME_OVER`）。
- `tests/room-lifecycle.test.mjs`：本次改版新增的房間生命週期整合測試（登入狀態機、關閉房間、踢人、離開、閒置清空、座位 TTL、同 IP 連線上限等），由測試隊員提供。

**密碼明文零出現**：任何檔案、註解、log、測試、README、env 都不含正確密碼；測試只從 `process.env.TEST_PASSWORD` 取得。

## 三、環境變數

| 變數 | 說明 |
| --- | --- |
| `PORT` | 監聽埠。本地／Oracle 為 `3000`；Render Free 預設 `10000`，且須 bind `0.0.0.0`。 |
| `NODE_ENV` | `production` 時啟用正式行為；**production 若缺 `JWT_SECRET` 會拒絕啟動**。 |
| `JWT_SECRET` | Session 簽章密鑰。用 `openssl rand -hex 32` 產生，至少 32 字元，**不得提交**。 |
| `TEST_PASSWORD` | 僅供 `npm test` 與 `npm run acceptance` 的正向登入／完整對局測試注入（見第九、十二節），平時不需設定；**任何檔案都不含正確密碼**。 |
| `IDLE_RESET_MS` | 房間閒置清空門檻，預設 20 分鐘（`20 * 60 * 1000`）。沒有任何已入座玩家在線達此時間即清空房間與登入狀態；測試可用較小值覆寫。 |
| `WAITING_SEAT_TTL_MS` | 等待大廳斷線座位保留時間，預設 2 分鐘。遊戲中斷線不套用（保留座位供重連）。 |

複製 `.env.example` 為 `.env` 後自行填值；`.env` 已在 `.gitignore`。**密碼永遠不出現在任何檔案、註解、log、測試、README 或 env 中**；設定檔中僅允許 `JWT_SECRET` 與 `PORT`（其餘為選填覆寫值）。

> ⚠️ **GitHub PAT 不得寫入任何檔案**。Public Git Repository 部署若用 PAT 推送遇到 `Invalid username or token`，請改用 GitHub API 或請使用者重新產生 PAT，token 只存在於操作當下，不入庫、不寫進 README／`.env`。

---

## 四、查證更正與爭議（最重要）

> 依 workspace 規範，本章主動指出原指令與官方文件不一致之處。所有結論皆經官方文件查證；**有爭議或無法靜態驗證者，明確標註不可直接參考**。查證日期：2026-11。

### a. Oracle Always Free 規格三處互相矛盾

- 官方 [Always Free Resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) 明載：`VM.Standard.A1.Flex` 每月免費 **1,500 OCPU 小時 + 9,000 GB 小時**，對 Always Free 租戶「equivalent to **2 OCPUs and 12 GB of memory**」；Block Volume **200 GB**（開機磁碟與區塊磁碟合計，預設開機磁碟 50 GB）。
- 原指令寫「**4 核 24GB**」——與上述官方數字不符（應為 2 OCPU / 12 GB）。
- [Oracle Arm 行銷頁](https://www.oracle.com/cloud/compute/arm/) 又寫「Get a free **64-core** flexible VM」，內文另有「flexible VMs with **up to 80 cores**」「bare metal with 160 cores」等**付費／整體平台**規格描述，與 Always Free 配額是不同層次的東西。
- **三者互相矛盾，標註：以 OCI Console 當下顯示的 Always Free 配額為準**（Console → Governance & Administration → Tenancy Management → Limits, Quotas and Usage），行銷頁與舊資料不可直接參考；同一文件也提醒 A1 常見「out of host capacity」需換 availability domain 或稍後重試。
- 官方並明載**閒置回收**：連續 7 天內 CPU 95 分位 < 20%、網路 < 20%、記憶體 < 20%（記憶體項僅 A1）即可能被 Oracle 回收。**需定期有真實流量**，不能註冊完就放著。

### b. 【實質修正】Render 保底方案技術上不能配 Cloudflare Tunnel

- [Render Free 官方文件](https://render.com/docs/free) 明載：Free Web Service **不支援 SSH / Shell access**（「Free web services don't support … Shell access via SSH or the Render Dashboard」）。既然無法登入主機執行 `cloudflared`，**就不可能在 Render Free 上跑 Cloudflare Tunnel**。
- Render 本身已自帶：負載平衡器 TLS 終止、HTTP→HTTPS 導向（[Web Services](https://render.com/docs/web-services)）、[Custom Domains](https://render.com/docs/custom-domains) 自動簽發／續期憑證、[WebSocket](https://render.com/docs/websocket) 支援。
- **故保底路線修正為**：Render Custom Domain + 在 DNS 加 **CNAME 指向 `onrender.com`**，不用 Tunnel、不用 nginx。這是對原指令 15.1「Render + Cloudflare Tunnel」保底組合的**實質修正**；Cloudflare Tunnel 只適用 Oracle／自有 VM（有 SSH 者）。
- 附帶：Render 的 `PORT` 預設 `10000`，見 f 點。

### c. Dashboard token 與 config.yml 互斥（二選一）

- 步驟四、五的 **Dashboard token 遠端管理模式**：在 Zero Trust → Tunnels 建立 `wolfgame`、複製 token，於伺服器執行 `cloudflared service install <TOKEN>`，Public Hostname／ingress 規則全部在 Dashboard 維護。
- `deploy/cloudflared/config.yml` 是 **本地管理模式**：需要 **tunnel UUID + `credentials-file`**，且依 [Configuration file 官方文件](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/configuration-file/)「Configuration files that contain ingress rules must always include a catch-all rule that concludes the file」——ingress 必須有 catch-all `service: http_status:404`（本專案設定檔已含）。
- **明確寫：二選一。** 兩者不要同時設定；選 config.yml 本地管理模式時，請跳過步驟四、五的 token / Public Hostname 操作。
- 補充查證：Cloudflare 文件已搬遷，新路徑 `https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/configuration-file/` 亦回 200 且內容相同；原指令給的 `/tunnel/features/locally-managed-tunnels/configuration-file/` 目前仍可用（重定向／鏡像）。

### d. Cloudflare Free 不支援子網域獨立 zone / Partial CNAME setup

- [Subdomain setup](https://developers.cloudflare.com/dns/zone-setups/subdomain-setup/) 的 Availability 表：Free / Pro / Business 皆 **No**，**僅 Enterprise = Yes**（此處修正原指令「Enterprise/Business」之說法：目前官方文件為「僅 Enterprise」，Business 不支援）。
- [CNAME setup (Partial)](https://developers.cloudflare.com/dns/zone-setups/partial-setup/) 的 Availability 表：Free / Pro = No，**Business / Enterprise = Yes**。因此 Free 方案兩條路都走不通。
- [Cannot add domain](https://developers.cloudflare.com/dns/zone-setups/troubleshooting/cannot-add-domain/) 的錯誤碼：**1093 / 1116** = 誤填子網域而非 apex（「You may have entered a subdomain instead of the apex domain」）；**1049** = 網域未註冊／查不到註冊資料（另有 **1099** = 明確要求提供 root domain 而非 subdomain）。Cloudflare 要求提供的是**可註冊的 apex / root domain**，且 TLD 必須在 [Public Suffix List](https://publicsuffix.org/list/) 上。
- **結論**：`wolfgame.tw.kg` 這類名稱必須被 Public Suffix List 視為「可註冊 apex」才能用 Full setup 改 NS；若被拒（1093/1116/1049/1099），給退路：① 改用別的後綴或自己持有的可註冊網域；② 直接走 **Render CNAME**（保底路線），不必糾結 Cloudflare 改 NS。
- 補充：Full setup 改 NS 前若註冊商啟用 DNSSEC，須先關閉，否則會 `SERVFAIL`／卡在 Pending（同一 Cannot-add-domain 文件）。

### e. Cloudflare 代理後真實 IP 必須用 CF-Connecting-IP

- [Cloudflare HTTP headers](https://developers.cloudflare.com/fundamentals/reference/http-headers/) 明載：`CF-Connecting-IP` 提供連到 Cloudflare 的客戶端 IP；官方建議「look at `CF-Connecting-IP` … instead of `X-Forwarded-For`」（後者可能是逗號串且可被附加偽造）。
- **否則所有玩家會被算成同一 IP**（Cloudflare edge IP），導致本專案第 14 節的登入速率限制（`MAX_ATTEMPTS=5`）與連線數限制（本次改版後 **`MAX_PER_IP=10`** / `MAX_TOTAL=20`）誤判，正常人會被誤鎖。同 IP 上限由 5 放寬到 10，正是為了解決「同一個 WiFi 第 6 人進不來」；但標頭沒設好時，10 人仍可能被算成同一 IP 而誤鎖。
- 本專案 `server/security.ts` 已優先讀取此標頭（`getClientIpFromRequest` / `getClientIpFromSocket`）；`deploy/nginx.conf` 亦轉發 `$http_cf_connecting_ip`。使用 Tunnel 時 cloudflared 亦會帶上該標頭。

### f. Render 預設 PORT = 10000，不是 3000

- [Web Services](https://render.com/docs/web-services)：「The default value of `PORT` is `10000` for all Render web services」，且 **必須 bind `0.0.0.0`**（Render 保留 18012/18013/19099 不可用）。
- 因此 `render.yaml` 設 `PORT: 10000`；而 `config.yml` 的 `service: http://localhost:3000` **僅 Oracle／本地適用**，兩者不可混用。`.env.example` 已分別標註。

### g. DnsNeko 後綴無法靜態驗證

- 實測 [https://www.dnsneko.com/](https://www.dnsneko.com/) 靜態頁**只回傳標題**（「DnsNeko - 免費域名註冊」），沒有可查證的後綴清單／條款／API 文件。`co.ink`、`zh.kg`、`os.kg`、`tw.kg` 是否仍在供應、是否可改 NS、是否被 PSL 收錄，**無法從官網靜態頁驗證**。
- **標註：需註冊後確認，不可直接參考**；以註冊後後台實際提供的 NS／可改 NS 設定為準。若後綴不可用，走 d 點退路。
- 依原指令：**不建議** Freenom、TWNIC 免費 `.tw`、Koyeb、Fly.io。

### h. Render Free 會休眠

- [Render Free](https://render.com/docs/free)：**15 分鐘**無任何 inbound HTTP 請求或 WebSocket 訊息即 spin down；下一次請求／新 WebSocket 連線觸發冷啟動，約 **1 分鐘**（期間顯示 loading page）。
- 休眠後**本地檔案系統變更全部遺失**（ephemeral filesystem）。本專案狀態在記憶體，**必然丟局**；防重啟丟局（快照／托管）屬 **Phase 2 Redis** 待辦。
- 另有 **750 Free instance hours / 月**上限（用完暫停至下月）、可能**隨時重啟**、出站流量／build pipeline 分鐘數計入每月免費額度。
- 因 WebSocket 訊息也算 inbound traffic，遊戲進行中不會休眠；但開局前／散場後會。見 15.6。
- **本次改版補充**：應用程式另有 20 分鐘閒置清空（`IDLE_RESET_MS`），與此處 15 分鐘平台休眠是不同觸發點；在 Render Free 上通常 15 分鐘休眠先發生，20 分鐘 timer 來不及跑。詳細對照見第八節，勿混為一談。

---

## 五、兩套路線與切換條件

| | 首選 | 保底 |
| --- | --- | --- |
| 組合 | DnsNeko `tw.kg` + Oracle Cloud Always Free **ARM** + Cloudflare Tunnel | DnsNeko `tw.kg` + **Render Free Web Service** + CNAME 指向 `onrender.com` |
| 信用卡 | 需要（Oracle 註冊身分驗證用，**不扣費**） | **不需要** |
| SSH | 有（可跑 cloudflared / init.sh） | **無**（因此不用 Tunnel） |
| 休眠 | 不會（但有 7 天閒置回收風險，見 a 點） | **會**（15 分鐘無流量即休眠，見 h 點） |
| 狀態 | 記憶體，VM 不重啟就不丟 | 記憶體，休眠／重啟必丟局 |
| 設定檔 | `deploy/oracle/init.sh`、`deploy/cloudflared/config.yml` | `render.yaml` |

**切換條件（明確）**：Oracle 註冊需信用卡驗證且常有風控；**若 Oracle 註冊失敗，直接切到 Render**，不要卡在註冊流程。反之若不想管 VM 也直接選 Render，但要接受休眠與丟局。

### 目前實際上線：Render Free（保底路線）

- **對外網址**：`https://wolfgame-dqvd.onrender.com`（Render 提供的 `onrender.com` 子網域；若另綁 Custom Domain 再依 b／f 點加 CNAME，見步驟 5）。
- **原始碼來源**：**Public Git Repository only**（公開 Git 倉庫 URL）。Render 以「Public Git Repository」方式連來源，不是連 GitHub 帳號授權的私有 repo。
- **部署方式**：**只能手動部署**。推完 commit 後，到 Render Dashboard 該服務按 **「Deploy latest commit」**（或 Manual Deploy）才會重新建置；**沒有自動部署、沒有 auto-deploy webhook**。請養成「push 完按一下 Deploy latest commit」的習慣，否則線上會停在舊版。
- **永不綁付款**：本專案維持 **Free plan**，不加信用卡、不升級付費方案、不啟用需綁卡的加值項目。Free 的限制（15 分鐘休眠、750 小時/月、可能隨時重啟）見 h 點；這些限制是本專案刻意接受的取捨。
- **推送注意**：若 `git push` 使用 PAT 時出現 `Invalid username or token`，代表該 token 無效或權限不足。可改用 GitHub API 上傳／更新檔案，或請使用者重新產生 PAT；**token 不得寫入任何檔案、`.env`、README 或 commit 訊息**。
- 設定 `JWT_SECRET`（步驟 7）後才會通過 production 啟動檢查；`PORT` 由 Render 給（預設 10000），見 f 點。

---

## 六、可自動化產出 vs 需手動完成

### 可自動化產出（本 repo 已提供）

- `deploy/cloudflared/config.yml`：本地管理模式 Tunnel 設定（佔位需手填）。
- `deploy/oracle/init.sh`：Ubuntu 22.04 ARM 冪等初始化（Node LTS / npm / pm2 / cloudflared / clone / build / pm2 啟動）。
- `deploy/nginx.conf`：直接部署時的反向代理範例（Tunnel 情境不需要）。
- `render.yaml`：Render Blueprint。
- `.env.example`：`PORT` 與 `JWT_SECRET` 說明。
- `scripts/acceptance.mjs`：第 12 節自動驗收（自行 spawn 建置好的伺服器，每個案例前重置乾淨房間）。
- `tests/unit.test.mjs`、`tests/full-game.test.mjs`：純函式規則單元測試＋真實完整對局整合測試（`npm test`）。
- `tests/room-lifecycle.test.mjs`：本次改版新增的房間生命週期整合測試（關閉房間／踢人／離開／閒置清空／座位 TTL／登入狀態機／同 IP 上限），由測試隊員提供。

### 需手動完成（一律不可自動化）

註冊帳號、申請網域、改 NS、DNS 生效等待、Zero Trust 建 Tunnel 與 token、Oracle 開機器與下載 SSH 金鑰、Render 建服務與**每次手動按 Deploy latest commit**、Dashboard 填 `JWT_SECRET`、瀏覽器最終確認。以下 15.4 八個步驟逐項列出。

### 15.4 需使用者手動完成的 8 個編號步驟

1. **DnsNeko 註冊並申請 `tw.kg` 子網域**，記下後台提供的 NS 紀錄。（g 點：後綴可用性需註冊後確認。）
2. **Cloudflare 新增站點選 Free**，把 DnsNeko 後台的 NS 改成 Cloudflare 給的兩條 nameserver。（d 點：必須是可註冊 apex；若出現 1093/1116/1049/1099，改後綴或走 Render CNAME；改 NS 前先關 DNSSEC。）
3. **等 DNS 生效**（可用 `dig +short ns` 或 whatsmydns.net 確認，必要時清公眾 DNS 快取）。
4. **Zero Trust → Tunnels 建 `wolfgame`、複製 token、伺服器跑 `cloudflared service install <TOKEN>`**。
   > 標註：**僅 Oracle 路線**；若選 `config.yml` 本地管理模式（填 UUID + credentials-file）則**跳過此步**。Render 路線無 SSH，不做此步。
5. **Public Hostname 設子域名 `wolfgame`、網域選 `tw.kg`、類型 HTTP、URL `localhost:3000`**。
   > 標註：與步驟 4 同屬 **Dashboard token 遠端模式**；與 `config.yml` 本地模式**二選一**。Render 路線改為：Render Dashboard → Custom Domains 加網域 → 在 DNS 加 **CNAME 指向 `onrender.com`** 並按 Render 指示驗證。
6. **Oracle**：建 ARM `VM.Standard.A1.Flex` + Ubuntu 22.04 映像、下載 SSH 私鑰、連上後 `export REPO_URL=...` 再跑 `deploy/oracle/init.sh`；**或 Render（目前實際採用）**：以 **Public Git Repository** 方式填入公開倉庫 URL、由 `render.yaml` 建立 Blueprint／Web Service，之後每次更新都要**手動按「Deploy latest commit」**，並維持 Free plan、永不綁付款。若 `git push` 的 PAT 出現 `Invalid username or token`，改用 GitHub API 或重新產生 PAT，token 不入庫。
7. **手動設定 `JWT_SECRET`**：`openssl rand -hex 32` 產生（≥32 字元），寫入 `.env` 或 Render Dashboard 的 Secret / pm2 環境，**不可提交**。
8. **瀏覽器訪問對外網址確認**：目前實際上線為 `https://wolfgame-dqvd.onrender.com`（若已完成自訂網域則為 `https://wolfgame.tw.kg`）。確認入場頁正常、HTTPS 憑證有效（無警示）、devtools 無連線錯誤，再實際開一局。Render Free 首次訪問可能先看到 loading page，等約 1 分鐘喚醒後再測。

---

## 七、15.5 對外連線與路徑約定

- 前端 `src/socket.ts` 匯出 `export const socket = io();`——**相對路徑**，唯一連線點，自動沿用頁面同源的 HTTPS / WSS，不硬編碼 host 或 IP。
- **Cloudflare Tunnel 預設支援 WebSocket，不需額外設定**（Socket.IO 的 Upgrade 會被一併代理）；`originRequest.connectTimeout: 30s` 已給寬。
- 相反的 Nginx 案例在 `deploy/nginx.conf`：`proxy_http_version 1.1`、`Upgrade` / `Connection "upgrade"`、`proxy_read_timeout 300s`、`proxy_send_timeout 300s`（**≥300s**）、並轉發 `CF-Connecting-IP`。
- 所有對外連結與 API 路徑一律用**相對路徑或環境變數**，不得硬編碼 host / IP。`config.yml` 的 `localhost:3000`、Render 的 `10000` 都由各自設定檔管理，不進程式碼。

## 八、15.6 休眠與保活（含兩個不同閒置機制的誠實對照）

- **Render Free 休眠（平台層）**：15 分鐘無 HTTP 或 WebSocket 流量即休眠；冷啟動約 1 分鐘；休眠後記憶體狀態全丟（必丟局）。Oracle 不會休眠，但有 7 天閒置回收風險（a 點）。
- **應用程式 20 分鐘閒置清空（應用層，本次改版新增）**：沒有任何已入座玩家在線滿 `IDLE_RESET_MS`（預設 20 分鐘），伺服端主動 `hardResetRoom`——清狀態、`bumpSessionEpoch()` 讓舊 cookie 失效、廣播 `room_closed{reason:'idle_reset'}`、斷開所有連線。
- **兩者觸發點不同，請勿混為一談**：
  - Render 是「平台把整台 instance 停掉」，看的是**有沒有任何 inbound traffic（含 HTTP 與 WebSocket 訊息）**，15 分鐘；清的是**整個 process 的記憶體**，連計時器一起消失。
  - 應用 idle timer 是「伺服端自己還活著，但沒有任何已入座玩家在線」，20 分鐘；清的是**房間狀態與登入**，process 仍在跑。
  - 因此在 Render Free 上，**15 分鐘平台休眠通常會先發生**，應用程式的 20 分鐘 timer 根本來不及觸發（instance 已被停掉）。兩者結果「等價」（都是舊局不見、舊登入失效），但**成因與時間點不同**；在自有 VM／Oracle 上才會真的看到 20 分鐘 idle reset。不要把「20 分鐘閒置清空」誤解成「Render 會等 20 分鐘才清」。
- **開局前 5 分鐘由一位朋友先訪問網址喚醒**，等 loading page 消失、入場頁可操作再邀其他人進來。
- **可選前端心跳**：本專案協定已有 `heartbeat` / `heartbeat_ack` 事件。建議**僅在 `WAITING` 且有人在線時每 10 分鐘送一次**（低於 15 分鐘門檻即可）；**遊戲進行中靠 WebSocket 訊息本身保活，不額外送心跳**，避免干擾輪麥與計時。心跳只能避免平台休眠，不能阻止應用 idle timer（後者看的是「已入座玩家在線」）。
- 防重啟丟局（狀態快照／斷線托管）屬 **Phase 2 Redis**，Phase 1 不做。

---

## 九、第 12 節驗收清單逐項對照

以下為純條列。驗證分兩層：`scripts/acceptance.mjs`（單連線、逐項對照第 12 節）與 `tests/*.test.mjs`（`npm test`，含真實完整對局，以及本次改版新增的 `tests/room-lifecycle.test.mjs` 房間生命週期整合測試）。另外數項必須部署後人工確認。執行：

```bash
npm ci
npm run typecheck
npm run build
TEST_PASSWORD='<正確密碼>' npm test           # 單元 + 完整對局 + 房間生命週期
TEST_PASSWORD='<正確密碼>' npm run acceptance # 逐項 PASS/FAIL/SKIP
# 未設定 TEST_PASSWORD 時，正向項目會明確輸出 SKIP，而非假裝 PASS。
```

**`npm test` 實際跑過的規則（不是 SKIP）：** `tests/unit.test.mjs` 以純函式狀態機驗證 `verifyPassword`（時序安全）、速率限制 5 次（第 6 次密碼錯誤即永久封鎖該 IP）與成功清除、JWT 簽驗與竄改、**session epoch（bump 後舊 token 失效）**、**revokedSessions（revoke/isRevoked/clear）**、`validatePayload` 長度邊界（20/500/64）、`projectStateFor` 六種視角與 `GAME_OVER` 身分公開／`dead_chat` 裁剪、屠邊與屠城勝負、同守同救 `die`/`live`、獵人被毒不可開槍／被刀可開槍、女巫雙藥、平票 PK、`clearNightForNewRound` 保留標記、`canStartGame`（含 **`MIN_PLAYERS=4`**：3 人不可開、4 人可開、**陣營驗證：0 狼／0 神／0 民皆被擋**）、**預言家查驗歷史跨晚累積與 `RESET_GAME` 清空**、**`allActionsSubmitted` 空查驗也算提交**、連線常數（`MAX_PER_IP=10`、`MIN_PLAYERS=4`、`PRESET_QUICK_4`＝1 狼 1 神 2 民共 4 張）；`tests/full-game.test.mjs` 以真實 socket 完成「登入→入座→準備→配置→開局→夜晚行動→輪麥→投票→出局→勝負」，驗證開局後 `state_update` 不含他人角色、狼人可見隊友／刀人而平民不可見、女巫同夜雙用回 `WITCH_DOUBLE_USE`、投票階段發言被拒、出局者 `public_speech` 被拒而 `dead_chat` 可用且存活者看不到、每階段逾時自動推進不卡局、勝負判定與 `GAME_OVER` 全員身分公開（`game_over.roles` 同份）。

**由 `scripts/acceptance.mjs` 自動驗證（輸出 PASS/FAIL/SKIP 與總計，任何 FAIL 時 `process.exitCode=1`）：**

- 伺服器啟動且 `/api/health` 回 200 — 自動。
- 錯誤密碼無法進入（`POST /api/login` 回 401）— 自動。
- 前 5 次密碼錯誤回 401 `BAD_PASSWORD`；同一 IP 第 6 次錯誤觸發永久封鎖，伺服器直接靜默切斷連線（無 429、無新訊息、不再服務該 IP） — 自動。
- 正向登入（正確密碼由 `process.env.TEST_PASSWORD` 注入；未設定明確輸出 SKIP）— 自動／SKIP。
- 登入成功後該 IP 失敗計數被清除 — 自動（依賴正向登入）。
- 重新整理恢復（同一 cookie 新建連線 resume，`joined.resumed === true`）— 自動（依賴正向登入取得 cookie）。
- 第 11 人無法入座（`SEAT_FULL`）— 自動（每個案例前呼叫 `POST /api/test/reset` 確保乾淨房間，避免座位互相污染）。
- 暱稱 > 20 字被拒、發言 > 500 字被拒 — 自動。
- 配置總數不等開局禁用（`canStart: false`）— 自動。
- WAITING 狀態 `PublicState` 不含他人角色（**RoleId 枚舉精確比對**，白名單：`self.role`、`config/configDraft.roles[].roleId`、僅 `GAME_OVER` 的 `revealedRoles`；`'wolf'` 是 Camp、`'NIGHT_WOLF'` 是 Phase，不算 RoleId）— 自動。
- 非持麥者 `speak` 被拒（`NOT_YOUR_TURN`）— 自動。
- 需完整對局的項目（開局後視角、狼人／平民差異、投票禁言、出局者頻道、逾時推進、獵人毒殺、女巫雙藥、勝負全員身分）在 acceptance 明確輸出 SKIP 並指向 `tests/full-game.test.mjs` — **這些已由 `npm test` 完整對局實際跑過，不是未驗證**。
- **本次改版新增的房間生命週期**（登入狀態機不重填兩次、關閉房間／踢人／離開、舊 cookie 失效、閒置清空、座位 TTL、`connect_error` 同 IP 上限 10、`/api/logout`）主要由 `tests/room-lifecycle.test.mjs` 涵蓋；`TEST_PASSWORD` 未設定時，acceptance 對此類項目明確輸出 SKIP 並指向該測試，**不假裝 PASS**。

**必須部署後人工確認（無法在本機自動驗證）：**

- 外部 HTTPS 可訪問、憑證有效且無瀏覽器警示（步驟 8）。
- 外部 `wss://` WebSocket 升級成功、devtools Network 可見 101 Switching Protocols 且有 `state_update`。
- Render 冷啟動：休眠後首次訪問的 loading page 與約 1 分鐘喚醒時間。
- `pm2` / `systemd` 開機自啟：`sudo reboot` 後 `pm2 ls` 仍有 `wolfgame`、`curl /api/health` 回 200。
- Cloudflare 代理後真實 IP 正確（不同朋友用不同網路進房，確認未被誤判為同一 IP 而觸發速率／連線數限制）。
- Oracle 7 天閒置回收風險：定期有真實流量。

**瀏覽器 devtools 檢查 `state_update` 不含他人角色（操作方式）：**

1. 開兩～三個不同瀏覽器／無痕視窗，各自入場並入座，開局。
2. 每個視窗按 F12 → **Network（網路）** → 篩選 **WS**（WebSocket）→ 點該連線 → **Messages／訊息** 分頁。
3. 觀察伺服器推送的 `state_update` 訊框，展開 JSON：
   - `seats[]` 每筆只能有 `index / playerId / nickname / online / ready / alive / isHost`，**不可出現 `role`**。
   - `self.role` 只能是**自己**的角色；`privateInfo` 只含自己角色該看的欄位。
   - `revealedRoles` 在遊戲進行中必須是 `null`，僅 `GAME_OVER` 才非 null。
4. 也可在 **Console** 執行監聽（前端已匯出 socket 時）：`socket.on('state_update', s => console.log(JSON.stringify(s)))`，逐一比對。
5. 任一視窗的訊框出現他人 `role` 即為**不合格**，回報給 server-owner／game-owner。

---

## 十、npm audit 提醒

部署前後定期執行：

```bash
npm run audit          # npm audit --omit=dev
```

若有 high / critical advisory，先 `npm audit fix`（注意可能動到 lockfile，需重新 `npm ci` 與 `npm run build` 驗證），再重新跑 `npm run acceptance`。免費方案資源有限，別把已知漏洞帶上線。

## 十一、Phase 2 / Phase 3 待辦

- **Phase 2**：斷線重連托管（狀態快照）、**Redis 狀態快照**（防 Render 休眠／重啟丟局，見 h 點）、上警警徽（sheriff）流程、`SHERIFF_ELECTION` 從「保留但跳過」改為實作。
- **已完成（第二階段角色解鎖）**：`shared/constants.ts` 中原本 `implemented: false` 的 13 個註冊位（白痴、騎士、熊、禁言長老、烏鴉、白狼王、狼美人、狼王、隱狼、投票村民、偵探村民、替補村民、丘比特）已全數解鎖並完整實作規則、伺服端結算、前端操作與測試，詳見「十三、第二階段角色解鎖」。
- **Phase 2 / 3 其餘待辦**：覆盤（歷史回放／`history` 匯出）、多房間、觀戰模式。
- 心力允許時擴充更多板子組合與長局回放（`tests/full-game.test.mjs` 已可跑完整一局；`npm test` 的實際項目數以當下 `node --test tests/*.test.mjs` 輸出為準）。

---

## 十二、本次改版功能與操作（2026-11）

> 本節為改版對照，供工程師與自己查閱；給一般玩家的白話版見手機說明書 `/sdcard/Download/DSH-Go/狼人殺網頁_作品說明書.txt`。以下依實際落地情形據實撰寫，**尚未完成的項目會標註，不假裝已上線**。

### 1. 登入狀態機（修「必須填兩次」）

- 前端 `App.tsx` 集中管理 `authPhase: 'idle' | 'loggingIn' | 'joining'`，並用 `useRef` 保存最新值與 `intentionalDisconnect` flag，避免 stale closure。
- 流程：`POST /api/login`（`credentials: 'same-origin'`）→ 成功後若已連線則 `disconnect()`，**等 `disconnect` 事件後才 `connect()`**（用 `pendingReconnect` ref，不連續呼叫）→ `connect` 後才 `emit('join', {})` 讓伺服端用 cookie resume。
- 過去「輸入一次後跳出連線中斷、必須再填一次」的原因，是登入過程中的重連被誤判成異常斷線；現在 `loggingIn` / `joining` 期間的 `disconnect` **不顯示錯誤、不重設表單**，只有 `idle` 且非主動斷線且已 joined 才顯示「連線已中斷，正在重新連線…」。
- 登入失敗**保留暱稱與密碼欄位**（欄位由 `Entry.tsx` 自己持有，進房後元件卸載才消失）；兩個輸入框加 `autoComplete="off"`，密碼不寫入 localStorage / sessionStorage / log。
- 新增 `connect_error` 顯示：訊息含「連線數過多」→「同一網路連線數過多，請稍後再試」；「伺服器已滿」→「伺服器已滿，請稍後再試」；其餘→「無法連線至伺服器，請稍後再試」。錯誤碼 `TOO_MANY_CONNECTIONS` / `SERVER_FULL` 由 handshake 透傳。
- `state_update` 時清除舊錯誤橫幅（避免錯誤一直掛著）。

### 2. 最少開局 4 人與快速 4 人板子

- `MIN_PLAYERS` 由 **5 改為 4**（`MAX_PLAYERS` 仍 10），開局範圍 **4～10 人**。
- 新增 `PRESET_QUICK_4`：**1 狼、1 預言家、2 村民**（共 4 張），`ConfigPanel` 提供「載入快速 4 人」一鍵載入。
- `canStartGame` 新增**陣營驗證**：屠邊（`slaughter_side`）須狼 ≥1、神 ≥1、民 ≥1；屠城（`slaughter_all`）須狼 ≥1 且好人 ≥1；`0 狼 / 0 神 / 0 民` 直接擋下並給明確理由，且在 `notReady` 檢查之前。
- `assertConfigTotal` 的寫死 `seated < 5` 改用 `MIN_PLAYERS`。

### 3. 同一 WiFi／同 IP 連線上限 5 → 10

- `MAX_PER_IP` 由 **5 放寬到 10**（`MAX_TOTAL` 仍 20），解決「全部連同一個 WiFi 時第 6 人進不來」。
- `createConnLimiter` 移除多餘的 `onDisconnect` 匯出／雙重遞減，只靠 middleware 的 `socket.on('disconnect')` 遞減 perIp；handshake 拒絕時在 err 上帶 `code`。
- 前提仍是 `CF-Connecting-IP` 必須正確（見查證 e 點）：若標頭沒轉發，10 人仍可能被算成同一 IP。

### 4. 主持人「關閉房間」（大廳與遊戲中皆可）

- 事件 `close_room(ack?)`；僅座位上的主持人可執行，否則 `NOT_HOST`。
- 成功後 `hardResetRoom('host_closed')`：`engine.stop()`、清所有 idle/TTL timers、`bumpSessionEpoch()`、`clearRevokedSessions()`、`resetState()`、清 `socketIds`、對全員廣播 `room_closed{reason:'host_closed', message:'主持人已關閉房間，請重新登入'}`、約 200ms 後斷開所有連線。
- 效果：**刪除本局所有資料、所有人回登入頁、舊登入一律失效、可立刻用新暱稱重新登入重進**。
- 前端 `Lobby`（WAITING）與 `Game`（遊戲中，含 `GAME_OVER`）主持人都看得到「關閉房間」按鈕，點擊先 `window.confirm`。

### 5. 個人「換暱稱／離開」（僅等待大廳）

- 事件 `leave_room(ack?)`；僅允許 `WAITING` 或 `GAME_OVER`，遊戲中回 `PHASE_NOT_ALLOWED`「遊戲進行中不可離開，請等本局結束或由主持人關閉」。
- 成功：釋放自己座位（原為主持人則 `assignHostIfNeeded` 移交）、清 `socket.data` 身分與 `socketIds`、清 TTL、廣播、若無任何在線入座者則啟動 idle timer；前端隨後 `POST /api/logout` 清 cookie、`socket.disconnect()`、回登入頁，**可換新暱稱重進**。
- 前端在「我的操作區」提供「換暱稱／離開」按鈕（所有人可見，WAITING 才 enabled），點擊先 `window.confirm`。

### 6. 主持人「踢人」（僅等待大廳）

- 事件 `kick_player({playerId}, ack?)`；須主持人（`NOT_HOST`）、須 WAITING（否則 `PHASE_NOT_ALLOWED`）、目標存在且非自己（`INVALID_TARGET`）。
- 成功：釋放目標座位、把目標 sessionId 加入 `revokedSessions`、對該 session 的所有分頁送 `kicked{message:'你已被主持人移出房間'}` 後斷線、清 `socketIds` 與 TTL、廣播、必要時啟動 idle timer。
- 被踢者**須重新登入**（舊 cookie 已被 revoke）；換新暱稱可再加入。
- 前端：主持人點其他已入座玩家卡片 → 小選單「踢出成員」（紅色 `.btn-danger`）→ `window.confirm` → emit。

### 7. 20 分鐘閒置自動清空

- `IDLE_RESET_MS` 預設 **20 分鐘**（可用環境變數覆寫）。module 層 `idleTimer`，`anySeatedOnline()` 為 false 才啟動；到期再檢查一次，仍無人在線 → `hardResetRoom('idle_reset')`，廣播「房間閒置過久已自動清空，請重新登入」。
- 與 Render Free 15 分鐘休眠的差異見**第八節**：平台休眠看 inbound traffic、清整個 process；應用 idle 看「已入座玩家在線」、清房間但 process 還活著。在 Render Free 上通常 15 分鐘先發生。

### 8. WAITING 座位 TTL 2 分鐘

- `WAITING_SEAT_TTL_MS` 預設 **2 分鐘**（可覆寫）。等待大廳斷線時 `scheduleSeatTtl(playerId)`，**保留座位 2 分鐘供重新整理**；逾時若仍 offline → `releaseSeat`、若該座位是主持人則 `assignHostIfNeeded`、清 `socketIds`、廣播，並檢查是否該啟動 idle timer。
- **遊戲中斷線不設 TTL**（保留座位供重連），由 20 分鐘閒置清空兜底。
- `clearAllTimers()` 在 `hardResetRoom` / dev reset 時清乾淨，避免殘留 callback 打到新 state。

### 9. session epoch 與 `/api/logout`

- `security.ts` module 層 `sessionEpoch = crypto.randomBytes(16).toString('hex')`（每個 process 啟動隨機，非固定 0）。`signSession` 把 `{ epoch }` 寫入 JWT；`verifySession` 比對 `data.epoch === 目前 sessionEpoch`，不符（含缺 epoch）回 null。
- `bumpSessionEpoch()` 重新產生 → **關閉房間／閒置清空／伺服器重啟後所有舊 cookie 一律失效**。
- `revokeSession` / `isSessionRevoked` / `clearRevokedSessions` 維護 `Set<string>`，供踢人使用。
- `POST /api/logout` 回 200 `{ok:true}`，Set-Cookie `wolf_session=; Max-Age=0; Expires=...; Path=/; HttpOnly; SameSite=Lax`（production 加 `Secure`）。前端在 `room_closed` / `kicked` / `leave_room` 成功後都會呼叫它。

### 10. 修復清單（本次一併處理的 Bug）

- 遺言死者可發言（既有）、`GAME_OVER` 可返回大廳（既有，並補上 `validatePayload` 的 `reset_game` 白名單讓它真的能通過，不再被「未知事件」擋下）。
- **無守衛／女巫／預言家牌型夜晚不再空等 30 秒**：`engine.enterPhase` 偵測該夜間階段 `nightActors(state).length === 0` 時用極短 timer（約 30ms）立即送出 timeout 跳過。
- **預言家查驗歷史跨晚累積**：`RoomState.seerHistory` + `PublicPrivateInfo.seerHistory`；`START_GAME` / `RESET_GAME` 清空，`START_GAME` 後逐晚 push，`projectStateFor` 只給預言家本人；`clearNightForNewRound` 不清 seerHistory。前端 `NightPanel` 改讀 `seerHistory`。
- **按「不查驗」不再空等**：`allActionsSubmitted` 改用 `nightSubmitted[pid]`，空行動也算已提交，`NIGHT_SEER` 不再因 `seerResults[pid]` 為空而永遠等。
- 站起後可再入座（`stand` 不再清 `socket.data.playerId`）。
- 主持人換座位不掉主持（`sit` 保留 `wasHost` 轉移）。
- 主持人離線可接手（`claim_host` 允許「無主持人」或「主持人 offline」）。
- 遊戲中新玩家不可亂入（`GAME_IN_PROGRESS`）。
- 同暱稱不可搶位（online 同名 → `NICKNAME_TAKEN`；offline 同名視為本人重連可接手）。
- `socketIds` 正確清理（disconnect 只在 `socketIds.get(playerId) === socket.id` 才 delete）。
- 連線計數不重複遞減（移除 `connLimiter.onDisconnect`）。
- `0 狼 / 0 神 / 0 民` 不能開局（陣營驗證）。
- 大廳提示文案統一（`已入座 X 人／配置 Y 張牌，還缺 Z …`，不再同時出現「多了／還差」矛盾）。
- 錯誤橫幅會清除（`state_update` 時 `setErrorMsg(null)`）。
- 每階段不再重複跳「流程已推進」提示。

### 11. 部署（現行）

- **Render Free**、**Public Git Repository only**、**只能手動部署 Deploy latest commit**、**永不綁付款**。網址 `https://wolfgame-dqvd.onrender.com`。詳見第五節「目前實際上線」與第六節步驟 6、8。
- PAT 處理見第三節紅線與第五節；`Invalid username or token` 時改用 GitHub API 或重新產生 PAT，token 不入任何檔案。

---

## 十三、第二階段角色解鎖（2026-11，13 個角色）

> 本版從「只剩部署」的上一版複製而來（`wolfgame-p2`），上一版工作區 `/root/workspace/wolfgame` 與手機 `/sdcard/Download/DSH-Go/狼人殺專案/wolfgame` **保留不動**。完整規則契約見 `docs/phase2-rules.md`（repo 內），規則也寫進各 handler 註解。以下據實撰寫，所有項目皆已通過本地驗證。

### 13.1 已解鎖角色與精確規則

| id | 名稱 | 陣營 | 規則（伺服端權威） |
| --- | --- | --- | --- |
| `hidden_wolf` | 隱狼 | 狼 | 與狼隊共同刀人、互見；被預言家／偵探村民查驗顯示「好人」（`checkCampOf` 伺服端特例）。勝負仍算狼。 |
| `vote_villager` | 投票村民 | 民 | 投票時 2 票權（`tallyVotes` 加權），可與烏鴉詛咒加票疊加。 |
| `bear` | 熊 | 神 | 天亮時若左右兩位存活鄰居（座位 1..10 循環）有狼，上帝公開宣布「熊咆哮」，不指明是誰；熊死亡後不再咆哮。 |
| `idiot` | 白痴 | 神 | 第一次被投票放逐時翻牌免死、從此失去投票權、不進遺言；仍可發言、仍可被刀殺／毒殺／殉情。翻牌為公開事件。 |
| `elder` | 禁言長老 | 神 | 每局一次，白天發言階段可指定一名存活玩家，下一輪 `DAY_SPEECH` 跳過其發言（`setupSpeech` 與 `assertSpeakAllowed` 雙重伺服端阻擋）。 |
| `crow` | 烏鴉 | 神 | 每晚可詛咒一名玩家（可空）；天亮後公開「本輪投票中該玩家若被投，得票額外 +1」。每晚可改目標。 |
| `white_wolf_king` | 白狼王 | 狼 | 與狼隊共同刀人；白天（`DAY_SPEECH`／`DAY_VOTE`）可自爆帶走一人（可不帶人），立即入夜、無遺言、不可開槍；狼全滅時直接結束。 |
| `wolf_beauty` | 狼美人 | 狼 | 與狼隊共同刀人，另可魅惑一人（跨輪保留直到出局）；自己出局時被魅惑者殉情，魅惑標記隨即清除。 |
| `wolf_king` | 狼王 | 狼 | 與狼隊共同刀人；出局時可開槍帶走一人（沿用既有 `HUNTER_SHOOT` 階段），遭毒殺／殉情／自爆不可開槍。 |
| `knight` | 騎士 | 神 | 白天發言階段每局一次決鬥：查到狼（含隱狼）則對方出局，查到好人則騎士自己出局；決鬥後直接進勝負判定。 |
| `detective_villager` | 偵探村民 | 民 | 每局一次，夜晚（`NIGHT_SEER`）可查驗一名玩家陣營，結果僅自己可見；隱狼同樣顯示好人。 |
| `substitute_villager` | 替補村民 | 民 | 平民陣營、無夜間行動；主持人可於等待大廳指定其為替補並公開標記（`designate_substitute`）。此為明確簡化版，不更動發牌與勝負。 |
| `cupid` | 丘比特 | 第三方 | 第一夜可連結兩名不同存活玩家為情侶（可含自己）；一方死亡另一方殉情，殉情者不開槍、不連鎖。**歸入好人陣營**計勝負（不新增第三方獨立勝利）。 |

### 13.2 架構裁決（避免卡局／不新增 Phase）

- **不新增 `Phase`**：夜間角色歸進既有 4 個夜晚階段，靠 `roleCanAct` 的明確角色集合判定；`NIGHT_GUARD`＝守衛／烏鴉／丘比特（僅第 1 夜）、`NIGHT_WOLF`＝所有狼陣營、`NIGHT_WITCH`＝女巫、`NIGHT_SEER`＝預言家／偵探村民。`engine.enterPhase` 的「無行動者 30ms 快轉」維持。
- **白天主動技能用新 socket 事件**：`knight_duel`／`elder_silence`／`white_wolf_explode`／`cupid_link`／`designate_substitute`，伺服端逐項驗角色、存活、階段、一次性、目標存活；`validatePayload` 已補齊白名單（避免上次踩過的「未知事件」靜默丟棄）。
- **一次性技能角色用過後仍算 `nightActors` 行動者**，完成與否交給既有 `nightSubmitted` 判定 → `cupid_link`／查驗送出後立即推進，不會白等 30 秒。
- **`third` 明確計入好人**：`canStartGame` 與 `checkWin` 同步（屠邊仍要求狼／神／民各 ≥1，third 不替代；屠城狼 ≥1 且好人 ≥1），**不放寬成不檢查**。`winner` union 維持 `'wolf' | 'good' | null`。
- **開槍一致性**：沿用既有「獵人被毒不可開槍」；狼王比照獵人；殉情／自爆者不開槍。開槍沿用既有 `HUNTER_SHOOT` 階段，標題與訊息已中性化。
- **私有資訊只在 `projectStateFor` 依 `self.role` 裁剪**：情侶對象（僅丘比特）、魅惑對象（僅狼美人）、詛咒對象（僅烏鴉）、查驗結果（僅該偵探）；`seats` 永遠不含他人 `role`；`revealedRoles` 僅 `GAME_OVER` 非 null。公開標記（白痴翻牌、禁言、詛咒加票、替補、是否有情侶）走 `PublicState`。

### 13.3 與既有規則的交互（未 revert）

同守同救（`guardWitchConflict`）、獵人被毒不可開槍、屠邊／屠城勝負、遺言死者可發言、`GAME_OVER` 返回大廳、預言家查驗歷史、無角色夜晚快轉、`nightSubmitted`、登入狀態機、關閉房間／踢人／換暱稱離開、閒置清空／座位 TTL／session epoch、4 人開局、同 IP 10 連線——**全部維持**。另外修掉一個既有殘留：`VOTE_TIMEOUT`／`PK_TIMEOUT` 無效票分支與進入新一輪投票時會清除 `exileTarget`，避免上一輪放逐標記殘留。

### 13.4 驗證結果（本機實跑）

| 檢查 | 結果 |
| --- | --- |
| `npm run typecheck` | exit 0（server + client strict） |
| `npm run build` | exit 0（bundle `index-Dca8WIfg.js`） |
| `TEST_PASSWORD='<由使用者私下提供>' npm test` | **81/81 全綠**（序列模式 `--test-concurrency=1`） |
| `npm run acceptance` | PASS 12 / FAIL 0 / SKIP 39（SKIP 明確指向 `tests/phase2.test.mjs`、`tests/phase2-rules.test.mjs`、`tests/unit.test.mjs`、`tests/full-game.test.mjs`） |
| `npm audit --omit=dev` | 0 弱點 |
| 密碼明文全專案掃描 | 零命中 |

新增／擴充測試：`tests/phase2-rules.test.mjs`（13 角色純函式結算與視角裁剪）、`tests/phase2.test.mjs`（真實 socket 三種代表局）、`tests/unit.test.mjs`（13 角色逐項）、既有 `tests/full-game.test.mjs` 5 人完整對局迴歸通過。`docs/phase2-rules.md` 為規則唯一依據。

### 13.5 部署狀態

- **已上線（2026-11-30）**：Render Dashboard `Manual Deploy → Deploy latest commit` 部署 commit `5cdbcd2` 後再部署修復版，服務 `wolfgame`（`srv-dc5ij6h7lnhs73c475hg`）、Free plan、網址 `https://wolfgame-dqvd.onrender.com`，Dashboard 顯示 `Deploy succeeded | Live`。
- 線上驗證：純網路檢查 23/23 PASS（`/api/health` 200、`/` 200、`/api/logout` 200 且 `Secure`、新 bundle `index-Dca8WIfg.js` 含 13 角色與關閉房間／踢人／離開／技能事件字串）。
- 手機實測：手機 Chrome 開啟正式站、輸入密碼與暱稱後直接進入大廳（1 號座、主持人、10 座位、指定替補村民、準備、換暱稱／離開、關閉房間皆正常），登入無雙重填入、無卡住。
- 線上完整對局：4 個真實 socket.io 客戶端連 HTTPS 正式站，實跑 `NIGHT_WOLF → NIGHT_SEER → DAWN → DAY_SPEECH → DAY_VOTE → LAST_WORDS → CHECK_WIN → GAME_OVER`，19/19 PASS（視角裁剪、勝負、GAME_OVER 才公開角色、logout、close_room 皆驗證）。

### 13.6 線上崩潰 bug 與修復（2026-11-30，重要）

- **現象**：部署後兩度（約 01:20、01:33）全站 502 Bad Gateway，Render Events 顯示 `Service recovered — Recently failed instances are now reporting healthy`。
- **真因（從 Render Logs 查到，不是平台限制）**：`TypeError: ack is not a function`（`at ack?.({ ok: true })`）造成 Node.js process 崩潰，Render 自動重啟 instance，重啟空窗即 502。`close_room` / `leave_room` 等 handler 只宣告 `(ack)`，當用戶端以 `emit(event, payload, callback)` 送事件時，Socket.IO 把 payload 物件當成第一參數（ack），對物件呼叫就拋出未捕獲例外。任何畸形封包都能打掛整台服務，屬 DoS 級缺陷。
- **修復**：① `server/index.ts` 新增 `splitArgs`／`replyAck`，從 listener 參數列取出真正的「最後一個 function」作為 ack，帶或不帶 payload 都安全；② 新增 `on()` 包裝，每個 socket listener 都包 try/catch，未預期錯誤只記 log、不讓 process 結束；③ 加 `process.on('uncaughtException'/'unhandledRejection')` 最後防線；④ 5 個第二階段技能事件與 `join`/`kick_player` 一併改用安全 ack。
- **回歸測試**：`tests/ack-regression.test.mjs` 對 11 種事件各送「帶 payload + ack」「只帶 payload」「只帶 ack」三種形式，assert 伺服端 process 不結束、`/api/health` 仍 200、log 無 `ack is not a function`／Node 崩潰堆疊。全套 `npm test` **82/82 PASS**。
- **紅線**：未改任何既有規則、未更動前端（bundle hash 不變）、未引入新依賴、未新增房間／語音／DB／帳號、無密碼明文、全程 Render Free $0 不綁卡。

### 13.7 Render Free 的平台限制（誠實標註，非本專案 bug）

- Free Web Service 為**單一 instance、0.1 CPU / 512 MB**，官方明文「Do not use them for production applications」、15 分鐘無 inbound 流量即 spin down（喚醒約 1 分鐘）、「might restart a Free web service at any time」、維護不預告。依據：https://render.com/docs/free.md 、https://render.com/docs/health-checks.md 、https://render.com/docs/troubleshooting-deploys.md 。
- 因此即使應用無 bug，仍可能短暫 502 後自動恢復；這與 13.6 的「Logs 有 uncaught exception → app bug」是兩回事，判別依據為 Dashboard 的 Logs（有無 exception／OOM／exit 137）、Metrics（RAM/CPU 尖峰）、Events（`server_failed`→`server_available`）。
- 零支出、不綁付款、不升級前提下**不能消除**此限制（多 instance 需付費），只能減輕：`/api/health` 保持極輕量且排除在速率限制外、由外部 probe 每 <15 分鐘喚醒、用戶端 WebSocket 具重試。平台狀態頁：https://status.render.com/ （含 `Web Services - Free Tier` 元件）。
- **重要**：Render 連的是 Public Git Repository URL，官方明載此類服務「must be deployed manually」「does not support auto-deploys」；push 到 `main` 不會自動部署，每次改版都要到 Dashboard 按 `Manual Deploy → Deploy latest commit`。依據：https://render.com/docs/deploys.md 、https://render.com/docs/web-services.md 。

---

## 十四、第三階段改版（2026-12，18 項）

完整規則契約在 [`docs/phase3-rules.md`](docs/phase3-rules.md)（唯一依據）。本節摘要與查證誠實標註。

### 14.1 使用者提出的 18 項與處理

| # | 需求 | 處理 |
| --- | --- | --- |
| 1 | 開局後公開本局具體角色配置 | `PublicState.publicRoleConfig`：`白狼王 ×1、偵探村民 ×1…`，用具體角色名，不含誰拿到什麼 |
| 2 | 上帝日誌「XXX 已完成查驗」洩漏身分 | 全面盤點並改寫所有 `pushSystemLog` 字串（契約 2.2 逐條），降噪 |
| 3 | 傳訊息可多則 | 移除前端 `sentToken` 一輪一則限制；伺服端僅保留 2 秒防洗版節流 |
| 4 | 發言秒數主持人可設、可不限；結束即換人 | `speechSeconds` 允許 `0`（不限時，不設 timer、`deadline=0`）；`end_speech` 立即換下一位 |
| 5 | 新增獄卒 | 新相位 `NIGHT_JAIL` 置於所有夜相位前；封技＋免疫狼刀＋不可連關 |
| 6 | 新增幽靈私聊死者 | `ghost_chat` 第 4 條隔離頻道，僅幽靈與被喚醒死者兩人可見 |
| 7 | 大廳聊天室 | `lobby_chat` 第 5 條頻道，僅 `WAITING`，開局清空 |
| 8 | 同類問題一併查 | 已逐條掃描全部角色日誌與前端標註；新增自動洩漏掃描測試 |
| 9 | 不再強制村民 | `canStartGame`／`checkWin` 改為「至少 1 狼、不可全狼／全非狼」，不要求神職或村民 |
| 10 | 字大一點、美學 | 全域 `clamp()` 字級放大、配色與卡片重構 |
| 11 | 上帝日誌與發言分離、降噪 | `GodLog` 只放 `system_log`（已降噪），玩家發言獨立面板 |
| 12 | 角色立繪（程式碼畫） | `src/components/RoleAvatar.tsx` 純 SVG／CSS 畫 21 角色，不用 AI 圖／圖片檔 |
| 13 | 版面集中好上手 | 上方狀態列＋中間主區＋下方訊息列；桌機兩欄不長捲 |
| 14 | 移除「第二階段已開放」 | 全數移除 |
| 15 | 參考 zzstation 但不加未要求功能 | 見 14.2 與黑名單 |
| 16 | 情境音效＋全域靜音 | Web Audio 合成 4+ 種情境音、頂部固定靜音開關、大廳與遊戲皆可關、預設靜音 |
| 17 | 電腦版也少捲動、字夠大 | 響應式 `clamp()`＋`@media (min-width:1024px)` 兩欄 |
| 18 | 檔案位置不變 | 同 `wolfgame-p2`／手機同目錄／同 GitHub repo |

### 14.2 查證結論與誠實標註（重要）

兩份獨立查證（Wolvesville／Town of Salem 官方 Wiki、中文維基／維基學院、zzstation 靜態資產）交叉核對後：

- **中文「獄卒」查無權威統一規則**；唯一中文來源是 bilibili 二創且全文被 CAPTCHA 擋住，僅存搜尋摘要（部分含「AI 生成僅供參考」）→ **不可直接當標準引用**。骨幹改以兩個官方 Wiki 交叉驗證，並逐條標明設計取捨。
  - Wolvesville Jailer https://wolvesville.fandom.com/wiki/Jailer ；Town of Salem Jailor https://town-of-salem.fandom.com/wiki/Jailor_(ToS)
  - 兩者在「處決次數（1 發 vs 3 次）、首夜能否處決、誤殺好人懲罰」**互相矛盾 → 不可混用**；本專案依紅線**不做處決子彈**。
  - 「不可連續兩晚關同一人」：中文改編／Warden 有，Wolvesville／ToS 無 → 屬**設計取捨**。
- **中文「幽靈與死者對話」查無標準角色**；最接近的是 Wolvesville Medium https://wolvesville.fandom.com/wiki/Medium 與 ToS Medium https://town-of-salem.fandom.com/wiki/Medium_(ToS) ，且兩者都帶「復活」能力，本專案**依使用者欽定不做復活**。整組幽靈規則屬**客製設計取捨**，不對外宣稱是查到的標準規則；「每局一次」由 Lead 裁決（兩份查證分別建議每夜／每局）。
- **Bing 中文索引污染、Sogou 夾帶 AI 摘要、Fandom 直接抓 403** → 搜尋引擎摘要一律不當規則依據。
- **參考站** https://math.zzstation.com/werewolf/?room_id=looby （查證員實抓 `index-CTM7sWAY.css`／`index-C36YloLu.js`／`locale-zh-TW-*.js`，HTTP 200）：
  - 確實觀察到：`clamp()` 響應式字級、上帝公告 `.announcement-board` 與發言紀錄 `.chat-box` **分離兩面板**、15 個情境 SFX＋`zzAudioSettings {master,bgm,sfx,muted}` 全域靜音、角色用 emoji 而非立繪、單頁分區「← 返回」。
  - **明確抓不到、不要編**：字級實際目測值以外的視覺、音效「何時播放」的執行結果、任何立繪圖片（該站沒有）。查證員僅到「程式裡有載入／有這些 DOM 與 CSS」，**未目測執行**。
  - 該站另有多房間／排行榜／帳號／多語系／深色模式／警長／全螢幕／跨站導覽等營利站功能 → 全部列入**黑名單不做**。
- 依據維基百科狼人殺條目 https://zh.wikipedia.org/wiki/狼人殺 ：板子（局式）本就多樣、村民非必要 → 支持第 9 項「不要逼用戶一定要有村民」。

### 14.3 紅線與完成定義

- 單房間、10 座位、無語音／DB／帳號／多房；伺服器唯一權威；`projectStateFor` 唯一裁剪；三原頻道＋兩新頻道皆伺服端實體隔離；`seats` 不含 role；`revealedRoles` 僅 GAME_OVER。
- 不 revert 既有功能（登入狀態機、關房／踢人／離開、閒置清空、座位 TTL、session epoch、**安全 ack 防崩潰**、17 項 bug）；不引入新依賴；無密碼明文；全繁中；Free $0 不綁卡不付費不刪資料。
- 完成定義：`typecheck`／`build`／`npm test`／`acceptance`／`audit` 全綠、資訊洩漏掃描零命中、既有 82 項不回歸、README／說明書／交付副本／zip／GitHub 同步；**Render 手動部署與手機實測留到使用者交機後**。

---

## 附錄：檔案對照

| 檔案 | 用途 |
| --- | --- |
| `deploy/cloudflared/config.yml` | 本地管理模式 Tunnel 設定（UUID / credentials-file 佔位） |
| `deploy/oracle/init.sh` | Oracle ARM Ubuntu 22.04 冪等初始化 |
| `deploy/nginx.conf` | 直接部署時的 nginx 反向代理（Tunnel 情境不需要） |
| `render.yaml` | Render Blueprint（Free Web Service） |
| `.env.example` | `PORT` / `JWT_SECRET` 範本 |
| `scripts/acceptance.mjs` | 第 12 節自動驗收（PASS/FAIL/SKIP，需先 `npm run build`） |
| `tests/unit.test.mjs` | 純函式規則單元測試（含 session epoch、`MIN_PLAYERS=5`、陣營驗證、seerHistory、13 角色逐項） |
| `tests/full-game.test.mjs` | 真實完整對局整合測試（跑到 `GAME_OVER`） |
| `tests/room-lifecycle.test.mjs` | 房間生命週期整合測試 |
| `tests/phase2-rules.test.mjs` | 第二階段 13 角色純函式結算／視角裁剪／重置測試 |
| `tests/phase2.test.mjs` | 第二階段真實 socket 代表局整合測試 |
| `tests/ack-regression.test.mjs` | 畸形 socket 事件不得讓伺服端崩潰的回歸測試（13.6） |
| `tests/phase3-rules.test.mjs` | 第三階段純函式規則／視角裁剪／資訊洩漏掃描測試 |
| `tests/phase3.test.mjs` | 第三階段真實 socket 整合測試（發言多則／大廳聊天／幽靈私聊／獄卒局） |
| `tests/ip-ban.test.mjs` | 密碼錯誤第 6 次後 IP 永久封鎖整合測試（HTTP／Socket.IO 皆靜默切斷） |
| `tests/banStore.test.mjs` | 黑名單儲存層契約測試（GitHub Contents API／本機檔案，以 stub fetch 驗證） |
| `tests/ai.test.mjs` | AI 陪玩真實 socket 整合測試（自動補滿 10 人、AI 自行行動到 `GAME_OVER`） |
| `tests/phase3-v3.test.mjs` | V3 第 19～27 項與靈魂互換的靜態規則／資產檢查（V3-1～V3-13） |
| `tests/soul-swap.test.mjs` | 靈魂互換測試（機率表、每晚抽取、一局一次、跟人／跟角色搬移、真實對局） |
| `docs/phase3-v3-rules.md` | V3 第 19～27 項＋靈魂互換精確規則契約（含查證與爭議標註） |
| `docs/phase2-rules.md` | 第二階段 13 角色精確規則契約 |
| `docs/phase3-rules.md` | 第三階段 18 項改版精確規則契約（唯一依據，含查證誠實標註） |
| `/sdcard/Download/DSH-Go/狼人殺專案/wolfgame-p2_作品說明書.txt` | 給非工程師使用者的白話說明書（本版，手機儲存，不在 repo 內） |
| `README.md` | 本文件（工程師／維運用完整部署文件） |

---

## 十五、V3 改版（第 19～27 項 ＋ 高階玩法「靈魂互換」）

完整規則契約見 [`docs/phase3-v3-rules.md`](docs/phase3-v3-rules.md)（唯一依據，含查證與爭議標註）。本節摘要。

### 15.1 使用者提出的 9 項與處理

| # | 需求 | 處理 |
| --- | --- | --- |
| 19 | 被 Ban 的 IP 永久儲存、完全免費；網頁一打開就顯示被 Ban、不能被快取繞過 | 第 6 次密碼錯誤永久封鎖；名單存 **GitHub Contents API**（Free 帳號 $0、免綁卡、免證件，可用 Google 帳號登入）；HTML 導覽回 `403` Ban 頁並帶 `no-store`＋`Clear-Site-Data`；其餘請求直接切斷連線 |
| 20 | AI 陪伴遊玩，最多補到 10 人，AI 正常抽角色、讀全場對話、只發一則 | `server/ai.ts`：AI 為 `ai:<personaId>` 座位，走同一套 `dealRoles` 洗牌抽角；只讀 `system_log`／`public_speech`；輪到自己只送一則；投票與夜間行動由伺服端代送並觸發提前推進 |
| 21 | 9 個動漫角色，逐個查證後設定個性，名字用正確寫法 | `server/aiPersonas.ts`（9 筆 persona＋範例台詞）；**「陳振宇」查證為誤寫，正名「成振宇」並在檔內註明** |
| 22 | 網站改名「狼人殺」 | `index.html`／`Entry.tsx`／`package.json` 全部改；掃描確認無「私人狼人殺」殘留 |
| 23 | BGM 裁掉最後 1 秒、尾部漸弱、登入後才播、循環 | `public/audio/wolf-bgm.mp3`（183.648s → 182.688s，尾部 3 秒漸弱）；`src/bgm.ts` 只在進房後播、回入口即停；全域靜音同時控制 BGM 與音效（預設開啟、可一鍵全關） |
| 24 | 陰森低對比配色 | 墨綠炭黑底＋去飽和暗磚紅／暗金／灰紫；8 個舊鮮豔色全數移除並有測試固定 |
| 25 | 兩把 Gemini 免費 API 放伺服端、選最便宜最快模型 | REST＋`x-goog-api-key`；`gemini-3.5-flash-lite`；金鑰只從 `GEMINI_API_KEY_1/2` 讀；**只在 401/403 換把，429 用 backoff 重試同一把** |
| 26 | 檔名加 `_V3`，存 DSH-Go/狼人殺專案 | 手機交付 `wolfgame_V3`；`wolfgame_V1`／`wolfgame_V2`／`狼人殺BGM.mp3` **完全沒動** |
| 27 | 先不要部署 | 只交付檔案與測試；**未部署** |

### 15.2 查證誠實標註（重要）

- **「`AQ.` 是 2026 新格式金鑰」查無官方依據**。官方確有 2026-05-28 起新金鑰改為 auth keys 的新制，但未說明字串外觀。本專案**實測**兩把金鑰對 `gemini-3.5-flash-lite` 皆回 HTTP 200 → 可用，但屬實測結果，非規格保證。
- **兩把金鑰不會增加額度**：官方「Rate limits are applied **per project, not per API key**」；以多金鑰規避配額違反 Google APIs Terms 4(d)。故本專案只當**故障備援**（401/403 才換）。
- 免費方案逐模型 RPD/RPM/TPM **查不到官方公開數字**，不引用舊流傳值。
- **「陳振宇」查無《我獨自升級》依據**（中文維基全站搜尋 20 筆全為同名真人），正名「成振宇」；成因屬推測。
- 獄卒／幽靈、9 個角色個性的個別爭議見 `docs/phase3-v3-rules.md` 第 2 節。
- **「永久」與「一打開就被 Ban」的邊界**：GitHub 查無官方刪除期限，但**不是官方保證永久**；Render Free 休眠後的第一個請求由 Render 自己回 loading page，該次無法由本專案擋（冷啟動後每次都會擋）。此為平台硬限制，零支出前提下不可消除。

### 15.3 本輪同時修正的既有 bug

**夜晚有人出局後，白天討論與投票被整段跳過**（`DAWN → 遺言 → CHECK_WIN → 直接回夜晚`）。
只要狼在夜裡殺到人，村民就永遠沒有發言與投票機會。已新增 `dayPhaseDoneThisRound` 旗標修正，
並以 `V3-11` 與真實對局測試固定。此 bug 前版即存在，非本輪新增。

### 15.4 驗證結果（本機實跑）

- `npm run typecheck`：0 錯
- `npm run build`：成功
- `TEST_PASSWORD=<密碼> npm test`：**144 / 144 全綠**（新增 `tests/ai.test.mjs` 2 項、`tests/phase3-v3.test.mjs` 13 項、`tests/ip-ban.test.mjs` 2 項、`tests/banStore.test.mjs` 6 項、`tests/soul-swap.test.mjs` 13 項）
- `npm run acceptance`：`PASS 4 / FAIL 0 / SKIP 60`
- `npm audit --omit=dev`：**0 弱點**（以 `overrides` 將 `ws` 升到 8.23.1，未降級 `socket.io-client`）
- 密碼／Gemini 金鑰／GitHub 權杖明文掃描：**0 命中**

### 15.5 部署（尚未執行）

依第 27 項**不部署**。未來要上線時，Render Dashboard 需補的環境變數：
`GEMINI_API_KEY_1`、`GEMINI_API_KEY_2`、`BAN_STORE_REPO`、`BAN_STORE_TOKEN`（`BAN_STORE=github` 已在 `render.yaml`）。

### 15.6 高階玩法：靈魂互換（本輪新增）

規則全文見 [`docs/phase3-v3-rules.md`](docs/phase3-v3-rules.md) 第 10 節。摘要：

| 項目 | 行為 |
| --- | --- |
| 開關 | `GameConfig.soulSwap`，**預設關閉**；只有主持人在等待大廳可切換，開局後凍結 |
| 抽取時機 | 從「第 1 天結束 → 第 2 夜前」開始，**每一次白天→夜晚都抽一次** |
| 機率 | 第 1 次 **50%**，之後每次 **+5%**，上限 **100%**（第 12 夜起必中） |
| 次數 | **一局只會發動一次**；抽中後 `soulSwapCount = 1`，之後的夜晚不再抽取 |
| 換誰 | **只有存活玩家**；已出局者角色凍結（否則 `GAME_OVER` 的身分公開會與實際經歷不符） |
| 換什麼 | 存活玩家之間重新分配同一批角色 → 狼／好人存活數量不變，不可能一換就判勝負 |
| 能力 | 角色一換，陣營、狼隊友、夜間可行動相位、白天技能、查驗可見性全部跟著變 |
| 跟人 | 情侶、魅惑、白痴翻牌、禁言、幽靈私聊會話、替補標記、烏鴉加票 → **留在原玩家身上** |
| 跟角色 | 預言家查驗歷史、偵探／騎士／長老次數、幽靈一次性私聊、女巫藥水、守衛／獄卒上一夜目標 → **跟著角色轉移** |
| 公告 | 只有一句中性文字「「靈魂互換」發動：所有存活玩家的角色已重新分配…」，不透露誰換到什麼 |
| 前端 | 大廳有主持人開關；對局頁顯示公開提示條 `⚠ 靈魂互換已發動 ×N` |

**誠實標註**：這是自訂玩法，**沒有官方狼人殺規則可查**，上表每一條都是本專案依指示所做的裁決。
「角色隨機重新抽取」實作為**保留角色多重集合的重新分配**，不是從完整牌堆重抽新牌；
後者會讓狼數變動、可能一瞬間判出勝負或出現 0 狼殘局，若要做必須另外定義勝負規則。
測試專用強制開關 `SOUL_SWAP_ROLL=always/never` 僅供自動測試，**正式環境請勿設定**。


---

## 十六、V4 改版（2026-12：派對模式 5 人起＋輕量模式）

### 16.1 本次要求的兩件事

1. **把「最少 4 人」改回 5 人**：`MIN_PLAYERS = 5`。派對模式 1～4 位真人時必須開啟 AI 陪玩補位，否則請改玩輕量模式。
2. **新增輕量模式（3～4 人）**：建立在派對模式之上的變通版本，規則見 `docs/phase4-rules.md`。

### 16.2 輕量模式摘要

| 項目 | 規則 |
| --- | --- |
| 人數 | 3～4 人（真人＋AI；輕量模式 AI 最多補到 4 人） |
| 角色 | 只有村民／狼人，沒有神職、沒有夜晚 |
| 狼數 | 3 人局 0 或 2；4 人局 0、2 或 3；**不會剛好 1 狼**；**不公開** |
| 狼人互見 | **否**（互認會讓 3 人 2 狼局好人必敗） |
| 流程 | 開局直接進白天輪麥 → 全員投票一次 → 立刻結算，沒有 PK／遺言／第二輪 |
| 勝負 | 投到狼＝好人勝；投到村民＝狼勝（0 狼局則平手）；沒人出局＝有狼則狼勝、0 狼則好人勝 |
| 討論題目 | 主持人可填（≤80 字），開局公告給全體 |

介面：等待大廳的「本局角色配置」最上方新增模式切換（一般／少人）；選輕量模式時
角色庫與板子按鈕隱藏，改顯示題目輸入與規則說明；對局頁標題會顯示「輕量模式・」，
並有一條公開提示條。GAME_OVER 新增「平手・無人獲勝」顯示。

### 16.3 紅線與資訊邊界

- 輕量模式的狼數、板子組成、誰是什麼角色**都不公開**；`publicRoleConfig` 固定為空。
- `PublicSeat` 仍然沒有 `role`；狼人的 `wolfTeammates` 在輕量模式恆為空。
- 密碼、金鑰、IP 名單照舊不入檔；單房間、無資料庫、無帳號、無語音等紅線不變。

### 16.4 驗證結果（本機實跑）

| 指令 | 結果 |
| --- | --- |
| `npm run typecheck` | 0 錯 |
| `npm run build` | 成功（client `index-*.js`／`index-*.css` 重新產出） |
| `npm test` | **157 個測試全數通過**（原 144 ＋ 新增 `tests/small-mode.test.mjs` 13 項；第二輪後為 166，見 17.5） |
| `npm run acceptance` | PASS 13 / FAIL 0 / SKIP 52 / TOTAL 65（SKIP 照舊明確標示原因，非未驗證） |
| `npm run audit` | 0 弱點 |

原本以 4 人局撰寫的測試（`unit`、`phase2`、`phase2-rules`、`phase3`、`room-lifecycle`、
`ai`、`soul-swap`）已同步改為 5 人局，規則斷言本身沒有放寬。

### 16.5 部署與手機

**本輪不部署、不操作手機**：只交付 `wolfgame_V4` 檔案與測試結果。


---

## 十七、V4 第二輪（2026-12：改名、說明書／版權、狼頭標誌、BGM 分軌）

### 17.1 模式改名

- 對外一律：**派對模式**（原「一般模式」）、**輕量模式**（原「少人模式」）。
- 內部代號不動（`mode: 'standard'`／`'small'`），避免舊快取與既有測試失效；
  對照寫在 `docs/phase4-rules.md` 開頭。
- 涵蓋：登入後大廳標題、角色配置的模式切換與說明、對局頁標題與提示條、
  開局條件錯誤訊息、上帝公告、文件與測試。

### 17.2 說明書與版權聲明

| 入口 | 位置 | 何時看得到 |
| --- | --- | --- |
| **遊玩說明** | 登入頁「進入」下方按鈕 | 不需登入 |
| **版權聲明** | 遊戲選擇頁面最下方灰色小字（只有一個入口） | 登入進遊戲室後 |

- 兩份原檔（`狼人殺_遊戲說明書.txt`、`狼人殺_版權與免責聲明.txt`）留在
  `狼人殺專案` 資料夾，**沒有改動**；專案內複本為 `src/content/manual.md`、
  `src/content/copyright.md`，由自製 Markdown 渲染器排版（標題／表格／清單／粗體／連結），
  全螢幕面板可捲動、ESC 或點背景關閉。
- 不使用 `dangerouslySetInnerHTML`。

### 17.3 網站標誌

- 新增純 SVG 狼頭徽記（沿用既有立繪的單線風格與低飽和配色），顯示於登入頁；
  `public/favicon.svg` 作為分頁圖示。

### 17.4 BGM（兩首分軌）

| 曲目 | 處理 | 用在哪裡 |
| --- | --- | --- |
| `public/audio/bgm-main.mp3`（**第 1 首** `狼人殺BGM.mp3`） | 裁掉最後 1 秒、尾端 3 秒漸弱 | **進入對局後**（兩模式相同） |
| `public/audio/bgm-party-lobby.mp3`（**第 2 首** `狼人殺BGM-2.mp3`） | 裁掉最後 9 秒、尾端 3 秒漸弱 | **兩個模式的等待大廳** |

> V4.1：先前把第 1／第 2 首的檔案對應寫反了，已依檔名修正（`狼人殺BGM.mp3`＝第 1 首、`狼人殺BGM-2.mp3`＝第 2 首）。

- 兩首皆循環；切換時淡出／淡入，不會同時播放；登入後才播、回登入頁即停。
- 靜音開關照舊；autoplay 被擋時靜默略過。
- **按鈕不做任何點擊音效**；其餘情境音效沿用 V3 的合成短音，不當主 BGM。

### 17.5 驗證（本機實跑）

| 指令 | 結果 |
| --- | --- |
| `npm run typecheck` | 0 錯 |
| `npm run build` | 成功 |
| `npm test` | 166 個測試全數通過（157 ＋ 新增 `tests/v4-ui.test.mjs` 9 項；第三輪後為 192，見 18.5） |
| `npm run acceptance` | PASS 13 / FAIL 0 / SKIP 52 / TOTAL 65 |
| `npm run audit` | 0 弱點 |

### 17.6 部署與手機

本輪（17 節）當下未部署；實際部署與資安修復見第十八節。


---

## 十八、V4 資安修復與正式上線（2026-12-03）

### 18.1 修了什麼

完整清單見 `docs/phase4-security.md`。重點：

- **IP 信任**：`TRUST_PROXY`（render／cloudflare／none），render 模式只取 `X-Forwarded-For` 最右邊一跳；未設定時僅在 Render 環境（`RENDER` 注入）預設 render、其餘預設 none 不信標頭（EP）；
  客戶端自帶標頭不能再繞過永久封鎖或封鎖別人。
- **死者不能行動**：夜間技能入口與狀態機雙重檢查 `alive`。
- **女巫跨夜**：用過解藥後毒藥仍可用；同夜雙用改由「每夜只能提交一次」擋下；空刀夜不消耗解藥。
- **獵人**：`HUNTER_SHOOT` 不再被其他事件提前結算，開槍不能被 `vote` 封包取消。
- **投票驗證**：只能投存活玩家，PK 只能投候選人。
- **訪客隔離**：`phase_changed`／`speaker_changed`／`game_over` 只發給已入房玩家。
- **座位接管**：遊戲中不得用同暱稱接管離線座位；等待大廳可接回但不繼承主持人。
- **卡局**：持麥者斷線 8 秒後自動換人；主持人另有「強制換人」。
- **AI**：閒置清空不再被 AI 座位卡住；AI 會用藥、配對情侶、開槍、PK 只投候選人。
- **安全標頭**：CSP、X-Frame-Options: DENY、nosniff、Referrer-Policy、Permissions-Policy、HSTS（production）。
- **其他**：角色設定陣列上限與去重、死者／幽靈頻道節流、訊息上限 1000、
  首次載入不再跳紅字、出局者投票改顯示「無法投票」、BGM 被 autoplay 擋後第一次手勢自動重播、
  `x-powered-by` 關閉、不存在的資產路徑回 404（不再把 index.html 當成檔案回傳）。

### 18.2 「按檢查就扒光」的實際防護

DevTools 無法被網站禁止，但已確認：

- production bundle 不含 `PASSWORD_HASH`、`JWT_SECRET`、Gemini 金鑰、GitHub PAT、伺服端函式名。
- `dist` 沒有 source map；線上請求 `*.js.map` 回 404。
- `/package.json`、`/server/index.ts`、`/README.md` 等路徑一律 404（不再回 index.html）。
- 未登入連線收不到任何對局事件；角色／查驗／私聊都經 `projectStateFor` 裁剪。

### 18.3 測試（本機實跑）

| 指令 | 結果 |
| --- | --- |
| `npm run typecheck` | 0 錯 |
| `npm run build` | 成功 |
| `npm test` | **179 個測試全數通過**（166 ＋ 新增 `tests/v4-security-fixes.test.mjs` 12 項 ＋ 女巫空刀 1 項） |
| `npm run acceptance` | PASS 13 / FAIL 0 / SKIP 52 / TOTAL 65 |
| `npm run audit` | 0 弱點 |

### 18.4 部署（Render Free，已上線）

- GitHub：`xu3gl4fm06xu3gl4fm06/wolfgame` main，commit `c540e43`（V4 程式）與後續硬化 commit。
- Render：手動 Deploy 成功，服務 live 於 <https://wolfgame-dqvd.onrender.com>。
- 環境變數（Dashboard）：`NODE_ENV=production`、`JWT_SECRET`、`TRUST_PROXY=render`、
  `GEMINI_API_KEY_1/2`、`BAN_STORE=github`、`BAN_STORE_REPO=xu3gl4fm06xu3gl4fm06/wolfgame-banlist`、
  `BAN_STORE_TOKEN`（fine-grained／classic PAT，僅該 repo Contents 讀寫）。
- 永久黑名單改用**私有 repo** `wolfgame-banlist`（`ban-list.json`），不再放公開位置。
- 自動部署（autoDeploy）未開啟：push 後需到 Dashboard → Manual Deploy → Deploy latest commit。

### 18.5 線上驗證（實際請求）

- `/api/health` 200；首頁 200。
- 回應標頭：CSP、X-Frame-Options、X-Content-Type-Options、Referrer-Policy、HSTS 全部存在。
- 登入成功（HttpOnly cookie），3 人輕量模式實際開局到 `GAME_OVER`，房間可正常關閉。
- 未登入訪客連線：`phase_changed`／`speaker_changed`／`game_over` 全部收不到。
- bundle 掃描：無金鑰、無 source map、無伺服端原始碼。

### 18.6 誠實限制

- Render Free 閒置 15 分鐘會休眠，首次喚醒可能等 30～60 秒；這是平台行為。
- 仍無法阻止使用者用 DevTools 看**自己的**畫面與封包；能保證的是伺服端不送出不該送的資料、
  前端不含任何機密。
- 自動部署未開啟，之後每次 push 都要手動按一次 Deploy。


---

## 十八、V4 第三輪（2026-12：BGM 規則、AI 行為、介面重做）

### 18.1 BGM 與音效

| 場景 | 曲目 |
| --- | --- |
| 兩個模式的等待大廳（WAITING） | 第二首 `bgm-party-lobby.mp3`（舊 BGM，裁最後 9 秒＋漸弱） |
| 進入對局後（任何模式、任何相位） | 第一首 `bgm-main.mp3`（新 BGM，裁最後 1 秒＋漸弱） |

- 不再隨模式切換；音量調大（0.46／0.40）。
- 右上角靜音按鈕改成**只有喇叭圖示** 🔊／🔇，沒有任何文字。
- 按鈕仍然不做點擊音效；情境音效不變。
- 角色圖示全部改成**表情符號**（21 個角色各一個 emoji）。

### 18.2 AI 行為

- 提示會帶入**自己的角色與完整能力說明**、合法私有資訊、存活名單、最近 20 則公開對話。
- 明確告訴模型「你不知道誰是 AI」「其他所有人都可能是狼人」。
- 以贏為目標的發言：點名、給理由、回應、表態投票；個性只留語氣底色。
- 懷疑分數從公開對話累積（被指 +2、被保 -1.2、被針對則反懷疑 +2.5），
  投票選最可疑者；預言家／偵探的查驗結果加權；狼人不投隊友、盡量不連投同一人。
- 記住自己最近 6 則發言，提示要求不要重複；重複時改用依角色生成的備援句，
  解決「一直講同一句」的問題。
- 沒有金鑰時只用規則式備援句（誠實限制，見 `docs/phase4-rules.md` 12.5）。

### 18.3 介面重做

- **不整頁滾動**：固定 100dvh，桌機三欄、手機分頁；只有面板內部必要時才滾。
- 聊天**自動捲到最新**，不再需要自己往下滑；未讀數量顯示在分頁上。
- 大廳**只顯示已入座玩家**，不再畫 10 個空位；「加入房間」自動坐進下一個空位，
  不提供換位。
- 進房後**自動入座＋自動準備**，主持人按「開局」就能開始。
- 輪到自己發言／投票／遊戲結束時，手機自動切到「行動」分頁。
- 桌機／手機都維持同一個視窗高度，相關功能不會被拉得很遠。

### 18.4 UI 資源

參考 HyperUI、Uiverse、daisyUI、Radix UI、shadcn/ui 的**設計模式**（皆 MIT），
以純 CSS 手寫；**沒有新增任何 npm 依賴**，避免建置與供應鏈風險。
詳見 `docs/phase4-rules.md` 第 13 節。

### 18.5 驗證（本機實跑）

| 指令 | 結果 |
| --- | --- |
| `npm run typecheck` | 0 錯 |
| `npm run build` | 成功 |
| `npm test` | 192 個測試全數通過 |
| `npm run acceptance` | PASS 13 / FAIL 0 / SKIP 52 / TOTAL 65 |
| `npm run audit` | 0 弱點 |
| SSR 實際渲染 | Entry／Lobby／Game 三個畫面皆正常，大廳只渲染已入座玩家 |

### 18.6 部署（已完成）

- **2026-12-03 17:23（UTC+8）**：推送 commit `6cf1c26` 到 GitHub `main`，
  於 Render Dashboard 按 **Manual Deploy → Deploy latest commit**。
- 部署 ID `dep-dc8ja56q1p3s738a8kl0`，建置 **31.9 秒**，狀態 **Deploy succeeded | Live**。
- 線上驗證（實際請求）：
  - `GET /api/health` → 200 `{"ok":true}`
  - 前端 bundle `index-PeLquVGT.js` 含新字串（遊玩說明／版權申明／派對模式／輕量模式／mobile-tabs／🔊／🐺…）
  - `GET /audio/bgm-main.mp3`、`/audio/bgm-party-lobby.mp3` → 200；舊 `/audio/wolf-bgm.mp3` → 404
  - `POST /api/login` → 200；Socket `join` → `joined` + `state_update`；
    `mode: standard`、`phase: WAITING`、`seats` 不含 `role`；開局提示為新文案
- 提醒：Render Free 15 分鐘無流量會休眠，冷啟動約 1 分鐘。


---

## 十九、V4.1 修正（2026-12：重連、BGM、版面）

### 19.1 遊戲中關分頁後可以回到房間（嚴重 bug 修正）

- 問題：遊戲開始後，玩家直接關掉分頁，重新登入會顯示「遊戲正在進行，無法加入」，
  等於被永久鎖在房間外，主持人也回不來。
- 修正：**允許同暱稱接回離線座位**（條件：該座位離線、暱稱完全相同）。
  - 角色、座位、存活狀態全部保留；
  - 遊戲中接回會**保留主持人**（否則沒人能關房／推進）；
  - 陌生人（不同暱稱）仍被 `GAME_IN_PROGRESS` 擋下。
- 安全取捨：知道共用密碼的人理論上可冒用別人的暱稱接回；本遊戲是私人親友房，
  以「不被永久鎖死」為優先，已在 `docs/phase4-rules.md` 標註。
- 回歸測試：`tests/reconnect.test.mjs`（關分頁→同暱稱接回→角色保留；陌生人被擋）、
  `tests/v4-security-fixes.test.mjs` V4S-9 同步改為驗證新行為。

### 19.2 BGM 兩首修正（先前剛好顛倒）

| 曲目 | 來源 | 處理 | 用在哪裡 |
| --- | --- | --- | --- |
| 第 1 首 `bgm-main.mp3` | `狼人殺BGM.mp3` | 裁最後 1 秒＋尾端 3 秒漸弱（182.6 秒） | 進入對局後 |
| 第 2 首 `bgm-party-lobby.mp3` | `狼人殺BGM-2.mp3` | 裁最後 9 秒＋尾端 3 秒漸弱（218.6 秒） | 兩個模式的大廳 |

### 19.3 版面修正（「看不到／對不準」）

- 找到根因：對局／大廳的外層 grid 沒有指定列高，且沿用了舊的 `align-items: start`，
  面板高度被內容決定，`flex: 1; min-height: 0` 的聊天區因此被壓成 0 高 →
  **AI 發言看不到**、面板位置忽高忽低。
- 修正：`grid-template-rows: minmax(0, 1fr)` ＋ `align-items: stretch`；
  聊天區、公告區改為撐滿父層並在內部滾動；手機重置舊的 `flex-direction: row`。
- 手機「行動」分頁新增**最新一則發言條**（點一下跳到訊息分頁），
  就算不切分頁也看得到 AI 剛說了什麼。
- 設定分頁的「開局」按鈕固定在面板底部，不會被角色設定擠到看不見。
- 分頁斷點統一為 1024px（手機／平板用分頁，桌機三欄）。
- V4.2：手機頁首改兩列（標題／副標一列、按鈕一列），不再互相擠壓；
  倒數「不限時」不再接「後自動推進」這種怪字；玩家名單不再被徽章擠掉名字。

### 19.4 驗證（本機實跑）

| 指令 | 結果 |
| --- | --- |
| `npm run typecheck` | 0 錯 |
| `npm run build` | 成功 |
| `npm test` | **196 個測試全數通過** |
| `npm run acceptance` | PASS 13 / FAIL 0 / SKIP 52 / TOTAL 65 |
| `npm run audit` | 0 弱點 |

### 19.5 部署（已完成）

- **2026-12-03 19:30（UTC+8）**：推送 commit `afdbe7d`，於手機 Render Dashboard
  按 Manual Deploy → Deploy latest commit。
- 部署 ID `dep-dc8l5lvf3r2c73f88vs0`，狀態 **Deploy succeeded | Live**，耗時 1 分鐘。
- 線上驗證：`/api/health` 200；bundle `index-s2TNDBjm.js`／`index-Cv7nUehA.css`
  與本機建置一致；`latest-line`、兩列頁首 CSS、grid 列高修正都在；
  `/audio/bgm-main.mp3`（4,278,416 bytes）與 `/audio/bgm-party-lobby.mp3`（5,373,312 bytes）
  皆 200，且大小符合第 1／第 2 首對調後的正確版本。
- 先前的 `c03b7a7`（重連、BGM 對調、聊天高度修正）也是實際部署過的版本。


---

## 二十、V5 修正（2026-12-04）

### 20.1 Bug 修正
- **真人被標記成 AI**：`sit` 與 `releaseSeat` 未清除 `isAi`，真人接手 AI 座位會顯示 AI；
  已修正並加測試。
- **聊天室未清空**：開局與回到大廳時改為清空**所有**聊天頻道（含上一局發言／死者頻道）。
- **BGM 背景播放**：分頁切到背景／最小化時暫停，回前景恢復。
- **上帝日誌洗版**：移除「換 X 發言」逐位雜訊。
- **死亡不知道**：新增全螢幕大字提示（出局／放逐／平安夜／遊戲結束），5 秒自動消失。

### 20.2 名稱與排序
- 「灶門炭治郎」→ 正確的「**竈門炭治郎**」（遊戲、說明書、版權聲明同步）。
- AI 角色改為依原作分組排序：
  我的英雄學院（綠谷、爆豪）→ 暗殺教室（殺老師、赤羽業、潮田渚）
  → 鬼滅之刃（竈門炭治郎、我妻善逸）→ 進擊的巨人（艾連）→ 我獨自升級（成振宇）。

### 20.3 AI 行為
- Prompt 加入求勝、悍跳／帶風向、針對他人發言回應、明確投票立場、避免重複。
- 記憶保留 12 句、提示只放最近 8 句，降低跳針。

### 20.4 UI/UX
- **單列頁首**：大廳／對局只有一列，靜音鈕整合進頁首右側，不再單獨佔一列。
- **標誌只在登入頁**：大廳／遊戲內不顯示狼頭標誌。
- 全域字體放大（17px 起）並加粗（600／標題 800）。
- 卡片式面板（20px 圓角）、膠囊按鈕、統一間距、移除多餘留白。
- 上帝公告與玩家發言分頁分離，公告改為金色左框樣式。
- 參考 Apple 官網的排版原則（大字、留白、少裝飾、清楚層級）與 HyperUI／daisyUI 的
  卡片與分頁樣式，以純 CSS 實作，沒有新增依賴。

### 20.5 驗證
- `npm run typecheck` 0 錯、`npm run build` 成功。
- `npm test`：**204 / 204 全過**（新增 `tests/v4-fixes.test.mjs` 8 項）。
- `npm run acceptance`：PASS 13 / FAIL 0 / SKIP 52 / TOTAL 65。
- `npm run audit`：0 弱點。

---

## 二十一、V6 修正（2026-12-12，本機驗證、尚未部署）

### 21.1 UI
- 移除 V5 全域 17px／字重 600 覆蓋，改為 16px 起、字重 450，標題 750；說明文字降為 0.86rem 正常字重。
- 大廳設定欄：已選角色移到角色庫左側並優先顯示；發言秒數同列；靈魂互換長說明改為可展開摺疊；角色卡與預設按鈕壓縮。
- 玩家名字改為換行顯示，不再被主持／AI／已準備徽章截斷成「測試…」。
- 遊戲玩家列只列實際玩家，不再顯示 6～10 號空位；遊戲與大廳頭像統一，不以機器人圖示暴露 AI（大廳仍保留 AI 徽章供主持人管理）。
- Toast 改為浮在頁首下方，不再佔版面一列；大字公告改靠上顯示，不遮住發言／行動按鈕。
- 遊戲左右欄移除雙層外框；聊天改為時間／暱稱／內容對齊欄位；夜間狼隊資訊改兩欄對齊。
- 登入頁移除無作用的靜音鈕（登入前 BGM 本來就停止）；說明書入座描述同步為自動入座。

### 21.2 聊天與 BGM
- 大廳聊天、遊戲發言、上帝公告改為訊息陣列變更後於下一幀捲到底，不只看訊息數量。
- BGM 對應維持大廳第二首、對局第一首，音量調整為 0.52／0.48；加入 transition guard，快速切換場景時舊淡出回呼不會重啟錯誤場景，換曲時舊音源明確暫停。

### 21.3 重連與多分頁
- 伺服器改為追蹤同一玩家的所有分頁 socket，狀態／訊息／階段／輪到你事件廣播到每個分頁。
- 關閉其中一個分頁不再把玩家標為離線，也不再誤啟持麥寬限或座位 TTL。
- 同暱稱重新登入時以「是否真的還有活連線」判定，不再只看可能殘留的 online 旗標，避免關分頁後被誤判暱稱占用。
- 離座後保留 socket 對應，未入座玩家仍能收到後續狀態更新。

### 21.4 AI
- 懷疑分數改以訊息鍵值追蹤已處理發言；聊天清空或超過上限截斷後，新指控不會因總數變少被永久跳過。
- 新增全體 AI 最近發言紀錄，不同 AI 交替發言也不會輪流講同一句備援台詞。

### 21.5 驗證
- `npm run typecheck` 0 錯、`npm run build` 成功。
- `npm test`：**211 / 211 全過**（新增 `tests/v6-fixes.test.mjs` 7 項）。
- 本機截圖檢查登入／大廳／遊戲桌機與手機寬度，無整頁水平或垂直溢出。

---

## 二十二、V7 大改（2026-12-12，本機驗證、尚未部署）

### 22.1 UI 重新設計
- 設計語言改為「夜晚村莊海報 × 紙面桌遊」：夜幕深青底、奶油紙面板、月亮黃主行動、餘燼紅危險、墨色文字；襯線大標題（系統字型堆疊，無新增依賴）。
- 全站去描邊：卡片、按鈕、輸入框、徽章、座位牌、角色卡、聊天紙條、說明書表格一律實色填滿，靠明暗面與硬陰影分層，不再用 1px 線框或膠囊描邊按鈕；鍵盤 focus 用月亮黃實色外擴。
- 自己座位月亮黃牌、已選角色墨色牌、聊天改紙條、公告餘燼紅實色、Toast 月亮黃實色移至底部不遮行動區；標誌只在登入頁。
- 截圖迭代三輪修正：玩家名被徽章擠成直排、公告與 Toast 重疊、聊天文字被擠成一字一列、角色頭像描邊圓、停用按鈕過淡。截圖在 `screenshots/v7-*.png`。

### 22.2 AI 陪玩深度實測與修正
- 本機模擬 harness 跑多批完整對局（每批 30 局；派對 5/7/9/10 人多種板子、靈魂互換、輕量 3/4 人、含真人腳本玩家），備援發言、無真實金鑰。
- 發現並修正：守衛連守同一人被空守、發言表態與投票不一致、女巫隨機毒好人、狼隊夜間各投各的稀釋刀人、通用備援句跨 AI 重複、騎士/長老/幽靈/白狼王白天技能從不使用、預言家跳身分句式不被辨識。
- 修法：狼隊共享公開資訊協調刀人（優先跳神職、避開被關押者）；守衛不連守且守跳神職者；神職依公開懷疑選目標；女巫毒藥只毒被多人指控且未跳神職者；發言表態記錄並在投票兌現；備援句池擴充與全體記憶；AI 白天技能證據夠強才用；私有資訊補藥水/上一晚目標/一次性技能/情侶。
- 修後模擬：守衛連守與發言投票不一致歸零，無卡局、無死者 AI 行動、無狼投隊友；女巫偶爾毒到被多人指控的好人屬合理誤判。真實 Gemini 發言品質未驗證（未使用紀錄檔金鑰）。

### 22.3 驗證
- `npm run typecheck` 0 錯、`npm run build` 成功（dist 已還原正式雜湊）。
- `npm test`：216 通過、1 項（SW-12 真實對局）在與截圖工具並行時逾時失敗，單獨重跑該檔 13/13 全過，合計 217 項全過（新增 `tests/v7-fixes.test.mjs` 6 項）。
- 額度：主要額度使用 9%，未達 80% 暫停門檻。未 push、未部署、未登入任何帳號。

---

## 二十三、V8 AI 陪玩大腦（2026-12-12）

使用者質疑 AI 沒有獨立思考、一直說同樣的話、沒有有價值訊息與質疑算計。量測證實 V7 備援發言確實是模板池，V8 改為結構化認知：

- **信念盤面**：每位 AI 從公開資訊建立對每位玩家的懷疑分數與理由（跳身分/對跳、指控/保人、票型、死亡、原話、矛盾偵測）；persona 固定權重讓不同 AI 判斷不同。
- **發言計畫**：策略（質疑/辯護/揭露/保人/悍跳/推票/試探）＋證據＋質疑問題＋預期投票；被質疑先回應、改票交代理由、狼人悍跳記住編造查驗。
- **品質閘門**：Gemini 輸出沒點名/沒證據/泛稱/重複就重寫一次，再不過降級為計畫證據組句；備援句引用原話/票型/死亡，不再模板輪播。
- **決策一致**：投票、夜間、白天技能共用信念分數；發言表態兌現投票。

量測（`scripts/ai-sim.mjs`，真人腳本跳身分改口/帶風向）：V7 基準 12 局 189 句，完全重複 40.7%、泛稱理由 33.3%、具體引用 17.5%、明確表態 12.7%；V8 20 局 300 句，同局完全重複 0%、泛稱 0%、具體引用 90%、提問質疑 86%、明確表態 96.7%、發言-投票一致 99.3%。詳見 `V8-PROGRESS.md`。

驗證：typecheck 0 錯、build 成功、`npm test` 以任意本機測試密碼跑滿 **222/222 全過**（dist 雜湊已還原，未碰真實密碼）；新增 `tests/v8-fixes.test.mjs` 5 項。真實 Gemini 發言品質未驗證（未使用紀錄檔金鑰），待部署後實測。未 push、未部署、未登入；主要額度使用約 10%。

---

## 二十四、V9 多主題選擇（2026-12-12，本機驗證、尚未部署）

使用者希望主題多種一點，在畫面最上面 BGM 按鈕旁給玩家選擇，分深色模式與淺色模式兩區塊：

- **主題按鈕**：登入頁、大廳、遊戲頁首都在 🔊/🔇 旁（登入頁先前未渲染 BGM 鈕，V9 一併補上控制列）。點開面板分「深色模式」「淺色模式」兩區塊，每個主題一張實色色票卡（底色/面板色/主色三色塊＋名稱），目前選中以實色反轉＋勾標記；點外面、選完或按 ESC 關閉，手機面板固定左右貼齊不溢出。
- **深色模式（4 種）**：墨藍月夜（預設）、黑紅暴牙、深紫夜霧、森夜獵場。面板也是深色階梯面。
- **淺色模式（4 種）**：冷月銀藍、黑白紅印章、紫霧粉霞、奶茶紙面。
- **切換方式**：CSS 變數 token＋`<html data-theme>`，選擇存 `localStorage`（`wolfgame-theme`），重新整理保留、渲染前先套用不閃爍；不影響遊戲狀態、socket 與聊天捲動。UI 結構不變：實色填滿、去描邊。
- **新 LOGO**：原創幾何狼頭＋垂出下巴外的大暴牙，顏色走主題變數隨主題適配；`public/favicon.svg` 同步換新。角色頭像底圓也改走主題色。
- **驗證**：逐一切換 8 種主題檢查登入頁無溢出、面板/文字色正確；截圖 `screenshots/v9-*.png`（面板桌機/手機、深色登入/大廳/遊戲、淺色登入/大廳，及八種主題登入頁）。新增 `tests/v9-fixes.test.mjs` 6 項。
- **細節修正（間距與對齊稽核）**：登入頁密碼輸入框與「進入」按鈕原本 0 間距，改為標籤 6px、欄位組 14px、輸入框到主按鈕 16px、按鈕間 12px；全站建立 6/8/12/16px 間距節奏，統一面板內距、玩家列/角色卡/聊天紙條間距、主題面板區塊間距與同列控制高度（輸入框/送出/目標按鈕 48px、主按鈕 52px）。截圖 `screenshots/v9fix-*.png`，回歸測試 `tests/v9-spacing.test.mjs`。

---

## 二十五、V10 圖示/立繪/BGM 音量（2026-12-12，本機驗證、尚未部署）

- **LOGO 修凸點**：殘月完整收進圓盤，全部圖形以圓盤 clipPath 裁切，邊緣乾淨無凸出；獠牙保留，favicon 同步。
- **21 角色立繪全換**：改成 LOGO 幾何實色風格（圓盤底、多邊形、實色填滿），每角不同輪廓/道具：狼系以王冠/花/面具/鬃毛區分，神職與村民以帽子、道具、表情區分，熊/烏鴉/幽靈為動物/靈體造型。
- **表情符號全換自繪圖示**：喇叭、調色盤、說明書、警告、關閉、勾選、加減、玩家座位頭像（狼耳人物，真人/AI 同圖不洩漏身分）皆為原創 SVG。
- **登入畫面無 BGM 控制**：登入前不播 BGM，只留主題按鈕；大廳/遊戲保留。
- **BGM 音量調整**：喇叭圖示點開面板，靜音切換＋0~100 滑桿＋百分比，即時套用、localStorage 記住、滑到 0 等同靜音、取消靜音恢復先前音量；場景切換（大廳第二首/對局第一首）與淡入淡出不變。
- **彈出訊息不擋部件**：大字公告與 toast 改為版面內橫幅（頁首下方，把內容往下推），移除陰影，不再浮蓋分頁/按鈕/版權列。

---

## 二十六、V11 暴牙遊戲室＋操作邏輯打掉重來（2026-12-13）

使用者實玩回饋：大廳與遊戲內操作邏輯都很怪，傳了訊息看不到要跑去別處找、不是所有按鈕都有按下反饋；授權不用保留舊版設計，UI 整個打掉重來。根源是手機版「行動／玩家／訊息」互斥分頁：發言框在行動分頁、訊息列表在訊息分頁，送出當下看不到自己的訊息。

- **暴牙遊戲室**：登入（暱稱＋密碼）後先進遊戲室，上下滑動（scroll-snap）挑遊戲。狼人殺卡放自繪狼頭 LOGO 頭像、顯示大廳人數/對局狀態，點了進大廳（對局中直接回對局）；其他三張卡只寫「即將推出」（不寫遊戲名字），按了搖晃＋提示、不進場。大廳頁首有「← 遊戲室」，遊戲結束可「再來一局（回大廳）」或「回遊戲室」，登出在遊戲室。
- **訊息永遠可見**：拆掉大廳與遊戲全部分頁。手機版＝玩家橫向小卡條＋設定/行動中間捲動＋聊天固定底部（約 1/3 高），輸入框就在訊息流底部，送出立刻看到自己訊息（主色標示）並自動捲到底。遊戲內發言＋上帝公告併成同一條訊息流，不再分「發言／公告」分頁；聊天不再跳 toast 重複顯示。桌機維持三欄同屏（玩家／設定或行動／訊息）。
- **全站按下反饋**：所有按鈕、遊戲卡、主題卡、AI 籌碼、投票/技能目標、開關、下拉選單都有 active 縮放＋變亮，停用狀態不假裝可按。
- 保留：8 主題（深/淺）、BGM 音量、大廳設定/角色配置/AI 陪玩、說明書、公告版面內無陰影、實色去描邊、自繪圖示無 emoji、21 角色立繪；遊戲規則/伺服器/AI 大腦/房間密碼未動，無新依賴。
- **驗證**：本機實跑（任意測試密碼）桌機＋手機截圖 `screenshots/v11-*.png`（遊戲室、大廳聊天送出可見、遊戲夜晚、手機發言送出可見）；回歸測試 `tests/v11-fixes.test.mjs`。

---

## 二十七、V12 聊天室式大廳／遊戲（2026-12-13）

使用者確認方向：像聊天室一樣，訊息佔滿畫面，操作按鈕浮在下面。參考社交推理遊戲（玩家頭像格＋底部投票列）與聊天 App（全屏訊息流、底部固定輸入、底部操作區）UX 重做資訊架構，不抄資產。

- **遊戲＝聊天室**：頂部只留一行（階段／輪次／倒數＋自己角色 chip，點開看身分詳情）；玩家做成清楚的頭像列（座號、名字、存活/出局/發言中），投票、開槍、技能選目標直接點玩家頭像；訊息流佔滿主要畫面（氣泡式，自己靠右主色、他人靠左附頭像暱稱）；當前行動（發言提示/投票/夜晚/技能/幽靈/主持工具/結算）做成底部浮動操作區，輸入框在最底。
- **公告只出現一次**：上帝公告併入訊息流中央顯示，移除公告紅條與 toast 重複（輪到誰、勝負、系統公告都不再跳 toast，改由頂部狀態＋底部操作區＋訊息流呈現）。
- **大廳同理**：玩家頭像列＋聊天佔滿畫面；準備／設定／開局在底部操作區，設定（角色配置/AI/主持工具）收合展開、聊天永遠可見，輸入框在最底。
- **即將推出卡**：只寫「即將推出」，不寫遊戲名字，改問號圖示。
- 全部按鈕含玩家卡、角色 chip 都有按下反饋；手機優先，桌機置中欄寬適配。規則／伺服器／AI 大腦／房間密碼未動，無新依賴。
- **驗證**：截圖 `screenshots/v12-*.png`（大廳/遊戲/投票手機版、遊戲/大廳桌機版）逐張自檢；回歸測試 `tests/v12-fixes.test.mjs`。

---

## 二十八、V13 視覺修正（2026-12-13）

使用者回饋：聊天介面頭像都沒有立繪、「暴牙狼人殺」直接改名「狼人殺」、LOGO 立繪變得很怪、遊戲選擇卡片也很醜。

- **玩家立繪頭像**：通用剪影換成幾何實色人物立繪（同 21 角色立繪語言），共 10 種造型（刺蝟頭、鮑伯頭、反戴帽、兜帽、丸子頭、莫西干、狼耳、頭帶、捲髮眼鏡、側分），依座號穩定分配，同一玩家在玩家列與聊天永遠同造型；真人/AI 同一套，不洩漏 AI 身分，遊戲中不用真實角色立繪當頭像（自己角色 chip 仍用自己角色立繪）。
- **改名**：全站「暴牙狼人殺」改為「狼人殺」（標題、遊戲卡、說明書、版權聲明、封鎖頁、README、測試斷言）；「暴牙遊戲室」名稱不變。
- **LOGO 重做**：耳朵外張、額前與臉頰鬃毛、長吻部、怒眉紅眼、齜牙嘴＋明顯大獠牙、殘月；favicon 同步。
- **遊戲卡重新設計**：狼人殺卡改夜晚場景主視覺（殘月、星、遠山、松林剪影＋大狼頭立繪壓卡），文字層級放大；即將推出卡改色場景剪影＋問號月亮＋COMING SOON，只寫「即將推出」。上下滑動與按下反饋保留。
- **驗證**：SSR 渲染真實元件＋假狀態截圖 `screenshots/v13-*.png`（遊戲室手機/桌機、大廳、遊戲聊天、頭像總覽）逐張自檢；回歸測試 `tests/v13-fixes.test.mjs`。

## 二十九、V13.1 細節自檢修正（2026-12-13）

放大 V13 截圖逐項自檢後修正，未部署：手機玩家列改 6 張卡剛好滿版（第 5 張不再被切一半，7 人以上才橫滑）；聊天氣泡時間改浮動靠右，文字不再被時間擠出孤字換行；遊戲卡說明固定兩行，「5～10」不再拆開；LOGO 殘月由右上（被耳朵壓住、只剩一小片）移到頭頂兩耳之間，星點移到左側臉頰外，favicon 同步；踢出鈕縮小不壓頭像；即將推出場景高度降低不空一大塊。回歸測試 `tests/v131-fixes.test.mjs`。

## 三十、V14 層級分離＋免費授權 BGM（2026-12-13，V14.1 配色回 V13.1）

使用者回饋：配色變化太少像同一個顏色在玩；BGM／說明書／版權聲明僅屬於狼人殺而非整個網站；網站 BGM 另找適合的；版權聲明登入後才看得到並依新 BGM 重寫。

- **配色**：V14 多色版使用者覺得更怪，V14.1 已還原 V13.1 視覺/配色（拿掉 pop 色票、漸層與輪色），只保留層級與 BGM 修正。
- **層級分離**：網站層（登入／暴牙遊戲室）與遊戲層（狼人殺大廳／對局）分開。登入頁移除狼人殺說明書；遊戲室只有「網站 BGM」控制、無說明書無版權聲明；狼人殺內才有「狼人殺 BGM」控制、說明書（大廳）與版權聲明（登入後、狼人殺內才顯示）。
- **BGM 換免費授權曲目**（Kevin MacLeod, incompetech.com, CC BY 4.0，96kbps、尾端漸弱循環）：遊戲室《Carefree》`bgm-hub.mp3`、狼人殺大廳《Sneaky Snitch》`bgm-wolf-lobby.mp3`、對局《Darkest Child》`bgm-wolf-game.mp3`；舊曲目移除。版權聲明第三條依新曲重寫並標註署名與授權連結。
- **驗證**：SSR 渲染真實元件截圖 `screenshots/v14-*.png`（遊戲室深/淺、大廳、遊戲、版權頁）逐張自檢；回歸測試 `tests/v14-fixes.test.mjs`。

## 三十一、V15 實玩修正（2026-12-13）

使用者實玩截圖回饋：淺色模式出現深色區塊不和諧、區塊間隔沒做好、上滑看訊息被 AI 新訊息強迫捲到底、AI 太早斷定結果。

- **淺色協調**：4 個淺色主題頂欄/底部操作區/結算條改淺色調、選取底改柔和色、遊戲卡場景改淺色天空/山/林（scene token），不再突兀深藍/近黑大塊。
- **間距遮擋**：角色條可換行不被切、公告與結算間距、頂欄標題/角色 chip 截斷保護、遊戲卡 tag 不被 LOGO 壓、副標完整顯示。
- **訊息捲動**：只有已在底部附近才自動捲；上滑閱讀中不搶捲動，顯示「有新訊息」提示鈕；自己送出才捲到底。大廳聊天同理（`src/useFeedScroll.ts`）。
- **AI 不武斷**：計畫加確定程度（情報量/證據強度），早期低確定用不確定語氣、提問探情報、暫定立場；引用去除嵌套轉述。回歸測試 `tests/v15-fixes.test.mjs`。

## 三十二、V16 房間卡住修正＋BGM 更正（2026-12-13，未部署）

使用者實玩：已登入的主持人登出後再進去顯示暱稱已被使用，整個房間被已登出的主持人卡住。根源：`/api/logout` 只清 cookie（session 未作廢、座位未釋放、連線未切）；`leave_room` 遊戲中被 `PHASE_NOT_ALLOWED` 擋下；主持斷線不移交（claim_host 無 UI 入口），WAITING 座位 TTL 2 分鐘、遊戲中座位無期限保留；全員離線判定看可能殘留的 online 旗標。

- **登出／離開統一清理**（`detachPlayer`）：作廢 session、切斷該 session 連線；WAITING／GAME_OVER 直接釋放座位暱稱可重用；遊戲中座位保留供同暱稱接回（角色保留、遊戲內 playerId 引用一併 remap），主持移交在線真人。`leave_room` 任何階段可用。
- **主持移交**：WAITING／GAME_OVER 主持斷線立刻移交在線真人；遊戲中單純斷線保留主持供接回（V4S-9），明確登出／離開才移交。`assignHostIfNeeded` 在線真人優先。
- **全員離線重置**：在線判定改看活連線而非 online 旗標；GAME_OVER 斷線也排座位 TTL。
- **BGM 更正**：新增 BGM 只加在遊戲選擇界面（暴牙遊戲室《Carefree》）；V14 誤換的狼人殺大廳／對局曲還原原本兩首（大廳第 2 首 `bgm-party-lobby.mp3`、對局第 1 首 `bgm-main.mp3`，音量基準照舊），版權聲明第三條同步修正（遊戲室新曲 CC BY 4.0、狼人殺曲目照舊揭露）。
- **驗證**：回歸測試 `tests/v16-fixes.test.mjs`（主持 logout／斷線／遊戲中離開後同暱稱重登、全員離線重置）。

## 三十三、V17 版權位置／下線處理／AI 真人感（2026-12-13，未部署）

- **版權聲明**：只放遊戲選擇頁面（暴牙遊戲室）最下面，遊戲裡不放；內容新增「版權歸屬總覽」分主畫面／狼人殺／即將推出各別歸屬。
- **大廳下線**：等待大廳玩家不論登出/斷線/關分頁直接退出，後面玩家號碼往前補齊連續編號；主持下線權限傳給後一位替補上來的玩家。
- **遊戲中下線**：座位/帳號保留，由 AI 接管（玩家卡與聊天標示「AI 接管」），發言/投票/夜間/技能由 AI 驅動；本人同暱稱回來接回並清除標示。
- **AI 真人感**：實玩模擬抓到自我指控引用、跟票雪球、同模板重複、機器式「第 N 次表態」、萬用證據填充；修為指控邊際遞減＋防跟票分流、問題句式輪替、口語短句長短變化、品質閘門擋機器式自報。模擬近似重複（同局）23.4%→1.6%。
- **界面**：聊天室操作不動；AI 接管標示、版權入口與間距層級小優化。
- **驗證**：回歸測試 `tests/v17-fixes.test.mjs`。

## 三十四、V18 版權聲明整合（2026-12-13，未部署）

- 原本遊戲選擇頁捲動底部與 App 頁尾各有一個版權入口，整合成只有遊戲選擇頁最下面一個；遊戲裡不放。
- 內容改為單一份、分三段：暴牙遊戲室版權聲明（主畫面程式／LOGO／《Carefree》CC BY 4.0 與共通條款）、狼人殺版權聲明（規則／立繪／原本兩首 BGM／AI 動漫角色）、即將推出遊戲版權聲明（自繪問號場景、尚無第三方素材）。
- 回歸測試 `tests/v18-fixes.test.mjs`。
