import type { FontRegion, SiteRuntimeConfig } from '../types';

export const FONT_REGIONS: FontRegion[] = ['header', 'cards', 'global', 'footer'];

/**
 * 应用构建期生成的四区域字体：Google Fonts / 自定义 CSS 链接、字体文件 @font-face 与 CSS 变量。
 * 对应 CSS 变量 --font-header / --font-cards / --font-global / --font-footer。
 */
export function applyRuntimeFonts(fonts: SiteRuntimeConfig['fonts'] | null | undefined, doc: Document = document): void {
  if (!fonts) return;
  for (const href of fonts.links || []) {
    if (!href || Array.from(doc.querySelectorAll<HTMLLinkElement>('link[data-iconshub-font]')).some((link) => link.getAttribute('href') === href)) continue;
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.setAttribute('data-iconshub-font', '');
    doc.head.appendChild(link);
  }
  if (fonts.faceCss && !doc.getElementById('iconshub-font-faces')) {
    const style = doc.createElement('style');
    style.id = 'iconshub-font-faces';
    style.textContent = fonts.faceCss;
    doc.head.appendChild(style);
  }
  for (const region of FONT_REGIONS) {
    const stack = fonts.variables?.[region];
    if (typeof stack === 'string' && stack) doc.documentElement.style.setProperty(`--font-${region}`, stack);
  }
}
