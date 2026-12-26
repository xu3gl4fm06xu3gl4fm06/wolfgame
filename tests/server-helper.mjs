// 整合測試共用：spawn 真實伺服器（PORT=0 由 OS 配隨機空閒埠）＋事件驅動等待。
// 背景（BF 穩定性稽核）：舊寫法各檔自選固定 port 區段，區段有重疊
// （integration-multi-human/reconnect 同為 46000 起、v16/v17 同為 38500 起），
// 全套並行或機器忙碌時會 EADDRINUSE、或 health 打到別人的伺服器而 flaky；
// 固定 sleep 後直接 assert 也會在 CPU 忙碌時因事件未到而假失敗。
// 這裡改為：等伺服器印出 listening 行（事件驅動）才回傳實際埠，
// 啟動逾時 30 秒、process 提早結束立刻失敗並附 log 尾段，不再盲等固定秒數。
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'dist', 'server', 'server', 'index.js');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 等條件成立（輪詢檢查、成立即回，不睡滿固定時間）；逾時 throw 並標明在等什麼。
 * 預設 20 秒：本機忙碌（多個測試檔並行 spawn）時 socket 事件可能遲到數秒，
 * 但正常情況條件一成立就立刻往下，不拖慢全套。
 */
export async function waitFor(fn, { timeoutMs = 20000, stepMs = 25, label = '條件' } = {}) {
  const t0 = Date.now();
  for (;;) {
    let ok = false;
    try { ok = fn(); } catch { ok = false; }
    if (ok) return true;
    if (Date.now() - t0 >= timeoutMs) throw new Error(`waitFor 逾時（${timeoutMs}ms）：${label}`);
    await sleep(stepMs);
  }
}

/**
 * 否定斷言用：等「計數在 quietMs 內不再變動」才回傳。
 * 用法：先 waitFor 正向證據（伺服器已處理完該動作），再 waitQuiet 確認
 * 沒有多餘事件送達；比固定 sleep 後 assert 更能容忍忙碌時的遲到事件。
 */
export async function waitQuiet(getCount, { quietMs = 500, timeoutMs = 20000, label = '事件' } = {}) {
  const t0 = Date.now();
  let last = getCount();
  let quietSince = Date.now();
  for (;;) {
    await sleep(50);
    const now = getCount();
    if (now !== last) { last = now; quietSince = Date.now(); }
    if (Date.now() - quietSince >= quietMs) return last;
    if (Date.now() - t0 >= timeoutMs) throw new Error(`waitQuiet 逾時（${timeoutMs}ms）：${label} 持續變動`);
  }
}

/**
 * spawn 已建置伺服器，PORT=0 隨機埠；等 listening 行印出實際埠才 resolve。
 * env 由各測試檔提供（JWT_SECRET、BAN_FILE、計時器等原樣保留）；
 * NODE_ENV 預設 development，可由 env 覆寫（v51-perf 的 production）。
 * 回傳 { proc, base, port, log, getStderr, isExited }：
 * log/getStderr 皆為 stdout+stderr 合併內容（比照舊 ack-regression 行為）。
 */
export function spawnTestServer({ env = {}, timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [SERVER], {
      cwd: ROOT,
      // EP：伺服器預設不再信任 X-Forwarded-For（非 Render 環境 fail-closed）；
      // 整合測試靠假 IP 隔離連線數/封鎖計數，明確宣告 render 模式，
      // 各測試檔仍可用 env 覆寫。
      env: { ...process.env, NODE_ENV: 'development', TRUST_PROXY: 'render', ...env, PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    let exited = false;
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { proc.kill('SIGKILL'); } catch { /* 已結束 */ }
      reject(new Error(`伺服器啟動逾時（${timeoutMs}ms）：${log.slice(-1000)}`));
    }, timeoutMs);
    const onData = (d) => {
      log += String(d);
      if (settled) return;
      const m = log.match(/listening on 0\.0\.0\.0:(\d+)/);
      if (m) {
        settled = true;
        clearTimeout(timer);
        const port = Number(m[1]);
        resolve({
          proc,
          base: `http://127.0.0.1:${port}`,
          port,
          log: () => log,
          getStderr: () => log,
          isExited: () => exited,
        });
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (code) => {
      exited = true;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`伺服器啟動前結束（exit ${code}）：${log.slice(-1000)}`));
    });
    proc.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(e);
    });
  });
}
