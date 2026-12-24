# 场景化推荐分流与时段防污染设计文档

- **文档状态**：Implemented（已完成服务端与 `music-app` 实现及自动化测试）
- **适用范围**：`mies/music/musicServer`（核心算法与聚合层）、`mies/music/music-app`（客户端入口与事件透传）、`musicServer` Web 端
- **关联文档**：`docs/recommendation-system-tech-share.md`、`docs/playback-analytics-and-recommendations-prd.md`
- **创建日期**：2026-12-24

> **核心结论**：不引入播放设备（如车载蓝牙）作为主场景推断依据，而是采用 **「显式推荐入口分流（主时段卡 + 互补场景卡）+ 非日常场景前置拦截不回写 `hourBuckets` + 冷启动 MiniPlayer 常驻盲播入口」** 三位一体方案。既以零原生权限成本、零黑盒误判解决同时间段下的反差听歌需求（例如凌晨 3:30 的「深夜静听」vs「能量充电」），又补齐“懒得挑歌、一键即播”的盲播体验，同时保障统计数据真实完整且常规时段画像不被污染。

---

## 一、问题背景与架构决策记录（ADR）

### 1.1 现状痛点

当前 `time_slot` 推荐（`src/utils/recommendations.ts`、`src/utils/semantics.ts`）完全以客户端本地小时 `localHour` 作为唯一上下文代理变量，将 24 小时刚性切分为 4 个时段（清晨 `6–10`、午间 `11–17`、傍晚 `18–21`、深夜 `22–5`）。

以凌晨 3:30 为例：
1. `getTimeSlotMeta(3)` 固定命中 `late_night`；
2. `getTimeSlotSemanticFit` 对 `late_night` / `sleep` / `energy <= 2` 加分，并对 `energy >= 4` 施加 **`-1.0` 硬惩罚**，同时在 30% 跨歌手语义扩展中直接过滤 `slotFit < -0.5` 的高能曲目；
3. 当用户此时处于**反差场景**（例如深夜驾车赶路、通宵加班需要提神）时，单一的「深夜静听」不仅体验割裂，在驾车场景下甚至存在催眠隐患。

### 1.2 架构决策：为什么否决「设备驱动的场景猜测」？

在方案讨论阶段，曾评估过「采集音频输出设备（车载蓝牙 / 耳机 / 音箱等），与时段联合推断当前场景」的思路，最终基于以下三项工程与产品现实**明确否决**将设备作为主决策信号：

1. **移动端平台能力限制**：
   - **iOS**：「设置 → 蓝牙 → 设备类型」（车载音响 / 耳机 / 扬声器等）仅供系统内部（耳机安全音量、驾驶专注模式、停车位置）使用，`AVAudioSessionPortDescription` 未向第三方 App 暴露该字段。第三方 App 仅能获取 `portType` / `portName` / `uid`，除 CarPlay 返回 `.carAudio` 外，普通车载蓝牙与 AirPods、蓝牙音箱统一返回 `.bluetoothA2DP`。
   - **Android**：大量车机在蓝牙协议栈中上报为通用音频设备，可靠识别同样需要维护设备名/MAC 关键词表或引入用户手动映射，研发与维护成本高且易误判。
2. **同一设备不等于单一意图**：
   - 即便准确识别出「车载蓝牙」，早高峰通勤去公司、晚高峰松弛回家、凌晨 3:30 提神赶路对应的听感需求也各不相同，强设备一刀切覆盖反而会破坏时间维度体验。
3. **客户端真实交互形态与入口定位**：
   - 核查 `music-app` 现网代码（`src/app/(tabs)/index.tsx`、`src/app/recommendations/index.tsx`、`src/app/playlist/[id].tsx`），App 现网冷启动后尚无无来源直接开播的盲播入口，所有播放均源自用户主动点击具体歌曲、歌单或首页「为你推荐」卡片（含 `rec:time_slot`）。
   - 本期同步在底部 `MiniPlayer` 补齐**超时待机一键盲播入口**（见第五章），用于承接“无特定诉求、随手点一下就出声”的常规默认推荐；而针对反差心境（如凌晨提神），仍由首页显式互补场景卡承接，职责清晰不互相干扰。

