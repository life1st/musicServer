# 推荐系统技术分享文档

- **文档定位**：架构设计与算法实现深度拆解（面向研发团队技术分享 / 代码评审）
- **代码基准**：`mies/music/musicServer`（HEAD `2f25366`，推荐与语义模块最新演进提交 `ecffacf`）
- **需求基线**：`docs/playback-analytics-and-recommendations-prd.md`（Draft v1.1）与 Git 演进记录
- **最后更新**：2026-12-23

> **一句话架构总结**：`musicServer` 面向个人自托管曲库（百首至数万首规模），不依赖重型深度学习集群，而是通过 **「全量行为采集 + LLM 闭集语义标签 + 确定性多路打分 + 贪心打散 + 分级快照缓存」** 五层协同，在纯 Node.js + NeDB 环境下实现毫秒级、多用户隔离、可解释且覆盖冷启动与无限电台的音乐推荐系统。

---

## 一、需求来源与系统演进脉络

### 1.1 核心需求来源

系统的初始需求来源于 `docs/playback-analytics-and-recommendations-prd.md`（2026-12-20），聚焦个人音乐曲库增长后的三大痛点：

1. **行为沉淀**：在 `music-app`（含离线播放场景）与 Web 端统一采集真实听歌行为，避免跨端与断网导致数据断层。
2. **个人洞察**：构建多用户隔离的统计看板、24 小时时段分布、Top 排行榜与月/年回顾。
3. **盘活曲库**：基于播放频次、完播率、快速跳过负反馈与时段习惯生成推荐列表，并复用于统一歌单模型（`UnifiedPlaylist`），支持首页卡片展示与手动收藏（Pin）。

随着 Phase 1–3 基础能力落地，在实际使用中暴露出**纯行为 + 原始 ID3 标签的两大瓶颈**：
- **元数据粗糙**：本地音频文件的 ID3 `genre` 字段大量缺失或格式混乱（如 `Pop`、`Mandopop`、`流行` 并存），无法支撑细粒度风格匹配与氛围过滤。
- **冷启动与长尾盲区**：零播放曲目与小众歌手难以仅靠歌手/专辑共现被召回，且连播电台容易在相近歌手下发生情绪/能量断层（例如深夜慢歌后突然切入高能舞曲）。

因此系统在 2026-12-22 至 2026-12-23 演进出**语义标签体系（Closed Taxonomy）**、**曲库遗珠（`hidden_gems`）**、**流派精选（`genre/:genre`）**、**实时无限电台（`radio-next`）** 以及完整的 **Web/CLI/API 语义治理闭环**。

### 1.2 系统演进时间线（基于 Git 提交追溯）

```mermaid
flowchart LR
    P1["阶段一：行为与基础推荐<br/>2026-12-20<br/>fcc9257 / 5f3c519 / a54cfa7 / ef0d71a"] --> P2["阶段二：语义理解与实时电台<br/>2026-12-22<br/>ea1007f"]
    P2 --> P3["阶段三：语义治理与工程闭环<br/>2026-12-22 ~ 12-23<br/>f22051d / a08d796 / 45bf85b / ecffacf"]

    P1_D["• 多用户鉴权与 userId 隔离<br/>• PlayEvent 幂等采集与预聚合<br/>• 5 大基础推荐场景 + Pin 收藏<br/>• 统计看板与 Web 端对齐"] -.-> P1
    P2_D["• 17 主流派 / 53 子流派闭集词表<br/>• 语义画像与曲目相似度引擎<br/>• 新增 hidden_gems / genre / radio-next<br/>• CLI export/tag/import 流水线"] -.-> P2
    P3_D["• Web 语义维护页 + 人工标签保护<br/>• bulk-import 热写入 + push/pull CLI<br/>• 改元数据 ID 变更自动迁移标签<br/>• 服务端内置并发 AI 自动打标"] -.-> P3
```

### 1.3 PRD 规划与当前代码实现的真实差异对照

为了保证分享内容**真实可追溯**，下表显式列出当前代码相对于初版 PRD（v1.1）的架构调整与扩展：

| 维度 | PRD v1.1 初始规划 | 当前代码真实实现 | 变更依据与代码出处 |
| --- | --- | --- | --- |
| **存储引擎** | 建议引入独立 SQLite（`analytics.db`） | 全量沿用 `@seald-io/nedb` 独立集合文件 | 提交 `df10a91` 为规避 NAS/Docker 挂载下的 SQLite WAL 兼容与锁问题，统一回归 `@seald-io/nedb`（见 `src/model/playEventsModel.ts`、`recommendationsModel.ts`、`trackSemanticsModel.ts`） |
| **推荐场景数量** | 5 类固定场景 | **6 类固定场景** + **17 类动态流派精选** + **实时无限电台** | 提交 `ea1007f` 新增 `hidden_gems`、`GET /api/recommendations/genre/:genre`、`POST /api/recommendations/radio-next` |
| **Pin 收藏列表接口** | `GET /api/playlists?includePinnedRecommendations=true` | 独立接口 `GET /api/recommendations/pinned` | `src/routers/apis/playlistApi.ts` 保持纯用户歌单职责，Pin 推荐由 `src/routers/apis/recommendationsApi.ts` 单独提供，解耦路由 |
| **核心偏好桶信号** | 提及「歌单收藏加分」 | 当前仅使用播放衰减 + 完播率 - 跳过惩罚 | `generateDailyRecommendations`（`src/utils/recommendations.ts:296-310`）暂未 Join `playlistModel`，留作后续增强项 |

