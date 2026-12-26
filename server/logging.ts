// BQ 錯誤監控：可診斷但不漏敏感的日誌格式化。
//
// 原則：
// - 錯誤要留下 name / code / message / 前幾層 stack，否則線上只剩一句
//   message，無法定位是哪個檔案哪一行出的事（先前 socket/uncaught 全是如此）。
// - 但 message 可能夾帶使用者輸入、第三方回應或憑證（fetch 錯誤常含 URL、
//   header），直接印出會把金鑰/密碼/cookie 寫進平台 log。故一律先脫敏：
//   已知格式（Bearer、Google/GitHub 金鑰、JWT）+ key=value 型敏感欄位 +
//   URL query 敏感參數 + 環境變數裡實際的 secret 值逐一比對抹除。
// - 控制字元（含換行）壓成空白，防止使用者輸入偽造 log 行（log injection）；
//   長度截斷，避免單一錯誤洗版或把整段 payload 寫進 log。

const MAX_TEXT = 500;
const MAX_STACK_FRAMES = 8;

/** 環境變數中實際存在的 secret 值（長度足夠才比對，避免誤傷短字串）。 */
function envSecretValues(): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(process.env)) {
    if (!v || v.length < 8) continue;
    if (/(SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE|CREDENTIAL|AUTH)/i.test(k)) out.push(v);
  }
  return out;
}

export function redactSecrets(text: string): string {
  let s = String(text);
  // 先抹環境變數裡的實際值（最可靠，涵蓋任何格式）。
  for (const v of envSecretValues()) {
    if (s.includes(v)) s = s.split(v).join('[redacted]');
  }
  s = s
    // Authorization / Bearer / x-goog-api-key 等 header 形式
    .replace(/\b(authorization|x-goog-api-key|cookie|set-cookie)\s*[:=]\s*[^\s,;]+(?:\s+[^\s,;]+)?/gi, '$1=[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._\-+/=]+/g, 'Bearer [redacted]')
    // key=value / "key":"value" 型敏感欄位
    .replace(
      /((?:password|passwd|pwd|token|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|session|jwt)["']?\s*[:=]\s*["']?)[^\s"',;&}\]]+/gi,
      '$1[redacted]',
    )
    // URL query 敏感參數
    .replace(/([?&](?:key|token|password|secret|access_token)=)[^&\s]+/gi, '$1[redacted]')
    // 已知金鑰格式：Google API key、GitHub token、JWT
    .replace(/\bAIza[0-9A-Za-z\-_]{20,}\b/g, '[redacted]')
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{20,}\b/g, '[redacted]')
    .replace(/\bgithub_pat_[0-9A-Za-z_]{20,}\b/g, '[redacted]')
    .replace(/\beyJ[0-9A-Za-z\-_]+\.[0-9A-Za-z\-_]+\.[0-9A-Za-z\-_]+\b/g, '[redacted]');
  return s;
}

/** 脫敏 + 壓掉控制字元（防 log injection）+ 截斷。 */
export function sanitizeLogText(text: unknown, max = MAX_TEXT): string {
  const s = redactSecrets(String(text ?? ''))
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim();
  return s.length > max ? `${s.slice(0, max)}…(truncated)` : s;
}

/** 只允許安全的短代號進 log（reason/finish 等列舉值），其餘字元換成 _。 */
export function safeLogToken(value: unknown): string {
  const s = String(value ?? 'none').replace(/[^A-Za-z0-9_.\-]/g, '_').slice(0, 64);
  return s || 'none';
}

/**
 * 把未知錯誤格式化成單行可診斷字串：
 * `Name code=CODE message | at fn (file:line) <- at fn2 ...`，cause 鏈最多 2 層。
 */
export function formatError(err: unknown, depth = 0): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    const codePart = typeof code === 'string' || typeof code === 'number'
      ? ` code=${safeLogToken(code)}` : '';
    const head = `${safeLogToken(err.name || 'Error')}${codePart} ${sanitizeLogText(err.message)}`;
    const frames = typeof err.stack === 'string'
      ? err.stack.split('\n').slice(1)
        .map((l) => sanitizeLogText(l.trim().replace(/^at\s+/, ''), 200))
        .filter(Boolean)
        .slice(0, MAX_STACK_FRAMES)
      : [];
    let out = frames.length ? `${head} | ${frames.join(' <- ')}` : head;
    const cause = (err as { cause?: unknown }).cause;
    if (cause !== undefined && depth < 2) out += ` | cause: ${formatError(cause, depth + 1)}`;
    return out;
  }
  return sanitizeLogText(err);
}

function stamp(level: string, scope: string): string {
  return `${new Date().toISOString()} ${level} [${safeLogToken(scope)}]`;
}

export function logError(scope: string, err: unknown): void {
  console.error(`${stamp('ERROR', scope)} ${formatError(err)}`);
}

export function logWarn(scope: string, message: string): void {
  console.warn(`${stamp('WARN', scope)} ${sanitizeLogText(message)}`);
}

export function logInfo(scope: string, message: string): void {
  console.log(`${stamp('INFO', scope)} ${sanitizeLogText(message)}`);
}

/**
 * 包住 fire-and-forget async 工作：失敗記 log（附 stack）而非變成
 * unhandledRejection 被全域 handler 吞掉、看不出是哪條流程死的。
 */
export function guardAsync(scope: string, p: Promise<unknown>): void {
  void p.catch((err) => logError(scope, err));
}
