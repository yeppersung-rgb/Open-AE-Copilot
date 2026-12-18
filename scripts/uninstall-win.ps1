# OpenAE Copilot — Windows 一键卸载脚本
$ErrorActionPreference = "Stop"

$TargetDir = Join-Path $env:APPDATA "Adobe\CEP\extensions\com.openae.copilot"
if (Test-Path $TargetDir) {
    Remove-Item -Path $TargetDir -Recurse -Force
    Write-Host "已卸载 OpenAE Copilot 扩展目录: $TargetDir" -ForegroundColor Green
} else {
    Write-Host "未检测到已安装的 OpenAE Copilot 扩展。" -ForegroundColor Yellow
}

Write-Host "提示：你的个人配置和聊天记录保留在 $env:USERPROFILE\.openae-copilot（如需彻底清除可手动删除该文件夹）。" -ForegroundColor Cyan
