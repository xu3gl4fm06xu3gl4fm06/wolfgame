# 第二階段角色規則定義（唯一依據）

> 本檔是 `/root/workspace/wolfgame-p2` 解鎖 13 個角色的精確規則契約。
> 所有 handler 註解、README、測試都以此為準。規則有取捨處已明確寫出裁決理由。
> 伺服器是唯一權威；前端只顯示，不得自行推導權限。

## 共通裁決（避免歧義）

1. **不新增 Phase**：夜間角色一律歸進既有 4 個夜晚階段，靠 `roleCanAct` 的角色集合判定誰該行動；`engine.enterPhase` 的「無行動者 30ms 快轉」維持。白天主動技能用新 client→server 事件，不改 `Phase` union、`nextPhaseAfter`、`secondsFor`、`timeoutEvent`、`PHASES`。
2. **第三方（丘比特）歸入好人**：`canStartGame` 的 `third` 計入 `good`，且屠邊牌型的「神」與「民」仍須各 ≥1（third 不替代神或民）；`checkWin` 的存活好人數含 `third`。不新增 `winner` 種類（維持 `'wolf' | 'good' | null`，符合規格第 107 行建議）。
3. **空行動一律算已提交**：所有夜間角色送出 `night_action`（含「跳過／不選人」）都由既有 `state.nightSubmitted[playerId]=true` 標記，`allActionsSubmitted` 維持 `nightSubmitted` 判定，不卡局。
4. **死亡與開槍一致性**：沿用既有「獵人被毒死不可開槍」規則。新增可開槍角色（狼王）比照獵人：遭狼刀／放逐／殉情可開槍，遭毒殺不可開槍。開槍沿用既有 `HUNTER_SHOOT` 階段與 `hunterPending`（不新增階段）。
5. **殉情**：`DeathInfo.cause` 已有 `'lover'`；`markDead` 的 cause union 擴充為含 `'lover'` 與 `'bear_roar'` 無關，實作為 `'wolf' | 'poison' | 'exile' | 'hunter' | 'lover' | 'self_explode'`。殉情者不可開槍（連鎖死亡不再觸發新技能，避免無限連鎖）。
6. **私有資訊**：情侶對象、查驗結果、詛咒對象、魅惑對象、決鬥結果、咆哮資訊一律只在 `projectStateFor` 依 `self.role` 裁剪；`seats` 永遠不含他人 `role`；`revealedRoles` 只在 `GAME_OVER` 非 null。
7. **所有隨機／目標檢查在伺服端**：`validLivingTarget` 檢查目標存活且非自己；主持人指定類事件額外驗 `isHost`。

## 夜間階段歸屬（`roleCanAct`）

| 階段 | 可行動角色 |
|---|---|
| `NIGHT_GUARD` | `guard`、`cupid`（連結情侶，僅第 1 夜）、`crow`（詛咒） |
| `NIGHT_WOLF` | 所有 `camp==='wolf'` 角色（含 `werewolf`、`white_wolf_king`、`wolf_beauty`、`wolf_king`、`hidden_wolf`）；狼美人另在此階段選魅惑對象 |
| `NIGHT_WITCH` | `witch` |
| `NIGHT_SEER` | `seer`、`detective_villager`（每局一次查驗） |

> `nightOrder` 欄位保留註冊值但**不再作為判定依據**（改由 `roleCanAct` 明確集合），避免 `null` 角色被漏算。

## 逐角色規則

### 1. `hidden_wolf` 隱狼（wolf）
- 夜間與狼隊共同刀人（歸 `NIGHT_WOLF`）。
- **被預言家／偵探村民查驗顯示為好人**（`camp==='wolf'` 但特例回 `'good'`）。只改伺服端 `seer`／`detective_villager` 判斷。
- 狼隊友可見性：隱狼**仍會**被其他狼看見、自己也看得見狼隊友（維持 `camp==='wolf'` 既有邏輯，不特例，規則明確）。
- 勝負：算狼。

### 2. `vote_villager` 投票村民（villager）
- 投票時擁有 **2 票權**。`tallyVotes` 依投票者角色給權重；`VOTE_TIMEOUT` 的「未投者補棄票」與 `EXILE_PK` 的 `tallyVotes(state, pkCandidates)` 都要一致。
- 平票判定用加權後票數。

