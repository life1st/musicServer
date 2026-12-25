# 代码坏味道治理、大文件拆分与 Vitest 单测设计文档

> 生成日期：2026-12-25  
> 适用仓库：`musicServer`（HEAD `f19840e`）  
> 目标：消除超过 500 行的“上帝文件”与跨模块重复实现（bad taste），建立清晰的分层拆分结构，迁移并完善基于 **Vitest** 的纯函数单元测试体系，并补充防回归的工程护栏。

---

## 一、现状盘点与 Bad Taste 诊断

当前全仓 TS/TSX 共 30,136 行，其中 **14 个文件超过 500 行**（业务源码 9 个、脚本 2 个、测试 3 个），另有 6 个文件处于 420–490 行警戒线。

### 1.1 超过 500 行文件清单

| 类别 | 文件 | 当前行数 | 主要坏味道 / 职责耦合 |
|---|---|---:|---|
| 后端算法 | `src/utils/recommendations.ts` | 1,245 | 8 种推荐场景 + 公共种子/去重/冷启动 + 类型定义全部堆在单文件 |
| 后端控制器 | `src/controller/library.ts` | 1,241 | 媒体扫描调度 + Worker 线程池 + Prune 候选计算 + SSE 日志中心 + 曲库 CRUD 混在一处 |
| 后端工具 | `src/utils/artists.ts` | 1,027 | 持久化 JSON 读写 + 别名/合并 + 封面管理 + 全库重建逻辑全部塞进单一 `ArtistsUtil` 类 |
| 前端组件 | `src/static/Components/SettingModal/index.tsx` | 920 | 通用设置 + 曲库维护操作 + 实时任务日志面板 + 清理确认弹窗 + 6 个格式化函数全写在一个组件里 |
| 前端页面 | `src/static/Pages/SemanticsMaintenance.tsx` | 883 | URL 参数解析 + 表单状态构建 + 筛选栏 + 曲目列表 + 标签编辑器全部内联 |
| 后端算法 | `src/utils/semantics.ts` | 752 | 词表校验归一化 + Prompt 构造 + 专辑分批 + 用户画像与场景匹配混在一起 |
| 前端组件 | `src/static/Components/Player/index.tsx` | 650 | `<audio>` 播放/预加载/转码回退逻辑 + MediaSession API + 进度条子组件 + 布局渲染高度耦合 |
| 后端统计 | `src/utils/stats.ts` | 547 | 日期区间/连续天数计算 + 总览指标 + Top 榜单 + 周期报告全部混在单文件 |
| 后端控制器 | `src/controller/libraryTasks.ts` | 532 | 重复实现了与 `library.ts` 几乎一致的 SSE 事件中心/环形日志缓冲 + 任务映射纯函数 + 执行调度 |
| 脚本 | `scripts/semanticPipeline.ts` | 603 | CLI 参数解析 + 文件 IO + 各子命令逻辑全部堆砌 |
| 脚本 | `scripts/benchmarkWorker.ts` | 557 | 音频/DB/HTTP/前端四类基准测试塞在一个 `main()` 中 |
| 测试 | `tests/core.test.ts` | 1,240 | 手写 `runTest` + `assert`，把安全、上传、歌手、专辑、曲库、HTTP Range、歌词、NeDB、Koa、前端 Canvas、扫描、SSE 全塞进一个脚本 |
| 测试 | `tests/libraryTasks.test.ts` | 872 | 同上，单测与集成测试混杂 |
| 测试 | `tests/semantics.test.ts` | 655 | 同上，纯函数测试与模型/API 集成测试未分离 |

### 1.2 警戒线文件（420–490 行，本次列入观察/轻度治理）

- `src/controller/semanticsTagger.ts`（490 行）
- `src/utils/artistParser.ts`（482 行）
- `src/controller/recommendations.ts`（455 行）
- `src/utils/transcode.ts`（449 行）
- `src/routers/apis/semanticsApi.ts`（433 行）
- `src/static/hooks/useLibraryTaskStream.ts`（423 行）

### 1.3 跨模块 Bad Taste 问题

