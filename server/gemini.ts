// V20：伺服端 Gemini 呼叫（AI 大腦重做）。
//
// - 模型：gemini-3.1-flash-lite（新金鑰可呼叫的最便宜 Flash-Lite；
//   gemini-2.5-flash-lite 已不開放新使用者，呼叫回 404，V20 上線後 AI 因此全走備援）。
// - 走 REST + `x-goog-api-key` header，不引入 SDK 依賴。
// - 兩把 key 只從伺服端環境變數讀，不進前端、不入檔案、不 log 值。
// - 輪替語義為「故障備援」：平常只用第一把；只在 401/403（key 失效／外洩／
//   專案受限）時切到另一把。429/408/5xx／網路錯誤用同一把重試一次後放棄
//   （官方明文 "Rate limits are applied per project, not per API key"，
//   且 Google APIs Terms 4(d) 禁止用多 key 規避配額；輪替只是故障備援）。
// - 逾時 12 秒；任何失敗回 null，呼叫端走 fallback，遊戲不卡住。

const MODEL = 'gemini-3.1-flash-lite';
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

export interface GenerateAiTextOptions {
  /** 輸出 token 上限。注意 Gemini 2.5 的 maxOutputTokens 含 thinking tokens。 */
  maxOutputTokens?: number;
  /** thinking token 預算（0 = 不思考）。 */
  thinkingBudget?: number;
  /** true 時要求模型只輸出 JSON（responseMimeType=application/json），且不做引號清理。 */
  json?: boolean;
}

interface GeminiPart { text?: string; thought?: boolean }
interface GeminiCandidate { content?: { parts?: GeminiPart[] }; finishReason?: string }
interface GeminiResponse { candidates?: GeminiCandidate[]; error?: { code?: number; status?: string; message?: string } }

function keys(): string[] {
  const a = (process.env.GEMINI_API_KEY_1 ?? '').trim();
  const b = (process.env.GEMINI_API_KEY_2 ?? '').trim();
  return [a, b].filter(Boolean);
}

function jitter(ms: number): number {
  return Math.round(ms * (0.7 + Math.random() * 0.6));
}

let lastCallAt = 0;
let paceChain: Promise<void> = Promise.resolve();
function pace(): Promise<void> {
  // 串行化節流閘門：狼人殺與小遊戲 AI 並行呼叫時，舊寫法兩邊算到同一個
  // wait、同時醒來同時打出去，3.5 秒節流形同虛設、容易撞 429。
  const run = paceChain.then(async () => {
    const wait = lastCallAt + 3500 - Date.now();
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
  });
  paceChain = run.catch(() => { /* 閘門本身不該失敗，保險不讓鏈斷掉 */ });
  return run;
}
function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** 非 JSON 模式：去掉模型常見的引號與前後空白。JSON 模式原樣回傳（解析交給呼叫端）。 */
function clean(raw: string | undefined, json: boolean): string | null {
  if (!raw) return null;
  const t = json
    ? raw.trim()
    : raw.trim().replace(/^["'「『\s]+|["'」』\s]+$/g, '').trim();
  return t ? t : null;
}

/**
 * 產生一段 AI 文字；任何失敗回 null（呼叫端自行降級，不讓遊戲卡住）。
 * 無 key 直接回 null，不打網路。
 */
export async function generateAiText(
  systemPrompt: string,
  userPrompt: string,
  opts: GenerateAiTextOptions = {},
): Promise<string | null> {
  const ks = keys();
  if (ks.length === 0) { console.warn('[ai] gemini fail reason=no_key'); return null; }
  const json = opts.json === true;
  // Gemini 3.x 用 thinkingLevel（LOW/MEDIUM），不用 2.5 的 thinkingBudget。
  const budget = opts.thinkingBudget ?? 0;
  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: opts.maxOutputTokens ?? 256,
    temperature: 0.85,
    thinkingConfig: { thinkingLevel: budget > 128 ? 'MEDIUM' : 'LOW' },
  };
  if (json) generationConfig.responseMimeType = 'application/json';
  const payload = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig,
  };

  for (let k = 0; k < ks.length; k += 1) {
    const key = ks[k]!;
    // 每把 key 最多打 2 次：第一次 + 對網路錯誤/408/429/5xx 的一次重試。
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let res: Response;
      await pace();
      try {
        res = await fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(12000),
        });
      } catch {
        // 網路錯誤／逾時：同 key 重試一次，再失敗就放棄（不換 key 燒額度）。
        if (attempt === 0) { await sleep(jitter(400)); continue; }
        console.warn('[ai] gemini fail reason=network_or_timeout');
        return null;
      }

      if (res.ok) {
        try {
          const data = (await res.json()) as GeminiResponse;
          const text = data.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? '').join('') ?? '';
          const finish = data.candidates?.[0]?.finishReason;
          if (finish && finish !== 'STOP') console.warn(`[ai] gemini finish=${finish} len=${text.length}`);
          const cleaned = clean(text, json);
          if (!cleaned) console.warn(`[ai] gemini fail reason=empty_response finish=${data.candidates?.[0]?.finishReason ?? 'none'}`);
          return cleaned;
        } catch {
          console.warn('[ai] gemini fail reason=bad_response_json');
          return null;
        }
      }

      const status = res.status;
      console.warn(`[ai] gemini fail reason=http_${status}`);
      // key 失效／外洩／專案受限 → 換下一把（故障備援，不是增加額度）。
      if (status === 401 || status === 403) break;
      // 短期限流／伺服器錯誤 → 同一把重試一次，再失敗就放棄。
      if (status === 408 || status === 429 || status >= 500) {
        if (attempt === 0) { await sleep(status === 429 ? 6000 : jitter(400)); continue; }
        return null;
      }
      // 400 等用戶端錯誤不重試，也不換 key。
      return null;
    }
  }
  return null;
}

/** 診斷用：目前設定了幾把 key（不回傳值）。 */
export function geminiKeyCount(): number {
  return keys().length;
}
