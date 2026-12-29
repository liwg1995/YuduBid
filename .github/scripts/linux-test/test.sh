#!/usr/bin/env bash
set -euo pipefail

stage() {
  echo "== $1 =="
  echo "$1" > "$RESULT/stage"
}

stage 校验下载包
(cd packages && sha256sum -c SHA256SUMS)
version=$(node -p 'require("./client/package.json").version')
test "$(node -p process.arch)" = "$ARCH"
packages=(packages/*."$FORMAT")
test "${#packages[@]}" = 1
test -s "${packages[0]}"
echo "$IMAGE / $(uname -m) / ${packages[0]}"
touch "$RESULT/checksum.ok"

stage 拉取系统镜像
# 仅共享本次 Xvfb 的套接字。容器中没有宿主的代码、凭据或 Docker 接口。
socket="/tmp/.X11-unix/X${DISPLAY#:}"
test -S "$socket"
cid=$(docker run -d --shm-size=512m \
  -v "$socket:$socket:ro" -e DISPLAY \
  -v /usr/share/fonts/opentype/noto:/usr/local/share/fonts/noto:ro \
  -v "$PWD/${packages[0]}:/tmp/yudubid.$FORMAT:ro" \
  -v "$PWD/.github/scripts/linux-test/desktop.cjs:/tmp/desktop.cjs:ro" \
  -v "$PWD/$RESULT:/output" "$IMAGE" sleep infinity)
trap 'docker rm -f "$cid" >/dev/null' EXIT
docker inspect -f '{{.Image}}' "$cid"
docker exec "$cid" cat /etc/os-release

if [[ "$LEGACY" == true ]]; then
  stage 检查旧版系统的安装与运行条件
  docker exec -i "$cid" bash -seu < .github/scripts/linux-test/centos-legacy.sh
  if [[ -s "$RESULT/incompatible.txt" ]]; then
    stage 系统库不兼容
    echo "::warning::$(cat "$RESULT/incompatible.txt")"
    exit 0
  fi
fi

stage 安装与桌面入口
docker exec -i "$cid" bash -seu -- "$FORMAT" "$(id -u)" <<'INSTALL'
if [[ $1 == deb ]]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get -o Acquire::Retries=3 update
  . /etc/os-release
  suffix=''
  if [[ $ID == ubuntu && $VERSION_ID == 24.04 ]]; then suffix=t64; fi
  apt-get install -y --no-install-recommends /tmp/yudubid.deb libgbm1 "libasound2$suffix" libxkbcommon0 libxdamage1 libxrandr2 libxfixes3 "libcups2$suffix" libdrm2 fontconfig passwd
  dpkg-query -W yudubid-client libx11-xcb1
else
  repos=()
  . /etc/os-release
  if [[ -d /tmp/centos-vault ]]; then
    repos=(--setopt=reposdir=/tmp/centos-vault)
  elif [[ "${ID,,}" == openeuler ]]; then
    # 容器预设还启用了源码和调试仓库。桌面包只需这三个二进制仓库。
    repos=(--disablerepo='*' --enablerepo=OS --enablerepo=everything --enablerepo=update)
  elif [[ "${VERSION_ID%%.*}" == 10 ]]; then
    # EL10 将 electron-builder 的 RPM 依赖 libXScrnSaver 移至 EPEL。
    dnf install -y epel-release
    dnf --enablerepo=epel install -y libXScrnSaver
    rpm -q libXScrnSaver
    echo '测试环境使用 EPEL 补充 libXScrnSaver。' > /output/extra-repo.txt
    repos=(--disablerepo='epel*')
  fi
  manager=dnf
  if [[ "$ID" == centos && "$VERSION_ID" == 7 ]]; then manager=yum; fi
  "$manager" "${repos[@]}" --setopt=max_parallel_downloads=8 install -y /tmp/yudubid.rpm \
    alsa-lib mesa-libgbm libxkbcommon libXdamage libXrandr libXfixes cups-libs libdrm libsecret libicu fontconfig shadow-utils glibc-common
  rpm -q yudubid-client
fi
useradd -m -o -u "$2" tester
fc-cache -f
fc-match ':lang=zh-cn'
test -n "$(fc-list :lang=zh-cn)"
test -s /usr/share/applications/yudubid.desktop
# openEuler 精简镜像不包含 findutils。使用 Bash 路径展开检查实际图标文件。
icons=(/usr/share/icons/hicolor/*/apps/yudubid.png)
test -s "${icons[0]}"
test -x /usr/bin/yudubid
root=$(dirname "$(readlink -f /usr/bin/yudubid)")
test "$(cat "$root/resources/package-type")" = "$1"
test -s "$root/resources/mermaid/mermaid.min.js"
ldd "$root/yudubid"
ldconfig -p | grep -F 'libX11-xcb.so.1' || echo '未检测到 X11/XCB 运行库'
INSTALL
touch "$RESULT/install.ok"

