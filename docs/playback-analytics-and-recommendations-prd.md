# 播放数据记录、统计看板与智能推荐系统需求文档（PRD）

- **文档状态**：Draft v1.1（已结合统一歌单模型与首页卡片/收藏布局修订）
- **适用范围**：`mies/music/musicServer`（服务端 + Web 端）与 `mies/music/music-app`（Android / iOS 客户端）
- **最后更新**：2026-12-20

---

## 1. 背景与目标

当前 `musicServer` 与 `music-app` 已具备完整的个人曲库管理、歌单、专辑/歌手浏览、离线缓存与歌词同步能力，但缺少用户听歌行为的沉淀。随着曲库规模增长，用户存在三类核心诉求：

1. **行为沉淀**：在 App（含离线场景）与 Web 端统一记录每次真实听歌行为，避免换端或离线后数据断层。
2. **个人洞察**：通过完整的统计看板与月度/年度回顾，直观查看听歌时长、高频曲目/歌手/专辑、24 小时听歌习惯与完整播放历史。
3. **盘活曲库**：基于历史偏好、完播率、跳过负反馈与时段习惯，自动生成多维度推荐列表，帮助用户发现常听之外的曲库遗珠。

---

## 2. 已确认的核心产品决策

| 维度 | 最终决策 |
| --- | --- |
| **数据存储与多端范围** | 服务端统一存储（`musicServer` + `music-app` + Web 互通）；`music-app` 离线播放先落本地队列，联网后自动批量补报 |
| **多用户隔离** | 直接支持多用户隔离：按登录账号或不同 Token 独立记录播放数据、统计看板与推荐结果 |
| **播放采集口径** | 全量播放会话记录：每次播放记录真实累计听歌时长、曲目总时长、完播率、来源入口、结束方式、起止时间与端类型 |
| **推荐列表模型与收藏** | **统一歌单模型**：推荐歌单本质上也是歌单（`kind: 'recommended'`），复用歌单播放与详情能力；支持手动收藏（Pin）到首页，被收藏的推荐歌单与用户歌单共用列表 Item UI |
| **推荐列表类型** | 全部 5 类：每日推荐/猜你喜欢、最近常听/热度榜、久未重温/尘封好歌、时段偏好推荐、探索未听曲库 |
| **统计看板深度** | 完整统计看板：总览指标、日/周/月趋势、24 小时时段分布、Top 歌曲/歌手/专辑、完整播放历史流水、月度/年度回顾 |
| **端侧入口与首页布局** | `music-app` 保持现有 3 个底部 Tab 不变；首页顶部以**带间距横向卡片模式**展示推荐歌单，右滑「更多」进入独立**推荐页**（承载全部推荐 + 统计入口）；首页推荐卡片下方依次展示**已收藏（Pin）的推荐歌单**与**用户歌单**（二者共用列表 Item UI）；Web 端同步对齐该结构 |

---

## 3. 多用户隔离与身份识别设计

### 3.1 现状与改造原则
当前 `musicServer/src/middleware/auth.ts` 仅支持单一环境变量 `MUSIC_SERVER_AUTH_TOKEN`，且对 `GET` 请求直接放行。为了支持多用户独立统计与推荐，同时保持对现有单用户部署的向后兼容，采用渐进式身份解析方案：

1. **用户身份来源（按优先级）**：
   - **多 Token 映射 / 账号登录**：支持在服务端配置多用户凭据（如 `users` 集合或环境变量/配置文件 `userId -> token/passwordHash`），客户端通过 `Authorization: Bearer <token>` 或 `X-Auth-Token` 携带用户凭据。
   - **单 Token 兼容模式**：若仅配置了旧版 `MUSIC_SERVER_AUTH_TOKEN`，校验通过后统一映射至 `userId = "default"`。
   - **无鉴权本地模式**：未开启鉴权时默认映射至 `userId = "default"`；也可允许客户端在无鉴权模式下通过自定义请求头 `X-Music-User` 区分本地多成员。