---

## 二、总体架构与模块资产地图

### 2.1 分层架构图

```mermaid
flowchart TB
    subgraph Client["1. 客户端与交互层"]
        WebRec["Web 推荐与统计页<br/>Pages/Recommendations.tsx<br/>Components/RecommendationsHomeSection.tsx"]
        WebPlayer["Web 播放器 & 追踪器<br/>Components/Player/index.tsx<br/>utils/playTracker.ts"]
        WebSem["Web 语义维护页<br/>Pages/SemanticsMaintenance.tsx"]
        App["music-app (Android / iOS)<br/>离线播放队列 + 推荐消费"]
        CLI["CLI 语义流水线<br/>scripts/semanticPipeline.ts"]
    end

    subgraph Gateway["2. 接入与多用户隔离层 (Koa 3)"]
        Auth["authMiddleware<br/>middleware/auth.ts<br/>解析 userId / authMode"]
        RecAPI["recommendationsApi.ts<br/>/api/recommendations/*"]
        PlayAPI["playEventsApi.ts<br/>/api/play-events/*"]
        SemAPI["semanticsApi.ts<br/>/api/semantics/*"]
    end

    subgraph Service["3. 业务编排层"]
        RecSvc["RecommendationsService<br/>controller/recommendations.ts<br/>快照读写 / 种子生成 / 组装 UnifiedPlaylist"]
        TagSvc["SemanticsTaggerService<br/>controller/semanticsTagger.ts<br/>OpenAI 兼容并发打标与取消控制"]
    end

    subgraph Engine["4. 纯函数算法引擎层"]
        RecAlgo["utils/recommendations.ts<br/>8 大推荐生成器 / 偏好映射 / 打散器 / RNG"]
        SemAlgo["utils/semantics.ts<br/>词表校验 / 画像构建 / 相似度 / 时段契合度"]
        AnaAlgo["utils/analytics.ts<br/>会话归一化 / 有效播放判定 / 聚合计算"]
    end

    subgraph Storage["5. 持久化存储层 (@seald-io/nedb)"]
        DB_Lib[("libraryModel<br/>曲库元数据 (全局共享)")]
        DB_Sem[("trackSemanticsModel<br/>语义标签 + 全量内存 Map")]
        DB_Evt[("playEventsModel<br/>全量播放流水 (按 userId)")]
        DB_Stat[("userTrackStatsModel<br/>用户-歌曲预聚合表")]
        DB_Snap[("recommendationSnapshotsModel<br/>userPinnedRecommendationsModel")]
    end

    WebRec & App --> Auth
    WebPlayer --> Auth
    WebSem & CLI --> Auth

    Auth --> RecAPI & PlayAPI & SemAPI
    RecAPI --> RecSvc
    PlayAPI --> DB_Evt
    SemAPI --> TagSvc & DB_Sem

    RecSvc --> RecAlgo
    RecAlgo --> SemAlgo
    TagSvc --> SemAlgo
    DB_Evt --> AnaAlgo --> DB_Stat

    RecSvc --> DB_Lib & DB_Sem & DB_Stat & DB_Evt & DB_Snap
    TagSvc --> DB_Lib & DB_Sem
```

### 2.2 核心代码资产索引

