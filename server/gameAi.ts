// 誰是臥底/大富翁 AI 決策共用層：判斷交真模型，程式只給合法選項、驗證、備援。
// 備援觸發一律 log（只寫遊戲與原因，不寫私有資訊）。
import { generateAiText} from './gemini.js';
import { personaById} from './aiPersonas.js';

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
const p = personaById(personaIdOf(playerId));
if (!p) return '語氣自然，像一般玩家。';
return `個性傾向：${p.traits.join('；')}。語氣：${p.speechStyle}`;
}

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
`說話基調（內化即可）：${personaTone(playerId)}`,
'只輸出一個 JSON 物件，不要加任何說明文字。',
'',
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
console.warn(`[game-ai] fallback game=${game} reason=no_model`);
return null;
}
try {
const start = raw.indexOf('{');
const end = raw.lastIndexOf('}');
if (start < 0 || end <= start) throw new Error('no json');
return JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
} catch {
fallbackCount += 1;
console.warn(`[game-ai] fallback game=${game} reason=parse_error`);
return null;
}
}

export function logGameAiFallback(game: string, reason: string): void {
fallbackCount += 1;
console.warn(`[game-ai] fallback game=${game} reason=${reason}`);
}
