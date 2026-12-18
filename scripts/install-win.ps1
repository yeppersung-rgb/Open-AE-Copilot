# OpenAE Copilot — Windows 一键安装脚本 (适配 AE 2025 ~ 2027+)
$ErrorActionPreference = "Stop"

$SourceDir = Split-Path -Parent $PSScriptRoot
$CepExtDir = Join-Path $env:APPDATA "Adobe\CEP\extensions"
$TargetDir = Join-Path $CepExtDir "com.openae.copilot"

Write-Host "1. 开启 Adobe CEP 开发者模式 (CSXS 11 ~ 14，覆盖 AE 2025 ~ 2027+)..." -ForegroundColor Cyan
foreach ($ver in 11..14) {
    $regPath = "HKCU:\Software\Adobe\CSXS.$ver"
    if (-not (Test-Path $regPath)) {
        New-Item -Path $regPath -Force | Out-Null
    }
    Set-ItemProperty -Path $regPath -Name "PlayerDebugMode" -Value "1" -Type String
}

Write-Host "2. 安装扩展到: $TargetDir" -ForegroundColor Cyan
if (-not (Test-Path $CepExtDir)) {
    New-Item -ItemType Directory -Path $CepExtDir -Force | Out-Null
}
if (Test-Path $TargetDir) {
    Remove-Item -Path $TargetDir -Recurse -Force
}

Copy-Item -Path $SourceDir -Destination $TargetDir -Recurse -Force

Write-Host "`n安装完成！" -ForegroundColor Green
Write-Host "请重启 After Effects，然后在菜单栏点击：" -ForegroundColor White
Write-Host "  窗口 (Window) -> 扩展 (Extensions) -> OpenAE Copilot" -ForegroundColor Yellow
