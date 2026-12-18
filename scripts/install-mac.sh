#!/usr/bin/env bash
set -euo pipefail

SOURCE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
CEP_EXT_DIR="$HOME/Library/Application Support/Adobe/CEP/extensions"
TARGET_DIR="$CEP_EXT_DIR/com.openae.copilot"

echo "1. 开启 Adobe CEP 开发者模式 (CSXS 11 ~ 14，覆盖 AE 2025 ~ 2027+)..."
for ver in 11 12 13 14; do
  defaults write "com.adobe.CSXS.${ver}" PlayerDebugMode 1
done

echo "2. 安装扩展到: $TARGET_DIR"
mkdir -p "$CEP_EXT_DIR"
rm -rf "$TARGET_DIR"
cp -R "$SOURCE_DIR" "$TARGET_DIR"

echo ""
echo "安装完成！请重启 After Effects，然后在菜单栏打开："
echo "  Window -> Extensions -> OpenAE Copilot"