2. **读写全链路带身份**：
   - 所有新增的 `/api/play-events/*`、`/api/stats/*`、`/api/recommendations/*`、`/api/reports/*` 接口（包括 `GET` 请求）均解析 `ctx.state.userId`。
   - 数据查询与聚合严格以 `userId` 为第一分区键，不同用户间播放流水、统计结果、推荐快照完全隔离；曲库元数据（`libraryModel` / `albumModel`）仍为全局共享。
3. **客户端适配**：
   - `music-app` 设置页「服务器配置」保留 Token 输入并支持展示当前已识别的用户名/账号标识；切换服务器或切换账号时，本地未上报的离线播放队列需按 `(serverUrl, userId)` 隔离存储，避免跨账号串报。
   - Web 端支持登录/输入用户 Token 并持久化于本地，顶栏显示当前用户身份。

---

## 4. 全量播放会话采集规范

### 4.1 播放会话（PlaySession）生命周期
一次「播放会话」定义为：用户从开始播放某首歌曲，直到发生以下任一终止事件为止的完整过程：
- `completed`：自然播完（触发 `TRACK_ENDED` 或播放至曲末 95%+ 且结束）。
- `skipped`：用户主动切到下一首 / 上一首 / 点选其他歌曲。
- `stopped`：用户清空播放队列、退出播放页并停止、关闭 App/网页。
- `error`：播放报错中断。

> **单曲循环处理**：开启单曲循环自动重播时，上一轮结束立即结算并生成一条 `completed` 会话，新一轮开启新的 `clientEventId` 会话，确保单曲循环次数与听歌时长准确统计。

### 4.2 真实听歌时长与完播率计算
- **真实听歌时长（`playedMs`）**：仅累计播放器处于 `PLAYING` 状态的真实挂钟增量时间（不包含暂停耗时，也不因用户向前/向后拖动进度条 `seekTo` 而虚增或产生负值）。
- **完播率（`completionRate`）**：`clamp(playedMs / trackDurationMs, 0, 1)`（当 `trackDurationMs <= 0` 时记为 `null`）。
- **语义标记（派生字段，供统计与推荐复用）**：
  - `isEffectivePlay`（有效播放）：`playedMs >= 30_000` **或** `completionRate >= 0.5`（短于 30 秒的纯音乐/间奏按 50% 判定）。
  - `isQuickSkip`（快速跳过负反馈）：`endReason === 'skipped'` 且 `playedMs < 15_000` 且 `completionRate < 0.25`。
  - **噪音过滤**：`playedMs < 3_000` 且非自然播完的极短切歌（如连续快速点切下一首）可选择入库标记为 `isNoise = true`（不计入有效播放与历史流水展示，仅作调试/防刷保护），或在端侧直接丢弃（推荐端侧丢弃 `< 3_000ms` 的误触切歌，减少无效写入）。

### 4.3 采集字段定义
每条上报事件包含以下字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `clientEventId` | `string` (UUID v4) | 是 | 客户端生成的幂等去重 ID，防止离线重传导致重复计次 |
| `musicId` | `string` | 是 | 歌曲 ID（对应 `libraryModel.id`） |
| `albumId` | `string` | 否 | 专辑 ID 冗余快照，便于快速聚合 |
| `startedAt` | `number` (UTC ms) | 是 | 会话开始时间戳 |
| `endedAt` | `number` (UTC ms) | 是 | 会话结束时间戳 |
| `timezoneOffsetMin` | `number` | 是 | 客户端本地时区偏移（分钟，如 UTC+8 为 `480`），用于准确归类用户的本地 24 小时时段 |
| `playedMs` | `number` | 是 | 实际累计播放时长（毫秒） |
| `trackDurationMs` | `number` | 是 | 歌曲总时长（毫秒，来自播放器真实解码时长） |
| `completionRate` | `number` | 是 | 完播率 `0 ~ 1` |
| `endReason` | `'completed' \| 'skipped' \| 'stopped' \| 'error'` | 是 | 会话结束方式 |
| `sourceType` | `'home' \| 'album' \| 'artist' \| 'playlist' \| 'search' \| 'recommendation' \| 'queue' \| 'unknown'` | 是 | 播放来源入口 |
| `sourceId` | `string` | 否 | 来源标识（如歌单 ID、专辑 ID、推荐场景 ID `daily` / `rediscover`） |
| `clientType` | `'android' \| 'ios' \| 'web'` | 是 | 客户端平台 |
| `isOfflinePlay` | `boolean` | 是 | 播放发生时是否处于离线缓存模式 |

