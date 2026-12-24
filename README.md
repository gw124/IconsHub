# IconsHub

简洁的在线图标库：浏览、搜索图标，点击即可复制 **直连** 或 **CDN** 链接，方便 NAS 仪表板、导航页等场景直接引用。

## 特性

- **简洁的界面**：中性配色、吸顶搜索栏、分类筛选、数字友好的名称排序、原生懒加载与失败占位；桌面 / 平板 / 手机自适应，支持键盘操作与 `prefers-reduced-motion`。
- **线路开关**：首页工具栏将「线路」作为分段控件内的引导标签，与线路按钮共用同一外框、字体和高度。Pages 版提供 **直连 / CDN / GitHub** 三种复制线路：直连基于当前浏览器访问本站的地址解析（兼容 `user.github.io/IconsHub/` 子路径），换域名后在新域名打开并重新点击图标，新复制的直连链接自动使用新域名，之前已复制保存的旧链接不会自行改写；CDN 使用 jsDelivr 加速地址（默认读取优化后的发布分支 `Web`）；GitHub 使用 `https://raw.githubusercontent.com/<owner>/<repo>/<main>/public/icon/<分类>/<文件名>` 原始文件直链。CDN 与 GitHub Raw 有各自独立的启用开关，可单独隐藏，直连始终保留；访客选择保存在浏览器本地，刷新后保持。
- **白天 / 黑夜 / 自动主题**：首页工具栏图标组依次为 `⚙ 设置（仅登录可见）→ ↻ 刷新缓存（所有访客可用）→ ☀/◐/☾ 主题 → 线路分段`，图标按钮统一 34px 点击区、20px 图标、相邻间距 2px。主题三种模式共用一个按钮循环切换：`自动 → 白天 → 黑夜 → 自动`；自动模式实时跟随系统 `prefers-color-scheme`，也可手动锁定白天或黑夜，选择保存在浏览器 `localStorage` 的 `iconshub_theme_preference_v1`。首屏加载前即应用主题避免闪烁，切换时同步更新 `theme-color`、滚动条配色、页脚与图标卡片文字对比度；桌面与手机均可使用。
- **图标缓存与同名替换**：Service Worker（缓存版本 `v3`）对同源图标改为网络优先并使用 `cache: no-cache` 做 ETag 条件校验：在线时删除后同名重传的新文件会立即显示并刷新离线缓存，只有离线或网络失败时才回退已缓存的图标，无缓存时使用占位图。升级时会清理旧版 `iconshub-*-v2` 缓存。首页工具栏提供单个 **↻ 刷新缓存** 图标：点击后清理本站 `iconshub-*` Cache Storage、请求 Service Worker 更新、以 `cache: reload` 强制重新读取 `db.json` 与全部图标后重载页面，并显示旋转状态；离线时提示且不清空现有离线缓存。后台 **图标管理** 右上角也有独立的 **「刷新内容」** 按钮，重新读取仓库并尽力清理本站浏览器缓存，与上传页顶部同名按钮共用逻辑。已复制给外部 NAS / 面板的 CDN、Raw 或直连 URL 仍由对应服务与客户端 HTTP 缓存控制，替换同名文件后若外部仍显示旧版，可改用新文件名、加 `?v=2` 或等待缓存过期。
- **工具栏快捷设置入口**：在分类筛选框右侧竖线后仅显示一个齿轮图标（无文字），点击直接打开后台站点设置（`admin/#site`）。GitHub Pages 版只跟随本地登录态（与页脚 Settings 一致）：未登录不渲染，已登录后始终保持显示，不等待 GitHub `/user` 管理员校验，因此不会因接口限流、超时、离线或页面重新可见时的异步复验而闪烁消失。隐藏分类仍采用更严格的 GitHub `/user` + 管理员白名单校验，与齿轮入口相互独立。Docker 本地版无登录概念，始终显示该入口。
- **图标库更新提醒**：页面可见时每 60 秒静默比对一次 `db.json` 目录指纹（切回标签页也会立即检查）。后台新增 / 移除图标并完成部署后，工具栏“线路”文字前会出现“新增 N 个图标 · 点击刷新”“移除 N 个图标 · 点击刷新”或“图标库有更新 · 点击刷新”的提示；只提醒、不自动刷新打断操作，点击后原地替换列表并保留当前搜索与分类，不重载整页。
- **Gallery 同款两行式 Footer**：第一行版权 / 站点名 / Powered by Wen；第二行可配置的社交图标链接，以及随登录状态切换的 `Login` / `Settings` / `Exit`。
- **Gallery 同款站内后台 `/admin/`**：GitHub OAuth 登录后可在线上传图标（拖拽 / 多选、分类管理新建分类、同批可按文件分分类上传、同名自动追加序号）、按分类查看并逐项重命名或批量删除现有图标，以及修改站点设置、四区域在线字体、页脚社交链接；所有改动一次提交到 GitHub 并自动触发构建发布，支持发布状态反馈与非法输入整体拒绝。
- **轻量构建**：构建期把 `config.yml` 转成前台运行配置，浏览器不再解析 YAML；构建期图片优化只改发布副本，主仓原图保持不变。
- **自动化**：push `main` → 校验配置与单元测试 → 扫描图标更新 `public/db.json` → 构建 → 部署到 `Web` 分支；同一更新也会构建 `linux/amd64`、`linux/arm64` 多架构镜像并发布到 GHCR。

