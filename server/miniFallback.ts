// 誰是臥底／大富翁無模型備援決策（純函式，可單元測試）。
// 原則：只用該 AI 合法知道的資訊（自己的詞、公開描述／票型、公開棋盤狀態），
// 不讀他人身分；臥底備援不知道同伴是誰（與真模型 prompt 給的資訊一致）。
import { MP_BOARD, MP_GROUPS, MP_STATIONS, MP_UTILITIES, mpRent } from '../shared/monopolyBoard.js';
import { personaFallbackVoice, personaRiskReserve, personaWeightsFor } from './aiPersonas.js';
import type { MpRoom } from './monopoly.js';

// ---------------------------------------------------------------------------
// 誰是臥底：描述備援
// 舊版只有 5 句泛稱隨機抽（模擬重複率 99%，且「跟吃的或用的有點關係」
// 對動物／3C 詞是假話）。新版依詞的類別給角度池：每句對同組兩詞都成立、
// 不洩漏詞本身；同局已講過的句子優先避開。
// ---------------------------------------------------------------------------

type UcCategory = 'food' | 'animal' | 'tech' | 'transport' | 'daily' | 'school' | 'play' | 'nature';

/** 詞 → 類別（與 undercoverWords.ts 詞庫同步，測試會逐詞核對覆蓋）。 */
export const UC_WORD_CATEGORY: Record<string, UcCategory> = {
  // 吃喝
  珍珠奶茶: 'food', 檸檬愛玉: 'food', 牛肉麵: 'food', 餛飩麵: 'food', 雞排: 'food', 豬排: 'food',
  滷肉飯: 'food', 雞肉飯: 'food', 小籠包: 'food', 燒賣: 'food', 水餃: 'food', 鍋貼: 'food',
  豆漿: 'food', 米漿: 'food', 蛋餅: 'food', 蔥抓餅: 'food', 火鍋: 'food', 壽喜燒: 'food',
  燒烤: 'food', 鐵板燒: 'food', 壽司: 'food', 生魚片: 'food', 拉麵: 'food', 烏龍麵: 'food',
  布丁: 'food', 奶酪: 'food', 蛋糕: 'food', 麵包: 'food', 冰淇淋: 'food', 霜淇淋: 'food',
  美式咖啡: 'food', 拿鐵: 'food', 綠茶: 'food', 烏龍茶: 'food', 西瓜: 'food', 哈密瓜: 'food',
  蘋果: 'food', 水梨: 'food', 香蕉: 'food', 芭蕉: 'food', 芒果: 'food', 鳳梨: 'food',
  草莓: 'food', 櫻桃: 'food', 番茄: 'food', 柿子: 'food', 馬鈴薯: 'food', 地瓜: 'food',
  鹽酥雞: 'food', 鹹水雞: 'food', 刈包: 'food', 潤餅: 'food', 豆花: 'food', 仙草: 'food',
  鳳梨酥: 'food', 太陽餅: 'food',
  // 動物
  貓: 'animal', 老虎: 'animal', 狗: 'animal', 狼: 'animal', 兔子: 'animal', 倉鼠: 'animal',
  烏龜: 'animal', 鱉: 'animal', 蝴蝶: 'animal', 蛾: 'animal', 蜜蜂: 'animal', 黃蜂: 'animal',
  企鵝: 'animal', 海豹: 'animal', 熊貓: 'animal', 無尾熊: 'animal', 鯨魚: 'animal', 海豚: 'animal',
  貓頭鷹: 'animal', 老鷹: 'animal',
  // 3C 與家電
  手機: 'tech', 平板: 'tech', 筆電: 'tech', 桌機: 'tech', 耳機: 'tech', 喇叭: 'tech',
  相機: 'tech', 攝影機: 'tech', 電視: 'tech', 投影機: 'tech', 冰箱: 'tech', 冷凍櫃: 'tech',
  洗衣機: 'tech', 烘衣機: 'tech', 電風扇: 'tech', 冷氣: 'tech',
  // 交通
  腳踏車: 'transport', 機車: 'transport', 公車: 'transport', 遊覽車: 'transport',
  捷運: 'transport', 火車: 'transport', 飛機: 'transport', 直升機: 'transport',
  電梯: 'transport', 手扶梯: 'transport',
  // 日用品
  雨傘: 'daily', 雨衣: 'daily', 帽子: 'daily', 頭巾: 'daily', 眼鏡: 'daily', 墨鏡: 'daily',
  手錶: 'daily', 鬧鐘: 'daily', 牙刷: 'daily', 牙線: 'daily', 洗髮精: 'daily', 沐浴乳: 'daily',
  毛巾: 'daily', 抹布: 'daily', 枕頭: 'daily', 抱枕: 'daily', 行李箱: 'daily', 後背包: 'daily',
  沙發: 'daily', 躺椅: 'daily',
  // 學校與場所
  學校: 'school', 補習班: 'school', 老師: 'school', 校長: 'school', 考試: 'school', 面試: 'school',
  作業: 'school', 報告: 'school', 圖書館: 'school', 書店: 'school', 夜市: 'school', 菜市場: 'school',
  // 運動與娛樂
  籃球: 'play', 排球: 'play', 棒球: 'play', 壘球: 'play', 游泳: 'play', 潛水: 'play',
  跑步: 'play', 競走: 'play', 電影: 'play', 影集: 'play', 小說: 'play', 漫畫: 'play',
  吉他: 'play', 烏克麗麗: 'play', 鋼琴: 'play', 電子琴: 'play', 羽球: 'play', 桌球: 'play',
  象棋: 'play', 圍棋: 'play', 撲克牌: 'play', 麻將: 'play', 溜冰: 'play', 滑雪: 'play',
  // 自然
  玫瑰: 'nature', 鬱金香: 'nature',
};