1. **SSE 基础设施严重重复（~250 行 Copy-Paste）**
   - `src/routers/apis/libraryApi.ts` 与 `src/routers/apis/libraryTasksApi.ts` 完整复制了 `formatSseFrame`、`parseAfterId`、响应头设置、心跳定时器与断开回收逻辑。
   - `src/controller/library.ts` 与 `src/controller/libraryTasks.ts` 各自手写了一套 500 条环形日志缓冲 + 250ms 节流广播 + `getSnapshot(afterId, clientId)` + `subscribe` + `closeSseClients()`。
2. **工具函数分散重复**
   - `clampInt` 在 `src/controller/library.ts` 和 `src/utils/semantics.ts` 中分别定义，且参数顺序还相反（`(val, fallback, min, max)` vs `(v, min, max, fallback)`），极易误用。
   - 前端 `formatLogTime` / `formatDuration` / `formatDurationZh` / `readStorage` 散落在组件文件内部，无法复用也无法直接单测。
3. **测试体系落后且纯函数覆盖有明显缺口**
   - 当前 `pnpm run test` 是 8 个串行 `ts-node --compiler-options '{"module":"commonjs"}'` 进程，无并行、无 watch、无单用例过滤、无覆盖率统计、断言错误信息简陋。
   - 多个纯函数模块（`obj.ts`、`genMusicKeyword`、`buildFfmpegMetadataArgs`、`coverColor.ts`、`color.ts` 转换函数、`formatDurationZh`、`SettingModal` 格式化函数、`SemanticsMaintenance` 辅助函数、`libraryTasks` 映射函数、`transcode.ts` 决策函数等）缺少单元测试。
4. **缺少文件体积防回归机制**
   - 没有自动化检查阻止单文件再次膨胀超过 500 行。

---

## 二、大文件拆分设计

### 拆分原则
1. **单文件上限**：业务源码与脚本拆后单文件目标 **≤ 350 行**，硬上限 **< 500 行**。
2. **对外接口零破坏**：原有模块路径（如 `../utils/recommendations`、`../utils/semantics`、`../utils/stats`、`../utils/artists`、`../controller/library`）通过同名目录 + `index.ts`（Barrel Re-export）保持 100% 向后兼容，Node / TypeScript / esbuild / Parcel / Vitest 均可无缝解析。
3. **纯函数与副作用分离**：把计算/格式化/归一化/映射等纯逻辑独立成无 IO 文件，直接给 Vitest 提供零依赖的单测入口。
4. **命名清晰一致**：目录名对应领域，文件名直指单一职责，拒绝 `helper2.ts` / `common.ts` 等模糊命名。

---

### 2.1 抽离公共 SSE 基础设施（先于控制器拆分）

新增两个轻量公共模块，消除 `library` 与 `libraryTasks` 两条线的重复：

| 目标文件 | 预估行数 | 职责 |
|---|---:|---|
| `src/utils/sse.ts` | ~110 | `formatSseFrame`、`parseAfterId`、`attachKoaSseStream(ctx, opts)`（统一处理 `compress=false`、`respond=false`、响应头、`retry: 3000`、20s `: ping` 心跳与断开清理） |
| `src/utils/sseHub.ts` | ~140 | 泛型 `SseEventHub<TStatus, TLog>`：封装 `logSeq`、500 条环形缓冲、250ms 节流广播、`emitLog`、`emitStatus`、`emitDone`、`getSnapshot(afterId, clientSessionId)`、`subscribe`、`closeAll()` |

收益：`libraryApi.ts` 和 `libraryTasksApi.ts` 各减少 ~80 行；`library.ts` 和 `libraryTasks.ts` 各减少 ~110 行，且环形缓冲与重连快照逻辑只需测一次。

---

### 2.2 `src/utils/recommendations.ts`（1,245 行）→ `src/utils/recommendations/`

```text
src/utils/recommendations/
├── types.ts            (~70 行)  TimeSlotKey、TopPlayedRange、TimeSlotMeta、ScoredCandidate、RecommendationContext、RadioNextOptions
├── shared.ts           (~220 行) RECOMMENDATION_SCENES、isRecommendationScene、getTimeSlotMeta、hashStringToSeed、createSeededRng、diversifyCandidates、buildPreferenceMaps、coldStartSample
├── daily.ts            (~210 行) generateDailyRecommendations、generateTopPlayedRecommendations、generateRediscoverRecommendations
├── scenes.ts           (~320 行) generateTimeSlotRecommendations、generateEnergyBoostRecommendations、generateUnheardExploreRecommendations、generateHiddenGemsRecommendations
├── genreAndRadio.ts    (~310 行) getEffectivePrimaryGenre、getAvailableGenres、generateGenreMixRecommendations、generateRadioNextRecommendations
└── index.ts            (~35 行)  统一 re-export 所有类型与函数
```

