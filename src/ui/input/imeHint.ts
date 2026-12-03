import './inputSettings.css';

/**
 * 输入法提示：键盘事件被中文/日文输入法拦截（isComposing 或 key === 'Process'）时，
 * 屏幕顶部常驻一条提示「请切换到英文输入法」，避免玩家发现按键没反应却不知道原因。
 * mountImeHint() 可重复调用，返回解绑函数。
 */
let mounted = false;

export function mountImeHint(): () => void {
  if (mounted) return () => {};
  mounted = true;

  const banner = document.createElement('div');
  banner.className = 'sbi-ime-hint';
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  banner.textContent = '请切换到英文输入法';
  document.body.append(banner);

  let timer = 0;

  function show(): void {
    banner.classList.add('is-visible');
    clearTimeout(timer);
    timer = window.setTimeout(hide, 3000);
  }

  function hide(): void {
    clearTimeout(timer);
    banner.classList.remove('is-visible');
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.key === 'Process') show();
  };
  const onCompositionStart = () => show();
  const onCompositionEnd = () => show();
  const onBlur = () => hide();

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('compositionstart', onCompositionStart, true);
  window.addEventListener('compositionend', onCompositionEnd, true);
  window.addEventListener('blur', onBlur);

  return () => {
    mounted = false;
    clearTimeout(timer);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('compositionstart', onCompositionStart, true);
    window.removeEventListener('compositionend', onCompositionEnd, true);
    window.removeEventListener('blur', onBlur);
    banner.remove();
  };
}
