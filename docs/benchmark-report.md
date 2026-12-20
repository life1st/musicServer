# musicServer 优化前后 Benchmark 对比报告

> 运行时间：2026-12-20T06:23:04Z  
> 对比版本：Baseline `5def149` vs Optimized `8d3fba1`  
> 复现命令：`pnpm run benchmark`（支持 `-- --json <path>` 导出原始 JSON）

---

## 一、测试环境与方法

- **运行环境**：`darwin arm64` / Node `v24.20.0` / 8 cores (`Apple M2`)
- **隔离机制**：
  - 使用 `git worktree add --detach` 在临时目录检出基线提交 `5def149`，符号链接复用主仓库 `node_modules`。
  - 两个版本共用同一批合成测试夹具（20 × 3MB 带 ID3 + 20KB JPEG 封面的 MP3、1 × 10MB 带 ID3v2 USLT 的 MP3），各自在独立子进程（`scripts/benchmarkWorker.ts`）与独立临时 NeDB 目录运行，避免全局 Mock 与模块缓存污染。
  - 测试结束后自动清理符号链接、临时 worktree 与临时数据目录。

---

## 二、核心 Benchmark 对比表

| 维度 | 指标 | Baseline (`5def149`) | Optimized (`8d3fba1`) | 变化 / 提升 |
|---|---|---:|---:|---|
| 扫描元数据 + MD5 + 封面 | 20 × 3MB MP3 总耗时 | 3227.02 ms | 101.09 ms | **31.92x 更快** |
| 扫描元数据 + MD5 + 封面 | 单首平均耗时 | 161.35 ms | 5.05 ms | **31.95x 更快** |
| 扫描元数据 + MD5 + 封面 | `fs.promises.readFile` 次数 | 40 | 20 | **-50%**（-20 次） |
| 扫描元数据 + MD5 + 封面 | 累计读取字节数 | 120.79 MB | 60.39 MB | **-50%**（-60.39 MB） |
| 内嵌歌词提取 | 10 × 10MB MP3 总耗时 | 37.66 ms | 1.67 ms | **22.55x 更快** |
| 内嵌歌词提取 | 单次平均耗时 | 3.77 ms | 0.17 ms | **22.18x 更快** |
| 内嵌歌词提取 | 累计读取字节数 | 100.00 MB | 2.1 KB（2,180 B） | **48,101x 更少** |
| 内嵌歌词提取 | `readFile` 全量读盘次数 | 10 | 0 | **完全消除全量读盘** |
| NeDB (5,000 歌 / 500 专辑) | `getMusic(id)` × 200 | 93.57 ms | 2.96 ms | **31.61x 更快** |
| NeDB (5,000 歌 / 500 专辑) | `getMusicBy({ path })` × 200 | 106.42 ms | 2.00 ms | **53.21x 更快** |
| NeDB (5,000 歌 / 500 专辑) | `getAlbum(albumId)` × 200 | 8.18 ms | 1.62 ms | **5.05x 更快** |
| NeDB (5,000 歌 / 500 专辑) | 专辑搜索 × 50 | 10.75 ms | 16.35 ms | 1.52x 更慢（见说明） |
| 正则注入 / ReDoS | 恶意输入 `[*(a+)+$` 专辑搜索 | 抛出 `SyntaxError`（0.07 ms） | 安全返回 `[]`（0.32 ms） | **修复崩溃** |
| 正则注入 / ReDoS | 恶意输入 `[*(a+)+$` 曲库搜索 | 抛出 `SyntaxError`（0.04 ms） | 安全返回 `[]`（1.98 ms） | **修复崩溃** |
| HTTP Range 并发流 | 100 req / 并发 25 吞吐量 | 530.47 req/s | 790.75 req/s | **1.49x 更高** |
| HTTP Range 并发流 | 总耗时 | 188.51 ms | 126.46 ms | **1.49x 更快** |
| HTTP Range 并发流 | P50 / P95 延迟 | 45.64 / 62.55 ms | 28.91 / 48.94 ms | **P50 -36.7% / P95 -21.8%** |
| HTTP Range 并发流 | `HEAD` 状态码 / `ETag` | 200 / `false` | 200 / `true` | **补齐缓存校验头** |
| 前端封面取色 | 600×600 × 3 次耗时 | 481.90 ms | 0.96 ms | **501.98x 更快** |
| 前端封面取色 | `getImageData` 调用次数 | 1,080,000 | 3 | **360,000x 更少** |
| 前端封面取色 | Canvas 高度 / DOM 新增节点 | 15,000 px / 3 | 24 px / 0 | **修复公式与泄漏** |
| 前端封面取色 | 返回主色 R 通道（红底少蓝测试） | 30（误取少数蓝色） | 200（正确主色红色） | **修复排序方向** |
| 前端 `AudioWave` | 100 帧 `draw()` 耗时 | 8.39 ms | 1.47 ms | **5.71x 更快** |
| 前端 `AudioWave` | `lineTo` 调用次数 / 帧 | 2,331 | 399 | **5.84x 更少** |
| 前端 `AudioWave` | 连续 10 次 `start()` 活跃 RAF | 10 | 1 | **消除 RAF 叠加泄漏** |
| 前端 `Albums` 去重 | 2,000 专辑 × 20 轮耗时 | 193.75 ms | 3.41 ms | **56.82x 更快** |

