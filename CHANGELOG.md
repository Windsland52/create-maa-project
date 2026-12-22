# Changelog

create-maa-project 的重要更改记录。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [4.0.1] - 2026-12-22

### 修复

- 生成的 `tools/build-release.mjs` 不再按 `interface.json.languages` 逐项打包译文：项目存在 `locales/` 目录时就整目录进发布包，`locales/agent/` 等未列入 `languages` 的 Agent 译文和其他语言资源不再漏发；`languages` 指向 `locales/` 之外的译文仍照常单独打包。已有项目：`tools/build-release.mjs` 是受管文件，重跑 `create-maa-project --add github` 即刷新（`--update` 没有 github 目标）。

[4.0.1]: https://github.com/Windsland52/create-maa-project/compare/v4.0.0...v4.0.1

## [4.0.0] - 2026-12-22

### 不兼容变更

- 移除内置 MCP 模式：删除 `--mcp` / `--root`、MCP stdio server、tool schema、MCP 文档与 `@modelcontextprotocol/sdk` 依赖。AI coding agent 请使用随包的 Agent Skill 或直接调用 CLI；`--report` 仍提供稳定 JSON report。需要旧 MCP 接入的用户可继续安装 3.9.x。

[4.0.0]: https://github.com/Windsland52/create-maa-project/compare/v3.9.2...v4.0.0

## [3.9.2] - 2026-12-21

### 修复

- 识别 MaaFW schema 新增的 `Custom` 控制器类型：`--doctor` 不再把手工写进 `interface.json` 的 `Custom` 控制器误报为“不是 MaaFW 控制器类型”，`--sync metadata` 也不会改写它的 `type`。`Custom` 由项目自带的动态库实现（`interface.json` 必须带 `custom.library`），CLI 无法脚手架，所以 `--controller`、交互式控制目标与 MCP 仍只提供能配置的类型。此前 schema 同步带进来的 `Custom` 枚举值会让 `Schema Sync` 定时任务每晚在 `tests/controllers.test.ts` 失败、始终无法提交 schema 更新。
- 补齐 MaaFW v2.13.0 的控制目标：`HarmonyOS`（通过 HDC 连接鸿蒙设备）、`Win32ChildSession`（Windows 子会话的整个桌面）与 `Browser`（默认 Attach 本机 Chrome，可在 `interface.json` 的 `browser` 块里配置 Endpoint/Launch）加入 `--controller`、交互式控制目标、MCP 与生成的 `interface.json`；控制器枚举顺序按上游 schema 同步。`Custom` 仍需项目提供动态库，只由 `--doctor`/`--sync` 识别，不提供脚手架。此前 schema 同步带入新枚举后，`tests/controllers.test.ts` 再次失败，`Schema Sync` 无法提交更新。
- 生成的 `.vscode/settings.json` 不再把 `resource/*/default_pipeline.json` 关联到完整的 `pipeline.schema.json`：`default_pipeline.json` 是局部默认参数，允许省略必填节点字段（例如 `NeuralNetworkDetect` 的 `model`），此前 VS Code 会把合法的默认块误报为“缺少属性 model”。`check:schema` 本来就跳过该文件；新项目直接使用修正后的配置，已有项目的 `.vscode/settings.json` 是 `once` 文件，需要手动删掉 `json.schemas` 中 `/resource/*/default_pipeline.json` 这一项。

[3.9.2]: https://github.com/Windsland52/create-maa-project/compare/v3.9.1...v3.9.2

## [3.9.1] - 2026-11-22

### 修复

- `--sync` 不再覆盖 `interface.json` 里写成 `$key` 的顶层 `label` 与资源条目 `label`。声明 `languages` 的多语言项目必须用 `$key`（`tools/validate-i18n.mjs` 会把字面量判为未翻译），此前 `--sync version` 等目标会把顶层 `label` 改回 `project.displayName`、把资源条目 `label` 改回配置里的字面量，令 `check:i18n` 失败；现在字面量仍跟随配置，`$key` 由语言文件维护。`displayName` 本身仍是 Android 资产前缀的来源，不要填 `$key`，否则前缀会退回 slug。
- 控制器类型补齐 MaaFW 5.16.0 新增的 `IOS`：`--controller IOS`、交互式控制目标、MCP 的 `controllers` 与 `--doctor` 都接受该类型，生成的 `interface.json` 条目为 `name: "iOS"`、`type: "IOS"`。此前 `--doctor` 会把合法的 `IOS` 控制器误报为“不是 MaaFW 控制器类型”，并提示无法修复它的 `--sync metadata`。

[3.9.1]: https://github.com/Windsland52/create-maa-project/compare/v3.9.0...v3.9.1

## [3.9.0] - 2026-11-21

### 新增

- 生成项目新增 `tools/validate-i18n.mjs` 与 `check:i18n`，并接入 `pnpm check`。它校验 `interface.json` 的 `languages` 约定：`$key` 引用必须在每个语言文件里都有条目、语言文件里的条目必须仍被引用、各语言的键集合必须一致。声明 `languages` 后，文本字段（`label`、`description`、`doc`、`desc`、`title`、`welcome`、`pattern_msg`）与 pipeline `focus` 消息模板必须是 `$key`：字面量一律算未翻译，不限语言；`icon`、`license`、`contact` 的字面量是路径或标识，仍然允许。没声明 `languages` 的项目只检查无处解析的 `$key`，单语言项目不会被判失败。

已有项目：`tools/validate-i18n.mjs` 是受管文件，重跑 `create-maa-project --add dev-tools` 即补上；`package.json` 是 `once` 文件，需要自行补 `check:i18n` 脚本并加进 `check` 链。

### 变更

- 生成项目 Check / Release 的 `pnpm audit --audit-level high` 失败改为警告（`continue-on-error`），不再阻断流水线。扫描范围是 maa-tools 等开发依赖，传递 advisory 常无可安装补丁，步骤仍跑、日志仍在。与 M9A 对齐。
- 生成的 `tools/build-release.mjs` 不再改写 MXU 包的 `title`：窗口标题回到协议默认的 `<name> <version>`，要自定义或本地化标题就在 `interface.json` 写 `title`（客户端运行时解析 `$key`）。此前构建期会把 `label` 拼成 `<label> <version> | MXU` 字面量，`label` 改成键后会把 `$Interface.Label` 带进发布包。
- 生成的 `.github/cliff.toml` 改用 `commit.remote.username` 取提交者：git-cliff 2.13 已弃用 `commit.github.*`，旧写法每次生成发布说明都会在日志里打一条弃用告警。取不到远端数据时（`--offline` 重跑）照旧回退到提交者姓名。根级的 `github.contributors`（新贡献者段落）不受影响，git-cliff 没有改名。