## 快速开始

需要 Node.js ≥ 18.17（推荐 20 / 22）。

```bash
npm install
npm run dev        # 本地开发：http://localhost:8080
npm run build      # 生成 dist/（含静态后台 dist/admin/）
npm run config:validate
npm test
```

`npm run dev` / `npm run build` 会先运行 `scan-icons` 和 `build:config`，因此 `src/generated/site-config.json` 总与当前 `config.yml`、`category-titles.json`、`category-visibility.json`、`assets/icons/footer-icons.json` 保持一致（该生成目录已加入 `.gitignore`）。

| 脚本 | 作用 |
| --- | --- |
| `npm run dev` | 扫描图标 → 生成运行配置 → 启动 Vue CLI 开发服务器 |
| `npm run build` | 扫描图标 → 生成运行配置 → 构建前台 → 生成 `dist/admin/` → 优化 `dist/icon/` 发布副本 |
| `npm run scan-icons` | 扫描 `public/icon/<分类>/` 重新生成 `public/db.json` |
| `npm run build:config` | 仅重新生成前台运行配置 |
| `npm run build:admin` | 仅把 `admin/` 复制到 `dist/admin/` 并注入公开配置、内容指纹 |
| `npm run optimize-images` | 仅优化已构建的 `dist/icon/` 位图（不影响主仓原图） |
| `npm run config:validate` | 校验 `config.yml` / 分类标题 / 分类隐藏名单 / 页脚图标库 |
| `npm test` | 运行 `node:test` 单元测试（无需浏览器） |

## Docker 部署（本地版）

每次推送 `main`（包括 Pages 后台上传图标、分类或设置产生的提交），`Publish Docker Image` 工作流都会重新构建并推送多架构镜像；推送 `v*` 标签时额外发布语义化版本标签。Docker 镜像是**独立本地版**：自带全部云端基础图标，运行时只读取本地数据卷和本地服务，不调用 GitHub API 或 jsDelivr 获取图标，也不需要 GitHub 登录。

```bash
# 直接拉取运行：把宿主机当前目录的 iconshub-data 作为本地图标目录
docker run -d --name iconshub --restart unless-stopped \
  -p 8080:8080 \
  -v "$(pwd)/iconshub-data:/data" \
  ghcr.io/gw124/iconshub:latest

# 或使用仓库内的 docker-compose.yml（默认挂载 ./data:/data）
docker compose up -d
docker compose pull && docker compose up -d   # 镜像更新后重启，本地数据保留

# 自定义宿主机端口 / 本地目录 / 可选管理令牌
ICONSHUB_PORT=18080 ICONSHUB_DATA_PATH=/volume1/docker/iconshub/data docker compose up -d
ICONSHUB_LOCAL_ADMIN_TOKEN=change-me docker compose up -d
```