| 层级 | 文件路径 | 核心职责与关键导出 |
| --- | --- | --- |
| **身份隔离** | `src/middleware/auth.ts` | `resolveRequestAuth`、`authMiddleware`、`getRequestUserId` |
| **类型契约** | `src/types/analytics.ts` | `PlayEvent`、`UserTrackStats`、`UnifiedPlaylist`、`RecommendationScene` |
| **类型契约** | `src/types/semantics.ts` | 闭集词表常量（`PRIMARY_GENRES` 等 7 组）、中文映射表、`TrackSemanticsRecord` |
| **行为归一化** | `src/utils/analytics.ts` | `normalizePlayEventInput`、`aggregateTrackStatsFromEvents`、`computeLocalTimeParts` |
| **行为存储** | `src/model/playEventsModel.ts` | `PlayEventsModel.ingestBatch`、`rebuildTrackStats`、`getUserTrackStats`、`getUserEvents` |
| **语义存储** | `src/model/trackSemanticsModel.ts` | `TrackSemanticsModel`（内存 Map 缓存）、`classifyTrackSemanticStatus`、`replaceMusicId` |
| **推荐存储** | `src/model/recommendationsModel.ts` | `RecommendationsModel`（快照 CRUD + Pin 收藏管理） |
| **语义引擎** | `src/utils/semantics.ts` | `validateAndNormalizeSemantics`、`computeTrackSemanticSimilarity`、`buildUserSemanticProfile`、`computeProfileMatchScore`、`getTimeSlotSemanticFit` |
| **推荐引擎** | `src/utils/recommendations.ts` | 6 场景生成器 + `generateGenreMixRecommendations` + `generateRadioNextRecommendations` + `diversifyCandidates` |
| **服务编排** | `src/controller/recommendations.ts` | `RecommendationsService`（快照 TTL、种子策略、数据加载与 DTO 组装） |
| **自动打标** | `src/controller/semanticsTagger.ts` | `SemanticsTaggerService`、`callLlmForBatch`、`collectPendingSemanticTracks` |
| **HTTP 路由** | `src/routers/apis/recommendationsApi.ts`、`playEventsApi.ts`、`semanticsApi.ts` | REST API 参数校验、错误码与响应封装 |
| **CLI 工具** | `scripts/semanticPipeline.ts` | `export` / `pull` / `tag` / `import` / `push` / `stats` 六大运维子命令 |
| **Web 消费** | `src/static/utils/playTracker.ts`、`Components/Player/index.tsx`、`Pages/Recommendations.tsx` | 会话计时上报、无限电台自动续播、推荐广场与 Pin 交互 |

---

## 三、数据底座设计

### 3.1 多用户隔离机制（`src/middleware/auth.ts`）

为兼容单人自托管与家庭多成员共用同一曲库，鉴权中间件支持三种模式（按优先级解析）：

1. **`multi_user` 模式**：配置 `MUSIC_SERVER_USER_TOKENS`（支持 `alice:tok_a,bob:tok_b`、`alice|Alice:tok_a` 或 JSON 对象），使用 `crypto.timingSafeEqual` 防时序攻击比对 Token，精确映射 `userId`。
2. **`single_token` 模式**：仅配置 `MUSIC_SERVER_AUTH_TOKEN`，校验通过后默认 `userId = "default"`，允许通过 `X-Music-User` 请求头细分子用户。
3. **`open` 模式**：未配置任何 Token，直接放行并允许通过 `X-Music-User` 区分本地成员。

**路由隔离策略**：`/api/auth`、`/api/play-events`、`/api/stats`、`/api/recommendations`、`/api/reports` 五类个性化前缀在非 `open` 模式下**读写（含 GET）均强制鉴权**；曲库（`libraryModel`）与语义标签（`trackSemanticsModel`）全局共享，所有行为流水、预聚合统计、推荐快照与 Pin 均以 `userId` 作为第一分区键严格隔离。

### 3.2 行为采集与预聚合流水线

```mermaid
sequenceDiagram
    participant U as 用户播放行为
    participant PT as WebPlayTracker / App队列
    participant API as POST /api/play-events/batch
    participant Norm as normalizePlayEventInput
    participant DB as playEventsModel + userTrackStatsModel

    U->>PT: startTrack / onPlaying / onPaused / finish
    Note over PT: 仅累计 PLAYING 态真实挂钟时间<br/>Seek 不虚增，暂停不计入
    PT->>API: 批量提交 (单批 <= 50 条)<br/>页面关闭走 sendBeacon / keepalive
    API->>Norm: 校验字段 + 计算本地时区 localDate/localHour
    Norm-->>API: 丢弃 <3s 且非 completed 噪音
    API->>DB: 按 (userId, clientEventId) 幂等去重入库
    API->>DB: 对受影响 musicId 触发 rebuildTrackStats
    DB-->>API: 返回 acceptedIds / duplicateIds / ignoredIds
```

**核心行为判定口径**（定义于 `src/utils/analytics.ts:11-16, 138-169`）：

| 语义标签 | 判定条件 | 业务含义与算法用途 |
| --- | --- | --- |
| **噪音丢弃** (`ignored`) | `playedMs < 3_000` 且 `endReason !== 'completed'` | 过滤误触与快速连切，不入库不污染历史 |
| **有效播放** (`isEffectivePlay`) | `endReason === 'completed'` **或** `playedMs >= 30_000` **或** `completionRate >= 0.5` | 兼容短于 30s 的纯音乐/间奏；计入 `totalPlayCount` 与 24h `hourBuckets` |
| **快速跳过** (`isQuickSkip`) | `endReason === 'skipped'` 且 `playedMs < 15_000` 且 `(completionRate === null \|\| completionRate < 0.25)` | 显式负反馈信号，触发推荐降权与过滤 |

