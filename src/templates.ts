import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getAsset, isSea } from 'node:sea'
import { fileURLToPath } from 'node:url'
import type { ControllerKind, LicenseKind, MaaProjectConfig, ManagedFileInput, ResourcePackConfig } from './types.js'
import {
  DEFAULT_OCR_SUBMODULE_PATH,
  DEFAULT_OCR_SUBMODULE_URL,
  PYTHON_EMBED_VERSION,
  PYTHON_STANDALONE_MINOR,
} from './assets.js'
import { SUPPORTED_NODE_MAJOR, SUPPORTED_NODE_RANGE } from './node-support.js'
import { TEMPLATE_DEV_DEPENDENCIES, TEMPLATE_PNPM_VERSION } from './template-deps.js'
import { addV, prettyJson, stableJson } from './utils.js'
import {
  ANDROID_BUILD_WORKFLOW,
  ANDROID_ENTRY_WORKFLOW,
  ANDROID_GITIGNORE_COMMENT,
  ANDROID_GITIGNORE_LINE,
  ANDROID_PACKAGING_SCRIPT,
  ANDROID_PROFILE_PATH,
  ANDROID_RUFF_EXCLUDE_COMMENT,
  ANDROID_RUFF_EXCLUDE_LINE,
  androidAppId,
  androidProfileTemplate,
} from './android.js'

const TEMPLATE_ROOT = resolveTemplateRoot()
const UPSTREAM_MAAFW_SCHEMA_FILES = [
  'interface.schema.json',
  'interface_config.schema.json',
  'interface_import.schema.json',
  'pipeline.schema.json',
]
const PROJECT_CUSTOM_SCHEMA_FILES = [
  'custom.action.schema.json',
  'custom.recognition.schema.json',
]
const RELEASE_TARGETS = [
  {
    runner: 'windows-latest',
    artifactOs: 'win',
    arch: 'x86_64',
    ext: 'zip',
    runtimeOs: 'win',
    runtimeArch: 'x64',
  },
  {
    runner: 'windows-11-arm',
    artifactOs: 'win',
    arch: 'aarch64',
    ext: 'zip',
    runtimeOs: 'win',
    runtimeArch: 'arm64',
  },
  {
    runner: 'ubuntu-latest',
    artifactOs: 'linux',
    arch: 'x86_64',
    ext: 'tar.gz',
    runtimeOs: 'linux',
    runtimeArch: 'x64',
  },
  {
    // Native arm64 runner: the aarch64 interpreter, its wheels and the dependency
    // download all follow the host architecture.
    runner: 'ubuntu-24.04-arm',
    artifactOs: 'linux',
    arch: 'aarch64',
    ext: 'tar.gz',
    runtimeOs: 'linux',
    runtimeArch: 'arm64',
  },
  {
    runner: 'macos-15-intel',
    artifactOs: 'macos',
    arch: 'x86_64',
    ext: 'tar.gz',
    runtimeOs: 'osx',
    runtimeArch: 'x64',
  },
  {
    runner: 'macos-latest',
    artifactOs: 'macos',
    arch: 'aarch64',
    ext: 'tar.gz',
    runtimeOs: 'osx',
    runtimeArch: 'arm64',
  },
] as const

export type ProjectTemplateInput = {
  slug: string
  displayName: string
  version: string
  controllers: ControllerKind[]
  license: LicenseKind
  includeDevTools: boolean
  includeVscode: boolean
  includeGithub: boolean
  includeAgent: boolean
  includeGitCliff: boolean
  includeAutoFormat: boolean
  includeOptimizeImages: boolean
  includeSchemaSync: boolean
  /** Android APK packaging: the MaaFwApp submodule, the recipe and the two workflows. */
  includeAndroid?: boolean
  /**
   * Exact MaaFW version the project targets. An Android package that carries an agent needs one:
   * the Android Python binding only ships with the MaaAgentCoreAndroid kernel release, so the pin
   * is what pairs the kernel with the native client libraries inside the APK.
   */
  maafwVersion?: string | undefined
  pythonDevCommand?: string[] | undefined
  resources?: Pick<ResourcePackConfig, 'slug' | 'label' | 'path'>[]
  ocrSubmodule?: boolean
}

const AGENT_DEBUG_SESSION_NAME = 'Maa Agent: Debug'
const DEFAULT_AGENT_DEV_COMMAND = [
  'uv',
  'run',
  'python',
  'agent/main.py',
]

export function defaultAgentDevCommand(): string[] {
  return [
    ...DEFAULT_AGENT_DEV_COMMAND,
  ]
}

export function baseProjectFiles(input: ProjectTemplateInput): ManagedFileInput[] {
  const generatedLicense = licenseText(input)
  const files: ManagedFileInput[] = [
    managed('.editorconfig', template('base/.editorconfig')),
    once('.gitignore', gitignoreContent(input)),
    managed('.gitattributes', template('base/.gitattributes')),
    once('interface.json', interfaceJson(input)),
    once('tasks/tutorial.json', tutorialTaskJson()),
    once('resource/base/default_pipeline.json', defaultPipelineJson()),
    once('resource/base/pipeline/Tutorial/Tutorial.json', tutorialPipelineJson()),
    once('resource/base/image/empty.png', templateBinary('base/resource/base/image/empty.png')),
    ...(input.ocrSubmodule
      ? [
          once('.gitmodules', ocrSubmodulesFile()),
        ]
      : [
          once('resource/base/model/ocr/manifest.json', ocrManifestJson()),
        ]),
    once('resource/base/model/ocr/det.onnx', ''),
    once('resource/base/model/ocr/rec.onnx', ''),
    once('resource/base/model/ocr/keys.txt', ''),
    once('resource/base/model/ocr/README.md', ''),
    once('README.md', generatedReadme(input)),
    once('README.en.md', generatedEnglishReadme(input)),
    ...(generatedLicense === undefined
      ? []
      : [
          once('LICENSE', generatedLicense),
        ]),
    once('maatools.config.mts', maatoolsConfig(input.includeAgent)),
  ]

  if (input.includeDevTools) {
    files.push(...devToolFiles(input))
  }

  if (input.includeVscode) {
    files.push(...vscodeFiles(input))
  }

  if (input.includeGithub) {
    files.push(...githubFiles(input))
  }

  if (input.includeAndroid === true) {
    files.push(...androidFiles(input))
  }

  if (input.includeGitCliff) {
    files.push(...gitCliffFiles())
  }

  if (input.includeAutoFormat) {
    files.push(...autoFormatFiles())
  }

  if (input.includeOptimizeImages) {
    files.push(...optimizeImagesFiles())
  }

  if (input.includeSchemaSync) {
    files.push(...schemaSyncFiles())
  }

  if (input.includeAgent) {
    files.push(...agentFiles(input))
  }

  return files
}