### 1.3 最终设计原则

1. **显式意图优先于隐式猜测（Explicit Intent > Implicit Inference）**：在推荐入口层直接提供互补场景歌单卡片（如「午夜电台 / 深夜静听」与「能量充电」并列），由用户一键点击表达当下真实意图。
2. **数据留存与画像学习解耦（Anti-Pollution）**：`PlayEvent` 始终全量如实落库（保证统计看板、24 小时分布、月/年报 100% 真实），但在聚合 `UserTrackStats.hourBuckets` 时，对非日常场景（`contextType !== 'normal'`）执行前置拦截、不回写常规时段偏好。
3. **增量演进、零破坏兼容**：复用现有 `UnifiedPlaylist`、`PlayEvent.sourceType / sourceId` 与快照缓存机制，老版本客户端与历史数据无需迁移即可平滑兼容。

---

## 二、总体方案架构

```mermaid
flowchart TB
    subgraph Entry["1. 客户端显式入口层 (App / Web)"]
        CardA["常规时段卡 (rec:time_slot)<br/>例：深夜静听 / 午间工作"]
        CardB["互补场景卡 (rec:energy_boost 等)<br/>例：能量充电 / 节奏提神"]
        Normal["常规播放入口<br/>单曲 / 专辑 / 歌手 / 用户歌单 / 每日推荐"]
    end

    subgraph Ingest["2. 行为采集与场景归一化"]
        API["POST /api/play-events/batch<br/>携带 sourceType + sourceId (+ 可选 contextType)"]
        Norm["normalizePlayEventInput<br/>按 sourceId 自动派生 contextType<br/>(normal vs 非日常场景)"]
    end

    subgraph Storage["3. 存储与双口径聚合"]
        EvtDB[("playEventsModel<br/>全量如实落库")]
        StatsDash["统计看板 / 月报 / 年报 / top_played<br/>读取全量 PlayEvent（真实分布）"]
        Agg{"aggregateTrackStatsFromEvents<br/>前置拦截：contextType === 'normal' ?"}
        StatDB[("userTrackStatsModel<br/>• 总播放/完播/快跳：全量统计<br/>• hourBuckets[24]：仅回写 normal 事件")]
    end

    subgraph Rec["4. 推荐引擎与连播闭环"]
        TimeRec["generateTimeSlotRecommendations<br/>读取干净的 hourBuckets + 常规时段氛围"]
        AltRec["互补场景生成器<br/>全局高亲和 + 语义场景适配 + 跨歌手扩展"]
        Radio["POST /api/recommendations/radio-next<br/>沿起播种子自然延续能量与风格"]
    end

    CardA & CardB & Normal --> API --> Norm --> EvtDB
    EvtDB --> StatsDash
    EvtDB --> Agg
    Agg -- "是 (normal)" --> StatDB
    Agg -- "否 (非日常场景，跳过 hourBuckets)" --> StatDB
    StatDB --> TimeRec
    StatDB --> AltRec
    CardA -.-> TimeRec
    CardB -.-> AltRec
    CardB -. "起播高能种子" .-> Radio
```

---

## 三、显式场景入口与推荐算法设计

### 3.1 入口形态选型

保留现有 `time_slot` 作为当前时段的默认氛围卡片，新增互补场景入口。提供两种组织形态，**推荐优先采用方案 A**（实现最简单、语义最稳定，且支持 Pin 收藏）：