每次批量写入（或删除历史记录）后，`PlayEventsModel.rebuildTrackStats` 会拉取该 `(userId, musicId)` 的全量事件重算 `UserTrackStats`（`totalPlayCount`、`completeCount`、`quickSkipCount`、`avgCompletionRate`、`lastEffectivePlayedAt`、长度 24 的 `hourBuckets`），确保单条删除历史后推荐与统计状态**严格一致**，且推荐阶段读取预聚合表即可避免全表扫描。

### 3.3 闭集语义标签体系与数据治理

#### 1. 为什么采用「闭集词表（Closed Taxonomy）」？
如果直接让大模型输出自由文本标签，会出现近义词碎片化（如 `R&B` / `Contemporary R&B` / `节奏布鲁斯`），导致无法做确定性向量相似度计算。因此 `src/types/semantics.ts` 定义了严格的闭集枚举与数值量纲：

| 维度 | 枚举数量 / 取值范围 | 单曲上限 | 说明 |
| --- | --- | --- | --- |
| `primaryGenre` | **17** 种（`pop`, `rock`, `folk`, `country`, `rnb`, `hiphop`, `electronic`, `jazz`, `classical`, `ost`, `acg`, `metal`, `blues`, `soul_funk`, `indie`, `ambient`, `world`） | 1（必填） | 决定流派精选归属与主干相似度 |
| `subGenres` | **53** 种细分曲风（如 `mandopop_ballad`, `city_pop`, `post_rock`, `lofi`, `bossa_nova`） | `MAX_SUB_GENRES = 3` | 细粒度风格区分与推荐理由生成 |
| `moods` | **14** 种情绪（`chill`, `melancholy`, `uplifting`, `energetic`, `lonely` 等） | `MAX_MOODS = 2` | 情绪 Jaccard 匹配与时段氛围判定 |
| `scenes` | **10** 种场景（`late_night`, `commute`, `focus`, `workout`, `sleep` 等） | `MAX_SCENES = 2` | 时段推荐氛围门控 |
| `energy` / `valence` / `tempo` | 整数 `1 ~ 5`（能量 / 情绪明亮度 / 节奏快慢） | 各 1 | 构成三维连续听感空间，用于距离计算与能量断层惩罚 |
| `language` / `vocalType` / `era` | 7 语种 / 5 人声类型 / 7 年代 | 各 1 | 防止纯器乐/不同语种误匹配 |
| `confidence` | 浮点 `0.0 ~ 1.0` | 1 | 模型自评置信度，非歌曲音频（Intro/Skit/乱码）要求 `<= 0.45` |

所有写入入口（内置自动打标、CLI 导入、HTTP `bulk-import`、Web 手动保存）均强制经过 `validateAndNormalizeSemantics`（`src/utils/semantics.ts:193-324`）执行**别名归一化**（如 `C-Pop -> mandopop`、`R&B -> rnb`）、**非法词丢弃**与**数值钳位**。

#### 2. 语义标签状态机与防覆盖保护

```mermaid
stateDiagram-v2
    [*] --> untagged: 新曲入库
    untagged --> ok: LLM 打标且 confidence >= 0.5
    untagged --> low_confidence: LLM 打标且 confidence < 0.5
    untagged --> manual: Web 手动编辑 (confidence=1.0)
    ok --> stale: 修改歌曲元数据导致 metaHash 变更
    low_confidence --> stale: 修改歌曲元数据导致 metaHash 变更
    stale --> ok: 增量重标 (untagged_stale / missing)
    low_confidence --> ok: 补标 (scope=missing) 或人工精修
    ok --> manual: Web 手动精修
    low_confidence --> manual: Web 手动精修
    stale --> manual: Web 手动精修
    manual --> manual: 批量写入默认 preserveManual=true 跳过覆盖
```

- **增量感知（`metaHash`）**：`computeTrackMetaHash` 对 `title|artist|album|year|genre` 取 SHA-1 前 16 位；元数据修改后状态自动变为 `stale`，无需全库重跑。
- **按专辑分组批处理（`buildAlbumGroupedBatches`）**：将同一专辑的歌曲尽量打包在同一批（默认 25 首）提交给 LLM，提供专辑上下文的同时在 System Prompt 中强制约束「逐首按实际编曲与节奏打标，禁止整张专辑套模板」。
- **ID 变更自动迁移**：当用户通过 `updateMeta` 修改音频标签导致文件内容哈希（`music.id`）变化时，`src/controller/library.ts:1074` 自动调用 `trackSemanticsModel.replaceMusicId(oldId, newId)` 迁移语义记录，避免标签丢失。
- **三条写入链路并存**：
  1. **服务端内嵌自动打标**：`POST /api/semantics/auto-tag/start`（`SemanticsTaggerService`，支持并发度 `1..5`、3 次指数退避重试、`AbortController` 取消）。
  2. **离线 / 零账单 Agent 维护**：`scripts/semanticPipeline.ts` 提供 `pull`（从线上拉取待标批次）与 `push`（分片调用 `POST /api/semantics/bulk-import`，单次上限 500 条热写入，立即刷新内存 `cache`）。
  3. **Web 人工精修**：`PUT /api/semantics/tracks/:musicId`，写入 `source: 'manual', confidence: 1`，受 `preserveManual` 永久保护。

