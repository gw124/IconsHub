const { defineConfig } = require('@vue/cli-service')
const CompressionWebpackPlugin = require('compression-webpack-plugin')

// 说明：
// - 旧版这里有一段 pwa/workbox 配置，但项目从未安装 @vue/cli-plugin-pwa，属于无效配置，已移除；
//   Service Worker 由 public/service-worker.js 提供并在 src/main.ts 中按相对路径注册。
// - 旧版用 url-loader / file-loader 覆盖图片规则，它们并不在依赖中；Vue CLI 5 自带的资源模块已足够。
module.exports = defineConfig({
  publicPath: './', // 相对路径，兼容 https://user.github.io/IconsHub/ 这类子路径部署
  outputDir: 'dist',
  assetsDir: 'assets',
  productionSourceMap: false,
  configureWebpack: {
    performance: { hints: false },
    plugins: process.env.NODE_ENV === 'production' ? [
      new CompressionWebpackPlugin({
        algorithm: 'gzip',
        test: /\.(js|css|html|svg|json)$/,
        threshold: 10240,
        minRatio: 0.8,
      }),
    ] : [],
  },
  devServer: {
    compress: true,
  },
})