/** 每類角度池：用途／場合／感受／頻率輪替，全部對同組兩詞成立。 */
const UC_DESCRIBE_POOL: Record<UcCategory, string[]> = {
  food: [
    '入口的東西，味道是重點。', '肚子餓的時候會想到它。', '買的時候常要排一下隊。',
    '有的人很愛，有的人完全不碰。', '冷熱吃起來感覺差蠻多的。', '夜市或店裡都看得到它。',
    '份量大小會影響心情。', '吃完嘴巴會留味道。', '價格不貴的時候最常買。',
    '跟朋友分著吃也蠻常見的。', '第一次吃的人反應通常很明顯。', '它出現在餐桌上的機率不低。',
    '加不加辣完全是兩回事。', '它常出現在菜單的某個角落。', '小時候吃到的味道最難忘。', '它跟季節有點關係。', '配什麼一起吃很重要。', '它聞起來就知道是什麼。', '吃太快會後悔的那種。', '它在台灣到處都買得到。',
  ],
  animal: [
    '會動的活物，有自己的習性。', '在野外或動物園都可能看到。', '牠的叫聲或動作蠻有辨識度的。',
    '有人會想養，也有人會怕。', '牠吃東西的樣子很有畫面。', '體型大小跟人比差蠻多的。',
    '牠休息的時候不太理人。', '小朋友通常對牠很有興趣。', '牠的毛或皮膚摸起來有特色。',
    '動作快慢一看就知道是牠。', '牠在自然界有自己的位置。', '圖片或娃娃常拿牠當主角。',
    '牠睡覺的樣子很療癒。', '牠的眼睛或耳朵很有特色。', '遇到危險時牠反應很快。', '牠跟同類相處有自己的方式。', '牠的足跡或叫聲常被拿來形容。', '養牠需要花心思照顧。', '牠在故事裡常是主角。', '牠的動作一看就知道心情。',
  ],
  tech: [
    '要用電的東西，沒電就沒用。', '家裡或身上幾乎都有一台。', '新舊款差別蠻明顯的。',
    '壞掉的時候生活會很不方便。', '買的時候會比規格和價格。', '它運作的時候會有聲音或光。',
    '體積大小跟用途很有關係。', '每天都會用到好幾次。', '它讓生活變方便很多。',
    '用久了會想換新的。', '操作方式一看就大概懂。', '放在家裡某個固定位置。',
    '它有按鈕或螢幕可以操作。', '插頭或電池是它的命。', '它工作的時候不能隨便碰。', '說明書通常沒人看。', '它占的空間跟功能成正比。', '停電的時候最想念它。', '它更新換代的速度很快。', '用對方法可以省很多力氣。',
  ],
  transport: [
    '移動的時候會用到的。', '速度比走路快很多。', '要遵守一些規則才能用。',
    '尖峰時間常常很擠。', '出遠門的時候會想到它。', '它有固定的路線或方向。',
    '坐上去會有一種在移動的感覺。', '天氣不好時特別想用它。', '票價或成本大家會在意。',
    '它停下來的地方大家都知道。', '安全是使用時最在意的。', '通勤的人對它很熟悉。',
    '它有固定的停靠位置。', '上車下車要抓準時間。', '它載的人數差很多。', '路線圖一看就懂大半。', '它移動時會有規律的聲音。', '錯過它要等下一班。', '它跟城市的節奏很有關係。', '坐久了會想伸展一下。',
  ],
  daily: [
    '生活裡會用到的用品。', '家裡幾乎都備著一個。', '用完或用舊了要換新的。',
    '出門前有時會檢查有沒有帶。', '它的大小剛好順手。', '每天碰到的次數不少。',
    '材質摸起來有差別。', '放在固定的地方比較好找。', '便宜的和貴的差蠻多的。',
    '它讓日常小事變簡單。', '忘了帶會覺得有點麻煩。', '外觀設計大家會挑。',
    '它通常放在伸手可及的地方。', '髒了舊了就該換掉。', '它有各種尺寸可以選。', '旅行時有時會帶著它。', '它不起眼但少了不行。', '買的時候會摸摸看材質。', '它跟個人習慣很有關係。', '用完要放回原位才好找。',
  ],
  school: [
    '跟學習或工作場合有關。', '學生時期對它印象很深。', '它出現的時候通常有點壓力。',
    '大家聚在一起的時候會提到它。', '準備的過程比結果還累。', '它有一定的規矩要遵守。',
    '有人喜歡有人討厭，很兩極。', '時間到了就得面對它。', '它跟成績或表現有點關係。',
    '在那個場合裡人來人往的。', '長大之後回想起來很有畫面。', '它需要一點耐心應付。',
    '它跟時間表排在一起。', '大家對它的回憶都很具體。', '它需要提前準備才不慌。', '在那裡會遇到形形色色的人。', '它的結果會被拿來比較。', '放假的時候就暫時跟它告別。', '它有不成文的規矩。', '緊張的時候手心會冒汗。',
  ],
  play: [
    '休閒時間會碰到的活動。', '需要一點技巧或練習。', '跟朋友一起玩比較有趣。',
    '輸贏的感覺蠻明顯的。', '身體或腦袋會動起來。', '看別人玩也很有意思。',
    '規則不難，一學就會。', '它有自己的裝備或道具。', '假日的時候特別熱門。',
    '玩久了會累，但很過癮。', '高手和新手差別一眼就看得出來。', '它常出現在比賽或節目裡。',
    '它有計分或勝負的方式。', '練習久了會上癮。', '它常需要場地或設備。', '觀眾看的時候也會緊張。', '它考驗反應和判斷。', '新手常被高手電爆。', '它跟體力或專注力有關。', '玩完會想再來一場。',
  ],
  nature: [
    '植物的一種，顏色是重點。', '送人的時候常會想到它。', '開的時候特別好看。',
    '需要照顧才活得久。', '季節到了就看得到它。', '它的香氣蠻有辨識度的。',
    '花園或店裡都擺著它。', '凋謝的時候有點可惜。', '拍照的時候常當背景。',
    '品種不同長相差蠻多的。', '它象徵的意思大家都懂。', '澆水曬太陽是基本功。',
    '它在陽光下特別好看。', '它的花瓣或葉子有形狀。', '送錯場合會很尷尬。', '它需要水和陽光。', '野外看到它心情會變好。', '它的顏色有很多種。', '它常被寫進歌或詩裡。', '枯萎前要好好欣賞。',
  ],
};

