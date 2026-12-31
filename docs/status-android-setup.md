# Android + CMF Watch Pro 2 同步配置指南

适用页面：`https://sonetto.wiki/status`  
数据流向：**CMF Watch Pro 2 → Nothing X App → Android Health Connect → 定时 Webhook 同步 → Cloudflare Worker + D1**

> **隐私保护**：位置会在手机端与服务端**双重强制取整到 `0.1°` 网格（约 10 km）**，不保存历史轨迹与精确坐标；睡眠阶段仅展示时长与阶段顺序，不暴露具体入睡/起床钟点。

---

## 一、开启 CMF Watch Pro 2 → Health Connect 同步

1. 确保手机已安装最新版 **Nothing X** 应用并绑定 **CMF Watch Pro 2**。
2. 打开 **Nothing X → 我的 / 设备设置 → 第三方服务 / Health Connect**，开启同步。
3. 在 Android 系统 **设置 → Health Connect → 应用权限 → Nothing X** 中允许写入：**步数（Steps）**、**心率（Heart rate）**、**睡眠（Sleep）**、**运动（Exercise）**。
4. 将 **Nothing X** 的电池优化设为 **无限制**，避免后台被系统查杀。

---

## 二、方案 A（推荐）：Tasker + 开源 `TaskerHealthConnect` 插件（健康 + 模糊定位一套搞定）

1. 安装 **Tasker** 与开源插件 [`RafhaanShah/TaskerHealthConnect`](https://github.com/RafhaanShah/TaskerHealthConnect)。
2. 新建一个定时任务（例如每 **30~60 分钟** 执行一次）：
   - **健康同步**：调用 `TaskerHealthConnect` 读取近 7 天步数 / 睡眠 / 心率 JSON → `HTTP Request (POST)` 到：
     - URL：`https://sonetto.wiki/api/status/ingest/health`
     - Headers：
       - `Authorization: Bearer <你的 STATUS_INGEST_TOKEN>`
       - `Content-Type: application/json`
     - Body：直接发送插件输出的 JSON，或按下方精简模板组装。
   - **模糊位置同步**：获取粗略定位 `%LOC` → 使用 Tasker 变量计算取整：
     - `lat = round(lat * 10) / 10`
     - `lon = round(lon * 10) / 10`
     - `HTTP Request (POST)` 到 `https://sonetto.wiki/api/status/ingest/place`：
       ```json
       {
         "latitude": 28.2,
         "longitude": 113.0,
         "city": "长沙",
         "region": "湖南"
       }
       ```

---

## 三、方案 B：开源 Health Connect Webhook App（免折腾健康上报）

服务端 `POST /api/status/ingest/health` 同时兼容常见开源 Health Connect Webhook 格式（如 `health-connect-webhook` / *Life Dashboard Companion*），字段示例：

```json
{
  "steps": [
    { "count": 6420, "start_time": "2026-12-31T02:00:00Z", "end_time": "2026-12-31T03:00:00Z" }
  ],
  "sleep_sessions": [
    {
      "end_time": "2026-12-31T00:00:00Z",
      "stages": [
        { "stage": "light", "minutes": 180 },
        { "stage": "deep", "minutes": 95 },
        { "stage": "rem", "minutes": 100 }
      ]
    }
  ],
  "heart_rate": [
    {
      "samples": [
        { "time": "2026-12-31T02:15:00Z", "beats_per_minute": 74 }
      ]
    }
  ]
}
```

也支持更精简的自定义格式：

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
