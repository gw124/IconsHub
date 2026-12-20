# IconsHub OAuth Worker 部署说明

IconsHub 的站内后台 `/admin/` 照搬了 [Gallery](https://github.com/gw124/Gallery) 的登录与保存方案：由一个很小的 Cloudflare Worker 用服务端 Secret 完成 GitHub OAuth 换票、管理员白名单校验和令牌续期。Worker **不保存配置，也不持有仓库写入 token**；登录成功后由管理员浏览器用自己的 GitHub token 调用 Git Data API，把 `config.yml` 提交到代码分支，随后自动触发原有 `build.yml` 构建并部署到 `Web` 分支。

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
| `ICONSHUB_CONTENT_BRANCH` | `main`（可省略） | 后台把 `config.yml` 提交到哪个分支；默认 `main`，提交后触发该分支的构建 |

构建时 `scripts/build-admin.mjs` 只把上述**公开值**写入 `dist/admin/config.js`；`GITHUB_CLIENT_SECRET` 永远不会进入构建产物。前台 `src/generated/site-config.json` 只包含“是否显示 Login / OAuth 是否就绪”等布尔值。Fork 的用户若要使用自己的后台，需在自己的仓库配置 Variables、自己的 OAuth App 与 Worker，并修改 `config.yml` 的 `deployment.domain` 与 `CNAME`。

## 4. 站内后台怎么用

1. 打开 `https://icons.gw124.com/admin/`（或登录后点击 Footer 第二行的 **Settings**）；首次会跳到 GitHub 授权页同意 `public_repo read:user`，随后自动回到 `/admin/`。未登录时访问 `/admin/` 会自动发起授权，不再显示独立登录页。
2. 登录后可以修改三个分区：**站点设置**（标题、描述、页脚名称/链接、版权起始年份、默认复制线路与 CDN 基地址）、**字体**（标题/图标卡片/正文/页脚四区域在线字体，带即时预览）、**页脚**（第二行公开社交链接：显示/隐藏、上移/下移、删除、新增最多 50 个、224 个 xicon 图标选择与中英文别名搜索）。
3. 点击底部 **保存设置并发布**：后台把修改合并回 `config.yml`（保留 `deployment` 等未编辑字段），用一个 Git 提交写入内容分支；页面会显示“已提交 → 排队/构建中 → 已上线”的状态。
4. 前台 Footer 第二行与 Gallery 一致：未登录显示 `Login`，登录后切换为 `Settings` 与 `Exit`；点击 `Exit` 确认后清除本机凭据。

## 5. 权限、安全与边界

- 登录申请 scope 为 `public_repo read:user`。`public_repo` 允许该管理员 token 读写其账号下**所有公开仓库**，并不只限 IconsHub；请只在可信设备使用这个后台，不要在页面引入第三方脚本。退出会清除本地令牌。
- Token 与 Gallery 相同的模式保存在管理员浏览器的 `localStorage`（键 `iconshub_admin_github_auth_v1`），由浏览器直接调用 GitHub。Worker 只持有 OAuth App Secret，看不到提交内容。
- 管理员白名单在 Worker 的 `ADMIN_USERS`；前端 `ICONSHUB_ADMIN_USERS` 只用于显示与二次核对。非白名单账号登录会被 Worker 403 拒绝。
- 后台只需要写入 `config.yml` 一个文件；GitHub 的仓库权限仍由 token 与分支保护决定。**这是单管理员方案**：没有注册、多用户或审核流；请在可信设备上使用。
- 后台不管理图标文件本身：新增/删除图标仍然直接在 `public/icon/<分类>/` 提交文件，`build.yml` 会自动运行 `scan-icons` 更新 `public/db.json` 并重新发布。`config.yml` 是公开配置，不要写入任何密钥。