export function devToolFiles(input: ProjectTemplateInput): ManagedFileInput[] {
  return [
    managed('.node-version', `${SUPPORTED_NODE_MAJOR}\n`),
    managed('.prettierrc.mjs', template('base/.prettierrc.mjs')),
    once('.prettierignore', template('base/.prettierignore')),
    managed('tools/validate-i18n.mjs', validateI18nScript()),
    managed('tools/validate-schema.mjs', validateSchemaScript()),
    ...schemaFiles(input.includeAgent),
    once('package.json', generatedPackageJson(input)),
    once('pnpm-workspace.yaml', pnpmWorkspaceYaml()),
  ]
}

/**
 * Editor integration for the generated toolchain. Every file here except the extension
 * recommendations refers to artifacts that `devToolFiles` produces (the Prettier formatter,
 * `tools/schema/*`, `pnpm install`), which is why the `vscode` add-on requires `dev-tools`.
 */
export function vscodeFiles(input: ProjectTemplateInput): ManagedFileInput[] {
  return [
    once('.vscode/extensions.json', vscodeExtensions(input.includeAgent)),
    once('.vscode/settings.json', vscodeSettings(input.includeAgent)),
    ...(input.includeAgent
      ? [
          once('.vscode/launch.json', vscodeLaunch()),
        ]
      : []),
    managed('.vscode/tasks.json', vscodeTasks(input.includeAgent)),
  ]
}

export function githubFiles(input: ProjectTemplateInput): ManagedFileInput[] {
  return [
    managed('.github/workflows/check.yml', checkWorkflow()),
    releaseWorkflowFile(input),
    managed('.github/workflows/package-smoke.yml', packageSmokeWorkflow(input)),
    managed('tools/build-release.mjs', buildReleaseScript(input)),
    managed('tools/macos-app-bundle.mjs', macosAppBundleScript(input)),
    managed('tools/ci/smoke-macos-app.sh', macosAppSmokeScript(input)),
    managed('tools/sync-runtime.mjs', syncRuntimeScript()),
  ]
}

/**
 * Android APK packaging.
 *
 * `Android/profile.yaml` and `Android/README.md` are `once`: the recipe is hand-maintained from the
 * first build on (MaaFwApp owns its schema), and the README is where a project documents its own
 * secrets and shell pin. The resolver and the two workflows are `managed` so a probe rule, a pinned
 * toolchain version or a workflow fix reaches the project without re-creating anything.
 *
 * The submodule itself is handled by the scaffolder: a template cannot clone a repository.
 */
export function androidFiles(
  input: Pick<ProjectTemplateInput, 'slug' | 'displayName' | 'includeAgent'>,
): ManagedFileInput[] {
  return [
    once(
      ANDROID_PROFILE_PATH,
      template(androidProfileTemplate(input.includeAgent), {
        slug: input.slug,
        appId: androidAppId(input.slug),
        displayName: input.displayName,
      }),
    ),
    once(
      'Android/README.md',
      template('addons/android/Android/README.md', { slug: input.slug, appId: androidAppId(input.slug) }),
    ),
    managed(ANDROID_PACKAGING_SCRIPT, template(`addons/android/${ANDROID_PACKAGING_SCRIPT}`)),
    managed(ANDROID_ENTRY_WORKFLOW, template(`addons/android/${ANDROID_ENTRY_WORKFLOW}`)),
    managed(
      ANDROID_BUILD_WORKFLOW,
      trimTrailingWhitespace(template(`addons/android/${ANDROID_BUILD_WORKFLOW}`, { nodeMajor: SUPPORTED_NODE_MAJOR })),
    ),
  ]
}

/**
 * The `.gitignore` line for locally built agent runtimes. The file is `once`, so `--add android`
 * appends the section to the project's own file instead of regenerating it; the generated content
 * carries the same two lines from creation.
 */
export function withAndroidGitignoreSection(content: string, enabled = true): string {
  const lines = content.split(/\r?\n/u)
  if (lines.some((line) => line.trim() === ANDROID_GITIGNORE_LINE)) return content
  if (!enabled) return content
  const prefix = content.length === 0 || content.endsWith('\n') ? content : `${content}\n`
  return `${prefix}${ANDROID_GITIGNORE_COMMENT}\n${ANDROID_GITIGNORE_LINE}\n`
}

/**
 * The ruff exclusion for the vendored shell. `pyproject.toml` is `managed` but carries project-owned
 * content (`[project].dependencies` feeds `--update python-deps`), so `--add android` and a re-run of
 * `--add agent` insert the line into the file the project owns instead of rewriting it; the generated
 * content carries the same lines from creation.
 *
 * A project-owned `extend-exclude` is merged, never duplicated: TOML rejects the duplicate key, and
 * an unparsable `pyproject.toml` also breaks `--update python-deps` (it parses the file). Output from
 * older releases could stack a second key; the shell-only line is folded back into the project's
 * list when both are present.
 */