已有项目：`check.yml`、`release.yml` 与 `tools/build-release.mjs` 都是受管文件，重跑 `create-maa-project --add github` 即刷新（`--update` 没有 github 目标）；装了 git-cliff add-on 的项目跑 `create-maa-project --add git-cliff` 刷新 `.github/cliff.toml`。

[3.9.0]: https://github.com/Windsland52/create-maa-project/compare/v3.8.0...v3.9.0

## [3.8.0] - 2026-11-17

### 新增

- macOS 的 MXU 包发布为签名的 `.app` 应用包 + `.dmg` 镜像。`tools/macos-app-bundle.mjs` 把
  `dist/package-mxu` 组装成 `<DisplayName>.app`（可执行文件留在 `Contents/MacOS`，其余顶层条目经
  `Contents/Resources/MXU-portable` 软链接入），嵌套签名后产出
  `<Artifact>-macos-<arch>-<tag>-MXU.dmg`；MFAA 包保持 `.tar.gz` 不变。生成项目的 release 与
  package-smoke workflow 在 macOS 目标上自动走 dmg 分支，仓库 CI 的 package-smoke osx 腿也全链路
  跑一遍（启用 MXU → 打包 → 签名 → dmg → 只读运行 smoke）
- Agent 项目支持 `PI_USER_DATA_DIR`：Client（只读 `.app` 下的 MXU）通过该环境变量交出可写数据
  目录，Agent 的 `config/`、`debug/` 落到 bundle 外；包内只读顶层条目（`resource/`、`agent/`、
  `interface.json` 等）以符号链接接入数据目录。`tools/ci/smoke-macos-app.sh` 以只读 bundle
  复刻安装形态做回归

### 修复

- `--icon` 图标转换加固：`uv` 可用时改用 `uv run --with pillow`（生成项目不再要求自身 pyproject
  带 Pillow），`.ico` 且无 uv 时回退到内置 PNG 帧提取，BMP 帧再回退到 Quick Look；图标路径失败
  不再静默告警而是中止构建。dmg staging 目录在 `hdiutil` 重试终败后也会清理；bundle 软链逃逸
  检查补上路径分隔符边界
- `macos-app-bundle.mjs` 先校验入口 / `interface.json` / 版本格式、并用 realpath 拒绝 `--app`
  与包目录或 cwd 重叠，再删除旧 `.app`；参数写错不再先毁掉输入包或旧产物。`CFBundleVersion`
  与 `CFBundleShortVersionString` 都写成 1–3 段数字（`v0.0.0-package-smoke` → `0.0.0`），
  预发布后缀只留在 dmg 文件名里。有 `--icon` 时 package-smoke / 仓库 CI 会核对 icns 文件和
  `CFBundleIconFile` 的值
- `PI_USER_DATA_DIR` 为相对路径或 `~` 时，Agent 在 `chdir` 前 `expanduser` + 绝对化并写回环境
  变量，避免数据目录变成 `userdata/userdata`
- smoke 脚本只放行「完全没有 Agent」的跳过，`python/` 或 `agent/` 缺一即报 partial agent bundle
- `build-release.mjs` 的产物名契约与 release.yml 实际发布名对齐：macOS MXU 记 `.dmg`，其余目标
  保持 `.zip` / `.tar.gz`，校验正则同步放行 `dmg`
- Agent 模板统一为 `from utils.logger import logger`。`from utils import logger` 在已导入
  `utils.logger` 子模块后会拿到 module 而不是 logger
- 无 loguru 时 `%s` 占位交给标准 logging，`logger.error("DisableNode: %s", error)` 不再打出字面 `%s`
- Agent 文件日志时间戳带时区偏移；有 `{}` 占位符时附 loguru 0.8 的原始模板（`tpl=`），同一调用点
  不同参数能聚成一条。新项目 `pyproject.toml` / `requirements.in` 钉 `loguru>=0.8.0`（`record["template"]`
  是 0.8 新字段）。已有项目：`--add agent` 只刷新 logger，不会改 `[project].dependencies`；请把
  `loguru` 改成 `>=0.8.0` 再 `--update python-deps`。仍停在 0.7 时文件 sink 会丢行
- 跨卷复制 bundle 时保留嵌套符号链接（`python3 → python3.13` 不再被解成失效绝对路径）。smoke
  要求数据目录里的 `resource/`、`agent/` 是能解析的目录，断掉的链接不再误报成功
- `PI_USER_DATA_DIR` 指到项目目录内部时，`link_work_root()` 跳过数据目录自身，避免
  `userdata/userdata → userdata`

### 变更

- release artifact 列表新增 `.dmg`：生成项目的 release workflow 只发布 macOS MXU 的 dmg，其余
  目标/ GUI 后缀不变；发布资产命名校验随之上移为 `(zip|tar.gz|dmg)`

### 不兼容变更

- 创建项目时的 slug 校验拒绝与发布布局冲突的保留名（`mxu`、`python`、`resource`、`maafw` 等
  GUI 入口候选与顶层发布路径）。只影响新创建和显式 `--slug`；已有项目不会在 `--add github`
  时被重验，资源包 slug 仍走原来的字符规则。以前合法的 `create-maa-project --slug python`
  现在会直接失败，请换一个不与发布包顶层路径冲突的项目 ID。

已有项目：github 的 7 个文件全是受管的，重跑 `create-maa-project --add github` 会写入
`tools/macos-app-bundle.mjs`、`tools/ci/smoke-macos-app.sh` 并刷新 release / package-smoke
（`--update` 没有 github 目标）。Agent 的 `PI_USER_DATA_DIR`、数据目录自链跳过、以及文件日志时区/
`tpl=` 在受管的 agent 文件里，重跑 `create-maa-project --add agent` 即更新；`--add agent` 不会改
`[project].dependencies`，请把 `loguru` 改成 `>=0.8.0` 再 `--update python-deps`。已有项目的 slug
不会在 `--add github` 时被重验。