const UC_GENERIC_POOL = [
  '日常生活中很常會碰到它。', '算是大家都很熟悉的東西。', '講太多會太明顯，先這樣。',
  '它的用途蠻廣的，不只一種場合。', '我覺得它跟生活習慣有點關係。', '先講一個大概，聽聽別人的。',
];

function hashStr(s: string): number {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 100003;
  return h;
}

export interface UcDescribeInput {
  word: string;
  isUndercover: boolean;
  round: number;
  seatIndex: number;
  playerId: string;
  /** 本局所有人已講過的描述（避開重複句）。 */
  priorDescriptions: string[];
  /** 自己已講過幾次。 */
  ownCount: number;
}

/**
 * 備援描述：依類別角度池輪替，避開本局已出現的句子；
 * 臥底講得更模糊（偏池中後段的泛角度），平民可講具體一點。
 * 絕不包含自己的詞（呼叫端仍會用 ucDescribeValid 把關）。
 */
export function ucFallbackDescribe(input: UcDescribeInput): string {
  const cat = UC_WORD_CATEGORY[input.word];
  const pool = cat ? UC_DESCRIBE_POOL[cat] : UC_GENERIC_POOL;
  const used = new Map<string, number>();
  for (const t of input.priorDescriptions) used.set(t, (used.get(t) ?? 0) + 1);
  const offset = (hashStr(input.playerId) + input.seatIndex * 3 + input.round * 5 + input.ownCount * 7) % pool.length;
  // 臥底從較泛的角度開始掃，平民從較具體的角度開始掃
  const start = input.isUndercover ? (offset + Math.floor(pool.length / 2)) % pool.length : offset;
  const openers = ['', '嗯，', '我覺得', '這樣講好了，', '老實說，', '唔，', '我先說，', '大概是這樣，'];
  // BX：備援描述帶 persona 語氣開頭（與狼人殺共用同一表），約 2/3 次使用、
  // 其餘用泛用開頭淡帶不演；舊版全員同一套泛用開頭，換到備援就像換一個人。
  const salt = hashStr(input.playerId) + input.round + input.ownCount * 3;
  const voice = personaFallbackVoice(input.playerId, salt);
  const opener = voice && salt % 3 !== 2 ? voice : openers[salt % openers.length]!;
  let best: string | null = null;
  let bestUsed = Infinity;
  for (let k = 0; k < pool.length; k += 1) {
    const core = pool[(start + k) % pool.length]!;
    if (input.word && core.includes(input.word)) continue;
    const cand = opener + core;
    const u = used.get(cand) ?? 0;
    if (u === 0) return cand;
    if (u < bestUsed) { bestUsed = u; best = cand; }
  }
  return best ?? UC_GENERIC_POOL[offset % UC_GENERIC_POOL.length]!;
}

