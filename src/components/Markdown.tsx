// 極簡 Markdown 渲染器：只支援說明書／版權聲明實際用到的語法。
// 支援：# 標題（1～4 級）、--- 分隔線、> 引言、- 無序清單、1. 有序清單、
//        | 表格 |、**粗體**、`行內程式`、[文字](連結)。
// 不引入任何 Markdown 依賴，避免增加供應鏈風險；輸出為 React 節點，不使用 innerHTML。
import type { ReactNode } from 'react';

type Block =
  | { kind: 'h'; level: number; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'hr' }
  | { kind: 'table'; header: string[]; rows: string[][] };

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((s) => s.trim());
}

function isTableSep(line: string): boolean {
  const t = line.trim();
  if (!t.includes('-')) return false;
  return /^\|?[\s:-]+\|[\s:|-]*$/.test(t) || /^\|?[\s:-]*\|?$/.test(t);
}

function parse(source: string): Block[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i]!;
    const line = raw.trim();
    if (line === '') { i += 1; continue; }

    if (/^#{1,4}\s+/.test(line)) {
      const m = /^(#{1,4})\s+(.*)$/.exec(line)!;
      blocks.push({ kind: 'h', level: m[1]!.length, text: m[2]!.trim() });
      i += 1;
      continue;
    }
    if (/^-{3,}$/.test(line) || /^\*{3,}$/.test(line)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }
    if (line.startsWith('>')) {
      const buf: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('>')) {
        buf.push(lines[i]!.trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ kind: 'quote', text: buf.join(' ') });
      continue;
    }
    if (line.startsWith('|')) {
      const header = splitRow(line);
      const rows: string[][] = [];
      i += 1;
      if (i < lines.length && isTableSep(lines[i]!)) i += 1;
      while (i < lines.length && lines[i]!.trim().startsWith('|')) {
        rows.push(splitRow(lines[i]!));
        i += 1;
      }
      blocks.push({ kind: 'table', header, rows });
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i]!.trim())) {
        items.push(lines[i]!.trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push({ kind: 'ul', items });
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
        items.push(lines[i]!.trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push({ kind: 'ol', items });
      continue;
    }
    // 段落：合併連續非空、且不是其他區塊開頭的行
    const buf: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const t = lines[i]!.trim();
      if (t === '' || /^#{1,4}\s/.test(t) || /^-{3,}$/.test(t) || t.startsWith('>') || t.startsWith('|')
        || /^[-*]\s+/.test(t) || /^\d+\.\s+/.test(t)) break;
      buf.push(t);
      i += 1;
    }
    blocks.push({ kind: 'p', text: buf.join(' ') });
  }
  return blocks;
}

/** 行內語法：**粗體**、`程式`、[文字](網址)。 */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const token = m[0];
    if (token.startsWith('**')) {
      out.push(<strong key={`b${key}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`')) {
      out.push(<code key={`c${key}`}>{token.slice(1, -1)}</code>);
    } else {
      const mm = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)!;
      // V46 安全稽核：連結只允許 http(s)/mailto/站內相對路徑，擋 javascript:/data: 等。
      const href = mm[2]!.trim();
      if (/^(https?:|mailto:)/i.test(href) || href.startsWith('/') || href.startsWith('#')) {
        out.push(
          <a key={`a${key}`} href={href} target="_blank" rel="noopener noreferrer">
            {mm[1]}
          </a>,
        );
      } else {
        out.push(mm[1]);
      }
    }
    key += 1;
    last = m.index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export default function Markdown({ source }: { source: string }) {
  const blocks = parse(source);
  return (
    <div className="md">
      {blocks.map((b, idx) => {
        switch (b.kind) {
          case 'h': {
            const Tag = (`h${Math.min(4, Math.max(1, b.level))}`) as 'h1' | 'h2' | 'h3' | 'h4';
            return <Tag key={idx} className={`md-h md-h${b.level}`}>{inline(b.text)}</Tag>;
          }
          case 'hr':
            return <hr key={idx} className="md-hr" />;
          case 'quote':
            return <blockquote key={idx} className="md-quote">{inline(b.text)}</blockquote>;
          case 'ul':
            return (
              <ul key={idx} className="md-ul">
                {b.items.map((it, j) => <li key={j}>{inline(it)}</li>)}
              </ul>
            );
          case 'ol':
            return (
              <ol key={idx} className="md-ol">
                {b.items.map((it, j) => <li key={j}>{inline(it)}</li>)}
              </ol>
            );
          case 'table':
            return (
              <div key={idx} className="md-table-wrap" tabIndex={0} role="region" aria-label="表格，可左右捲動">
                <table className="md-table">
                  <thead>
                    <tr>{b.header.map((h, j) => <th key={j}>{inline(h)}</th>)}</tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, j) => (
                      <tr key={j}>{row.map((c, k) => <td key={k}>{inline(c)}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          default:
            return <p key={idx} className="md-p">{inline(b.text)}</p>;
        }
      })}
    </div>
  );
}
