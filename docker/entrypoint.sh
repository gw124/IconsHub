#!/bin/sh
# Docker 本地版入口：以 root 修正数据目录归属后，降权为 node 用户运行服务。
set -eu
DATA="${ICONSHUB_DATA_DIR:-/data}"
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA/icons"
  chown -R node:node "$DATA"
  exec su-exec node "$@"
fi
exec "$@"
