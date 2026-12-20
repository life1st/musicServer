# musicServer 分阶段依赖升级与架构演进方案

> 基线提交：`d5e3deb`（`master` 分支）  
> 编写日期：2026-12-20  
> 关联文档：[optimization-plan.md](./optimization-plan.md) | [benchmark-report.md](./benchmark-report.md)

---

## 一、依赖健康度与安全漏洞基线

执行 `pnpm audit` 与 `pnpm outdated` 实测检出 **32 个安全漏洞**（`0 Critical / 12 High / 18 Moderate / 2 Low`）以及多项已停维 / 废弃依赖：

### 1.1 `pnpm audit` 漏洞分布

| 包名 | 当前版本 | 目标版本 | 漏洞数 | 严重级别与来源 |
|---|---|---|---:|---|
| `axios` | `0.27.2` | `^1.22.0` | **24** | `10H / 13M / 1L`（SSRF、凭据泄露、ReDoS 等） |
| `react-router-dom` (`react-router`) | `6.30.6` | `^7.18.8` | **4** | `1H / 3M`（路由安全通告） |
| `nodemon` (`semver@5/7.0`) | `2.0.22` | `^3.1.14` | **2** | `1H / 1M`（间接依赖旧版 `semver` ReDoS） |
| `esbuild` | `0.14.54` | `^0.28.2` | **1** | `1M`（且不支持 TS 4.9+ `satisfies` 等语法） |
| `crypto-browserify` (`elliptic`) | `3.12.1` | 移除 | **1** | `1L`（未被项目使用的历史 Browserify polyfill） |

### 1.2 冗余、废弃与停维依赖清单

| 类别 | 包名 | 现状说明 | 处理方式 |
|---|---|---|---|
| 空占位 / 已被替代 | `zlib`, `md5` | `zlib@1.0.5` 为废包；`md5` 仅 `src/utils/album.ts` 残余 1 处引用 | 用 Node 原生 `crypto` 替代并移除 |
| 冗余 Browserify Polyfill（13 个） | `assert`, `browserify-zlib`, `buffer`, `console-browserify`, `crypto-browserify`, `events`, `path-browserify`, `process`, `querystring-es3`, `stream-browserify`, `stream-http`, `url`, `util` | `devDependencies` 历史遗留，零有效业务引用 | 全部移除，用 Parcel 2 打包验证 |
| 已废弃路由 | `koa-router@12.0.1` | npm 官方已标记 deprecated | 迁移至 `@koa/router@^16.0.0` |
| 旧版前端工具包 | `react-confirm@0.2.4`, `react-svg@15.1.21`, `react-transition-group@4.4.5` | 存在 React 18/19 兼容风险或运行时冗余 | 自研 `createRoot` 弹框、缓存安全内联 SVG 组件、纯 CSS 过渡 |
| 停维核心状态管理 | `recoil@0.7.7` | 已停止维护，阻断 React 19 升级 | 迁移至 `jotai@^3.1.0`（原子模型 1:1 映射） |
| 停维本地数据库 | `nedb-promises@6.2.4` | 已停止维护，全量内存加载，无事务与全文索引 | 迁移至 Node 22+ 内置 `node:sqlite` + FTS5（含 NeDB JSONL 自动迁移） |
| 主版本可演进 | `koa@2.16.4`, `react@18.3.1`, `typescript@4.9.5`, `@types/node@18.19.130` | 落后主版本 | 升级至 `koa@^3.3.1`, `react@^19.3.1`, `typescript@^5.9.3`, `@types/node@^22.20.8` |

> 注：`typescript` 本轮升级至 `5.9.x`（而非 `7.x`），以确保与 `ts-node@10.9.2` 及 `parcel@2.16.4` 完全兼容；运行环境基线同步升级至 **Node 22 LTS**（满足 `@koa/router@16`、`jotai@3` 及内置 `node:sqlite` 要求）。

---

## 二、分阶段升级路线图

### Stage D1（Phase 1）：安全止血与冗余清理 — 目标清除 28/32 漏洞
- 将 `src/utils/album.ts` 的 `md5` 替换为原生 `crypto.createHash('md5')`，移除 `typings.d.ts` 中的 `md5` 声明。
- 移除 `md5`, `zlib` 及 13 个历史 Browserify polyfill（若 Parcel 打包报缺则仅保留最小集）。
- 升级 `axios@^1.22.0`、`esbuild@^0.28.2`、`nodemon@^3.1.14`、`typescript@^5.9.3`、`@types/node@^22.20.8`。
- 适配 `build/server.ts`：`target` 升至 `'node22'`，`--watch` 模式迁移至 `esbuild.context()` + `onEnd` 插件。
- 将 `dockerfile` 与两份 GitHub Actions 的 Node 基线升至 Node 22 LTS。
- **验收标准**：`pnpm i --frozen-lockfile && pnpm run typecheck && pnpm run test && pnpm run build && pnpm run build-fe` 全通过；`pnpm audit` 仅剩 `react-router` 4 项。

### Stage D2（Phase 2）：路由 / 中间件 / 弹框 / SVG 现代化与多格式元数据 — 清零 32/32 漏洞
- `react-router-dom`: `6.30.6` → `^7.18.8`（Library 模式平滑升级，清零剩余 4 项漏洞）。
- `koa-router` → `@koa/router@^16.0.0`（更新 `src/routers/` 全部 8 个文件与 `tests/core.test.ts`）。
- 新建 `src/static/Components/ModalBox/portal.tsx`（基于 `createRoot`），重构 `Confirm`/`Loading`/`Toast` 后移除 `react-confirm`。
- 重写 `src/static/Components/Svg.tsx`（会话级缓存 + `DOMParser` 清洗 `<script>` / `on*` 属性后安全内联），移除 `react-svg`。
- 新增 `music-metadata@^13.6.2` 并封装 `src/utils/audioMetadata.ts`，为 `.flac`/`.m4a`/`.ogg`/`.opus`/`.wav`/`.aac` 提供完整的标签、封面与内嵌歌词读取（MP3 保留高速 ID3 路径）。
- **验收标准**：`pnpm audit` 达成 **0 vulnerabilities**；`pnpm run typecheck && pnpm run test && pnpm run build && pnpm run build-fe` 全通过。