export function withAndroidRuffExclude(content: string, enabled = true): string {
  if (!enabled) return content
  const newline = content.includes('\r\n') ? '\r\n' : '\n'
  const lines = content.split(/\r?\n/u)
  const header = lines.findIndex((line) => line.trim() === '[tool.ruff]')
  if (header < 0) return content

  let sectionEnd = ruffSectionEnd(lines, header)
  let keys = extendExcludeKeys(lines, header, sectionEnd)
  if (keys.length > 1) {
    const drop = new Set<number>()
    for (const index of keys) {
      if (lines[index]?.trim() !== ANDROID_RUFF_EXCLUDE_LINE) continue
      drop.add(index)
      if (lines[index - 1]?.trim() === ANDROID_RUFF_EXCLUDE_COMMENT) drop.add(index - 1)
    }
    if (drop.size > 0) {
      lines.splice(0, lines.length, ...lines.filter((_, index) => !drop.has(index)))
      sectionEnd = ruffSectionEnd(lines, header)
      keys = extendExcludeKeys(lines, header, sectionEnd)
    }
    if (keys.length > 1) {
      throw new Error(
        'pyproject.toml declares [tool.ruff] extend-exclude more than once; merge the lists before adding the Android shell exclusion.',
      )
    }
  }

  const [
    keyIndex,
  ] = keys
  if (keyIndex !== undefined) {
    if (!extendExcludeHasShell(lines, keyIndex, sectionEnd)) addShellToExtendExclude(lines, keyIndex, sectionEnd)
    return lines.join(newline)
  }

  // The line belongs to the `[tool.ruff]` table, so it goes before the next header — and after the
  // section's last setting, not into the blank line that usually separates the two.
  let insertAt = sectionEnd
  while (insertAt > header + 1 && lines[insertAt - 1]?.trim() === '') insertAt -= 1
  lines.splice(insertAt, 0, ANDROID_RUFF_EXCLUDE_COMMENT, ANDROID_RUFF_EXCLUDE_LINE)
  return lines.join(newline)
}

/** Index of the first line after the `[tool.ruff]` table, or the end of the file. */
function ruffSectionEnd(lines: string[], header: number): number {
  const next = lines.findIndex((line, index) => index > header && line.trimStart().startsWith('['))
  return next < 0 ? lines.length : next
}

/** Every `extend-exclude` key the `[tool.ruff]` table declares. TOML allows one; more is invalid. */
function extendExcludeKeys(lines: string[], header: number, sectionEnd: number): number[] {
  const keys: number[] = []
  for (let index = header + 1; index < sectionEnd; index += 1) {
    if (/^\s*extend-exclude\s*=/u.test(lines[index] ?? '')) keys.push(index)
  }
  return keys
}

