# IconsHub OAuth Worker 部署说明

IconsHub 的站内后台 `/admin/` 照搬了 [Gallery](https://github.com/gw124/Gallery) 的登录与保存方案：由一个很小的 Cloudflare Worker 用服务端 Secret 完成 GitHub OAuth 换票、管理员白名单校验和令牌续期。Worker **不保存配置或图标，也不持有仓库写入 token**；登录成功后由管理员浏览器用自己的 GitHub token 调用 Git Data API，把图标（`public/icon/<分类>/<文件>`）或 `config.yml` 的改动提交到代码分支，随后自动触发原有 `build.yml` 构建并部署到 `Web` 分支。上传/删除图标不需要改动或重新部署 Worker。

> 请为 IconsHub **单独创建**一个 GitHub OAuth App，不要复用 Gallery / HomePage 的 Client ID 与 Secret（它们的回调地址与 scope 不同）。

## 1. 创建 GitHub OAuth App

GitHub → `Settings → Developer settings → OAuth Apps → New OAuth App`：

| 字段 | 填写 |
| --- | --- |
| Application name | `IconsHub Admin`（任意） |
| Homepage URL | `https://icons.gw124.com/` |
| Authorization callback URL | `https://icons.gw124.com/admin/` |

回调地址必须与后台构建配置 `ICONSHUB_ADMIN_REDIRECT_URI` 完全一致，尾斜杠不能少。创建后记下 **Client ID**，生成 **Client secret**；Secret 只配置到 Cloudflare，不要写进任何仓库文件、GitHub Actions Variable 或聊天记录。

本地预览若要启用登录，可以使用单独的本地 OAuth App（回调 `http://localhost:8080/admin/`）或直接在本地不启用后台登录。

## 2. 部署 Worker

需要 Cloudflare 账号与 Wrangler 登录（`npx wrangler login`）。在本目录执行：

```bash
cd cloudflare-worker/iconshub-oauth
npx wrangler deploy
npx wrangler secret put GITHUB_CLIENT_SECRET --name iconshub-oauth
```

在 Cloudflare Dashboard → Workers & Pages → `iconshub-oauth` → Settings → Variables and Secrets 配置普通变量：

| 变量 | 示例 | 说明 |
| --- | --- | --- |
| `GITHUB_CLIENT_ID` | `Ov23...` | IconsHub OAuth App 的 Client ID，公开值 |
| `GITHUB_CLIENT_SECRET` | —— | **Secret**，与 Client ID 配对，仅存在于 Cloudflare |
| `ALLOWED_ORIGINS` | `https://icons.gw124.com,http://localhost:8080` | 精确 Origin：带协议和端口、不带路径、不带结尾 `/` |
| `ADMIN_USERS` | `GWen124` | 允许登录后台的 GitHub 用户名，逗号分隔；真正的权限校验在 Worker |

部署后访问 `https://iconshub-oauth.<你的子域>.workers.dev/health` 应返回 `{"status":"ok"}`。`/health` 只表示 Worker 在运行，不检查 Secret。Worker 不需要 KV、D1、Durable Objects。

本地开发可执行 `npx wrangler dev`，用 `--var` 或 `.dev.vars` 提供本地测试凭据；`.dev.vars` 不要提交。

## 3. 配置 IconsHub 构建变量（GitHub Actions Variables）

在仓库 **Settings → Secrets and variables → Actions → Variables** 新建以下**公开**变量（不是 Secrets）：

| Variable | 值 | 说明 |
| --- | --- | --- |
| `ICONSHUB_ADMIN_CLIENT_ID` | OAuth App 的 Client ID | 留空且没有 Worker URL 时，后台显示“尚未完成配置”，前台仍正常 |
| `ICONSHUB_ADMIN_WORKER_URL` | 例如 `https://iconshub-oauth.<子域>.workers.dev` | 不带结尾 `/` |
| `ICONSHUB_ADMIN_REDIRECT_URI` | `https://icons.gw124.com/admin/` | 必须与 OAuth App 回调完全一致 |
| `ICONSHUB_ADMIN_USERS` | `GWen124` | 前端显示/二次核对用，应与 Worker `ADMIN_USERS` 一致 |
| `ICONSHUB_CONTENT_BRANCH` | `main`（可省略） | 后台把图标与 `config.yml` 提交到哪个分支；默认 `main`，提交后触发该分支的构建 |

构建时 `scripts/build-admin.mjs` 只把上述**公开值**写入 `dist/admin/config.js`；`GITHUB_CLIENT_SECRET` 永远不会进入构建产物。前台 `src/generated/site-config.json` 只包含“是否显示 Login / OAuth 是否就绪”等布尔值。Fork 的用户若要使用自己的后台，需在自己的仓库配置 Variables、自己的 OAuth App 与 Worker，并修改 `config.yml` 的 `deployment.domain` 与 `CNAME`。

## 4. 站内后台怎么用

1. 打开 `https://icons.gw124.com/admin/`（或登录后点击 Footer 第二行的 **Settings**）；首次会跳到 GitHub 授权页同意 `public_repo read:user`，随后自动回到 `/admin/`。未登录时访问 `/admin/` 会自动发起授权，不再显示独立登录页。
2. **上传图标**（默认首页签）：在“上传到分类”选择已有分类或“＋ 新建分类…”。新建时先填“新分类名称（显示标题）”，例如 `xxxxx - 新分类`，下方“GitHub 文件夹名 / 链接路径”会自动提取为 `xxxxx`（可手动修改）；也可在“分类管理”提前登记空分类。点击虚线上传区域选择文件或直接把图标拖进来；队列会显示格式、文件名与大小，可点 ✕ 移除。支持 PNG / JPG / JPEG / SVG / WebP / ICO，单文件 ≤ 20MB，单批最多 20 个、合计 ≤ 100MB；同名自动追加 `-2`、`-3`，不会覆盖已有文件。点击 **上传并发布** 后，后台把原文件作为 blob 提交到 `public/icon/<分类>/`，工作流自动运行 `scan-icons` 更新 `db.json`、构建并发布。发布副本中的大图会在构建时压缩，仓库保留原图。
3. **图标管理**：按分类查看现有图标及大小，可逐项勾选或“全选全部图标”，再点击 **删除所选图标** 并确认；删除会在一个 Git 提交里移除所选路径并自动重新发布，之后仍可从 Git 历史恢复。
4. **分类管理**：新增分类（填写分类文件夹名与可选显示标题）、编辑现有分类的显示标题、拖动或 ↑/↓ 手动排序、为分类开启“隐藏 · 仅登录后可见”、删除空分类。修改先保存在草稿，点击底部“保存分类并发布”写入 `category-titles.json` / `category-visibility.json`；新空分类会立即出现在上传分类下拉框中，上传图标并自动发布后前台按新顺序与标题显示。隐藏分类仅对前台界面隐藏：未登录及未通过 GitHub 管理员验证的访客看不到标题、图标、数量和筛选选项；仓库与静态资源仍然公开，不能当作真正的访问控制。
5. **站点设置 / 字体 / 页脚**：可修改标题、描述、网页标签图标（favicon）链接、页脚名称/链接、版权起始年份、默认复制线路与 CDN 基地址；四区域在线字体（即时预览）；页脚第二行公开社交链接（显示/隐藏、上移/下移、删除、新增最多 50 个、224 个 xicon 图标选择与中英文别名搜索）。点击底部 **保存设置并发布** 会把修改合并回 `config.yml`（保留 `deployment` 等未编辑字段）并提交。
6. 每次提交后，上传/发布状态卡片与顶部提示会依次显示“已提交 → 排队 → 构建并部署中 → 已发布上线”（失败时给出运行编号）。
7. 前台 Footer 第二行与 Gallery 一致：未登录显示 `Login`，登录后切换为 `Settings` 与 `Exit`；点击 `Exit` 确认后清除本机凭据。

## 5. 权限、安全与边界

- 登录申请 scope 为 `public_repo read:user`。`public_repo` 允许该管理员 token 读写其账号下**所有公开仓库**，并不只限 IconsHub；请只在可信设备使用这个后台，不要在页面引入第三方脚本。退出会清除本地令牌。
- Token 与 Gallery 相同的模式保存在管理员浏览器的 `localStorage`（键 `iconshub_admin_github_auth_v1`），由浏览器直接调用 GitHub。Worker 只持有 OAuth App Secret，看不到提交内容。
- 管理员白名单在 Worker 的 `ADMIN_USERS`；前端 `ICONSHUB_ADMIN_USERS` 只用于显示与二次核对。非白名单账号登录会被 Worker 403 拒绝。
- 后台只会写入三类路径：`config.yml`、新增 `public/icon/<分类>/<清理后的文件名>`、删除文件树中已存在的受支持图标。GitHub 的仓库权限仍由 token、分支保护与 ruleset 决定；若 `main` 被保护为禁止直接推送，保存/上传会收到 GitHub 的 403/422 错误并显示在页面。**这是单管理员方案**：没有注册、多用户或审核流；请在可信设备上使用。
- 上传配额是前端保护值（单文件 20MB、单批 20 个 / 100MB），不是 GitHub 的硬限制；Git 历史会永久保留二进制对象，请勿把超大原图当网盘使用。若要在上传时重新编码或拦截不可信内容，需要另行增加服务端处理，当前后台只信任白名单里的管理员。
- `config.yml` 与仓库内容都是公开的，不要写入任何密钥；`GITHUB_CLIENT_SECRET` 只保存在 Cloudflare Worker Secret 中。
