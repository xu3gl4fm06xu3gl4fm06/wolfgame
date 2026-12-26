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
// - 冷卻（circuit breaker）：429 重試後仍失敗、所有 key 都 401/403、或
//   404（模型不存在）屬持續性故障，之後一段時間直接回 null 走 fallback，
//   不再每個 AI 決策都重打 2 次＋等 pace/退避（額度耗盡時每決策卡 ~9.5 秒、
//   還多燒呼叫）。429 尊重 Retry-After：太長就不做立即重試、直接進冷卻。

import { safeLogToken } from './logging.js';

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

interface GeminiTiming {
  paceMs: number;
  retry429Ms: number;
  timeoutMs: number;
  cooldown429Ms: number;
  cooldownConfigMs: number;
}
const DEFAULT_TIMING: GeminiTiming = {
  paceMs: 3500,
  retry429Ms: 6000,
  timeoutMs: 12000,
  cooldown429Ms: 60000,
  cooldownConfigMs: 300000,
};
let timing: GeminiTiming = { ...DEFAULT_TIMING };

let lastCallAt = 0;
let paceChain: Promise<void> = Promise.resolve();
let cooldownUntil = 0;
let cooldownReason = '';

/** 測試注入：縮短 pace/退避/冷卻並重置閘門狀態；傳 null 恢復預設。 */
export function setGeminiTimingForTest(t: Partial<GeminiTiming> | null): void {
  timing = { ...DEFAULT_TIMING, ...(t ?? {}) };
  lastCallAt = 0;
  paceChain = Promise.resolve();
  pacePending = 0;
  cooldownUntil = 0;
  cooldownReason = '';
}

function startCooldown(ms: number, reason: string): void {
  cooldownUntil = Date.now() + ms;
  cooldownReason = reason;
  console.warn(`[ai] gemini cooldown reason=${safeLogToken(reason)} ms=${ms}`);
}

/** 解析 Retry-After（秒數或 HTTP 日期）；無/不合法回 0。 */
function retryAfterMs(res: Response): number {
  const v = res.headers?.get?.('retry-after');
  if (!v) return 0;
  const secs = Number(v);
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : 0;
}

let pacePending = 0;
const PACE_QUEUE_MAX = 32;
function pace(): Promise<boolean> {
  // DZ：paceChain 無上限時小遊戲 spam enter 可堆積 promise 鏈與過期模型呼叫。
  if (pacePending >= PACE_QUEUE_MAX) return Promise.resolve(false);
  pacePending += 1;
  // 串行化節流閘門：狼人殺與小遊戲 AI 並行呼叫時，舊寫法兩邊算到同一個
  // wait、同時醒來同時打出去，3.5 秒節流形同虛設、容易撞 429。
  const run = paceChain.then(async () => {
    const wait = lastCallAt + timing.paceMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
    return true;
  });
  paceChain = run.then(() => { pacePending -= 1; }, () => { pacePending -= 1; });
  return run;
}
function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * 容錯 JSON 物件抽取：去 code fence、抓第一個平衡的 {...}（字串內的括號
 * 不計）。狼人殺與小遊戲共用同一套，避免小遊戲用 indexOf/lastIndexOf
 * 在 JSON 後面有含 } 的廢話時整段解析失敗。失敗回 null。
 */
export function extractJsonObject(text: string): Record<string, unknown> | null {
  const stripped = text.replace(/```(?:json)?/gi, '').trim();
  const tryParse = (s: string): Record<string, unknown> | null => {
    try {
      const v = JSON.parse(s) as unknown;
      return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
    } catch {
      return null;
    }
  };
  const whole = tryParse(stripped);
  if (whole) return whole;
  const start = stripped.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < stripped.length; i += 1) {
    const ch = stripped[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return tryParse(stripped.slice(start, i + 1));
    }
  }
  return null;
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
  if (Date.now() < cooldownUntil) {
    console.warn(`[ai] gemini fail reason=cooldown_${safeLogToken(cooldownReason)} retry_in_ms=${cooldownUntil - Date.now()}`);
    return null;
  }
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
      if (!(await pace())) { console.warn('[ai] gemini fail reason=pace_queue_full'); return null; }
      try {
        res = await fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timing.timeoutMs),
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
          if (finish && finish !== 'STOP') console.warn(`[ai] gemini finish=${safeLogToken(finish)} len=${text.length}`);
          const cleaned = clean(text, json);
          if (!cleaned) console.warn(`[ai] gemini fail reason=empty_response finish=${safeLogToken(data.candidates?.[0]?.finishReason ?? 'none')}`);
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
      if (status === 429) {
        const ra = retryAfterMs(res);
        // Retry-After 明說要等很久：立即重試只是多燒一次呼叫，直接冷卻。
        if (attempt === 0 && ra <= 15000) { await sleep(Math.max(timing.retry429Ms, ra)); continue; }
        startCooldown(Math.min(Math.max(timing.cooldown429Ms, ra), 600000), 'http_429');
        return null;
      }
      // 短期伺服器錯誤 → 同一把重試一次，再失敗就放棄。
      if (status === 408 || status >= 500) {
        if (attempt === 0) { await sleep(jitter(400)); continue; }
        return null;
      }
      // 404＝模型不存在（設定錯誤，持續性）→ 冷卻，別每決策重打。
      if (status === 404) startCooldown(timing.cooldownConfigMs, 'http_404');
      // 400 等用戶端錯誤不重試，也不換 key。
      return null;
    }
  }
  // 走到這裡＝每把 key 都 401/403（全失效）：冷卻，修好 env 前別重打。
  startCooldown(timing.cooldownConfigMs, 'auth');
  return null;
}

/** 診斷用：目前設定了幾把 key（不回傳值）。 */
export function geminiKeyCount(): number {
  return keys().length;
}
