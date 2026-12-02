// V3 / 第 25 項：伺服端 Gemini 呼叫。
//
// 查證結論（見 docs/phase3-v3-research.md）：
// - 最便宜且最快的官方答案 = gemini-3.5-flash-lite（choosing-a-model.md「fastest, lowest-cost」）。
// - 走 REST + `x-goog-api-key` header（官方 api-reference.md 明文；best-practices 建議 header 勝過 ?key=）。
// - 不引入 @google/genai 等新依賴，避免新版 SDK 需要 Node>=22 與額外套件。
// - 兩把 key 只從伺服端環境變數讀，不進前端、不入檔案、不 log 值。
// - 輪替語義為「故障備援」：任何時刻只用一把；只在 401/403（key 失效／外洩／
//   專案受限）時切到另一把。429/408/5xx 用 exponential backoff 重試同一把。
//   理由：官方「Rate limits are applied per project, not per API key」，且
//   Google APIs Terms 4(d) 禁止用多 key 規避配額；故不把輪替當作增加額度手段。

const MODEL = 'gemini-3.5-flash-lite';
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
const MAX_OUTPUT_TOKENS = 120;
const MAX_TEXT = 120;

interface GeminiPart { text?: string }
interface GeminiCandidate { content?: { parts?: GeminiPart[] } }
interface GeminiResponse { candidates?: GeminiCandidate[]; error?: { code?: number; status?: string; message?: string } }

function keys(): string[] {
  const a = (process.env.GEMINI_API_KEY_1 ?? '').trim();
  const b = (process.env.GEMINI_API_KEY_2 ?? '').trim();
  return [a, b].filter(Boolean);
}

function jitter(ms: number): number {
  return Math.round(ms * (0.7 + Math.random() * 0.6));
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** 去掉模型常見的引號、前後空白與過長內容。 */
function clean(raw: string | undefined): string | null {
  if (!raw) return null;
  let t = raw.trim().replace(/^["'「『\s]+|["'」』\s]+$/g, '').trim();
  if (!t) return null;
  if (t.length > MAX_TEXT) t = `${t.slice(0, MAX_TEXT - 1)}…`;
  return t;
}

/**
 * 產生一段 AI 文字；任何失敗回 null（呼叫端自行降級，不讓遊戲卡住）。
 * systemPrompt 由 aiPersonas.ts 產生，userPrompt 為當前局面摘要。
 */
export async function generateAiText(systemPrompt: string, userPrompt: string): Promise<string | null> {
  const ks = keys();
  const start = Math.floor(Math.random() * Math.max(1, ks.length)); // 隨機起點，但同時只用一把
  const payload = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: {
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      temperature: 0.9,
      thinkingConfig: { thinkingBudget: 0 },
    },
  };

  for (let k = 0; k < ks.length; k += 1) {
    const key = ks[(start + k) % ks.length]!;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let res: Response;
      try {
        res = await fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(12000),
        });
      } catch {
        // 網路錯誤：短暫重試同一把
        if (attempt < 2) { await sleep(jitter(400 * 2 ** attempt)); continue; }
        break;
      }

      if (res.ok) {
        try {
          const data = (await res.json()) as GeminiResponse;
          const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
          const out = clean(text);
          if (out) return out;
        } catch { /* 解析失敗當作本次無效 */ }
        return null;
      }

      const status = res.status;
      // key 失效／外洩／專案受限 → 換下一把（故障備援，不是增加額度）
      if (status === 401 || status === 403) break;
      // 短期限流／伺服器錯誤 → 同一把 backoff 重試
      if (status === 408 || status === 429 || status >= 500) {
        if (attempt < 2) { await sleep(jitter(400 * 2 ** attempt)); continue; }
        break;
      }
      // 400/402 等用戶端錯誤不重試，也不換 key
      return null;
    }
  }
  return null;
}

/** 診斷用：目前設定了幾把 key（不回傳值）。 */
export function geminiKeyCount(): number {
  return keys().length;
}
