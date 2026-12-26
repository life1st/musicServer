# AGENTS.md — `musicServer` 工程规范与最佳实践

本文档沉淀 `musicServer` 的架构约定、硬性红线与日常迭代最佳实践，供后续开发与 Agent 协作时遵循，避免代码库再次腐化或引入坏味道。

---

## 1. 文件体量与模块化红线

- **硬上限：单文件 ≤ 500 行**：覆盖 `src/`、`scripts/`、`tests/`、`build/`、`app.ts` 下所有 `.ts` / `.tsx` 文件（> 400 行触发软警告），由 `pnpm run check:size`（[checkFileSize.mjs](scripts/checkFileSize.mjs)）强制校验。
- **禁止连续/嵌套三元判断**：严禁在代码中出现连续或嵌套三元表达式（如 `a ? b : c ? d : e` 或 `a ? (b ? c : d) : e`），统一由 `pnpm run lint`（[checkLint.mjs](scripts/checkLint.mjs)）基于 TypeScript AST 强制拦截；多分支逻辑必须使用早返回辅助函数、查找表（`Record`）、`switch` 或局部 `render*` 函数表达。
- **纯函数与副作用分离**：将纯计算逻辑（解析、归一化、格式化、打分、映射、清理候选计算等）抽离到无 IO 依赖的独立文件（`helpers.ts`、`formatters.ts`、`mappers.ts`、`prune.ts` 等），确保可在毫秒级运行单元测试。
- **目录 Barrel 拆分规范**：模块接近 350–400 行时，拆分为同名目录 + 职责单一的子文件 + `index.ts` 统一 re-export 对外 API。拆分后**必须删除原 `foo.ts`**，防止 TypeScript / Node / Parcel 解析优先级遮蔽 `foo/index.ts`。
- **公共工具单一来源（禁止重复造轮子）**：
  - 数值夹紧：`src/utils/number.ts` 的 `clampInt` / `clampFloat`（统一签名 `(value, min, max, fallback)`），禁止各文件再定义本地 `clampInt`。
  - 安全与分页：`src/utils/security.ts` 的 `escapeRegExp`、`sanitizeSearchQuery`、`isPathInsideDir`、`parsePagination`。严禁将未转义的用户输入直接传入 `new RegExp(...)` 或未校验路径传入 `fs.*`。
  - 前端存储：`src/static/utils/storage.ts` 的 `readStorage` / `writeStorage`。

---

## 2. 后端最佳实践

### 数据持久化（`@seald-io/nedb`）
- 持久化引擎固定使用社区维护的 **`@seald-io/nedb`**（JSONL 文件存放在 `CONFIG_DIR/db`），未经用户明确同意不得切换数据库引擎。
- 所有 NeDB Model **必须复用泛型基类 `NeDbRepo<T>`**（[baseRepo.ts](src/model/baseRepo.ts)），不要重复编写 `Datastore` 初始化、`ensureIndexAsync`、`autoloadPromise`、定时 compact 或游标类型强转样板代码。
- 当 `NODE_ENV === 'test'` 时禁止启动自动压缩定时器（`setAutocompactionInterval`）。

### 音频元数据与歌词
- **读路径**：所有音频元数据、封面提取与内嵌歌词读取统一使用 **`music-metadata`** 的 `parseAudioMetadata()`（[audioMetadata.ts](src/utils/audioMetadata.ts)，固定传 `{ skipCovers, duration: false, skipPostHeaders: true }`）。禁止再引入 MP3 与非 MP3 的双读分支或手写 ID3v2 字节解析。
- **写路径**（[file.ts](src/utils/file.ts) 的 `updateMusicID3`）：
  - `.mp3`：使用 `node-id3` 原地写入；
  - `.flac` / `.m4a` / `.mp4` / `.aac` / `.ogg` / `.opus`：使用 `ffmpeg` 无损重封装（`-c copy`，`buildFfmpegMetadataArgs`）+ 临时文件原子替换；
  - `.wav`：使用 `updateWavId3Chunk` 写入 Unicode RIFF `id3 ` 块 + 原子替换。
- **内嵌歌词**：保留 `extractEmbeddedLyric`（[localSource.ts](src/utils/lyrics/localSource.ts)）在歌词解析链（`缓存 .lrc → 同目录旁车 .lrc → 音频内嵌歌词 → 在线歌词`）中的位置，确保历史未缓存或外部补写标签的曲目仍可正常读取。

