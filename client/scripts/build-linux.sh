#!/usr/bin/env bash
set -euo pipefail

# 仅在目标架构的 Linux 上原生打包。测试与发布共用构建步骤，只区分附件名。
test "$(node -p process.platform)" = linux || { echo '请在 Linux 上打包' >&2; exit 1; }
arch=$(node -p process.arch)
case "$arch" in
  x64) deb_arch=amd64; rpm_arch=x86_64; unpacked=linux-unpacked ;;
  arm64) deb_arch=arm64; rpm_arch=aarch64; unpacked=linux-arm64-unpacked ;;
  *) echo "不支持 Linux $arch" >&2; exit 1 ;;
esac
case "${1:-}" in
  '') output=release ;;
  --test) output=release/linux-test ;;
  *) echo "未知打包选项 $1" >&2; exit 1 ;;
esac

# openEuler 22.03 缺少预编译模块依赖的 GLIBCXX_3.4.29。只在临时目录内编译，
# 避开原有 prebuilds，打包后（包括失败时）恢复 npm 安装的原始模块。
sqlite=node_modules/better-sqlite3
native="$sqlite/prebuilds/linux-$arch.node"
original="$PWD/$native"
work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/yudubid-sqlite.XXXXXX")
cleanup() {
  if [[ -f "$work/original.node" ]]; then mv -f "$work/original.node" "$original"; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
cp -R "$sqlite"/{binding.gyp,src,deps,lib} "$work/"
NODE_PATH="$PWD/node_modules" LDFLAGS="-static-libstdc++ -static-libgcc" \
  ./node_modules/.bin/node-gyp rebuild --directory "$work" --release \
  --nodedir="$(dirname "$(dirname "$(command -v node)")")" --jobs 2
mv "$native" "$work/original.node"
install -m 755 "$work/build/Release/better_sqlite3.node" "$native"
readelf --version-info "$native"
if readelf -d "$native" | grep -F 'libstdc++.so'; then
  echo '::error::SQLite 模块仍然动态依赖系统 libstdc++'
  exit 1
fi

npm run verify:asset-packaging
xvfb-run -a npm run smoke:electron-native
npm run build:blind-helper -- "linux-$arch"
npm run build
# build.deb.fpm 补齐 Chromium 动态加载的 X11/XCB，build.rpm.fpm 使用 openEuler 接受的 SHA-256。
./node_modules/.bin/electron-builder --linux deb rpm "--$arch" --publish never \
  -c.extraMetadata.desktopName=yudubid.desktop \
  -c.directories.output="$output"

cmp "$native" "$output/$unpacked/resources/app.asar.unpacked/$native"
version=$(node -p 'require("./package.json").version')
cd "$output"
deb="YuDuBid-$version-linux-$deb_arch.deb"
rpm="YuDuBid-$version-linux-$rpm_arch.rpm"
test "$(dpkg-deb -f "$deb" Architecture)" = "$deb_arch"
test "$(rpm -qp --qf '%{ARCH}' "$rpm")" = "$rpm_arch"
test "$(dpkg-deb -f "$deb" Package)" = yudubid-client
test "$(rpm -qp --qf '%{NAME}' "$rpm")" = yudubid-client
test "$(rpm -qp --qf '%{FILEDIGESTALGO}' "$rpm")" = 8
dpkg-deb -f "$deb" Depends | grep -w libx11-xcb1
# 两种模式都验收正式文件名，手动测试只在独立目录中给下载件加标记。
if [[ "${1:-}" == --test ]]; then
  test_deb="YuDuBid-$version-test-linux-$deb_arch.deb"
  test_rpm="YuDuBid-$version-test-linux-$rpm_arch.rpm"
  mv "$deb" "$test_deb"
  mv "$rpm" "$test_rpm"
  deb=$test_deb
  rpm=$test_rpm
fi
sha256sum "$deb" "$rpm" > SHA256SUMS
