# syntax=docker/dockerfile:1

# ---------- 构建阶段：安装依赖、校验、测试并生成静态站点 ----------
FROM node:22-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

# 后台 OAuth 公开配置在构建期写入 dist/admin/config.js。
# 默认值对应本仓库；Fork 或自建域名可在 docker build 时用 --build-arg 覆盖，或由工作流传入仓库 Variables。
ARG ICONSHUB_ADMIN_CLIENT_ID=""
ARG ICONSHUB_ADMIN_WORKER_URL=""
ARG ICONSHUB_ADMIN_REDIRECT_URI=""
ARG ICONSHUB_ADMIN_USERS="GWen124"
ARG ICONSHUB_CONTENT_BRANCH="main"
ARG GITHUB_REPOSITORY="gw124/IconsHub"

# npm run build 会扫描图标、生成运行配置、构建前台与后台，并优化 dist 中的图片副本。
RUN npm run config:validate && npm test && npm run build

# ---------- 运行阶段：仅包含 Nginx 与构建出的静态文件，默认非 root ----------
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
LABEL org.opencontainers.image.title="IconsHub" \
      org.opencontainers.image.description="Static icon library with direct/CDN links and a built-in GitHub admin"
LABEL org.opencontainers.image.source="https://github.com/gw124/IconsHub"

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
