// IP 永久封鎖整合測試：第 6 次密碼錯誤後，該 IP 的 HTTP 與 Socket.IO
// handshake 都被靜默切斷（不回狀態碼、不回訊息、不再服務），別的 IP 不受影響。
// 密碼一律由 process.env.TEST_PASSWORD 注入；本檔不含任何密碼明文。
import test from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { randomInt } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { spawnTestServer, waitFor } from './server-helper.mjs';

const WRONG = `wrong-${randomInt(1e9)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startServer() {
  const banFile = path.join(os.tmpdir(), `wolf-ban-test-${randomInt(1e9)}.json`);
  return { ...(await spawnTestServer({ env: {
        NODE_ENV: 'development',
        JWT_SECRET: 'ip_ban_test_secret_32chars_minimum',
        TEST_PASSWORD: '',
        BAN_STORE: 'file',
        BAN_FILE: banFile,
      } })), banFile };
}

function postLogin(base, ip, password, nickname) {
  return fetch(`${base}/api/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': ip,
      'X-Forwarded-For': ip,
    },
    body: JSON.stringify({ password, nickname }),
    signal: AbortSignal.timeout(15000),
  }).then((r) => r.status).catch(() => 0);
}

function trySocket(base, ip) {
  return new Promise((resolve) => {
    const s = io(base, {
      transports: ['polling'],
      extraHeaders: { 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
      reconnection: false, forceNew: true, timeout: 10000,
    });
    let connected = false;
    s.on('connect', () => { connected = true; s.close(); resolve(true); }); // BF：連上即回，不睡滿窗口
    s.on('connect_error', () => { /* 伺服器不回訊息，這是用戶端自己的逾時描述 */ });
    setTimeout(() => { s.close(); resolve(connected); }, 6000); // BF：被封 IP 無回應，窗口 6 秒容忍忙碌遲到
  });
}

test('IP ban：密碼錯誤第 6 次即靜默永久封鎖 HTTP 與 Socket.IO，其他 IP 正常', async () => {
  const { proc, base, banFile } = await startServer();
  // 隨機化 IP，避免與其他執行互相影響。
  const bannedIp = `198.51.100.${randomInt(2, 250)}`;
  const freshIp = `203.0.113.${randomInt(2, 250)}`;
  try {
    const statuses = [];
    for (let i = 0; i < 6; i += 1) {
      statuses.push(await postLogin(base, bannedIp, WRONG, `P${i}`));
    }
    assert.deepEqual(statuses, [401, 401, 401, 401, 401, 0],
      '前 5 次錯誤 401，第 6 次連線直接被切斷（status=0，非 429）');

    const healthBanned = await postLogin(base, bannedIp, WRONG, 'X').catch(() => 0);
    assert.equal(healthBanned, 0, '封鎖後 /api/login 不再服務該 IP');
    const health = await fetch(`${base}/api/health`, {
      headers: { 'CF-Connecting-IP': bannedIp, 'X-Forwarded-For': bannedIp },
      signal: AbortSignal.timeout(15000),
    }).then((r) => r.status).catch(() => 0);
    assert.equal(health, 0, '封鎖後連 /api/health 都不再服務該 IP');

    assert.equal(await trySocket(base, bannedIp), false, '被封 IP 的 Socket.IO handshake 不得建立連線');
    assert.equal(await trySocket(base, freshIp), true, '其他 IP 的 Socket.IO 連線應正常');

    const freshLogin = await postLogin(base, freshIp, WRONG, 'Fresh');
    assert.equal(freshLogin, 401, '其他 IP 仍可正常收到 401，不受影響');
  } finally {
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
    try { fs.rmSync(banFile, { force: true }); } catch { /* ignore */ }
  }
});

test('IP ban 永久保存：重啟後同一 IP 仍被封鎖，開啟網頁直接回不可快取的 Ban 頁', async () => {
  // 共用同一個 banFile，模擬「服務重啟後名單還在」。
  const banFile = path.join(os.tmpdir(), `wolf-ban-persist-${randomInt(1e9)}.json`);
  const bannedIp = `198.51.100.${randomInt(2, 250)}`;
  const freshIp = `203.0.113.${randomInt(2, 250)}`;

  const launch = () => spawnTestServer({ env: {
          NODE_ENV: 'development',
          JWT_SECRET: 'ip_ban_persist_secret_32chars_min',
          TEST_PASSWORD: '',
          BAN_STORE: 'file',
          BAN_FILE: banFile,
        } });

  const login = (base, ip) => fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Forwarded-For': ip },
    body: JSON.stringify({ password: WRONG, nickname: 'P' }),
    signal: AbortSignal.timeout(15000),
  }).then((r) => r.status).catch(() => 0);

  let first = null;
  let second = null;
  try {
    // 第一次啟動：打錯到被封鎖，名單寫入檔案。
    first = await launch();
    for (let i = 0; i < 6; i += 1) await login(first.base, bannedIp);
    // 事件驅動等非同步寫檔落盤（固定 sleep 在忙碌時會未寫完就被 kill，名單遺失）
    await waitFor(() => {
      try { return fs.readFileSync(banFile, 'utf8').includes(bannedIp); } catch { return false; }
    }, { label: 'ban 名單寫入檔案' });

    // 關掉重開：模擬 Render 重啟／重新部署。
    try { first.proc.kill('SIGKILL'); } catch { /* ignore */ }
    first = null;

    second = await launch();

    // 重啟後該 IP 仍被封鎖：連線被切斷（status 0）
    assert.equal(await login(second.base, bannedIp), 0, '重啟後被 Ban 的 IP 仍不得登入');

    // 開啟網頁（HTML 導覽）→ 直接回 Ban 頁，且不可快取
    const page = await fetch(`${second.base}/`, {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'CF-Connecting-IP': bannedIp,
        'X-Forwarded-For': bannedIp,
      },
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(page.status, 403, '被封鎖的 IP 開網頁應回 403 Ban 頁');
    const html = await page.text();
    assert.ok(html.includes('已被封鎖'), 'Ban 頁應說明已被封鎖');
    const cc = page.headers.get('cache-control') || '';
    assert.ok(cc.includes('no-store'), `Ban 頁必須 no-store，實際：${cc}`);
    assert.ok((page.headers.get('clear-site-data') || '').length > 0, '應帶 Clear-Site-Data 清掉前端快取');

    // 其他 IP 完全正常（development 模式沒有靜態首頁，故用 /api/health 驗證）
    const okHealth = await fetch(`${second.base}/api/health`, {
      headers: { 'CF-Connecting-IP': freshIp, 'X-Forwarded-For': freshIp },
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(okHealth.status, 200, '其他 IP 應正常回應');
    // 且其他 IP 的 HTML 請求不會被誤判成 Ban 頁
    const freshPage = await fetch(`${second.base}/`, {
      headers: { Accept: 'text/html', 'CF-Connecting-IP': freshIp, 'X-Forwarded-For': freshIp },
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    if (freshPage) {
      const freshHtml = await freshPage.text().catch(() => '');
      assert.ok(!freshHtml.includes('已被封鎖'), '其他 IP 不應看到 Ban 頁');
    }
  } finally {
    try { first?.proc.kill('SIGKILL'); } catch { /* ignore */ }
    try { second?.proc.kill('SIGKILL'); } catch { /* ignore */ }
    try { fs.rmSync(banFile, { force: true }); } catch { /* ignore */ }
  }
});
