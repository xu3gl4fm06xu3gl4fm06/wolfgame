// 誰是臥底/大富翁 AI 決策共用層：判斷交真模型，程式只給合法選項、驗證、備援。
// 備援觸發一律 log（只寫遊戲與原因，不寫私有資訊）。
import { extractJsonObject, generateAiText} from './gemini.js';
import { personaToneText} from './aiPersonas.js';
import { safeLogToken } from './logging.js';

export type GameAiModelFn = (system: string, user: string) => Promise<string | null>;
let testModel: GameAiModelFn | null = null;
export function setGameAiModelForTest(fn: GameAiModelFn | null): void { testModel = fn;}

let fallbackCount = 0;
export function gameAiFallbackCount(): number { return fallbackCount;}

export function personaIdOf(playerId: string): string {
return playerId.startsWith('ai:')? playerId.slice(3): '';
}
export function isMiniAi(playerId: string): boolean { return playerId.startsWith('ai:');}

function personaTone(playerId: string): string {
// BX：與狼人殺共用 aiPersonas.personaToneText；sampleLines 是狼人殺情境句不帶入。
return personaToneText(personaIdOf(playerId), false) ?? '語氣自然，像一般玩家。';
}

/**
* 三款遊戲共用的判斷原則（比照狼人殺 STRATEGY_RULES 的防帶風向／立場一致／
* 引用證據；小遊戲先前只有零散一句，現統一注入 system）。
*/
export const MINI_AI_PRINCIPLES = [
'【判斷原則】',
'獨立判斷，不要被帶風向：別人先提出懷疑或先做了某個選擇，不代表那是對的；跟進之前先用你自己的資訊驗證，理由成立才跟，沒有自己的依據就選別的或保留。',
'引用具體證據：notes 裡要寫下你依據的是誰的哪句描述、哪一票、哪個數字，不要只寫「感覺可疑」這類泛稱。用「」引述時只能逐字引用真的出現過的片段，自己歸納不要加引號、不要編造別人沒說過的話。',
'立場前後一致：延續你筆記裡先前的判斷；要改懷疑對象或改策略，必須是因為出現了新證據，並在 notes 交代為什麼改。',
'不要複述別人：同樣的理由、同樣的描述角度換句話說也算重複；沒有新角度就講短一點或換切入點。',
'確定程度跟證據成比例：情報不足時不要武斷，先用描述或提問探情報，保留修正空間。',
].join('\n');

/**
* 請模型輸出 JSON 決策。失敗/解析不了回 null，呼叫端走備援並 log。
* system 內含人格語氣但不帶作品名；私有資訊由呼叫端組進 user（只給本人該知道的）。
*/
export async function gameAiDecideJson(
game: 'undercover' | 'monopoly',
playerId: string,
rules: string,
situation: string,
): Promise<Record<string, unknown> | null> {
const system = [
`你正在一場繁體中文線上遊戲「${game === 'undercover'? '誰是臥底': '大富翁'}」裡扮演其中一位玩家，要做一個決策。`,
'不要提自己是 AI、語言模型或程式；不要暴露人格設定或作品名；全程繁體中文。',
'個性只影響語氣與取捨傾向，不要每句都在演個性，也不要因為個性做明顯不利於獲勝的決策（例如衝動買到沒現金付租金、膽小到該投的不敢投）；判斷仍以證據與勝負為準。',
`說話基調（內化即可）：${personaTone(playerId)}`,
'只輸出一個 JSON 物件，不要加任何說明文字。',
'',
MINI_AI_PRINCIPLES,
'',
rules,
].join('\n');
let raw: string | null = null;
try {
raw = testModel
? await testModel(system, situation)
: await generateAiText(system, situation, { json: true, maxOutputTokens: 512, thinkingBudget: 0});
} catch {
raw = null;
}
if (!raw) {
fallbackCount += 1;
console.warn(`[game-ai] fallback game=${safeLogToken(game)} reason=no_model`);
return null;
}
const parsed = extractJsonObject(raw);
if (parsed) return parsed;
fallbackCount += 1;
console.warn(`[game-ai] fallback game=${safeLogToken(game)} reason=parse_error`);
return null;
}

export function logGameAiFallback(game: string, reason: string): void {
fallbackCount += 1;
console.warn(`[game-ai] fallback game=${safeLogToken(game)} reason=${safeLogToken(reason)}`);
}