### 3. `bear` 熊（god）
- **天亮時**（`resolveDawn`）若熊仍存活，檢查其座位左右兩位**活著**的鄰居（座位 index ±1，採 1..10 循環）是否有狼（含隱狼）；有則上帝公開宣布「熊咆哮」，無則平安夜資訊照常。
- 咆哮是**公開 system_log**（不給私有資訊），不透露哪一位是狼。熊死亡後不再咆哮。
- 無夜間行動。

### 4. `idiot` 白痴（god）
- **被投票放逐時翻牌免死**，但從此**失去投票權**（`tallyVotes` 跳過、`VOTE_TIMEOUT` 補棄票時也標記）。
- 翻牌後仍可發言（屬存活玩家）、可被狼刀／毒殺／殉情而正常死亡。
- 放逐翻牌後**不進遺言**（沒死），`LAST_WORDS` 佇列不含他；流程直接進 `CHECK_WIN`。
- 狀態欄位 `idiotRevealed: Record<string, boolean>`（playerId→是否已翻牌），`projectStateFor` 公開（全體可見，因為翻牌是公開事件）。

### 5. `elder` 禁言長老（god）
- 白天發言階段（僅 `DAY_SPEECH`，且不論是否輪到自己）可發起一次「禁言」指定一名存活玩家，**次日發言**（下一輪 `DAY_SPEECH`）被禁言者跳過（`setupSpeech` 排除）。
- 新事件 `elder_silence({ targetId })`：伺服端驗角色、階段、目標存活；每局僅一次（`elderSilenceUsed: Record<string, boolean>`）。
- 狀態欄位 `silencedNextDay: string | null`（下一輪要跳過的 playerId）、`silencedThisDay: string | null`（本輪顯示用）。
- `assertSpeakAllowed` 與 `setupSpeech` 都依伺服端狀態阻擋，不靠前端。

### 6. `crow` 烏鴉（god）
- **每晚**（`NIGHT_GUARD` 階段）詛咒一名存活玩家；被詛咒者**次日投票**時多 1 票（與投票村民的 2 票可疊加）。
- 每晚可改目標、可不詛咒（空行動合法）。
- 狀態欄位 `crowTarget: string | null`（當夜，進 `DAWN` 後轉為 `crowCurseForVote: string | null`，新的一夜清空）。
- `tallyVotes` 對「投給被詛咒者」的票? 不對：規則是「被詛咒的玩家（作為被投票對象）多一票」還是「被詛咒者投票時多一票」？**裁決：被詛咒者若被投，其得票 +1**（標準烏鴉規則：被詛咒者次日放逐投票時會多一票被投）。明確寫入 README。

### 7. `wolf_king` 狼王（wolf）
- 出局時可開槍帶走一人（比照獵人）：遭狼刀／放逐／殉情可開槍，遭毒殺不可開槍。
- 與獵人共用 `hunterPending`／`HUNTER_SHOOT` 階段；`HUNTER_SHOOT` 標題與訊息改為中性「開槍」，並依死者角色區分「獵人／狼王」。
- 開槍後進 `CHECK_WIN`。

### 8. `wolf_beauty` 狼美人（wolf）
- 夜間（`NIGHT_WOLF` 階段）與狼隊共同刀人，**另可魅惑一名存活玩家**（可空）。
- 狼美人**自己出局時**，被魅惑者**殉情**（`cause:'lover'`）；殉情者不再觸發開槍（避免連鎖）。
- 魅惑目標每夜可改；狀態欄位 `beautyCharmTarget: string | null`。私有資訊：只有狼美人自己看到當夜魅惑對象。

### 9. `white_wolf_king` 白狼王（wolf）
- 夜間與狼隊共同刀人。
- **白天（`DAY_SPEECH` 或 `DAY_VOTE` 前）可自爆**：新事件 `white_wolf_explode({ targetId })`，伺服端驗角色、存活、階段允許（僅白天發言／投票階段）、目標存活。
- 自爆效果：白狼王自己死亡（`cause:'self_explode'`）、帶走指定目標（也視為死亡），**立即入夜無遺言**：清空 `lastWordsQueue`、`hunterPending`，直接 `startNewRound()`（進下一輪 `NIGHT_GUARD`），不進 `LAST_WORDS`／`HUNTER_SHOOT`／`CHECK_WIN` 展示。
- 白狼王自爆死亡**不可開槍**（與「自爆立即入夜無遺言」一致）。

