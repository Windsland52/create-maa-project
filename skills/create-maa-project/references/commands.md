# create-maa-project command reference

Canonical source: `create-maa-project --help` and the `src/args.ts` parser in the
create-maa-project repository. Re-check both when the CLI version moves.

## Modes

```text
create-maa-project [project] [creation options]
create-maa-project --add <addon> [add-on options]
create-maa-project --sync <target> [value]
create-maa-project --update <target>
create-maa-project --doctor [--report]
create-maa-project --list-backups [--report]
create-maa-project --show-backup <backup-id> [--report]
create-maa-project --restore <backup-id> [--dry-run] [--report]
create-maa-project --clean-cache
create-maa-project --mcp [--root <path>]
```

## Creation options

| Option                                     | Meaning                                                                                                                                         |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `--template <pipeline\|agent>`             | Initial template; `agent` adds Python scaffolding (uv, Ruff, Pyright)                                                                           |
| `--slug <project-id>`                      | ASCII project identifier used in package/interface files                                                                                        |
| `--name <display-name>`                    | Human-readable project name                                                                                                                     |
| `--controller <kind[,kind...]>`            | MaaFW controllers: `Adb`, `Win32`, `PlayCover`, `MacOS`, `Linux`, `Browser`, `IOS`, `HarmonyOS`, `Gamepad`, `Win32ChildSession` (default `Adb`) |
| `--license <AGPL-3.0-or-later\|MIT\|None>` | Project license                                                                                                                                 |
| `--network <auto\|official>`               | Asset download network mode                                                                                                                     |
| `--add <addon>`                            | Include an add-on during creation (repeatable)                                                                                                  |
| `--git` / `--no-git`                       | Enable or disable Git initialization and initial commit (default: initialize unless inside an existing Git repository)                          |
| `--force`                                  | Permit creation into an existing target directory                                                                                               |
| `--allow-non-git-dir`                      | Permit a forced create into a non-Git directory                                                                                                 |
| `--allow-pending-commit`                   | Permit an initial commit with pending work                                                                                                      |
| `--skip-download`                          | Defer OCR/dependency downloads; they come back as `pending` entries                                                                             |
| `--yes`                                    | Accept defaults without prompting                                                                                                               |
| `--no-interactive`                         | Disable interactive creation prompts                                                                                                            |
| `--version <semver>`                       | Project version (distinct from `-V`, the CLI version)                                                                                           |

