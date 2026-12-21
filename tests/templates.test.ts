import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { check } from 'prettier'
import { describe, expect, it } from 'vitest'
import { PYTHON_EMBED_VERSION, PYTHON_STANDALONE_MINOR } from '../src/assets.js'
import {
  androidAppId,
  isValidAndroidAppId,
  ANDROID_RUFF_EXCLUDE_COMMENT,
  ANDROID_RUFF_EXCLUDE_LINE,
} from '../src/android.js'
import { SUPPORTED_NODE_MAJOR } from '../src/node-support.js'
import {
  agentFiles,
  androidFiles,
  devToolFiles,
  githubFiles,
  releaseWorkflowFile,
  vscodeFiles,
  withAndroidRuffExclude,
  type ProjectTemplateInput,
} from '../src/templates.js'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))

/**
 * The file lists are documented for users in docs/commands.md and the skill reference. Changing
 * a set here means those documents need the same update, so this test fails deliberately.
 */
const DEV_TOOL_FILES = [
  '.node-version',
  '.prettierignore',
  '.prettierrc.mjs',
  'package.json',
  'pnpm-workspace.yaml',
  'tools/schema/custom.action.schema.json',
  'tools/schema/custom.recognition.schema.json',
  'tools/schema/interface.schema.json',
  'tools/schema/interface_config.schema.json',
  'tools/schema/interface_import.schema.json',
  'tools/schema/pipeline.schema.json',
  'tools/schema/schema-manifest.json',
  'tools/validate-i18n.mjs',
  'tools/validate-schema.mjs',
]

const GITHUB_FILES = [
  '.github/workflows/check.yml',
  '.github/workflows/package-smoke.yml',
  '.github/workflows/release.yml',
  'tools/build-release.mjs',
  'tools/ci/smoke-macos-app.sh',
  'tools/macos-app-bundle.mjs',
  'tools/sync-runtime.mjs',
]

const VSCODE_FILES = [
  '.vscode/extensions.json',
  '.vscode/settings.json',
  '.vscode/tasks.json',
]

function devToolInput(includeAgent: boolean): ProjectTemplateInput {
  return {
    slug: 'maa-example',
    displayName: 'Maa Example',
    version: '0.1.0',
    controllers: ['Adb'],
    license: 'AGPL-3.0-or-later',
    includeDevTools: true,
    includeVscode: true,
    includeGithub: false,
    includeAgent,
    includeGitCliff: false,
    includeAutoFormat: false,
    includeOptimizeImages: false,
    includeSchemaSync: false,
  }
}

describe('dev-tools templates', () => {
  it('writes exactly the documented file set for a pipeline project', () => {
    const paths = devToolFiles(devToolInput(false))
      .map((file) => file.path)
      .sort()

    expect(paths).toEqual(DEV_TOOL_FILES)
    // docs/commands.md states the count.
    expect(paths).toHaveLength(14)
  })

  it('keeps editor integration out of the dev-tools set', () => {
    // vscode is a separate add-on that requires dev-tools, so devToolFiles never writes .vscode.
    const paths = devToolFiles(devToolInput(true)).map((file) => file.path)

    expect(paths.some((path) => path.startsWith('.vscode/'))).toBe(false)
  })

  it('keeps project-owned files one-shot and refreshable files managed', () => {
    const files = devToolFiles(devToolInput(true))
    const byMode = (managed: boolean): string[] =>
      files
        .filter((file) => file.managed === managed)
        .map((file) => file.path)
        .sort()

    // `once` files belong to the project after creation; `managed` files may be refreshed
    // by --update. docs/commands.md documents both columns.
    expect(byMode(false)).toEqual([
      '.prettierignore',
      'package.json',
      'pnpm-workspace.yaml',
      'tools/schema/custom.action.schema.json',
      'tools/schema/custom.recognition.schema.json',
    ])
    expect(byMode(true)).toEqual([
      '.node-version',
      '.prettierrc.mjs',
      'tools/schema/interface.schema.json',
      'tools/schema/interface_config.schema.json',
      'tools/schema/interface_import.schema.json',
      'tools/schema/pipeline.schema.json',
      'tools/schema/schema-manifest.json',
      'tools/validate-i18n.mjs',
      'tools/validate-schema.mjs',
    ])
  })
})