[3.8.0]: https://github.com/Windsland52/create-maa-project/compare/v3.7.4...v3.8.0

## [3.7.4] - 2026-11-04

### 修复

- Agent 的识别详情 helper 与上游 M9A 同步。`best_box` 直接读取识别详情自带的 `box`，`And` / `Or`
  组合识别与 `DirectHit` 这类没有类型化 `best_result` 的算法不再返回 `None`；新增
  `custom_result_dict` / `filtered_result_dicts`，统一读取 `Custom` 结果的 payload 与 `filtered`
  原始结果，组合识别会递归子结果。`agent/utils/maa_types.py` 与 M9A 的同名文件逐字节一致

### 变更

- 生成项目的 MaaFW schema 与 `@nekosu/maa-tools` 依赖同步（`@nekosu/maa-tools` `1.1.3` → `1.2.1`）

已有项目：`agent/utils/maa_types.py` 是受管文件，重跑 `create-maa-project --add agent` 即更新；
schema 与依赖 pin 用 `--update schema` / `--update node-deps` 刷新。

[3.7.4]: https://github.com/Windsland52/create-maa-project/compare/v3.7.3...v3.7.4

## [3.7.3] - 2026-10-18

### 修复

- `--add android` 不再把 `extend-exclude` 叠成重复 key。项目自己的 `[tool.ruff]` 已有
  `extend-exclude` 时，`Android/MaaFwApp` 会并进现有数组（单行、空数组、多行都支持）；早期版本留下
  的重复 key 会在下一次 `--add android` / `--add agent` 时折回成一个。重复 key 会让 `pyproject.toml`
  变成非法 TOML，连带 `--update python-deps` 的 `tomllib` 解析一起失败（`Cannot overwrite a value`）

已有项目：手工删掉重复的那行 `extend-exclude`（保留项目自己的并补上 `"Android/MaaFwApp"`），或升级后
重跑 `create-maa-project --add android` 自动修复。

[3.7.3]: https://github.com/Windsland52/create-maa-project/compare/v3.7.2...v3.7.3

## [3.7.2] - 2026-10-17

### 修复

- Android 的 beta 配对现在能真正匹配上。预发布版本在三个地方拼写不同：`requirements.txt` 是 uv 导出的
  PEP 440 归一形式（`maafw==5.15.0b1`），内核 tag 是发布原文（`3.13.15-maafw5.15.0-beta.1`），
  MaaFramework release tag 是 `v5.15.0-beta.1`。resolver 的配对正则原先不认 `-`，`5.15.0b1` 会被判成
  "内核还没发配对"而降级回上一个正式版；现在 tag 解析放行预发布后缀，配对、`AGENT_CORE_TAG` 校验以及
  `maa-project.json` / `requirements.txt` 的一致性比较都先按 PEP 440 归一再比，`maafw_tag` 取 release
  的真实拼写而不是 `v` 加归一版本。`--doctor` 的 android 钉版检查同样归一后再比，`maafw.version` 写
  `5.15.0b1` 或 `5.15.0-beta.1` 不再互相误报。桌面侧 `--update maafw` 把 `maafw.version` 当 tag 查时，
  归一形式查不到会补试发布拼写（`5.15.0b1` → `v5.15.0-beta.1`）

### 变更

- `--update python-deps` 成为 android 项目的版本对齐点。启用 `android` 的 Agent 项目里，它先确定
  MaaFramework 目标版本（`maa-project.json` 的精确 `maafw.version` 优先，为空则按 `maafw.channel` 解析
  最新发布，`beta` / `alpha` 含预发布），把 `maafw==X` 钉进 `pyproject.toml` 后再 `uv lock` /
  `uv export`，最后校验 `requirements.txt` 导出的是同一版本（PEP 440 归一后比较），不一致直接报错。
  没有 `android` 的 Agent 项目保持原行为：`maafw` 浮动，由 uv 与 Dependabot 的 `lockfile-only` 更新
  驱动，不会和自动更新打架。`--add android` 现在也会改写已有的 `maafw` 钉版（原来只填未钉版的依赖），
  `maafw.version` 改了重跑即可
- 发版 workflow 自己重导 Python 依赖。Dependabot 的 `uv` 更新只动 `uv.lock`，而桌面包与 APK 都从
  `requirements.txt` 装依赖；现在 `release.yml` 在 `pnpm sync:runtime` 之前、`android-build.yml` 在两个
  job 的 `tools/android-packaging.mjs` 之前都会先跑 `uv export --frozen`，从 lock 重新导出工作区里的
  `requirements.txt`。合并 Dependabot 的 uv PR 后不必再手工跑 `--update python-deps` 才能发版；仓库里
  那份仍是提交物，本地开发想更新时再跑。`--frozen` 在 `pyproject.toml` 与 `uv.lock` 不一致时直接失败，
  不会悄悄用旧 lock

已有项目：`tools/android-packaging.mjs` 是受管文件，重跑 `create-maa-project --add android` 即更新。
要出 beta 包不用再手改 `pyproject.toml`：把 `maa-project.json` 的 `maafw.channel` 改成 `beta`（或把
`maafw.version` 写成精确版本）后跑一次 `--update python-deps`，它会自己把 `maafw==5.15.0-beta.1` 钉进
`pyproject.toml`、导出 `requirements.txt`，内核已有 `3.13.15-maafw5.15.0-beta.1` 配对时 APK 就会用它。

[3.7.2]: https://github.com/Windsland52/create-maa-project/compare/v3.7.1...v3.7.2

## [3.7.1] - 2026-10-13

### 修复

- Android 的 Agent 项目不再因为 vendored 外壳而红。`release.yml` 以 `submodules` 检出子模块，`ruff check .` 会一路扫进 `Android/MaaFwApp/scripts/*.py`，撞上上游脚本的 UTF-8 编码声明（`UP009`）——6 个桌面 `package` job 全挂在 `pnpm check:py`，`release` job 随之 skipped；同一个 commit 上 `check.yml`（不检子模块）反而是绿的。现在 Agent 项目的 `pyproject.toml` 在 `[tool.ruff]` 里带上 `extend-exclude = ["Android/MaaFwApp"]`（用 `extend-exclude` 而不是重写整个文件：`pyproject.toml` 还装着项目自己的 `[project].dependencies`）。启用 `android` 时创建即写入，`--add android` 与重跑 `--add agent` 也会把这行插进项目已有的 `pyproject.toml`；没启用 `android` 的项目逐字节不变