- **内置云端图标种子**：镜像构建时把仓库 `public/icon/` 的全部图标（含仅登录可见分类里的图标）和 `category-titles.json` 打进 `/app/seed`。容器第一次启动会把它们复制到本地数据目录 `/data/icons` 与 `/data/category-titles.json`，随后首页统计、搜索、分类筛选、图标预览和复制出的直连地址全部来自本地 `/data`，默认如 `http://NAS_IP:8080/icon/Common/115.png`。初始约 189 个图标、5 个分类（以镜像构建时的云端仓库为准）。
- **本地新增/删除图标**：访问 `http://NAS_IP:8080/admin/`（或首页页脚 `Settings`）打开「IconsHub Local」本地后台，无需 GitHub 登录。可多选/拖拽上传 PNG / JPG / JPEG / SVG / WebP / ICO（单个 ≤ 20MB、单批最多 20 个且合计 ≤ 100MB），同名自动追加 `-2`、`-3`；也可逐项重命名或删除本地图标。**新增本地分类**位于右侧「本地图标库」上方：只需填写显示名称（自动取 ` - ` 前部分作文件夹名，也可手改）或文件夹名，创建的是空分类，不上传文件；随后到左侧上传。上传区的分类下拉框与每个文件行的分类下拉框都只列出已有分类，不提供“新建分类”。上方“上传到分类”仅决定之后新加入队列文件的默认分类，切换它不会改动已在队列里的文件；每个文件行可独立选择分类，同一批可分别保存到多个已有本地分类，一次请求原子写入；保存成功后队列清空并保留本次文件数量及每个分类的文件数供核对。文件直接写入 `/data/icons/<分类>/<文件>`，新分类标题写入 `/data/category-titles.json`，`/db.json` 与 `/icon/*` 立即反映变化，已有首页会通过更新提醒提示点击刷新。删除只影响本地卷，不会改云端仓库。
- **数据持久化与升级**：`/data` 是数据卷，重建/升级容器不会丢失本地新增的图标、标题或已删除状态。每次新镜像启动会对比内置种子清单：只增量复制新版本新增的云端基础图标，不覆盖本地已有文件、不复活用户删过的种子。若想彻底重置为镜像默认种子，停止容器后删除宿主机数据目录（Compose 默认 `./data`）再启动。
- **只允许本地直连**：Docker 构建固定启用 `ICONSHUB_LOCAL_MODE=true` 与 `ICONSHUB_DISABLE_CDN=true`，运行配置为 `localMode:true`、`cdn.enabled:false`、`cdn.baseUrl:''`，首页只显示「仅直连」，不存在 CDN 切换；Docker 本地版的设置独立于 Pages，云端 `config.yml` 的 CDN 开关只影响 Pages 前台。图片、JS/CSS、`db.json` 均由容器内 Node 本地服务提供（Google Fonts 等在线字体仍由浏览器按 `config.yml` 加载）。
- **本地管理令牌（可选）**：默认信任能访问后台的本地网络用户。设置 `ICONSHUB_LOCAL_ADMIN_TOKEN` 后，`POST/DELETE /api/local/icons` 需要请求头 `x-iconshub-local-admin-token`；本地后台会显示令牌输入框（仅保存在当前标签页 `sessionStorage`）。建议把管理端口只开给可信局域网或反向代理加认证。
- **镜像与发布**：`ghcr.io/gw124/iconshub` 支持 `linux/amd64` 与 `linux/arm64`。`main` 分支发布 `latest`、`main`、`sha-<短提交>`；`git tag v1.2.3 && git push origin v1.2.3` 额外发布 `v1.2.3`、`1.2.3`、`1.2` 与 `sha-` 标签，也可在 Actions 手动触发。CI 仅使用临时 `GITHUB_TOKEN`（`contents: read`、`packages: write`），镜像不包含任何 GitHub Token / OAuth Secret。
- **构建与运行时**：多阶段构建在 Node 22 中执行配置校验、单元测试和生产构建；运行镜像基于 `node:22-alpine`，只包含静态产物、`server/local-server.mjs`、本地管理页与内置种子。入口脚本先修正 `/data` 归属再降权为 `node` 用户；Compose 使用只读根文件系统、`/tmp` tmpfs、独立 `/data` 数据卷与 `no-new-privileges`。Node 服务实时扫描本地图标目录，提供 `/db.json`、`/icon/*`、`/api/local/*`、`/admin/`、SPA 静态资源、gzip 与安全响应头。
- **自动验收**：推送工作流后用 Compose 等价的只读参数实际启动 amd64 镜像，验证 `/healthz`、首页、本地后台、`favicon.ico`、`db.json`、缓存/安全头、缺失图片 404；随后调用本地 API 新增一张测试图标，确认文件写入 `/data/icons`、标题登记、`db.json` 和直连图片立即可用，再删除并确认只影响本地卷。