const SHELL_EXCLUDE_PATTERN = /["']Android\/MaaFwApp\/?["']/u

/** The closing bracket of the array value at `keyIndex`, ignoring brackets inside strings. */
function extendExcludeArray(
  lines: string[],
  keyIndex: number,
  sectionEnd: number,
): { open: number; endLine: number; endColumn: number } {
  const keyLine = lines[keyIndex] ?? ''
  const equals = keyLine.indexOf('=')
  const open = equals < 0 ? -1 : keyLine.indexOf('[', equals)
  if (open < 0) {
    throw new Error(
      'pyproject.toml sets [tool.ruff] extend-exclude to a value that is not an array; add "Android/MaaFwApp" to it by hand.',
    )
  }
  let depth = 0
  let quote: string | undefined
  for (let lineIndex = keyIndex; lineIndex < sectionEnd; lineIndex += 1) {
    const line = lines[lineIndex] ?? ''
    for (let column = lineIndex === keyIndex ? open : 0; column < line.length; column += 1) {
      const char = line[column]
      if (quote !== undefined) {
        if (char === '\\' && quote === '"') column += 1
        else if (char === quote) quote = undefined
        continue
      }
      if (char === '"' || char === "'") quote = char
      else if (char === '[') depth += 1
      else if (char === ']') {
        depth -= 1
        if (depth === 0) return { open, endLine: lineIndex, endColumn: column }
      }
    }
  }
  throw new Error('pyproject.toml has an unterminated [tool.ruff] extend-exclude array.')
}

function extendExcludeHasShell(lines: string[], keyIndex: number, sectionEnd: number): boolean {
  const { open, endLine, endColumn } = extendExcludeArray(lines, keyIndex, sectionEnd)
  const text =
    endLine === keyIndex
      ? (lines[keyIndex] ?? '').slice(open, endColumn + 1)
      : [
          (lines[keyIndex] ?? '').slice(open),
          ...lines.slice(keyIndex + 1, endLine),
          (lines[endLine] ?? '').slice(0, endColumn + 1),
        ].join('\n')
  return SHELL_EXCLUDE_PATTERN.test(text)
}

/** Appends the shell path to the existing array, keeping the project's own entries and layout. */
function addShellToExtendExclude(lines: string[], keyIndex: number, sectionEnd: number): void {
  const { open, endLine, endColumn } = extendExcludeArray(lines, keyIndex, sectionEnd)
  const value = '"Android/MaaFwApp"'
  if (endLine === keyIndex) {
    const line = lines[keyIndex] ?? ''
    const inner = line.slice(open + 1, endColumn).trim()
    const before = line.slice(0, endColumn).trimEnd()
    const separator = inner === '' ? '' : inner.endsWith(',') ? ' ' : ', '
    lines[keyIndex] = `${before}${separator}${value}${line.slice(endColumn)}`
    return
  }
  let previous = keyIndex
  for (let index = endLine - 1; index > keyIndex; index -= 1) {
    if ((lines[index] ?? '').trim() !== '') {
      previous = index
      break
    }
  }
  const previousLine = lines[previous] ?? ''
  if (previous !== keyIndex && !previousLine.trimEnd().endsWith(',')) lines[previous] = `${previousLine},`
  // An empty multi-line array has no element to copy indentation from, so use a plain four spaces.
  const indent = previous === keyIndex ? '    ' : (/^\s*/u.exec(previousLine)?.[0] ?? '')
  lines.splice(endLine, 0, `${indent}${value},`)
}

export function agentFiles(
  input: Pick<ProjectTemplateInput, 'slug' | 'version' | 'displayName' | 'maafwVersion' | 'includeAndroid'>,
): ManagedFileInput[] {
  return [
    managed('.python-version', '3.13\n'),
    managed('pyproject.toml', agentPyproject(input)),
    managed('uv.lock', generatedUvLockPlaceholder()),
    managed('requirements.in', agentRequirementsIn(input)),
    managed('requirements.txt', agentRequirements(input)),
    managed('agent/__init__.py', agentTemplate('__init__.py')),
    managed('agent/agent_runtime.py', agentTemplate('agent_runtime.py')),
    managed('agent/maafw_paths.py', agentTemplate('maafw_paths.py')),
    managed('agent/main.py', agentMainPy()),
    managed('agent/custom/__init__.py', agentTemplate('custom/__init__.py')),
    managed('agent/custom/action/__init__.py', agentTemplate('custom/action/__init__.py')),
    managed('agent/custom/action/general.py', agentTemplate('custom/action/general.py')),
    managed('agent/custom/reco/__init__.py', agentTemplate('custom/reco/__init__.py')),
    managed('agent/custom/reco/general.py', agentTemplate('custom/reco/general.py')),
    managed('agent/custom/sink/__init__.py', agentTemplate('custom/sink/__init__.py')),
    managed('agent/utils/__init__.py', agentTemplate('utils/__init__.py')),
    managed('agent/utils/logger.py', agentTemplate('utils/logger.py')),
    managed('agent/utils/maa_types.py', agentTemplate('utils/maa_types.py')),
    managed('agent/utils/params.py', agentTemplate('utils/params.py')),
    managed('agent/utils/pienv.py', agentTemplate('utils/pienv.py')),
    managed('agent/utils/runtime_paths.py', agentTemplate('utils/runtime_paths.py')),
  ]
}

export function configFile(config: MaaProjectConfig): ManagedFileInput {
  return once('maa-project.json', stableJson(config))
}

export function maatoolsConfigFile(includeAgent = false): ManagedFileInput {
  return once('maatools.config.mts', maatoolsConfig(includeAgent))
}

/**
 * MaaTools config is `once`, so the agent add-on patches its debug session into the file the project
 * owns instead of regenerating it. Returns the patched content, or `undefined` when there is nothing
 * to add — the session is already configured, or the file exposes no object to patch — and the caller
 * then leaves the file untouched, so a project's own config is never rewritten.
 */
export function withAgentDebugSession(content: string): string | undefined {
  // A blank file holds nothing to preserve, so it is filled in rather than left without a session.
  if (content.trim() === '') return maatoolsConfig(true)
  if (/^[ \t]*vscode\s*:/m.test(content)) return undefined
  const closing = content.lastIndexOf('}')
  if (closing < 0) return undefined
  const head = content.slice(0, closing).replace(/\s+$/, '')
  const separator = head.endsWith(',') || head.endsWith('{') ? '' : ','
  return `${head}${separator}\n  vscode: {\n    agents: {\n      uv: '${AGENT_DEBUG_SESSION_NAME}',\n    },\n  },\n${content.slice(closing)}`
}

export function gitCliffFiles(): ManagedFileInput[] {
  return [
    managed('.github/cliff.toml', gitCliffConfig()),
  ]
}

export function autoFormatFiles(): ManagedFileInput[] {
  return [
    managed('.github/workflows/format.yml', autoFormatWorkflow()),
  ]
}

export function optimizeImagesFiles(): ManagedFileInput[] {
  return [
    managed('.github/workflows/optimize-images.yml', optimizeImagesWorkflow()),
    managed('tools/optimize-images.mjs', optimizeImagesScript()),
  ]
}

export function dependabotFile(includeAgent = false): ManagedFileInput {
  return managed('.github/dependabot.yml', dependabotConfig(includeAgent))
}

export function releaseWorkflowFile(
  input: Pick<ProjectTemplateInput, 'slug' | 'displayName' | 'includeGitCliff' | 'includeAndroid'>,
): ManagedFileInput {
  return managed('.github/workflows/release.yml', releaseWorkflow(input))
}

export function schemaSyncFiles(): ManagedFileInput[] {
  return [
    managed(
      '.github/workflows/schema-sync.yml',
      template('addons/schema-sync/.github/workflows/schema-sync.yml', { nodeMajor: SUPPORTED_NODE_MAJOR }),
    ),
    managed('tools/sync-schema.mjs', template('addons/schema-sync/tools/sync-schema.mjs')),
  ]
}

export function communityFiles(input: Pick<ProjectTemplateInput, 'displayName'>): ManagedFileInput[] {
  return [
    once('CONTRIBUTING.md', generatedContributing(input)),
    once('.github/ISSUE_TEMPLATE/config.yml', generatedIssueTemplateConfig()),
    once('.github/ISSUE_TEMPLATE/bug_report.yml', generatedBugReportTemplate(input)),
    once('.github/ISSUE_TEMPLATE/feature_request.yml', generatedFeatureRequestTemplate()),
    once('.github/ISSUE_TEMPLATE/other_issue.yml', generatedOtherIssueTemplate(input)),
    once('.github/PULL_REQUEST_TEMPLATE.md', generatedPullRequestTemplate()),
  ]
}

function managed(path: string, content: string | Buffer): ManagedFileInput {
  return { path, content, managed: true }
}

function once(path: string, content: string | Buffer): ManagedFileInput {
  return { path, content, managed: false }
}

export function emptyPng(): Buffer {
  return templateBinary('base/resource/base/image/empty.png')
}

function interfaceJson(input: ProjectTemplateInput): string {
  const controller = interfaceController(input.controllers)
  const agentBlock = input.includeAgent
    ? `,\n    "agent": ${jsonFragment([
        interfaceAgent(input.pythonDevCommand),
      ])}`
    : ''

  return template('base/interface.json.tmpl', {
    slug: jsonStringContent(input.slug),
    displayName: jsonStringContent(input.displayName),
    version: jsonStringContent(addV(input.version)),
    description: jsonStringContent(`${input.displayName} MaaFW project`),
    controller: jsonFragment(controller),
    resources: jsonFragment(interfaceResourceItems(input.resources ?? defaultResources())),
    agentBlock,
  })
}

export function interfaceController(
  kinds: ControllerKind[],
): Array<{ name: string; label: string; type: string; display_short_side: number }> {
  return kinds.map((kind) => {
    const metadata = controllerMetadata(kind)
    return {
      name: metadata.name,
      label: metadata.label,
      // `type` is MaaFW's controller enum; the CLI kind is that same enum.
      type: metadata.type,
      display_short_side: 720,
    }
  })
}

/**
 * `name` is the controller ID and `label` is the text MaaFW clients display, so the platform
 * wording belongs in `label` only — a project can carry several Adb controllers (a device and
 * a cloud client, say), none of which is necessarily "Android". The controller kind is MaaFW's own
 * controller enum, so `type` repeats it for every row and always stays inside the
 * `controller[].type` enum of the synced upstream `tools/schema/interface.schema.json`; the table
 * spells `type` out so a kind MaaFW names differently has one place to say so.
 * tests/scaffold.test.ts runs the generated project's own schema check over every kind, so a kind
 * without a valid type fails there.
 */
function controllerMetadata(kind: ControllerKind): { name: string; label: string; type: string } {
  switch (kind) {
    case 'Adb':
      return { name: 'Adb', label: 'Android / Emulator', type: 'Adb' }
    case 'IOS':
      return { name: 'iOS', label: 'iOS device', type: 'IOS' }
    case 'Win32':
      return { name: 'Windows', label: 'Windows app', type: 'Win32' }
    case 'MacOS':
      return { name: 'macOS', label: 'macOS app', type: 'MacOS' }
    case 'PlayCover':
      return { name: 'PlayCover', label: 'PlayCover iOS app', type: 'PlayCover' }
    case 'Gamepad':
      return { name: 'Gamepad', label: 'Gamepad (Windows)', type: 'Gamepad' }
    case 'Linux':
      return { name: 'Linux', label: 'wlroots app (Linux)', type: 'Linux' }
    case 'HarmonyOS':
      return { name: 'HarmonyOS', label: 'HarmonyOS device', type: 'HarmonyOS' }
    case 'Win32ChildSession':
      return { name: 'Win32ChildSession', label: 'Windows child session', type: 'Win32ChildSession' }
    case 'Browser':
      return { name: 'Browser', label: 'Browser', type: 'Browser' }
    case 'Custom':
      // A Custom controller is a project-defined dynamic library with a `custom` block the CLI
      // cannot invent, so it is recognized but never scaffolded. Reaching here is a bug.
      throw new Error('The Custom controller cannot be scaffolded; add it to interface.json directly.')
  }
}

export function interfaceResourceItems(
  resources: Pick<ResourcePackConfig, 'slug' | 'label' | 'path'>[],
): Array<{ name: string; label: string; path: string[] }> {
  return resources.map((pack) => ({
    name: pack.slug,
    label: pack.label,
    path: [
      `./${pack.path}`,
    ],
  }))
}

function defaultResources(): Array<Pick<ResourcePackConfig, 'slug' | 'label' | 'path'>> {
  return [
    { slug: 'base', label: 'Base', path: 'resource/base' },
  ]
}

export function interfaceAgent(command: string[] | undefined): {
  child_exec: string
  child_args?: string[]
} {
  const [
    childExec = '',
    ...childArgs
  ] = command ?? defaultAgentDevCommand()
  return {
    child_exec: childExec,
    ...(childArgs.length > 0 ? { child_args: childArgs } : {}),
  }
}

function tutorialTaskJson(): string {
  return template('base/tasks/tutorial.json')
}

function defaultPipelineJson(): string {
  return template('base/resource/base/default_pipeline.json')
}

function tutorialPipelineJson(): string {
  return template('base/resource/base/pipeline/Tutorial/Tutorial.json')
}

function ocrManifestJson(): string {
  return template('base/resource/base/model/ocr/manifest.json')
}

function projectGitignore(ocrSubmodule: boolean): string {
  const base = template('base/gitignore.tmpl')
  return ocrSubmodule
    ? `${base}# OCR models are copied from the MaaCommonAssets submodule and must not be committed.\nresource/base/model/ocr/\n`
    : base
}

/** The generated `.gitignore`: the base list plus the sections the add-ons need to ignore. */
function gitignoreContent(input: Pick<ProjectTemplateInput, 'ocrSubmodule' | 'includeAndroid'>): string {
  return withAndroidGitignoreSection(projectGitignore(input.ocrSubmodule === true), input.includeAndroid === true)
}

/**
 * One `.gitmodules` section, tab-indented the way `git submodule add` writes it. `branch` is what
 * `git submodule update --remote` follows, so a shell that moves on `main` records it.
 */
export function gitmodulesSection(name: string, spec: { path: string; url: string; branch?: string }): string {
  return [
    `[submodule "${name}"]`,
    `\tpath = ${spec.path}`,
    `\turl = ${spec.url}`,
    ...(spec.branch === undefined ? [] : [`\tbranch = ${spec.branch}`]),
    '',
  ].join('\n')
}

export function ocrSubmodulesFile(name = DEFAULT_OCR_SUBMODULE_PATH): string {
  return gitmodulesSection(name, { path: DEFAULT_OCR_SUBMODULE_PATH, url: DEFAULT_OCR_SUBMODULE_URL })
}

export function projectCustomSchemaFiles(includeAgent: boolean): ManagedFileInput[] {
  const customSchemaRoot = includeAgent ? 'agent/tools/schema' : 'base/tools/schema'
  return PROJECT_CUSTOM_SCHEMA_FILES.map((file) =>
    once(`tools/schema/${file}`, template(`${customSchemaRoot}/${file}`)),
  )
}

function schemaFiles(includeAgent: boolean): ManagedFileInput[] {
  return [
    ...UPSTREAM_MAAFW_SCHEMA_FILES.map((file) =>
      managed(`tools/schema/${file}`, template(`base/tools/schema/${file}`)),
    ),
    ...projectCustomSchemaFiles(includeAgent),
    managed('tools/schema/schema-manifest.json', template('base/tools/schema/schema-manifest.json')),
  ]
}

function generatedPackageJson(input: ProjectTemplateInput): string {
  return template('addons/dev-tools/package.json', {
    name: jsonStringContent(input.slug),
    version: jsonStringContent(input.version),
    license: jsonStringContent(packageLicense(input.license)),
    nodeRange: jsonStringContent(SUPPORTED_NODE_RANGE),
    // Pinned exactly: a generated project installs what the template was tested with. Freshness is
    // `pnpm sync:deps`'s job, not the installer's.
    devDependencies: indentContinuation(stableJson(TEMPLATE_DEV_DEPENDENCIES).trimEnd(), 4),
    pnpmVersion: TEMPLATE_PNPM_VERSION,
    scripts: indentContinuation(stableJson(packageScripts(input)).trimEnd(), 4),
  })
}

function packageScripts(
  input: Pick<ProjectTemplateInput, 'includeGithub' | 'includeSchemaSync' | 'includeAgent' | 'includeOptimizeImages'>,
): Record<string, string> {
  const scripts: Record<string, string> = {
    format: 'prettier --write .',
    'format:check': 'prettier --check .',
    'check:schema': 'node tools/validate-schema.mjs',
    'check:i18n': 'node tools/validate-i18n.mjs',
    'check:maa': 'pnpm exec maa-tools check',
    check: 'pnpm format:check && pnpm check:schema && pnpm check:i18n && pnpm check:maa',
  }
  if (input.includeGithub) {
    scripts['release:dry-run'] = 'node tools/build-release.mjs --dry-run'
    scripts['sync:runtime'] = 'node tools/sync-runtime.mjs'
  }
  if (input.includeSchemaSync) {
    scripts['sync:schema'] = 'node tools/sync-schema.mjs'
  }
  if (input.includeOptimizeImages) {
    scripts['optimize:images'] = 'node tools/optimize-images.mjs'
  }
  if (input.includeAgent) {
    scripts['format:py'] = 'uv run --frozen ruff format .'
    scripts['lint:py'] = 'uv run --frozen ruff check .'
    scripts['typecheck:py'] = 'uv run --frozen pyright'
    scripts['check:py'] = 'pnpm lint:py && pnpm typecheck:py'
  }
  return scripts
}

function pnpmWorkspaceYaml(): string {
  return template('addons/dev-tools/pnpm-workspace.yaml')
}

function maatoolsConfig(includeAgent = false): string {
  return template('base/maatools.config.mts', {
    vscodeBlock: includeAgent
      ? `,\n  vscode: {\n    agents: {\n      uv: '${AGENT_DEBUG_SESSION_NAME}',\n    },\n  }`
      : '',
  })
}

function checkWorkflow(): string {
  return template('addons/github/.github/workflows/check.yml', { nodeMajor: SUPPORTED_NODE_MAJOR })
}

function packageSmokeWorkflow(input: Pick<ProjectTemplateInput, 'slug' | 'displayName'>): string {
  const artifactName = releaseArtifactName(input)
  return trimTrailingWhitespace(
    template('addons/github/.github/workflows/package-smoke.yml', {
      nodeMajor: SUPPORTED_NODE_MAJOR,
      slug: input.slug,
      releaseArtifactName: artifactName,
      bundleIconFile: `${artifactName.toLowerCase().replace(/[^a-z0-9.-]+/g, '-')}.icns`,
      releaseTargetMatrix: releaseTargetMatrixYaml(),
    }),
  )
}

function releaseWorkflow(
  input: Pick<ProjectTemplateInput, 'slug' | 'displayName' | 'includeGitCliff' | 'includeAndroid'>,
): string {
  const includeAndroid = input.includeAndroid === true
  return trimTrailingWhitespace(
    template('addons/github/.github/workflows/release.yml', {
      nodeMajor: SUPPORTED_NODE_MAJOR,
      slug: input.slug,
      releaseArtifactName: releaseArtifactName(input),
      releaseTargetMatrix: releaseTargetMatrixYaml(),
      gitCliffJob: input.includeGitCliff ? `  ${gitCliffWorkflowJob()}\n` : '',
      androidPackageJob: includeAndroid ? `  ${androidPackageWorkflowJob()}\n` : '',
      releaseNeeds: releaseNeeds(input),
      releaseApkAssets: includeAndroid ? '\n            release-assets/*.apk' : '',
      releaseNotesInput: input.includeGitCliff
        ? 'body_path: release-assets/CHANGES.md'
        : 'generate_release_notes: true',
    }),
  )
}

/**
 * The release job waits for every package it uploads. Android is only a waiter when the add-on is
 * enabled, and it is listed before git-cliff to keep the generated `needs` stable.
 */
function releaseNeeds(input: Pick<ProjectTemplateInput, 'includeGitCliff' | 'includeAndroid'>): string {
  const needs = [
    'package',
    ...(input.includeAndroid === true ? ['android'] : []),
    ...(input.includeGitCliff ? ['git_cliff'] : []),
  ]
  return needs.length === 1 ? 'package' : `[${needs.join(', ')}]`
}

/**
 * Release hook for the Android add-on: the reusable workflow already builds the three release
 * packages, so the release job only has to wait for it and let the upload step pick up `*.apk`.
 *
 * The job is a sibling of `package`, not a waiter: desktop and APK builds run together, and the
 * release job is what blocks until both are ready. The tag gate matters because `release.yml` also
 * runs on `workflow_dispatch`, where nothing publishes an APK.
 */
function androidPackageWorkflowJob(): string {
  return `android:
    name: Build Android APK
    if: startsWith(github.ref, 'refs/tags/')
    uses: ./.github/workflows/android-build.yml
    with:
      assemble: release
    secrets: inherit
`
}

function gitCliffWorkflowJob(): string {
  return `git_cliff:
    name: Generate release notes
    if: startsWith(github.ref, 'refs/tags/')
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - name: Generate release notes
        shell: bash
        env:
          GITHUB_REPO: \${{ github.repository }}
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        run: |
          version="2.13.1"
          archive="git-cliff-\${version}-x86_64-unknown-linux-gnu.tar.gz"
          expected_sha512="e716cce3a07dda41b1e370d6afbd7a59eb3d4739509fb7856aeec8da2be28c0396584e29e106141c1a1c535c1827dbc1f60417524f5cfb1da9e11f700bd00f30"
          download_url="https://github.com/orhun/git-cliff/releases/download/v\${version}"
          mkdir -p "$RUNNER_TEMP/git-cliff"
          curl -fsSL "$download_url/$archive" -o "$RUNNER_TEMP/$archive"
          (
            cd "$RUNNER_TEMP"
            printf '%s  %s\\n' "$expected_sha512" "$archive" | sha512sum --check --strict
          )
          tar -xzf "$RUNNER_TEMP/$archive" -C "$RUNNER_TEMP/git-cliff"
          git_cliff="$(find "$RUNNER_TEMP/git-cliff" -type f -name git-cliff -perm -111 | head -n 1)"
          if [[ -z "$git_cliff" ]]; then
            echo "[ERR] git-cliff binary was not found after extraction"
            exit 1
          fi
          if ! previous_stable_tag="$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' HEAD^)"; then
            echo "[ERR] no previous stable release tag was found"
            exit 1
          fi
          echo "[INFO] Generating release notes for $previous_stable_tag..$GITHUB_REF_NAME"
          # Remote metadata needs the GitHub API, and git-cliff exits 101 when it cannot read it;
          # a repository with pull requests disabled answers 404 for the pull list. Notes are not
          # worth failing a release over, so retry the same range without remote data.
          if ! "$git_cliff" --config .github/cliff.toml "$previous_stable_tag..HEAD" --strip header --output CHANGES.md; then
            echo "::warning::GitHub metadata is unavailable; generating release notes without pull request and contributor data."
            "$git_cliff" --config .github/cliff.toml --offline "$previous_stable_tag..HEAD" --strip header --output CHANGES.md
          fi
      - name: Upload release notes
        uses: actions/upload-artifact@v7
        with:
          name: release-notes
          path: CHANGES.md
`
}

function vscodeExtensions(includeAgent: boolean): string {
  return template(
    includeAgent ? 'addons/dev-tools/.vscode/extensions.agent.json' : 'addons/dev-tools/.vscode/extensions.json',
  )
}

function vscodeSettings(includeAgent: boolean): string {
  return template(
    includeAgent ? 'addons/dev-tools/.vscode/settings.agent.json' : 'addons/dev-tools/.vscode/settings.json',
  )
}

function vscodeTasks(includeAgent: boolean): string {
  return template(includeAgent ? 'addons/dev-tools/.vscode/tasks.agent.json' : 'addons/dev-tools/.vscode/tasks.json')
}

function vscodeLaunch(): string {
  return template('addons/dev-tools/.vscode/launch.agent.json', {
    agentDebugSessionName: AGENT_DEBUG_SESSION_NAME,
  })
}

function validateI18nScript(): string {
  return template('addons/dev-tools/tools/validate-i18n.mjs')
}

function validateSchemaScript(): string {
  return template('addons/dev-tools/tools/validate-schema.mjs')
}

function buildReleaseScript(input: Pick<ProjectTemplateInput, 'slug' | 'displayName'>): string {
  return template('addons/github/tools/build-release.mjs', {
    projectSlug: JSON.stringify(input.slug),
    releaseArtifactName: JSON.stringify(releaseArtifactName(input)),
    releaseTargetArtifactTuples: releaseTargetArtifactTuples(),
  })
}

export function releaseArtifactName(input: Pick<ProjectTemplateInput, 'slug' | 'displayName'>): string {
  const sanitized = [
    ...input.displayName.trim().normalize('NFKC'),
  ]
    .map((char) => {
      if (/\s/u.test(char)) return '-'
      return /^[\p{L}\p{N}._-]$/u.test(char) ? char : '-'
    })
    .join('')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return sanitized || input.slug
}

function releaseTargetMatrixYaml(): string {
  return RELEASE_TARGETS.map(
    (target) => `- os: ${target.runner}
            artifact_os: ${target.artifactOs}
            arch: ${target.arch}
            runtime_os: ${target.runtimeOs}
            runtime_arch: ${target.runtimeArch}
            ext: ${target.ext}`,
  ).join('\n          ')
}

function releaseTargetArtifactTuples(): string {
  return (
    RELEASE_TARGETS.map(
      (target) => `        [
            ${JSON.stringify(target.artifactOs)},
            ${JSON.stringify(target.arch)},
            ${JSON.stringify(target.ext)},
        ]`,
    ).join(',\n') + ','
  )
}

// The bundle's display name follows the release artifact name (which is displayName, sanitized):
// the .app, the dmg volume and the published archive then share one spelling, and the value stays
// inside the ASCII-safe set CFBundle values tolerate.
function macosAppBundleScript(input: Pick<ProjectTemplateInput, 'slug' | 'displayName'>): string {
  return template('addons/github/tools/macos-app-bundle.mjs', {
    slug: input.slug,
    displayName: releaseArtifactName(input),
  })
}

function macosAppSmokeScript(input: Pick<ProjectTemplateInput, 'slug' | 'displayName'>): string {
  return template('addons/github/tools/ci/smoke-macos-app.sh', {
    releaseArtifactName: releaseArtifactName(input),
  })
}

function syncRuntimeScript(): string {
  return template('addons/github/tools/sync-runtime.mjs', {
    pythonEmbedVersion: PYTHON_EMBED_VERSION,
    pythonStandaloneMinor: PYTHON_STANDALONE_MINOR,
  })
}

function generatedReadme(input: ProjectTemplateInput): string {
  return template(input.includeAgent ? 'agent/README.md' : 'base/README.md', {
    displayName: input.displayName,
    version: input.version,
  })
}

function generatedEnglishReadme(input: ProjectTemplateInput): string {
  return template(input.includeAgent ? 'agent/README.en.md' : 'base/README.en.md', {
    displayName: input.displayName,
    version: input.version,
  })
}

function gitCliffConfig(): string {
  return template('addons/git-cliff/.github/cliff.toml')
}

function autoFormatWorkflow(): string {
  return template('addons/auto-format/.github/workflows/format.yml', { nodeMajor: SUPPORTED_NODE_MAJOR })
}

function optimizeImagesWorkflow(): string {
  return template('addons/optimize-images/.github/workflows/optimize-images.yml', { nodeMajor: SUPPORTED_NODE_MAJOR })
}

function optimizeImagesScript(): string {
  return template('addons/optimize-images/tools/optimize-images.mjs')
}

function trimTrailingWhitespace(content: string): string {
  return content.replace(/[ \t]+$/gm, '')
}

function dependabotConfig(includeAgent: boolean): string {
  const config = template('addons/dependabot/.github/dependabot.yml')
  if (!includeAgent) return config.replace('# uv-update\n', '')
  return config.replace(
    '# uv-update',
    '  - package-ecosystem: uv\n    directory: /\n    schedule:\n      interval: daily\n    versioning-strategy: lockfile-only',
  )
}

function generatedContributing(input: Pick<ProjectTemplateInput, 'displayName'>): string {
  return template('addons/community/CONTRIBUTING.md', {
    displayName: input.displayName,
  })
}

function generatedIssueTemplateConfig(): string {
  return template('addons/community/issue_config.yml')
}

function generatedBugReportTemplate(input: Pick<ProjectTemplateInput, 'displayName'>): string {
  return template('addons/community/bug_report.yml', {
    displayName: jsonStringContent(input.displayName),
  })
}

function generatedFeatureRequestTemplate(): string {
  return template('addons/community/feature_request.yml')
}

function generatedOtherIssueTemplate(input: Pick<ProjectTemplateInput, 'displayName'>): string {
  return template('addons/community/other_issue.yml', {
    displayName: jsonStringContent(input.displayName),
  })
}

function generatedPullRequestTemplate(): string {
  return template('addons/community/PULL_REQUEST_TEMPLATE.md')
}

export function licenseText(input: Pick<ProjectTemplateInput, 'license' | 'displayName'>): string | undefined {
  if (input.license === 'None') return undefined
  if (input.license === 'MIT') {
    return template('base/licenses/MIT.txt', {
      year: String(new Date().getFullYear()),
      displayName: input.displayName,
    })
  }
  return template('base/licenses/AGPL-3.0-or-later.txt')
}

function packageLicense(license: LicenseKind): string {
  return license === 'None' ? 'UNLICENSED' : license
}

function agentPyproject(
  input: Pick<ProjectTemplateInput, 'slug' | 'version' | 'displayName' | 'maafwVersion' | 'includeAndroid'>,
): string {
  return withAndroidRuffExclude(
    pinnedMaafw(
      template('agent/pyproject.toml', {
        slug: input.slug,
        version: input.version,
        displayName: input.displayName,
      }),
      input.maafwVersion,
    ),
    input.includeAndroid === true,
  )
}

function generatedUvLockPlaceholder(): string {
  return template('agent/uv.lock')
}

function agentMainPy(): string {
  return template('agent/agent/main.py')
}

function agentTemplate(path: string): string {
  return template(`agent/agent/${path}`)
}

function agentRequirements(input: Pick<ProjectTemplateInput, 'maafwVersion'>): string {
  return pinnedMaafw(template('agent/requirements.txt'), input.maafwVersion, { quoted: false })
}

function agentRequirementsIn(input: Pick<ProjectTemplateInput, 'maafwVersion'>): string {
  return pinnedMaafw(template('agent/requirements.in'), input.maafwVersion, { quoted: false })
}

/**
 * Pins an unpinned `maafw` dependency to an exact version, in the shape `[project].dependencies`
 * uses. Anything already carrying a version or a range is left alone — a project that pinned its
 * own version keeps it.
 */
export function pinnedMaafwRequirement(content: string, version: string): string {
  const normalized = version.trim()
  if (normalized === '') return content
  return content.replace(/^(\s*)"maafw"(\s*,?\s*)$/m, `$1"maafw==${normalized}"$2`)
}

/**
 * Rewrites whatever `maafw` requirement `pyproject.toml` already carries to an exact pin. Unlike
 * `pinnedMaafwRequirement` this also replaces an existing pin or range: an Agent project with the
 * Android add-on has exactly one owner for that version (`maa-project.json` or the channel), so a
 * stale hand-edited pin has to move with it rather than block the update.
 */
export function pinMaafwToVersion(content: string, version: string): string {
  const normalized = version.trim()
  if (normalized === '') return content
  return content.replace(/^(\s*)"maafw(?:[<>=!~][^"]*)?"(\s*,?\s*)$/m, `$1"maafw==${normalized}"$2`)
}