---

## 四、核心推荐算法深度拆解

### 4.1 五大公共基础原语

#### 原语 1：用户基础偏好建模（`buildPreferenceMaps`，`src/utils/recommendations.ts:191-240`）
遍历用户全部 `UserTrackStats`，计算单曲行为正向权重：

$$w_{\text{track}} = \max\!\Big(0,\; \text{totalPlayCount} \times (0.5 + 0.5 \times \text{avgCompletionRate}) - \text{quickSkipCount} \times 0.4\Big)$$

将该权重累加至 `artistAffinity`、`albumAffinity`、`genreAffinity` 三个 Map，并按权重加权平均计算出用户的偏好年代 `preferredYear`（四舍五入至整数年份）。

#### 原语 2：用户语义画像与匹配分（`buildUserSemanticProfile` & `computeProfileMatchScore`，`src/utils/semantics.ts:534-664`）
在行为权重基础上乘以语义置信度因子，避免低置信度音频污染画像：

$$w_{\text{sem}} = w_{\text{track}} \times \max(0.25,\; \text{confidence})$$

汇总得到用户在主/子流派、情绪、场景、语种上的概率分布，以及三维听感重心 $(\overline{E}, \overline{V}, \overline{T})$。对任意候选曲 $c$，其与用户画像的匹配分定义为：

$$S_{\text{profile}}(c) = \big(1.1\, p_{\text{primary}} + 1.4\, p_{\text{sub}} + 0.65\, p_{\text{mood}} + 0.45\, s_{\text{vec}} + 0.25\, p_{\text{lang}}\big) \times \max(0.3,\; \text{conf}_c)$$

其中三维听感匹配度 $s_{\text{vec}} = \max\!\left(0,\; 1 - \frac{|E_c - \overline{E}| + |V_c - \overline{V}| + |T_c - \overline{T}|}{12}\right)$（因为每个维度最大差为 4，三维平均差除以 4 归一化至 $[0,1]$）。输出量纲天然落在 $[0, \sim 3.5]$，可直接与歌手/专辑亲和度分值无量纲冲突地相加，并自动挑出占比最高的细分维度生成可读理由（如 `偏好曲风 · 华语抒情`、`偏好氛围 · 松弛舒缓`）。

#### 原语 3：曲目间语义相似度（`computeTrackSemanticSimilarity`，`src/utils/semantics.ts:496-520`）
用于「时段推荐跨歌手扩展」与「无限电台」，取值严格钳位在 $[0, 1]$：

$$\text{Sim}(a, b) = \operatorname{clamp}_{[0,1]}\!\Big(0.25\, I_{\text{primary}} + 0.25\, J_{\text{sub}} + 0.25\, s_{\text{vec}}(a,b) + 0.15\, J_{\text{mood}} + 0.10\, s_{\text{lv}} - P_{\text{energy}}\Big)$$

- $J_{\text{sub}}, J_{\text{mood}}$ 为集合 Jaccard 相似度（交集 / 并集）；
- $s_{\text{lv}} = 0.6 \cdot I_{\text{lang}} + 0.4 \cdot I_{\text{vocal}}$；
- **关键工程防线（能量差硬惩罚）**：当 $|E_a - E_b| \ge 3$ 时，$P_{\text{energy}} = 0.15$。这直接解决了「两首歌同为华语流行，但一首是 `energy=5` 的高能舞曲、一首是 `energy=1` 的深夜慢歌却算出高分」的常见推荐翻车场景。

#### 原语 4：确定性伪随机与「换一批」（`hashStringToSeed` + `createSeededRng`）
- **同一天多端一致**：使用 FNV-1a 哈希将 `${userId}:${scene}:${snapshotKey}` 映射为无符号 32 位种子，再由 Mulberry32 PRNG 生成确定性微扰 `jitter`。因此同一用户在同一天分别打开 Android App 与 Web 端，看到的推荐顺序完全一致。
- **「换一批」刷新**：当请求携带 `refresh=true` 时，将 `baseSeed` 与当前时间戳及 `Math.random()` 异或生成新种子，并覆写快照。