describe('vscode templates', () => {
  it('writes exactly the documented file set for a pipeline project', () => {
    const paths = vscodeFiles(devToolInput(false))
      .map((file) => file.path)
      .sort()

    expect(paths).toEqual(VSCODE_FILES)
    expect(paths).toHaveLength(3)
  })

  it('adds only the launch configuration for an agent project', () => {
    const paths = vscodeFiles(devToolInput(true))
      .map((file) => file.path)
      .sort()

    expect(paths).toEqual([...VSCODE_FILES, '.vscode/launch.json'].sort())
  })

  it('refreshes only the tasks file and keeps the rest project-owned', () => {
    const managed = vscodeFiles(devToolInput(true))
      .filter((file) => file.managed)
      .map((file) => file.path)

    expect(managed).toEqual(['.vscode/tasks.json'])
  })

  it('does not validate default_pipeline.json as a complete pipeline node map', () => {
    // default_pipeline.json holds partial algorithm/action defaults, so it legitimately omits
    // required node fields (for example NeuralNetworkDetect.model). Its validation is skipped
    // by tools/validate-schema.mjs too; applying pipeline.schema.json in the editor would report
    // false missing-property warnings.
    for (const includeAgent of [false, true]) {
      const settingsFile = vscodeFiles(devToolInput(includeAgent)).find((file) => file.path === '.vscode/settings.json')
      const settings = JSON.parse(String(settingsFile?.content)) as {
        'json.schemas': Array<{ fileMatch?: string[]; url?: string }>
      }
      const pipelineSchema = settings['json.schemas'].find(
        (schema) => schema.url === './tools/schema/pipeline.schema.json',
      )

      expect(pipelineSchema?.fileMatch).toEqual([
        '/resource/*/pipeline/*.json',
        '/resource/*/pipeline/**/*.json',
      ])
      expect(settings['json.schemas'].flatMap((schema) => schema.fileMatch ?? [])).not.toContain(
        '/resource/*/default_pipeline.json',
      )
    }
  })
})