| 对比维度 | 方案 A：独立互补场景卡（推荐） | 方案 B：时段动态配对副卡（`time_slot_alt`） |
| --- | --- | --- |
| **场景标识** | 新增固定 `RecommendationScene`：`energy_boost`（「能量充电」） | 新增 `time_slot_alt`，随 `localHour` 切换（如深夜→能量充电、午间→专注纯音） |
| **用户心智** | 标题稳定，随时找得到，支持 Pin 到「收藏的推荐」 | 随时间变化，与 `time_slot` 形成成对反差 |
| **快照 Key** | `${localDate}_energy_boost`（TTL 12h） | `${localDate}_${slot}_alt`（TTL 4h） |
| **扩展性** | 未来可平滑平行扩展 `focus`（专注时刻）、`driving`（公路律动）等 | 所有反差场景挤在一个槽位，难以单独 Pin |

> 若后续希望首页横向卡片不过多，可在 `getOverview` 返回时按时段动态调整 `energy_boost` 的展示顺位（例如深夜 `22–5` 与午后犯困时段 `13–16` 将其紧邻 `time_slot` 展示，其余时段排在后位）。

### 3.2 泛化语义适配函数（`src/utils/semantics.ts`）

将现有的 `getTimeSlotSemanticFit(sem, slot)` 保留兼容，同时抽象统一的场景语义适配函数 `getSceneSemanticFit(sem, profile)`，复用已有的闭集标签（`SEMANTIC_SCENES`、`SEMANTIC_MOODS`、`energy`、`valence`、`tempo`）：

- **`energy_boost`（能量充电）打分规则**（输出范围约 `[-1.2, +1.6] × max(0.3, confidence)`）：
  - `scenes` 命中 `workout` / `driving` / `party` / `commute`：`+0.8`
  - `moods` 命中 `energetic` / `uplifting` / `groovy` / `intense`：`+0.4`
  - `energy >= 4`：`+0.4`；`tempo >= 3`：`+0.2`
  - **硬防线**：`scenes` 含 `sleep` 或 `energy <= 2` 时施加 **`-1.0` ~ `-1.2` 硬惩罚**，并在扩展池中直接过滤 `fit < -0.5` 的曲目，确保不会混入催眠慢歌。

### 3.3 候选召回与打分策略（`src/utils/recommendations.ts`）

互补场景（以 `energy_boost` 为例）不依赖单一时段的 `hourBuckets`，避免冷启动稀疏问题：

1. **主候选池（70% 配额）**：
   - 从用户全局有正向行为的曲目（`totalPlayCount > 0` 且 `quickSkipCount < 2`）及有语义标签的曲目中筛选 `sceneFit > 0` 的曲目；
   - 综合打分融合「全局行为亲和度（完播加权 - 快跳惩罚）+ 语义画像匹配分 `computeProfileMatchScore` + `sceneFit * 1.5` + 确定性 `jitter`」。
2. **跨歌手语义扩展池（30% 配额）**：
   - 取主池 Top 8 高权重曲目作为语义种子，在全库（含零播放曲目）中召回 `computeTrackSemanticSimilarity >= 0.45` 且 `sceneFit >= 0` 的曲目，实现提神歌单的新鲜感与长尾发现。
3. **无语义冷启动兜底**：
   - 若曲库尚未完成语义打标（`semanticsMap.size === 0`），回退至全局高完播偏好曲目并标注「完成语义打标后将更精准匹配节奏与能量」。
4. **打散约束**：沿用 `diversifyCandidates(merged, limit, 3, 2)`，保证不连续同歌手且单歌手最多 3 首、单专辑最多 2 首。

### 3.4 与无限电台（`radio-next`）的天然协同

用户从 `energy_boost` 卡片起播后，播放队列前几首曲目天然具备高能量、快节奏特征。当队列剩余 `<= 2` 首触发 `POST /api/recommendations/radio-next` 时，现有的双锚点相似度（`0.6 * seedSim + 0.4 * recentSim`）与探索槽能量安全带（`|Δenergy| <= 1`）会自动沿着提神氛围顺播，**无需对电台引擎做额外硬编码特判**。