#### 原语 5：三阶段贪心打散器（`diversifyCandidates`，`src/utils/recommendations.ts:130-189`）
为防止推荐列表出现「连播 5 首周杰伦」或「整张专辑刷屏」，所有排序后的候选池均进入三阶段降级贪心选择：
1. **Pass 1（严格模式）**：同时满足 `artistCount < maxPerArtist`、`albumCount < maxPerAlbum`，且**不与上一首同歌手**。
2. **Pass 2（放宽连续）**：若 Pass 1 无解，放宽「不连续同歌手」限制，仍守住歌手与专辑总数上限。
3. **Pass 3（极小曲库兜底）**：曲库极小时回退至任意未选曲目，确保尽量填满 `limit` 不返回空残列表。

---

### 4.2 八大推荐场景与引擎全景对比

| 场景 / 接口 | 默认条数 | 快照 Key 与 TTL | 打散约束 `(歌手, 专辑)` | 支持换一批 | 核心信号与设计定位 |
| --- | --- | --- | --- | --- | --- |
| `daily`（每日推荐） | 20 | `localDate` / **24h** | `(3, 2)` | 是 | 40% 核心偏好 + 20% 久未重温 + 40% 关联探索 |
| `time_slot`（时段偏好） | 20 | `localDate_slot` / **4h** | `(3, 2)` | 是 | 70% 时段直出 + 30% 跨歌手语义扩展 + 氛围门控 |
| `top_played`（最近常听） | 30 | `localDate_range` / **60s** | 不打散 | 否 | `7d` / `30d` / `all` 热度排序，忠实反映真实播放 |
| `rediscover`（久未重温） | 20 | `localDate` / **24h** | `(3, 2)` | 是 | `>= 21d`（自动降级 `7d`）沉睡天数对数加权 |
| `unheard_explore`（探索未听） | 20 | `localDate` / **24h** | `(3, 2)` | 是 | 零播放过滤 + 语义画像与歌手/专辑/年代亲和度 |
| `hidden_gems`（曲库遗珠） | 20 | `localDate` / **12h** | **`(1, 1)`** | 是 | 反哺零播放、小众歌手/流派及未打标曲的盲盒漫游 |
| `genre/:genre`（流派精选） | 20 | `localDate` / **12h** | `(3, 2)` | 是 | 17 大主流派内「行为偏好 + 语义画像 + 置信度」混排 |
| `POST /radio-next`（无限电台） | 5 | **无快照（实时）** | 主轨 `(2, 1)`<br/>探索 `(1, 1)` | 每次实时 | 种子+近期连播语义顺播 + 跳过负反馈惩罚 + 20% 探索槽 |

---

### 4.3 重点算法逻辑拆解

#### 1. 每日推荐（`generateDailyRecommendations`，`src/utils/recommendations.ts:253-385`）

```mermaid
flowchart LR
    In["全量曲库 + UserTrackStats + SemanticsMap"] --> Cold{"totalEffectivePlays < 5 ?"}
    Cold -- "是 (冷启动)" --> CS["coldStartSample<br/>随机均衡抽样 (2, 1) 打散<br/>理由: 曲库初探"]
    Cold -- "否" --> Split["三路分桶打分"]

    Split --> B1["核心偏好桶 (40%)<br/>age >= 24h<br/>14天半衰期衰减 + 完播 - 跳过"]
    Split --> B2["久未重温桶 (20%)<br/>dormant >= 14d<br/>喜爱度 × ln(1 + dormantDays)"]
    Split --> B3["关联探索桶 (40%)<br/>零播放且 quickSkip < 2<br/>歌手/专辑 + 语义画像 + 年代"]

    B1 & B2 & B3 --> Merge["按配额去重合并<br/>不足依次由 core/explore/rediscover 补齐<br/>仍不足由冷启动兜底"]
    Merge --> Div["diversifyCandidates(limit, 3, 2)"]
```

- **核心偏好桶（40%）**：排除 24 小时内刚听过的歌，引入半衰期 $T_{1/2} = 14\text{ 天}$ 的指数衰减：
  $$S_{\text{core}} = \text{totalPlayCount} \times 0.5^{\text{ageMs} / 14\text{d}} + 1.6 \times \text{avgCompletionRate} - 0.9 \times \text{quickSkipCount} + \text{jitter}$$
- **久未重温桶（20%）**：`dormantDays >= 14` 且 `(totalPlayCount >= 2 || avgCompletionRate >= 0.75)`：
  $$S_{\text{redisc}} = \big(\text{totalPlayCount} \times (0.6 + 0.4 \times \text{avgCompletionRate}) - 0.5 \times \text{quickSkipCount}\big) \times \ln(1 + \text{dormantDays}) + \text{jitter}$$
- **关联探索桶（40%）**：融合歌手亲和度（上限 3.0）、专辑亲和度（上限 2.5）、语义画像匹配分（有语义时上限 3.2，无语义时回退至原始流派亲和度上限 1.5）、年代 ±3 年加分（+1.0）与双倍随机扰动。