## 配置：`config.yml`

`config.yml` 是唯一配置源。`deployment`（部署分支与域名）建议手工维护，其余展示设置（包括复制线路与 CDN 地址）可在 `/admin/` 修改。

```yaml
site:
  title: "Icons Hub"                 # 首页标题、浏览器标签页标题
  description: "..."                 # 首页描述 / meta description
  favicon: ""                        # 可选：浏览器标签页 / 书签图标链接；留空使用站点自带 favicon.ico
deployment:
  branch: "Web"                      # GitHub Pages 发布分支，也是默认 CDN 路径里的分支
  domain: "icons.gw124.com"          # 自定义域名（CNAME）
copyright:
  startDate: "2025-01-01"            # 起始日期（后台按“起始年份”编辑）；留空从今年开始
  autoRange: true                    # true：2025-2026；false：只显示起始年份
footer:
  websiteText: "ICONS.GW124.COM"     # 页脚第一行站点名称
  websiteUrl: "https://github.com/GWen124/IconsHub"
footer-social:                        # 页脚第二行（与 Gallery 的 footer-social 结构完全一致）
  secondLineEnabled: true
  links:
    - { name: "Github", url: "https://github.com/GWen124", icon: "Github", enabled: true }
    # name / url / icon / enabled，最多 50 项；icon 取值见 assets/icons/footer-icons.json
cdn:
  enabled: true                      # 可选，默认 true；false = 关闭 CDN 选项（仍可直连 / GitHub Raw；Docker 本地版固定仅直连）
  defaultMode: "cdn"                 # 访客首次访问默认线路：cdn / direct / github；对应线路被关闭时回退 direct
githubRaw:
  enabled: true                      # 可选，默认 true；false = 隐藏 GitHub Raw 选项且不输出 Raw 地址（Docker 固定禁用）
  baseUrl: ""                        # 留空自动生成（见下）；填写时末尾不要带 /；CDN 关闭时运行配置不输出此地址
# fonts:                             # 可选；省略时四区域默认「Inter + 系统默认中文字体」
#   header: { fontA: "", fontB: "Inter" }   # fontA 中文/主字体，fontB 英文/数字字体（排在最前）
#   cards:  { fontA: "", fontB: "Inter" }
#   global: { fontA: "", fontB: "Inter" }
#   footer: { fontA: "", fontB: "Inter" }
```

