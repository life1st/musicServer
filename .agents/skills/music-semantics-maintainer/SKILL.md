---
name: music-semantics-maintainer
description: 通过线上 HTTP API 维护、清洗并逐首重打 mies/music（musicServer）曲库的音频元数据与语义标签。当用户要求给新入库专辑打标、清理 untagged/stale/low_confidence 曲目、先修复乱码或非 MP3 元数据再补标、核查语义覆盖率，或希望通过订阅制 Agent 零 API 账单维护曲库标签时触发。
---
# music-semantics-maintainer

用于通过线上 HTTP 接口维护 `mies/music`（`musicServer`）曲库音频元数据与逐首语义标签的标准作业流程，与服务端 `src/controller/semanticsTagger.ts` 和 `scripts/semanticPipeline.ts` 共用同一套词表、校验规则、提示词规范与批次格式。

## 适用场景

- 新专辑或新曲目扫描入库后，`/semantics` 页面出现 `untagged`（无标签）项。
- 曲目 ID3 或非 MP3 元数据经过编辑或清洗，变为 `stale`（元数据变更 / 需更新）项。
- 需要排查或清洗 `low_confidence` 曲目、修复元数据乱码（GBK 乱码、文件名当歌名、缺失歌手或专辑），或对多风格歌手做逐首精细重打标。
- 希望通过订阅制 Agent 手动维护语义标签以节省外部 LLM API 账单（渠道 2）。如果只是小批量快速补齐且服务端已配置 `LLM_API_KEY`，用户也可以直接在 `/semantics` 页面点击「AI 补齐标签」（渠道 1，`POST /api/semantics/auto-tag/start`）。

## 核心原则

- **先修元数据，再打语义标签**：若曲目缺失 `artist` / `album` / `title` 或存在乱码，必须先通过 `POST /api/music_meta/:id` 修复元数据（支持 `.mp3` ID3 与 `.mp4`/`.m4a`/`.flac`/`.wav` 的 ffmpeg/RIFF 回写，服务端在文件哈希变化时会自动迁移语义 `musicId`），再对生成的 `stale` 项打标。
- **逐首粒度**：严禁把同一个歌手模板或整张专辑模板套到风格迥异的曲目上，必须把快节奏舞曲/摇滚/说唱与慢板抒情、民谣、氛围纯音乐明确区分开。
- **保护人工锁定**：调用 `POST /api/semantics/bulk-import` 时始终传入 `"preserveManual": true`。
- **鉴权与 Cookie 安全**：若用户提供内网直连地址（如 `http://...`），无需 Authelia Cookie；访问公网 HTTPS 地址时，严禁将 `authelia_session` 写入文件、提交到 Git 或在回复中回显，通过环境变量 `MUSIC_SERVER_COOKIE` 传递（包含 `#` 时在 Shell 中必须用单引号包裹）。

## 操作步骤

### 1. 检查线上覆盖率并拉取待处理曲目

查询 `GET /api/semantics/stats`，并从 `GET /api/semantics/tracks?status=<status>&page=1&limit=100` 拉取待处理队列（`status=untagged`、`status=stale`，按需拉取 `status=low_confidence`）。

也可以直接复用 `musicServer` 的统一 CLI 命令拉取分批 JSON：

```bash
MUSIC_SERVER_URL="https://music.home.life1st.me:4343" \
MUSIC_SERVER_COOKIE='authelia_session=...' \
npm run semantics -- pull --status=untagged,stale --out=/tmp/mies-pending.json
```

如果接口返回 HTML 而非 JSON，立即停止并向用户索取最新的 `authelia_session`（或内网地址），同时排查 Shell 中未加单引号导致的 `#` 截断问题。

### 2. 打标前分拣

将拉取到的曲目分成三类处理：

1. **空 ID 异常记录（`music.id === ""`）**：无法通过 API 打标，提醒用户先触发一次曲库扫描（服务端会自动清理已不存在的空 ID 幽灵记录，并为现存文件重算哈希）。
2. **脏元数据曲目**：缺歌手/专辑、GBK 乱码或文件名直接当歌名。先生成 dry-run 修复计划，批量较大时与用户确认范围，再通过 `POST /api/music_meta/:id` 逐首执行（打印逐首进度并保存断点以便续跑）。
3. **元数据干净的待打标曲目**：直接进入第 3 步。

### 3. 生成逐首语义标签

直接以 `musicServer/src/types/semantics.ts` 中的封闭枚举和数量上限为准（严禁自造枚举值）：

