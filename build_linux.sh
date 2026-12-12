#!/usr/bin/env bash
# 与开发安装相互独立，仅在两个包均通过验证后更新 dist
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PKG="$ROOT/packaging/linux"
OUT="$ROOT/dist"
BT_SOURCE=""
case "${1:-}" in
    -h|--help)
        echo '用法: ./build_linux.sh [--bt-source /path/to/BehaviorTree.CPP]'
        echo '在 Ubuntu 22.04 x86_64 构建并验证 deb、AppImage 和 SHA256SUMS'
        exit 0 ;;
    --bt-source)
        [[ $# == 2 && -d "$2" ]] || { echo '请指定 BehaviorTree.CPP 4.7.0 源码目录' >&2; exit 2; }
        BT_SOURCE="$(cd -- "$2" && pwd)" ;;
    *) [[ $# == 0 ]] || { echo '请执行 ./build_linux.sh --help' >&2; exit 2; } ;;
esac

source /etc/os-release
[[ "$ID" == ubuntu && "$VERSION_ID" == 22.04 && "$(uname -m)" == x86_64 ]] || {
    echo '请在 Ubuntu 22.04 x86_64 构建' >&2; exit 1; }
for tool in python3.10 curl flock mksquashfs unsquashfs dpkg-deb convert desktop-file-validate strip; do
    command -v "$tool" >/dev/null || { echo "缺少构建工具 $tool" >&2; exit 1; }
done
mkdir -p "$OUT/.cache"
exec {LOCK}>"$OUT/.cache/build.lock"
flock -n "$LOCK" || { echo '已有发行包正在构建' >&2; exit 1; }
WORK="$(mktemp -d "$OUT/.build-linux.XXXXXXXX")"
trap 'rm -rf -- "$WORK"' EXIT

# 使用 electron-builder 的静态 Type 2 运行时，固定上游版本和校验值
TOOLS=appimage-tools-runtime-20251108.tar.gz
DIGEST=84021a78ee214ae6fd33a2d62a92ba25542dd10bc86bf117a9b2d0bba44e7665
if [[ ! -f "$OUT/.cache/$TOOLS" ]]; then
    curl -fsSL --retry 2 --connect-timeout 15 --max-time 300 "https://github.com/electron-userland/electron-builder-binaries/releases/download/appimage%401.0.3/$TOOLS" -o "$WORK/$TOOLS"
    echo "$DIGEST  $WORK/$TOOLS" | sha256sum -c -
    mv "$WORK/$TOOLS" "$OUT/.cache/"
fi
echo "$DIGEST  $OUT/.cache/$TOOLS" | sha256sum -c -
tar -xOf "$OUT/.cache/$TOOLS" ./runtimes/runtime-x64 > "$WORK/runtime"

# 仅复用通过 CMake 固定摘要验证的源码压缩包，绝不复制开发安装目录
archive="$ROOT/.install/task-engine/_deps/behaviortree_cpp-subbuild/behaviortree_cpp-populate-prefix/src/archive.tar"
if [[ -z "$BT_SOURCE" && -f "$archive" ]]; then
    digest="$(sed -n 's/.*URL_HASH SHA256=\([0-9a-f]*\).*/\1/p' "$ROOT/task_engine/CMakeLists.txt")"
    if echo "$digest  $archive" | sha256sum -c --status; then
        BT_SOURCE="$WORK/bt"
        mkdir "$BT_SOURCE"
        tar -xf "$archive" -C "$BT_SOURCE" --strip-components=1
    fi
fi

/usr/bin/python3.10 -EsB "$PKG/stage.py" "$WORK" "$BT_SOURCE"
cd "$WORK"
version="$(cat AppDir/usr/lib/atil-robot-studio/VERSION)"
deb="atil-robot-studio_${version}_amd64.deb"
image="ATIL-Robot-Studio-${version}-x86_64.AppImage"

mksquashfs AppDir payload.squashfs -quiet -no-progress -noappend -all-root \
    -b 1M -comp zstd -Xcompression-level 15 -processors 2
cat runtime payload.squashfs > "$image"
chmod 755 "$image"
mv AppDir/usr deb/
dpkg-deb --root-owner-group -Zxz -z5 --build deb "$deb"
/usr/bin/python3.10 -IB "$PKG/verify.py" "$deb" "$image"
sha256sum "$deb" "$image" > SHA256SUMS
mv -- "$deb" "$image" SHA256SUMS "$OUT/"
cd "$OUT"
sha256sum -c SHA256SUMS
ls -lh "$deb" "$image"
