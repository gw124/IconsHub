import { createApp } from 'vue';
import IndexPage from './views/index.vue';
import { siteConfig } from './siteConfig';
import { applyRuntimeFonts } from './utils/fonts';
import { applyFavicon } from './utils/favicon';
import './styles/base.css';
import './styles/footer.css';

// 站点标题 / 描述 / 字体全部来自构建期配置（config.yml → src/generated/site-config.json）
document.title = siteConfig.site.title;
let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
if (!meta) {
  meta = document.createElement('meta');
  meta.name = 'description';
  document.head.appendChild(meta);
}
meta.content = siteConfig.site.description;
applyRuntimeFonts(siteConfig.fonts);
// 网页标签页 / 书签图标：后台“站点设置”里的 favicon 链接；留空回退站点默认 favicon.ico
applyFavicon(siteConfig.site.favicon);

createApp(IndexPage).mount('#app');

// Service Worker：仅生产环境注册，路径基于当前站点目录（兼容 user.github.io/IconsHub/ 子路径部署）
if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
  window.addEventListener('load', () => {
    const swUrl = new URL('service-worker.js', document.baseURI).href;
    navigator.serviceWorker.register(swUrl).catch((error) => {
      console.warn('Service Worker 注册失败:', error);
    });
  });
}