/**
 * `maafw` is unpinned by default: the desktop project follows whatever uv resolves. An Android
 * package that carries an agent cannot: the Android binding only ships inside the
 * MaaAgentCoreAndroid kernel release, so the version the kernel pairs with has to be the version
 * this project installs. Pinning here, in the source that `uv export` reads, is what makes
 * `requirements.txt` (the resolver's input) agree with the kernel.
 */
function pinnedMaafw(
  content: string,
  version: string | undefined,
  options: { quoted?: boolean } = { quoted: true },
): string {
  const normalized = version?.trim() ?? ''
  if (normalized === '') return content
  if (options.quoted === false) {
    return content.replace(/^(maafw)(\s*)$/m, `maafw==${normalized}$2`)
  }
  return pinnedMaafwRequirement(content, normalized)
}

function template(path: string, values: Record<string, string> = {}): string {
  // In a single-executable build there is no templates/ directory next to the
  // binary; assets embedded by build-sea.mjs are the only source. Everywhere
  // else the tracked templates/ tree is read directly so edits apply at once.
  let content = isSea()
    ? new TextDecoder().decode(getAsset(seaAssetKey(path)))
    : readFileSync(join(TEMPLATE_ROOT, path), 'utf8')
  content = content.replace(/\r\n/g, '\n')
  for (const [
    key,
    value,
  ] of Object.entries(values)) {
    content = content.replaceAll(`{{${key}}}`, value)
  }
  return content
}

function templateBinary(path: string): Buffer {
  if (isSea()) return Buffer.from(getAsset(seaAssetKey(path)))
  return readFileSync(join(TEMPLATE_ROOT, path))
}

function seaAssetKey(path: string): string {
  return `templates/${path}`
}

function resolveTemplateRoot(): string {
  const metaUrl = import.meta.url
  return metaUrl ? join(dirname(fileURLToPath(metaUrl)), '..', 'templates') : join(process.cwd(), 'templates')
}

function jsonFragment(value: unknown): string {
  return prettyJson(value).trimEnd().replace(/\n/g, '\n    ')
}

function jsonStringContent(value: string): string {
  return JSON.stringify(value).slice(1, -1)
}

function indentContinuation(value: string, spaces: number): string {
  const indent = ' '.repeat(spaces)
  const [
    first = '',
    ...rest
  ] = value.split('\n')
  return [
    first,
    ...rest.map((line) => indent + line),
  ].join('\n')
}