stage 运行时与界面
docker network disconnect bridge "$cid"
# 以普通用户检查已安装的程序。即便一个引擎失败，也继续收集界面和其他引擎的证据。
status=0
timeout -k 10 150 docker exec -i -u tester -e HOME=/home/tester -e LANG=C.UTF-8 \
  -e ELECTRON_ENABLE_LOGGING=1 -e YIBIAO_USER_DATA_DIR=/home/tester/profile "$cid" bash -su -- "$ARCH" "$version" <<'RUN' || status=$?
set -o pipefail
resources="$(dirname "$(readlink -f /usr/bin/yudubid)")/resources"
job=/home/tester/engine/openxml-jobs/smoke
mkdir -p "$YIBIAO_USER_DATA_DIR" "$job"
helper="$resources/openxmlhelper/linux-$1/openxmlhelper"
echo '{"action":"ping"}' > "$job/request.json"
echo '{"v":1,"type":"run","job":"smoke"}' | timeout 20 "$helper" --workspace /home/tester/engine \
  | tee /output/helper.log | grep -F '"ok":true' && grep -E '"action": *"ping"' "$job/result.json" && touch /output/helper.ok
canvas="$resources/app.asar.unpacked/node_modules/@napi-rs/canvas-linux-$1-gnu/skia.linux-$1-gnu.node"
ELECTRON_RUN_AS_NODE=1 /usr/bin/yudubid -e '
  const {CanvasElement} = require(process.argv[1]);
  const png = new CanvasElement(32, 32).encodeSync("png");
  if (png.readUInt32BE() !== 0x89504e47) throw new Error("Canvas 导出 PNG 失败");
' "$canvas" && touch /output/canvas.ok
ELECTRON_RUN_AS_NODE=1 /usr/bin/yudubid /tmp/desktop.cjs /output "$2" 2>&1 | tee /output/desktop.log
RUN

# 运行时失败时仍执行卸载。卸载之前未建库与卸载删除数据库应区分记录。
db=/home/tester/profile/workspace/yibiao.sqlite
if docker exec "$cid" test -s "$db"; then
  docker exec "$cid" sha256sum "$db" > "$RESULT/workspace.sha256"
else
  echo "::error::运行时未建立工作区数据库，无法验证数据保留"
  status=1
fi
stage 卸载与数据保留
if [[ "$FORMAT" == deb ]]; then
  docker exec "$cid" dpkg --remove yudubid-client
else
  docker exec "$cid" rpm -e yudubid-client
fi
docker exec "$cid" bash -ec '
  test ! -L /usr/bin/yudubid
  test ! -e /usr/bin/yudubid
  test ! -e /usr/share/applications/yudubid.desktop
'
touch "$RESULT/uninstall.ok"
if [[ -s "$RESULT/workspace.sha256" ]]; then
  docker exec -i "$cid" sha256sum -c - < "$RESULT/workspace.sha256"
  touch "$RESULT/retained.ok"
fi
stage 运行时检查
for check in helper canvas startup sqlite settings; do
  if [[ ! -f "$RESULT/$check.ok" ]]; then
    echo "::error::未通过检查 $check"
    status=1
  fi
done
test "$status" = 0
stage 完成
