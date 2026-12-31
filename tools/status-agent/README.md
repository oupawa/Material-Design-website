# Sonetto Windows Status Agent

轻量、零外部编译依赖的 Windows 实时状态采集脚本（适配 `https://sonetto.wiki/status`）。

## 隐私保障
- 前台应用名来自 `rules.json` 的进程白名单。采集器不读取窗口标题、浏览器 URL 或本地文件路径。开启 `includeRunningApps` 后会枚举进程，最多公开 10 个白名单后台应用。
- `includeHardware` 控制 CPU、内存、显卡、系统、电源及开机时间的展示。旧配置未指定时，硬件和后台应用保持开启。如需关闭，将对应选项设为 `false`。
- 新配置默认关闭媒体标题。若启用 `includeMedia`，请在 `mediaSources` 中填写允许公开标题和作者的播放器 SMTC 来源 ID，仅在播放时精确匹配。空列表不允许任何来源。未指定列表的旧配置仅允许白名单内 music 类进程名及相应的 .exe 名称。不要添加浏览器。
- 识别到锁屏、前台不可读取或 10 分钟无输入时尝试清除，失败后下一轮重试。正常退出也会尝试清除。强制结束时依靠 120 秒有效期。
- 最新在线快照保存在 Durable Object 的 SQLite 存储中，到期后不再返回。D1 另存每日应用名称和活跃时长汇总。健康接口最多返回最近 31 天的应用汇总，数据库当前没有每日汇总的自动删除期限。隐藏模块控制公开展示，清除当前状态不删除既有汇总。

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
4. 用 `-Once` 在本地检查配置。它不读取令牌、不采集也不发送数据，不会占用常驻任务的上报序号。
   ```powershell
   powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\SonettoStatus\status-agent.ps1" -Once
   ```
5. 卸载自启：运行 `.\tools\status-agent\uninstall-autostart.ps1`。
