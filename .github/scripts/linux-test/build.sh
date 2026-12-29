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
# 只对本次测试补充 Linux 元数据，保留主线的 files 和 extraResources。
./node_modules/.bin/electron-builder --linux deb rpm "--$arch" --publish never \
  -c.linux.executableName=yudubid -c.linux.category=Office \
  -c.linux.icon=assets/icon_256.png -c.extraMetadata.desktopName=yudubid.desktop -c.linux.syncDesktopName=true \
  '-c.linux.maintainer=YuDuBid <liwg1995@users.noreply.github.com>' \
  '-c.linux.artifactName=YuDuBid-${version}-test-linux-${arch}.${ext}'

version=$(node -p 'require("./package.json").version')
cd release
deb="YuDuBid-$version-test-linux-$deb_arch.deb"
rpm="YuDuBid-$version-test-linux-$rpm_arch.rpm"
test "$(dpkg-deb -f "$deb" Architecture)" = "$deb_arch"
test "$(rpm -qp --qf '%{ARCH}' "$rpm")" = "$rpm_arch"
test "$(dpkg-deb -f "$deb" Package)" = yudubid-client
test "$(rpm -qp --qf '%{NAME}' "$rpm")" = yudubid-client
sha256sum "$deb" "$rpm" > SHA256SUMS