已有项目：跑一次 `create-maa-project --add android`（或 `--add agent`）即补上这行，`--update` 的 8 个目标都不刷新 `pyproject.toml`。手工加等价：在 `[tool.ruff]` 里写 `extend-exclude = ["Android/MaaFwApp"]`。

[3.7.1]: https://github.com/Windsland52/create-maa-project/compare/v3.7.0...v3.7.1

## [3.7.0] - 2026-10-12

### 新增

- 新增 `android` add-on：把项目接上 MaaFwApp 外壳（Kotlin/Gradle）并由 CI 出 Android APK。`create-maa-project --add android` 写入二选一的 `Android/profile.yaml`（纯 pipeline / 带 agent，之后手维护）、`Android/README.md`（本地出包、签名 Secrets、升外壳）、`tools/android-packaging.mjs`（解析 MaaFW 版本、内核 tag、资产前缀与 Chaquopy 参数）与 `android.yml` / `android-build.yml` 两个 workflow，并把 `Aliothmoon/MaaFwApp` 以 submodule 浅克隆进 `Android/MaaFwApp`（同时写 `.gitmodules` 与 gitlink，CI 用 `submodules: recursive` 检出）。debug 出 arm64-v8a 单包，release 出 universal + arm64-v8a + x86_64 三包，命名为 `<前缀>-android-<tag>.apk`（universal 刻意不带 ABI 段，应用内更新按资产名选包）与 `<前缀>-android-<abi>-<tag>.apk`，前缀取 `project.displayName`、非 ASCII 或带空白时退回 `project.slug`。该 add-on **不依赖别的 add-on**：入口 workflow 自带，没有 `github` 也能出 debug 包；启用 `github` 时 `release.yml` 多一个与桌面 `package` **并行**的 `android` job，Release 等两者齐再建，资产带上 `release-assets/*.apk`（tag 上缺 `KEYSTORE_BASE64` 直接失败，手动 dispatch 仍出未签名包，未启用 android 时 `release.yml` 逐字节不变）。交互式「全部」预设不含它（要拉一个约 5 MB 的外壳仓库），在「自定义」里勾选或用 `--add android`。`--doctor` 的 `android-packaging` 检查覆盖上述文件、配方的 `assets` 与 `app.id`、外壳的登记/检出/gitlink 状态、`.gitignore` 段落，以及 agent 项目的 maafw 钉版一致性
- Agent 项目的 Android 出包自带版本配对。Android 的 Python 绑定只随内核（`MaaAgentCoreAndroid` 的 `X-maafwY` tag）发布，所以 APK 需要 `requirements.txt` 里的精确 `maafw==X`：拿不到时登记 `android-version` pending（把 `maa-project.json` 的 `maafw.version` 写成精确版本后重跑 `--add android` 会一并钉住 `pyproject.toml`，再 `--update python-deps` 让 uv 导出）。上游发了补丁版而内核还没跟上时**降级**到不高于固定版本的最高配对并打 `::warning::`（APK 内前后端仍是同版本，只是比 requirements 固定得旧），固定版本比内核所有配对都旧才报错。带原生 `.so` 的 Python 包在 Android 上要按 Chaquopy 索引钉版，这里不再用硬编码降级表：resolver 逐包探测——桌面 pin 在索引上没有当前 CPython 的构建就钉到索引最高可用版，索引上没有该包（纯 Python）不钉，索引有构建但没有当前 CPython 时直接失败，而不是让 pip 在构建中途报错

### 变更

- 教程示例 pipeline 从 `resource/base/pipeline/tutorial.json` 移到 `resource/base/pipeline/Tutorial/Tutorial.json`。MaaFW 加载 pipeline 目录下的所有文件，两处路径都能跑；这是 `once` 文件，只有新建项目拿到新路径，已有项目保留原文件即可

### 修复

- agent 的多行日志不再丢内容。MFAAvalonia 逐行解析 agent 输出、只认带 level 前缀的行，多行消息的第二行起会被丢进 GUI 内部日志；现在逐行补前缀，并丢掉结尾换行造成的空尾行。loguru 与标准 logging 两条控制台路径合并到唯一渲染分支（`_CONSOLE_FORMAT` 走字段值，避免 callable format 的返回值被再当格式串去解析颜色标记），文件 sink 不再挂控制台 filter；MXU 侧补上转义白名单还原，只放行 `<font color="#RRGGBB">`、其余内容保持转义。`agent/utils/logger.py` 现将与上游 M9A 该版本逐字节一致

已有项目：`android` 是独立 add-on，要用就执行 `create-maa-project --add android`——它会浅克隆外壳，克隆失败不阻断创建，只登记 `android-submodule` pending 与恢复命令。Agent 项目按上一条把 `maafw.version` 写成精确版本再 `--update python-deps`，否则会一直挂着 `android-version` pending。logger 修复在受管文件里，重跑 `create-maa-project --add agent` 即可获得（与模板不一致的受管文件会整体重写，手改过先确认；`--update` 的 8 个目标都不刷新 agent 文件）；tutorial 路径变更不用处理。

[3.7.0]: https://github.com/Windsland52/create-maa-project/compare/v3.6.3...v3.7.0

## [3.6.3] - 2026-10-08

### 新增

- 发布构建新增 welcome 公告文件的校验与打包。PI 2.10 的 welcome 协议里 `interface.json` 的 `welcome` 条目是 `$Key`，公告 markdown 的真实路径由各语言的翻译文件解析，既有的 resource / import / languages 校验列表都看不到这些文件——发布脚本漏带公告目录时包是静默缺内容的，用户侧表现为 GUI 欢迎页空白。现在 `$Key` 条目会经**全部**语言文件解析成文件路径（每种语言文件名不同、中文文件名均支持），字面量条目直接透传，带 scheme 的远程公告 URL 不是仓库文件、跳过；仓库预检与打包 smoke 都会校验解析出的公告文件存在，缺失则构建失败而不是发坏包；项目存在 `announcement/` 目录时整目录随包（含被公告引用的 `images/` 等子目录，条件包含、不强制建目录）