---

## 三、工程质量与构建产物对比

| 指标 | Baseline (`5def149`) | Optimized (`8d3fba1`) | 变化 |
|---|---:|---:|---|
| `tsc --noEmit` 错误数 | 216 | 0 | **清零** |
| 单元测试通过数 | 12（仅歌词） | 22（12 歌词 + 10 核心） | **+10** |
| `dist/app.js` 体积 | 1,842.0 KB（1,886,193 B） | 1,827.0 KB（1,870,876 B） | **-15.0 KB** |
| `dist/scanDir.js` 体积 | 512.7 KB（524,979 B） | 507.7 KB（519,932 B） | **-4.9 KB** |
| `dist/getMusicMeta.js` 体积 | 513.0 KB（525,287 B） | 515.2 KB（527,605 B） | +2.3 KB（含原子封面提取） |

---

## 四、关键收益与权衡说明

1. **封面取色（501.98x 更快，DOM 泄漏清零）**：修复 `height * width / w` 反向公式后，采样 Canvas 从 `15,000px` 降至 `24px`，`getImageData` 由 `1,080,000` 次降为 `3` 次，并消除每次切歌向 `document.body` 追加离屏 `<canvas>` 的泄漏与升序误取杂色 Bug。
2. **扫描与哈希管线（31.92x 更快，磁盘 I/O 减半）**：使用 Node 原生 `crypto.createHash('md5')` 替换纯 JS `md5` 包，并在 worker 单次读盘阶段直接原子提取封面，彻底移除主进程二次全量读盘。
3. **内嵌歌词提取（22.55x 更快，读取量减少 48,101 倍）**：对 MP3 改为读取 ID3v2 10 字节 synchsafe header 后精确切片读取标签体（10 次 10MB 曲目总读取仅 2,180 字节）。
4. **NeDB 索引加速（5x ~ 53x）**：为 `id`、`path`、`albumId` 建立非唯一索引后，`getMusic`（31.61x）、`getMusicBy(path)`（53.21x）、`getAlbum`（5.05x）显著提速。
5. **诚实权衡 — 专辑搜索 × 50（10.75 ms → 16.35 ms，+0.11 ms/次）**：优化后采用单次 `$or` 查询并新增大小写不敏感标志 `i` 与 `escapeRegExp` 安全转义，在 NeDB 中单次 `$or` + `/i` 略慢于基线两次无 `i` 简单正则，但换来了：修复特殊字符 `SyntaxError` 崩溃、消除跨页重复与每页条数漂移（0~60）、支持大小写不敏感搜索。
6. **HTTP Range 流与前端渲染**：异步 `fs.promises.stat` 替代同步 `statSync` 后，并发 Range 吞吐提升 **1.49x** 并补齐 `ETag`/`Last-Modified`/`HEAD`；`Albums` 去重从 O(N²) 降至 O(N)（**56.82x 更快**）；`AudioWave` 单帧 `lineTo` 降至约 1/6 并彻底消除多条 RAF 叠加泄漏。

---

## 五、三阶段演进对比（引入 `node:sqlite` + 现代依赖栈后）

在完成 [dependency-upgrade-plan.md](./dependency-upgrade-plan.md) 全部阶段（`axios@1`、`esbuild@0.28`、`typescript@5.9`、`react-router-dom@7`、`@koa/router@16`、`music-metadata@13`、`jotai@3`、`React 19`、`node:sqlite` + FTS5、`koa@3`）后，在同一台机器与相同测试夹具下再次实测对比：

