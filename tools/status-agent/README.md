# Sonetto Windows Status Agent

轻量、零外部编译依赖的 Windows 实时状态采集脚本（适配 `https://sonetto.wiki/status`）。

## 隐私保障
- **绝不采集窗口标题、浏览器 URL 或本地文件路径**，仅读取前台进程的进程名并匹配 `rules.json` 白名单。
- 锁屏、`10 分钟` 无键鼠输入或退出进程时自动上报清除状态。
- 服务端 `StatusPresenceDO` 仅在内存保存 `120 秒`，无历史轨迹。

## 启用步骤
1. 在 Cloudflare Worker 运行时机密变量（Secrets）中设置 `STATUS_INGEST_TOKEN`（任意强随机字符串）。
2. 将该 Token 写入当前 Windows 用户环境变量（不要写入仓库）：
   ```powershell
   [Environment]::SetEnvironmentVariable('SONETTO_STATUS_TOKEN', '<你的 Token>', 'User')
   ```
3. 安装开机自启计划任务：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\tools\status-agent\install-autostart.ps1
   ```
4. 手动测试一次上报：
   ```powershell
   powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\SonettoStatus\status-agent.ps1" -Once
   ```
5. 卸载自启：运行 `.\tools\status-agent\uninstall-autostart.ps1`。