---

## 四、反向污染治理：事件留存与时段权重前置拦截

### 4.1 现状核查（为什么改 `hourBuckets` 零副作用）

经检索 `musicServer/src` 全部引用，`UserTrackStats.hourBuckets`（长度 24）**仅有一处消费者**——即 `generateTimeSlotRecommendations`（`src/utils/recommendations.ts:515`）。统计看板的 24 小时分布（`StatsOverview.hourDistribution`）、月/年报与 `top_played` 均直接读取 `playEventsModel` 原始事件流水。

这意味着：**在聚合 `UserTrackStats.hourBuckets` 时前置拦截非日常场景事件，不会影响任何统计报表数据的真实性，也无需在 `UserTrackStats` 中冗余新增第二份数组。**

### 4.2 数据契约扩展（`src/types/analytics.ts`）

```ts
export type PlayContextType = 'normal' | 'energy_boost' | 'driving' | 'workout' | 'focus'
```

- `PlayEventInput`：新增可选字段 `contextType?: PlayContextType`（老客户端不传时由服务端自动推导）。
- `PlayEvent`：新增可选字段 `contextType?: PlayContextType`（缺省或 `'normal'` 均视为常规场景）。

### 4.3 服务端派生与前置拦截逻辑（`src/utils/analytics.ts`）

1. **自动派生规则（`normalizePlayEventInput`）**：
   - 若客户端显式传入合法的 `contextType`，直接采纳；
   - 否则根据 `sourceType === 'recommendation'` 与 `sourceId` 自动映射：
     - `sourceId === 'rec:energy_boost'` → `contextType = 'energy_boost'`
     - 其他非日常场景推荐 ID（可维护统一的 `NON_NORMAL_RECOMMENDATION_SOURCE_IDS` 集合）→ 对应 `contextType`
     - 其余入口（单曲、专辑、用户歌单、`rec:daily`、`rec:time_slot` 等）→ `'normal'`。
2. **聚合前置拦截（`aggregateTrackStatsFromEvents`）**：
   - `totalPlayCount`、`completeCount`、`avgCompletionRate`、`quickSkipCount`、`totalPlayedMs` 等全局指标**全量正常累加**（用户喜欢这首歌的事实不能丢）；
   - 写入 `hourBuckets` 前增加拦截条件：
     ```ts
     const isNormalContext = !evt.contextType || evt.contextType === 'normal'
     if (isNormalContext && evt.localHour >= 0 && evt.localHour < 24) {
         hourBuckets[evt.localHour] += 1
     }
     ```
3. **历史数据一致性**：
   - 当单条播放记录被删除或批量补录时，`PlayEventsModel.rebuildTrackStats` 会拉取该 `(userId, musicId)` 全量事件重算 `UserTrackStats`，拦截规则自动保持严格一致。

---

## 五、冷启动 MiniPlayer 常驻与一键盲播入口设计

### 5.1 现状与交互目标

在 `music-app` 现网实现中：
- `MiniPlayer`（`src/components/MiniPlayer.tsx`）在 `!currentTrack` 时直接 `return null` 隐藏，且提供 Classic（经典条）与 MIUI（`MiuiMediaCard variant="compact"`）两种样式；
- `playerService.init()`（`src/services/playerService.ts`）冷启动时会无条件从 SQLite 恢复 `SNAPSHOT_KEYS.playerQueue()`（`player_queue_v1`），未判断快照时效性。

为提供轻量、无思考负担的一键盲播体验，冷启动交互调整为**底部 MiniPlayer 始终常驻**，并按上次播放快照的距今时长分为两种展示态（**Classic 与 MIUI 两种 MiniPlayer 表现保持完全一致**）：

