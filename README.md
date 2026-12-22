# create-maa-project

[English](https://github.com/Windsland52/create-maa-project/blob/main/README.en.md) | 简体中文

[![npm](https://img.shields.io/npm/v/create-maa-project)](https://www.npmjs.com/package/create-maa-project)
[![PyPI](https://img.shields.io/pypi/v/create-maa-project)](https://pypi.org/project/create-maa-project)
[![license](https://img.shields.io/github/license/Windsland52/create-maa-project)](./LICENSE)
![node](https://img.shields.io/badge/node-%3E%3D22.13-green)
![platform](https://img.shields.io/badge/platform-win%20%7C%20linux%20%7C%20osx-blueviolet)

`create-maa-project` 是 [MaaFramework](https://github.com/MaaXYZ/MaaFramework)（MaaFW）应用项目的脚手架 CLI：回答几个问题，它会生成一个可以直接提交、构建的 Pipeline 或 Python Agent 项目。创建时的所有选择都记录在仓库内的 `maa-project.json` 中，之后通过显式的 `--sync`、`--add`、`--update`、`--doctor` 命令维护，人和 AI 工具都能读取并复现同样的结果。

AI coding agent 推荐通过 [Agent Skill](#配合-agent-skill-使用) 接入：agent 读取工作流指引后，直接调用与人类用户相同的 CLI 命令。

## 安装 CLI

需要 Node.js（>= 22.13）。最简单的方式是 npm 全局安装：

```bash
npm install -g create-maa-project
```

也可以临时运行最新版：

```bash
npx create-maa-project@latest
```

PyPI 包适合偏 Python 工具链的环境（npm 仍是主分发渠道）：

```bash
uvx create-maa-project
pipx run create-maa-project
```

CLI 会自动检查更新并切换到最新版；设置 `CREATE_MAA_PROJECT_AUTO_UPDATE=0` 可禁用（CI 环境默认禁用，`=1` 强制启用）。详见[命令文档](./docs/commands.md#自动更新)。

## 创建项目

直接运行 CLI 并按提示回答，回车接受默认值：

```bash
create-maa-project
```

几个关键选择：

- **项目类型**：`pipeline` 适合普通任务/资源项目；需要 Python 自定义逻辑时才选 `agent`。
- **控制目标**：可多选，默认 `Adb`，完整清单见[命令文档](./docs/commands.md)。
- **仓库功能**：预设 全部 / 最小 / 自定义；「全部」包含开发工具、GitHub 自动化与社区文件。勾选会自动补全依赖，详见[命令文档](./docs/commands.md)。
- **Git 初始化**：目标已在 Git 仓库内时默认否，否则默认是。

项目身份分为 `slug`（ASCII kebab-case，用于仓库名、package 名和 `interface.json` 的 `name`）与 `displayName`（面向用户的显示名，用于 `interface.json` 顶层 `label`）；资源结构围绕 `resource/base/` 与可选的 `resource/<pack>/`。详见[项目模型](./docs/commands.md#项目模型)。

创建完成后建议跑一次只读诊断：

```bash
cd <project-folder>
create-maa-project --doctor
```

输出 pending actions 时，在项目根目录执行它提示的命令；带 dev-tools 的项目之后可以运行 `pnpm check`。

## 常用命令速查

```bash
create-maa-project [name]                    # 交互式创建项目（回车接受默认值）
create-maa-project [name] --template agent   # 创建 Python Agent 项目
create-maa-project --add dev-tools           # 为当前项目添加 add-on
create-maa-project --sync version --version 0.2.0
create-maa-project --update ocr-models       # 补齐 / 更新 OCR 模型
create-maa-project --doctor                  # 诊断当前项目（只读）
```

完整的创建选项、add-on 与 sync/update 目标清单、执行控制 flag，以及 Git 初始化和 schema v1 迁移行为，见[命令文档](./docs/commands.md)。

## 配合 Agent Skill 使用

这是 AI coding agent 的推荐接入方式。仓库内置遵循 Agent Skills 规范的技能包 [`skills/create-maa-project`](./skills/create-maa-project)，为 Claude Code、Codex 等 AI 工具提供工作流指引、命令参数规范与故障排查知识；agent 读取指引后调用与人类用户相同的 CLI 命令，CLI 的新能力自动可用。

用 [skills CLI](https://github.com/vercel-labs/skills) 一键安装到本地 Agent（省略 `--agent` 参数时交互式探测并勾选）：

```bash
npx skills add https://github.com/Windsland52/create-maa-project --skill create-maa-project --global
```

安装后，agent 在创建 MaaFramework 项目、添加 add-ons、运行 `--doctor` 诊断等任务时会自动遵守该技能指引。详见 [Skills 文档](./skills/README.md)。

## 能力边界

| 负责                                                    | 不负责                                    |
| ------------------------------------------------------- | ----------------------------------------- |
| 生成与增量维护项目文件                                  | 构建、校验、打包与发布产物                |
| 获取 OCR 模型、runtime、schema 与依赖                   | 编写业务 pipeline、任务、资源与自定义逻辑 |
| 写入前备份、失败回滚与恢复                              | 通用模板升级与隐式 schema 迁移            |
| 只读诊断                                                | 运行日志诊断与故障定位                    |
| 本地 `git init` 与首次提交                              | 推送、打 tag、建远端仓库与发版            |
| 输出稳定 JSON report（`schemaVersion`、`CMP_*` 错误码） | 遥测与使用数据上报                        |

创建时只写一份起步模板；项目自有的 `once` 文件归项目所有，后续命令不覆盖。旧 schema 不会被隐式改写，v1 迁移必须显式 `--sync config`。

## 状态与安全

进入 Git 的状态文件是 `maa-project.json`（用户意图：项目元数据、add-on 选择、资源包、runtime channel/version、网络模式、license 与 Agent 配置）。本机状态放在生成项目默认忽略的 `.create-maa-project/` 下（`backups/`、`cache/`、`logs/`、`run-locks/`）。

- 写配置或生成文件前会创建带唯一所有者标识的项目运行锁；异常退出留下的锁用 `--clear-stale-lock` 清理。
- 覆盖或创建受管文件前会先登记到同一次操作备份，失败时自动回滚；`--list-backups`、`--show-backup <id>` 与 `--restore <id> --dry-run` 用于检查和预演恢复。`.git` 属于受保护状态，不进入备份。
- `--force` 跳过确认但不跳过备份；`--yes` 接受创建默认值，但不等于 `--force`，不允许覆盖非空目录。非空且不在 Git 仓库中的目标目录需要显式 `--force --allow-non-git-dir`。`--doctor` 只读。

## 工具链、Agent 与发布概览

生成的仓库面向 Node 22（>= 22.13）与 pnpm 11：dev-tools 提供格式化、schema 校验与 MaaFW 检查脚本，`github` add-on 追加 release dry-run 与 runtime 同步脚本，Agent 项目还包含 uv、Ruff、Pyright 检查。`--template agent` / `--add agent` 会增加 Python Agent 脚手架（`agent/main.py` 等）。OCR 模型默认从 `MaaXYZ/MaaCommonAssets` 子模块拉取 `ppocr_v6/small`，失败后运行 `create-maa-project --update ocr-models` 补齐。完整说明见[命令文档](./docs/commands.md)。

带 `github` add-on 的项目包含 check、release 与 package-smoke workflow，发布以 Git tag 为准。默认 runtime 面向 MFAAvalonia：`--update maafw` / `--update runtime:mfa` 同步 MaaFramework 与 GUI runtime，`pnpm sync:runtime` 执行二者。桌面三端（Windows / Linux / macOS）提供 `.zip` / `.tar.gz` / `.dmg`，`android` add-on 额外产出 APK。完整细节见[命令文档](./docs/commands.md)。

## 常见问题

**OCR 模型或资源下载失败（网络受限、代理环境）**

- 默认 v6 配置可把 `maa-project.json` 中的 `ocr.source` 切为 `download`，直接从 CDN 获取（CDN 仅托管 ppocr_v6 tiny/small/medium）；需要其它版本时给 GitHub 配镜像后重试：

    ```bash
    git config --global url."https://gh-proxy.com/https://github.com/MaaXYZ/MaaCommonAssets.git".insteadOf "https://github.com/MaaXYZ/MaaCommonAssets.git"
    ```

    然后运行 `create-maa-project --update ocr-models`。

- 完全离线的机器可用 `CREATE_MAA_PROJECT_OCR_ZIP_PATH` 从本地 zip 提供 OCR 资产。

**提示 Stale write lock（项目运行锁被残留占用）**

- 确认没有其它 create-maa-project 进程正在运行后，执行 `create-maa-project --clear-stale-lock`。

**想撤销某次写入**

- 用 `--list-backups` 找到备份，先 `--restore <backup-id> --dry-run` 预演，确认后去掉 `--dry-run` 执行恢复。

其它失败场景先看 `--doctor` 的输出，以及项目 `.create-maa-project/logs/` 下的日志。

## 文档与变更记录

- [命令文档](./docs/commands.md)：完整创建选项、add-on 与 sync/update 目标、执行控制 flag 与参考细节。
- [JSON Report 文档](./docs/json-report.md)：`--report` 的完整 schema、稳定 `CMP_*` 错误码与失败示例。
- [CHANGELOG.md](./CHANGELOG.md)：各版本的用户可见变更、修复与升级注意事项。

## License

[AGPL-3.0-or-later](./LICENSE)