已有项目：`tools/build-release.mjs` 为受管文件，重跑 `create-maa-project --add github` 即可获得该行为（`--update` 的目标里没有 github）；公告不在 `announcement/` 目录的项目把 `releasePackagePaths` 里的目录名改成实际目录即可。

[3.6.3]: https://github.com/Windsland52/create-maa-project/compare/v3.6.2...v3.6.3

## [3.6.2] - 2026-10-04

### 新增

- community add-on 的 bug report 模板重写为收集能定位问题的证据：「相关任务」改问界面上选择的任务名称与进行到哪一步时出错，编写或修改 pipeline / 资源包的作者仍可注明相关节点（普通用户不必再面对 `render: json` 的 JSON 代码块）；新增必填的「问题出现时间」，示例精确到分钟（每次复现可写「每次」），报告从此带有可在日志中定位事发记录的时间窗口；「日志文件」改为必填并写明收集口径——本地运行打包上传整个 `debug/` 目录（至少 `debug/maafw.log`，存在 `debug/maafw.bak.log` 时一并上传，事发记录可能已轮转进备份文件），启动器或自定义程序写入的 `logs/` 等其他日志目录一并打包；由 GUI 导出的日志压缩包若分成多个文件或分卷则需全部上传，缺少任何一部分都可能丢失事发记录

### 变更

- community 的 issue 侧栏（`.github/ISSUE_TEMPLATE/config.yml`）不再提供 MaaFramework 文档链接：issue chooser 是应用项目的入口，不应把应用用户引导去框架开发文档；`blank_issues_enabled: false` 保持不变

已有项目：community 的模板文件是 `once`（创建后归项目所有），重跑 `--add community` 不会覆盖已有版本。想要新版 bug report 的项目删除 `.github/ISSUE_TEMPLATE/bug_report.yml`（侧栏链接则是 `.github/ISSUE_TEMPLATE/config.yml`）后再执行一次 `create-maa-project --add community`，缺失的文件会按新版补回；不更新也完全不影响使用。

[3.6.2]: https://github.com/Windsland52/create-maa-project/compare/v3.6.1...v3.6.2

## [3.6.1] - 2026-10-01

### 修复

- 重跑 `--add agent` 现在会把与模板不一致的受管文件整体重写。此前对已启用 agent 的项目，该命令只补缺失的文件、外加两处版本漂移的就地修复，模板更新过的受管文件永远不会刷新——3.6.0 的迁移恰好踩中：旧项目按说明执行 `create-maa-project --add agent` 后，`agent/maafw_paths.py` 写进来了，`agent/main.py` 却还是旧的（没人调用解析器），再 `--add github` 换上剥离原生库的发布脚本后 Agent 起不来（`package-smoke` 会先在 CI 里失败，不会静默发坏包）。现在与模板不一致的受管文件随重跑整体重写（照常进入 managed-files 备份，手改过可用 `--restore` 回退）；`once` 文件仍归项目所有、只在缺失时补回；`pyproject.toml` 仍只就地修 `requires-python`，因为 `[project].dependencies` 是项目自己声明依赖的地方
- 生成的 `agent_runtime.py` 改为报告实际加载的 MaaFramework 版本。`importlib.metadata.version("maafw")` 读的是 dist-info，而 MFAAvalonia 的增量更新写下新的 dist-info 却不删旧的，两份并存时读到的可能是旧版本——GUI 日志报着旧版本、实际加载的原生库却是新的（实测 maafw-5.12.3 与 5.14.0 并存）。现在优先记 `Library.version()`，原生查询失败才回退 pip 元数据。版本日志同时移到 `maa.agent` 导入之后（`version()` 会初始化 API 属性，`Library.open` 初始化过就提前返回，更早调用会把 Library 钉死在非 agent 模式），两条诊断降为 debug：GUI 日志保持干净，`debug/custom/*.log` 里仍然可见

已有项目：两条都改在生成文件里。3.6.0 之后跑过 `--add agent` 的项目**再跑一次** `create-maa-project --add agent` 即可——上一版的刷新缺口也挡住了第二个修复生效，这次会一并刷回 `agent/main.py` 与 `agent/agent_runtime.py`。受管文件是整体重写，手改过的话先确认一下。

[3.6.1]: https://github.com/Windsland52/create-maa-project/compare/v3.6.0...v3.6.1

## [3.6.0] - 2026-09-26

### 新增

- Agent 项目新增 `agent/maafw_paths.py`：在 `agent_runtime` 之前解析客户端那份 MaaFramework 原生库并把 `MAAFW_BINARY_PATH` 指过去，因为 `utils` 一导入就连带 import `maa`、库目录在那一刻已经定死，解析必须更早。进程自己设过该变量的一律不动（Android runner 会指向 APK 的 nativeLibraryDir），候选目录按发行包布局排序（`runtimes/<平台>/native`、`maafw/`、包根），且要求两个库文件都在——开发机上空的 `runtimes/<tag>/native` 不会被当成可用副本。`--doctor` 已把它列入必需文件，缺失会报 `[ERR]`
- 生成的 `check` workflow 增加 `pnpm release:dry-run`：`interface.json` 的路径写错、发布引用的文件缺失这类问题在 push / PR 阶段就会失败，不必等到推了 tag 才发现
- 发布构建会校验并打包 `interface.json` 的 `languages` 翻译文件，缺失时构建失败，不再让客户端把 `$Key` 原样显示出来

### 变更

- Agent 发布包不再重复携带 MaaFramework 运行时。客户端包本来就已经带了同一份（MFAA 在 `runtimes/<平台>/native`、MXU 在 `maafw/`、CLI 壳平铺在包根），而包内解释器的 `maa` wheel 里还压着第二份，每个包因此多出几十 MiB；现在构建时剥离解释器里那份，Agent 通过 `MAAFW_BINARY_PATH` 复用客户端那份。包校验（`package-smoke`）改为先解析运行时、注册全部自定义动作与识别，再确认解释器里已无副本、客户端侧的 `MaaFramework` / `MaaAgentServer` 两个库与 `plugins/` 目录都在，于是接不上运行时的包会在构建阶段失败，而不是等到用户手里
- 客户端原生库目录下现在总有 `plugins/`（空目录也算）。MaaFramework 的 PluginMgr 把「目录不存在」当成加载失败，每次启动刷 4 行 ERR，空目录不会
- 发布构建开始前清空 `dist/package-*`：发布 workflow 会归档所有 `dist/package-*`，此前上一轮构建遗留的包（例如当时还启用、现在已经关掉的 GUI）会被一并发出去
- MXU 包标题不再带空白的 `label`：`label` 为空或只有空白时回退到项目 slug

