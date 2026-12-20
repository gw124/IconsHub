/**
 * 复制文本到剪贴板：优先使用异步 Clipboard API（https / localhost），
 * 不可用或被拒绝时（例如 http 内网地址、旧浏览器）回退到 execCommand('copy')。
 */
export async function copyText(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      /* 交给下方回退方案，仍失败时由调用方提示 */
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.setAttribute('aria-hidden', 'true');
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  const active = document.activeElement as HTMLElement | null;
  document.body.appendChild(textarea);
  const selection = document.getSelection();
  const previous = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  let succeeded = false;
  try {
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    succeeded = document.execCommand('copy');
  } finally {
    document.body.removeChild(textarea);
    if (previous && selection) {
      selection.removeAllRanges();
      selection.addRange(previous);
    }
    if (active && typeof active.focus === 'function') active.focus({ preventScroll: true });
  }
  if (!succeeded) throw new Error('浏览器未允许复制到剪贴板');
}