### 媒体扫描、后台任务与 SSE
- **单一 SSE 通道**：所有耗时曲库任务（`scan`、`sync`、`prune`、`rebuild_albums`、`rebuild_artists` 等）统一由 `libraryTasks`（[src/controller/libraryTasks/index.ts](src/controller/libraryTasks/index.ts)）编排，并仅通过 **`GET /api/library/tasks/events`** 推送。禁止再新增平行 SSE 接口或重复维护 `SseEventHub`。
- **复用公共 SSE 基础设施**：统一使用 `attachKoaSseStream` / `formatSseFrame` / `parseAfterId`（[sse.ts](src/utils/sse.ts)）与 `SseEventHub`（[sseHub.ts](src/utils/sseHub.ts)）。
  - `app.ts` 中的 `koa-compress` 必须排除 `text/event-stream`，避免压缩缓冲阻塞实时帧推送。
  - `app.ts` 的 `shutdown()` 必须在 `server.close()` 前调用 `library.stopScan()` 与 `libraryTasks.closeSseClients()`，确保存在长连接时收到 `SIGTERM` 仍能立即以退出码 `0` 优雅退出。
- **低配设备友好并发**：扫描解析保留在主进程内使用有界异步并发（`runConcurrentParsing`，[scanPipeline.ts](src/controller/library/scanPipeline.ts)），并发度由 `computeScanWorkerCount()` 按 CPU/内存自动限制（上限 4，低配设备自动降为 1），并保持 `setImmediate` 让出事件循环与批量落盘背压（`MAX_IN_FLIGHT_FLUSHES = 2`）。无基准数据证明净收益前，不要重新引入 `child_process.fork` / `worker_threads` 池。
- **忽略规则**：始终使用精确 basename 与 `.` 前缀匹配（`shouldIgnoreEntry`、`shouldIgnorePath`，[scanner.ts](src/utils/scanner.ts)），禁止使用 `path.includes(...)` 子串匹配。

### 构建与脚本
- 服务端通过 `esbuild`（[build/server.ts](build/server.ts)）打包为单一产物 `dist/app.js`。
- 所有 `ts-node` 命令统一附带 `--compiler-options '{"module":"commonjs"}'`，消除 Node 的 `MODULE_TYPELESS_PACKAGE_JSON` 警告。

---

## 3. 前端最佳实践

### 样式体系（Tailwind CSS v4）
- **禁止新增 `.less` 文件**：全站样式统一使用 **Tailwind CSS v4**（`.postcssrc` + `@tailwindcss/postcss`）与唯一样式入口 [src/static/styles.css](src/static/styles.css)。
- **语义化主题变量**：优先使用 `@theme inline` 映射的语义类（`bg-bg`、`bg-surface`、`bg-surface-elevated`、`border-border`、`text-text`、`text-text-secondary`、`text-text-muted`、`text-accent`、`bg-accent`、`bg-accent-soft`、`text-success`、`bg-success-soft`、`text-warning`、`bg-warning-soft`、`text-danger`、`bg-danger-soft`、`shadow-[var(--shadow-md)]`、`rounded-[var(--radius-md)]`），禁止硬编码色值，以保证浅色模式、深色模式与封面动态取色自动一致。

### React / 状态管理 / 构建
- 技术栈：React 19 + Jotai v3 + React Router v7 + Parcel 2。
- 组件接近 350 行时及时拆出自定义 Hook（如 `useAudioPlayback`、`useRadioInfinitePlay`、`useLibraryTaskStream`）、纯格式化/辅助函数与子区块组件。
- 所有 `useEffect` 必须正确清理定时器、`EventSource`、`requestAnimationFrame` 与 `window` 事件监听。
- 移动或删除文件后若 Parcel 2 报缓存异常（`bundleInfoMap[bundleId] is not iterable`），执行 `rm -rf .parcel-cache && pnpm run build-fe`。

---

## 4. 测试与提交门禁（Vitest）

- **测试框架**：Vitest（[vitest.config.mts](vitest.config.mts)），启用 `pool: 'forks'` 并通过 [tests/setup.ts](tests/setup.ts) 自动为每个测试进程隔离临时 `MUSIC_SERVER_CONFIG_DIR` 与 `MUSIC_SERVER_MUSIC_DIR`。测试严禁读写宿主真实的 `~/Documents/musicServer/config` 或 `/music`。
- **目录分层**：
  - `tests/unit/*.test.ts` — 零 IO、毫秒级纯函数单元测试（`pnpm run test:unit`）。
  - `tests/integration/*.test.ts` — 文件系统、NeDB、HTTP、SSE 与服务级集成测试（`pnpm run test:integration`）。
- **基本原则**：每新增一个纯函数或修复一处逻辑 Bug，都在 `tests/unit/` 补充或更新对应单测。

### 提交前全量门禁
每次 commit 前必须通过以下全部检查：
```bash
pnpm run check:size && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run build && pnpm run build-fe
```
- `check:size`：0 个文件 > 500 行
- `lint`：0 处连续/嵌套三元表达式
- `typecheck`：0 个 TypeScript 错误
- `test`：全部单元测试与集成测试通过
- `pnpm audit --prod`：保持生产依赖 0 漏洞
- 严禁提交 `dist/`、`.parcel-cache/` 或任何临时测试目录。