### 4.4 离线采集与补报机制（`music-app` & Web）
- **`music-app`**：
  - 在 `expo-sqlite` 新增本地待上报队列 `pending_play_events`（按 `serverUrl + userId` 隔离）。
  - 会话结束（或 App 进入后台且已累计 `>= 10s` 时先做本地 checkpoint）写入 SQLite，保证杀进程不丢数据。
  - 联网状态恢复、App 启动、或队列累计满 5 条时，通过 `POST /api/play-events/batch` 批量上报（单批上限 50 条）；服务端返回已接受/已去重的 `clientEventId` 列表后，客户端删除本地已确认记录。
  - 若遇到网络失败，采用指数退避重试，保留未确认记录最长 30 天。
- **Web 端**：
  - 正常切歌/播完直接调用 `POST /api/play-events/batch` 上报。
  - 页面关闭或切后台（`visibilitychange` / `pagehide`）时通过 `navigator.sendBeacon` 或 `fetch(..., { keepalive: true })` 补报当前未结算会话。

---

## 5. 数据模型与存储架构设计

### 5.1 存储选型建议
`musicServer` 当前使用 `@seald-io/nedb`（纯文件 NeDB）存储 `libraryModel`、`albumModel`、`playlistModel`。针对播放统计与推荐场景，有两种落地方案：

- **方案 A（推荐）：引入轻量嵌入式 SQLite（Node 24 内置 `node:sqlite` 或 `better-sqlite3`）独立存放分析库 `analytics.db`**
  - 优势：原生支持 `GROUP BY`、时间窗口聚合、多列复合索引、事务批量写入与 `UNIQUE(user_id, client_event_id)` 幂等约束；数万至数十万条播放流水查询保持毫秒级，不拖慢现有 NeDB 曲库文件压缩。
  - 兼容：现有 `libraryModel` / `albumModel` / `playlistModel` 保持零改动，仅在聚合返回时与曲库元数据做内存 Join。
- **方案 B（零新依赖备选）：沿用 `@seald-io/nedb` 新增独立集合 + 内存预聚合索引**
  - 适用于数据量较小（单实例 < 10 万条流水）场景，但复杂多维时间范围聚合需全量扫描内存计算，长期可维护性弱于 SQLite。

> 建议优先采用 **方案 A（独立 `analytics.db`）**，并在仓库中做好 schema migration 版本管理。

### 5.2 核心表结构设计

1. **`play_events`（全量播放会话流水表）**
   - 主键 / 唯一约束：`UNIQUE(user_id, client_event_id)`
   - 核心字段：`id`, `user_id`, `client_event_id`, `music_id`, `album_id`, `started_at`, `ended_at`, `local_date`（`YYYY-MM-DD`，按客户端时区预计算）, `local_hour`（`0-23`）, `local_weekday`（`0-6`）, `played_ms`, `track_duration_ms`, `completion_rate`, `is_effective_play`, `is_quick_skip`, `end_reason`, `source_type`, `source_id`, `client_type`, `is_offline_play`, `created_at`。
   - 索引：`(user_id, started_at DESC)`、`(user_id, music_id, started_at DESC)`、`(user_id, local_date)`、`(user_id, local_hour)`。

2. **`user_track_stats`（用户-歌曲预聚合表，增量更新）**
   - 联合主键：`(user_id, music_id)`
   - 核心字段：`total_play_count`（有效播放次数）, `total_session_count`（总会话数）, `total_played_ms`, `complete_count`, `quick_skip_count`, `avg_completion_rate`, `first_played_at`, `last_played_at`, `last_skipped_at`, `hour_buckets_json`（24 小时播放分布计数数组，长度为 24）。
   - 作用：推荐计算、热度榜与久未重温无需每次全表扫描 `play_events`。

