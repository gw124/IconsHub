# syntax=docker/dockerfile:1

# ---------- 构建阶段：安装依赖、校验、测试并生成静态站点 ----------
FROM node:22-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

# 后台 OAuth 公开配置在构建期写入 dist/admin/config.js；本地 Docker 版不使用它，仅保留给可能的源码调试。
ARG ICONSHUB_ADMIN_CLIENT_ID=""
ARG ICONSHUB_ADMIN_WORKER_URL=""
ARG ICONSHUB_ADMIN_REDIRECT_URI=""
ARG ICONSHUB_ADMIN_USERS="GWen124"
ARG ICONSHUB_CONTENT_BRANCH="main"
ARG GITHUB_REPOSITORY="gw124/IconsHub"

# Docker 本地版固定：localMode=true（本地 /admin/ 与 /api/local/，无 GitHub OAuth）、只允许直连、不隐藏任何内置图标。
ARG ICONSHUB_LOCAL_MODE="true"
ARG ICONSHUB_DISABLE_CDN="true"

# npm run build 会扫描内置云端图标、生成运行配置、构建前台与静态后台，并优化 dist 中的图片副本。
RUN ICONSHUB_LOCAL_MODE="$ICONSHUB_LOCAL_MODE" ICONSHUB_DISABLE_CDN="$ICONSHUB_DISABLE_CDN" npm run config:validate \
 && npm test \
 && ICONSHUB_LOCAL_MODE="$ICONSHUB_LOCAL_MODE" ICONSHUB_DISABLE_CDN="$ICONSHUB_DISABLE_CDN" npm run build

# ---------- 运行阶段：Node 轻量本地服务，只用内置模块；图标持久化在 /data ----------
FROM node:22-alpine AS runtime
LABEL org.opencontainers.image.title="IconsHub Local (Docker)" \
      org.opencontainers.image.description="Self-contained local icon library: bundled cloud icons seeded into a persistent data directory, local uploads and strictly local direct URLs"
LABEL org.opencontainers.image.source="https://github.com/gw124/IconsHub"

RUN apk add --no-cache su-exec
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    ICONSHUB_DATA_DIR=/data

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/admin/lib ./admin/lib
COPY --from=builder /app/scripts/scan-icons.js ./scripts/scan-icons.js
COPY --from=builder /app/server ./server
COPY --from=builder /app/local-admin ./local-admin
# 云端仓库的全部图标作为基础种子打进镜像；首次启动由 server/local-server.mjs 复制到 /data/icons（已有文件不覆盖）
COPY --from=builder /app/public/icon ./seed/icons
COPY --from=builder /app/category-titles.json ./seed/category-titles.json
COPY docker/entrypoint.sh /app/docker/entrypoint.sh
RUN chmod +x /app/docker/entrypoint.sh && mkdir -p /data/icons && chown -R node:node /data /app/seed

VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
ENTRYPOINT ["/app/docker/entrypoint.sh"]
CMD ["node", "server/local-server.mjs"]
