# Web 前端 UI 统一实施计划（对齐 music-app）

## 背景与目标

参考 `mies/music/music-app` 的设计语言，统一 `musicServer/src/static` 的视觉体系与交互体验，同时保持双仓独立，不合并 Monorepo。

### 核心设计约定
- **语义主题色板**：1:1 映射 `music-app/src/theme/colors.ts` 的 18 个语义 Token，通过 CSS Custom Properties + `html[data-theme="light" | "dark"]` 实现原生深浅色切换，彻底移除 `darkreader` 运行时滤镜。
- **默认主题策略**：默认跟随系统（`system`），无法检测系统偏好时回退浅色（`light`），支持在设置中切换 `跟随系统 / 浅色 / 深色`。
- **动态封面主题色**：移植 `music-app/src/utils/coverColor.ts` 的色调与对比度派生算法，结合浏览器 Canvas 像素采样，自动提取当前播放专辑封面主色并驱动 `--accent` / `--accent-soft` 与播放器氛围色；切歌时保留上一首颜色直至新封面取色完成。
- **统一设置收口（`SettingModal`）**：将原先分散在 `Search.tsx`、`Library.tsx`、`Artists.tsx` 及 `localStorage` 中的主题开关、动态取色开关、曲库扫描与 SSE 日志、专辑/歌手索引重建、用户/认证配置统一抽离至 `SettingModal` 承接。

---

## 阶段进度总览

| 阶段 | 内容 | 状态 | Commit |
| --- | --- | --- | --- |
| 阶段 1 | Design Token、原生深浅色主题与 `SettingModal` 抽离 | 已完成 | `d57dbfa` |
| 阶段 2 | 全局布局壳层、导航栏与反馈弹窗（Toast / Confirm / Loading） | 已完成 | `112e3a9` |
| 阶段 3 | 动态封面主题色与播放器 / 歌词页视觉统一 | 已完成 | `8fd7e25` |
| 阶段 4 | 核心业务页统一（歌曲列表、曲库、专辑、搜索、歌手、歌单） | 已完成 | `5413654` |
| 阶段 5 | 推荐/听歌统计页与元信息编辑页视觉统一 | 已完成 | `f66bf72` |
| 阶段 6 | 全量类型检查、前端构建、单测回归与最终验收 | 已完成 | 本提交 |

---

## 分阶段明细

### 阶段 1：Design Token、原生深浅色主题与 `SettingModal` 抽离
- [x] 新建 `src/static/theme.less`：定义 Light/Dark 语义变量、圆角、系统字体栈、统一滚动条与基础控件样式。
- [x] 新建 `src/static/model/settings.ts`：统一管理 `themeMode`（默认 `system`，回退 `light`）、`dynamicCoverAccent`（默认 `true`）、`settingModalOpen`、`userId` / `authToken` 及曲库扫描状态/SSE 日志。
- [x] 重构 `src/static/utils/darkmodeHelper.ts`：切换为原生 `data-theme` + `matchMedia` 实现，兼容旧版 `localStorage` 键，移除 `darkreader` 依赖。
- [x] 更新 `src/static/Components/styles/Svg.module.less`：默认着色改为 `currentColor`。
- [x] 新建 `src/static/Components/SettingModal/`：承接外观设置（主题模式、动态封面主题色）、曲库维护（扫库 + 清理失效曲目 + SSE 实时日志、重建专辑索引、重建歌手索引）、访问身份设置（User ID / Auth Token）。
- [x] 清理分散入口：`index.tsx` 挂载全局 `SettingModal`；`Search.tsx` 原菜单按钮改为打开 `SettingModal`；`Library.tsx` 顶部扫描栏收敛为轻量顶栏与设置入口（扫描中展示简洁进度提示，点击直达设置弹窗日志）。

### 阶段 2：全局布局壳层、导航栏与反馈弹窗统一
- [x] 更新 `src/static/global.less`：应用 `--bg`/`--text`，宽屏左右分栏改用 `1px solid var(--border)` 与 `--surface`，消除旧式灰色硬阴影。
- [x] 更新 `src/static/Components/Menubar.tsx` & `Menubar.module.less`：对齐 App 底部 TabBar（58px、`--surface`、`--border`、路由命中 `--accent` 高亮），提供设置入口。
- [x] 更新 `src/static/Components/Navibar.tsx` & `Navibar.module.less`：升级为 52px 毛玻璃顶栏、圆形图标按钮与清晰标题层级。
- [x] 更新 `src/static/Components/ModalBox/`：`Toast` 升级为 App `ToastBanner` 胶囊样式（支持 `info`/`success`/`warning`/`error`），`Confirm` 与 `Loading` 统一为 `--surface` + `--overlay` 风格。

### 阶段 3：动态封面主题色与播放器 / 歌词页统一
- [x] 新建 `src/static/utils/coverColor.ts`：移植 `music-app` 24-hue 聚类与 HSL/WCAG 亮暗派生算法，使用浏览器 Canvas 采样封面像素并内置 LRU 缓存。
- [x] 接入播放器切歌联动：播放切歌时平滑同步全局 `--accent` / `--accent-soft` 与播放器氛围色（切歌期间保留上一曲主色，关闭开关时即时回退默认品牌蓝）。
- [x] 重构 `src/static/Components/Player/Player.module.less`、`index.tsx`、`PlayerInfo.tsx`、`LyricView.module.less`：对齐 App 的迷你栏（顶部 2px 进度条、42px 圆角封面、双行信息、圆形控制键）与沉浸式全屏播放器及歌词页。

### 阶段 4：核心业务页视觉统一
- [x] `Components/styles/Songlist.module.less` & `Songlist.tsx`：对齐 `SongRow`（`--accent-soft` 当前播放高亮、`--accent` 歌名、细分割线、统一操作图标）。
- [x] `Pages/styles/Library.module.less` & `Components/styles/PlaylistEntry.module.less`：统一首页入口与列表层级。
- [x] `Pages/styles/Albums.module.less` & `AlbumDetail.module.less`：升级响应式专辑网格卡片与专辑详情头部。
- [x] `Components/styles/SearchInput.module.less` & `Pages/styles/Search.module.less`：统一圆角搜索框与焦点描边。
- [x] `Pages/styles/Artists.module.less`、`ArtistDetail.module.less`、`PlaylistDetail.module.less`：统一过滤 Chip、按钮、Tab 激活态与警告徽章。

### 阶段 5：推荐/听歌统计页与元信息编辑页视觉统一
- [x] `Pages/styles/Analytics.module.less`：系统替换硬编码色值为语义 Token，确保浅色/深色对比度一致。
- [x] `Pages/styles/EditorCommon.module.less`：统一输入框、多行文本框、路径面包屑、封面预览与主保存按钮样式。

### 阶段 6：全量验证与最终验收
- [x] 运行 `pnpm run typecheck`、`pnpm run build-fe`、`pnpm test`，确认零报错（6 组单测全部通过）。
- [x] 检查 Dark / Light / System 三态切换、动态封面取色、`SettingModal` 全部操作及窄屏/宽屏布局一致性，确认 `src/` 无 `darkreader` 残留引用。