3. **`recommendation_snapshots`（推荐歌单快照表）**
   - 联合主键：`(user_id, scene_type, snapshot_key)`（例如 `daily` + `2026-12-20`，`time_slot` + `2026-12-20_night`）
   - 核心字段：`music_ids_json`（有序曲目列表及每首推荐理由 `reason`）, `seed`, `generated_at`, `expires_at`。
   - 作用：保证同一天内多端（App 与 Web）看到的「每日推荐」一致，同时支持用户点击「换一批」生成新 `seed` 刷新。

4. **`user_pinned_recommendations`（用户收藏/Pin 推荐歌单表）**
   - 联合主键：`(user_id, playlist_id)`（如 `rec:daily`、`rec:top_played:7d`、`rec:rediscover`、`rec:time_slot`、`rec:unheard_explore`）
   - 核心字段：`user_id`, `playlist_id`, `scene_type`, `pinned_at`, `sort_order`。
   - 作用：记录每个用户手动收藏（Pin）到首页的推荐歌单及展示顺序，多端（App / Web）实时同步。取消收藏仅移除 Pin 关系，不影响推荐页中该推荐歌单的正常展示与刷新。

### 5.3 统一歌单模型（Unified Playlist Contract）
推荐歌单与用户自建歌单在领域模型和前端数据结构上统一抽象为 `Playlist`，避免重复维护两套歌单详情与播放逻辑：

```ts
export type PlaylistKind = 'user' | 'recommended';
export type RecommendationScene =
  | 'daily'
  | 'top_played'
  | 'rediscover'
  | 'time_slot'
  | 'unheard_explore';

export interface UnifiedPlaylist {
  id: string; // 用户歌单为原 UUID；推荐歌单使用语义 ID，如 "rec:daily"
  kind: PlaylistKind;
  name: string;
  description?: string;
  musicIds: string[];
  songs?: Music[];
  songReasons?: Record<string, string>; // 仅推荐歌单：musicId -> 推荐理由标签
  scene?: RecommendationScene;          // 仅推荐歌单
  pinned?: boolean;                     // 仅推荐歌单：是否已手动收藏到首页
  pinnedAt?: number;                    // 收藏时间戳，用于首页收藏区排序
  refreshable?: boolean;                // 仅推荐歌单：是否支持「换一批」
  updatedAt: string;
}
```

- **收藏（Pin） vs 另存为普通歌单**：
  - **收藏（Pin）**：将动态推荐歌单固定到首页歌单区（与用户歌单共用列表 Item UI），曲目仍随推荐规则自动更新。
  - **另存为普通歌单（可选扩展）**：在推荐歌单详情页支持将当前一期曲目快照复制生成一条 `kind: 'user'` 的静态歌单，永久保留该期选曲。

---

## 6. 五大推荐歌单算法与刷新策略

所有推荐歌单均基于曲库实际有效歌曲（自动过滤已删除曲目），按 `UnifiedPlaylist` 统一歌单模型返回，并通过 `songReasons` 为每首歌曲附带简短可读的推荐标签（如「常听歌手」「完播率 96%」「已 42 天未重温」「深夜常听」）。

### 6.1 每日推荐 / 猜你喜欢（`daily`，默认 20 首）
- **目标**：兼顾「熟悉感」与「新鲜感」，每天打开都有顺耳且不腻的歌单。
- **组成配比**：
  - **核心偏好曲（40%）**：综合近期播放频次（时间衰减半衰期 14 天）、高完播率（`>= 0.8`）、歌单收藏加分，并扣除近期 `quick_skip_count` 惩罚；排除过去 24 小时内刚放过的歌。
  - **久未重温曲（20%）**：历史有效播放 `>= 3` 次且近 14~30 天未听的高完播歌曲。
  - **关联探索曲（40%）**：来自用户高频歌手、高频专辑或高频流派/年代中尚未听过（或仅听过 1 次）的歌曲。
- **打散约束**：同一歌手最多连续出现 1 首、整份 20 首中同一歌手不超过 3 首、同一专辑不超过 2 首。
- **刷新策略**：按用户本地日期每日 `00:00` 自动刷新并缓存快照；支持手动点击「换一批」（更换随机扰动种子重新抽取）。

