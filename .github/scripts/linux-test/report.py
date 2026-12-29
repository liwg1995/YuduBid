"""Generate the Actions matrix and account for every expected test, including missing jobs."""

import json
import os
import sys
from pathlib import Path

IMAGES = {
    "ubuntu-22.04": ("ubuntu:22.04", "deb"),
    "ubuntu-24.04": ("ubuntu:24.04", "deb"),
    "debian-12": ("debian:12", "deb"),
    "rocky-9": ("rockylinux/rockylinux:9", "rpm"),
    "rocky-10": ("rockylinux/rockylinux:10", "rpm"),
    "almalinux-9": ("almalinux:9", "rpm"),
    "almalinux-10": ("almalinux:10", "rpm"),
    "centos-stream-9": ("quay.io/centos/centos:stream9", "rpm"),
    "centos-stream-10": ("quay.io/centos/centos:stream10", "rpm"),
    "openeuler-22.03": ("openeuler/openeuler:22.03-lts-sp4", "rpm"),
    "openeuler-24.03": ("openeuler/openeuler:24.03-lts-sp3", "rpm"),
}
LEGACY = {"centos-7": "centos:7.9.2009", "centos-8": "centos:8.4.2105"}
TESTS = [
    {"id": f"{key}-{arch}", "arch": arch, "image": image, "format": fmt, "legacy": False}
    for key, (image, fmt) in IMAGES.items()
    for arch in ("x64", "arm64")
] + [
    {"id": f"{key}-x64", "arch": "x64", "image": image, "format": "rpm", "legacy": True}
    for key, image in LEGACY.items()
]
CHECKS = {
    "checksum": "摘要", "install": "安装", "helper": "暗标引擎", "canvas": "Canvas",
    "startup": "首页与 IPC", "sqlite": "SQLite", "settings": "设置", "uninstall": "卸载", "retained": "数据保留",
}


def read(path):
    return path.read_text(encoding="utf-8", errors="replace").strip() if path.is_file() else ""


def analyze(folder, test):
    stage = read(folder / "stage")
    checks = {key: (folder / f"{key}.ok").is_file() for key in CHECKS}
    images = [f.name for f in sorted(folder.glob("*.png")) if f.stat().st_size]
    for key, name in (("startup", "01-home.png"), ("settings", "02-settings.png")):
        checks[key] = checks[key] and name in images
    passed = stage == "完成" and all(checks.values())
    # 仅允许旧版 CentOS 在有真实的加载器诊断时记录不兼容，缺包、网络和脚本异常照常失败。
    reason = read(folder / "incompatible.txt")
    incompatible = (test["legacy"] and checks["checksum"] and stage == "系统库不兼容" and reason
                    and "not found" in read(folder / "loader.log") and read(folder / "sqlite-versions.log")
                    and read(folder / "glibc.txt") and (folder / "rpm-test.log").is_file())
    status = "通过" if passed else "不兼容" if incompatible else "未通过"
    log = read(folder / "desktop.log")
    warnings = [line[:240] for line in log.splitlines() if "Error occurred in handler" in line]
    return dict(test, stage=stage or "无结果", checks=checks, screenshots=images,
                passed=passed, status=status, reason=reason,
                extra_repo=read(folder / "extra-repo.txt"), ipc_warnings=warnings[:5])


def report():
    root = Path("evidence")
    root.mkdir(exist_ok=True)
    results = [analyze(root / ("linux-result-" + t["id"]), t) for t in TESTS]
    version = json.loads(read(Path("client/package.json")))["version"]
    commit = os.environ.get("GITHUB_SHA", "local")
    build = os.environ.get("BUILD_STATUS", "local")
    count = sum(r["passed"] for r in results)
    incompatible = sum(r["status"] == "不兼容" for r in results)
    failed = len(results) - count - incompatible
    missing = sum(r["stage"] == "无结果" for r in results)
    lines = [
        f"# Linux 兼容性测试 · v{version}",
        f"提交 `{commit}` · 构建任务 `{build}` · 通过 {count}/{len(results)} · 不兼容 {incompatible} · 未通过 {failed}（含无结果 {missing}）",
        "",
        "测试包见 linux-packages-x64 和 linux-packages-arm64。完整报告中的同名环境目录包含截图和日志。",
        "CentOS Linux 7/8 先做原生 RPM 事务检查和 SQLite 加载检查。已证实的系统库不兼容单列，不计入通过数。",
        "✓ 表示已通过，— 表示失败或未执行。每个环境使用临时用户数据，离线启动时关闭 GPU 和 Chromium 沙箱。",
        "",
        "| 环境 | 格式 | " + " | ".join(CHECKS.values()) + " | 截图 | IPC 告警 | 结果 |",
        "|---" * (len(CHECKS) + 5) + "|",
    ]
    for row in results:
        cells = [row["id"], row["format"]]
        cells.extend("✓" if ok else "—" for ok in row["checks"].values())
        result = row["status"] if row["passed"] else row["status"] + " · " + row["stage"]
        cells.extend([str(len(row["screenshots"])), str(len(row["ipc_warnings"])), result])
        lines.append("| " + " | ".join(cells) + " |")
    lines.append("")
    for row in results:
        note = row["reason"] or row["extra_repo"]
        if note:
            lines.append(f'- {row["id"]} · {note}')
    lines.extend(["", "详细镜像版本及各项结果见 report.json。容器测试不覆盖原生桌面沙箱、GPU、输入法或特定国产硬件。"])
    markdown = "\n".join(lines) + "\n"
    data = dict(version=version, commit=commit, build=build, passed=count, incompatible=incompatible,
                failed=failed, total=len(results), results=results)
    (root / "report.json").write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (root / "report.md").write_text(markdown, encoding="utf-8")
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
            summary.write(markdown)
    print(markdown)
    return failed == 0 and build in ("success", "local")


if __name__ == "__main__":
    if sys.argv[1:] == ["--matrix"]:
        print(json.dumps(TESTS))
    elif not report():
        sys.exit(1)
