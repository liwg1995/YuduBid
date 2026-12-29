#!/usr/bin/env bash
# 在 CentOS Linux 7/8 容器内用本机 RPM 和动态加载器检测当前构建产物。
set -euo pipefail
export LC_ALL=C
. /etc/os-release
[[ "$ID" == centos && "$VERSION_ID" =~ ^[78]$ && "$(uname -m)" == x86_64 ]]
pkg=/tmp/yudubid.rpm
rpm -q rpm glibc
rpm -qp --qf '%{NAME} %{VERSION} %{ARCH}\n' "$pkg"
test "$(rpm -qp --qf '%{NAME}:%{ARCH}' "$pkg")" = yudubid-client:x86_64
# 精简镜像本身缺少桌面依赖。保存原生事务诊断，不据此判断应用不兼容。
rc=0
rpm -U --test "$pkg" > /output/rpm-test.log 2>&1 || rc=$?
echo "RPM transaction check exit code: $rc"
cat /output/rpm-test.log

cd "$(mktemp -d)"
rpm2cpio "$pkg" | cpio --quiet -i --to-stdout '*/better-sqlite3/prebuilds/linux-x64.node' > sqlite.node
test -s sqlite.node
readelf --version-info sqlite.node > /output/sqlite-versions.log
getconf GNU_LIBC_VERSION | tee /output/glibc.txt
rc=0
/lib64/ld-linux-x86-64.so.2 --list ./sqlite.node > /output/loader.log 2>&1 || rc=$?
cat /output/loader.log
# --list 的退出码随加载器版本变化。必须有实际缺失符号，且与模块的需求一致。
if grep -E 'libc\.so\.6: version .*GLIBC_[0-9.]+.*not found .*sqlite\.node' /output/loader.log; then
  required=$(grep -oE 'GLIBC_[0-9.]+' /output/loader.log | sort -Vu | tail -1)
  grep -F "Name: $required " /output/sqlite-versions.log
  echo "$(cat /output/glibc.txt) 无法加载安装包内的 SQLite 模块，缺少 $required。" > /output/incompatible.txt
  exit 0
fi
test "$rc" = 0

# 若后续构建兼容本机 glibc，则使用归档软件源继续正常安装和桌面测试。
mkdir /tmp/centos-vault
if [[ "$VERSION_ID" == 7 ]]; then
  key=RPM-GPG-KEY-CentOS-7
  repos=(7.9.2009/{os,updates,extras}/x86_64)
else
  key=RPM-GPG-KEY-centosofficial
  repos=(8.5.2111/{BaseOS,AppStream,extras}/x86_64/os)
fi
for i in "${!repos[@]}"; do
  cat >> /tmp/centos-vault/archive.repo <<EOF
[vault-$i]
name=CentOS Vault $i
baseurl=https://vault.centos.org/${repos[i]}/
gpgcheck=1
gpgkey=file:///etc/pki/rpm-gpg/$key
EOF
done