### 6.2 最近常听 / 热度榜（`top_played`，默认 30 首）
- **子维度切换**：支持 `近 7 天（7d）`、`近 30 天（30d）`、`全部历史（all）`。
- **排序公式**：`score = effectivePlayCount * 1.0 + completeCount * 0.4 + (totalPlayedMs / 180_000) * 0.2 - quickSkipCount * 0.5`，同分按 `lastPlayedAt` 倒序。
- **刷新策略**：实时基于统计数据计算（可做 1 分钟短期缓存）。

### 6.3 久未重温 / 尘封好歌（`rediscover`，默认 20 首）
- **入选条件**：历史有效播放次数 `>= 3` 次（或平均完播率 `>= 0.75` 且有效播放 `>= 2` 次），且距离上次有效播放已超过 **21 天**（数据不足时自动降级放宽至 7 天）。
- **排序权重**：历史喜爱度（播放次数 × 平均完播率）× 沉睡天数对数加权 `ln(1 + dormantDays)`，优先捞出「以前很爱听但确实忘了很久」的歌。
- **刷新策略**：每日刷新，支持「换一批」。

### 6.4 时段偏好推荐（`time_slot`，默认 20 首）
- **时段划分（按客户端本地小时 `local_hour`）**：
  - 清晨通勤：`06:00 - 10:59`（`morning`）
  - 午间工作：`11:00 - 17:59`（`afternoon`）
  - 傍晚放松：`18:00 - 21:59`（`evening`）
  - 深夜静听：`22:00 - 05:59`（`late_night`）
- **推荐逻辑**：统计用户在当前时段内的歌曲播放占比、常听歌手与流派偏好；优先推荐在该时段播放占比高、完播率高的歌曲，并混入 30% 同歌手/同流派的候选曲。
- **冷启动兜底**：若当前时段历史有效播放 `< 10` 条，自动回退为「全局高完播偏好 + 轻度随机探索」，并标注「正在学习你的该时段偏好」。

### 6.5 探索未听曲库（`unheard_explore`，默认 20 首）
- **入选条件**：`user_track_stats` 中有效播放次数 `=== 0` 的曲库歌曲（排除被用户多次快速跳过的歌曲）。
- **匹配权重**：
  - 命中用户 Top 歌手（+3.0）
  - 命中用户常听专辑的其余曲目（+2.5）
  - 命中用户偏好流派 `genre`（+1.5）或偏好年代 `year` ±3 年内（+1.0）
  - 叠加少量随机扰动，保证每次「换一批」都能挖掘到不同的新歌。

### 6.6 全局冷启动策略
当新用户累计有效播放 `< 5` 首时：
- 「每日推荐」「探索未听曲库」从曲库中按专辑/歌手均衡抽样生成「曲库初探」列表，并提示「多听几首歌后将为你生成个性化推荐」。
- 「最近常听」「久未重温」展示引导空态，不返回报错。

---

## 7. 完整统计看板与月度/年度回顾

### 7.1 核心总览指标（支持时间范围筛选：`7天 / 30天 / 本月 / 今年 / 全部`）
- 累计听歌时长（小时 / 分钟）与环比变化
- 有效播放次数、累计听过的不同歌曲数 / 歌手数 / 专辑数
- 平均完播率、最活跃听歌时段（如「22:00 - 23:00」）
- 连续听歌天数（Streak）与活跃听歌天数

### 7.2 可视化图表模块
1. **听歌趋势图**：
   - `7天 / 30天` 按日柱状图/折线图（展示每日听歌时长与播放次数，支持点击查看当日详情）。
   - `今年 / 全部` 按月趋势图。
2. **24 小时听歌时段分布**：
   - 展示 `00:00 ~ 23:00` 各小时累计播放量/时长分布，高亮峰值时段，直观呼应「时段偏好推荐」。
3. **Top 排行榜（支持切换歌曲 / 歌手 / 专辑）**：
   - 展示 Top 10 / Top 50，包含封面、播放次数、累计听歌时长与占比条；点击歌曲直接播放，点击歌手/专辑跳转对应详情页。