`--controller` writes the same MaaFW controller types to `interface.json`: `Adb`, `Win32`,
`PlayCover`, `MacOS`, `Linux` (a wlroots desktop app on Linux), `Browser` (Attach to a local Chrome
page by default), `IOS` (iPhone/iPad devices), `HarmonyOS` (devices over HDC), `Gamepad`, and
`Win32ChildSession` (a Windows child session's whole desktop). Each entry carries a `name`
(controller ID: `Adb`, `Windows`, `PlayCover`, `macOS`, `Linux`, `Browser`, `iOS`, `HarmonyOS`,
`Gamepad`, `Win32ChildSession`) and a `label` (display text, e.g. `Android / Emulator`). `WlRoots`
is accepted as the pre-rename spelling of `Linux`.

`Browser` defaults to Attach; configure Endpoint or Launch in `interface.json` directly. `HarmonyOS`
and `Win32ChildSession` need no per-controller block. `Custom` (needs a project-supplied dynamic
library with a `custom.library` block) is recognized by `--doctor`/`--sync` but not scaffolded; add
it to `interface.json` directly.

The project ID (`--slug`, or derived from the folder name) becomes the GUI executable inside every
release package, so it cannot collide with a top-level release path or runtime entry: reserved names
such as `mxu`, `python`, `resource`, `maafw`, and `agent` are rejected on create / `--slug`. Existing
projects are not re-checked on `--add github`; resource-pack slugs still use the character rule only.

## Maintenance options

| Option                              | Meaning                                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `--add <addon>`                     | Add a capability to the current project                                                                            |
| `--label <name>`                    | Label for a `resource-pack` add-on                                                                                 |
| `--sync <target> [value]`           | Sync metadata: `config`, `metadata`, `display-name`, `version`, `license`, `github-url`, `network`                 |
| `--sync version --version <semver>` | Example: bump the version everywhere                                                                               |
| `--update <target>`                 | One of `schema`, `maafw`, `runtime:mfa`, `runtime:mxu`, `ocr-models`, `node-deps`, `python-deps`, `python-runtime` |
| `--doctor`                          | Diagnose the current project; exit 1 when findings exist                                                           |
| `--list-backups`                    | List managed-files backups, newest first                                                                           |
| `--show-backup <backup-id>`         | Show paths and per-entry actions of one backup                                                                     |
| `--restore <backup-id>`             | Restore managed files (`.git` excluded); snapshots current state first                                             |
| `--dry-run`                         | Preview `--restore` without changing files                                                                         |
| `--clean-cache`                     | Remove the local download cache                                                                                    |

Add-ons: `dev-tools`, `vscode`, `github`, `android`, `agent`, `resource-pack` (takes a positional
slug), `git-cliff`, `auto-format`, `optimize-images`, `community`, `dependabot`, `schema-sync`.

Dependencies are resolved automatically for both `create` and `--add`, so no manual ordering is
needed:

| Add-on                                                                                  | Requires                           |
| --------------------------------------------------------------------------------------- | ---------------------------------- |
| `vscode`, `github`, `agent`                                                             | `dev-tools`                        |
| `agent`                                                                                 | `vscode` (ships the debug config)  |
| `git-cliff`, `auto-format`, `optimize-images`, `community`, `dependabot`, `schema-sync` | `github` (and thus `dev-tools`)    |
| `android`                                                                               | nothing: it ships its own workflow |

`--add community` therefore enables `dev-tools`, `github`, and `community`. Never assume the
enabled set equals your arguments: the human output prints `Add-ons required by dependencies:`,
and the `addons` field of the JSON report carries `requested` / `enabled` / `autoEnabled`.

`vscode` is optional: `--add dev-tools` writes the toolchain without `.vscode/`, so a caller that
wants editor integration must pass `--add vscode`. The interactive `All` preset enables it and the
Custom feature list leaves it unchecked, so do not assume an interactive project has `.vscode/`.
`--template agent` implies `dev-tools` and `vscode`.

### Files written by dev-tools

`--add dev-tools` writes 14 files:

| File                                                          | Refresh |
| ------------------------------------------------------------- | ------- |
| `.node-version` (pins Node 22)                                | managed |
| `.prettierrc.mjs`                                             | managed |
| `.prettierignore`                                             | once    |
| `package.json` (devDependencies, engines, packageManager)     | once    |
| `pnpm-workspace.yaml`                                         | once    |
| `tools/validate-i18n.mjs`                                     | managed |
| `tools/validate-schema.mjs`                                   | managed |
| `tools/schema/interface.schema.json` (upstream)               | managed |
| `tools/schema/interface_config.schema.json` (upstream)        | managed |
| `tools/schema/interface_import.schema.json` (upstream)        | managed |
| `tools/schema/pipeline.schema.json` (upstream)                | managed |
| `tools/schema/schema-manifest.json`                           | managed |
| `tools/schema/custom.action.schema.json` (edit this one)      | once    |
| `tools/schema/custom.recognition.schema.json` (edit this one) | once    |

`managed` files are refreshed by `--update` (for example `--update schema`); `once` files are
written at creation only and then belong to the project, so later commands never overwrite them.

### Files written by vscode

`--add vscode` writes three files under `.vscode/` (an Agent project adds `launch.json`):

| File                      | Refresh           |
| ------------------------- | ----------------- |
| `.vscode/settings.json`   | once              |
| `.vscode/extensions.json` | once              |
| `.vscode/tasks.json`      | managed           |
| `.vscode/launch.json`     | once (Agent only) |

A project without this add-on has no `.vscode/`, and `--doctor` reports `vscode-settings` as
skipped rather than failed.

`json.schemas` maps only complete Pipeline node files such as
`/resource/*/pipeline/**/*.json` to `tools/schema/pipeline.schema.json`; `default_pipeline.json` is
intentionally excluded because it holds partial defaults that may omit required node fields (for
example `NeuralNetworkDetect.model`), matching `check:schema`.

Scripts in `package.json` follow the enabled add-ons: `check` always chains `format:check`,
`check:schema`, `check:i18n`, and `check:maa`; `github` adds `release:dry-run` and `sync:runtime`,
`schema-sync` adds `sync:schema`, `optimize-images` adds `optimize:images`, and Agent projects
add `format:py`, `lint:py`, `typecheck:py`, and `check:py`.

### Files written by github

`--add github` writes 7 files, all `managed` (re-running `--add github` refreshes them):

| File                                  | Refresh |
| ------------------------------------- | ------- |
| `.github/workflows/check.yml`         | managed |
| `.github/workflows/release.yml`       | managed |
| `.github/workflows/package-smoke.yml` | managed |
| `tools/build-release.mjs`             | managed |
| `tools/macos-app-bundle.mjs`          | managed |
| `tools/ci/smoke-macos-app.sh`         | managed |
| `tools/sync-runtime.mjs`              | managed |

`check.yml` and `release.yml` run `pnpm audit --audit-level high` with `continue-on-error`: a high
advisory is a warning, not a Check or Release failure.

With MXU enabled, macOS ships a signed `.app` inside a `.dmg` (`tools/macos-app-bundle.mjs`, ad-hoc
codesign). Agent projects honor `PI_USER_DATA_DIR` so config and logs land outside the read-only
bundle. Without MXU the bundle steps are skipped and macOS still ships only the MFAA `.tar.gz`.

### Files written by android

`--add android` connects the project to the MaaFwApp shell (Kotlin/Gradle) that CI turns into an APK:

| File                                  | Refresh |
| ------------------------------------- | ------- |
| `Android/profile.yaml` (recipe)       | once    |
| `Android/README.md`                   | once    |
| `tools/android-packaging.mjs`         | managed |
| `.github/workflows/android.yml`       | managed |
| `.github/workflows/android-build.yml` | managed |

Re-running `--add android` refreshes the `managed` files. Beyond the files, and important for
callers that only look at `written`:

- The shell `Android/MaaFwApp` is a Git submodule (`Aliothmoon/MaaFwApp`): creation or `--add android`
  shallow-clones it, appends its `.gitmodules` section and stages both that file and the gitlink (CI
  checks out submodules recursively). A failed clone is reported as an `android-submodule` pending action whose
  command is `git submodule add -b main https://github.com/Aliothmoon/MaaFwApp.git Android/MaaFwApp`,
  and creation still succeeds. `--skip-download` is not valid with `--add`, so an offline `--add
android` fails the clone and lands in that pending action.
- `.gitignore` gains `Android/agent-dist/`.
- An Agent project's `pyproject.toml` gains `extend-exclude = ["Android/MaaFwApp"]` under
  `[tool.ruff]`: `release.yml` checks out submodules, so an unscoped `ruff check .` lints the vendored
  shell and fails `pnpm check:py` in every package job. An existing `extend-exclude` is merged into,
  never duplicated (a duplicate key is invalid TOML and breaks `--update python-deps`).
- An Agent project needs an exact `maafw==X` in `requirements.txt` (the Android Python binding only
  ships inside the MaaAgentCoreAndroid kernel release); otherwise the add-on records an
  `android-version` pending action with `create-maa-project --update python-deps` as its command. With
  an exact `maafw.version` in `maa-project.json`, `--add android` pins `pyproject.toml` too; when it is
  empty, `--update python-deps` resolves `maafw.channel` and pins that version instead.
  Pre-releases pair as well: kernel and release tags keep the released spelling
  (`3.13.15-maafw5.15.0-beta.1`, `v5.15.0-beta.1`) while `requirements.txt` carries the PEP 440-normalized
  form `uv export` writes (`5.15.0b1`); the resolver and doctor compare normalized versions.
- With `github` enabled, `release.yml` gains an `android` job that runs in parallel with `package`;
  `release-assets/*.apk` is published, and the release job's `needs` becomes `[package, android]`
  (`[package, android, git_cliff]` with git-cliff). A tag release without `KEYSTORE_BASE64` fails.
- The recipe's `app.id` takes lowercase package segments only (`com.aliothmoon.maafw.<id>`): a
  kebab-case project id is converted to underscores, and a leading digit gets a `p` prefix.
- Doctor's `android-packaging` check covers the file set, `assets` / `app.id`, the submodule state, the
  `.gitignore` line, and the maafw pin.

### Python dependencies (Agent projects)

Changing Python dependencies is two steps: `uv add <pkg>` writes `pyproject.toml`, `uv.lock`,
and the local `.venv`; `create-maa-project --update python-deps` then regenerates
`requirements.in` from `pyproject.toml` and refreshes `requirements.txt` via `uv lock` +
`uv export`. Release packaging preinstalls from `requirements.txt` (`tools/sync-runtime.mjs`
fails when it is missing), so a dependency added with `uv add` alone ships missing from release
packages while local runs keep working. `--update python-runtime` downloads the embedded
interpreter for one platform (`CREATE_MAA_PROJECT_RUNTIME_PLATFORM=<os>-<arch>`) into
`.create-maa-project/runtime/python/<platform>` and reinstalls from `requirements.txt`, so run
`python-deps` first after a dependency change.

With the `android` add-on, `--update python-deps` also reconciles the MaaFramework version: an exact
`maafw.version` wins, otherwise the newest release of `maafw.channel` (`beta` / `alpha` include
prereleases). It pins `maafw==X` into `pyproject.toml` before `uv lock` / `uv export`, then verifies
the exported `requirements.txt` still carries the same version (PEP 440-normalized) and fails on
drift. Without `android`, `maafw` stays floating so uv and Dependabot's `lockfile-only` updates own
it. The release workflows re-export `requirements.txt` from `uv.lock` (`uv export --frozen`) before
packaging, so merged Dependabot uv PRs need no manual re-export.

## Common options

Command modes are mutually exclusive: one mode per invocation. Options below list the modes
where each is valid; the parser rejects mismatched options instead of ignoring them.

| Option                     | Valid modes                                                                        | Meaning                                                              |
| -------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `--report`                 | create, doctor, sync, update, add, list-backups, show-backup, restore, clean-cache | One machine-readable JSON document on stdout; forces non-interactive |
| `--log-file <path>`        | same modes as `--report`                                                           | Write logs to a specific file                                        |
| `--verbose`                | same modes as `--report`                                                           | Record and print invocation diagnostics                              |
| `--no-color`               | same modes as `--report`                                                           | Disable color for this process and child tools                       |
| `--clear-stale-lock`       | create, sync, update, add, list-backups, show-backup, restore                      | Clear a stale project write lock (only when the report asks)         |
| `--lang <auto\|en\|zh-CN>` | create only                                                                        | Prompt language; machine-readable output stays English               |
| `--dry-run`                | only together with `--restore <backup-id>`                                         | Preview the restore without changing files                           |
| `-h`, `--help`             | standalone                                                                         | Show help                                                            |
| `-V`, `--cli-version`      | standalone                                                                         | Print the CLI version                                                |

## Environment variables

| Variable                                            | Effect                                                                                                                      |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `CREATE_MAA_PROJECT_AUTO_UPDATE=0`                  | Disable automatic CLI runtime handoff and Skill sync (default: enabled unless in CI)                                        |
| `CREATE_MAA_PROJECT_CONFIG_DIR=<path>`              | Custom path for CLI updates and persistent cache state                                                                      |
| `CREATE_MAA_PROJECT_DOWNLOAD_ATTEMPTS=<n>`          | Download retry count                                                                                                        |
| `CREATE_MAA_PROJECT_MAX_DOWNLOAD_BYTES=<n>`         | Per-download size cap (default 1 GiB; declared manifest sizes win when stricter)                                            |
| `CREATE_MAA_PROJECT_MAX_ARCHIVE_ENTRIES=<n>`        | Per-archive entry cap (default 100000)                                                                                      |
| `CREATE_MAA_PROJECT_OCR_SOURCE=submodule\|download` | Creation-time OCR source (default: `submodule` when Git is available; `download` inside a parent repository or without Git) |
| `CREATE_MAA_PROJECT_OCR_ZIP_PATH=<path>`            | Serve OCR assets from a local zip (download source)                                                                         |
| `CREATE_MAA_PROJECT_OCR_MANIFEST_URL=<url-or-path>` | Use a verified OCR manifest (download source)                                                                               |
| `CREATE_MAA_PROJECT_RUNTIME_PLATFORM=all`           | Sync every desktop MaaFramework and MFAAvalonia runtime platform (release jobs use `<os>-<arch>`)                           |
| `CREATE_MAA_PROJECT_LANG=auto\|en\|zh-CN`           | Interactive prompt language                                                                                                 |

### OCR submodule recovery

When creating a project in a subdirectory of an existing Git repository, use the default
download source. Explicit `submodule` mode requires a Git worktree root or a directory
outside the parent repository. At the worktree root, existing `.gitmodules` entries are
preserved when the OCR mapping is added.

Submodule-clone failures (during creation or `--update ocr-models`) list the exits in the
error message: switch `ocr.source` to `download` (CDN hosts ppocr_v6 tiny/small/medium
only), configure a scoped GitHub mirror, or point `CREATE_MAA_PROJECT_OCR_ZIP_PATH` at a
local zip. Mirror example:

```bash
git config --global url."https://gh-proxy.com/https://github.com/MaaXYZ/MaaCommonAssets.git".insteadOf "https://github.com/MaaXYZ/MaaCommonAssets.git"
```

`--doctor` reports empty/missing `resource/base/model/ocr/{det.onnx,rec.onnx,keys.txt}` as
a finding with the `--update ocr-models` repair command.

## Generated project toolchain

Generated repositories target Node 22 (>= 22.13) and pnpm 11; the exact pnpm version is pinned by
the generated project's `packageManager`. `dev-tools` projects get local
formatting, schema validation, MaaFW checks, and release dry-run scripts; `agent` projects
additionally get uv, Ruff, and Pyright. Opening the generated project in VS Code syncs
dependencies through `.vscode/tasks.json` (`pnpm install --frozen-lockfile`; agent projects
also run `uv sync`).
