// BQ 錯誤監控/日誌稽核：脫敏、stack 可診斷、health、Express 錯誤回應、優雅關機。
// 執行前需 npm run build:server。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnTestServer, sleep } from './server-helper.mjs';
import {
  redactSecrets, sanitizeLogText, safeLogToken, formatError,
} from '../dist/server/server/logging.js';

test('redactSecrets：金鑰/密碼/token/cookie/JWT/URL 參數全抹除', () => {
  const samples = [
    'Authorization: Bearer abcdef1234567890',
    'x-goog-api-key: AIzaSyD1234567890abcdefghijklmnopqrstu',
    'password=hunter2secret token: abc123secret',
    '{"api_key":"sk-live-1234567890","ok":true}',
    'GET https://example.com/x?key=AIzaSyD1234567890abcdefghijklmnopqrstu&y=1',
    'cookie: session=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signaturepart',
    'ghp_1234567890abcdefghijklmnopqrstuv',
  ];
  for (const s of samples) {
    const out = redactSecrets(s);
    assert.ok(!/hunter2secret|abc123secret|sk-live|AIza|ghp_|eyJhbGci|abcdef1234567890/.test(out),
      `未脫敏：${s} -> ${out}`);
    assert.match(out, /\[redacted\]/);
  }
});

test('redactSecrets：環境變數實際 secret 值逐字抹除', () => {
  process.env.BQ_TEST_SECRET = 'super-secret-value-12345';
  try {
    assert.equal(redactSecrets('boom super-secret-value-12345 end'), 'boom [redacted] end');
  } finally { delete process.env.BQ_TEST_SECRET; }
});

test('sanitizeLogText：換行/控制字元壓平（防 log injection）、超長截斷', () => {
  const out = sanitizeLogText('a\n2026-01-01 ERROR [fake] injected\r\nb\tc');
  assert.ok(!/[\n\r\t]/.test(out), out);
  assert.ok(sanitizeLogText('x'.repeat(2000)).length <= 520);
});

test('safeLogToken：列舉值只留安全字元', () => {
  assert.equal(safeLogToken('http_429'), 'http_429');
  assert.equal(safeLogToken('a b\nc;d'), 'a_b_c_d');
  assert.equal(safeLogToken(undefined), 'none');
});

test('formatError：含 name/code/message/stack 位置，且 message 脫敏', () => {
  const err = Object.assign(new Error('failed password=hunter2secret'), { code: 'E_TEST' });
  const out = formatError(err);
  assert.match(out, /Error code=E_TEST/);
  assert.ok(!out.includes('hunter2secret'), out);
  assert.match(out, /bq-logging\.test\.mjs:\d+/); // stack 定位得到
  assert.ok(!out.includes('\n'), '單行輸出');
  const wrapped = new Error('outer', { cause: new Error('inner token=abc123secret') });
  const out2 = formatError(wrapped);
  assert.match(out2, /cause: Error inner/);
  assert.ok(!out2.includes('abc123secret'), out2);
  assert.equal(formatError('plain\nstring'), 'plain string');
});

test('health：200 + ok + uptime_s + no-store；畸形/超大 JSON 回 JSON 錯誤不洩 stack；SIGTERM 優雅結束', async () => {
  const srv = await spawnTestServer({ env: { BAN_FILE: '/tmp/bq-ban-none.json' } });
  try {
    const health = await fetch(`${srv.base}/api/health`);
    assert.equal(health.status, 200);
    assert.match(health.headers.get('cache-control') ?? '', /no-store/);
    const body = await health.json();
    assert.equal(body.ok, true);
    assert.equal(typeof body.uptime_s, 'number');
    assert.deepEqual(Object.keys(body).sort(), ['ok', 'uptime_s'], 'health 不洩漏其他內部狀態');

    const bad = await fetch(`${srv.base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json',
    });
    assert.equal(bad.status, 400);
    const badBody = await bad.json();
    assert.equal(badBody.code, 'BAD_REQUEST');
    assert.ok(!JSON.stringify(badBody).includes('SyntaxError'), '不洩漏錯誤細節');

    const big = await fetch(`${srv.base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'x'.repeat(40000), nickname: 'a' }),
    });
    assert.equal(big.status, 413);
    assert.equal((await big.json()).code, 'PAYLOAD_TOO_LARGE');

    // 錯誤後服務仍活著
    const after = await fetch(`${srv.base}/api/health`);
    assert.equal(after.status, 200);

    // SIGTERM：優雅關機，exit 0 且 log 有紀錄
    const exited = new Promise((r) => srv.proc.once('exit', (code, sig) => r({ code, sig })));
    srv.proc.kill('SIGTERM');
    const { code } = await Promise.race([exited, sleep(8000).then(() => ({ code: 'timeout' }))]);
    assert.equal(code, 0, `SIGTERM 後應 exit 0，log:\n${srv.log().slice(-500)}`);
    assert.match(srv.log(), /\[shutdown\] 收到 SIGTERM/);
  } finally {
    if (!srv.isExited()) srv.proc.kill('SIGKILL');
  }
});
