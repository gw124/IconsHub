const { defineConfig } = require('@vue/cli-service')
const CompressionWebpackPlugin = require('compression-webpack-plugin')

// Service Worker 由 public/service-worker.js 提供，并在 src/main.ts 中按相对路径注册；
// 图标资源沿用 Vue CLI 5 自带的资源模块。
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