- `primaryGenre`：单选 1 个（`pop`, `rock`, `folk`, `country`, `rnb`, `hiphop`, `electronic`, `jazz`, `classical`, `ost`, `acg`, `metal`, `blues`, `soul_funk`, `indie`, `ambient`, `world`）
- `subGenres`：1 到 3 个，取自 `SUB_GENRES`（`MAX_SUB_GENRES = 3`）
- `moods`：1 到 2 个最核心情绪，取自 `SEMANTIC_MOODS`（`MAX_MOODS = 2`，前后端与 Prompt 统一上限）
- `scenes`：1 到 2 个最核心场景，取自 `SEMANTIC_SCENES`（`MAX_SCENES = 2`，前后端与 Prompt 统一上限）
- `energy`、`valence`、`tempo`：1 到 5 的整数
- `language`：`zh`, `yue`, `en`, `ja`, `ko`, `instrumental`, `other`
- `vocalType`：`male`, `female`, `duet`, `group`, `none`
- `era`：`pre_1980`, `1980s`, `1990s`, `2000s`, `2010s`, `2020s`, `unknown`（不要仅凭专辑名如 `1989` 推断年代，优先以核实后的 `year` 或括号发行年份为准）

应用确定性单曲修正规则：

- **Live 现场版**（排除 unplugged / acoustic / piano 等不插电版本）：`energy = min(5, energy + 1)`。
- **Remix / Dub / Club 版**：`energy = max(4, energy)`，`tempo = max(4, tempo)`，`scenes` 包含 `"party"`。
- **纯音乐 / 伴奏 / Karaoke**：`language = "instrumental"`，`vocalType = "none"`。
- **置信度校准**：
  - 正常歌曲以及正式发行的纯音乐专辑曲目（影视原声配乐、艺术氛围/电子器乐曲）：给 `0.85` 到 `0.95`。
  - 仅限非歌曲音频（Intro、Outro、Interlude、Skit、Voice Memo、电台报时、闹铃、纯念白）或无法辨识的严重脏元数据：给 `<= 0.45`。

当待打标曲目超过 200 首且跨多位歌手时，采用“紧凑风格原型字典 + 单曲覆盖表”的方式，将独立歌手切片并行派发给 subagent，再汇总编译为 JSONL。

### 4. 推送前本地全量校验

推送前必须对 100% 的生成记录做封闭枚举与上限校验（或调用 `musicServer/src/utils/semantics.ts` 中的 `validateAndNormalizeSemantics`），并抽检同一歌手下风格反差明显的曲目。要求 `0` 条枚举错误、`0` 首漏匹配后再推送。

### 5. 分批推送与结果复核

按每批 200 条（服务端单次上限 500）并携带 `preserveManual: true` 推回线上：

```bash
MUSIC_SERVER_URL="https://music.home.life1st.me:4343" \
MUSIC_SERVER_COOKIE='authelia_session=...' \
npm run semantics -- push --in=/tmp/mies-tagged.jsonl --chunk-size=200 --model=agent-per-track
```

推送完成后重新查询 `GET /api/semantics/stats`，向用户汇报：

- `upToDateTracks / totalTracks` 与覆盖率百分比；
- `staleTracks`（目标为 `0`）、`untaggedTracks`、`lowConfidenceTracks` 与 `manualTracks`（确认人工锁定未被覆盖）；
- 简述剩余合理的低置信度项或延后处理项。

## 常见避坑

- **大体积 `.mp4` 元数据回写耗时**：`POST /api/music_meta/:id` 会用 `ffmpeg -c copy` 重封装 `.mp4`，单文件耗时数秒。务必逐首输出进度、将超大 MV/演唱会 `.mp4` 排在最后处理，并持久化已完成 ID 支持断点续跑。
- **修改元数据会改变 `musicId`**：调用 `POST /api/music_meta/:id` 后文件 MD5 会变化。推送语义标签前必须重新从线上拉取 `status=stale` 获取最新 `musicId`。
- **互斥状态优先级**：服务端严格按 `untagged > manual > stale > low_confidence > ok` 分类。元数据清洗后曲目会统一出现在 `stale` 下，无论清洗前置信度高低。
- **保留确认的非歌曲低置信项**：已确认的非歌曲音轨（闹铃、报时、Skit、Intro/Interlude）按设计留在 `low_confidence`，不要为了把数字归零而强行标成普通歌曲。
