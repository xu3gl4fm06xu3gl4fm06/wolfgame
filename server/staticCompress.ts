// 靜態文字資產壓縮：JS/CSS/HTML/SVG 以 brotli/gzip 傳輸，壓縮結果快取在記憶體。
// 先前 express.static 直接送原始檔，首屏 JS+CSS 約 472KB 未壓縮；
// 壓縮後約 135KB（gzip）/ 更小（brotli）。音檔（mp3）不壓縮、保留 Range 串流。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { Request, Response, NextFunction } from 'express';

const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

interface Cached { mtimeMs: number; size: number; buf: Buffer }
const cache = new Map<string, Cached>();

function accepts(req: Request, enc: string): boolean {
  const raw = String(req.headers['accept-encoding'] ?? '');
  return raw.split(',').some((part) => {
    const [name, ...params] = part.trim().split(';').map((x) => x.trim());
    if (name !== enc && name !== '*') return false;
    return !params.some((p) => /^q=0(\.0+)?$/.test(p));
  });
}

/**
 * 只處理 GET/HEAD 的文字資產；其餘（音檔、Range 請求、不支援壓縮）交回 express.static。
 * cacheControlFor 與 express.static 的分級一致，由呼叫端提供。
 */
export function compressedStatic(
  clientDir: string,
  cacheControlFor: (filePath: string) => string,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method !== 'GET' && req.method !== 'HEAD') { next(); return; }
    if (req.headers.range) { next(); return; }
    const enc = accepts(req, 'br') ? 'br' : accepts(req, 'gzip') ? 'gzip' : null;
    if (!enc) { next(); return; }
    const urlPath = req.path === '/' ? '/index.html' : req.path;
    const ext = path.extname(urlPath).toLowerCase();
    const type = TYPES[ext];
    if (!type) { next(); return; }
    const filePath = path.resolve(clientDir, `.${urlPath}`);
    if (!filePath.startsWith(path.resolve(clientDir) + path.sep)) { next(); return; }
    let stat: fs.Stats;
    try { stat = fs.statSync(filePath); } catch { next(); return; }
    if (!stat.isFile() || stat.size < 256) { next(); return; }

    const key = `${filePath}|${enc}`;
    let hit = cache.get(key);
    if (!hit || hit.mtimeMs !== stat.mtimeMs || hit.size !== stat.size) {
      const raw = fs.readFileSync(filePath);
      const buf = enc === 'br'
        ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 } })
        : zlib.gzipSync(raw, { level: 9 });
      hit = { mtimeMs: stat.mtimeMs, size: stat.size, buf };
      cache.set(key, hit);
    }
    const etag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}-${enc}"`;
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Encoding', enc);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Cache-Control', cacheControlFor(filePath));
    res.setHeader('ETag', etag);
    if (req.headers['if-none-match'] === etag) { res.status(304).end(); return; }
    res.setHeader('Content-Length', String(hit.buf.length));
    if (req.method === 'HEAD') { res.status(200).end(); return; }
    res.status(200).end(hit.buf);
  };
}