- **GitHub Raw 自动地址**：`https://raw.githubusercontent.com/<owner>/<repo>/<contentBranch>/public/icon`，仓库坐标与 CDN 使用同一套解析规则，内容分支取 `ICONSHUB_CONTENT_BRANCH`（默认 `main`），指向管理员上传的原始图标文件，不经过 jsDelivr 或 Pages 压缩。Raw 仅适用于公开仓库；换站点自定义域名不影响该地址。后台「启用 GitHub Raw 线路」可独立关闭（`githubRaw.enabled: false`）：关闭后隐藏 GitHub 按钮、不输出 Raw 地址，保存的 GitHub 偏好与默认 `github` 回退直连，CDN 与直连不受影响。Docker 本地版图标不在远端仓库，因此固定不启用 GitHub 选项。
- **CDN 自动地址**：`https://cdn.jsdelivr.net/gh/<owner>/<repo>@<deployment.branch>/icon`。仓库坐标优先取 `ICONSHUB_ADMIN_REPO`、其次 `GITHUB_REPOSITORY`、再其次 `package.json` 的 `repository`，最后回退 `gw124/IconsHub`。Fork 后无需改代码。
- **后台 CDN 基地址候选**：`站点设置 → 图标复制线路 → CDN 基地址` 下列出按**当前构建仓库**（`owner/repo`，来自 `ICONSHUB_ADMIN_REPO` / `GITHUB_REPOSITORY` / `package.json`）与当前 `config.yml` 的 `deployment.branch` 实时生成的候选基地址，不写死任何账号、仓库或分支；换仓库或换发布分支后自动跟随。提供 jsDelivr 默认节点、jsDelivr Fastly 备节点、GitHack（`rawcdn.githack.com`）、Statically（`cdn.statically.io`）与 GitHub Raw 发布分支直链；点击地址或「复制」复制完整基地址，「填入」直接写入输入框。GitHack / Statically 为第三方重定向加速，实测会回源 `raw.githubusercontent.com`，可用性取决于其服务状态；真正保存使用哪一条由管理员决定。
- **线路切换**：只影响点击图标时复制的地址；页面预览始终走当前站点直连，避免 CDN 不可达时整页图标无法显示。访客选择保存在 `localStorage` 的 `iconshub_copy_mode_v1`。
- **关闭 CDN 选项**：后台 **站点设置 → 图标复制线路** 的「启用 CDN 线路」开关可隐藏 CDN（也可在 `config.yml` 写 `cdn.enabled: false`）。关闭后运行配置为 `cdn.enabled: false`、`cdn.baseUrl: ''`；默认线路若为 `cdn` 则回退 `direct`，若为 `github` 则保留。Pages 版仍可使用直连与 GitHub Raw（前提是 GitHub Raw 自身开关已启用），之前保存的 CDN 偏好会回退直连；GitHub Raw 不依赖 CDN。Docker 本地版始终仅直连，不启用 GitHub Raw。重新启用 CDN 后选项恢复，可重新选择默认 CDN。
- **网页标签图标（favicon）**：`site.favicon` 可填 `https://` 图片直链（ICO / PNG / SVG 等）、协议相对 `//cdn.example.com/icon.png`（保存时规范化为 https），或 `./`、`/` 开头的站内路径；留空删除该字段并恢复站点自带 `favicon.ico`。后台保存时拒绝 `javascript:` / `data:` 等协议、账号密码、引号/尖括号/空格/反斜杠与越级 `..`；前台启动时更新 `<link rel="icon">`，相对路径基于当前站点地址解析。
- **字体**：`fontA` / `fontB` 支持预设名（Noto Sans SC、Orbitron、Inter、Roboto、JetBrains Mono、Montserrat、Poppins 等）、Google Fonts CSS、`.ttf/.otf/.woff/.woff2` 直链或已安装字体名。构建期生成 CSS 变量 `--font-header / --font-cards / --font-global / --font-footer`、去重后的 Google Fonts `<link>` 与 `@font-face`；非法值在后台保存时被拒绝，手工写错时构建安全回退默认字体。
- `public/` 不放 `config.yml` / `category-titles.json` 的副本，根目录文件是唯一配置源，构建时统一注入运行配置。

## 图标管理

```text
public/icon/
├── Common/                  # 分类文件夹名即分类键
├── Self-Hosted Services/
├── Virtual Private Network/
├── Personal Assets/
└── Uncategorized/
```

- 支持 `.png` / `.jpg` / `.jpeg` / `.svg` / `.webp` / `.ico`。当前分类与图标数量以 `public/db.json` 或后台统计为准（`db.json` 包含隐藏分类，前台按访客登录状态过滤）。
- 分类顺序与显示标题由根目录 `category-titles.json` 的有序键值控制（键=文件夹名，值=标题）；未登记的分类排在最后。可在后台 **分类管理** 中可视化新增、编辑标题、拖动/↑↓排序后保存，也可手工编辑该 JSON。空分类只登记在 `category-titles.json`，前台仅展示已有图标的分类。`public/db.json` 由 `scripts/scan-icons.js` 按该顺序自动生成并提交，不要手工编辑。
- **隐藏分类（仅登录可见）**由根目录 `category-visibility.json` 控制：`{ "hidden": ["分类文件夹名"] }`，由后台分类管理的隐藏开关维护并写入运行配置 `hiddenCategories`。未登录访客的首页分类、图标列表、数量统计、搜索、分类下拉框均排除隐藏分类，隐藏分类的增删也不会触发公开访客的更新提醒；管理员会话需通过 GitHub `/user` 验证 token 有效、返回 login 在白名单 `adminUsers` 中且与本地登录名一致，验证后才显示并带“仅登录可见”标记，退出或验证失败立即隐藏并清除对应筛选。**这只是前台界面隐藏，不是访问控制或加密**：仓库、`public/db.json`、构建产物与 `public/icon/...` 静态资源仍是公开的，知道分类名/直链或查看源码的人仍可访问；真正机密内容不要放进公开仓库或 Pages。
- 文件名允许中文、空格、`+`、`.`；复制链接时逐段 `encodeURIComponent`，例如 `Personal Assets/及時行樂Logo_A.png` → `Personal%20Assets/%E5%8F%8A...png`。个别历史文件名带重复扩展名（`Github-actions_B.png.png`），页面展示时去掉末尾图片扩展名，但复制的地址保留真实文件名。
- 同目录下同名不同扩展名（如 `Myicon.png` 与 `Myicon.svg`）都会保留，前端以完整相对路径作为 key。
- **发布期图片优化**：`npm run build` 的最后一步（`scripts/optimize-images.js`，依赖 `sharp`）只处理 `dist/icon/` 里超过 120KB 或最长边大于 1024 的 PNG/JPEG：最长边缩到 512（不放大）、PNG 调色板量化 + 最高压缩、JPEG 使用 mozjpeg，只有更小时才替换发布副本；SVG / ICO 不处理，仓库原图不改。当前 30 张图从约 46.6MB 降到约 1.7MB，`dist/icon` 约 7.7MB（主仓 `public/icon` 仍约 53MB）。需要全尺寸原图时直接从 `main` 的 `public/icon/` 获取。

