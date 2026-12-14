#!/usr/bin/env bash
# 把 EvoQA 的「资产与账本」能力打成一个可挂载的 EvoBuddy 插件目录。
#
#   ./build.sh              全量：种子 → web-dist → release 二进制 → dist/
#   ./build.sh --backend-only   只编 Rust（容器里没 node 时用，web-dist 从宿主带进去）
#   ./build.sh --web-only       只重建前端
#
# 产物有两处，故意保持一致的目录形状：
#   plugin/{plugin.json,web-dist,bin}   给 web/dev-bridge.js 起开发用
#   plugin/dist/evoqa-assets/           给宿主的挂载腿（EB_PLUGIN_MOUNT）用，
#                                       纯产物，不含 node_modules / target / 源码
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ID="evoqa-assets"
MODE="all"

for arg in "$@"; do
  case "$arg" in
    --backend-only) MODE="backend" ;;
    --web-only) MODE="web" ;;
    --all) MODE="all" ;;
    *) echo "unknown arg: $arg" >&2; exit 2 ;;
  esac
done

log() { printf '[build] %s\n' "$*"; }

seed() {
  log "regenerating seed from EvoQA mock fixtures"
  node --experimental-strip-types "$HERE/tools/export-seed.mts"
}

web() {
  log "building web bundle (tailwind v3 / chrome-86)"
  (
    cd "$HERE/web"
    if [ -d node_modules ]; then npm ci --prefer-offline; else npm install; fi
    npm run build
  )
  # 迁移试点选了「导出写进 web_dir/exports」，见 README.md 的已知回归一节。
  mkdir -p "$HERE/web-dist/exports"
  log "checking the emitted css has no bare oklch("
  if grep -Rno 'oklch(' "$HERE/web-dist" >"$HERE/web-dist/.oklch-hits" 2>/dev/null; then
    wc -l <"$HERE/web-dist/.oklch-hits"
    log "FAIL: bare oklch( found — WebKitGTK 2.38 will white-screen"
    exit 1
  fi
  rm -f "$HERE/web-dist/.oklch-hits"
  log "ok: zero bare oklch("
}

backend() {
  log "building backend release binary"
  (cd "$HERE/backend" && cargo build --release)
  if [ -n "${CARGO_TARGET_DIR:-}" ]; then
    BIN="$CARGO_TARGET_DIR/release/evobuddy-evoqa-assets"
  else
    BIN="$HERE/backend/target/release/evobuddy-evoqa-assets"
  fi
  if [ ! -f "$BIN" ]; then
    log "FAIL: cargo did not emit $BIN"
    exit 1
  fi
  mkdir -p "$HERE/bin"
  cp -f "$BIN" "$HERE/bin/evobuddy-evoqa-assets"
  chmod 0755 "$HERE/bin/evobuddy-evoqa-assets"
  log "bin staged: $(ls -l "$HERE/bin/evobuddy-evoqa-assets" | awk '{print $5}') bytes"
}

bundle() {
  log "assembling mount-ready bundle"
  OUT="$HERE/dist/$ID"
  rm -rf "$OUT"
  mkdir -p "$OUT/bin"
  cp "$HERE/plugin.json" "$OUT/plugin.json"
  cp -R "$HERE/web-dist" "$OUT/web-dist"
  # 安装包里的导出目录必须是空的：上一轮的批次是数据，不该跟版本走。
  find "$OUT/web-dist/exports" -mindepth 1 -delete 2>/dev/null || true
  cp "$HERE/bin/evobuddy-evoqa-assets" "$OUT/bin/evobuddy-evoqa-assets"
  chmod 0755 "$OUT/bin/evobuddy-evoqa-assets"
  mkdir -p "$OUT/web-dist/exports"
  find "$HERE/dist" -name '.oklch-hits' -delete 2>/dev/null || true
  log "bundle tree:"
  find "$OUT" -maxdepth 2 -mindepth 1 | sed "s|$HERE/dist/||" | sort
}

case "$MODE" in
  all) seed; web; backend; bundle ;;
  web) seed; web; bundle ;;
  backend) backend; bundle ;;
esac

log "done"