### 修复

- 发布前对 `interface.json` 的 `resource` 校验此前只检查对象形式的条目，写成字符串的（`"resource/base"`）整个被跳过，而这两种写法实际都会被打包。现在两种都检查，且校验与打包共用同一份路径列表
- 找不到可剥离的原生库副本时发布直接失败，不再只留一条 warning：包内解释器每次都是新拷贝且已装好 Agent 依赖，找不到 `site-packages/maa/bin` 说明 wheel 布局变了，必须失败，否则重复的原生库会再次悄悄发出去
- 客户端原生库的存在性校验改为按 MaaFramework 的命名约定（`<name>.<dll|so|dylib>`）匹配，不再维护一份平台清单：清单会漏掉库名不同的平台，现在库改名会让构建失败，而不是发布一个运行时缺失的包

已有项目：改动都在 CLI 与生成文件里，不重跑 add-on 的项目行为不变（仍旧用旧的发布脚本，包内仍自带原生库）。要启用新行为，Agent 项目执行 `create-maa-project --add agent`，装 github add-on 的执行 `create-maa-project --add github`。**Agent 项目请先 `--add agent` 再 `--add github`**：顺序反了会先换上新发布脚本、而项目里还是没有 `maafw_paths.py` 的旧 Agent，包内原生库被剥离后 Agent 起不来（新的 `package-smoke` workflow 会在 CI 里先失败，不会静默发出去）。受管文件是整体重写，手改过的话先确认一下；已发布的 tag 不受影响，下次发版生效。

[3.6.0]: https://github.com/Windsland52/create-maa-project/compare/v3.5.2...v3.6.0

## [3.5.2] - 2026-09-16

### 修复

- `--update maafw` 以及 `--update runtime:mfa` / `runtime:mxu` 不再要求版本 pin 写成上游 tag 的 `v` 前缀。此前把 `maafw.version` 写成 `5.13.0` 会原样拼进 `.../releases/tags/5.13.0`，拿到一个不解释任何原因的 404 并终止更新，而上游的标签其实是 `v5.13.0`；现在先按原样查，查不到再试另一种拼法，两种都不存在时才按你写下的那个报错。日期型 tag（如 python-build-standalone 的 `20260610`）仍在第一次查询就命中，不会多发请求。`docs/commands.md` 与 `docs/commands.en.md` 已写明前缀可省略
- 生成的 release 工作流能在 macOS 上打包了。`Package` 步骤此前用 bash 4 的大小写展开给产物命名，而 macOS runner 的 `shell: bash` 指的是系统自带的 bash 3.2，不认识这个语法，于是两个 macOS 目标都在写出产物之前以 `bad substitution` 失败——Linux 与 Windows 正常，所以发布包里只缺 macOS。改用 `tr` 展开后六个目标一致
- 发布说明不再因为取不到 GitHub 元数据而卡住整次发布。仓库关掉 Pull Requests 时拉取 PR 列表会返回 404，git-cliff 对此直接 panic（退出 101），而 notes job 是发布 job 的依赖，于是包全部构建成功却一直发不出 Release；现在在线取不到元数据时会自动改用 `--offline` 重跑同一区间，照样写出发布说明（少 PR 号、`@用户名` 与新贡献者段落），并在运行页面留一条 warning。两次都失败时依旧是失败，不会被吞掉。同时删掉了生成的 `cliff.toml` 里无效的 `[git.github] commits = true`：git-cliff 从没有这个配置项，它一直被静默忽略，真正打开远端数据的是工作流里的 `GITHUB_REPO`

已有项目：第 1 条改在 CLI 里，项目本身不用动——CI 的 `pnpm sync:runtime` 走的是 `pnpm dlx create-maa-project@latest`，CLI 升级后下次跑就带上。第 2、3 条改的是生成文件，要用上得重跑一次对应的 add-on：只装 github add-on 的跑 `create-maa-project --add github`，装了 git-cliff add-on 的跑 `create-maa-project --add git-cliff`（它会一并重写 `.github/cliff.toml` 与 release 工作流）。受管文件是整体重写，手改过的话先确认一下。没碰上这三个问题的项目不用做任何事

[3.5.2]: https://github.com/Windsland52/create-maa-project/compare/v3.5.1...v3.5.2

## [3.5.1] - 2026-09-15

### 新增

- `--doctor` 会指出 `interface.json` 里 `type` 不是 MaaFW 控制器类型的条目（例如 3.5.0 之前生成的项目里的 `"type": "WlRoots"`）—— 这类条目本来就会被项目自身的 `check:schema` 与编辑器拒绝，而此前 doctor 不做任何提示。提示执行 `--sync metadata` 就地修好；项目自行扩展、`type` 合法的控制器不受影响

### 变更

- 控制器 kind 改用 MaaFW 自己的叫法 `Linux`。此前 CLI 自造了 `WlRoots`，它是六个 kind 里唯一与上游枚举不一致的一个，也是 `maa-project.json` 与 `interface.json` 口径对不上的唯一来源。`--controller`、`maa-project.json` 的 `controller.kinds` 与 MCP 的 `controllers` 参数都仍接受 `WlRoots` 并归一化为 `Linux`，新项目两边都写 `Linux`，已有项目执行 `--sync metadata` 即完成迁移。反向不成立：3.5.1 生成的项目其 `controller.kinds` 为 `Linux`，更早版本的 CLI 会拒绝该值

### 修复

