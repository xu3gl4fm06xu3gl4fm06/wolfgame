# 私人狼人殺（wolfgame）

單房間、文字輪麥的私人狼人殺網頁。前後端即時同步，伺服端全自動上帝（發牌、夜晚結算、白天輪麥、投票、勝負判定），前端以 `state_update` 的 `PublicState` 為唯一真值來源，自己不推導他人角色。入場需密碼門禁，最多 10 人入座、5～10 人開局。

> 本專案狀態保存在**伺服器記憶體**（單例 `RoomState`）。這對免費部署的休眠／重啟行為影響很大，請務必讀「15.6 休眠與保活」與「查證更正與爭議」h 點。

---

## 一、技術棧

- **執行環境**：Node.js ≥ 20（LTS；Oracle init.sh 裝 Node.js 22 LTS）。
- **後端**：Express 4（HTTP `/api/login`、`/api/health`）、Socket.IO 4（即時事件）。
- **前端**：React 19 + Vite 7 + TypeScript（ESM，`"type": "module"`）。
- **安全**：SHA-256 密碼雜湊 + `timingSafeEqual`、以 `JWT_SECRET` 簽章的 session cookie、IP 速率限制與連線數限制、伺服端視角裁剪（`projectStateFor`）。
- **共用契約**：`shared/types.ts`、`shared/constants.ts`；`CONTRACT.md` 為內部介面契約。
- **部署**：Oracle Cloud Always Free ARM + Cloudflare Tunnel（首選）／Render Free Web Service + CNAME（保底）。

## 二、本地啟動

```bash
npm ci                # 依 lockfile 安裝依賴
npm run dev            # 開發模式：同時跑 server + Vite（詳見 scripts/dev.mjs）
npm run build          # = build:server (tsc) + build:client (vite build)
npm start              # production 啟動：node dist/server/server/index.js
npm run typecheck      # 前後端型別檢查
npm run test           # 17 項測試：16 項純函式單元 + 1 項完整對局整合（node --test tests/*.test.mjs）
npm run acceptance     # 第 12 節自動驗收（需先 npm run build，詳見第六節）
npm run audit          # npm audit --omit=dev
```

本地預設 `http://localhost:3000`，健康檢查 `GET /api/health` 應回 200。
`npm test` 的完整對局整合測試需要正確密碼，請用 `TEST_PASSWORD='<正確密碼>' npm test` 注入（不寫死在檔案）；未注入時該項明確略過，其餘 16 項仍全數執行。僅 `NODE_ENV=development` 才存在的 `POST /api/test/reset` 供驗收案例重置記憶體房間，production 無此端點。

## 三、環境變數

| 變數 | 說明 |
| --- | --- |
| `PORT` | 監聽埠。本地／Oracle 為 `3000`；Render Free 預設 `10000`，且須 bind `0.0.0.0`。 |
| `NODE_ENV` | `production` 時啟用正式行為；**production 若缺 `JWT_SECRET` 會拒絕啟動**。 |
| `JWT_SECRET` | Session 簽章密鑰。用 `openssl rand -hex 32` 產生，至少 32 字元，**不得提交**。 |
| `TEST_PASSWORD` | 僅供 `npm test` 與 `npm run acceptance` 的正向登入／完整對局測試注入（見第六、九節），平時不需設定；**任何檔案都不含正確密碼**。 |

複製 `.env.example` 為 `.env` 後自行填值；`.env` 已在 `.gitignore`。**密碼永遠不出現在任何檔案、註解、log、測試、README 或 env 中**；設定檔中僅允許 `JWT_SECRET` 與 `PORT`。

---

## 四、查證更正與爭議（最重要）

> 依 workspace 規範，本章主動指出原指令與官方文件不一致之處。所有結論皆經官方文件查證；**有爭議或無法靜態驗證者，明確標註不可直接參考**。查證日期：2026-11。

### a. Oracle Always Free 規格三處互相矛盾