| 指标 | Baseline (`5def149`) | NeDB 索引版 (`8d3fba1`) | `node:sqlite` + 现代栈（Stage D4） | 说明 |
|---|---:|---:|---:|---|
| 音频元数据 + MD5 + 封面 (20×3MB) | 3227.02 ms | 101.09 ms | 107.83 ms | **29.9x vs 基线** |
| 内嵌歌词提取 (10×10MB MP3) | 37.66 ms | 1.67 ms | 1.60 ms | **23.5x vs 基线** |
| 数据库 `getMusic(id)` × 200 | 93.57 ms | 2.96 ms | 3.77 ms | **24.8x vs 基线**，无需全量常驻内存 |
| 数据库 `getMusicBy(path)` × 200 | 106.42 ms | 2.00 ms | 7.74 ms | **13.7x vs 基线**，真实落盘持久化 |
| 数据库 `getAlbum(albumId)` × 200 | 8.18 ms | 1.62 ms | 1.89 ms | **4.3x vs 基线** |
| 数据库专辑搜索 × 50 | 10.75 ms | 16.35 ms | **6.25 ms** | **2.62x 快于 NeDB 索引版 / 1.72x 快于基线**，彻底消除之前 `$or`+`/i` 回退 |
| HTTP Range 吞吐 (100 req / 并发 25) | 530.47 req/s | 790.75 req/s | 694.37 req/s | **1.31x vs 基线**（Koa 3 + `@koa/router@16`，`HEAD=200`, `ETag=true`） |
| HTTP Range P50 / P95 延迟 | 45.64 / 62.55 ms | 28.91 / 48.94 ms | 33.31 / 53.87 ms | 显著优于基线 |
| 封面取色 `getImgThemeColors` × 3 | 481.90 ms | 0.96 ms | 0.97 ms | **497x vs 基线**，0 DOM 泄漏 |
| `AudioWave` 100 帧绘制 | 8.39 ms | 1.47 ms | 1.51 ms | 活跃 RAF 恒为 1 |
| `Albums` 去重 (2,000×20) | 193.75 ms | 3.41 ms | 3.42 ms | **56.7x vs 基线** |
| TypeScript 错误 / 单测通过数 | 216 / 12 | 0 / 22 | **0 / 25** | 含 FLAC 多格式解析、NeDB 迁移、Koa 3 集成测试 |
| 生产依赖 `pnpm audit --prod` 漏洞 | 32 (`12H/18M/2L`) | 32 (`12H/18M/2L`) | **0** | 全部清零 |
| 构建产物体积 `app` / `scanDir` / `getMusicMeta` | 1842.0 / 512.7 / 513.0 KB | 1827.0 / 507.7 / 515.2 KB | 2166.2 / 507.7 / 810.0 KB | `node:sqlite` 已外部化；增量主要来自 `music-metadata@13` 全格式解码器 |

---

## 六、最终定型：`@seald-io/nedb@4.1.2`（社区维护新版）实测结果

应需求保持非关系型文档存储并兼容既有 JSONL 数据文件，随后由 `node:sqlite` 切换至社区活跃维护的 **`@seald-io/nedb@^4.1.2`**（保留 Koa 3、`@koa/router@16`、`music-metadata@13`、`jotai@3`、React 19 与全部安全/性能优化），同一台机器实测数据如下：

| 指标 | Baseline (`5def149`) | NeDB 索引版 (`8d3fba1`) | `node:sqlite` (`3ccd497`) | 最终 `@seald-io/nedb@4.1.2` |
|---|---:|---:|---:|---:|
| 音频元数据 + MD5 + 封面 (20×3MB) | 3227.02 ms | 101.09 ms | 107.83 ms | **105.62 ms**（30.6x vs 基线） |
| 内嵌歌词提取 (10×10MB MP3) | 37.66 ms | 1.67 ms | 1.60 ms | **1.50 ms**（25.1x vs 基线） |
| 数据库 `getMusic(id)` × 200 | 93.57 ms | 2.96 ms | 3.77 ms | **1.34 ms**（69.8x vs 基线） |
| 数据库 `getMusicBy(path)` × 200 | 106.42 ms | 2.00 ms | 7.74 ms | **0.89 ms**（119.6x vs 基线） |
| 数据库 `getAlbum(albumId)` × 200 | 8.18 ms | 1.62 ms | 1.89 ms | **0.75 ms**（10.9x vs 基线） |
| 数据库专辑搜索 × 50 | 10.75 ms | 16.35 ms | 6.25 ms | **11.73 ms**（1.39x 快于 `8d3fba1`） |
| HTTP Range 吞吐 (100 req / 并发 25) | 530.47 req/s | 790.75 req/s | 694.37 req/s | **599.74 req/s**（1.13x vs 基线，`HEAD=200`, `ETag=true`） |
| 封面取色 `getImgThemeColors` × 3 | 481.90 ms | 0.96 ms | 0.97 ms | **0.95 ms**（507x vs 基线） |
| `AudioWave` 100 帧 / 10 次 `start()` | 8.39 ms / 10 RAF | 1.47 ms / 1 RAF | 1.51 ms / 1 RAF | **1.44 ms / 1 RAF** |
| `Albums` 去重 (2,000×20) | 193.75 ms | 3.41 ms | 3.42 ms | **3.36 ms**（57.7x vs 基线） |
| TypeScript 错误 / 单测通过数 | 216 / 12 | 0 / 22 | 0 / 25 | **0 / 25** |
| 生产依赖 `pnpm audit --prod` 漏洞 | 32 | 32 | 0 | **0** |
| 构建产物 `app` / `scanDir` / `getMusicMeta` | 1842.0 / 512.7 / 513.0 KB | 1827.0 / 507.7 / 515.2 KB | 2166.2 / 507.7 / 810.0 KB | 2197.5 / 507.7 / 810.0 KB |