// ---------------------------------------------------------------------------
// 誰是臥底：投票備援
// 舊版無模型時因 seatNo===null 直接棄票（模擬 100% 棄票），隨機備援走不到。
// 新版依公開資訊評分：描述與多數人的相似度、描述長度／模糊度、
// 歷史票型（投過已翻平民的人加分）、自己上一輪懷疑的延續（立場一致）。
// ---------------------------------------------------------------------------

export interface UcVoteInput {
  voterId: string;
  /** 自己的詞（判斷對方描述類別是否對不上）。 */
  ownWord?: string;
  isUndercover: boolean;
  round: number;
  /** 可投對象 id。 */
  targets: string[];
  /** 每位存活玩家本輪（或最近一輪）描述。 */
  descriptions: Record<string, string>;
  /** 已翻牌身分（出局者）。 */
  revealed: Record<string, 'undercover' | 'civilian'>;
  /** 上一輪完整票型。 */
  lastVotes: Record<string, string | null>;
  /** 自己筆記（解析上一輪懷疑對象座位號，立場延續）。 */
  notes: string;
  seatIndexOf: Record<string, number>;
}

function bigrams(t: string): Set<string> {
  const clean = t.replace(/[\s，。！？、,.!?「」『』：:；;（）()～~]/g, '');
  const out = new Set<string>();
  for (let i = 0; i + 2 <= clean.length; i += 1) out.add(clean.slice(i, i + 2));
  if (clean.length === 1) out.add(clean);
  return out;
}

function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  return inter / Math.min(a.size, b.size);
}

const VAGUE_RE = /講太多|先這樣|大概|應該|可能|有點關係|很常見|很熟悉|不太確定|說不上來/;

