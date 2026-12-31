# Android + CMF Watch Pro 2 同步配置指南

适用页面：`https://sonetto.wiki/status`  
数据流向：**CMF Watch Pro 2 → Nothing X App → Android Health Connect → 定时 Webhook 同步 → Cloudflare Worker + D1**

> **隐私保护**：位置会在手机端与服务端**双重强制取整到 `0.1°` 网格（约 10 km）**，不保存历史轨迹与精确坐标；睡眠阶段仅展示时长与阶段顺序，不暴露具体入睡/起床钟点。

---

## 〇、先把 `STATUS_INGEST_TOKEN` 安全复制到手机

如已在本机 Windows 完成配置，可在 PowerShell 中运行以下命令将 Token 复制到剪贴板，再通过密码管理器或私密通道发至手机：

```powershell
[Environment]::GetEnvironmentVariable('SONETTO_STATUS_TOKEN', 'User') | Set-Clipboard
```

---

## 一、开启 CMF Watch Pro 2 → Health Connect 同步

1. 确保手机已安装最新版 **Nothing X** 应用并绑定 **CMF Watch Pro 2**。
2. 确认系统已启用 **Health Connect（健康连接）**（Android 14+ 内置于系统设置，Android 12/13 在 Google Play 安装）。
3. 打开 **Nothing X → 我的 / 设备设置 → 第三方服务 / Health Connect**，开启同步。
4. 在 Android 系统 **设置 → Health Connect → 应用权限 → Nothing X** 中允许写入：**步数（Steps）**、**心率（Heart rate）**、**睡眠（Sleep）**、**运动（Exercise）**（以及静息心率）。
5. 将 **Nothing X** 的电池优化设为 **无限制**，避免后台被系统查杀。

---

## 二、方案 A（推荐，免折腾）：开源 **HC Webhook** App（健康同步）

开源项目 [`mcnaveen/health-connect-webhook`](https://github.com/mcnaveen/health-connect-webhook) 自带简体中文，支持 Google Play（`com.hcwebhook.app`）与 GitHub Releases APK 安装：

1. 打开 **HC Webhook**（可在 **About / 关于** 切至简体中文），点击 **授予权限（Grant Permissions）**，在 Health Connect 中勾选读取：
   - `Steps`（步数）、`Sleep`（睡眠）、`Heart Rate`（心率）、`Resting Heart Rate`（静息心率）、`Exercise`（运动）。
2. 进入 **Webhooks → 添加**：
   - **URL**：`https://sonetto.wiki/api/status/ingest/health`
   - **格式**：保持默认 `JSON`
   - **自定义请求头（Custom Headers）**：添加 `Authorization` = `Bearer <你的 STATUS_INGEST_TOKEN>`（或直接粘贴 `{"Authorization": "Bearer <你的Token>"}`）。
3. **关键设置 — 数据类型（Data Types）**：
   - 勾选上述 5 项数据。
   - **务必将 `Steps`（步数）的分辨率设为 `Daily`（按天汇总）**，确保每次同步推送当天完整总步数而非局部增量。
   - `Heart Rate` 可设为 `30 min` 或保持默认 `1 min`（服务端自动按 30 分钟分桶并保留 `min` / `max`）。
4. **同步模式（Sync Mode）**：选择 **Interval（30 或 60 分钟）** 或 **Scheduled（定时）**，并将 **HC Webhook** 电池优化设为 **无限制**。
5. 保存后点击 **立即同步（Sync Now）**，右上角 `⋮` → **Webhook Log** 返回 `200` 且响应包含 `"ok":true` 即配置完成。

---

## 三、可选：模糊定位同步（MacroDroid / Tasker）

HC Webhook 仅同步健康数据。如需在 `/status` 展示「城市 + 10 km 模糊地图」，可用 **MacroDroid（免费版）** 或 **Tasker** 新建每 2~4 小时执行的定时任务：

- 获取低功耗网络定位，向 `https://sonetto.wiki/api/status/ingest/place` 发送 `POST`：
  - Headers：
    - `Authorization: Bearer <你的 STATUS_INGEST_TOKEN>`
    - `Content-Type: application/json`
  - Body（服务端会自动强制四舍五入到 `0.1°` ≈ 10 km）：
    ```json
    {
      "latitude": 28.2,
      "longitude": 113.0,
      "city": "长沙",
      "region": "湖南"
    }
    ```
- 如不想展示位置，在手机浏览器打开 `https://sonetto.wiki/admin` → **实时状态** 隐藏位置板块即可。

---

## 四、方案 B（进阶）：Tasker + `TaskerHealthConnect` 插件或自定义 JSON

如已重度使用 **Tasker**，也可配合 [`RafhaanShah/TaskerHealthConnect`](https://github.com/RafhaanShah/TaskerHealthConnect) 自行组装请求；服务端 `POST /api/status/ingest/health` 同时兼容：

1. **HC Webhook 原生格式**（`steps` / `sleep` 含 `session_end_time` 与 `duration_seconds` / `heart_rate` 含 `avg`、`min`、`max` / `resting_heart_rate` / `exercise`）；
2. **AndroidX / TaskerHealthConnect 驼峰格式**（`beatsPerMinute`、`sleepSessions`、`restingHeartRate`、`exerciseSessions` 及可选 `records`/`data` 外层包装）；
3. **精简自定义格式**：

```json
{
  "daily": [
    { "date": "2026-12-31", "steps": 6420, "sleepMinutes": 435, "exerciseMinutes": 35, "restingHr": 61 }
  ],
  "sleepNights": [
    {
      "date": "2026-12-31",
      "stages": [
        { "stage": "light", "minutes": 160 },
        { "stage": "deep", "minutes": 95 },
        { "stage": "rem", "minutes": 110 },
        { "stage": "awake", "minutes": 15 },
        { "stage": "light", "minutes": 70 }
      ]
    }
  ],
  "heartRate": [
    { "bucketStart": "2026-12-31T02:00:00Z", "avgBpm": 72, "minBpm": 62, "maxBpm": 88 }
  ]
}
```