describe('workflow templates', () => {
  it.each([
    [
      false,
      false,
    ],
    [
      true,
      false,
    ],
    [
      false,
      true,
    ],
    [
      true,
      true,
    ],
  ])('emits a formatted release workflow with git-cliff=%s and android=%s', async (includeGitCliff, includeAndroid) => {
    const file = releaseWorkflowFile({
      slug: 'maaxxxx',
      displayName: 'MaaXXXX',
      includeGitCliff,
      includeAndroid,
    })
    expect(typeof file.content).toBe('string')
    await expect(
      check(file.content.toString(), {
        parser: 'yaml',
        trailingComma: 'none',
        tabWidth: 2,
        printWidth: 100,
      }),
    ).resolves.toBe(true)
  })

  it('emits a formatted package-smoke workflow covering every release target', async () => {
    const file = githubFiles(devToolInput(true)).find((entry) => entry.path === '.github/workflows/package-smoke.yml')

    expect(file?.managed).toBe(true)
    const content = String(file?.content ?? '')
    // The placeholders must be fully rendered, and the matrix must mirror release.yml.
    expect(content.replaceAll('${{', '')).not.toContain('{{')
    expect(content.match(/- os: /g) ?? []).toHaveLength(6)
    for (const runner of [
      'windows-latest',
      'windows-11-arm',
      'ubuntu-latest',
      'ubuntu-24.04-arm',
      'macos-15-intel',
      'macos-latest',
    ]) {
      expect(content).toContain(`- os: ${runner}`)
    }
    await expect(
      check(content, {
        parser: 'yaml',
        trailingComma: 'none',
        tabWidth: 2,
        printWidth: 100,
      }),
    ).resolves.toBe(true)
  })

  it('leaves no MXU package expectation unguarded on linux-arm64', () => {
    const file = githubFiles(devToolInput(true)).find((entry) => entry.path === '.github/workflows/package-smoke.yml')
    const expectations = String(file?.content ?? '')
      .split('\n')
      .filter((line) => line.includes("'package-mxu'"))

    // MXU publishes no linux-arm64 runtime: tools/sync-runtime.mjs skips that target and
    // tools/build-release.mjs then produces no package-mxu. Both verification branches (Windows
    // and bash) must therefore guard the expectation, or package-smoke stays red on
    // ubuntu-24.04-arm for every project that enables MXU.
    expect(expectations).toHaveLength(2)
    for (const line of expectations) {
      expect(line).toContain('linux-arm64')
    }
  })

  it('ships the macOS MXU package as a signed dmg', () => {
    const file = releaseWorkflowFile({
      slug: 'maaxxxx',
      displayName: 'MaaXXXX',
      includeGitCliff: false,
    })
    const content = file.content.toString()

    expect(content).toContain('node tools/macos-app-bundle.mjs')
    expect(content).toContain('--app "dist/MaaXXXX.app"')
    expect(content).toContain(
      'MaaXXXX-${{ matrix.artifact_os }}-${{ matrix.arch }}-${GITHUB_REF_NAME}-${gui_upper}.$ext',
    )
    expect(content).toContain('--dmg "dist/$archive"')
    expect(content).toContain('release-assets/*.dmg')
    // The dmg overrides only macOS+MXU: the archive name keeps the GUI suffix either way.
    expect(content).toContain('"$gui_upper" == "MXU"')
    // The asset assertion must know the macOS MXU asset is a dmg, not the matrix ext.
    expect(content).toContain('ext="dmg"')
    expect(content.replaceAll('${{', '')).not.toContain('{{')
  })

  it('treats generated-project pnpm audit as a warning in check and release', async () => {
    const check = String(
      githubFiles(devToolInput(true)).find((entry) => entry.path === '.github/workflows/check.yml')?.content ?? '',
    )
    const release = releaseWorkflowFile({
      slug: 'maaxxxx',
      displayName: 'MaaXXXX',
      includeGitCliff: false,
    }).content.toString()

    for (const workflow of [
      check,
      release,
    ]) {
      // Transitive advisories on maa-tools often have no installable patch; the step still runs.
      expect(workflow).toContain('pnpm audit --audit-level high\n        continue-on-error: true')
      expect(workflow.match(/continue-on-error: true/g)).toEqual([
        'continue-on-error: true',
      ])
    }

    const documents = await Promise.all([
      readFile(join(repoRoot, 'docs/commands.md'), 'utf8'),
      readFile(join(repoRoot, 'docs/commands.en.md'), 'utf8'),
      readFile(join(repoRoot, 'skills/create-maa-project/references/commands.md'), 'utf8'),
    ])
    for (const document of documents) {
      expect(document).toContain('continue-on-error')
      expect(document).toContain('pnpm audit --audit-level high')
    }
  })

  it('writes exactly the documented github file set', () => {
    const files = githubFiles(devToolInput(true))
    const paths = files.map((file) => file.path).sort()

    expect(paths).toEqual(GITHUB_FILES)
    // docs/commands.md states the count.
    expect(paths).toHaveLength(7)
    expect(files.every((file) => file.managed)).toBe(true)
  })

  it('documents the github file set in commands.md and the skill reference', async () => {
    const documents = await Promise.all([
      readFile(join(repoRoot, 'docs/commands.md'), 'utf8'),
      readFile(join(repoRoot, 'docs/commands.en.md'), 'utf8'),
      readFile(join(repoRoot, 'skills/create-maa-project/references/commands.md'), 'utf8'),
    ])
    for (const path of GITHUB_FILES) {
      for (const document of documents) {
        expect(document, path).toContain(`\`${path}\``)
      }
    }
  })

  it('documents reserved project slugs in commands.md and the skill reference', async () => {
    const documents = await Promise.all([
      readFile(join(repoRoot, 'docs/commands.md'), 'utf8'),
      readFile(join(repoRoot, 'docs/commands.en.md'), 'utf8'),
      readFile(join(repoRoot, 'skills/create-maa-project/references/commands.md'), 'utf8'),
    ])
    for (const document of documents) {
      expect(document).toContain('`--slug`')
      expect(document).toContain('`mxu`')
      expect(document).toContain('`--add github`')
    }
  })

  it('covers the bundle in package smoke and writes the helper scripts', () => {
    const files = githubFiles(devToolInput(true))
    const paths = files.map((file) => file.path)

    expect(paths).toContain('tools/macos-app-bundle.mjs')
    expect(paths).toContain('tools/ci/smoke-macos-app.sh')
    for (const file of files) {
      if (Buffer.isBuffer(file.content)) continue
      // `${{ ... }}` is GitHub's own expression syntax and must survive rendering.
      expect(file.content.replaceAll('${{', ''), file.path).not.toContain('{{')
    }
    const smoke = String(files.find((file) => file.path === '.github/workflows/package-smoke.yml')?.content ?? '')
    expect(smoke).toContain('bash tools/ci/smoke-macos-app.sh "dist/Maa-Example.app"')
    expect(smoke).toContain('loaded interface for project')
    expect(smoke).toContain('CFBundleIconFile')
    expect(smoke).toContain('maa-example.icns')
    const bundler = String(files.find((file) => file.path === 'tools/macos-app-bundle.mjs')?.content ?? '')
    expect(bundler).toContain('executable: "maa-example"')
    expect(bundler).toContain('"com.maa-example.app"')
    expect(bundler).toContain('displayName: "Maa-Example"')
    const script = String(files.find((file) => file.path === 'tools/ci/smoke-macos-app.sh')?.content ?? '')
    expect(script).toContain('PI_USER_DATA_DIR')
    expect(script).toContain('Maa-Example.app')
    expect(script).toContain('AgentServer started.')
    expect(script).toContain('linked_asset')
    expect(script).toContain('[ -d "$scratch/user-data/$linked_asset" ]')
    expect(script).not.toContain('[ -L "$scratch/user-data/$linked_asset" ]')
    expect(bundler).toContain('verbatimSymlinks: true')
  })

  it('pins and verifies git-cliff while generating cumulative release notes', () => {
    const file = releaseWorkflowFile({
      slug: 'maaxxxx',
      displayName: 'MaaXXXX',
      includeGitCliff: true,
    })
    const content = file.content.toString()

    expect(content).toContain('version="2.13.1"')
    expect(content).toContain(
      'expected_sha512="e716cce3a07dda41b1e370d6afbd7a59eb3d4739509fb7856aeec8da2be28c0396584e29e106141c1a1c535c1827dbc1f60417524f5cfb1da9e11f700bd00f30"',
    )
    expect(content).toContain('sha512sum --check --strict')
    expect(content).not.toContain('curl -fsSL "$download_url/$checksum"')
    expect(content).toContain("--exclude '*-*' HEAD^")
    expect(content).toContain('"$previous_stable_tag..HEAD"')
    expect(content).not.toContain('--latest')
    // Notes must not be what fails a release: the first run keeps pull request and contributor
    // data, and the offline retry still writes them when that data is unreachable.
    expect(content).toContain('--offline "$previous_stable_tag..HEAD"')
    expect(content).toContain('::warning::GitHub metadata is unavailable')
  })
})

