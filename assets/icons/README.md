# Footer 图标库

`footer-icons.json` 照搬自同作者的 [Gallery](https://github.com/gw124/Gallery) `assets/icons/footer-icons.json`，由 HomePage 项目内置的 224 个 xicon 图标生成：

- 图标来自 `@vicons/fa` 0.13.0（Font Awesome Free，许可证 CC BY 4.0）；仅包含图标 SVG 路径数据、`viewBox` 与中文搜索别名，不包含 Vue 运行时代码。
- `scripts/build-runtime-config.mjs` 读取同一份 JSON，在构建期把页脚当前可见链接用到的图标内联成 SVG 字符串写入运行配置；`scripts/build-admin.mjs` 把它复制为 `dist/admin/footer-icons.json`，供后台图标选择器在浏览器中搜索（支持中英文别名）。
- 管理后台只允许选择这里的图标名；若手工编辑 `config.yml` 写了未知名称，运行配置会安全回退到 `Link` 图标。图标数据是仓库内的受信任静态数据，不会把用户输入写入 SVG。
- 更新图标库时替换此 JSON 即可，无需改动后台或前台业务逻辑。
