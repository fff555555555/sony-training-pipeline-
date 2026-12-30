param(
    [string]$Time = "23:59",
    [string]$TaskName = "AurFieldNotesDaily",
    [switch]$RunNow
)
# 在 Windows 任务计划程序中注册「每日 23:59 自动更新」。
# 23:59 的定时运行采集当天数据，生成次日刊；手动 update_now.bat 仍生成当天刊。
# 只创建脚本，不会自动执行；请由你本人运行本脚本完成注册。
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Runner = Join-Path $PSScriptRoot "run_daily.ps1"
if (-not (Test-Path $Runner)) { throw "找不到 $Runner" }
$Action = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Runner`"" `
    -WorkingDirectory $Root
$Trigger = New-ScheduledTaskTrigger -Daily -At $Time
$Settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 1)
Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings `
    -Description "企划训练场 A&R Field Notes：每天 23:59 采集当日数据并生成次日刊与站点" -Force | Out-Null
Write-Host "已注册计划任务：$TaskName（每天 $Time）"
Write-Host "日志：$Root\logs\daily.log"
Write-Host "立即试跑：Start-ScheduledTask -TaskName '$TaskName'"
Write-Host "删除任务：Unregister-ScheduledTask -TaskName '$TaskName' -Confirm:`$false"
if ($RunNow) { Start-ScheduledTask -TaskName $TaskName; Write-Host "已触发一次。" }