### 2.3 `src/controller/library.ts`（1,241 行）→ `src/controller/library/`

```text
src/controller/library/
├── types.ts            (~110 行) ScanPhase、ScanLogLevel、ScanLogEntry、ScanSseEvent、ScanSnapshot、ScanConfig、ScanStatus、PruneReason、PruneCandidate、ScanQueueItem 等
├── prune.ts            (~170 行) computePruneCandidates（纯函数）、executePrune（批量清理曲目/专辑/缓存歌词）
├── workerPool.ts       (~250 行) runMetaWorkerPool（worker_threads 线程池、超时、重启、降级回退）
├── scanRunner.ts       (~340 行) 扫描编排器：discovering → stat 增量检测 → parsing（串行/并发）→ pruning → compacting，复用 SseEventHub
├── index.ts            (~220 行) Library 类门面（组合 scanRunner + 曲库 CRUD：getMusicList/getMusic/updateMeta/searchMusic/deleteMusic）并导出 `library` 单例与所有类型
```

### 2.4 `src/utils/artists.ts`（1,027 行）→ `src/utils/artists/`

```text
src/utils/artists/
├── types.ts            (~85 行)  ArtistCoverSource、Artist、ArtistOverride、ArtistsUtilOptions、GetArtistsOptions、RebuildArtistsOptions 等
├── helpers.ts          (~90 行)  computePinyin、safeDecode、makeAlbumFallbackCoverName、normalizeLoadedArtist、fileExists、readDirFileSet
├── coverManager.ts     (~240 行) getCover、setArtistCoverFromBuffer、markCoverMiss、updateArtist 封面替换与旧文件清理
├── rebuilder.ts        (~310 行) rebuildFromLibrary（全库重建/统计/封面回退/中止支持）、getAbnormalTracks
├── index.ts            (~280 行) ArtistsUtil 主类（JSON 持久化、查询、insertArtist、mergeArtists、deleteArtist，委托 coverManager/rebuilder）并导出 `artistUtil`
```

### 2.5 `src/utils/semantics.ts`（752 行）→ `src/utils/semantics/`

```text
src/utils/semantics/
├── taxonomy.ts         (~150 行) 词表 Set、isPrimaryGenre、resolvePrimaryGenreFromRaw、deriveEraFromYear、computeTrackMetaHash、extractLyricSnippet
├── validator.ts        (~180 行) ValidationResult、validateAndNormalizeSemantics（依赖公共 clampInt/clampFloat）
├── promptBuilder.ts    (~160 行) buildAlbumGroupedBatches、buildTaggingSystemPrompt、buildTaggingUserPrompt
├── profileMatcher.ts   (~260 行) jaccardSimilarity、computeTrackSemanticSimilarity、UserSemanticProfile、buildUserSemanticProfile、computeProfileMatchScore、getTimeSlotSemanticFit、getSceneSemanticFit
└── index.ts            (~30 行)  统一 re-export
```

### 2.6 `src/utils/stats.ts`（547 行）→ `src/utils/stats/`

```text
src/utils/stats/
├── dateRange.ts        (~130 行) formatUtcDateString、getTodayLocalDate、parseDateKeyUtcMs、shiftDateKey、filterEventsByRange、filterEventsByPeriod、computeStreaks
├── trends.ts           (~100 行) buildDailyTrendSeries、buildMonthlyTrendSeries
├── overview.ts         (~120 行) computeStatsOverview
├── topStats.ts         (~140 行) computeTopStats
├── periodReport.ts     (~160 行) computePeriodReport、listAvailablePeriods
└── index.ts            (~25 行)  统一 re-export
```

### 2.7 `src/controller/libraryTasks.ts`（532 行）→ `src/controller/libraryTasks/`