describe('android templates', () => {
  const ANDROID_FILES = [
    '.github/workflows/android-build.yml',
    '.github/workflows/android.yml',
    'Android/README.md',
    'Android/profile.yaml',
    'tools/android-packaging.mjs',
  ]

  it('writes exactly the documented file set for a pipeline project', () => {
    const paths = androidFiles({ slug: 'maa-example', displayName: 'Maa Example', includeAgent: false })
      .map((file) => file.path)
      .sort()

    expect(paths).toEqual(ANDROID_FILES)
    expect(paths).toHaveLength(5)
  })

  it('keeps the recipe and its README project-owned and the tooling refreshable', () => {
    const files = androidFiles({ slug: 'maa-example', displayName: 'Maa Example', includeAgent: false })
    const byMode = (managed: boolean): string[] =>
      files
        .filter((file) => file.managed === managed)
        .map((file) => file.path)
        .sort()

    // The recipe is hand-maintained from the first build on; MaaFwApp owns its schema. The resolver
    // and the workflows follow the CLI so a probe rule or a toolchain pin can be shipped.
    expect(byMode(false)).toEqual([
      'Android/README.md',
      'Android/profile.yaml',
    ])
    expect(byMode(true)).toEqual([
      '.github/workflows/android-build.yml',
      '.github/workflows/android.yml',
      'tools/android-packaging.mjs',
    ])
  })

  it('renders the recipe variant the project shape needs', () => {
    const recipe = (includeAgent: boolean): string =>
      String(
        androidFiles({ slug: 'maa-example', displayName: 'Maa Example', includeAgent }).find(
          (file) => file.path === 'Android/profile.yaml',
        )?.content ?? '',
      )
    const pipeline = recipe(false)
    const agent = recipe(true)

    expect(pipeline).not.toContain('{{')
    expect(agent).not.toContain('{{')
    expect(pipeline).toMatch(/^assets: \.\.$/m)
    expect(pipeline).not.toMatch(/^agent:$/m)
    expect(agent).toMatch(/^agent:$/m)
    expect(agent).toContain('sourceDir: agent-dist')
    // A recipe that lists `include` replaces the built-in whitelist, so the payload must be there.
    expect(agent).toContain('  - agent/**')
    // The application id is a lowercase package segment appended to com.aliothmoon.maafw, so a
    // kebab-case project id cannot be copied verbatim.
    for (const recipe of [
      pipeline,
      agent,
    ]) {
      expect(recipe).toMatch(/^ {2}id: maa_example$/m)
      expect(recipe).toMatch(/^ {2}label: Maa Example$/m)
    }
  })

  it('derives an application id the shell accepts, whatever the project id looks like', () => {
    const recipeId = (slug: string): string =>
      String(
        androidFiles({ slug, displayName: 'x', includeAgent: false }).find(
          (file) => file.path === 'Android/profile.yaml',
        )?.content ?? '',
      )

    expect(androidAppId('m9a')).toBe('m9a')
    expect(androidAppId('maa-helper')).toBe('maa_helper')
    expect(androidAppId('maa--helper')).toBe('maa_helper')
    expect(androidAppId('9a')).toBe('p9a')
    for (const slug of [
      'm9a',
      'maa-helper',
      '9a',
      'proj.2',
    ]) {
      const appId = /^ {2}id: (\S+)$/m.exec(recipeId(slug))?.[1] ?? ''
      expect(isValidAndroidAppId(appId), `${slug} → ${appId}`).toBe(true)
    }
  })

  it('renders both workflows with no placeholder left behind', () => {
    const files = androidFiles({ slug: 'maa-example', displayName: 'Maa Example', includeAgent: false })
    for (const path of [
      '.github/workflows/android.yml',
      '.github/workflows/android-build.yml',
    ]) {
      const content = String(files.find((file) => file.path === path)?.content ?? '')
      // `${{ ... }}` is GitHub's own expression syntax and must survive rendering.
      expect(content.replaceAll('${{', ''), path).not.toContain('{{')
    }
    const entry = String(files.find((file) => file.path === '.github/workflows/android.yml')?.content ?? '')
    const build = String(files.find((file) => file.path === '.github/workflows/android-build.yml')?.content ?? '')
    expect(entry).toContain('- "Android/**"')
    expect(entry).toContain('uses: ./.github/workflows/android-build.yml')
    expect(build).toContain('Android/MaaFwApp')
    expect(build).toContain(`node-version: ${SUPPORTED_NODE_MAJOR}`)
    expect(build).toContain('run: node tools/android-packaging.mjs')
    expect(build).toContain('uv export --frozen')
    expect(build).toContain('GITHUB_REF_TYPE')
    expect(build).toContain('unzip -Z1')
  })

  it('renders every android file without a leftover placeholder', () => {
    for (const includeAgent of [
      false,
      true,
    ]) {
      for (const file of androidFiles({ slug: 'maa-example', displayName: 'Maa Example', includeAgent })) {
        if (Buffer.isBuffer(file.content)) continue
        expect(file.content.replaceAll('${{', ''), file.path).not.toContain('{{')
      }
    }
  })

  it('emits workflows and recipes a YAML parser accepts', async () => {
    for (const includeAgent of [
      false,
      true,
    ]) {
      for (const file of androidFiles({ slug: 'maa-example', displayName: 'Maa Example', includeAgent })) {
        if (!file.path.endsWith('.yml') && !file.path.endsWith('.yaml')) continue
        await expect(
          check(String(file.content), {
            parser: 'yaml',
            trailingComma: 'none',
            tabWidth: 2,
            printWidth: 100,
          }),
          file.path,
        ).resolves.toBe(true)
      }
    }
  })
})