- `--sync` 不再删除 `interface.json` 里手写的内容。此前每条 sync 命令都会把 `controller` 与 `resource` 整段替换成 CLI 生成的版本，导致：控制器上的 `attach_resource_path`、`icon`、`option`、按类型的子块与调过的 `display_short_side` 被重置；`label` 被改回默认值；配置表达不出的控制器（例如第二个 Adb 客户端）被删除；`maa-project.json` 未记录仓库地址时手写的 `github` 被删除（现在 `--doctor` 由报错改为 `[INFO]`，并提示用 `--sync github-url` 记录）；非 Agent 项目手写的 `agent` 块被删除。现在只修由配置派生的部分：控制器的标识（含早期写出的 `Android`、`WlRoots`，就地改名而不再多出一条）与 `type`
- `--sync` 与 `--add` 不再重写归项目所有的文件。`maatools.config.mts` 与 `.vscode/` 下标记为 `once` 的 `settings.json`、`extensions.json`、`launch.json` 此前会被整体重生成，自定义的键、扩展推荐、嵌套配置与调试配置都会丢。现在只合并 CLI 自己生成的部分：`--add vscode` 保留其余键并按 `name` 合并调试配置，`--add agent` 只把 `vscode.agents.uv` 补进已有的 MaaTools 配置（已配好则完全不写），`--sync` 只在 `maatools.config.mts` 缺失时重建它
- `--add resource-pack` 不再按配置重生成 `interface.json` 的 `resource` 数组，改为追加新资源包，`hash`、`description`、`icon` 等字段以及手工添加的资源包都会保留
- `--doctor` 的修复提示不再指向做不到的命令。此前 `maatools.config.mts` 的三类问题、以及 `interface.json` 的 `import` 路径问题都提示执行 `--sync metadata`，而该命令并不会改写它们（`import` 列表从来不由 CLI 写入）；现在按问题给出可执行的修复路径

[3.5.1]: https://github.com/Windsland52/create-maa-project/compare/v3.5.0...v3.5.1

## [3.5.0] - 2026-09-13

### 新增

- 带 GitHub add-on 的项目新增 `package-smoke` workflow：在 push / PR 时按与 release 相同的六个目标各自构建并校验发布包（含包内 Python 运行时与 Agent 启动命令），打包问题不必等到打 tag 才暴露；MXU 没有 linux-arm64 产物，该目标只校验其余包
- `--doctor` 会提示删除遗留的 `agent/bootstrap.py`（该文件已不再生成，也不再被使用），不影响项目的其余诊断结论

### 变更

- Agent 发布包改为每个平台自带 Python 运行时：Windows 用 python.org 嵌入式发行版，macOS 与 Linux 用 python-build-standalone，依赖在打包阶段就装进包内解释器，因此 Linux 不再产出 wheelhouse，发布包也不再在启动时安装依赖
- 生成项目固定的工具链依赖改为由 `src/template-deps.json` 单点维护：本仓库每日从 npm registry 同步同 major 的最新版（跨 major 仍由人工决定），dev-tools 的 `package.json` 改为从该清单渲染。本次随之更新 `@nekosu/maa-tools` 1.0.24 → 1.1.2、`@nekosu/prettier-plugin-maafw-sort` 1.0.5 → 1.0.6、`prettier` 3.9.5 → 3.9.6、`prettier-plugin-multiline-arrays` 4.1.10 → 4.1.11

### 修复

- 生成的 `interface.json` 现在写入 MaaFW 自己的控制器类型与 ID：`name` 用控制器标识（`Adb`、`Windows`、`macOS`、`PlayCover`、`Gamepad`、`WlRoots`），`type` 用 MaaFW 枚举（其中 `WlRoots` 写为 `Linux`），`label` 仍是界面显示名
- MXU 发布包不再重复声明 Agent 启动命令：`child_exec` / `child_args` 统一由 release staging 写入，包内不会出现两份不一致的定义
- Windows 上的自动更新交接与 Agent Skill 同步不再把子进程参数拼成一行命令：Node 22.12+ 的 `DEP0190` 弃用警告不再出现在 stderr，交接给新版本时原有参数（包括带空格的路径）逐项传递

### 不兼容变更

- **Agent 发布包自带 Python 运行时，`agent/bootstrap.py` 不复存在。** 生成项目不再写入 `agent/bootstrap.py`，发布包也不再包含 `requirements.txt` 与 Linux wheelhouse；包内解释器（Windows 为 `python/python.exe`，macOS / Linux 为 `python/bin/python3`）已预装依赖，由它直接启动 `agent/main.py`。升级已有项目：先执行 `create-maa-project --sync` 刷新 release 工具与模板，再对每个目标平台执行 `create-maa-project --update python-runtime` 与 `create-maa-project --update python-deps`，最后再打 tag。遗留的 `agent/bootstrap.py` 不会再被使用，可以删除（`--doctor` 会给出提示）。

[3.5.0]: https://github.com/Windsland52/create-maa-project/compare/v3.4.0...v3.5.0

## [3.4.0] - 2026-09-10

### 变更

- **支持的 Node.js 下限从 24 降到 22.13**：本 CLI 与生成的项目都改为要求 `>=22.13`，`.node-version` 与生成的 GitHub Actions 均固定 Node 22。此前要求 24 并无技术依据——CLI 自身未使用任何 Node 24 独有 API，真正的约束来自生成项目所固定的 `pnpm@11.5.1`（其要求为 `>=22.13`）。已在 Node 22 上实测：完整测试套件、项目创建、`pnpm install`、`check:schema`、`check:maa` 全部通过
- Node 下限现在由 `src/node-support.ts` 单点定义，`.node-version`、生成的 workflow 与 `engines.node` 全部由它派生；`--doctor` 的版本检查同样改用该常量，不再硬编码

### 修复

- npm 与 PyPI 改用 Trusted Publishing（OIDC）发布，不再依赖会到期的长期 token；npm 发布步骤在 npm 版本不足以支持 Trusted Publishing 时会立即给出明确报错，而不是报出那个会掩盖鉴权失败的 `E404`

> **从 npm / PyPI 安装的用户请读这里**：`v3.3.0` 只发布了 GitHub Release（含 6 个平台二进制），它的 npm 与 PyPI 发布因发布凭据失效而失败。因此本版本是 3.3 系列在 npm / PyPI 上的**首个版本**，其用户可见变更与下方的 [3.3.0] 完全相同（包括两处不兼容变更），升级前请一并阅读。

[3.4.0]: https://github.com/Windsland52/create-maa-project/compare/v3.3.0...v3.4.0

## [3.3.0] - 2026-09-10