```text
src/controller/libraryTasks/
├── mappers.ts          (~130 行) isScanKind、getInitialPhase、cloneTask、mapScanProgress、mapScanSummary、resolveScanConfig（全纯函数）
└── index.ts            (~280 行) LibraryTaskExecutor（复用 SseEventHub，移除重复的日志缓冲/广播/快照代码）并导出 `libraryTasks`
```

### 2.8 `src/static/Components/SettingModal/index.tsx`（920 行）

```text
src/static/Components/SettingModal/
├── formatters.ts                  (~120 行) pad2、formatLogTime、formatFinishedTime、formatDuration、formatTrimmedPath、getTaskMetrics（纯函数，可直接单测）
├── GeneralSection.tsx             (~150 行) 用户 ID、深色模式、封面动态取色、无损转码等通用设置项
├── LibraryMaintenanceSection.tsx  (~180 行) 扫描/重建专辑/重建歌手/清理失效曲目/语义维护入口按钮区
├── TaskMonitorPanel.tsx           (~220 行) 当前任务进度、上次任务摘要卡片、失败列表与 SSE 实时日志面板
├── PruneConfirmModal.tsx          (~110 行) 清理前预览与二次确认弹窗
├── index.tsx                      (~180 行) 容器编排与 Modal 壳（按键关闭、状态联动）
└── index.module.less              (沿用现有样式)
```

### 2.9 `src/static/Pages/SemanticsMaintenance.tsx`（883 行）→ `src/static/Pages/SemanticsMaintenance/`

```text
src/static/Pages/SemanticsMaintenance/
├── helpers.ts              (~90 行)  FILTER_TABS、parseTabParam、parsePageParam、buildDraftFromItem、toggleMultiValue（纯函数）
├── StatusHeader.tsx        (~150 行) 覆盖率统计、筛选 Tab、搜索与手动触发 AI 打标按钮
├── TrackListPane.tsx       (~190 行) 左侧/列表曲目条目、状态徽标与分页条
├── TrackTagEditor.tsx      (~280 行) 右侧/弹窗语义标签表单（流派、情绪、场景、能量/效价/节奏、保存/重标）
└── index.tsx               (~180 行) 页面数据加载、快捷键与子视图组合
```

### 2.10 `src/static/Components/Player/index.tsx`（650 行）

```text
src/static/Components/Player/
├── ProgressBars.tsx        (~90 行)  ProgressBar、TimeBar、MiniProgressBar
├── useAudioPlayback.ts     (~240 行) <audio> 播放源管理、转码回退、预加载、PlayTracker 上报与错误恢复 Hook
├── useMediaSession.ts      (~90 行)  navigator.mediaSession 元数据与媒体键绑定 Hook
├── index.tsx               (~230 行) 播放器主视图（组合 Cover / AudioWave / LyricView / Playmode / ProgressBars）
├── LyricView.tsx           (保留)
├── PlayerInfo.tsx          (保留)
└── Playmode.tsx            (保留)
```

### 2.11 脚本文件拆分

- **`scripts/semanticPipeline.ts`（603 行）**：
  - `scripts/semanticPipeline/cli.ts`（~110 行）：`parseArgs`、`printHelp`、`getSemanticsWorkDir`
  - `scripts/semanticPipeline/io.ts`（~130 行）：`parseRawTaggedItems` 与 JSONL/文件读写
  - `scripts/semanticPipeline/commands.ts`（~280 行）：export / import / status / tag 等子命令实现
  - `scripts/semanticPipeline.ts`（~60 行）：轻量入口
- **`scripts/benchmarkWorker.ts`（557 行）**：
  - `scripts/benchmark/helpers.ts`（~50 行）：`parseArg`、`round`、`percentile`、`sleep`
  - `scripts/benchmark/audioBench.ts`（~120 行）：元数据/MD5/封面与内嵌歌词基准
  - `scripts/benchmark/dbBench.ts`（~120 行）：NeDB 读写与搜索基准
  - `scripts/benchmark/httpAndFeBench.ts`（~170 行）：HTTP Range、封面取色、AudioWave、Albums 去重基准
  - `scripts/benchmarkWorker.ts`（~90 行）：聚合输出 `__BENCH_JSON_START__`

---

## 三、Vitest 测试体系与纯函数单测设计

### 3.1 测试框架与目录结构