#### 2. 时段偏好推荐（`generateTimeSlotRecommendations`，`src/utils/recommendations.ts:496-640`）
按客户端本地小时 `localHour` 划分为 4 个时段：清晨通勤（`6–10`）、午间工作（`11–17`）、傍晚放松（`18–21`）、深夜静听（`22–5`）。
- **时段氛围契合度 `getTimeSlotSemanticFit`**：输出范围 `[-1.0, +1.5] × max(0.3, confidence)`。例如深夜时段对 `late_night`/`sleep`/`rainy_day` 场景加 `+0.9`，对 `energy <= 2` 加 `+0.4`，但对 `energy >= 4` 施加 **`-1.0` 硬惩罚**。
- **70% 时段直出 + 30% 跨歌手语义扩展**：从该时段 `hourBuckets` 有播放的曲目中取 Top 8 语义种子，在全库中寻找语义相似度 `>= 0.45` 且 `slotFit >= -0.5`（拦截明显氛围错配）的新曲作为 30% 扩展。
- **冷启动兜底**：若当前时段历史播放 `< 10` 次，自动复用 `generateDailyRecommendations` 结果，并在存在语义标签时叠加 `fit * 1.5` 重排，标注「正在学习你的该时段偏好」或「氛围契合」。

#### 3. 最近常听 / 久未重温 / 探索未听 / 曲库遗珠 / 流派精选
- **`top_played`（最近常听）**：`all` 窗口直接读 `UserTrackStats`，`7d`/`30d` 窗口实时聚合 `recentEvents`（拉取近 31 天流水），统一热度公式：
  $$S_{\text{top}} = 1.0 \times \text{plays} + 0.4 \times \text{completes} + 0.2 \times \frac{\text{playedMs}}{180\,000} - 0.5 \times \text{skips}$$
- **`rediscover`（久未重温）**：入选要求 `totalPlayCount >= 3` 或 `(avgCompletionRate >= 0.75 && totalPlayCount >= 2)`，优先筛 `dormantDays >= 21`，若不足 `min(8, limit)` 自动降级放宽至 `7` 天。
- **`unheard_explore`（探索未听）**：仅纳入零播放且 `quickSkipCount < 2` 的曲目，按「语义高匹配（非熟歌手）> 常听歌手（+3.0）> 常听专辑（+2.5）> 语义匹配 > 原始流派（+1.5）> 偏好年代（+1.0）」分级赋分与归因。
- **`hidden_gems`（曲库遗珠）**：刻意对抗「马太效应」的盲盒算法——播放 0 次得 `2.4`（1 次得 `1.4`），曲库内曲目数 `<= 3` 的小众歌手 `+0.9`，从未听过的歌手 `+0.7`，占比 `<= 8%` 的小众流派 `+0.8`，**未打标或低置信度曲目额外 `+1.2`** 保证长尾不被语义系统饿死，并以 `(1, 1)` 最严打散输出。
- **`genre/:genre`（流派精选）**：通过 `getEffectivePrimaryGenre` 优先使用语义 `primaryGenre`、无语义时回退正则解析原始 ID3 `genre`，在目标流派内融合行为分、语义画像分与置信度，支持 `GET /api/recommendations/genres` 按用户亲和度排序展示可用流派列表。

#### 4. 实时无限电台（`generateRadioNextRecommendations`，`src/utils/recommendations.ts:815-1035`）

这是整个推荐系统中**实时交互闭环最完整**的模块。以下时序图展示了 Web 播放器与服务端电台引擎的协同过程：

```mermaid
sequenceDiagram
    participant Player as Web Player (Player/index.tsx)
    participant API as POST /api/recommendations/radio-next
    participant Radio as generateRadioNextRecommendations
    participant Sem as computeTrackSemanticSimilarity

    Note over Player: infinitePlay=true 且非单曲循环<br/>当队列剩余曲目 <= 2 首时触发
    Player->>API: seedMusicIds=[当前曲], recentPlayedIds=[最近5首]<br/>excludeIds=[当前队列], limit=5, explorationRate=0.2
    API->>Radio: 加载曲库 + 统计 + 近2h播放流水 + 语义Map
    Radio->>Radio: 1. 硬排除 (exclude/seed/skipped)<br/>2. 2h 冷却过滤 + 屏蔽高频快跳曲 (quickSkip>=3 & plays<=1)
    loop 遍历候选曲
        Radio->>Sem: 计算 anchorSim = 0.6*seedSim + 0.4*recentSim
        Radio->>Sem: 若有 recentSkippedIds，计算 maxSkipSim<br/>(>0.6 时惩罚 (maxSkipSim-0.5)*2.2)
        Radio->>Radio: 写入主轨池 (main)<br/>若 anchorSim∈[0.32,0.65) 且 |Δenergy|<=1 且无跳过惩罚 -> 写入探索池 (explore)
    end
    Note over Radio: 候选不足时自动放宽 2h 冷却重算
    Radio->>Radio: 80% 主轨 (2,1)打散 + 20% 探索槽 (1,1)打散
    Radio-->>Player: 返回 5 首推荐曲及 songReasons
    Player->>Player: 去重追加至播放队列<br/>超 100 首时滑动裁剪 (保留当前曲前 20 首历史)
```

