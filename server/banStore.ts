// V3 / 第 19 項：永久 IP 黑名單儲存。
//
// 需求：完全免費、不需綁卡、不需證件、可跨 Render Free 休眠／重啟保存「幾個 IP」。
// 方案（依查證結論）：以 GitHub Repository Contents API 讀寫同一個 repo 內的
// `ban-list.json`，用 Personal Access Token 驗證；GitHub 免費帳號即可，無需付費。
// 令牌只從伺服端環境變數 BAN_STORE_TOKEN 讀，不寫入任何檔案／前端／log。
//
// 為避免外掛儲存掛掉時「該 Ban 的沒 Ban」，採 fail-closed：
//   - 讀取失敗 → 沿用記憶體內已載入的名單（不誤放行）。
//   - 寫入失敗 → 仍立即在本 process 記憶體封鎖，並排程重試寫入。
// 另提供本地檔案後端（BAN_STORE=file）供開發／測試，不需任何帳號。

import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

export interface BanStore {
  load(): Promise<string[]>;
  save(ips: string[]): Promise<void>;
}

const JSON_FILE = 'ban-list.json';

function localFileStore(): BanStore {
  const file = path.resolve(process.env.BAN_FILE ?? './ban-list.local.json');
  return {
    async load() {
      try {
        const raw = await fs.readFile(file, 'utf8');
        const arr = JSON.parse(raw) as unknown;
        return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
      } catch {
        return [];
      }
    },
    async save(ips) {
      await fs.writeFile(file, `${JSON.stringify(ips, null, 2)}\n`, 'utf8');
    },
  };
}

function githubStore(): BanStore {
  const repo = process.env.BAN_STORE_REPO ?? ''; // 例：xu3gl4fm06xu3gl4fm06/wolfgame
  const branch = process.env.BAN_STORE_BRANCH ?? 'main';
  const token = process.env.BAN_STORE_TOKEN ?? '';
  const api = `https://api.github.com/repos/${repo}/contents/${JSON_FILE}`;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'bucktooth-werewolf-v3',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let sha: string | null = null;
  return {
    async load() {
      if (!repo) return [];
      const r = await fetch(`${api}?ref=${encodeURIComponent(branch)}`, {
        headers, signal: AbortSignal.timeout(8000),
      });
      if (r.status === 404) { sha = null; return []; }
      if (!r.ok) throw new Error(`ban store load HTTP ${r.status}`);
      const data = (await r.json()) as { sha?: string; content?: string; encoding?: string };
      sha = typeof data.sha === 'string' ? data.sha : null;
      if (!data.content) return [];
      const raw = data.encoding === 'base64'
        ? Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8')
        : data.content;
      const arr = JSON.parse(raw) as unknown;
      return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
    },
    async save(ips) {
      if (!repo || !token) throw new Error('BAN_STORE_REPO / BAN_STORE_TOKEN 未設定');
      // 每次寫入前重取 sha，避免併發 409。
      const cur = await fetch(`${api}?ref=${encodeURIComponent(branch)}`, {
        headers, signal: AbortSignal.timeout(8000),
      });
      if (cur.status === 404) sha = null;
      else if (cur.ok) {
        const d = (await cur.json()) as { sha?: string };
        sha = typeof d.sha === 'string' ? d.sha : sha;
      }
      const body: Record<string, unknown> = {
        message: 'chore: 更新永久 IP 黑名單',
        content: Buffer.from(`${JSON.stringify(ips, null, 2)}\n`, 'utf8').toString('base64'),
        branch,
      };
      if (sha) body.sha = sha;
      const r = await fetch(api, {
        method: 'PUT', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw new Error(`ban store save HTTP ${r.status}`);
      const d = (await r.json()) as { content?: { sha?: string } };
      if (d.content?.sha) sha = d.content.sha;
    },
  };
}

export function createBanStore(): BanStore {
  return process.env.BAN_STORE === 'github' ? githubStore() : localFileStore();
}

/** 進站檢查用：判斷此 IP 是否在黑名單（由 security.ts 的 in-memory Set 提供）。 */
export function isValidIp(ip: string): boolean {
  // EP：舊版字元白名單會放行 '....'、'999.999.999.999'、'dead:beef' 這類
  // 根本不是 IP 的字串進永久名單。改用 Node 內建 net.isIP 嚴格判定；
  // zone id（fe80::1%eth0）是本機介面標記、不是來源身分，判定時剝掉。
  if (typeof ip !== 'string' || ip.length === 0 || ip.length > 64) return false;
  return net.isIP(ip.split('%')[0]!) !== 0;
}