### 7.3 完整播放历史流水
- 按时间倒序分页展示（按日期分组，如「今天」「昨天」「12 月 18 日」）。
- 每条显示歌曲封面、歌名、歌手、播放时间、实际听歌时长/完播标签、来源端图标（Android / iOS / Web / 离线）。
- **隐私与数据管理**：支持单条左滑/长按删除记录，以及清空指定时间范围或全部播放记录（删除后同步重算受影响曲目的 `user_track_stats`）。

### 7.4 月度 / 年度听歌回顾报告
- **触发与入口**：统计看板顶部提供「月度回顾 / 年度回顾」卡片入口，可切换查看任意有数据的历史月份（`YYYY-MM`）或年份（`YYYY`）。
- **报告核心内容**：
  - 本期总听歌时长、总播放次数、听过的歌曲/歌手总数、最晚听歌记录（深夜之星）与听歌最多的一天。
  - 年度/月度单曲 TOP 5、年度/月度歌手 TOP 5、年度/月度专辑 TOP 3。
  - 最爱流派/年代分布与个人听歌时段画像标签（如「深夜沉浸派」「专辑完整听众」）。
  - 一键将「本期 TOP 20」加入播放队列或保存为正式歌单。

---

## 8. 服务端 REST API 契约设计

所有接口统一遵循 `musicServer` 现有 `/api/*` 风格，携带用户凭据后由中间件注入 `ctx.state.userId`。

| 分类 | 方法与路径 | 说明 |
| --- | --- | --- |
| **身份** | `GET /api/auth/me` | 返回当前 Token 对应的 `{ userId, displayName, authMode }` |
| **事件上报** | `POST /api/play-events/batch` | 批量上报播放会话（单次最多 50 条），按 `(userId, clientEventId)` 幂等去重，返回 `{ acceptedIds, duplicateIds }` |
| **历史流水** | `GET /api/play-events?page=0&limit=30&musicId=` | 分页获取当前用户完整播放历史 |
| **历史删除** | `DELETE /api/play-events/:eventId` | 删除单条播放记录并更新聚合统计 |
| **数据清空** | `DELETE /api/play-events?before=&all=true` | 按时间范围或全部清空当前用户播放数据 |
| **统计总览** | `GET /api/stats/overview?range=7d\|30d\|month\|year\|all` | 获取总时长、次数、曲目/歌手数、完播率、趋势序列与 24h 分布 |
| **排行榜** | `GET /api/stats/top?type=songs\|artists\|albums&range=...&limit=30` | 获取 Top 歌曲 / 歌手 / 专辑排行 |
| **回顾报告** | `GET /api/reports/summary?period=month\|year&value=2026-12` | 获取指定月度或年度回顾报告数据 |
| **推荐歌单总览** | `GET /api/recommendations/overview?localHour=20&localDate=2026-12-20` | 一次返回五大推荐歌单的 `UnifiedPlaylist` 摘要（含封面曲目、标题、副标题、`pinned` 状态与前几首预览），供首页卡片区与推荐页使用 |
| **推荐歌单详情** | `GET /api/recommendations/:scene?range=7d&refresh=false&limit=20` | 按 `UnifiedPlaylist` 结构返回指定推荐歌单完整曲目、`songReasons` 与 `pinned` 状态；`refresh=true` 触发换一批 |
| **收藏 / Pin 推荐歌单** | `POST /api/recommendations/:scene/pin` | 将指定推荐歌单收藏（Pin）到当前用户首页歌单区，返回最新 `pinned` 状态与 `pinnedAt` |
| **取消收藏推荐歌单** | `DELETE /api/recommendations/:scene/pin` | 取消该推荐歌单的首页 Pin 状态（不影响推荐页中正常展示） |
| **统一歌单列表** | `GET /api/playlists?includePinnedRecommendations=true` | 支持附带返回当前用户已收藏（Pin）的推荐歌单摘要（`kind: 'recommended'`），与用户歌单（`kind: 'user'`）统一渲染 |