## 站内后台 `/admin/`

后台照搬 [Gallery](https://github.com/gw124/Gallery) 的单管理员方案：GitHub OAuth App → Cloudflare Worker 换 token 并校验管理员白名单 → 浏览器持有管理员自己的 token 调用 GitHub Git Data API → 把 `config.yml` 或 `public/icon/<分类>/<图标>` 的改动提交到 `ICONSHUB_CONTENT_BRANCH`（默认 `main`）→ 原有 `build.yml` 自动重新构建并部署。

| 分区 | 功能 |
| --- | --- |
| 分类管理 | **新增分类**（分类文件夹名 + 可选显示标题）、**编辑显示标题**、**手动排序**（拖动点阵手柄或 ↑ / ↓）、**隐藏分类（仅登录可见）**、删除无图标的空分类、恢复已保存设置。修改先进入草稿，点击底部“保存分类并发布”统一写回：标题/顺序写 `category-titles.json`，隐藏开关写 `category-visibility.json`；只切换隐藏时仅提交隐藏名单，不会重写标题、`config.yml` 或 `public/db.json`。同时改了站点设置则一次提交相关文件。保存后新分类立即出现在“上传图标”的分类下拉框中（空分类计数为 0；下拉项显示与前台一致的完整显示标题，实际文件夹键仍作为 option value 用于仓库路径），上传图标并发布后前台按新顺序与标题展示。
| 上传图标 | 先到「分类管理」创建分类（包括显示标题与 GitHub 文件夹名），再回到上传页选择已有分类。上传区的分类下拉框与每个文件行的下拉框都**不再提供“新建分类”**，避免在队列中混入未确认的新分类草稿。点击选择 / 拖拽图标到上传队列，显示格式徽标、文件名、大小，以及每个文件独立的**上传分类下拉框**（显示与首页一致的分类标题）。上方“上传到分类”只设置**之后新加入队列的文件**所用分类，切换它不会改变已经在队列中的文件；每个文件行仍可单独改成其它已有分类，因此同一批可分别提交到不同分类（如 `Self-Hosted Services`、`Common`、`Virtual Private Network`），在同一个 Git 提交中原子发布到各自目录。支持同一批多个新文件同名自动 `-2/-3`；可逐个移除后点击“上传并发布”，成功后队列清空并保留本次实际上传的文件数量与各分类数量供核对。支持 PNG / JPG / JPEG / SVG / WebP / ICO，单文件 ≤ 20MB，单批最多 20 个且合计 ≤ 100MB。同名文件（大小写不敏感）自动追加 `-2`、`-3`，同批重名也依次编号，不覆盖已有图标。 |
| 站点设置 | 网站标题、网站描述、**网页标签图标（favicon）链接**、页脚名称 / 链接、版权起始年份、**启用/关闭 CDN 线路**与**启用/关闭 GitHub Raw 线路**（两个独立开关：分别隐藏 CDN / GitHub，直连始终保留；Docker 固定仅直连）、默认复制线路（CDN / 直连 / GitHub Raw，关闭的线路自动回退直连）、自定义 CDN 基地址 |
| 字体 | 网站主标题 / 图标卡片 / 全局正文 / 页脚四个区域：中文与英文数字字体预设、自定义字体名、Google Fonts CSS、字体文件直链，即时预览 |
| 页脚 | 第二行公开链接总开关、每项显示 / 隐藏、上移 / 下移、删除、新增（最多 50）、224 个 xicon 图标选择器（支持中文别名搜索） |
| 图标管理 | 按分类展开查看 `public/icon/` 中已有图标（分类标题使用与首页一致的完整显示名称，如 `Self-Hosted Services - 自建服务`；展开后可见文件名、格式、大小）。点击图标右侧「重命名」可原地修改文件名：只改名称主体、扩展名保持不变，原图标内容逐字节复制到新路径并在同一提交删除旧路径，不覆盖同分类已有文件（大小写不敏感）；保存后自动重新构建发布，旧链接改为新文件名。也可逐项勾选或跨分类全选批量删除，删除前二次确认，删除后自动刷新统计与分类列表。Docker 本地后台同样支持行内重命名。 |

提交与发布行为：

- **设置校验**：校验失败（如空标题、危险协议 `javascript:`、非法年份、CSS 注入字符）会在页面提示且**不调用任何写接口**；未修改任何设置时提示“设置没有变化”，不产生空提交。
- **上传图标**：下拉框按分类显示标题（如 `Self-Hosted Services - 自建服务（48）`），提交路径仍使用真实文件夹名。选择“＋ 新建分类…”时，“新分类名称（显示标题）”可填 `xxxxx - 新分类`，GitHub 文件夹名自动取第一个 ` - ` 之前的 `xxxxx`（名称内部的连字符如 `Self-Hosted` 不拆；可手动修改）；无分隔符时使用整个名称，留空则回退到文件夹名。新分类的图标与 `category-titles.json` 登记在同一次 Git 提交中原子发布，GitHub 实际目录仅 `public/icon/xxxxx/`，前台与下拉框显示完整 `xxxxx - 新分类`；单批 20 个图标 + 1 个分类登记文件也在提交上限内。若文件夹名已登记则直接复用，提供了不同标题会提示到“分类管理”修改；若已有图标文件夹但未登记标题则顺带登记。非法格式 / 空文件会在加入队列前被忽略并给出原因；读取文件、上传 blob、生成 tree / commit、快进更新分支全程显示进度。新分类名会清理路径分隔符、隐藏目录等，并按 Unicode 长度限制 80；文件名去掉浏览器附带的目录前缀、替换文件系统敏感字符、扩展名统一小写，保留中文、空格、`+`、点。上传只接受 `public/icon/<分类>/<文件>` 这一种仓库路径。新分类未登记到 `category-titles.json` 时仍会正常出现在前台（排在最后、标题使用文件夹名）。
- **删除图标**：在 Git tree 中把所选路径的 `sha` 置为 `null`，只允许删除当前文件树里真实存在的受支持图标；同时最多删除 20 个。删除会进入 Git 历史，之后仍可从旧提交恢复；分类下最后一个图标被删后该分类自动消失。
- 所有改动提交后页面轮询 GitHub Actions，与提交 SHA 精确匹配并显示 `已提交/等待构建 → 已排队 → 正在构建并部署 → 已发布上线`。YAML 写回保留 `deployment` 与未知字段；注释会被 YAML 序列化器移除属正常现象。发布成功 / 失败会同时更新“发布状态”卡片与顶部提示。
- 登录需要一次性配置 OAuth App、Worker 与仓库 Variables，完整步骤见 [cloudflare-worker/iconshub-oauth/README.md](cloudflare-worker/iconshub-oauth/README.md)。未配置时 `/admin/` 安全地显示“尚未完成配置”的提示，前台不显示 `Login`；只配置了 Client ID 或 Worker URL 之一时前台显示 `Login` 但指向 `/admin/` 的配置提示。
- 后台顶栏始终显示带房屋图标的 **返回首页** 按钮（`../`，兼容根路径与子路径部署），未登录的配置提示页也可一键回到图标库首页。
- Footer 登录态读取 `localStorage` 的 `iconshub_admin_github_auth_v1`：未登录显示 `Login`，登录后显示 `Settings` 与 `Exit`，跨标签页通过 `storage` 事件同步；`Exit` 确认后清除本地凭据（与 Gallery 相同的单管理员边界，不是多用户权限系统）。

构建期公开配置：`ICONSHUB_ADMIN_CLIENT_ID`、`ICONSHUB_ADMIN_WORKER_URL`、`ICONSHUB_ADMIN_REDIRECT_URI`、`ICONSHUB_ADMIN_USERS`、`ICONSHUB_CONTENT_BRANCH`。`dist/admin/config.js` 只含这些公开值；Client Secret / Token 永远不会进入构建产物或仓库。

## 自动部署

`.github/workflows/build.yml` 在 push `main` 或手动触发时：

1. `npm ci`（Node 22）
2. `npm run config:validate`、`npm test`
3. 读取 `config.yml` 的 `deployment.domain` / `deployment.branch`（手动触发的输入优先，且通过环境变量传递，避免拼进 shell）
4. `npm run scan-icons`，若 `public/db.json` 有变化则用 `github-actions[bot]` 自动提交 `[skip ci]`
5. `npm run build`
6. `peaceiris/actions-gh-pages@v4` 把 `dist/` 发布到 `Web` 分支并写入 `CNAME`

工作流声明 `permissions: contents: write`（自动提交与推送发布分支需要）。若仓库开启了分支保护或关闭了 Actions 写权限，需要在仓库设置中允许 `GITHUB_TOKEN` 写入。jsDelivr 的 `@Web` 链接在分支更新后有缓存延迟，直连地址则随 Pages 发布更新。

## 目录结构

```text
├── admin/                         # 静态管理后台源码（原生 ES Modules，无框架依赖）
│   ├── index.html / admin.css / admin.mjs
│   ├── lib/                       # github.mjs / icons.mjs（上传删除）/ categories.mjs（新增与排序）/ settings.mjs / footer-settings.mjs / font-settings.mjs
│   └── vendor/js-yaml.mjs         # 浏览器端 YAML 解析/序列化（MIT，仅 vendor 此文件）
├── assets/icons/footer-icons.json # 与 Gallery 同源的 224 个页脚图标（CC BY 4.0，来源见同目录 README）
├── cloudflare-worker/iconshub-oauth/ # GitHub OAuth Worker + 部署说明
├── Dockerfile / docker-compose.yml / docker/entrypoint.sh # Docker 本地版：镜像、数据卷、降权入口
├── server/local-server.mjs        # Docker 本地运行时：静态服务 + 本地图标扫描/上传/删除 API
├── local-admin/                   # Docker 专用的本地图标管理页（无需 GitHub 登录）
├── .github/workflows/             # build.yml（校验/Pages）+ docker.yml（GHCR 多架构发布）
├── public/                        # index.html、service-worker.js、db.json、icon/ 等静态资源
├── scripts/
│   ├── build-runtime-config.mjs   # config.yml → src/generated/site-config.json
│   ├── build-admin.mjs            # admin/ → dist/admin/ + config.js + 内容指纹
│   ├── lib/runtime-config.mjs     # 运行配置归一化纯函数（有测试）
│   ├── optimize-images.js         # 发布期图片优化
│   ├── scan-icons.js              # 图标目录 → public/db.json
│   └── validate-config.mjs        # 配置校验
├── src/
│   ├── views/index.vue            # 首页（简洁风格、搜索/筛选、直连/CDN 开关、两行式 Footer）
│   ├── utils/                     # iconUrl.ts / copyright.ts / clipboard.ts / fonts.ts / favicon.ts / catalogUpdate.ts
│   ├── styles/                    # base.css + footer.css（页脚样式照搬 Gallery）
│   └── types.ts / siteConfig.ts / main.ts
├── tests/                         # node:test：后台库、运行配置、优化器、Docker 本地服务持久化/上传/删除
├── config.yml / category-titles.json / category-visibility.json / package.json / vue.config.js
```

## License

代码以仓库内 [LICENSE](LICENSE)（MIT）为准。`assets/icons/footer-icons.json` 来自 `@vicons/fa`（CC BY 4.0），详见 [assets/icons/README.md](assets/icons/README.md)；`admin/vendor/js-yaml.mjs` 为 js-yaml 4.1.0（MIT），许可证见同目录 `js-yaml.LICENSE`。