- 官方 [Always Free Resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) 明載：`VM.Standard.A1.Flex` 每月免費 **1,500 OCPU 小時 + 9,000 GB 小時**，對 Always Free 租戶「equivalent to **2 OCPUs and 12 GB of memory**」；Block Volume **200 GB**（開機磁碟與區塊磁碟合計，預設開機磁碟 50 GB）。
- 原指令寫「**4 核 24GB**」——與上述官方數字不符（應為 2 OCPU / 12 GB）。
- [Oracle Arm 行銷頁](https://www.oracle.com/cloud/compute/arm/) 又寫「Get a free **64-core** flexible VM」，內文另有「flexible VMs with **up to 80 cores**」「bare metal with 160 cores」等**付費／整體平台**規格描述，與 Always Free 配額是不同層次的东西。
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
- **否則所有玩家會被算成同一 IP**（Cloudflare edge IP），導致本專案第 14 節的登入速率限制（`MAX_ATTEMPTS=5`）與連線數限制（`MAX_PER_IP=5` / `MAX_TOTAL=20`）誤判，正常人會被誤鎖。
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

---

## 六、可自動化產出 vs 需手動完成

### 可自動化產出（本 repo 已提供）

- `deploy/cloudflared/config.yml`：本地管理模式 Tunnel 設定（佔位需手填）。
- `deploy/oracle/init.sh`：Ubuntu 22.04 ARM 冪等初始化（Node LTS / npm / pm2 / cloudflared / clone / build / pm2 啟動）。
- `deploy/nginx.conf`：直接部署時的反向代理範例（Tunnel 情境不需要）。
- `render.yaml`：Render Blueprint。
- `.env.example`：`PORT` 與 `JWT_SECRET` 說明。
- `scripts/acceptance.mjs`：第 12 節自動驗收（自行 spawn 建置好的伺服器，每個案例前重置乾淨房間）。
- `tests/unit.test.mjs`、`tests/full-game.test.mjs`：16 項純函式單元測試＋1 項真實 5 人完整對局整合測試（`npm test`）。

### 需手動完成（一律不可自動化）

註冊帳號、申請網域、改 NS、DNS 生效等待、Zero Trust 建 Tunnel 與 token、Oracle 開機器與下載 SSH 金鑰、Render 連 GitHub、Dashboard 填 `JWT_SECRET`、瀏覽器最終確認。以下 15.4 八個步驟逐項列出。

### 15.4 需使用者手動完成的 8 個編號步驟

1. **DnsNeko 註冊並申請 `tw.kg` 子網域**，記下後台提供的 NS 紀錄。（g 點：後綴可用性需註冊後確認。）
2. **Cloudflare 新增站點選 Free**，把 DnsNeko 後台的 NS 改成 Cloudflare 給的兩條 nameserver。（d 點：必須是可註冊 apex；若出現 1093/1116/1049/1099，改後綴或走 Render CNAME；改 NS 前先關 DNSSEC。）
3. **等 DNS 生效**（可用 `dig +short ns` 或 whatsmydns.net 確認，必要時清公眾 DNS 快取）。
4. **Zero Trust → Tunnels 建 `wolfgame`、複製 token、伺服器跑 `cloudflared service install <TOKEN>`**。
   > 標註：**僅 Oracle 路線**；若選 `config.yml` 本地管理模式（填 UUID + credentials-file）則**跳過此步**。Render 路線無 SSH，不做此步。
5. **Public Hostname 設子域名 `wolfgame`、網域選 `tw.kg`、類型 HTTP、URL `localhost:3000`**。
   > 標註：與步驟 4 同屬 **Dashboard token 遠端模式**；與 `config.yml` 本地模式**二選一**。Render 路線改為：Render Dashboard → Custom Domains 加網域 → 在 DNS 加 **CNAME 指向 `onrender.com`** 並按 Render 指示驗證。
6. **Oracle**：建 ARM `VM.Standard.A1.Flex` + Ubuntu 22.04 映像、下載 SSH 私鑰、連上後 `export REPO_URL=...` 再跑 `deploy/oracle/init.sh`；**或 Render**：連 GitHub 帳號、選 repo、由 `render.yaml` 建立 Blueprint。
7. **手動設定 `JWT_SECRET`**：`openssl rand -hex 32` 產生（≥32 字元），寫入 `.env` 或 Render Dashboard 的 Secret / pm2 環境，**不可提交**。
8. **瀏覽器訪問 `https://wolfgame.tw.kg`**，確認入場頁正常、HTTPS 憑證有效（無警示）、devtools 無連線錯誤，再實際開一局。

---

## 七、15.5 對外連線與路徑約定

- 前端 `src/socket.ts` 匯出 `export const socket = io();`——**相對路徑**，唯一連線點，自動沿用頁面同源的 HTTPS / WSS，不硬編碼 host 或 IP。
- **Cloudflare Tunnel 預設支援 WebSocket，不需額外設定**（Socket.IO 的 Upgrade 會被一併代理）；`originRequest.connectTimeout: 30s` 已給寬。
- 相反的 Nginx 案例在 `deploy/nginx.conf`：`proxy_http_version 1.1`、`Upgrade` / `Connection "upgrade"`、`proxy_read_timeout 300s`、`proxy_send_timeout 300s`（**≥300s**）、並轉發 `CF-Connecting-IP`。
- 所有對外連結與 API 路徑一律用**相對路徑或環境變數**，不得硬編碼 host / IP。`config.yml` 的 `localhost:3000`、Render 的 `10000` 都由各自設定檔管理，不進程式碼。

## 八、15.6 休眠與保活

- **行為**：Render Free 15 分鐘無 HTTP 或 WebSocket 流量即休眠；冷啟動約 1 分鐘；休眠後記憶體狀態全丟（必丟局）。Oracle 不會休眠，但有 7 天閒置回收風險（a 點）。
- **開局前 5 分鐘由一位朋友先訪問網址喚醒**，等 loading page 消失、入場頁可操作再邀其他人進來。
- **可選前端心跳**：本專案協定已有 `heartbeat` / `heartbeat_ack` 事件。建議**僅在 `WAITING` 且有人在線時每 10 分鐘送一次**（低於 15 分鐘門檻即可）；**遊戲進行中靠 WebSocket 訊息本身保活，不額外送心跳**，避免干擾輪麥與計時。
- 防重啟丟局（狀態快照／斷線托管）屬 **Phase 2 Redis**，Phase 1 不做。

---

## 九、第 12 節驗收清單逐項對照

以下為純條列。驗證分兩層：`scripts/acceptance.mjs`（單連線、逐項對照第 12 節）與 `tests/*.test.mjs`（`npm test`，含**真實 5 人完整對局**）。另外四項必須部署後人工確認。執行：

```bash
npm run build
TEST_PASSWORD='<正確密碼>' npm test           # 17 項：16 純函式 + 1 完整對局（跑到 GAME_OVER）
TEST_PASSWORD='<正確密碼>' npm run acceptance # PASS 12 / FAIL 0；其餘項目指向整合測試
# 未設定 TEST_PASSWORD 時，正向項目會明確輸出 SKIP，而非假裝 PASS。
```

**`npm test` 實際跑過的規則（不是 SKIP）：** `tests/unit.test.mjs` 以純函式狀態機驗證 `verifyPassword`（時序安全）、速率限制 5 次/15 分鐘與成功清除、JWT 簽驗與竄改、`validatePayload` 長度邊界（20/500/64）、`projectStateFor` 六種視角與 `GAME_OVER` 身分公開／`dead_chat` 裁剪、屠邊與屠城勝負、同守同救 `die`/`live`、獵人被毒不可開槍／被刀可開槍、女巫雙藥、平票 PK、`clearNightForNewRound` 保留標記、`canStartGame`；`tests/full-game.test.mjs` 以 5 條真實 socket 完成「登入→入座→準備→配置→開局→夜晚行動→輪麥→投票→出局→勝負」，驗證開局後 `state_update` 不含他人角色、狼人可見隊友／刀人而平民不可見、女巫同夜雙用回 `WITCH_DOUBLE_USE`、投票階段發言被拒、出局者 `public_speech` 被拒而 `dead_chat` 可用且存活者看不到、每階段逾時自動推進不卡局、勝負判定與 `GAME_OVER` 全員 5 人身分公開（`game_over.roles` 同份）。

**由 `scripts/acceptance.mjs` 自動驗證（PASS 12 / FAIL 0）：**

- 伺服器啟動且 `/api/health` 回 200 — 自動。
- 錯誤密碼無法進入（`POST /api/login` 回 401）— 自動。
- 同一 IP 連續錯誤 5 次後第 6 次回 429 — 自動。
- 正向登入（正確密碼由 `process.env.TEST_PASSWORD` 注入；未設定明確輸出 SKIP）— 自動／SKIP。
- 登入成功後該 IP 失敗計數被清除 — 自動（依賴正向登入）。
- 重新整理恢復（同一 cookie 新建連線 resume，`joined.resumed === true`）— 自動（依賴正向登入取得 cookie）。
- 第 11 人無法入座（`SEAT_FULL`）— 自動（每個案例前呼叫 `POST /api/test/reset` 確保乾淨房間，避免座位互相污染）。
- 暱稱 > 20 字被拒、發言 > 500 字被拒 — 自動。
- 配置總數不等開局禁用（`canStart: false`）— 自動。
- WAITING 狀態 `PublicState` 不含他人角色（**RoleId 枚舉精確比對**，白名單：`self.role`、`config/configDraft.roles[].roleId`、僅 `GAME_OVER` 的 `revealedRoles`；`'wolf'` 是 Camp、`'NIGHT_WOLF'` 是 Phase，不算 RoleId）— 自動。
- 非持麥者 `speak` 被拒（`NOT_YOUR_TURN`）— 自動。
- 需完整對局的 8 項（開局後視角、狼人／平民差異、投票禁言、出局者頻道、逾時推進、獵人毒殺、女巫雙藥、勝負全員身分）在 acceptance 明確輸出 SKIP 並指向 `tests/full-game.test.mjs` — **這些已由 `npm test` 完整對局實際跑過，不是未驗證**。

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
- **Phase 2 / 3**：擴充角色（`shared/constants.ts` 中 `implemented: false` 的註冊位：白痴、騎士、熊、禁言長老、烏鴉、白狼王、狼美人、狼王、隱狼、投票村民、偵探村民、替補村民、丘比特）、覆盤（歷史回放／`history` 匯出）、多房間、觀戰模式。
- 心力允許時擴充更多板子組合與長局回放（`tests/full-game.test.mjs` 已可跑完整一局，`npm test` 覆蓋 17 項）。

---

## 附錄：檔案對照

| 檔案 | 用途 |
| --- | --- |
| `deploy/cloudflared/config.yml` | 本地管理模式 Tunnel 設定（UUID / credentials-file 佔位） |
| `deploy/oracle/init.sh` | Oracle ARM Ubuntu 22.04 冪等初始化 |
| `deploy/nginx.conf` | 直接部署時的 nginx 反向代理（Tunnel 情境不需要） |
| `render.yaml` | Render Blueprint（Free Web Service） |
| `.env.example` | `PORT` / `JWT_SECRET` 範本 |
| `scripts/acceptance.mjs` | 第 12 節自動驗收 |
| `README.md` | 本文件 |
