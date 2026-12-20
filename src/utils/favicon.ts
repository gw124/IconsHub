/**
 * 网页标签图标（favicon）：
 * - 后台“站点设置”保存的链接写入构建期运行配置 site.favicon；
 * - 留空时使用站点自带 favicon.ico；相对路径基于当前站点地址解析（兼容子路径部署）；
 * - 同一个页面只应有一个 rel="icon"，这里复用 index.html 里的预置 <link>，没有时动态创建。
 */
export function resolveFaviconHref(favicon: string | null | undefined, baseHref: string = document.baseURI): string {
  const raw = typeof favicon === 'string' ? favicon.trim() : '';
  return new URL(raw || 'favicon.ico', baseHref).href;
}

export function applyFavicon(favicon: string | null | undefined, doc: Document = document, baseHref: string = doc.baseURI): string {
  let href: string;
  try { href = resolveFaviconHref(favicon, baseHref); }
  catch { href = new URL('favicon.ico', baseHref).href; }
  const links = Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'));
  if (links.length === 0) {
    const link = doc.createElement('link');
    link.rel = 'icon';
    doc.head.appendChild(link);
    links.push(link);
  }
  for (const link of links) {
    link.removeAttribute('type');
    link.setAttribute('href', href);
  }
  return href;
}
