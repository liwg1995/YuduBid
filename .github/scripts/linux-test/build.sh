#!/usr/bin/env bash
set -euo pipefail

arch=$(node -p process.arch)
case "$arch" in
  x64) deb_arch=amd64; rpm_arch=x86_64 ;;
  arm64) deb_arch=arm64; rpm_arch=aarch64 ;;
  *) exit 1 ;;
esac

npm run build:blind-helper -- "linux-$arch"
npm run build
# Chromium 通过 dlopen 使用 X11/XCB，精简系统的 GTK 依赖不会自动带入该库。
# 保留默认依赖，RPM 文件摘要显式使用 SHA-256，避免 openEuler 拒绝 FPM 默认的 MD5。
./node_modules/.bin/electron-builder --linux deb rpm "--$arch" --publish never \
  -c.deb.fpm=-d -c.deb.fpm=libx11-xcb1 \
  -c.rpm.fpm=--rpm-digest -c.rpm.fpm=sha256 \
  -c.linux.executableName=yudubid -c.linux.category=Office \
  -c.linux.icon=assets/icon_256.png -c.extraMetadata.desktopName=yudubid.desktop -c.linux.syncDesktopName=true \
  '-c.linux.maintainer=YuDuBid <liwg1995@users.noreply.github.com>' \
  '-c.linux.artifactName=YuDuBid-${version}-test-linux-${arch}.${ext}'

native="node_modules/better-sqlite3/prebuilds/linux-$arch.node"
cmp "$native" release/linux*-unpacked/resources/app.asar.unpacked/"$native"
version=$(node -p 'require("./package.json").version')
cd release
deb="YuDuBid-$version-test-linux-$deb_arch.deb"
rpm="YuDuBid-$version-test-linux-$rpm_arch.rpm"
test "$(dpkg-deb -f "$deb" Architecture)" = "$deb_arch"
test "$(rpm -qp --qf '%{ARCH}' "$rpm")" = "$rpm_arch"
test "$(dpkg-deb -f "$deb" Package)" = yudubid-client
test "$(rpm -qp --qf '%{NAME}' "$rpm")" = yudubid-client
test "$(rpm -qp --qf '%{FILEDIGESTALGO}' "$rpm")" = 8
dpkg-deb -f "$deb" Depends | grep -w libx11-xcb1
sha256sum "$deb" "$rpm" > SHA256SUMS