### 新增

- 交互式创建支持依赖联动：仓库功能列表按依赖树缩进排列，勾选某项会自动勾上它依赖的功能，取消被依赖项也会一并取消依赖它的功能，复选框始终等于最终启用的集合
- add-on 依赖现在完全可见：`--help` 与 MCP 工具描述写明依赖规则，人类输出新增 `Add-ons required by dependencies:` 一行，JSON report 新增 `addons` 字段（`requested` / `enabled` / `autoEnabled`）
- 新增 `vscode` add-on：`.vscode/` 编辑器集成从 dev-tools 中独立出来（见下方不兼容变更）
- 交互式「仓库配置」预设的「全部 / 最小 / 自定义」各自显示一行概括说明，「全部」不再需要用户猜测装了什么

### 变更

- 创建项目时的 OCR 模型供应方式改为默认使用 `MaaCommonAssets` 子模块（见下方不兼容变更）
- 项目类型提问移到许可证之前；交互式确认类提问（初始化 Git、添加额外资源包）改为单键 `y`/`n`，回车接受默认值
- add-on 依赖改为声明式依赖图推导，`--add` 的补全行为与顺序不再依赖手写规则

### 修复

- Ctrl+C 现在安静退出（退出码 `130`，不打印 `Error:`）：此前选择类提问会因 readline 关闭而抛出 `ERR_USE_AFTER_CLOSE`，自由文本提问会漏出 `Aborted with Ctrl+C`
- 修复窄终端下的重绘残影：提示行按显示宽度折行，清屏按物理行数回退（CJK 按两列计算，并避免行首出现 `、` 之类的标点）
- 修复在自定义仓库功能中勾选子项却被静默忽略的问题（当时会出现复选框显示与实际启用不一致）
- 在确认类提问上键入的字符不再回显到屏幕，也不会被下一个提问当作答案（此前会导致资源包目录名变成 `y`）
- `--help` 的依赖说明改写为 `is required by`，原文 `dev-tools: vscode, github, agent` 会被读成相反的规则
- 文档补齐：dev-tools 与 vscode 各自写入的文件清单及刷新方式（`managed` / `once`）、OCR 两种供应方式的差异

### 不兼容变更

- **`--add dev-tools` 不再写入 `.vscode/`。** 编辑器集成改为独立 add-on，需要时显式加 `--add vscode`（它会自动带上 dev-tools）。交互式「全部」预设与 `--template agent` 仍然包含它，但交互式「自定义」默认不再勾选，因此以前在自定义里直接回车会得到 `.vscode/`，现在不会。已存在的项目不受影响，其 `.vscode/` 目录保持不变。
- **新项目默认改用 `MaaCommonAssets` 子模块供应 OCR 模型。** `resource/base/model/ocr/` 现在被 `.gitignore` 忽略，其内容由子模块 gitlink 钉住，因此全新克隆需要先初始化子模块（`create-maa-project --update ocr-models` 会处理）。设置 `CREATE_MAA_PROJECT_OCR_SOURCE=download` 可保留旧布局（下载模型、写入 `manifest.json` 记录 sha256 并纳入版本控制）。默认走哪种模式还取决于创建时本机 Git 是否可用，因此对布局有要求时应显式指定。已存在的项目在运行 `--update ocr-models` 或 `--sync config` 之前不受影响。

[3.3.0]: https://github.com/Windsland52/create-maa-project/compare/v3.2.0...v3.3.0

## [3.2.0] - 2026-09-03

### 新增

- 创建项目默认初始化 Git 仓库并完成首次提交（目标已在 Git 仓库内时自动跳过）
- 生成的 VS Code `tasks.json` 在打开项目时自动同步依赖（pipeline 执行 `pnpm install`，Agent 项目额外执行 `uv sync`）
- CLI 自动更新与运行时热交付：检测到更高稳定版时把当前命令安全交接给新版本执行，并按版本同步一次 Agent Skill
- 内置 `create-maa-project` Agent Skill，供 Claude Code、Cursor、Copilot 等 agent 直接接入

### 修复

- 让 SEA 单文件构建支持 CJS bundle（避免顶层 await 导致启动失败）
- 自定义参数中的字面量 `"null"` 不再被当作已提供的值
- 依赖审计锁定的传递依赖更新

## [3.1.2] - 2026-08-07

### 修复

- 移除归档解压的字节上限，恢复对大体积资产的正常处理
- 依赖审计锁定的传递依赖更新

## [3.1.1] - 2026-07-28

### 新增

- MCP 工具契约加强，并暴露服务器根目录上下文

### 修复

- MCP 备份检查改为只读，不再改动项目文件
- MCP 请求取消可以正确向下传播

## [3.1.0] - 2026-07-27

### 修复

- `doctor` 提供的 Node 修复命令现在可以直接执行，Agent 项目的修复命令也真正生效
- 已启用的受管模板可以正确刷新
- release 流程补齐 interface 图标打包、固定 git-cliff 校验和、smoke 测试覆盖 Windows 命令垫片
- PyPI 二进制下载加上大小上限与校验
- 模板不再引用缺失的默认图标，README 指引与启用的能力保持一致

## [3.0.1] - 2026-07-22

### 修复

- MCP 服务器上报正确的包版本

## [3.0.0] - 2026-07-22

### 变更

- 移除项目锁状态文件
- 改进生成项目的依赖更新流程

## [2.0.0] - 2026-07-14

### 新增

- 支持发布通道（`stable` / `beta` / `alpha`）与精确版本锁定

[3.2.0]: https://github.com/Windsland52/create-maa-project/compare/v3.1.2...v3.2.0
[3.1.2]: https://github.com/Windsland52/create-maa-project/compare/v3.1.1...v3.1.2
[3.1.1]: https://github.com/Windsland52/create-maa-project/compare/v3.1.0...v3.1.1
[3.1.0]: https://github.com/Windsland52/create-maa-project/compare/v3.0.1...v3.1.0
[3.0.1]: https://github.com/Windsland52/create-maa-project/compare/v3.0.0...v3.0.1
[3.0.0]: https://github.com/Windsland52/create-maa-project/compare/v2.0.0...v3.0.0
[2.0.0]: https://github.com/Windsland52/create-maa-project/compare/v1.2.3...v2.0.0
