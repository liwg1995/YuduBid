#!/usr/bin/env bash
set -euo pipefail

# 两种架构的预编译模块都依赖 openEuler 22.03 缺少的 GLIBCXX_3.4.29。
# 仅在 Linux 测试运行器临时目录编译 Node-API 模块，不带入原有 prebuilds。
sqlite=node_modules/better-sqlite3
work=$(mktemp -d "$RUNNER_TEMP/sqlite.XXXXXX")
cp -R "$sqlite"/{binding.gyp,src,deps,lib} "$work/"
NODE_PATH="$PWD/node_modules" LDFLAGS="-static-libstdc++ -static-libgcc" \
  ./node_modules/.bin/node-gyp rebuild --directory "$work" --release \
  --nodedir="$(dirname "$(dirname "$(command -v node)")")" --jobs 2

native="$sqlite/prebuilds/linux-$(node -p process.arch).node"
install -m 755 "$work/build/Release/better_sqlite3.node" "$native"
readelf --version-info "$native"
if readelf -d "$native" | grep -F 'libstdc++.so'; then
  echo '::error::SQLite 模块仍然动态依赖系统 libstdc++'
  exit 1
fi