**无限电台的三个精妙工程设计**：
1. **双锚点平滑过渡**：`anchorSim = 0.6 * seedSim + 0.4 * recentSim`，既紧贴当前正在听的歌，又兼顾最近 5 首形成的听歌心境，避免单曲切换导致风格剧烈跳变。
2. **受控的 20% 探索槽（Serendipity）**：探索曲并非完全随机，而是严格限定在「相似度中等 `0.32 <= anchorSim < 0.65` 且能量差 `|Δenergy| <= 1`」的安全带内，同时给予零播放曲 `+0.65` 的长尾加分；对于无语义/低置信度冷门曲也留出探索入口（`冷门盲盒 · 曲库遗珠`）。
3. **防死循环与防内存泄漏**：服务端在候选不足 `limit` 时自动放宽 2 小时冷却重算；前端在返回空列表时触发 30s 退避（接口报错 15s 退避），并在队列超过 100 首时自动裁剪早期历史。

---

## 五、工程实现细节、测试验证与演进建议

### 5.1 性能与存储特征
- **内存换延迟**：`TrackSemanticsModel` 启动时全量水合至内存 `Map<string, TrackSemanticsRecord>`（`cacheHydrated`），推荐计算时语义查询为 $O(1)$，零磁盘 I/O。
- **单次计算复杂度**：所有推荐生成器均在一次或两次线性遍历曲库 $O(N)$ + 排序 $O(N \log N)$ 内完成；对于 1,000 ~ 20,000 首的个人曲库，单次冷计算在几十毫秒内完成，命中 NeDB 快照时仅需单键索引查询（`snapshotId` 唯一索引）。
- **数据压缩**：所有 NeDB 集合在非测试环境下配置了 30 分钟自动压缩（`AUTOCOMPACT_INTERVAL_MS = 30 * 60 * 1000`），防止追加写日志文件无限膨胀。

### 5.2 自动化测试守卫（真实可验证）

系统在 `tests/recommendations.test.ts` 与 `tests/semantics.test.ts` 中对核心不变量建立了回归测试：

| 测试文件 | 核心验证点 |
| --- | --- |
| `tests/recommendations.test.ts` | 冷启动兜底、每日推荐快照多端一致性与 `refresh=true` 刷新、歌手/专辑打散约束、`top_played` 窗口与快跳扣分、`rediscover` 沉睡门槛与 7 天降级、`time_slot` 时段匹配与冷启动、Pin/Unpin 持久化、多用户隔离 |
| `tests/semantics.test.ts` | 闭集词表校验与别名归一化、能量差 `>= 3` 惩罚、用户语义画像与跨歌手匹配、`time_slot` 深夜高能过滤、`genre/:genre` 语义优先与 ID3 回退、`hidden_gems` 零播放/未打标加权与 `(1,1)` 打散、`radio-next` 探索槽与跳过负反馈惩罚、`preserveManual` 防覆盖保护、`SemanticsTaggerService` 并发批处理与取消 |

### 5.3 当前已知边界与后续演进方向

基于当前全量代码审计，以下 4 点是系统真实存在的工程边界，适合作为技术分享后的讨论与下阶段迭代输入：

1. **Web 无限电台跳过反馈待接线**：服务端 `POST /api/recommendations/radio-next` 已完整实现 `recentSkippedIds` 相似曲惩罚（`src/utils/recommendations.ts:901-911`），但 Web 播放器 `src/static/Components/Player/index.tsx:237-243` 目前尚未收集并传入当前会话内的快跳曲目 ID，补齐前端传参即可零后端改动激活即时负反馈。
2. **扫描期 ID 变更的跨集合同步**：通过接口修改元数据时，`src/controller/library.ts:1074` 已同步调用 `trackSemanticsModel.replaceMusicId`；但全量扫描检测到同路径文件内容变更时（`src/controller/library.ts:580-581`），目前仅迁移了 `albumModel` 和 `playlistModel`，尚未联动迁移 `trackSemanticsModel` 与 `playEventsModel`。
3. **显式收藏信号引入**：`generateDailyRecommendations` 的核心偏好桶目前仅依赖播放流水统计，尚未接入用户自建歌单（`playlistModel`）作为显式「我喜欢」加分信号。
4. **超长周期下的存储演进预案**：当前 `@seald-io/nedb` 在数万条播放流水内表现轻量且对 Docker/NAS 友好；若未来单实例多用户流水突破数十万条，`PlayEventsModel` 的清晰接口封装支持在不改动上层算法的前提下平滑切换为嵌入式 SQLite（与 PRD 方案 A 对齐）。
