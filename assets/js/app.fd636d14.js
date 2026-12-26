/* IconsHub 旧版入口兼容加载器：已缓存旧 index.html 的浏览器可能仍请求历史哈希 app.<hash>.js。
 * 该历史文件名不再由新构建生成，这里加载当前稳定的 app.js，避免旧缓存页面因 404 白屏。 */
(function () {
  var current = document.currentScript;
  var base = current && current.src ? current.src : document.baseURI;
  var script = document.createElement('script');
  script.src = new URL('app.js', base).href;
  script.async = false;
  (document.head || document.documentElement).appendChild(script);
})();