describe('agent runtime data directory', () => {
  const agentFile = (path: string): string =>
    String(
      agentFiles({
        slug: 'maa-example',
        version: '0.1.0',
        displayName: 'Maa Example',
      }).find((file) => file.path === path)?.content ?? '',
    )

  it('defaults the work root to the client data directory when one is provided', () => {
    // Inside a signed macOS .app the project root is read-only, so config/debug must follow
    // the writable directory the client hands over through PI_USER_DATA_DIR.
    const runtimePaths = agentFile('agent/utils/runtime_paths.py')
    expect(runtimePaths).toContain('ENV_USER_DATA_DIR = "PI_USER_DATA_DIR"')
    expect(runtimePaths).toContain('def default_work_root()')
    expect(runtimePaths).toContain('os.environ.get(ENV_USER_DATA_DIR')
    expect(runtimePaths).toContain('Path(value).expanduser().resolve()')
    expect(runtimePaths).toContain('Path.cwd()')

    const main = agentFile('agent/main.py')
    expect(main).toContain('os.path.abspath(os.path.expanduser(user_data_dir))')
    expect(main).toContain('os.environ["PI_USER_DATA_DIR"] = user_data_dir')

    const logger = agentFile('agent/utils/logger.py')
    expect(logger).toContain('def setup_logger(log_dir: str | None = None')
    expect(logger).toContain('default_work_root() / "debug" / "custom"')
    expect(logger).toContain('_WRAPPER_FRAMES = 2')
    expect(logger).toContain('self._wrapped.log(level, msg, *args, **kwargs)')
    expect(logger).toContain('def _enrich_file_template(')
    expect(logger).toContain('{time:YYYY-MM-DD HH:mm:ss.SSSZ}')
    expect(logger).toContain('{message}{extra[template]}')

    expect(agentFile('pyproject.toml')).toContain('"loguru>=0.8.0"')
    expect(agentFile('requirements.in')).toContain('loguru>=0.8.0')

    for (const path of [
      'agent/agent_runtime.py',
      'agent/custom/action/general.py',
      'agent/custom/reco/general.py',
    ]) {
      const source = agentFile(path)
      expect(source, path).toContain('from utils.logger import logger')
      expect(source, path).not.toContain('from utils import logger')
    }

    const runtime = agentFile('agent/agent_runtime.py')
    expect(runtime).toContain('"PI_USER_DATA_DIR"')
    expect(runtime).toContain('work_root = default_work_root()')
    expect(runtime).toContain('configure_runtime_paths(project_root=project_root_dir, work_root=work_root)')
    expect(runtime).toContain('Tasker.set_log_dir(str(get_runtime_paths().debug_dir))')
    expect(runtime).not.toContain('debug_dir / "agent"')
    expect(runtime).not.toContain('work_root=os.getcwd()')
    expect(runtime).not.toContain('set_log_dir("./debug")')
  })
})

