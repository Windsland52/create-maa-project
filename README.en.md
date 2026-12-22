# create-maa-project

English | [简体中文](https://github.com/Windsland52/create-maa-project/blob/main/README.md)

[![npm](https://img.shields.io/npm/v/create-maa-project)](https://www.npmjs.com/package/create-maa-project)
[![PyPI](https://img.shields.io/pypi/v/create-maa-project)](https://pypi.org/project/create-maa-project)
[![license](https://img.shields.io/github/license/Windsland52/create-maa-project)](./LICENSE)
![node](https://img.shields.io/badge/node-%3E%3D22.13-green)
![platform](https://img.shields.io/badge/platform-win%20%7C%20linux%20%7C%20osx-blueviolet)

`create-maa-project` is the scaffold CLI for [MaaFramework](https://github.com/MaaXYZ/MaaFramework) (MaaFW) application projects: answer a few questions and it generates a Pipeline or Python Agent project that is ready to commit and build. Every choice made at creation time is recorded in the committed `maa-project.json`; afterwards the project is maintained through explicit `--sync`, `--add`, `--update`, and `--doctor` commands, so humans and AI tools can read and reproduce the same result.

The recommended way for AI coding agents to use this tool is the [Agent Skill](#use-with-agent-skills): the agent reads the workflow guidance and calls the same CLI commands a human would.

## Install The CLI

Node.js (>= 22.13) is required. The simplest setup is a global npm install:

```bash
npm install -g create-maa-project
```

You can also run it once without a global install:

```bash
npx create-maa-project@latest
```

The PyPI package is available for Python-based environments (npm remains the primary distribution channel):

```bash
uvx create-maa-project
pipx run create-maa-project
```

The CLI checks for updates automatically and hands off to the latest version; set `CREATE_MAA_PROJECT_AUTO_UPDATE=0` to disable it (disabled by default in CI; `=1` forces it on). See the [command reference](./docs/commands.en.md#automatic-updates).

## Create A Project

Run the CLI without flags and answer the prompts; press Enter to accept the default:

```bash
create-maa-project
```

The key choices:

- **Project type**: `pipeline` for a normal task/resource project; choose `agent` only when you need Python custom logic.
- **Control targets**: multi-select, defaults to `Adb`; the full list is in the [commands documentation](./docs/commands.en.md).
- **Repository setup**: the all / minimal / custom presets; "all" includes dev tools, GitHub automation, and community files. Selections auto-complete their dependencies; see the [commands documentation](./docs/commands.en.md).
- **Git initialization**: defaults to no inside an existing Git repository, yes otherwise.

Project identity uses `slug` (an ASCII kebab-case ID for repository and package names and the `interface.json` `name`) and `displayName` (the user-facing display name for the top-level `interface.json` `label`); the resource layout is `resource/base/` plus optional `resource/<pack>/`. See [Project model](./docs/commands.en.md#project-model).

After the project is created, run the read-only diagnostic:

```bash
cd <project-folder>
create-maa-project --doctor
```

If the tool prints pending actions, run the suggested commands from the project root. Projects with the `dev-tools` add-on can then run `pnpm check`.

## Quick Command Reference

```bash
create-maa-project [name]                    # interactive project creation
create-maa-project [name] --template agent   # Python Agent project
create-maa-project --add dev-tools           # add an add-on to the current project
create-maa-project --sync version --version 0.2.0
create-maa-project --update ocr-models       # provision / update OCR models
create-maa-project --doctor                  # read-only project diagnostics
```

For the full creation options, the add-on / sync / update target lists, execution flags, and the Git initialization and schema v1 migration behavior, see the [Commands documentation](./docs/commands.en.md).

## Use With Agent Skills

This is the recommended way for AI coding agents to work with `create-maa-project`. The repository bundles an agent skill in [`skills/create-maa-project`](./skills/create-maa-project) adhering to the Agent Skills standard. It provides AI coding agents (such as Claude Code, Codex) with structured workflows, parameter constraints, and diagnostic steps; the agent reads the guidance and calls the same CLI commands a human would, so new CLI capabilities are available immediately.

Install the skill using the [skills CLI](https://github.com/vercel-labs/skills) (omit `--agent` for interactive detection of your installed AI tools):

```bash
npx skills add https://github.com/Windsland52/create-maa-project --skill create-maa-project --global
```

Once installed, your agent automatically follows the skill when scaffolding MaaFramework projects, configuring add-ons, or running doctor diagnostics. See the [Skills Documentation](./skills/README.md) for details.

## Scope

| Handles                                                         | Does not handle                                           |
| --------------------------------------------------------------- | --------------------------------------------------------- |
| Creating and incrementally maintaining project files            | Building, checking, packaging, or publishing artifacts    |
| Fetching OCR models, runtimes, schemas, and dependencies        | Writing your pipeline, tasks, resources, and custom logic |
| Backing up before writes and rolling back on failure            | General template upgrades and implicit schema migrations  |
| Read-only diagnostics                                           | Runtime log diagnosis or failure analysis                 |
| Local `git init` and the initial commit                         | Pushing, tagging, creating remotes, or releasing          |
| Emitting a stable JSON report (`schemaVersion`, `CMP_*` errors) | Telemetry or usage reporting                              |

Creation writes one starter template; project-owned `once` files belong to the project and later commands never overwrite them. Legacy schemas are never rewritten implicitly; a v1 migration requires an explicit `--sync config`.

## State and Safety

The committed state file is `maa-project.json` (user intent: project metadata, add-on choices, resources, runtime channels, network mode, license, and Agent configuration). Local state lives under the default-ignored `.create-maa-project/` (`backups/`, `cache/`, `logs/`, `run-locks/`).

- Writes to configuration and generated files create an owner-identified project run lock; clear a lock left by an interrupted process with `--clear-stale-lock`.
- Managed files are registered in one operation backup before they are overwritten or created and roll back automatically on failure; `--list-backups`, `--show-backup <id>`, and `--restore <id> --dry-run` inspect and preview restores. `.git` is protected repository state and is excluded from backups.
- `--force` skips prompts but still keeps backups; `--yes` accepts creation defaults without prompting, but it is not `--force` and does not permit overwriting a non-empty target. A non-empty non-Git target requires explicit `--force --allow-non-git-dir`. `--doctor` is read-only.

## Tooling, Agent, and Release Overview

Generated repository tooling targets Node 22 (>= 22.13) and pnpm 11: dev-tools provides formatting, schema validation, and MaaFW check scripts, the `github` add-on adds release dry-run and runtime-sync scripts, and Agent projects add uv, Ruff, and Pyright checks. `--template agent` / `--add agent` adds a Python Agent scaffold (`agent/main.py` and more). OCR models come from the `MaaXYZ/MaaCommonAssets` submodule (`ppocr_v6/small`) by default; after a failure, run `create-maa-project --update ocr-models` to fill them in. See the [command reference](./docs/commands.en.md).

Projects with the `github` add-on include check, release, and package-smoke workflows; releases are driven by Git tags. The default runtime targets MFAAvalonia: `--update maafw` / `--update runtime:mfa` sync MaaFramework and the GUI runtime, and `pnpm sync:runtime` runs both. Desktop artifacts for Windows / Linux / macOS are `.zip` / `.tar.gz` / `.dmg`; the `android` add-on additionally produces APKs. See the [command reference](./docs/commands.en.md).

## Troubleshooting

**OCR model or asset downloads fail (restricted networks, proxies)**

- With the default v6 setup, switch `ocr.source` in `maa-project.json` to `download` to use the CDN (hosts ppocr_v6 tiny/small/medium only). For other model versions, configure a GitHub mirror and retry:

    ```bash
    git config --global url."https://gh-proxy.com/https://github.com/MaaXYZ/MaaCommonAssets.git".insteadOf "https://github.com/MaaXYZ/MaaCommonAssets.git"
    ```

    Then run `create-maa-project --update ocr-models`.

- On fully offline machines, use `CREATE_MAA_PROJECT_OCR_ZIP_PATH` to seed OCR assets from a local zip.

**Stale write lock (a leftover project run lock blocks commands)**

- After confirming that no other create-maa-project process is running, run `create-maa-project --clear-stale-lock`.

**Undoing a write**

- Use `--list-backups` to find a backup, preview with `--restore <backup-id> --dry-run`, then rerun without `--dry-run` to restore.

For other failures, start with the `--doctor` output and the logs under the project's `.create-maa-project/logs/`.

## Documentation and Changelog

- [Commands documentation](./docs/commands.en.md): full creation options, add-on and sync/update targets, execution flags, and reference details.
- [JSON Report documentation](./docs/json-report.en.md): the full `--report` schema, stable `CMP_*` error codes, and a failure example.
- [CHANGELOG.md](./CHANGELOG.md): user-visible changes, fixes, and upgrade notes for each release.

## License

[AGPL-3.0-or-later](./LICENSE)