| 冷启动条件 | 队列恢复策略 | 左侧内容区（封面 / 标题 / 歌手 / 进度条） | 右侧操作区 | 点击卡片空白区 |
| --- | --- | --- | --- | --- |
| **有缓存快照且距今 `<= 1 小时`**<br/>（`now - snapshot.updatedAt <= 3_600_000`） | 恢复 `player_queue_v1` 队列与最后播放歌曲（保持暂停待播态，不自动出声） | 正常显示最后播放歌曲的封面、歌名、歌手与进度条 | 显示「播放/暂停」+「下一首」 | 正常打开全屏播放器 |
| **无快照或距今 `> 1 小时`**<br/>（盲播待机态） | 不恢复旧队列，`currentTrack = null`、`queue = []`（可清理过期 `player_queue_v1`） | **保持空白**（无封面、无歌名/歌手、无进度条；MIUI 样式使用默认主题底色，不触发封面取色） | **仅显示右侧「播放」按钮**（隐藏「下一首」；触发拉取时切为 `ActivityIndicator` 加载态） | 无响应（不进入空全屏播放器） |

> **布局一致性**：由于底部 `MiniPlayer` 变为常驻组件，底部 Tab 栏与页面内容区的底部预留高度始终稳定，不再因 `currentTrack` 从无到有产生布局跳动。

### 5.2 盲播触发状态机与分支逻辑

当 MiniPlayer 处于**盲播待机态**（`!currentTrack`）且用户点击右侧「播放」按钮时，按以下流程执行：

```mermaid
flowchart TD
    Click["用户点击盲播待机态右侧「播放」按钮"] --> Loading["右侧按钮进入 Loading 防连点"]
    Loading --> Fetch["拉取服务端默认推荐列表<br/>(优先复用默认推荐缓存 Key，如 daily 或 time_slot)<br/>离线/异常时降级读本地推荐快照或本地缓存曲目"]
    Fetch --> Empty{"列表是否为空?"}
    Empty -- "是" --> Toast["Toast 提示暂无可播歌曲，恢复播放按钮"]
    Empty -- "否" --> Mode{"是否开启无限电台?<br/>(infinitePlayEnabled === true)"}

    Mode -- "是 (Infinity Loop)" --> PickOne["从默认推荐列表中随机抽取 1 首作为种子曲"]
    PickOne --> PlayOne["playQueue([seedTrack], 0) 立即开播<br/>上报 sourceType='recommendation' + sourceId"]
    PlayOne --> Expand["调用 POST /api/recommendations/radio-next<br/>(maybePrefetchRadioNext({ force: true }))<br/>围绕种子曲异步拓展后续播放列表"]

    Mode -- "否" --> PlayAll["playQueue(defaultList, 0)<br/>直接播放完整默认推荐列表<br/>上报 sourceType='recommendation' + sourceId"]
```

### 5.3 关键边界与工程细节

1. **默认推荐源与缓存 Key 约定**：
   - 默认推荐列表固定复用服务端 `time_slot`（时段偏好）推荐缓存（`GET /api/recommendations/time_slot`，命中 NeDB `snapshotKey` 毫秒级返回，无需服务端另建新缓存体系）；
   - 客户端在 `src/utils/blindPlay.ts` 中通过常量 `BLIND_PLAY_DEFAULT_SCENE = 'time_slot'` 统一管理。
2. **「1 小时」时间基准**：
   - `loadOfflineSnapshot` 本身携带快照写入时间戳（`updatedAt`）；
   - 为避免“播放中途切后台 2 小时未切歌导致 `updatedAt` 过旧”，在 `playTracker` 暂停/停止或 App 切后台（`AppState -> background`）时同步刷新一次 `player_queue_v1` 的时间戳，确保「1 小时」严格以**最后一次活跃播放时刻**起算。
