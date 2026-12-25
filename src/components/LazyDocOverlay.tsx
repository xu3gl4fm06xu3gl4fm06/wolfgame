import { useEffect, useRef, useState } from 'react';
import DocOverlay from './DocOverlay.js';

interface Props {
  title: string;
  /** 動態 import 說明書 markdown，讓它拆成獨立 chunk、不進首屏 bundle。 */
  load: () => Promise<{ default: string }>;
  onClose: () => void;
}

export default function LazyDocOverlay({ title, load, onClose }: Props) {
  const [markdown, setMarkdown] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    let live = true;
    loadRef.current()
      .then((m) => { if (live) setMarkdown(m.default); })
      .catch(() => { if (live) setMarkdown('說明載入失敗，請檢查網路後再試一次。'); });
    return () => { live = false; };
  }, []);
  if (markdown === null) return null;
  return <DocOverlay title={title} markdown={markdown} onClose={onClose} />;
}