引入 `vitest` 和 `@vitest/coverage-v8`（devDependencies），新增根目录 [`vitest.config.ts`](file:///Users/admin/Documents/code/mies/music/musicServer/vitest.config.ts)：

- **独立测试目录结构**（全部位于 `tests/`，严格区分纯单测与集成测试）：
  ```text
  tests/
  ├── unit/                              # 零 IO、毫秒级纯函数单元测试
  │   ├── album.test.ts                  # getAlbumId, genAlbumInfo, resolveAlbumArtistSummary
  │   ├── analytics.test.ts              # 迁移并补全 resolvePlayContextType, sanitizeUserId, parseUserTokensEnv, computeLocalTimeParts, normalizePlayEventInput, aggregateTrackStatsFromEvents
  │   ├── artistParser.test.ts           # 从 artists.test.ts 拆出纯解析函数测试
  │   ├── color.test.ts                  # colorStr2rgbaArr, genColorStrByrgbaArr, genColorStrByColors, getImgThemeColors
  │   ├── coverColor.test.ts             # clamp, rgbToHsl, hslToRgb, rgbToHex, rgbToRgba, deriveDynamicAccentTokens
  │   ├── file.test.ts                   # isMusicFile, buildFfmpegMetadataArgs
  │   ├── libraryPrune.test.ts           # computePruneCandidates (ignored/missing/corrupt/dedup/limit)
  │   ├── libraryTasksMappers.test.ts    # isScanKind, getInitialPhase, mapScanProgress, mapScanSummary, resolveScanConfig
  │   ├── lrcParser.test.ts              # parseLrc, findActiveLyricIndex, formatLrcTimestamp, serializeSyltToLrc, normalizeTrackQuery, decodeLyricBuffer
  │   ├── music.test.ts                  # genMusicKeyword
  │   ├── obj.test.ts                    # excludeProps, filterExistProps
  │   ├── recommendations.test.ts        # 迁移并补全 8 个推荐算法、seed RNG、diversifyCandidates
  │   ├── scanner.test.ts                # shouldIgnoreEntry, shouldIgnorePath, computeScanWorkerCount
  │   ├── security.test.ts               # escapeRegExp, sanitizeSearchQuery, isPathInsideDir, parsePagination
  │   ├── semantics.test.ts              # taxonomy, validator, promptBuilder, profileMatcher 纯函数
  │   ├── semanticsMaintenanceHelpers.test.ts # parseTabParam, parsePageParam, buildDraftFromItem, toggleMultiValue
  │   ├── settingFormatters.test.ts      # formatLogTime, formatFinishedTime, formatDuration, formatTrimmedPath, getTaskMetrics, formatDurationZh
  │   ├── sse.test.ts                    # formatSseFrame, parseAfterId, SseEventHub (ring buffer / snapshot reset & replay / truncate)
  │   ├── stats.test.ts                  # dateRange, streaks, overview, topStats, periodReport, listAvailablePeriods
  │   └── transcode.test.ts              # 转码触发判断、缓存 key、MIME/扩展名决策纯函数
  └── integration/                       # 涉及文件系统 / NeDB / HTTP / SSE / Worker 的集成测试
      ├── albumAndLibrary.test.ts        # 拆自 core.test.ts：AlbumModel、Library、Playlist 级联
      ├── artists.test.ts                # 拆自 artists.test.ts：ArtistsUtil 持久化/封面/重建/合并
      ├── httpAndAuth.test.ts            # 拆自 core.test.ts：Range GET/HEAD/ETag/416、Koa 3 中间件与鉴权、上传安全
      ├── libraryTasks.test.ts           # 迁移自 libraryTasks.test.ts
      ├── lyricsIo.test.ts               # 拆自 lyrics.test.ts：缓存读写、sidecar、ID3 内嵌歌词切片
      ├── nedbAndAudio.test.ts           # 拆自 core.test.ts：NeDB JSONL 持久化、FLAC 元数据解析、AudioWave
      ├── scanAndSse.test.ts             # 拆自 core.test.ts：scanDirectoryTree、runScan 全流程、SSE 接口
      └── semanticsPipeline.test.ts      # 拆自 semantics.test.ts：TrackSemanticsModel 与 API 集成
  ```

### 3.2 `vitest.config.ts` 关键配置

```ts
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globals: false,
    testTimeout: 15_000,
    hookTimeout: 15_000,
    pool: 'forks', // 确保各集成测试文件的 process.env.MUSIC_SERVER_CONFIG_DIR 彻底进程隔离
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/types/**', 'src/static/**/*.tsx', 'src/tasks/**'],
      reporter: ['text', 'html'],
    },
  },
})
```

> **为什么选 `pool: 'forks'`**：当前集成测试（如 `albumAndLibrary`、`scanAndSse`、`libraryTasks`）会修改 `process.env.MUSIC_SERVER_CONFIG_DIR` 并动态加载单实例 Model。使用 `forks` 进程隔离能保证每个测试文件拥有独立临时目录与独立 NeDB 实例，同时仍可多核并行提速！

### 3.3 `package.json` 脚本升级

```json
{
  "scripts": {
    "test": "vitest run",
    "test:unit": "vitest run tests/unit",
    "test:integration": "vitest run tests/integration",
    "test:watch": "vitest",
    "test:coverage": "vitest run --coverage",
    "check:size": "node scripts/checkFileSize.mjs"
  }
}
```

### 3.4 重点补齐的纯函数测试缺口矩阵

| 模块 | 之前状态 | 新增覆盖点 |
|---|---|---|
| `src/utils/obj.ts` | 未测试 | `excludeProps`（含不可变性、不存在键）、`filterExistProps`（`0`/`false`/`''`/`null`/`undefined` 边界） |
| `src/utils/music.ts` | 未直接测试 | `genMusicKeyword`（中英文大小写双写、路径两级目录、title 包含 basename 去重） |
| `src/utils/file.ts` | 仅测 `isMusicFile` | `buildFfmpegMetadataArgs`（特殊字符、空字段跳过、多字段映射） |
| `src/utils/album.ts` | 仅测 `getAlbumId` | `genAlbumInfo`（未知专辑回退名）、`resolveAlbumArtistSummary`（单歌手/多歌手/群星） |
| `src/utils/sse.ts` & `sseHub.ts` | 新增 | `formatSseFrame`、`parseAfterId`（header 优先/非法值兜底）、`SseEventHub` 环形截断、`reset`/`truncated`/`afterId` 回放 |
| `src/controller/library/prune.ts` | 部分间接测试 | `computePruneCandidates`（ignored/missing/corrupt 优先级、去重、样本截断、空目录安全保护） |
| `src/controller/libraryTasks/mappers.ts` | 间接测试 | `mapScanProgress`、`mapScanSummary`、`resolveScanConfig` 各 `TaskKind` 分支 |
| `src/utils/transcode.ts` | 未测纯函数 | 音频/视频容器识别、阈值判断、转码缓存路径与 key 生成 |
| `src/static/utils/color.ts` | 仅测 `getImgThemeColors` | `colorStr2rgbaArr`、`genColorStrByrgbaArr`、`genColorStrByColors`（非法输入、rgba/rgb 兼容） |
| `src/static/utils/coverColor.ts` | 未测试 | `clamp`、`rgbToHsl` ↔ `hslToRgb` 往返精度、`rgbToHex`、`rgbToRgba`、`deriveDynamicAccentTokens`（暗色/亮色极值） |
| `src/static/API/analyticsApi.ts` | 未测试 | `formatDurationZh`（0ms、秒、分钟、小时、负数边界） |
| `src/static/Components/SettingModal/formatters.ts` | 未测试 | `formatLogTime`、`formatFinishedTime`、`formatDuration`、`formatTrimmedPath`、`getTaskMetrics` |
| `src/static/Pages/SemanticsMaintenance/helpers.ts` | 未测试 | `parseTabParam`、`parsePageParam`、`buildDraftFromItem`、`toggleMultiValue`（上限截断/反选） |

---

## 四、其他建议一并落地的优化项

1. **统一 `src/utils/number.ts`（或归入 `security.ts` / `math.ts`）**：统一 `clampInt(value, min, max, fallback)` 与 `clampFloat`，消除 `library.ts` 与 `semantics.ts` 参数顺序相反的隐患。
2. **文件行数护栏脚本 `scripts/checkFileSize.mjs`**：扫描 `src/`、`scripts/`、`tests/` 下所有 `.ts`/`.tsx` 文件，超过 **500 行** 直接以非零退出码报错（并提示超过 400 行的 warning），可接入 `pnpm run typecheck` 或 CI，防止代码再次腐化。
3. **清理前端重复工具函数**：
   - 将 `readStorage` / `writeStorage` 抽到 `src/static/utils/storage.ts`；
   - 将时间/时长格式化统一复用，不再在每个页面/弹窗重复定义 `pad2`、`formatDuration`。
4. **收紧拆分模块的类型安全**：
   - 替换重构文件中可消除的 `as any`（特别是 `library.ts` 7 处、`scanner.ts` 3 处），使用明确接口或 `unknown` + 类型守卫。
5. **消除构建脚本的 `MODULE_TYPELESS_PACKAGE_JSON` 警告**：
   - 在 `package.json` 的 `build` / `watch` 脚本中为 `ts-node` 显式传入 `--compiler-options '{"module":"commonjs"}'`（与 `test`/`benchmark` 一致），避免每次构建都触发 Node 二次 ESM 重解析警告。
6. **更新 `scripts/benchmark.ts` 统计逻辑**：
   - 原 `countPass` 依赖正则 `/^PASS:/gm` 统计手写测试数，迁移 Vitest 后需改为解析 Vitest `--reporter=json` 或标准汇总输出，确保 `pnpm run benchmark` 继续正常产出准确测试数。

---

## 五、分阶段实施与验证计划

每个阶段结束后均执行：`pnpm run typecheck && pnpm run test && pnpm run build && pnpm run build-fe`，确认通过后再单独 commit。

| 阶段 | 内容 | 验收标准 |
|---|---|---|
| **Phase 1** | 接入 Vitest（安装 `vitest` + `@vitest/coverage-v8`，新增 `vitest.config.ts`），将现有 8 个 `tests/*.test.ts` 拆迁为 `tests/unit/*` + `tests/integration/*`，同步更新 `scripts/benchmark.ts` | `pnpm run test` 全绿，单测与集成测试目录分离，覆盖率命令可运行 |
| **Phase 2** | 抽离公共 `src/utils/sse.ts`、`src/utils/sseHub.ts` 与 `clampInt`，拆分后端大文件：`recommendations/`、`semantics/`、`stats/`、`artists/`、`library/`、`libraryTasks/` | 后端 `src/` 无超过 500 行文件，既有所有单测/集成测试全绿 |
| **Phase 3** | 拆分前端大文件：`SettingModal/`、`SemanticsMaintenance/`、`Player/`，提取纯格式化/状态辅助函数与公共 `storage.ts` | 前端 `src/static/` 无超过 500 行文件，`build-fe` 产物正常 |
| **Phase 4** | 拆分 `scripts/semanticPipeline.ts` 与 `scripts/benchmarkWorker.ts`，补齐第 3.4 节全部纯函数单测，新增 `scripts/checkFileSize.mjs`（500 行硬红线）并清理 `build/server.ts` 警告 | 全仓（`src/`、`scripts/`、`tests/`）无 >500 行文件；`pnpm run check:size`、`typecheck`、`test`、`build`、`build-fe`、`benchmark` 全部通过 |

---

## 六、风险与注意事项

- **Barrel 目录与同名文件切换**：将 `foo.ts` 替换为 `foo/index.ts` 时，必须先删除原 `foo.ts`，否则 Node/TS 会优先解析旧 `.ts` 文件而非目录。
- **Parcel 2 与 React 19**：拆分 `.tsx` 组件时保持 CSS Modules（`*.module.less`）相对引用路径正确，且修改目录结构后必要时清理 `.parcel-cache` 验证冷构建。
- **单实例模块与测试隔离**：`libraryModel` / `albumModel` / `artistUtil` 在模块顶层实例化，集成测试务必放在 `tests/integration/` 并在 `vitest.config.ts` 中保持 `pool: 'forks'`，确保测试间零状态污染。
- **不改动业务逻辑与外部 API 契约**：本次重构严格保持所有 HTTP API 路径、响应结构、SSE 事件格式与数据库文件（`@seald-io/nedb` JSONL）格式 100% 向后兼容。