### Stage D3（Phase 3A）：状态管理迁移与 React 19 升级
- `recoil` → `jotai@^3.1.0`：重写 `src/static/model/` 下 8 个原子文件、`index.tsx`（`Provider`）、`useLoadmore.ts`（`PrimitiveAtom`）及全部页面/组件 hooks。
- 移除 `react-transition-group`（保留 `Player`/`Menubar` 现有 CSS 过渡动画类名）。
- 升级 `react@^19.3.1`, `react-dom@^19.3.1`, `@types/react@^19.3.4`, `@types/react-dom@^19`，修复 React 19 类型变化。
- **验收标准**：`pnpm i --frozen-lockfile && pnpm audit && pnpm run typecheck && pnpm run test && pnpm run build-fe` 全通过。

### Stage D4（Phase 3B）：`node:sqlite` + FTS5 数据库迁移与 `koa@3` 升级
- 新增 `src/model/sqliteDb.ts`（基于 Node 22+ 内置 `node:sqlite` `DatabaseSync`，开启 WAL 模式），建表（`music`, `deleted_music`, `albums`, `playlists`, `music_fts`）及 B-Tree 索引。
- 内置 **NeDB JSONL 一次性无损迁移**：自动解析 `libraryModel` / `deletedLibraryModel` / `albumModel` / `playlistModel`（含 `$$deleted` 删除标记与同 `_id` 覆写），单事务导入 SQLite。
- 重写 `libraryModel.ts`、`albumModel.ts`、`playlistModel.ts`，多词与专辑搜索采用参数化 `LIKE ... ESCAPE '\'`（彻底防注入与 ReDoS），保持公开接口兼容；`build/server.ts` 添加 `external: ['node:sqlite']`，移除 `nedb-promises`。
- 升级 `koa@^3.3.1`，并在 `tests/core.test.ts` 中新增 Koa 3 全链路 HTTP 集成测试与 NeDB 自动迁移测试。
- 适配 `scripts/benchmark.ts` 独立实测 SQLite/原生栈性能并与历史基线对比，结果追加记录至 `docs/benchmark-report.md`。
- **验收标准**：`pnpm i --frozen-lockfile && pnpm audit`（0 漏洞）且 `typecheck` / `test` / `build` / `build-fe` / `benchmark` 全部通过。

---

## 三、风险与回退策略

- 若移除某个 Browserify polyfill 触发 Parcel 打包报错，仅保留该最小依赖并记录原因。
- 若 `koa@3` 与现有 `koa-static@5` / `koa-bodyparser@4` / `koa-compress@5` 出现真实运行时不兼容，保留 `koa@2.16.4` 并单独评估中间件替代方案。
- 若 `music-metadata@13` 在 `esbuild` 打包或 `ts-node` CJS 下遇到 ESM 加载限制，在封装层采用动态 `import()` 或将 `music-metadata` 设为合理打包方式。
- 每阶段独立 commit，任意阶段均可安全单独回滚。

---

## 四、执行完成状态

| 阶段 | Commit | 结果摘要 |
|---|---|---|
| Stage D0 | `f5a9f89` | 沉淀本依赖升级方案并关联 `optimization-plan.md` |
| Stage D1 | `bef777c` | 替换 `md5` 为原生 `crypto`，移除 `zlib`/12 个 Browserify polyfill（`process` 在 D3 随 `recoil` 移除），升级 `axios@1.22`、`esbuild@0.28`、`nodemon@3.1`、`typescript@5.9`、`@types/node@22` 及 Node 22 基线；生产漏洞 `32 → 4` |
| Stage D2 | `3c6836b` | 升级 `react-router-dom@7.18`（启用 Parcel `packageExports`）、迁移 `@koa/router@16`、自研 `createRoot` 弹框替代 `react-confirm`、缓存清洗内联 `Svg` 替代 `react-svg`、接入 `music-metadata@13` 多格式解析；生产漏洞 **`4 → 0`** |
| Stage D3 | `5305f9e` | `recoil` → `jotai@3.1` 并彻底移除 `process` polyfill、移除 `react-transition-group`、升级 `react@19.3` / `react-dom@19.3` / `@types/react@19.3` |
| Stage D4 | `3ccd497` | 初版迁移至 `node:sqlite` + 升级 `koa@3.3.1` 与测试（历史记录） |
| Stage D4-fix | `dcf0956` | 修复 Docker `USER node` 挂载 `/config` 权限问题 |
| Stage D5 | 见最新提交 | 切换回社区活跃维护的 **`@seald-io/nedb@^4.1.2`**（保持非关系型 JSONL 格式兼容、移除 `sqliteDb.ts`，点查性能较基线提升 10.9x~119.6x），保留 Koa 3 与其余全部现代依赖升级，`pnpm audit --prod` 保持 **0 vulnerabilities** |

> 注：开发依赖 `nodemon@3.1.14` 间接包含 2 个 moderate `minimatch` 通告，仅影响本地开发监听，不影响生产构建与镜像（`pnpm audit --prod` 为 **0 vulnerabilities**）。