export function ucFallbackVote(input: UcVoteInput): { targetId: string | null; reason: string } {
  if (input.targets.length === 0) return { targetId: null, reason: '無可投對象' };
  const descGrams = new Map<string, Set<string>>();
  for (const [pid, text] of Object.entries(input.descriptions)) descGrams.set(pid, bigrams(text));
  const aliveIds = Object.keys(input.descriptions);
  // 上一輪懷疑延續：notes 形如「備援懷疑：3號…」
  const priorSeat = input.notes.match(/備援懷疑：(\d+)號/)?.[1];
  const priorTarget = priorSeat
    ? input.targets.find((id) => input.seatIndexOf[id] === Number(priorSeat)) : undefined;

  let best: string | null = null;
  let bestScore = -Infinity;
  let bestReason = '';
  for (const target of input.targets) {
    const text = input.descriptions[target] ?? '';
    const grams = descGrams.get(target) ?? new Set<string>();
    // 與其他存活者描述的平均相似度：越不像多數人越可疑
    const sims = aliveIds
      .filter((id) => id !== target && id !== input.voterId)
      .map((id) => overlap(grams, descGrams.get(id) ?? new Set()));
    const avgSim = sims.length ? sims.reduce((a, x) => a + x, 0) / sims.length : 0;
    // BX：多疑程度依 persona（渚／業更抓模糊、善逸較不抓），與真模型人設同方向。
    const skep = personaWeightsFor(input.voterId).skepticism;
    let score = (1 - avgSim) * 3 * skep;
    const reasons: string[] = [`描述與多數人相似度 ${Math.round(avgSim * 100)}%`];
    if (text.length > 0 && text.length <= 8) { score += 0.8 * skep; reasons.push('描述太短'); }
    if (VAGUE_RE.test(text)) { score += 0.7 * skep; reasons.push('講得很模糊'); }
    if (!text) { score += 0.5; reasons.push('沒給出描述'); }
    // 描述類別跟自己的詞對不上：可能拿到不同詞
    const ownCat = input.ownWord ? UC_WORD_CATEGORY[input.ownWord] : undefined;
    if (ownCat && text) {
      const descCat = (Object.keys(UC_DESCRIBE_POOL) as UcCategory[])
        .find((cat) => UC_DESCRIBE_POOL[cat].some((line) => text.includes(line.replace(/。$/, ''))));
      if (descCat && descCat !== ownCat) { score += 2.0; reasons.push('描述類別跟我的詞對不上'); }
    }
    // 跟別人講一模一樣：照抄嫌疑
    if (text && aliveIds.some((id) => id !== target && input.descriptions[id] === text)) {
      score += 0.6; reasons.push('描述跟別人一模一樣');
    }
    // 歷史票型：上一輪投給已翻平民的人，懷疑加分；投給已翻臥底的人減分
    const lastTarget = input.lastVotes[target];
    if (lastTarget && input.revealed[lastTarget] === 'civilian') {
      score += 1.2; reasons.push('上一輪投了已翻平民的人');
    } else if (lastTarget && input.revealed[lastTarget] === 'undercover') {
      score -= 1.2; reasons.push('上一輪投中臥底');
    }
    // 立場延續：沒有新證據不亂換懷疑對象
    if (priorTarget === target) { score += 1.0; reasons.push('延續上一輪懷疑'); }
    // 臥底視角：偏好投描述最像平民多數的人（混淆視聽），但不投描述跟自己一模一樣的人
    if (input.isUndercover) {
      score = avgSim * 2.5 + (priorTarget === target ? 0.6 : 0);
      if (text && text === (input.descriptions[input.voterId] ?? '')) score -= 2;
      reasons.length = 0;
      reasons.push(`描述最像多數人（相似度 ${Math.round(avgSim * 100)}%）`);
    }
    // 每位投票者固定小抖動：避免全場同分時雪球投同一人
    score += (hashStr(`${input.voterId}:${target}:${input.round}`) % 40) / 100;
    if (score > bestScore) { bestScore = score; best = target; bestReason = reasons.join('、'); }
  }
  return { targetId: best, reason: bestReason };
}

// ---------------------------------------------------------------------------
// 大富翁備援
// 舊版：買地只看現金>售價*1.6、蓋房選最便宜且現金>蓋房費*2.5、
// 且無模型時 buildTile===null 直接不蓋（模擬整局蓋房 0 次）。
// 新版：資產結算現金與地產等值，重點是留流動性付租金；
// 集齊／過半色組、車站數、租金回收率、離結算回合數都納入。
// ---------------------------------------------------------------------------

