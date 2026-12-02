// V3 第 19 項：永久黑名單儲存層的契約測試。
// 以「替換 global.fetch」驗證 GitHub Contents API 的請求形狀與錯誤處理，
// 不會真的寫入任何 repo（避免把測試資料提交到公開儲存庫）。
// 需先 npm run build:server（讀 dist/server/server/banStore.js）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBanStore, isValidIp } from '../dist/server/server/banStore.js';

function withEnv(vars, fn) {
  const backup = {};
  for (const [k, v] of Object.entries(vars)) {
    backup[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [k, v] of Object.entries(backup)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
}

function stubFetch(handler) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init, calls.length);
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

test('BAN-1 GitHub 儲存：GET 404 視為空名單、不拋錯', async () => {
  await withEnv({ BAN_STORE: 'github', BAN_STORE_REPO: 'owner/repo', BAN_STORE_TOKEN: 'tok', BAN_STORE_BRANCH: 'main' }, async () => {
    const s = stubFetch(() => new Response('{}', { status: 404 }));
    try {
      const store = createBanStore();
      assert.deepEqual(await store.load(), []);
      assert.ok(s.calls[0].url.includes('/repos/owner/repo/contents/ban-list.json'));
      assert.ok(s.calls[0].url.includes('ref=main'));
      assert.equal(s.calls[0].init.headers.Authorization, 'Bearer tok');
      assert.equal(s.calls[0].init.headers.Accept, 'application/vnd.github+json');
    } finally { s.restore(); }
  });
});

test('BAN-2 GitHub 儲存：讀取 base64 內容並回傳 IP 陣列，非字串元素被過濾', async () => {
  await withEnv({ BAN_STORE: 'github', BAN_STORE_REPO: 'owner/repo', BAN_STORE_TOKEN: 'tok', BAN_STORE_BRANCH: 'main' }, async () => {
    const payload = { sha: 'abc123', encoding: 'base64', content: Buffer.from(JSON.stringify(['1.2.3.4', '::1', 42, null])).toString('base64') };
    const s = stubFetch(() => new Response(JSON.stringify(payload), { status: 200 }));
    try {
      const store = createBanStore();
      assert.deepEqual(await store.load(), ['1.2.3.4', '::1']);
    } finally { s.restore(); }
  });
});

test('BAN-3 GitHub 儲存：寫入會先取 sha 再 PUT base64 內容（更新既有檔案）', async () => {
  await withEnv({ BAN_STORE: 'github', BAN_STORE_REPO: 'owner/repo', BAN_STORE_TOKEN: 'tok', BAN_STORE_BRANCH: 'main' }, async () => {
    const s = stubFetch((url, init) => {
      if (!init || init.method !== 'PUT') {
        return new Response(JSON.stringify({ sha: 'oldsha', encoding: 'base64', content: Buffer.from('[]').toString('base64') }), { status: 200 });
      }
      return new Response(JSON.stringify({ content: { sha: 'newsha' } }), { status: 200 });
    });
    try {
      const store = createBanStore();
      await store.save(['9.9.9.9']);
      const put = s.calls.find((c) => c.init && c.init.method === 'PUT');
      assert.ok(put, '應發出 PUT 請求');
      const body = JSON.parse(put.init.body);
      assert.equal(body.sha, 'oldsha', '更新既有檔案必須帶 sha');
      assert.equal(body.branch, 'main');
      assert.equal(body.message.length > 0, true, '必須有 commit message');
      assert.deepEqual(JSON.parse(Buffer.from(body.content, 'base64').toString('utf8')), ['9.9.9.9']);
    } finally { s.restore(); }
  });
});

test('BAN-4 GitHub 儲存：未設定 repo／token 時寫入丟錯（呼叫端可記錄，不靜默成功）', async () => {
  await withEnv({ BAN_STORE: 'github', BAN_STORE_REPO: '', BAN_STORE_TOKEN: '' }, async () => {
    const store = createBanStore();
    await assert.rejects(() => store.save(['1.1.1.1']));
    assert.deepEqual(await store.load(), [], '未設定 repo 時讀取回空名單');
  });
});

test('BAN-5 GitHub 儲存：非 2xx 讀取會丟錯（讓呼叫端保留 last-known-good，不誤放行）', async () => {
  await withEnv({ BAN_STORE: 'github', BAN_STORE_REPO: 'owner/repo', BAN_STORE_TOKEN: 'tok', BAN_STORE_BRANCH: 'main' }, async () => {
    const s = stubFetch(() => new Response('rate limited', { status: 429 }));
    try {
      const store = createBanStore();
      await assert.rejects(() => store.load(), /429/);
    } finally { s.restore(); }
  });
});

test('BAN-6 只接受合法 IP 字面值，避免把偽造標頭寫進永久名單', () => {
  assert.equal(isValidIp('203.0.113.9'), true);
  assert.equal(isValidIp('2001:db8::1'), true);
  assert.equal(isValidIp('unknown'), false);
  assert.equal(isValidIp(''), false);
  assert.equal(isValidIp('<script>'), false);
  assert.equal(isValidIp('a'.repeat(80)), false);
});
