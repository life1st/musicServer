# AGENTS.md — `musicServer` Engineering Guidelines

This document captures the architecture conventions, hard guardrails, and best practices for iterating on `musicServer` without reintroducing bloat or code smells.

---

## 1. File Size & Modularity Guardrails

- **Hard limit: ≤ 500 lines** per `.ts` / `.tsx` file across `src/`, `scripts/`, `tests/`, `build/`, and `app.ts` (soft warning at > 400 lines). Enforced by `pnpm run check:size` ([checkFileSize.mjs](scripts/checkFileSize.mjs)).
- **Pure logic vs. side effects**: Put pure calculations (parsing, normalization, formatting, scoring, mapping, pruning candidate selection) into side-effect-free modules (`helpers.ts`, `formatters.ts`, `mappers.ts`, `prune.ts`, etc.) so they can be unit-tested in milliseconds without FS/DB/HTTP setup.
- **Barrel directory splitting**: When a module grows past ~350–400 lines, split it into a folder with cohesive single-responsibility files and an `index.ts` barrel re-exporting the public API. Always delete the original `foo.ts` file so TypeScript/Node/Parcel don't shadow `foo/index.ts`.
- **Single source of truth for utilities**:
  - Numeric clamping: `clampInt`, `clampFloat` in `src/utils/number.ts` (signature: `(value, min, max, fallback)`). Do not redefine local `clampInt` helpers.
  - Security & pagination: `escapeRegExp`, `sanitizeSearchQuery`, `isPathInsideDir`, `parsePagination` in `src/utils/security.ts`. Never pass raw user input into `new RegExp(...)` or unvalidated paths into `fs.*`.
  - Frontend storage: `readStorage`, `writeStorage` in `src/static/utils/storage.ts`.

---

## 2. Backend Best Practices

### Persistence (`@seald-io/nedb`)
- Persistence uses community-maintained **`@seald-io/nedb`** (JSONL files in `CONFIG_DIR/db`). Do not switch database engines without explicit user approval.
- All NeDB models MUST use the generic **`NeDbRepo<T>`** wrapper ([baseRepo.ts](src/model/baseRepo.ts)) instead of duplicating `Datastore` initialization, `ensureIndexAsync`, `autoloadPromise`, autocompaction, or cursor casting boilerplate.
- Never run autocompaction timers when `NODE_ENV === 'test'`.

### Audio Metadata & Lyrics
- **Read path**: Standardize all audio metadata, cover extraction, and embedded lyric reading on **`music-metadata`** via `parseAudioMetadata()` ([audioMetadata.ts](src/utils/audioMetadata.ts), using `{ skipCovers, duration: false, skipPostHeaders: true }`). Do not add separate MP3-vs-non-MP3 read branches or manual ID3v2 byte parsers.
- **Write path**: Keep `node-id3` strictly limited to MP3 tag writing (`updateMusicID3` in `src/utils/file.ts`); non-MP3 writes use `ffmpeg` (`buildFfmpegMetadataArgs`).
- **Embedded lyrics**: Keep `extractEmbeddedLyric` ([localSource.ts](src/utils/lyrics/localSource.ts)) in the lyric resolution chain (`cache → sidecar .lrc → embedded → online`) so tracks without pre-cached DB lyrics or externally updated tags still resolve.

### Media Scanner, Background Tasks & SSE
- **Single SSE stream**: All long-running library operations (`scan`, `sync`, `prune`, `rebuild_albums`, `rebuild_artists`, etc.) are orchestrated by `libraryTasks` ([src/controller/libraryTasks/index.ts](src/controller/libraryTasks/index.ts)) and streamed over **`GET /api/library/tasks/events`**. Do not add parallel SSE endpoints or duplicate `SseEventHub` instances.
- **Shared SSE primitives**: Reuse `attachKoaSseStream` / `formatSseFrame` / `parseAfterId` ([sse.ts](src/utils/sse.ts)) and `SseEventHub` ([sseHub.ts](src/utils/sseHub.ts)).
  - `koa-compress` in `app.ts` MUST exclude `text/event-stream` so frames flush immediately.
  - `shutdown()` in `app.ts` MUST call `library.stopScan()` and `libraryTasks.closeSseClients()` before `server.close()` so `SIGTERM` exits with code `0` immediately even with open SSE connections.