function mpReserve(room: MpRoom, pid: string, urgency: 'high' | 'normal' | 'low'): number {
  const limit = room.speed === 'quick' ? 60 : 150;
  const remaining = Math.max(0, limit - room.turnCount);
  if (remaining <= 8) return 80; // 快結算：現金與資產等值，盡量轉成資產
  // 前方別人地產的租金風險（粗估：全場最高租金的一半）
  let maxRent = 0;
  for (const [idx, owner] of Object.entries(room.owners)) {
    if (owner === pid) continue;
    const tile = MP_BOARD[Number(idx)]!;
    maxRent = Math.max(maxRent, mpRent(tile, owner, room.owners, room.houses, 7));
  }
  // BX：流動性保留依 persona 風險傾向（爆豪／艾連留少、善逸留多），
  // 與真模型 prompt 個性同方向；舊版 9 人同狀態決策逐字相同。
  const base = (1200 + Math.min(2000, Math.round(maxRent * 0.7))) * personaRiskReserve(pid);
  if (urgency === 'high') return Math.round(base * 0.55);
  if (urgency === 'low') return Math.round(base * 1.4);
  return Math.round(base);
}

export function mpFallbackBuy(room: MpRoom, pid: string): boolean {
  const tile = MP_BOARD[room.pendingTile ?? 0]!;
  const price = tile.price ?? 0;
  const money = room.players[pid]?.money ?? 0;
  if (money < price) return false;
  let urgency: 'high' | 'normal' | 'low' = 'normal';
  if (tile.group) {
    const group = MP_GROUPS[tile.group] ?? [];
    const owned = group.filter((i) => room.owners[i] === pid).length;
    const opponentOwned = group.filter((i) => room.owners[i] && room.owners[i] !== pid).length;
    if (owned + 1 >= group.length) urgency = 'high'; // 集齊：租金加倍＋可蓋房
    else if ((owned + 1) * 2 > group.length) urgency = 'high'; // 過半：可蓋房
    else if (opponentOwned > 0 && owned === 0) urgency = 'low'; // 色組已被人卡住
    if (tile.group === 'summit') urgency = money - price >= 3500 ? 'high' : 'low'; // 單格集齊但貴
  } else if (tile.kind === 'station') {
    const owned = MP_STATIONS.filter((i) => room.owners[i] === pid).length;
    urgency = owned >= 1 ? 'high' : 'normal'; // 第二個車站起租金倍增
  } else if (tile.kind === 'utility') {
    const owned = MP_UTILITIES.filter((i) => room.owners[i] === pid).length;
    urgency = owned >= 1 ? 'high' : 'low';
  }
  return money - price >= mpReserve(room, pid, urgency);
}

export function mpFallbackBuild(room: MpRoom, pid: string, options: number[]): number | null {
  const money = room.players[pid]?.money ?? 0;
  const reserve = Math.round(mpReserve(room, pid, 'normal') * 1.8);
  let best: number | null = null;
  let bestRoi = -Infinity;
  for (const i of options) {
    const tile = MP_BOARD[i]!;
    const cost = tile.houseCost ?? 0;
    if (cost <= 0 || money - cost < reserve) continue;
    const now = mpRent(tile, pid, room.owners, room.houses, 7);
    const after = mpRent(tile, pid, room.owners, { ...room.houses, [i]: (room.houses[i] ?? 0) + 1 }, 7);
    const roi = (after - now) / cost; // 每元蓋房費換到的租金增幅
    if (roi > bestRoi) { bestRoi = roi; best = i; }
  }
  return best;
}

export function mpFallbackJail(room: MpRoom, pid: string): 'pay' | 'card' | 'roll' {
  const me = room.players[pid]!;
  if (me.jailFreeCards > 0) return 'card';
  const limit = room.speed === 'quick' ? 60 : 150;
  const remaining = Math.max(0, limit - room.turnCount);
  // 出獄後前方 12 格別人地產的預期租金：太危險就蹲著（蹲監獄不付租金）
  let aheadRent = 0;
  for (let k = 1; k <= 12; k += 1) {
    const tile = MP_BOARD[(me.position + k) % MP_BOARD.length]!;
    const owner = room.owners[tile.index];
    if (owner && owner !== pid) aheadRent = Math.max(aheadRent, mpRent(tile, owner, room.owners, room.houses, 7));
  }
  if (remaining <= 6) return me.money > 500 ? 'pay' : 'roll'; // 快結算要出來買地／領薪水
  if (aheadRent >= 1200 && me.jailTurns < 2 && me.money < 6000) return 'roll';
  return me.money > 2200 ? 'pay' : 'roll';
}