3. **Infinity Loop 拓展衔接**：
   - 在 `infinitePlayEnabled === true` 路径下，首曲开播与 `radio-next` 拓展解耦：先以 `[seedTrack]` 立即出声降低首帧等待延迟，再异步调用 `maybePrefetchRadioNext({ force: true })` 将拓展曲目静默追加至队列；
   - 若用户处于 `playMode === 'singleLoop'` 且开启了 `infinitePlayEnabled`，需注意现有 `shouldPrefetchRadioNext` 会跳过 `singleLoop`；盲播初始化拓展时可明确以 `infinitePlayEnabled` 为准或遵循现有循环模式约束（实现前需最终确认）。
4. **离线降级兜底**：
   - 离线或弱网请求超时时，优先读取本地 SQLite `SNAPSHOT_KEYS.recommendationDetail(BLIND_PLAY_DEFAULT_SCENE)` / `recommendationList()` 缓存并过滤出已缓存音频；若均不可用，则从本地已缓存曲库（`cacheManager.getAllCachedTracks()`）随机抽曲兜底开播。
5. **防连点与并发保护**：
   - 盲播拉取期间维护 `isStartingBlindPlay` 状态，复用现有 `activeLoadToken` 机制：若盲播请求尚未返回前用户主动点击了其他歌曲或歌单，丢弃滞后返回的盲播结果，避免覆盖用户显式操作。

---

## 六、前后端改动清单与兼容性评估

### 6.1 服务端改动（`mies/music/musicServer`）

| 文件 | 变更内容 |
| --- | --- |
| `src/types/analytics.ts` | 新增 `PlayContextType`；`RecommendationScene` 扩展 `'energy_boost'`；`PlayEventInput` / `PlayEvent` 增加可选 `contextType` |
| `src/utils/analytics.ts` | `normalizePlayEventInput` 支持 `contextType` 校验与按 `sourceId` 自动派生；`aggregateTrackStatsFromEvents` 对 `hourBuckets` 增加 `contextType === 'normal'` 前置拦截 |
| `src/utils/semantics.ts` | 抽离/扩展 `getSceneSemanticFit`，补充 `energy_boost` 语义适配与低能量硬惩罚 |
| `src/utils/recommendations.ts` | 新增 `generateEnergyBoostRecommendations`；将 `'energy_boost'` 加入 `RECOMMENDATION_SCENES` |
| `src/controller/recommendations.ts` | `getSceneMeta` 与 `getRecommendationPlaylist` 接入 `energy_boost` 的标题、描述、快照 Key 与 TTL；按需支持 `getOverview` 按时段调整卡片顺位 |
| `src/routers/apis/recommendationsApi.ts` | 复用既有 `GET /api/recommendations/:scene` 与 `POST/DELETE /:scene/pin`，通过 `isRecommendationScene` 自动放行 |

### 6.2 客户端改动（`mies/music/music-app` & `musicServer` Web 端）

| 端侧 | 文件 | 变更内容 |
| --- | --- | --- |
| **App** | `src/types/analytics.ts` | `RecommendationScene` 同步补充 `'energy_boost'` |
| **App** | `src/components/RecommendationCard.tsx`、`src/app/recommendations/index.tsx`、`src/app/playlist/[id].tsx` | 补充 `energy_boost` 卡片配色/图标与 `REC_SCENES` 白名单 |
| **App** | `src/components/MiniPlayer.tsx`、`src/components/MiuiMediaCard.tsx` | 移除 `!currentTrack` 隐藏逻辑，Classic 与 MIUI 两种样式统一支持「盲播待机态」（左侧空白、右侧仅播放/加载按钮、点击空白区不弹全屏播放器） |
| **App** | `src/services/playerService.ts` | `init()` 恢复 `player_queue_v1` 增加 1 小时时效判定；新增 `startBlindPlay()` Action（按 `infinitePlayEnabled` 分流：随机 1 首 + `radio-next` 拓展 vs 直接播默认推荐列表，含离线降级与并发 token 保护） |
| **App** | 播放上报链路（`playTracker` / 队列起播处） | 确认从推荐卡片或盲播入口起播时，稳定透传 `sourceType: 'recommendation'` 与 `sourceId` |
| **Web** | `src/static/Pages/Recommendations.tsx`、`Components/RecommendationsHomeSection.tsx`、`utils/playTracker.ts` | 同步展示新场景卡并确保起播上报携带 `sourceType` + `sourceId` |