- **Low-spec safe concurrency**: Keep parsing inside the main process with bounded async concurrency (`runConcurrentParsing` in `src/controller/library/scanPipeline.ts`), `computeScanWorkerCount()` (capped by CPU/RAM to ≤ 4, dropping to 1 on low-spec devices), `setImmediate` event-loop yields, and batch flush backpressure (`MAX_IN_FLIGHT_FLUSHES = 2`). Do not reintroduce `child_process.fork` / `worker_threads` pools without benchmarks proving net benefit.
- **Ignore rules**: Always use exact basename + dot-prefix matching (`shouldIgnoreEntry`, `shouldIgnorePath` in `src/utils/scanner.ts`). Never use substring `path.includes(...)` filters.

### Server & Build
- Single server bundle (`dist/app.js`) built via `esbuild` ([build/server.ts](build/server.ts)).
- Run `ts-node` scripts with `--compiler-options '{"module":"commonjs"}'` so Node does not emit `MODULE_TYPELESS_PACKAGE_JSON` warnings.

---

## 3. Frontend Best Practices

### Styling (Tailwind CSS v4)
- **No `.less` files**: All styling uses **Tailwind CSS v4** (`@tailwindcss/postcss` via `.postcssrc`) and the single stylesheet [src/static/styles.css](src/static/styles.css). Do not add new `.less` or `.module.less` files.
- **Theme tokens**: Always use semantic `@theme inline` utilities (`bg-bg`, `bg-surface`, `bg-surface-elevated`, `border-border`, `text-text`, `text-text-secondary`, `text-text-muted`, `text-accent`, `bg-accent`, `bg-accent-soft`, `text-success`, `bg-success-soft`, `text-warning`, `bg-warning-soft`, `text-danger`, `bg-danger-soft`, `shadow-[var(--shadow-md)]`, `rounded-[var(--radius-md)]`) instead of hardcoded hex colors. This ensures light mode, dark mode, and dynamic cover accent colors stay consistent automatically.

### React / State / Build
- Stack: React 19 + Jotai v3 + React Router v7 + Parcel 2.
- Keep page/modal components focused: extract custom hooks (`useAudioPlayback`, `useRadioInfinitePlay`, `useLibraryTaskStream`), pure formatters/helpers, and sub-sections when a component approaches 350 lines.
- Always clean up timers, `EventSource`, `requestAnimationFrame`, and `window` listeners in `useEffect` return callbacks.
- If Parcel 2 throws stale cache errors (`bundleInfoMap[bundleId] is not iterable`) after renaming/deleting files, run `rm -rf .parcel-cache && pnpm run build-fe`.

---

## 4. Testing & Verification (Vitest)

- **Runner**: Vitest (`vitest.config.mts`) with `pool: 'forks'` and automatic per-worker temp isolation via [tests/setup.ts](tests/setup.ts). Tests MUST never read/write the user's real `~/Documents/musicServer/config` or `/music`.
- **Directory split**:
  - `tests/unit/*.test.ts` — fast, zero-IO pure function tests (`pnpm run test:unit`).
  - `tests/integration/*.test.ts` — FS, NeDB, HTTP, SSE, and end-to-end service tests (`pnpm run test:integration`).
- **Rule of thumb**: Whenever you add a pure helper or fix a logic bug, add/update a targeted test in `tests/unit/`.

### Pre-Commit Verification Gate
Run the full gate before every commit:
```bash
pnpm run check:size && pnpm run typecheck && pnpm run test && pnpm run build && pnpm run build-fe
```
- `check:size`: 0 files > 500 lines
- `typecheck`: 0 TypeScript errors
- `test`: all unit & integration suites green
- `pnpm audit --prod`: keep at 0 production vulnerabilities
- Never commit `dist/`, `.parcel-cache/`, or temporary test directories.
