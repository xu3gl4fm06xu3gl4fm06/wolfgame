// Modal 對話框鍵盤焦點管理（說明書 overlay、踢出玩家 modal 共用）：
// 開啟時把焦點移進對話框（第一個可聚焦元素，找不到就聚焦容器）、
// Tab / Shift+Tab 困在對話框內不跑到背後畫面、Esc 關閉、
// 關閉後焦點還原到開啟它的元素（還原不到就不動，避免跳到 body 頂端重 Tab）。
import { useEffect, type RefObject } from 'react';

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), '
  + 'textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

export function useDialogFocus(
  containerRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  active = true,
): void {
  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    const focusables = () => [...container.querySelectorAll<HTMLElement>(FOCUSABLE)]
      .filter((el) => el.offsetParent !== null || el === document.activeElement);

    const first = focusables()[0];
    if (first) first.focus();
    else {
      container.tabIndex = -1;
      container.focus();
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const idx = items.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && idx <= 0) {
        e.preventDefault();
        items[items.length - 1].focus();
      } else if (!e.shiftKey && (idx === -1 || idx === items.length - 1)) {
        e.preventDefault();
        items[0].focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
    // onClose 每次 render 可能是新函式；只在掛載時綁一次，關閉動作以最新 closure 為準的
    // 需求不存在（onClose 都是 setState(false) 類），避免 effect 重跑把焦點重置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, active]);
}