### 6.3 向后兼容性

- **老版本客户端**：不传 `contextType` 时服务端按 `sourceId` 自动推导；如果老客户端仅消费 `overview`，需确认其 `RecommendationCard` 对未知 `scene` 具备默认样式兜底（避免崩溃）。
- **历史数据**：NeDB 中已存在的 `PlayEvent` 无 `contextType` 字段，代码按 `!evt.contextType || evt.contextType === 'normal'` 处理，无需数据迁移脚本。

---

## 七、测试验证计划

实现阶段需在既有测试套件中补齐以下回归用例：

1. **防污染拦截单测（`musicServer/tests/analytics.test.ts`）**：
   - 验证凌晨 3:00 上报 `sourceType='recommendation', sourceId='rec:energy_boost'` 的有效播放后，`PlayEvent` 正常入库、`totalPlayCount` 正常 `+1`，但 `UserTrackStats.hourBuckets[3]` **保持为 `0`**；
   - 验证同期常规入口（`sourceType='album'` 或 `sourceId='rec:time_slot'`）的有效播放正常写入 `hourBuckets[3]`；
   - 验证删除某条常规事件后，`rebuildTrackStats` 重算结果仍严格隔离 `contextType !== 'normal'` 事件。
2. **互补场景推荐与语义单测（`musicServer/tests/semantics.test.ts`、`musicServer/tests/recommendations.test.ts`）**：
   - 验证 `energy_boost` 优先召回 `energy >= 4` / `driving` / `workout` / `energetic` 曲目，并拦截 `sleep` 与 `energy <= 2` 曲目；
   - 验证 `energy_boost` 支持独立快照、`refresh=true` 换一批、`pin/unpin` 收藏及 `(3, 2)` 歌手/专辑打散；
   - 验证凌晨 3:30 播放完 `energy_boost` 后，再次请求 `time_slot`（深夜静听）不会被高能曲目污染。
3. **MiniPlayer 冷启动与盲播单测（`music-app/tests/`）**：
   - 验证冷启动快照距今 `<= 1h` 时恢复最后播放曲目；`> 1h` 或无快照时进入盲播待机态（`currentTrack === null`）；
   - 验证盲播触发时：`infinitePlayEnabled === true` 走「随机选 1 首 + 调用 `radio-next` 拓展队列」；`infinitePlayEnabled === false` 直接加载完整默认推荐列表；
   - 验证盲播请求在途时若用户手动点播其他歌曲，滞后返回的盲播结果被正确丢弃；
   - 验证 Classic 与 MIUI 两种 `miniPlayerStyle` 在盲播待机态下的展示一致性（左侧空白、仅右侧播放按钮）。

---

## 八、未来演进预留（非本期范围）

若未来需要引入弱上下文加权（例如 CarPlay `.carAudio` 明确连接时，或用户手动开启「驾驶模式」开关），可在不推翻本架构的前提下做轻量扩展：

- **公式预留**：$S_{\text{context}}(c) = w_{\text{time}} \cdot f_{\text{time}}(c) + w_{\text{signal}} \cdot f_{\text{signal}}(c)$，用于微调候选排序或动态前置首页对应场景卡（如连上 CarPlay 时把「能量充电 / 公路驾驶」卡置顶），而不覆盖或隐藏其他显式入口。
- **场景扩展**：基于同一套 `getSceneSemanticFit` 与 `NON_NORMAL_RECOMMENDATION_SOURCE_IDS` 机制，后续可低成本新增 `focus`（专注纯音）、`driving`（公路律动）等显式场景卡片。