---

## 9. 端侧信息架构与 UI 交互规范

### 9.1 `music-app`（React Native / Expo）
1. **底部 Tab 保持不变**：仍为「首页 / 专辑 / 搜索」3 个 Tab，不增加底部导航层级。
2. **首页（`src/app/(tabs)/index.tsx`）自上而下的三段式结构**：
   - **第一段：推荐歌单横向卡片区（顶部）**
     - 所有推荐歌单以**带固定间距的横向滑动卡片（Card）模式**展示（如圆角大卡片、封面拼图/主色渐变背景、标题、副标题、右下角快捷播放按钮），在视觉形态上明确区分于下方的歌单列表 Item。
     - **右滑到底的末端卡片（或区块右侧「更多」触发区）**：显示「更多推荐 & 听歌统计」入口卡片，点击/继续右滑进入独立的**推荐页（推荐广场）**。
   - **第二段：已收藏（Pin）的推荐歌单（位于推荐卡片区之下）**
     - 展示用户手动收藏（Pin）的推荐歌单，**与下方用户歌单完全共用同一种列表 Item UI**（封面缩略图 + 歌单名 + 曲目数/副标题，可附带一个克制的「推荐」小角标以区分动态来源）。
     - 若用户尚未收藏任何推荐歌单，则此区域不占位，直接衔接到用户歌单列表。
     - 长按或通过右侧更多菜单支持「取消收藏（取消 Pin）」。
   - **第三段：用户自建歌单列表**
     - 沿用现有用户歌单列表 Item UI 与新建/编辑/删除交互，排在已收藏的推荐歌单之下（二者同属首页「歌单」列表区域，视觉完全统一）。
3. **独立推荐页（推荐广场，`src/app/recommendations/index.tsx`）**：
   - **入口**：由首页推荐卡片区右滑「更多」进入。
   - **页面规划**：
     - **顶部：听歌统计入口卡片**：展示当前用户近期听歌概览（如本周听歌时长、播放次数与最常听时段摘要），点击进入完整统计看板（`src/app/stats/index.tsx`）；同时提供快捷跳转至「播放历史」与「月/年回顾」。
     - **主体：全部推荐歌单集合**：以规整的卡片/网格布局完整展示全部五大推荐歌单（每日推荐、时段偏好推荐、最近常听/热度榜、久未重温、探索未听曲库），每张卡片均提供「一键播放」与「收藏 / 已收藏（Pin 到首页）」切换按钮。
4. **统一歌单详情页复用（`src/app/playlist/[id].tsx`）**：
   - 推荐歌单与用户歌单共用同一套歌单详情页框架（头部封面、标题、简介、播放全部、曲目列表与长按操作菜单）。
   - 根据 `playlist.kind === 'recommended'` 差异化渲染操作栏：
     - 展示「收藏到首页 / 已收藏（Pin）」开关按钮与「换一批」刷新按钮（热度榜场景支持切换 `7天 / 30天 / 历史`）；
     - 每首歌曲行副标题区域可展示简短推荐理由标签（来自 `songReasons[music.id]`）；
     - 更多菜单提供「另存为普通歌单」选项；隐藏用户歌单专属的「重命名 / 删除歌单 / 移除单曲」操作。
5. **统计看板二级页面（均由推荐页统计入口进入）**：
   - `src/app/stats/index.tsx`：完整统计看板页（时间范围分段控件 + 核心指标卡 + 趋势图 + 24h 时段分布图 + Top 歌曲/歌手/专辑榜 + 完整播放历史入口 + 月/年回顾入口）。
   - `src/app/stats/history.tsx`：完整播放历史流水页（按日期分组，支持单条删除与清空）。
   - `src/app/stats/report.tsx`：月度/年度听歌回顾卡片页（支持切换月份/年份、一键存为歌单）。
6. **响应式与主题约束**：
   - 全页面接入 `useThemeColors()`（完整支持浅色/深色主题）与 `useResponsiveLayout()`（平板/横屏居中限宽、推荐页自适应多列卡片网格）。
   - 离线状态下：首页推荐卡片与已 Pin 推荐歌单读取最近一次本地缓存快照并标记「离线快照」，本地播放继续写入 `pending_play_events`。