describe('agent pyproject ruff scope', () => {
  const pyproject = (includeAndroid: boolean): string =>
    String(
      agentFiles({
        slug: 'maa-example',
        version: '0.1.0',
        displayName: 'Maa Example',
        includeAndroid,
      }).find((file) => file.path === 'pyproject.toml')?.content ?? '',
    )

  /** A project-owned pyproject.toml whose `[tool.ruff]` table already has `extend-exclude`. */
  const ruffConfig = (extendExclude: string): string =>
    [
      '[project]',
      'name = "probe"',
      '',
      '[tool.ruff]',
      'line-length = 120',
      extendExclude,
      '',
      '[tool.pyright]',
      'include = ["agent"]',
      '',
    ].join('\n')

  const extendExcludeKeyCount = (content: string): number =>
    content.split('\n').filter((line) => /^\s*extend-exclude\s*=/u.test(line)).length

  it('excludes the vendored shell from ruff when the project has one', () => {
    const content = pyproject(true)

    expect(content).toContain('extend-exclude = ["Android/MaaFwApp"]')
    // `release.yml` checks out submodules, so an unscoped `ruff check .` reads the shell's own
    // scripts and fails on them (UP009). The line has to land inside [tool.ruff]: a stray line above
    // the header would silently become nobody's setting, and one below would become a pyright key.
    expect(content.indexOf('extend-exclude')).toBeGreaterThan(content.indexOf('[tool.ruff]'))
    expect(content.indexOf('extend-exclude')).toBeLessThan(content.indexOf('[tool.pyright]'))
  })

  it('keeps a project without the shell byte-identical', () => {
    const withoutShell = pyproject(false)

    expect(withoutShell).not.toContain('extend-exclude')
    expect(pyproject(true).replace(/^# Android\/MaaFwApp.*\n^extend-exclude.*\n/mu, '')).toBe(withoutShell)
  })

  it('inserts the same lines into a pyproject.toml the project already owns', () => {
    const current = pyproject(false)
    const patched = withAndroidRuffExclude(current)

    expect(patched).toContain('extend-exclude = ["Android/MaaFwApp"]')
    expect(patched.indexOf('extend-exclude')).toBeLessThan(patched.indexOf('[tool.pyright]'))
    // `--add android` and `--add agent` both run more than once on the same project.
    expect(withAndroidRuffExclude(patched)).toBe(patched)
    expect(withAndroidRuffExclude(current, false)).toBe(current)
    // A file without a [tool.ruff] table has nothing to extend, and inventing one would add settings
    // the project never asked for.
    expect(withAndroidRuffExclude('[project]\nname = "x"\n')).toBe('[project]\nname = "x"\n')
  })

  it('merges the shell into an extend-exclude the project already owns', () => {
    const patched = withAndroidRuffExclude(ruffConfig('extend-exclude = ["scripts"]'))

    expect(patched).toContain('extend-exclude = ["scripts", "Android/MaaFwApp"]')
    expect(extendExcludeKeyCount(patched)).toBe(1)
    expect(withAndroidRuffExclude(patched)).toBe(patched)
  })

  it('merges into an empty or multi-line extend-exclude without touching the project entries', () => {
    const empty = withAndroidRuffExclude(ruffConfig('extend-exclude = []'))
    expect(empty).toContain('extend-exclude = ["Android/MaaFwApp"]')

    const multiLine = withAndroidRuffExclude(ruffConfig('extend-exclude = [\n    "scripts",\n    "vendor",\n]'))
    expect(multiLine).toContain('extend-exclude = [\n    "scripts",\n    "vendor",\n    "Android/MaaFwApp",\n]')
    expect(extendExcludeKeyCount(multiLine)).toBe(1)
    expect(withAndroidRuffExclude(multiLine)).toBe(multiLine)
  })

  it('repairs a pyproject.toml that stacked the shell-only key on the project list', () => {
    const stacked = ruffConfig(
      `extend-exclude = ["scripts"]\n${ANDROID_RUFF_EXCLUDE_COMMENT}\n${ANDROID_RUFF_EXCLUDE_LINE}`,
    )

    const repaired = withAndroidRuffExclude(stacked)

    expect(extendExcludeKeyCount(repaired)).toBe(1)
    expect(repaired).toContain('"scripts"')
    expect(repaired).toContain('"Android/MaaFwApp"')
  })

  it('leaves a list that already excludes the shell alone', () => {
    expect(withAndroidRuffExclude(ruffConfig('extend-exclude = ["Android/MaaFwApp", "scripts"]'))).toBe(
      ruffConfig('extend-exclude = ["Android/MaaFwApp", "scripts"]'),
    )
    expect(withAndroidRuffExclude(ruffConfig('extend-exclude = ["Android/MaaFwApp/"]'))).toBe(
      ruffConfig('extend-exclude = ["Android/MaaFwApp/"]'),
    )
  })
})

describe('android packaging hook in the generated release workflow', () => {
  it('renders the release workflow unchanged when the add-on is off', () => {
    const content = releaseWorkflowFile({
      slug: 'maaxxxx',
      displayName: 'MaaXXXX',
      includeGitCliff: false,
      includeAndroid: false,
    }).content.toString()

    expect(content).toContain('needs: package')
    expect(content).not.toContain('needs: [package, android]')
    expect(content).not.toContain('*.apk')
    expect(content).not.toContain('android-build.yml')
  })

  it('waits for the android job and publishes the APKs when it is on', () => {
    const content = releaseWorkflowFile({
      slug: 'maaxxxx',
      displayName: 'MaaXXXX',
      includeGitCliff: false,
      includeAndroid: true,
    }).content.toString()

    expect(content).toContain('needs: [package, android]')
    expect(content).toContain('release-assets/*.apk')
    expect(content).toContain('uses: ./.github/workflows/android-build.yml')
    // Desktop packages and the APK build in parallel; only the release job waits for both.
    // The tag gate still matters: `release.yml` also runs on workflow_dispatch, where nothing
    // publishes an APK.
    expect(content).toMatch(
      /android:\n {4}name: Build Android APK\n {4}if: startsWith\(github\.ref, 'refs\/tags\/'\)\n {4}uses:/,
    )
    expect(content).not.toMatch(/android:\n {4}name: Build Android APK\n {4}if: .*\n {4}needs: package/)
  })

  it('lists android before git-cliff so the generated needs stays stable', () => {
    const content = releaseWorkflowFile({
      slug: 'maaxxxx',
      displayName: 'MaaXXXX',
      includeGitCliff: true,
      includeAndroid: true,
    }).content.toString()

    expect(content).toContain('needs: [package, android, git_cliff]')
  })
})

describe('generated release tooling', () => {
  it('renders the Python runtime versions from the CLI constants', async () => {
    const rendered = githubFiles(devToolInput(true)).find((entry) => entry.path === 'tools/sync-runtime.mjs')
    const content = String(rendered?.content ?? '')

    expect(content).toContain(`const PYTHON_EMBED_VERSION = "${PYTHON_EMBED_VERSION}";`)
    expect(content).toContain(`const PYTHON_STANDALONE_MINOR = "${PYTHON_STANDALONE_MINOR}";`)
    expect(content).not.toContain('{{')

    // The template itself must stay placeholder-driven: a copied literal would let the CLI's
    // `--update python-runtime` and this project-side script download different interpreters.
    const source = await readFile(join(repoRoot, 'templates/addons/github/tools/sync-runtime.mjs'), 'utf8')
    expect(source).toContain('const PYTHON_EMBED_VERSION = "{{pythonEmbedVersion}}";')
    expect(source).toContain('const PYTHON_STANDALONE_MINOR = "{{pythonStandaloneMinor}}";')
  })
})
