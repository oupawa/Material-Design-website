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
- 公开位置最多展示 24 小时，到期时间向下取整至整点。超过时限后，访客页面和状态小票都会移除该位置，后台仍能查看最后一次同步记录。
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

## 分批补传和更正

- 日期按北京时间划分。建议固定一种同步方式。`daily` 的非空字段、`sleepNights` 和恰好覆盖整天的步数区间是完整快照，可更正已有值。某项收到完整快照后，同日该项的局部记录不再覆盖它。如需更新，请再传完整快照。
- 增量步数与运动按起止区间合并。相同起点保留覆盖更长的区间，避免把从零点开始的累计值重复相加。有交叠的不同来源无法可靠拆分，建议用整日快照校正。睡眠按结束日归档，合并分段并排除重叠会话。
- 心率按半小时分桶，同一采样时刻只计一次。用 `bucketStart` 提交的整桶结果可覆盖该桶。跨天补传不会让较早的心率数据取代更新日期。
- 为识别重传，服务端单独的 Durable Object 暂存最近 14 个自然日的区间、分钟精度的睡眠时段及阶段。心率去重时间和计数、总和、极值只暂存到当天结束。每日定时清理。公开接口不返回去重信息，D1 继续保存每日汇总、睡眠阶段与最近一天的心率分桶。较早的日期和升级前缺少明细的记录请用完整快照更正。

## 状态页与设备控制

登录创作后台，打开「实时状态」页签。设备面板显示上一次刷新时的状态，点击「刷新状态」可重新读取。电脑依据最近两分钟内的在线上报判断，手机与手表显示最近的同步时间。超过一天未同步时可检查手机定时任务、电池限制和网络。时间提示只能反映服务端收到了哪些数据。

- **暂停同步**会隐藏对应的公开模块，停止保存该来源的新上报。电脑对应在线状态和活动统计，手机对应模糊位置，手表对应健康数据。设备仍可能发送请求，服务端对暂停的来源返回 HTTP 202 并标记 `paused`。恢复同步不会自动补回暂停期间的上报，旧数据依然保留。
- **公开模块**控制访客能看到什么。切换后点击「保存开关」。电脑和手表分别控制自己的小票数据。
- **一键隐身**临时隐藏全部公开模块，包括首页状态、状态小票和时间轴。正常同步与每日汇总继续，退出隐身后恢复保存的设置。已打开的页面在下一次成功刷新时更新，已保存的图片无法撤回。
- **今日活动时间轴**默认关闭。勾选后选择展示延迟，再点击「保存时间轴」。默认延迟 30 分钟，可选整段汇总后展示、15、30、60 或 120 分钟。延迟只影响时间轴，当前应用仍遵循电脑活动的公开设置。
- 时间轴只记录当天已确认的电脑活动，按北京时间每 5 分钟选取累计至少 1 分钟的主要分类，相邻相同分类合并。色带代表时段内的主要分类，不代表持续使用的精确时长。断报、空闲或未达阈值会留下空白。只保留当天的分类统计，不追加应用名、窗口标题或媒体内容。变更延迟、恢复电脑公开、退出隐身后重新开始，跨午夜不会展示上一天的时段。

在状态页打开「状态小票」，可选择今天、近 7 天或近 30 天。「自定义」用于切换主题和选择导出的公开内容。模糊位置每次默认不选。支持文件分享的浏览器可以直接分享长图，也可以保存 PNG。健康日均值按有记录的天数计算，步数环的展示目标为每天 8,000 步。