### 9.2 `musicServer` Web 端
- **首页/主视图对齐 App 结构**：顶部以带间距卡片区展示推荐歌单（附「更多」进入推荐页），下方歌单列表区统一展示「已收藏（Pin）的推荐歌单 + 用户自建歌单」（共用列表项样式，收藏推荐排在用户歌单之上）。
- **推荐页与统计入口**：独立推荐页集中展示全部五大推荐歌单（含收藏 Pin、换一批、播放全部）及听歌统计看板入口，复刻统一歌单详情页展示。
- 播放组件接入与 App 一致的会话采集器（`playedMs` 累计、切歌/播完/`pagehide` 上报），确保 Web 与 App 听歌数据与收藏状态实时互通。

---

## 10. 分阶段落地计划与验收标准

### Phase 1：多用户身份与全量播放采集底座
- **服务端**：升级 `authMiddleware` 支持多用户 Token 映射与 `GET /api/auth/me`；建立 `analytics.db`（`play_events` + `user_track_stats`）及 `POST /api/play-events/batch`、历史查询/删除接口。
- **客户端（App + Web）**：封装播放会话追踪器（精准统计 `PLAYING` 累计时长、来源入口、结束原因、Seek 不虚增）；`music-app` 落地 SQLite 离线事件队列与联网补报。
- **验收标准**：
  - 同一 `clientEventId` 重复提交 3 次仅计 1 次播放。
  - 暂停 5 分钟或反复拖动进度条后，`playedMs` 仍准确反映真实播放秒数。
  - App 断网离线播放 3 首歌，恢复网络后自动补报至服务端，Web 端立即查到对应历史。
  - 两个不同 Token 用户的数据完全隔离，互不可见。

### Phase 2：统一歌单模型、五大推荐引擎与首页/推荐页接入
- **服务端**：落地 `UnifiedPlaylist` 契约、`recommendation_snapshots` 与 `user_pinned_recommendations`；实现五大推荐算法、换一批、冷启动兜底及 Pin 收藏/取消收藏接口。
- **客户端（App + Web）**：
  - 首页顶部上线带间距横向滑动的推荐歌单卡片区，右滑「更多」跳转至独立推荐页；
  - 首页推荐卡片区下方依次展示已收藏（Pin）的推荐歌单与用户自建歌单，二者共用同一列表 Item UI；
  - 推荐歌单详情复用统一歌单详情页，支持收藏（Pin）、换一批与另存为普通歌单。
- **验收标准**：
  - 同一天内 App 与 Web 端「每日推荐」曲目顺序一致；点击「换一批」后列表刷新且歌手打散规则生效。
  - 在推荐页或推荐歌单详情页点击「收藏（Pin）」后，该推荐歌单立即出现在首页推荐卡片区下方且与用户歌单共用列表 UI，Web 与 App 状态同步；取消收藏后从首页列表移除。
  - 快速跳过（`<15s`）的歌曲在后续推荐中权重下降；新用户 0 播放记录时各推荐场景正常返回兜底内容或空态引导。

### Phase 3：完整统计看板与月度/年度回顾
- **服务端**：实现 `/api/stats/overview`、`/api/stats/top`、`/api/reports/summary` 聚合接口与单元测试。
- **客户端（App + Web）**：在独立推荐页接入统计概览入口卡片，上线完整统计看板页（指标卡、趋势图、24h 分布、Top 排行）、完整播放历史管理页与月度/年度回顾报告页。
- **验收标准**：
  - 首页右滑推荐卡片区「更多」进入推荐页后，可直观看到全部推荐歌单与听歌统计入口。
  - 切换 `7天 / 30天 / 本月 / 今年 / 全部` 时，各指标、图表与 Top 排行数据与 `play_events` 原始流水核对一致。
  - 删除单条播放历史后，总时长、播放次数与排行榜计数同步回退。
  - 月度/年度回顾支持一键将 Top 曲目保存为正式歌单，并可在 `music-app` 与 Web 端正常播放。