### 10. `knight` 騎士（god）
- **白天發言階段**（`DAY_SPEECH`，僅一次）可發起決鬥查驗一名存活玩家：新事件 `knight_duel({ targetId })`。
- 若目標是狼（含隱狼）→ 目標立即死亡（`cause:'hunter'` 比照「決鬥戮狼」，不進遺言以簡化：直接 `markDead` 並公開 system_log）；騎士存活。
- 若目標非狼 → **騎士自己死亡**（`cause:'exile'` 比照決鬥失敗），目標存活。
- 決鬥後進 `CHECK_WIN`（不新增階段），本輪不進投票。每局僅一次（`knightDuelUsed: Record<string, boolean>`）。
- 結果公開 system_log，不給私有資訊。

### 11. `detective_villager` 偵探村民（villager）
- **每局一次查驗機會**：在 `NIGHT_SEER` 階段可查驗一名存活玩家陣營（狼／非狼），結果只給自己。
- 用過後該角色不再被算進 `nightActors`（避免每晚空等）。狀態欄位 `detectiveUsed: Record<string, boolean>`、`detectiveResults: Record<string, {targetId,camp}>`（私有）。
- 隱狼同樣顯示好人（與 seer 特例一致）。

### 12. `substitute_villager` 替補村民（villager）
- 開局前／等待大廳：主持人可指定一名**已入座玩家**為「替補」，新事件 `designate_substitute({ playerId })` 驗 `isHost` 且 `phase==='WAITING'`。
- 效果：記錄 `substituteId: string | null`；**開局時若有替補，發牌後主持人可在本局把替補換上**——簡化裁決：替補標記僅作為公開標記，開局後第一位出局者若為平民陣營，替補村民（若還活著）額外獲得一次「補位發言」？這太複雜。
- **最終裁決（明確、可實作、不卡局）**：替補村民是「平民陣營、無夜間行動」的角色；主持人在等待大廳可指定一位已入座者為替補（`substituteId`），公開顯示於 `PublicState`。開局後若該替補玩家**在 `DAY_SPEECH` 之前**斷線離座，伺服端保留其座位與角色直到本局結束（不自動清），讓他可重連復位。除此之外無額外技能（避免動發牌／勝負）。README 明確標註此簡化。

### 13. `cupid` 丘比特（third）
- **第 1 夜**（`NIGHT_GUARD` 階段，且 `round===1`）可連結兩名存活玩家為情侶（可空；目標為兩名**不同**的存活玩家，可包含丘比特自己；因一次 `night_action` 的 `targetId` 只能帶一個，故改為**新事件** `cupid_link({ firstId, secondId })`，伺服端驗角色、第 1 夜、兩目標皆存活且不同）。
- 情侶狀態欄位 `lovers: [string, string] | null`；私有資訊：只有丘比特看得到情侶對象（`projectStateFor` 依 `role==='cupid'` 裁剪）。
- 一方死亡 → 另一方**殉情**（`cause:'lover'`），殉情者不開槍、不再連鎖。
- 勝負：丘比特與情侶**歸入好人**（`third` 計入 good，見共通裁決 2）。不新增第三方獨立勝利。
- `canStartGame`：含丘比特的牌型，`third` 計入 good 但仍要求狼／神／民各 ≥1（屠邊）或狼 ≥1 且好人 ≥1（屠城）。`checkWin` 同步把 `third` 算進好人存活數。

## 與既有規則的交互（README 必寫）

- 同守同救（`guardWitchConflict`）維持既有，不受新角色影響。
- 獵人被毒不可開槍維持；狼王比照；狼美人／情侶殉情者不開槍。
- 屠邊／屠城勝負維持，僅把 `third` 明確計入好人。
- 遺言死者可發言、GAME_OVER 返回大廳、預言家查驗歷史、無角色夜晚快轉、`nightSubmitted` 全部維持不 revert。
- 白痴翻牌免死不進遺言；白狼王自爆無遺言且立即入夜。
- 投票權重：投票村民 2 票、烏鴉詛咒 +1 票、白痴翻牌後 0 票，全部在伺服端 `tallyVotes` 結算。
