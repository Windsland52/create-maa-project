import { execFile } from 'node:child_process'
import { link, mkdir, mkdtemp as fsMkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { crc32, gzipSync, gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createProject,
  addAgent,
  addCommunity,
  addDependabot,
  addDevTools,
  addGitCliff,
  addGithub,
  addResourcePack,
  addVscode,
  assertCanCreateTarget,
  type GitRunner,
} from '../src/scaffold.js'
import { syncProject } from '../src/sync.js'
import { recordUpdateRequests } from '../src/update.js'
import {
  cleanCache,
  readProjectConfig,
  restoreBackup,
  withProjectWriteLock,
  writeGeneratedFiles,
} from '../src/project.js'
import { runDoctor } from '../src/doctor.js'
import { applyIncrementalAddons } from '../src/incremental-addons.js'
import { SCAFFOLD_CONTROLLER_KINDS } from '../src/controllers.js'
import type { CliOptions } from '../src/types.js'
import {
  PYTHON_EMBED_VERSION,
  downloadManifestAssets,
  downloadProjectManifestAssets,
  downloadUrl,
  extractProjectArchiveAssets,
  resolveProductAssetManifestFromGithubRelease,
  resolveProductReleaseTag,
  type DownloadProgress,
} from '../src/assets.js'
import { sha256 } from '../src/utils.js'
import { TEMPLATE_DEV_DEPENDENCIES } from '../src/template-deps.js'

const cwdStack: string[] = []
const tempRoots: string[] = []
const execFileAsync = promisify(execFile)
const repoNodeModules = join(dirname(dirname(fileURLToPath(import.meta.url))), 'node_modules')

function runSchemaValidator(projectRoot: string) {
  return execFileAsync(
    process.execPath,
    [
      'tools/validate-schema.mjs',
    ],
    {
      cwd: projectRoot,
      env: { ...process.env, NODE_PATH: repoNodeModules },
    },
  )
}
const EXPECTED_RELEASE_TARGETS = [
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

beforeEach(() => {
  cwdStack.push(process.cwd())
})

afterEach(async () => {
  vi.restoreAllMocks()
  const cwd = cwdStack.pop()
  if (cwd) process.chdir(cwd)
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function mkdtemp(prefix: string): Promise<string> {
  const root = await fsMkdtemp(prefix)
  tempRoots.push(root)
  return root
}

describe('scaffold', () => {
  it('creates minimal project without repository add-ons', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const result = await createProject(minimalOptions({ name: 'maa-minimal' }))
    const projectRoot = join(root, 'maa-minimal')

    expect(result.config.features).toMatchObject({
      ci: { enabled: false },
      release: { enabled: false },
      vscode: { enabled: false },
      quality: { enabled: false },
    })
    expect(result.config.runtime.mfa.enabled).toBe(false)
    expect(result.config.addons).toEqual({})
    expect(result.written).toEqual(
      expect.arrayContaining([
        'interface.json',
        'tasks/tutorial.json',
        'resource/base/default_pipeline.json',
        'resource/base/pipeline/Tutorial/Tutorial.json',
        'maatools.config.mts',
        'maa-project.json',
      ]),
    )
    expect(result.written).not.toContain('package.json')
    expect(result.written).not.toContain('.vscode/settings.json')
    expect(result.written).not.toContain('.github/workflows/check.yml')
    expect(result.written).not.toContain('tools/check-project.mjs')
    expect(result.written).not.toContain('tools/schema/interface.schema.json')
    expect(await pathExists(join(projectRoot, 'package.json'))).toBe(false)
    expect(await pathExists(join(projectRoot, '.vscode/settings.json'))).toBe(false)
    const maatoolsConfig = await readFile(join(projectRoot, 'maatools.config.mts'), 'utf8')
    expect(maatoolsConfig).not.toContain('defineConfig')
    expect(maatoolsConfig).toContain("maaVersion: 'latest'")
    expect(maatoolsConfig).toContain("interfacePath: 'interface.json'")
    expect(maatoolsConfig).toContain('check: {}')
    expect(await pathExists(join(projectRoot, '.github/workflows/check.yml'))).toBe(false)
    expect(await pathExists(join(projectRoot, 'tools/check-project.mjs'))).toBe(false)
    expect(await pathExists(join(projectRoot, 'tools/schema/interface.schema.json'))).toBe(false)
    const readme = await readFile(join(projectRoot, 'README.md'), 'utf8')
    expect(readme).toContain('如果根目录存在 `package.json`')
    expect(readme).toContain('create-maa-project --add dev-tools')
    expect(readme).toContain('如果存在 `.github/workflows/release.yml`')
    expect(readme).toContain('create-maa-project --add github')
    expect(await pathExists(join(projectRoot, 'maa-project.lock.json'))).toBe(false)
    expect(result.pending).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'ocr-model',
          command: 'create-maa-project --update ocr-models',
        }),
      ]),
    )
    expect(result.pending.some((item) => item.kind === 'node-deps')).toBe(false)
  })

  it('rejects unsupported v2 release channels', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-invalid-channel' }))
    const projectRoot = join(root, 'maa-invalid-channel')
    const configPath = join(projectRoot, 'maa-project.json')
    const config = (await readJson(configPath)) as Record<string, unknown> & { maafw: Record<string, unknown> }
    config.maafw.channel = 'preview'
    await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8')

    await expect(readProjectConfig(projectRoot)).rejects.toThrow('maafw.channel must be one of: stable, beta, alpha')
  })

  it('creates MIT license text when selected', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    await createProject(defaultOptions({ name: 'maa-mit-test', license: 'MIT' }))

    const license = await readFile(join(root, 'maa-mit-test', 'LICENSE'), 'utf8')
    expect(license).toContain('MIT License')
    expect(license).toContain(`Copyright (c) ${new Date().getFullYear()} maa-mit-test contributors`)
    expect(license).not.toContain('GNU AFFERO GENERAL PUBLIC LICENSE')
    expect(await readJson(join(root, 'maa-mit-test', 'package.json'))).toMatchObject({
      license: 'MIT',
    })
  })

  it('does not create a misleading empty license file when no license is selected', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    await createProject(defaultOptions({ name: 'maa-unlicensed-create', license: 'None' }))

    expect(await pathExists(join(root, 'maa-unlicensed-create', 'LICENSE'))).toBe(false)
    expect(await readJson(join(root, 'maa-unlicensed-create', 'maa-project.json'))).toMatchObject({
      license: { spdx: 'None' },
    })
    expect(await readJson(join(root, 'maa-unlicensed-create', 'package.json'))).toMatchObject({
      license: 'UNLICENSED',
    })
  })

  it('can install node dependencies during project creation and clear node pending', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const commands: Array<{ root: string; command: string; args: string[] }> = []
    const progress: string[] = []
    process.chdir(root)

    const result = await createProject(defaultOptions({ name: 'maa-create-install' }), {
      installNodeDeps: true,
      commandRunner: async (cwd, command, args) => {
        commands.push({ root: cwd, command, args })
        await writeFile(join(cwd, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n\n", 'utf8')
        await mkdir(join(cwd, 'node_modules/example'), { recursive: true })
        await writeFile(join(cwd, 'node_modules/example/package.json'), '{}\n', 'utf8')
      },
      onProgress: (message) => progress.push(message),
    })

    const projectRoot = join(root, 'maa-create-install')
    expect(commands).toEqual([
      {
        root: projectRoot,
        command: 'pnpm',
        args: [
          'install',
          '--ignore-scripts',
          '--ignore-pnpmfile',
          '--ignore-workspace',
          '--lockfile-dir',
          '.',
          '--modules-dir',
          'node_modules',
          '--virtual-store-dir',
          join(projectRoot, 'node_modules/.pnpm'),
        ],
      },
    ])
    expect(progress).toEqual([
      'Installing Node dependencies...',
      'Node dependencies installed.',
    ])
    expect(result.pending.some((item) => item.kind === 'node-deps')).toBe(false)
    expect(result.written).toContain('pnpm-lock.yaml')
    expect(await pathExists(join(projectRoot, 'pnpm-lock.yaml'))).toBe(true)
    expect(await pathExists(join(projectRoot, 'node_modules/example/package.json'))).toBe(true)
    expect((await runDoctor(projectRoot)).lines.join('\n')).not.toContain('create-maa-project --update node-deps')
    expect(result.backupId).toBeTruthy()
    await restoreBackup(projectRoot, result.backupId as string)
    expect(await pathExists(join(projectRoot, 'pnpm-lock.yaml'))).toBe(false)
    expect(await pathExists(join(projectRoot, 'node_modules'))).toBe(false)
    expect(await pathExists(join(projectRoot, 'maa-project.json'))).toBe(false)
  })

  it('keeps node dependency pending when creation install fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const progress: string[] = []
    process.chdir(root)

    const result = await createProject(defaultOptions({ name: 'maa-create-install-fail' }), {
      installNodeDeps: true,
      commandRunner: async (cwd) => {
        await writeFile(join(cwd, 'pnpm-lock.yaml'), 'partial lockfile', 'utf8')
        await mkdir(join(cwd, 'node_modules/partial'), { recursive: true })
        await writeFile(join(cwd, 'node_modules/partial/package.json'), '{}\n', 'utf8')
        throw new Error('offline registry')
      },
      onProgress: (message) => progress.push(message),
    })

    expect(progress).toEqual([
      'Installing Node dependencies...',
      'Node dependency install failed (offline registry); continuing with a pending action.',
    ])
    expect(result.pending).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'node-deps',
          reason: expect.stringContaining('offline registry'),
          command: 'create-maa-project --update node-deps',
        }),
      ]),
    )
    expect(await pathExists(join(result.root, 'pnpm-lock.yaml'))).toBe(false)
    expect(await pathExists(join(result.root, 'node_modules'))).toBe(false)
  })

  it('keeps OCR pending when creation download fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    const progress: string[] = []

    const result = await createProject(defaultOptions({ name: 'maa-create-ocr-fail' }), {
      downloadOcrModels: true,
      ocrSource: 'download',
      assetDownloader: async () => {
        throw new Error('offline OCR mirror')
      },
      onProgress: (message) => progress.push(message),
    })

    expect(progress).toEqual([
      'Downloading OCR models...',
      'OCR model download failed (offline OCR mirror); continuing with a pending action.',
    ])
    expect(result.pending).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'ocr-model',
          reason: expect.stringContaining('offline OCR mirror'),
          command: 'create-maa-project --update ocr-models',
        }),
      ]),
    )
  })

  it('rolls back project creation instead of swallowing OCR download cancellation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const controller = new AbortController()
    process.chdir(root)

    const creation = createProject(defaultOptions({ name: 'maa-create-ocr-cancel' }), {
      downloadOcrModels: true,
      ocrSource: 'download',
      signal: controller.signal,
      assetDownloader: async () => {
        controller.abort('OCR download cancelled')
        throw new Error('download transport stopped')
      },
    })

    await expect(creation).rejects.toMatchObject({ name: 'AbortError', message: 'OCR download cancelled' })
    expect(await pathExists(join(root, 'maa-create-ocr-cancel', 'maa-project.json'))).toBe(false)
  })

  it('retries transient default asset download failures', async () => {
    const content = Buffer.from('downloaded asset')
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    fetchMock.mockResolvedValueOnce(new Response(content))

    const assets = await downloadManifestAssets(
      {
        schemaVersion: 1,
        assets: [
          {
            path: 'asset.bin',
            url: 'https://example.test/asset.bin',
            sha256: sha256(content),
            size: content.byteLength,
          },
        ],
      },
      {
        allowedPaths: [
          'asset.bin',
        ],
      },
    )

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(assets).toEqual([
      expect.objectContaining({
        path: 'asset.bin',
        content,
      }),
    ])
  })

  it('aborts default asset downloads without retrying', async () => {
    const controller = new AbortController()
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    fetchMock.mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal
          if (!signal) throw new Error('Expected the download signal to reach fetch.')
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        }),
    )

    const download = downloadUrl('https://example.test/cancelled.bin', { signal: controller.signal })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    controller.abort('download cancelled')

    await expect(download).rejects.toMatchObject({ name: 'AbortError', message: 'download cancelled' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('rejects oversized downloads before or during response streaming', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    fetchMock.mockResolvedValueOnce(
      new Response(Buffer.from('large'), {
        headers: { 'content-length': '5' },
      }),
    )

    await expect(downloadUrl('https://example.test/declared-large.bin', { maxBytes: 4 })).rejects.toThrow(
      'Download exceeds the 4-byte limit (received at least 5 bytes)',
    )

    fetchMock.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(Uint8Array.from([1, 2]))
            controller.enqueue(Uint8Array.from([3, 4, 5]))
            controller.close()
          },
        }),
      ),
    )

    await expect(downloadUrl('https://example.test/streamed-large.bin', { maxBytes: 4 })).rejects.toThrow(
      'Download exceeds the 4-byte limit (received at least 5 bytes)',
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not impose an archive expansion byte limit', () => {
    const asset = (format: 'zip' | 'tar.gz', archive: Buffer) => ({
      path: `plugins/win-x64/runtime.${format === 'zip' ? 'zip' : 'tar.gz'}`,
      url: 'https://example.test/runtime',
      sha256: sha256(archive),
      size: archive.byteLength,
      extract: {
        product: 'MFAAvalonia' as const,
        platform: 'win-x64',
        format,
      },
    })

    try {
      vi.stubEnv('CREATE_MAA_PROJECT_MAX_EXTRACTED_BYTES', '4')
      const entries = [{ path: 'MFAAvalonia.exe', content: Buffer.from('large'), mode: 0o755 }]
      const zip = createZipArchive(entries)
      expect(() => extractProjectArchiveAssets(zip, asset('zip', zip))).not.toThrow()

      const tarGzip = createTarGzArchive(entries)
      expect(() => extractProjectArchiveAssets(tarGzip, asset('tar.gz', tarGzip))).not.toThrow()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('limits archive entry count', () => {
    const asset = (format: 'zip' | 'tar.gz', archive: Buffer) => ({
      path: `plugins/win-x64/runtime.${format === 'zip' ? 'zip' : 'tar.gz'}`,
      url: 'https://example.test/runtime',
      sha256: sha256(archive),
      size: archive.byteLength,
      extract: {
        product: 'MFAAvalonia' as const,
        platform: 'win-x64',
        format,
      },
    })

    try {
      vi.stubEnv('CREATE_MAA_PROJECT_MAX_ARCHIVE_ENTRIES', '1')
      const entries = [
        { path: 'first', content: Buffer.from('1'), mode: 0o755 },
        { path: 'second', content: Buffer.from('2'), mode: 0o755 },
      ]
      const zip = createZipArchive(entries)
      expect(() => extractProjectArchiveAssets(zip, asset('zip', zip))).toThrow(
        'Archive extraction exceeds the 1-entry limit.',
      )

      const tarGzip = createTarGzArchive(entries)
      expect(() => extractProjectArchiveAssets(tarGzip, asset('tar.gz', tarGzip))).toThrow(
        'Archive extraction exceeds the 1-entry limit.',
      )
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('rejects ZIP CRC and TAR header checksum corruption', () => {
    const archiveAsset = (format: 'zip' | 'tar.gz', archive: Buffer) => ({
      path: `plugins/win-x64/runtime.${format === 'zip' ? 'zip' : 'tar.gz'}`,
      url: 'https://example.test/runtime',
      sha256: sha256(archive),
      size: archive.byteLength,
      extract: { product: 'MFAAvalonia' as const, platform: 'win-x64', format },
    })

    const zip = createZipArchive([{ path: 'MFAAvalonia.exe', content: Buffer.from('runtime') }])
    const corruptZip = Buffer.from(zip)
    const zipContentOffset = 30 + Buffer.byteLength('MFAAvalonia.exe')
    corruptZip.writeUInt8(corruptZip.readUInt8(zipContentOffset) ^ 0xff, zipContentOffset)
    expect(() => extractProjectArchiveAssets(corruptZip, archiveAsset('zip', corruptZip))).toThrow(
      'ZIP entry CRC32 mismatch',
    )

    const tarGzip = createTarGzArchive([{ path: 'MFAAvalonia', content: Buffer.from('runtime'), mode: 0o755 }])
    const corruptTar = gunzipSync(tarGzip)
    corruptTar.writeUInt8(corruptTar.readUInt8(0) ^ 0x01, 0)
    const corruptTarGzip = gzipSync(corruptTar)
    expect(() => extractProjectArchiveAssets(corruptTarGzip, archiveAsset('tar.gz', corruptTarGzip))).toThrow(
      'Invalid TAR header checksum',
    )
  })

  it('does not install node dependencies during creation when downloads are skipped', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const commands: string[] = []
    process.chdir(root)

    const result = await createProject(defaultOptions({ name: 'maa-create-skip-install', skipDownload: true }), {
      installNodeDeps: true,
      commandRunner: async (_cwd, command) => {
        commands.push(command)
      },
    })

    expect(commands).toEqual([])
    expect(result.pending).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'node-deps',
        }),
      ]),
    )
  })

  it('adds agent incrementally', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-agent-test', add: ['dev-tools', 'github', 'vscode'] }))
    process.chdir(join(root, 'maa-agent-test'))
    await addDependabot(
      defaultOptions({
        add: [
          'dependabot',
        ],
      }),
    )

    const result = await addAgent(
      defaultOptions({
        add: [
          'agent',
        ],
      }),
    )

    expect(result.written).toContain('pyproject.toml')
    expect(result.written).toEqual(
      expect.arrayContaining([
        'agent/agent_runtime.py',
        'agent/maafw_paths.py',
        'agent/custom/action/general.py',
        'agent/custom/reco/general.py',
        'agent/custom/sink/__init__.py',
        'agent/utils/pienv.py',
        'agent/utils/params.py',
        'agent/utils/runtime_paths.py',
        'agent/utils/maa_types.py',
        '.vscode/launch.json',
        '.github/dependabot.yml',
      ]),
    )
    expect(result.written).not.toContain('config/pip_config.json')
    expect(result.config.python).toMatchObject({
      recommendedPython: '3.13',
    })
    expect(result.pending).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'python-deps',
          command: 'create-maa-project --update python-deps',
        }),
      ]),
    )
    expect(result.pending.some((item) => item.kind === 'python-runtime')).toBe(false)
    const pyproject = await readFile(join(root, 'maa-agent-test', 'pyproject.toml'), 'utf8')
    expect(pyproject).toContain('name = "maa-agent-test"\nversion = "0.1.0"')
    expect(pyproject).toContain('[tool.hatch.build.targets.wheel]\npackages = ["agent"]')
    expect(pyproject).toContain('[tool.ruff]')
    // No android add-on, so there is no vendored shell to keep ruff out of.
    expect(pyproject).not.toContain('extend-exclude')
    expect(pyproject).toContain('[tool.pyright]')
    expect(pyproject).toContain('extraPaths = ["agent"]')
    expect(pyproject).toContain('typeCheckingMode = "strict"')
    expect(pyproject).toContain('reportAttributeAccessIssue = "none"')
    expect(await pathExists(join(root, 'maa-agent-test', 'ruff.toml'))).toBe(false)
    expect(await pathExists(join(root, 'maa-agent-test', 'pyrightconfig.json'))).toBe(false)
    const main = await readFile(join(root, 'maa-agent-test', 'agent/main.py'), 'utf8')
    const agentRuntime = await readFile(join(root, 'maa-agent-test', 'agent/agent_runtime.py'), 'utf8')
    const custom = await readFile(join(root, 'maa-agent-test', 'agent/custom/__init__.py'), 'utf8')
    const action = await readFile(join(root, 'maa-agent-test', 'agent/custom/action/general.py'), 'utf8')
    const reco = await readFile(join(root, 'maa-agent-test', 'agent/custom/reco/general.py'), 'utf8')
    const pienv = await readFile(join(root, 'maa-agent-test', 'agent/utils/pienv.py'), 'utf8')
    const params = await readFile(join(root, 'maa-agent-test', 'agent/utils/params.py'), 'utf8')
    const utilsInit = await readFile(join(root, 'maa-agent-test', 'agent/utils/__init__.py'), 'utf8')
    const gitignore = await readFile(join(root, 'maa-agent-test', '.gitignore'), 'utf8')
    expect(main).toContain('pyright: ignore[reportAttributeAccessIssue]')
    expect(main).toContain('from agent_runtime import run_agent  # noqa: E402')
    expect(main).toContain('sys.exit(main())')
    expect(agentRuntime).toContain('custom.register_all()')
    expect(agentRuntime).toContain('AgentServer.start_up(socket_id)')
    // 版本日志报实际加载的原生库版本（Library.version()），且必须在导入 maa.agent 之后调用，
    // 否则 API 属性初始化会把 Library 钉死在非 agent 模式；对用户只走 debug。
    expect(agentRuntime.indexOf('from maa.agent.agent_server import AgentServer')).toBeLessThan(
      agentRuntime.lastIndexOf('_log_maafw_version()'),
    )
    expect(agentRuntime).toContain('Library.version()')
    expect(agentRuntime).not.toContain('logger.info("maafw')
    expect(custom).toContain('action.register_all()')
    expect(custom).toContain('reco.register_all()')
    expect(action).toContain('@AgentServer.custom_action("DisableNode")')
    expect(action).toContain('@AgentServer.custom_action("SubTask")')
    expect(reco).toContain('@AgentServer.custom_recognition("ExampleRecognition")')
    expect(reco).not.toContain('AnalyzeResult(box=cast(RectType, reco_box), detail=result_detail)')
    expect(pienv).toContain('PI_CONTROLLER')
    expect(pienv).toContain('PI_RESOURCE')
    expect(params).toContain('parse_params')
    expect(utilsInit).toContain('# noqa: E402,F403')
    expect(await pathExists(join(root, 'maa-agent-test', 'config/pip_config.json'))).toBe(false)
    expect(gitignore).toContain('config/')
    expect(gitignore).toContain('__pycache__/')
    const agentDependabot = await readFile(join(root, 'maa-agent-test', '.github/dependabot.yml'), 'utf8')
    expect(agentDependabot).toContain('package-ecosystem: uv')
    expect(agentDependabot).toContain('versioning-strategy: lockfile-only')
    expect(await readJson(join(root, 'maa-agent-test', 'interface.json'))).toMatchObject({
      name: 'maa-agent-test',
      agent: [
        {
          child_exec: 'uv',
        },
      ],
    })
    expect(await readJson(join(root, 'maa-agent-test', 'interface.json'))).not.toHaveProperty('icon')
    const pnpmWorkspace = await readFile(join(root, 'maa-agent-test', 'pnpm-workspace.yaml'), 'utf8')
    expect(pnpmWorkspace).toContain('minimumReleaseAgeExclude:')
    expect(pnpmWorkspace).toContain('- create-maa-project')
    expect(pnpmWorkspace).not.toContain('prettier@')
    expect(await readJson(join(root, 'maa-agent-test', 'package.json'))).toMatchObject({
      // Taken from the single source so bumping a pin cannot fail this test.
      devDependencies: TEMPLATE_DEV_DEPENDENCIES,
      scripts: {
        'format:py': 'uv run --frozen ruff format .',
        'lint:py': 'uv run --frozen ruff check .',
        'typecheck:py': 'uv run --frozen pyright',
        'check:py': 'pnpm lint:py && pnpm typecheck:py',
      },
    })
    expect(await readJson(join(root, 'maa-agent-test', 'tools/schema/custom.action.schema.json'))).toMatchObject({
      $defs: {
        DisableNodeParam: {
          required: [
            'node_name',
          ],
        },
        SubTaskParam: {
          required: [
            'sub',
          ],
        },
      },
    })
    expect(await readJson(join(root, 'maa-agent-test', 'tools/schema/custom.recognition.schema.json'))).toMatchObject({
      $defs: {
        ExampleRecognitionParam: {
          properties: {
            node: {
              type: 'string',
            },
            box: {
              $ref: '#/$defs/Rect',
            },
          },
        },
      },
    })
    expect(await readJson(join(root, 'maa-agent-test', '.vscode/extensions.json'))).toMatchObject({
      recommendations: expect.arrayContaining([
        'windsland52.maa-log-analyzer',
        'charliermarsh.ruff',
        'ms-python.debugpy',
        'ms-python.python',
        'ms-python.vscode-pylance',
      ]),
    })
    expect(await readJson(join(root, 'maa-agent-test', '.vscode/settings.json'))).toMatchObject({
      '[jsonc]': {
        'editor.defaultFormatter': 'esbenp.prettier-vscode',
      },
      '[python]': {
        'editor.defaultFormatter': 'charliermarsh.ruff',
      },
      'files.associations': {
        '*.json': 'jsonc',
        '*.jsonc': 'jsonc',
      },
      'json.schemas': expect.arrayContaining([
        expect.objectContaining({
          fileMatch: [
            '/interface.json',
          ],
          url: './tools/schema/interface.schema.json',
        }),
      ]),
    })
    expect(await readJson(join(root, 'maa-agent-test', '.vscode/launch.json'))).toMatchObject({
      configurations: expect.arrayContaining([
        expect.objectContaining({
          name: 'Maa Agent: Debug',
          type: 'debugpy',
          program: '${workspaceFolder}/agent/main.py',
          args: [
            '{AGENT_ID}',
          ],
          env: {},
        }),
      ]),
    })
    expect(await readJson(join(root, 'maa-agent-test', '.vscode/tasks.json'))).toMatchObject({
      tasks: expect.arrayContaining([
        expect.objectContaining({
          command: 'uv sync',
          label: 'uv sync',
          runOptions: {
            runOn: 'folderOpen',
          },
        }),
        expect.objectContaining({
          command: 'pnpm install --frozen-lockfile',
          label: 'pnpm install',
          runOptions: {
            runOn: 'folderOpen',
          },
        }),
      ]),
    })
    expect(await readJson(join(root, 'maa-agent-test', 'interface.json'))).toMatchObject({
      name: 'maa-agent-test',
      agent: [
        {
          child_exec: 'uv',
          child_args: [
            'run',
            'python',
            'agent/main.py',
          ],
        },
      ],
    })
    const maatoolsConfig = await readFile(join(root, 'maa-agent-test', 'maatools.config.mts'), 'utf8')
    expect(maatoolsConfig).toContain('vscode:')
    expect(maatoolsConfig).toContain("uv: 'Maa Agent: Debug'")
    const releaseWorkflow = await readFile(join(root, 'maa-agent-test', '.github/workflows/release.yml'), 'utf8')
    expect(releaseWorkflow).toContain('actions/checkout@v7')
    expect(releaseWorkflow).toContain('actions/setup-node@v7')
    expect(releaseWorkflow).toContain('actions/setup-python@v7')
    expect(releaseWorkflow).toContain('astral-sh/setup-uv@v9.0.0')
    expect(releaseWorkflow).toContain('pnpm check:py')
    expect(releaseWorkflow).toContain('uv export --frozen')
    expect(releaseWorkflow).toContain('pnpm audit --audit-level high')
    expect(releaseWorkflow).toContain('continue-on-error: true')
    expect(releaseWorkflow).toContain('GITHUB_TOKEN: ${{ github.token }}')
    expect(releaseWorkflow).toContain('-${gui_upper}.$ext"')
    // macOS MXU ships a dmg; the matrix ext applies to the other GUI archives.
    expect(releaseWorkflow).toContain('"$gui_upper" == "MXU"')
    expect(releaseWorkflow).toContain('ext="dmg"')
    expect(releaseWorkflow).not.toContain('gui^^')
    expect(releaseWorkflow).toContain('- name: Apply app icon')
    expect(releaseWorkflow).toContain("hashFiles('logo.ico') != ''")
    expect(releaseWorkflow).not.toContain('package_paths=')
    expectReleaseWorkflowTargets(releaseWorkflow)
    expect(releaseWorkflow).not.toContain('|| true')
  })

  it('keeps resource packs in append order', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-resource-test' }))
    process.chdir(join(root, 'maa-resource-test'))

    await addResourcePack(
      defaultOptions({
        add: [
          'resource-pack',
        ],
        resourcePackSlug: 'pack-a',
      }),
    )
    const result = await addResourcePack(
      defaultOptions({
        add: [
          'resource-pack',
        ],
        resourcePackSlug: 'pack-b',
        label: '  Pack B  ',
      }),
    )

    expect(result.config.project.displayName).toBe('maa-resource-test')
    expect(result.config.resources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ slug: 'pack-a', label: 'Pack A' }),
      ]),
    )
    expect(result.config.resources.map((pack) => pack.path)).toEqual([
      'resource/base',
      'resource/pack-a',
      'resource/pack-b',
    ])
    expect(result.config.resources.map((pack) => pack.label)).toEqual([
      'Base',
      'Pack A',
      'Pack B',
    ])
    expect(await readJson(join(root, 'maa-resource-test', 'interface.json'))).toMatchObject({
      resource: [
        {
          name: 'base',
          path: [
            './resource/base',
          ],
        },
        {
          name: 'pack-a',
          path: [
            './resource/pack-a',
          ],
        },
        {
          name: 'pack-b',
          path: [
            './resource/pack-b',
          ],
        },
      ],
    })
    const maatoolsCfg = await readFile(join(root, 'maa-resource-test', 'maatools.config.mts'), 'utf8')
    expect(maatoolsCfg).not.toContain('resource:')
    const iface = (await readJson(join(root, 'maa-resource-test', 'interface.json'))) as {
      resource: { path: string[] }[]
    }
    const ifacePaths = iface.resource.flatMap((r) => r.path)
    expect(ifacePaths).toContain('./resource/base')
    expect(ifacePaths).toContain('./resource/pack-a')
    expect(ifacePaths).toContain('./resource/pack-b')
    expect(await pathExists(join(root, 'maa-resource-test', 'resource/pack-b/image/empty.png'))).toBe(true)
    expect(await pathExists(join(root, 'maa-resource-test', 'resource/pack-b/image/.gitkeep'))).toBe(false)
  })

  it('adds a resource pack during project creation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const result = await createProject(
      defaultOptions({
        name: 'maa-resource-create',
        add: [
          'resource-pack',
        ],
        resourcePackSlug: 'pack-a',
        label: 'Pack A',
      }),
    )

    expect(result.config.resources.map((pack) => pack.path)).toEqual([
      'resource/base',
      'resource/pack-a',
    ])
    expect(await readJson(join(root, 'maa-resource-create', 'interface.json'))).toMatchObject({
      resource: [
        {
          name: 'base',
          path: [
            './resource/base',
          ],
        },
        {
          name: 'pack-a',
          label: 'Pack A',
          path: [
            './resource/pack-a',
          ],
        },
      ],
    })
    const maatoolsCfg = await readFile(join(root, 'maa-resource-create', 'maatools.config.mts'), 'utf8')
    expect(maatoolsCfg).not.toContain('resource:')
    const iface2 = (await readJson(join(root, 'maa-resource-create', 'interface.json'))) as {
      resource: { path: string[] }[]
    }
    const ifacePaths2 = iface2.resource.flatMap((r) => r.path)
    expect(ifacePaths2).toContain('./resource/base')
    expect(ifacePaths2).toContain('./resource/pack-a')
    expect(result.written).toEqual(
      expect.arrayContaining([
        'resource/pack-a/pipeline/.gitkeep',
        'resource/pack-a/image/empty.png',
      ]),
    )
  })

  it('rejects blank resource pack labels', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-resource-label-test' }))
    process.chdir(join(root, 'maa-resource-label-test'))

    await expect(
      addResourcePack(
        defaultOptions({
          add: [
            'resource-pack',
          ],
          resourcePackSlug: 'blank-label',
          label: '   ',
        }),
      ),
    ).rejects.toThrow('Resource pack label cannot be blank')
  })

  it('generates folder-open dependency sync tasks per project kind', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    await createProject(
      defaultOptions({
        name: 'maa-pipeline-devtools',
        add: [
          'dev-tools',
          'vscode',
        ],
      }),
    )
    const pipelineTasks = (await readJson(join(root, 'maa-pipeline-devtools', '.vscode/tasks.json'))) as {
      tasks: unknown[]
    }
    expect(pipelineTasks.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: 'pnpm install --frozen-lockfile',
          label: 'pnpm install',
          runOptions: {
            runOn: 'folderOpen',
          },
        }),
      ]),
    )
    for (const label of ['check', 'format', 'release dry-run', 'uv sync']) {
      expect(pipelineTasks.tasks).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            label,
          }),
        ]),
      )
    }

    await createProject(
      defaultOptions({
        name: 'maa-agent-devtools',
        template: 'agent',
        add: [
          'dev-tools',
        ],
      }),
    )
    const agentTasks = (await readJson(join(root, 'maa-agent-devtools', '.vscode/tasks.json'))) as {
      tasks: unknown[]
    }
    expect(agentTasks.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: 'uv sync',
          label: 'uv sync',
          runOptions: {
            runOn: 'folderOpen',
          },
        }),
        expect.objectContaining({
          command: 'pnpm install --frozen-lockfile',
          label: 'pnpm install',
          runOptions: {
            runOn: 'folderOpen',
          },
        }),
      ]),
    )
    for (const label of ['check', 'format', 'release dry-run']) {
      expect(agentTasks.tasks).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            label,
          }),
        ]),
      )
    }
  })

  it('adds uv updates when adding dependabot to an existing agent project', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-agent-dependabot', template: 'agent' }))
    const agentReadme = await readFile(join(root, 'maa-agent-dependabot', 'README.md'), 'utf8')
    expect(agentReadme).toContain('uv run python agent/main.py')
    expect(agentReadme).toContain('如果根目录存在 `package.json`')
    expect(agentReadme).toContain('如果存在 `.github/workflows/release.yml`')
    process.chdir(join(root, 'maa-agent-dependabot'))

    await addDependabot(
      defaultOptions({
        add: [
          'dependabot',
        ],
      }),
    )

    const dependabot = await readFile(join(root, 'maa-agent-dependabot', '.github/dependabot.yml'), 'utf8')
    expect(dependabot).toContain('package-ecosystem: uv')
    expect(dependabot).toContain('versioning-strategy: lockfile-only')
  })

  it('does not mark release-only Python runtime as pending when adding GitHub automation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(
      defaultOptions({
        name: 'maa-agent-github-runtime',
        template: 'agent',
        add: [
          'dev-tools',
        ],
      }),
    )
    process.chdir(join(root, 'maa-agent-github-runtime'))

    const result = await addGithub(
      defaultOptions({
        add: [
          'github',
        ],
      }),
    )

    expect(result.config.addons.github).toMatchObject({
      enabled: true,
    })
    expect(result.written).toEqual(
      expect.arrayContaining([
        '.github/workflows/release.yml',
        'tools/sync-runtime.mjs',
      ]),
    )
    expect(result.pending.some((item) => item.kind === 'python-runtime')).toBe(false)

    const syncRuntime = await readFile(join(root, 'maa-agent-github-runtime', 'tools/sync-runtime.mjs'), 'utf8')
    expect(syncRuntime).toContain('async function syncPythonRuntime')
    expect(syncRuntime).not.toContain('python-runtime')

    const fakeBin = join(root, 'fake-create-maa-project.mjs')
    await writeFile(
      fakeBin,
      `import { writeFileSync } from 'node:fs'
writeFileSync('sync-runtime-args.json', JSON.stringify(process.argv.slice(2)))
`,
      'utf8',
    )
    await expect(
      execFileAsync(
        process.execPath,
        [
          'tools/sync-runtime.mjs',
        ],
        {
          cwd: join(root, 'maa-agent-github-runtime'),
          env: {
            ...process.env,
            CREATE_MAA_PROJECT_BIN: `${JSON.stringify(process.execPath)} ${JSON.stringify(fakeBin)}`,
            CREATE_MAA_PROJECT_RUNTIME_PLATFORM: 'all',
          },
        },
      ),
    ).resolves.toBeDefined()
    expect(
      JSON.parse(await readFile(join(root, 'maa-agent-github-runtime', 'sync-runtime-args.json'), 'utf8')),
    ).toEqual([
      '--update',
      'maafw',
      '--update',
      'ocr-models',
      '--update',
      'runtime:mfa',
    ])
  })

  it('skips unavailable MXU runtime assets on linux-arm64', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-linux-arm64-runtime' }))
    const projectRoot = join(root, 'maa-linux-arm64-runtime')
    const configPath = join(projectRoot, 'maa-project.json')
    const config = (await readJson(configPath)) as {
      runtime: { mxu?: { enabled?: boolean } }
    }
    config.runtime.mxu = { ...config.runtime.mxu, enabled: true }
    await writeFile(configPath, JSON.stringify(config, null, 4) + '\n', 'utf8')

    const fakeBin = join(root, 'fake-create-maa-project.mjs')
    await writeFile(
      fakeBin,
      `import { writeFileSync } from 'node:fs'
writeFileSync('sync-runtime-args.json', JSON.stringify(process.argv.slice(2)))
`,
      'utf8',
    )
    const result = await execFileAsync(
      process.execPath,
      [
        'tools/sync-runtime.mjs',
      ],
      {
        cwd: projectRoot,
        env: {
          ...process.env,
          CREATE_MAA_PROJECT_BIN: `${JSON.stringify(process.execPath)} ${JSON.stringify(fakeBin)}`,
          CREATE_MAA_PROJECT_RUNTIME_PLATFORM: 'linux-arm64',
        },
      },
    )

    expect(result.stderr).toContain('Skipping MXU runtime sync for linux-arm64')
    expect(JSON.parse(await readFile(join(projectRoot, 'sync-runtime-args.json'), 'utf8'))).toEqual([
      '--update',
      'maafw',
      '--update',
      'ocr-models',
      '--update',
      'runtime:mfa',
    ])
  })

  it('refreshes enabled managed add-on templates without overwriting project-owned files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-addon-refresh' }))
    const projectRoot = join(root, 'maa-addon-refresh')
    const packagePath = join(projectRoot, 'package.json')
    const packageJson = (await readJson(packagePath)) as Record<string, unknown>
    packageJson.userMetadata = { preserved: true }
    await writeFile(packagePath, JSON.stringify(packageJson, null, 4) + '\n', 'utf8')
    await writeFile(join(projectRoot, 'tools/validate-schema.mjs'), '// stale dev tool\n', 'utf8')
    await writeFile(join(projectRoot, '.github/workflows/release.yml'), 'name: stale release\n', 'utf8')
    process.chdir(projectRoot)

    const devToolsResult = await addDevTools(defaultOptions({ add: ['dev-tools'] }))
    const githubResult = await addGithub(defaultOptions({ add: ['github'] }))

    expect(devToolsResult.written).toContain('tools/validate-schema.mjs')
    expect(githubResult.written).toContain('.github/workflows/release.yml')
    expect(devToolsResult.backupId).toBeTruthy()
    expect(githubResult.backupId).toBeTruthy()
    expect(await readFile(join(projectRoot, 'tools/validate-schema.mjs'), 'utf8')).toContain(
      'local project schema is valid',
    )
    expect(await readFile(join(projectRoot, '.github/workflows/release.yml'), 'utf8')).toContain(
      '3e7801db1a5edbec91b49a24a094aad776cb4515488ea5a4ca2289c400eade2a  rcedit.exe',
    )
    expect(await readJson(packagePath)).toMatchObject({ userMetadata: { preserved: true } })
  })

  it('supports git-cliff, community, and dependabot during project creation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const result = await createProject(
      defaultOptions({
        name: 'maa-create-addons',
        template: 'agent',
        add: [
          'git-cliff',
          'community',
          'dependabot',
        ],
      }),
    )

    expect(result.written).toEqual(
      expect.arrayContaining([
        '.github/cliff.toml',
        'CONTRIBUTING.md',
        '.github/ISSUE_TEMPLATE/config.yml',
        '.github/ISSUE_TEMPLATE/bug_report.yml',
        '.github/ISSUE_TEMPLATE/feature_request.yml',
        '.github/ISSUE_TEMPLATE/other_issue.yml',
        '.github/PULL_REQUEST_TEMPLATE.md',
        '.github/dependabot.yml',
      ]),
    )
    // The `[git.github] commits` table never reached the pinned git-cliff build; the release
    // job enables remote data through GITHUB_REPO, so the config no longer claims a switch.
    const cliffConfig = await readFile(join(root, 'maa-create-addons', '.github/cliff.toml'), 'utf8')
    expect(cliffConfig).not.toContain('[git.github]')
    // git-cliff 2.13 deprecates the per-host `commit.github` namespace in favour of
    // `commit.remote`; the root `github.contributors` context keeps its name.
    expect(cliffConfig).toContain('{% if commit.remote.username %}')
    expect(cliffConfig).not.toContain('commit.github')
    expect(cliffConfig).toContain('问题修复 | Bug Fixes')
    expect(await readFile(join(root, 'maa-create-addons', '.github/workflows/release.yml'), 'utf8')).toContain(
      'body_path: release-assets/CHANGES.md',
    )
    expect(await readFile(join(root, 'maa-create-addons', '.github/workflows/release.yml'), 'utf8')).toContain(
      'GITHUB_REPO: ${{ github.repository }}',
    )
    expect(await readFile(join(root, 'maa-create-addons', '.github/workflows/release.yml'), 'utf8')).not.toContain(
      'orhun/git-cliff-action@v4',
    )
    expect(await readFile(join(root, 'maa-create-addons', 'CONTRIBUTING.md'), 'utf8')).toContain(
      'Contributing to maa-create-addons',
    )
    expect(await readFile(join(root, 'maa-create-addons', 'CONTRIBUTING.md'), 'utf8')).toContain('开发 / Development')
    expect(await readFile(join(root, 'maa-create-addons', '.github/PULL_REQUEST_TEMPLATE.md'), 'utf8')).toContain(
      '检查清单 / Checklist',
    )
    expect(
      await readFile(join(root, 'maa-create-addons', '.github/ISSUE_TEMPLATE/feature_request.yml'), 'utf8'),
    ).toContain('需求建议 / Feature Request')
    expect(await readFile(join(root, 'maa-create-addons', '.github/ISSUE_TEMPLATE/other_issue.yml'), 'utf8')).toContain(
      'maa-create-addons 版本 / maa-create-addons Version',
    )
    const createdAgentDependabot = await readFile(join(root, 'maa-create-addons', '.github/dependabot.yml'), 'utf8')
    expect(createdAgentDependabot).toContain('package-ecosystem: uv')
    expect(createdAgentDependabot).toContain('versioning-strategy: lockfile-only')
    expect(await readJson(join(root, 'maa-create-addons', 'maa-project.json'))).toMatchObject({
      addons: {
        gitCliff: { enabled: true },
        community: { enabled: true },
        dependabot: { enabled: true },
      },
    })
  })

  it('rejects unsupported add-ons during project creation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    await expect(
      createProject(
        defaultOptions({
          name: 'maa-reserved-addon',
          add: [
            'mirrorchyan',
          ],
        }),
      ),
    ).rejects.toThrow('--add mirrorchyan is reserved for v1.x and is not implemented in this version')
    await expect(
      createProject(
        defaultOptions({
          name: 'maa-old-changelog-addon',
          add: [
            'changelog',
          ],
        }),
      ),
    ).rejects.toThrow('Unsupported add-on: changelog')
    await expect(
      createProject(
        defaultOptions({
          name: 'maa-unknown-addon',
          add: [
            'unknown-addon',
          ],
        }),
      ),
    ).rejects.toThrow('Unsupported add-on: unknown-addon')
  })

  it('supports git-cliff during project creation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const result = await createProject(
      defaultOptions({
        name: 'maa-git-cliff-addon',
        add: [
          'git-cliff',
        ],
      }),
    )

    expect(result.written).toEqual(
      expect.arrayContaining([
        '.github/cliff.toml',
        '.github/workflows/check.yml',
        '.github/workflows/release.yml',
        'package.json',
      ]),
    )
    expect(await readJson(join(root, 'maa-git-cliff-addon', 'maa-project.json'))).toMatchObject({
      addons: {
        devTools: { enabled: true },
        github: { enabled: true },
        gitCliff: { enabled: true },
      },
    })
    expect(await readFile(join(root, 'maa-git-cliff-addon', '.github/workflows/release.yml'), 'utf8')).toContain(
      'body_path: release-assets/CHANGES.md',
    )
    expect(await readFile(join(root, 'maa-git-cliff-addon', '.github/workflows/release.yml'), 'utf8')).toContain(
      'GITHUB_REPO: ${{ github.repository }}',
    )
    expect(await readFile(join(root, 'maa-git-cliff-addon', '.github/workflows/release.yml'), 'utf8')).not.toContain(
      'orhun/git-cliff-action@v4',
    )
  })

  it('supports auto-format during project creation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const result = await createProject(
      defaultOptions({
        name: 'maa-auto-format-create',
        add: [
          'auto-format',
        ],
      }),
    )

    expect(result.written).toEqual(
      expect.arrayContaining([
        '.github/workflows/check.yml',
        '.github/workflows/release.yml',
        '.github/workflows/format.yml',
        'package.json',
      ]),
    )
    expect(await readJson(join(root, 'maa-auto-format-create', 'maa-project.json'))).toMatchObject({
      addons: {
        devTools: { enabled: true },
        github: { enabled: true },
        autoFormat: { enabled: true },
      },
    })
    const formatWorkflow = await readFile(join(root, 'maa-auto-format-create', '.github/workflows/format.yml'), 'utf8')
    expect(formatWorkflow).toContain('pnpm format')
    expect(formatWorkflow).toContain('pnpm format:py')
    expect(formatWorkflow).toContain('[skip changelog]')
    expect(formatWorkflow).not.toContain('actions-js/push')
  })

  it('adds auto-format files to an existing project', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(minimalOptions({ name: 'maa-auto-format-addon' }))
    const projectRoot = join(root, 'maa-auto-format-addon')
    process.chdir(projectRoot)

    const result = await applyIncrementalAddons(
      defaultOptions({
        add: [
          'auto-format',
        ],
      }),
    )

    expect(result?.written).toEqual(
      expect.arrayContaining([
        '.github/workflows/format.yml',
      ]),
    )
    expect(await readJson(join(projectRoot, 'maa-project.json'))).toMatchObject({
      addons: {
        devTools: { enabled: true },
        github: { enabled: true },
        autoFormat: { enabled: true },
      },
    })
    await expect(pathExists(join(projectRoot, 'tools/validate-schema.mjs'))).resolves.toBe(true)
    await expect(pathExists(join(projectRoot, '.github/workflows/check.yml'))).resolves.toBe(true)
    await expect(pathExists(join(projectRoot, '.github/workflows/release.yml'))).resolves.toBe(true)
    await expect(pathExists(join(projectRoot, '.github/workflows/format.yml'))).resolves.toBe(true)
    expect(await readFile(join(projectRoot, '.github/workflows/format.yml'), 'utf8')).toContain(
      'git commit -m "style: auto format code [skip changelog]"',
    )
  })

  it('supports optimize-images during project creation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const result = await createProject(
      defaultOptions({
        name: 'maa-optimize-images-create',
        add: [
          'optimize-images',
        ],
      }),
    )

    expect(result.written).toEqual(
      expect.arrayContaining([
        '.github/workflows/check.yml',
        '.github/workflows/release.yml',
        '.github/workflows/optimize-images.yml',
        'tools/optimize-images.mjs',
        'package.json',
      ]),
    )
    expect(await readJson(join(root, 'maa-optimize-images-create', 'maa-project.json'))).toMatchObject({
      addons: {
        devTools: { enabled: true },
        github: { enabled: true },
        optimizeImages: { enabled: true },
      },
    })
    expect(await readJson(join(root, 'maa-optimize-images-create', 'package.json'))).toMatchObject({
      scripts: {
        'optimize:images': 'node tools/optimize-images.mjs',
      },
    })
    const optimizeWorkflow = await readFile(
      join(root, 'maa-optimize-images-create', '.github/workflows/optimize-images.yml'),
      'utf8',
    )
    expect(optimizeWorkflow).toContain('baptiste0928/cargo-install@v3')
    expect(optimizeWorkflow).toContain("github.actor != 'github-actions[bot]'")
    expect(optimizeWorkflow).toContain('[skip changelog]')
    expect(optimizeWorkflow).toContain('git push origin "HEAD:$GITHUB_REF_NAME"')
    expect(optimizeWorkflow).not.toContain('actions-js/push')
    const optimizeScript = await readFile(join(root, 'maa-optimize-images-create', 'tools/optimize-images.mjs'), 'utf8')
    expect(optimizeScript).toContain('function runOxipng(args)')
    expect(optimizeScript).toContain('"--fast"')
    expect(optimizeScript).toContain('"-Z"')
  })

  it('adds optimize-images files to an existing project', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(minimalOptions({ name: 'maa-optimize-images-addon' }))
    const projectRoot = join(root, 'maa-optimize-images-addon')
    process.chdir(projectRoot)

    const result = await applyIncrementalAddons(
      defaultOptions({
        add: [
          'optimize-images',
        ],
      }),
    )

    expect(result?.written).toEqual(
      expect.arrayContaining([
        '.github/workflows/optimize-images.yml',
        'tools/optimize-images.mjs',
        'package.json',
      ]),
    )
    expect(await readJson(join(projectRoot, 'maa-project.json'))).toMatchObject({
      addons: {
        devTools: { enabled: true },
        github: { enabled: true },
        optimizeImages: { enabled: true },
      },
    })
    expect(await readJson(join(projectRoot, 'package.json'))).toMatchObject({
      scripts: {
        'optimize:images': 'node tools/optimize-images.mjs',
      },
    })
    await expect(pathExists(join(projectRoot, 'tools/validate-schema.mjs'))).resolves.toBe(true)
    await expect(pathExists(join(projectRoot, '.github/workflows/check.yml'))).resolves.toBe(true)
    await expect(pathExists(join(projectRoot, '.github/workflows/release.yml'))).resolves.toBe(true)
    await expect(pathExists(join(projectRoot, '.github/workflows/optimize-images.yml'))).resolves.toBe(true)
    expect(await readFile(join(projectRoot, '.github/workflows/optimize-images.yml'), 'utf8')).toContain(
      'node tools/optimize-images.mjs',
    )
  })

  it('records schema-sync add-on state during project creation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const result = await createProject(
      defaultOptions({
        name: 'maa-schema-sync-create',
        add: [
          'schema-sync',
        ],
      }),
    )

    expect(result.written).toEqual(
      expect.arrayContaining([
        '.github/workflows/schema-sync.yml',
        'tools/sync-schema.mjs',
      ]),
    )
    expect(await readJson(join(root, 'maa-schema-sync-create', 'maa-project.json'))).toMatchObject({
      addons: {
        schemaSync: { enabled: true },
      },
    })
    expect(await readJson(join(root, 'maa-schema-sync-create', 'package.json'))).toMatchObject({
      scripts: {
        'sync:schema': 'node tools/sync-schema.mjs',
      },
    })
    const schemaSyncWorkflow = await readFile(
      join(root, 'maa-schema-sync-create', '.github/workflows/schema-sync.yml'),
      'utf8',
    )
    expect(schemaSyncWorkflow).toContain('if: github.event.repository.fork == false')
    expect(schemaSyncWorkflow).toContain('git push')
    expect(schemaSyncWorkflow).toContain('git add tools/schema')
    expect(schemaSyncWorkflow).toContain('git commit -m "chore: sync MaaFW schema [skip changelog]"')
    expect(schemaSyncWorkflow).not.toContain('create-pull-request')
    expect(schemaSyncWorkflow).not.toContain('pull-requests: write')
  })

  it('uses shared add-on semantics from the incremental entrypoint', async () => {
    await expect(
      applyIncrementalAddons(
        defaultOptions({
          add: [
            'ci',
          ],
        }),
      ),
    ).rejects.toThrow('Unsupported add-on: ci')
    await expect(
      applyIncrementalAddons(
        defaultOptions({
          add: [
            'schema-sync',
          ],
        }),
      ),
    ).rejects.toThrow('No maa-project.json found')
  })

  it('adds schema-sync files to an existing project', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(minimalOptions({ name: 'maa-schema-sync-addon' }))
    const projectRoot = join(root, 'maa-schema-sync-addon')
    process.chdir(projectRoot)

    const result = await applyIncrementalAddons(
      defaultOptions({
        add: [
          'schema-sync',
        ],
      }),
    )

    expect(result?.written).toEqual(
      expect.arrayContaining([
        '.github/workflows/schema-sync.yml',
        'tools/sync-schema.mjs',
      ]),
    )
    expect(await readJson(join(projectRoot, 'maa-project.json'))).toMatchObject({
      addons: {
        devTools: { enabled: true },
        github: { enabled: true },
        schemaSync: { enabled: true },
      },
    })
    expect(await pathExists(join(projectRoot, '.github/workflows/check.yml'))).toBe(true)
    expect(await pathExists(join(projectRoot, '.github/workflows/release.yml'))).toBe(true)
    expect(await pathExists(join(projectRoot, 'tools/validate-schema.mjs'))).toBe(true)
    expect(await readJson(join(projectRoot, 'package.json'))).toMatchObject({
      scripts: {
        'sync:schema': 'node tools/sync-schema.mjs',
      },
    })
  })

  it('syncs version and display name metadata', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'MaaSync' }))
    const projectRoot = join(root, 'MaaSync')
    const interfacePath = join(projectRoot, 'interface.json')
    const interfaceJson = (await readJson(interfacePath)) as Record<string, unknown>
    interfaceJson.icon = 'logo.ico'
    await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4) + '\n', 'utf8')
    process.chdir(projectRoot)

    await syncProject(defaultOptions({ sync: 'version', version: '0.2.0' }))
    expect(await readJson(join(root, 'MaaSync', 'interface.json'))).not.toHaveProperty('icon')
    await writeFile(join(projectRoot, 'logo.ico'), 'icon', 'utf8')
    const result = await syncProject(defaultOptions({ sync: 'display-name', displayName: 'Maa Sync' }))

    expect(result.config.project.version).toBe('0.2.0')
    expect(result.config.project.displayName).toBe('Maa Sync')
    expect(await readJson(join(root, 'MaaSync', 'interface.json'))).toMatchObject({
      name: 'maasync',
      label: 'Maa Sync',
      version: 'v0.2.0',
      icon: 'logo.ico',
    })
    expect(await readJson(join(root, 'MaaSync', 'package.json'))).toMatchObject({
      name: 'maasync',
      version: '0.2.0',
      license: 'AGPL-3.0-or-later',
    })
  })

  it('keeps i18n $key labels in interface.json when syncing metadata', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-i18n-label', displayName: 'Maa I18n' }))
    const projectRoot = join(root, 'maa-i18n-label')
    const interfacePath = join(projectRoot, 'interface.json')
    const interfaceJson = (await readJson(interfacePath)) as Record<string, unknown>
    interfaceJson.languages = {
      zh_cn: 'locales/zh_cn.json',
    }
    interfaceJson.label = '$Interface.Label'
    const resources = interfaceJson.resource as Array<Record<string, unknown>>
    resources[0]!.label = '$Resource.Base'
    await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4) + '\n', 'utf8')
    await mkdir(join(projectRoot, 'locales'), { recursive: true })
    await writeFile(
      join(projectRoot, 'locales/zh_cn.json'),
      JSON.stringify({ 'Interface.Label': 'Maa I18n', 'Resource.Base': 'Base' }, null, 4) + '\n',
      'utf8',
    )
    process.chdir(projectRoot)

    const assertI18nLabels = async () => {
      const synced = (await readJson(interfacePath)) as Record<string, any>
      expect(synced.label).toBe('$Interface.Label')
      expect(synced.version).toBe('v0.2.0')
      expect(synced.resource[0].label).toBe('$Resource.Base')
    }

    await syncProject(defaultOptions({ sync: 'version', version: '0.2.0' }))
    await assertI18nLabels()

    const result = await syncProject(defaultOptions({ sync: 'display-name', displayName: 'Maa Renamed' }))
    expect(result.config.project.displayName).toBe('Maa Renamed')
    await assertI18nLabels()
  })

  it('keeps the hand-tuned parts of interface.json when syncing metadata', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(
      defaultOptions({
        name: 'maa-interface-merge',
        controllers: [
          'Linux',
          'Adb',
        ],
        add: [
          'resource-pack',
        ],
        resourcePackSlug: 'extra',
        label: 'Extra',
      }),
    )
    const projectRoot = join(root, 'maa-interface-merge')
    process.chdir(projectRoot)
    const interfacePath = join(projectRoot, 'interface.json')
    const configPath = join(projectRoot, 'maa-project.json')

    // A project may carry controller fields the CLI never writes, a controller the config cannot
    // express, its own github link, and an agent block. Syncing metadata refreshes what the config
    // derives and has to leave the rest alone: this file is hand-tuned, and the CLI only owns the
    // parts it generates.
    const interfaceJson = (await readJson(interfacePath)) as Record<string, any>
    interfaceJson.github = 'https://github.com/SomeUser/HandWritten'
    Object.assign(interfaceJson.controller[0], {
      name: 'WlRoots',
      type: 'WlRoots',
      label: 'My wlroots client',
      display_short_side: 1280,
      attach_resource_path: [
        'resource/extra',
      ],
      icon: 'controller.png',
      linux: { wlr_socket_path: '/run/user/1000/wayland-0' },
    })
    interfaceJson.controller[1].name = 'Android'
    interfaceJson.controller.push({ name: 'MyAdbClient', label: 'My ADB client', type: 'Adb' })
    interfaceJson.resource[0].hash = 'sha256:base'
    interfaceJson.agent = [
      {
        child_exec: 'python',
        child_args: [
          'agent/main.py',
        ],
        identifier: 'my-agent',
      },
    ]
    await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4) + '\n', 'utf8')

    // Which packs are enabled is the config's business, so turning one off still removes it.
    const config = (await readJson(configPath)) as Record<string, any>
    config.resources = config.resources.map((pack: Record<string, unknown>) =>
      pack.slug === 'extra' ? { ...pack, enabled: false } : pack,
    )
    await writeFile(configPath, JSON.stringify(config, null, 4) + '\n', 'utf8')

    await syncProject(defaultOptions({ sync: 'metadata' }))

    const synced = (await readJson(interfacePath)) as Record<string, any>
    expect(synced.github).toBe('https://github.com/SomeUser/HandWritten')
    // The pre-rename ID and enum are repaired in place. Everything the project wrote itself — its
    // label, its tuned size, its extra fields — survives the repair.
    expect(synced.controller).toEqual([
      {
        name: 'Linux',
        label: 'My wlroots client',
        type: 'Linux',
        display_short_side: 1280,
        attach_resource_path: [
          'resource/extra',
        ],
        icon: 'controller.png',
        linux: { wlr_socket_path: '/run/user/1000/wayland-0' },
      },
      { name: 'Adb', label: 'Android / Emulator', type: 'Adb', display_short_side: 720 },
      { name: 'MyAdbClient', label: 'My ADB client', type: 'Adb' },
    ])
    expect(synced.resource).toEqual([
      {
        name: 'base',
        label: 'Base',
        path: [
          './resource/base',
        ],
        hash: 'sha256:base',
      },
    ])
    expect(synced.agent).toEqual([
      {
        child_exec: 'python',
        child_args: [
          'agent/main.py',
        ],
        identifier: 'my-agent',
      },
    ])
  })

  it('leaves a project-owned controller serving a configured kind as it is', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-controller-serving' }))
    const projectRoot = join(root, 'maa-controller-serving')
    const interfacePath = join(projectRoot, 'interface.json')

    // The project gave its Adb controller an ID of its own, which the config cannot express — the
    // config only says "Adb". That entry is what serves the kind, so the CLI repairs its enum and
    // keeps its identity instead of renaming it, and it does not add a duplicate default entry.
    const interfaceJson = (await readJson(interfacePath)) as Record<string, any>
    interfaceJson.controller = [{ name: 'MyAdbClient', label: 'My ADB client', type: 'Adb' }]
    await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4) + '\n', 'utf8')

    process.chdir(projectRoot)
    await syncProject(defaultOptions({ sync: 'metadata' }))

    expect((await readJson(interfacePath)) as Record<string, any>).toMatchObject({
      controller: [
        { name: 'MyAdbClient', label: 'My ADB client', type: 'Adb' },
      ],
    })
  })

  it('leaves the project-owned MaaTools config and VS Code files alone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(
      defaultOptions({
        name: 'maa-hand-tuned',
        add: [
          'dev-tools',
          'vscode',
        ],
      }),
    )
    const projectRoot = join(root, 'maa-hand-tuned')
    const maatoolsPath = join(projectRoot, 'maatools.config.mts')
    const settingsPath = join(projectRoot, '.vscode/settings.json')
    const extensionsPath = join(projectRoot, '.vscode/extensions.json')
    process.chdir(projectRoot)

    // The MaaTools config and the `.vscode` files are `once`: the project owns them after creation, so
    // maintenance may add to them but must never replace what they hold.
    await writeFile(
      maatoolsPath,
      `// kept\nexport default {\n  maaVersion: 'v5.11.0',\n  interfacePath: 'interface.json',\n  check: {},\n}\n`,
      'utf8',
    )
    await writeFile(
      settingsPath,
      `${JSON.stringify(
        {
          'editor.formatOnSave': true,
          'editor.rulers': [
            80,
            120,
          ],
          // A key the add-on generates, extended rather than replaced.
          'files.associations': { '*.mts': 'typescript' },
          // An array the add-on generates, extended rather than replaced.
          'json.schemas': [
            {
              fileMatch: [
                '/my-config.json',
              ],
              url: './my.schema.json',
            },
          ],
        },
        null,
        4,
      )}\n`,
      'utf8',
    )
    await writeFile(
      extensionsPath,
      `${JSON.stringify({ recommendations: ['my.custom.extension'] }, null, 4)}\n`,
      'utf8',
    )

    await syncProject(defaultOptions({ sync: 'version', version: '0.2.0' }))
    await addResourcePack(
      defaultOptions({
        add: [
          'resource-pack',
        ],
        resourcePackSlug: 'extra',
        label: 'Extra',
      }),
    )
    await addVscode(
      defaultOptions({
        add: [
          'vscode',
        ],
      }),
    )

    expect(await readFile(maatoolsPath, 'utf8')).toContain('// kept')
    const settings = (await readJson(settingsPath)) as Record<string, any>
    expect(settings['editor.rulers']).toEqual([
      80,
      120,
    ])
    // The add-on still applies what it owns, next to what the project added — including inside the
    // nested objects and arrays it generates.
    expect(settings['editor.formatOnSave']).toBe(true)
    expect(settings['files.associations']).toMatchObject({ '*.json': 'jsonc', '*.mts': 'typescript' })
    expect(settings['json.schemas']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ url: './my.schema.json' }),
        expect.objectContaining({ url: './tools/schema/interface.schema.json' }),
      ]),
    )
    const extensions = (await readJson(extensionsPath)) as Record<string, any>
    expect(extensions.recommendations).toContain('my.custom.extension')
    expect(extensions.recommendations).toContain('esbenp.prettier-vscode')
  })

  it('appends a resource pack without regenerating the resource entries', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-pack-append' }))
    const projectRoot = join(root, 'maa-pack-append')
    const interfacePath = join(projectRoot, 'interface.json')
    process.chdir(projectRoot)

    // `interface.json` is hand-tuned, so adding a pack appends to the entries already there instead of
    // regenerating the array from the config.
    const interfaceJson = (await readJson(interfacePath)) as Record<string, any>
    interfaceJson.resource[0].hash = 'sha256:base'
    interfaceJson.resource.push({
      name: 'hand-written',
      label: 'Hand written',
      path: [
        './resource/hand-written',
      ],
    })
    await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4) + '\n', 'utf8')

    await addResourcePack(
      defaultOptions({
        add: [
          'resource-pack',
        ],
        resourcePackSlug: 'extra',
        label: 'Extra',
      }),
    )

    expect((await readJson(interfacePath)) as Record<string, any>).toMatchObject({
      resource: [
        {
          name: 'base',
          label: 'Base',
          path: [
            './resource/base',
          ],
          hash: 'sha256:base',
        },
        {
          name: 'hand-written',
          label: 'Hand written',
          path: [
            './resource/hand-written',
          ],
        },
        {
          name: 'extra',
          label: 'Extra',
          path: [
            './resource/extra',
          ],
        },
      ],
    })
  })

  it('recreates a missing MaaTools config without touching an existing one', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-maatools-once' }))
    const projectRoot = join(root, 'maa-maatools-once')
    const maatoolsPath = join(projectRoot, 'maatools.config.mts')
    process.chdir(projectRoot)

    // Doctor points at `--sync metadata` for a missing config, so the repair has to recreate it.
    await rm(maatoolsPath)
    await syncProject(defaultOptions({ sync: 'metadata' }))
    expect(await readFile(maatoolsPath, 'utf8')).toContain("interfacePath: 'interface.json'")

    // Recreating is all it does: an existing file belongs to the project.
    await writeFile(
      maatoolsPath,
      `// kept\nexport default {\n  maaVersion: 'v5.11.0',\n  interfacePath: 'interface.json',\n  check: {},\n}\n`,
      'utf8',
    )
    await syncProject(defaultOptions({ sync: 'metadata' }))
    const kept = await readFile(maatoolsPath, 'utf8')
    expect(kept).toContain('// kept')
    expect(kept).toContain("maaVersion: 'v5.11.0'")
  })

  it('leaves a MaaTools config that already has a debug session untouched', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(
      defaultOptions({
        name: 'maa-agent-configured',
        add: [
          'dev-tools',
          'vscode',
        ],
      }),
    )
    const projectRoot = join(root, 'maa-agent-configured')
    const maatoolsPath = join(projectRoot, 'maatools.config.mts')
    process.chdir(projectRoot)

    // The project wired the agent debug session itself. Nothing to add means nothing to write, so the
    // add-on leaves the file alone entirely — no rewrite, and no backup of an identical copy either.
    const configured = `export default {\n  maaVersion: 'v5.11.0',\n  interfacePath: 'interface.json',\n  check: {},\n  vscode: { agents: { uv: 'My Own Session' } },\n}\n`
    await writeFile(maatoolsPath, configured, 'utf8')

    const result = await addAgent(
      defaultOptions({
        add: [
          'agent',
        ],
      }),
    )

    expect(await readFile(maatoolsPath, 'utf8')).toBe(configured)
    expect(result.written).not.toContain('maatools.config.mts')
  })

  it('adds the agent debug session to a hand-tuned MaaTools config without replacing it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(
      defaultOptions({
        name: 'maa-agent-patch',
        add: [
          'dev-tools',
          'vscode',
        ],
      }),
    )
    const projectRoot = join(root, 'maa-agent-patch')
    const maatoolsPath = join(projectRoot, 'maatools.config.mts')
    const launchPath = join(projectRoot, '.vscode/launch.json')
    process.chdir(projectRoot)

    await writeFile(
      maatoolsPath,
      `// kept\nexport default {\n  maaVersion: 'v5.11.0',\n  interfacePath: 'interface.json',\n  check: {},\n}\n`,
      'utf8',
    )

    await addAgent(
      defaultOptions({
        add: [
          'agent',
        ],
      }),
    )

    const patched = await readFile(maatoolsPath, 'utf8')
    expect(patched).toContain('// kept')
    expect(patched).toContain("maaVersion: 'v5.11.0'")
    expect(patched).toContain("uv: 'Maa Agent: Debug'")

    // Running the add-on again must not add a second block or otherwise rewrite the file.
    await addAgent(
      defaultOptions({
        add: [
          'agent',
        ],
      }),
    )
    expect(await readFile(maatoolsPath, 'utf8')).toBe(patched)

    // `launch.json` is `once` too, so an add-on merges its configurations in.
    await writeFile(
      launchPath,
      `${JSON.stringify({ version: '0.2.0', configurations: [{ name: 'My own launch' }], myExtra: 'keep' }, null, 4)}\n`,
      'utf8',
    )
    await addVscode(
      defaultOptions({
        add: [
          'vscode',
        ],
      }),
    )

    const launch = (await readJson(launchPath)) as Record<string, any>
    expect(launch.myExtra).toBe('keep')
    expect(launch.configurations.map((entry: Record<string, unknown>) => entry.name)).toEqual([
      'My own launch',
      'Maa Agent: Debug',
    ])
  })

  it('honors positional values for every value-bearing sync target', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-positional-sync' }))
    const projectRoot = join(root, 'maa-positional-sync')
    process.chdir(projectRoot)

    await syncProject(defaultOptions({ sync: 'display-name', syncValue: 'Positional Display' }))
    await syncProject(defaultOptions({ sync: 'version', syncValue: '0.3.0' }))
    await syncProject(defaultOptions({ sync: 'license', syncValue: 'MIT' }))
    await syncProject(defaultOptions({ sync: 'github-url', syncValue: 'https://github.com/MaaXYZ/Positional' }))
    await syncProject(defaultOptions({ sync: 'network', syncValue: 'official' }))

    expect(await readJson(join(projectRoot, 'maa-project.json'))).toMatchObject({
      project: {
        displayName: 'Positional Display',
        version: '0.3.0',
        github: 'https://github.com/MaaXYZ/Positional',
      },
      license: { spdx: 'MIT' },
      network: { mode: 'official' },
    })
    await expect(syncProject(defaultOptions({ sync: 'metadata', syncValue: 'ignored' }))).rejects.toThrow(
      '--sync metadata does not accept a value',
    )
    await expect(syncProject(defaultOptions({ sync: 'license', syncValue: 'Apache-2.0' }))).rejects.toThrow(
      'Invalid license "Apache-2.0"',
    )
    await expect(syncProject(defaultOptions({ sync: 'network', syncValue: 'mirror' }))).rejects.toThrow(
      'Invalid network mode "mirror"',
    )
  })

  it('rejects blank display names during sync', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-blank-name-test' }))
    process.chdir(join(root, 'maa-blank-name-test'))

    await expect(syncProject(defaultOptions({ sync: 'display-name', displayName: '   ' }))).rejects.toThrow(
      '--sync display-name requires --name <display-name>',
    )
  })

  it('acquires the project lock before reading sync inputs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    const created = await createProject(defaultOptions({ name: 'maa-sync-lock-order' }))
    let markAcquired!: () => void
    let releaseLock!: () => void
    const acquired = new Promise<void>((resolve) => {
      markAcquired = resolve
    })
    const release = new Promise<void>((resolve) => {
      releaseLock = resolve
    })
    const holding = withProjectWriteLock(created.root, 'hold sync inputs', async () => {
      markAcquired()
      await release
    })
    await acquired
    await writeFile(join(created.root, 'maa-project.json'), '{ invalid', 'utf8')

    try {
      await expect(syncProject(defaultOptions({ sync: 'metadata' }), { root: created.root })).rejects.toThrow(
        'Another create-maa-project command is running',
      )
    } finally {
      releaseLock()
      await holding
    }
  })

  it('acquires the project lock before reading update inputs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    const created = await createProject(defaultOptions({ name: 'maa-update-lock-order' }))
    let markAcquired!: () => void
    let releaseLock!: () => void
    const acquired = new Promise<void>((resolve) => {
      markAcquired = resolve
    })
    const release = new Promise<void>((resolve) => {
      releaseLock = resolve
    })
    const holding = withProjectWriteLock(created.root, 'hold update inputs', async () => {
      markAcquired()
      await release
    })
    await acquired
    await writeFile(join(created.root, 'maa-project.json'), '{ invalid', 'utf8')

    try {
      await expect(
        recordUpdateRequests(defaultOptions({ update: ['schema'] }), { root: created.root }),
      ).rejects.toThrow('Another create-maa-project command is running')
    } finally {
      releaseLock()
      await holding
    }
  })

  it('acquires the project lock before reading incremental add-on inputs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    const created = await createProject(defaultOptions({ name: 'maa-addon-lock-order' }))
    let markAcquired!: () => void
    let releaseLock!: () => void
    const acquired = new Promise<void>((resolve) => {
      markAcquired = resolve
    })
    const release = new Promise<void>((resolve) => {
      releaseLock = resolve
    })
    const holding = withProjectWriteLock(created.root, 'hold add-on inputs', async () => {
      markAcquired()
      await release
    })
    await acquired
    await writeFile(join(created.root, 'maa-project.json'), '{ invalid', 'utf8')

    try {
      await expect(addCommunity(defaultOptions({ add: ['community'] }), created.root)).rejects.toThrow(
        'Another create-maa-project command is running',
      )
    } finally {
      releaseLock()
      await holding
    }
  })

  it('syncs agent metadata without removing its MaaTools debug configuration', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-pyproject-sync', add: ['dev-tools', 'github', 'vscode'] }))
    process.chdir(join(root, 'maa-pyproject-sync'))
    await addAgent(
      defaultOptions({
        add: [
          'agent',
        ],
      }),
    )

    await syncProject(defaultOptions({ sync: 'version', version: '0.2.0' }))

    expect(await readFile(join(root, 'maa-pyproject-sync', 'pyproject.toml'), 'utf8')).toContain(
      'name = "maa-pyproject-sync"\nversion = "0.2.0"',
    )
    expect(await readFile(join(root, 'maa-pyproject-sync', 'maatools.config.mts'), 'utf8')).toContain(
      "uv: 'Maa Agent: Debug'",
    )
  }, 15_000)

  it('syncs MIT license metadata and legal text as one operation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-license-test' }))
    process.chdir(join(root, 'maa-license-test'))

    const result = await syncProject(defaultOptions({ sync: 'license', license: 'MIT' }))

    expect(result.config.license.spdx).toBe('MIT')
    expect(await readJson(join(root, 'maa-license-test', 'maa-project.json'))).toMatchObject({
      license: { spdx: 'MIT' },
    })
    expect(await readJson(join(root, 'maa-license-test', 'package.json'))).toMatchObject({
      license: 'MIT',
    })
    const license = await readFile(join(root, 'maa-license-test', 'LICENSE'), 'utf8')
    expect(license).toContain('MIT License')
    expect(license).toContain(`Copyright (c) ${new Date().getFullYear()} maa-license-test contributors`)
    expect(license).not.toContain('GNU AFFERO GENERAL PUBLIC LICENSE')
    expect(result.written).toEqual(expect.arrayContaining(['maa-project.json', 'package.json', 'LICENSE']))
  })

  it('syncs AGPL license metadata and legal text as one operation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-agpl-license-sync', license: 'MIT' }))
    process.chdir(join(root, 'maa-agpl-license-sync'))

    const result = await syncProject(defaultOptions({ sync: 'license', license: 'AGPL-3.0-or-later' }))

    expect(result.config.license.spdx).toBe('AGPL-3.0-or-later')
    expect(await readJson(join(root, 'maa-agpl-license-sync', 'maa-project.json'))).toMatchObject({
      license: { spdx: 'AGPL-3.0-or-later' },
    })
    expect(await readJson(join(root, 'maa-agpl-license-sync', 'package.json'))).toMatchObject({
      license: 'AGPL-3.0-or-later',
    })
    const license = await readFile(join(root, 'maa-agpl-license-sync', 'LICENSE'), 'utf8')
    expect(license).toContain('GNU AFFERO GENERAL PUBLIC LICENSE')
    expect(license).toContain('Version 3, 19 November 2007')
    expect(license).not.toContain('MIT License')
    expect(result.written).toEqual(expect.arrayContaining(['maa-project.json', 'package.json', 'LICENSE']))
  })

  it('removes stale legal text when syncing to no license', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-unlicensed-sync' }))
    const projectRoot = join(root, 'maa-unlicensed-sync')
    process.chdir(projectRoot)

    const result = await syncProject(defaultOptions({ sync: 'license', license: 'None' }))

    expect(result.config.license.spdx).toBe('None')
    expect(await readJson(join(projectRoot, 'maa-project.json'))).toMatchObject({
      license: { spdx: 'None' },
    })
    expect(await readJson(join(projectRoot, 'package.json'))).toMatchObject({
      license: 'UNLICENSED',
    })
    expect(await pathExists(join(projectRoot, 'LICENSE'))).toBe(false)
    expect(result.written).toEqual(expect.arrayContaining(['maa-project.json', 'package.json', 'LICENSE']))
  })

  it('restores every legal-status file when license sync fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-license-rollback' }))
    const projectRoot = join(root, 'maa-license-rollback')
    process.chdir(projectRoot)
    const paths = ['maa-project.json', 'package.json', 'LICENSE']
    const before = new Map(
      await Promise.all(paths.map(async (path) => [path, await readFile(join(projectRoot, path))] as const)),
    )

    await expect(
      syncProject(defaultOptions({ sync: 'license', license: 'MIT' }), {
        writeFiles: async (...args) => {
          await writeGeneratedFiles(...args)
          throw new Error('simulated license transaction failure')
        },
      }),
    ).rejects.toThrow('simulated license transaction failure')

    for (const path of paths) {
      expect(await readFile(join(projectRoot, path))).toEqual(before.get(path))
    }
  })

  it('rolls back synchronized files when the request is cancelled', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const controller = new AbortController()
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-sync-cancel' }))
    const projectRoot = join(root, 'maa-sync-cancel')
    process.chdir(projectRoot)
    const paths = ['maa-project.json', 'package.json', 'LICENSE']
    const before = new Map(
      await Promise.all(paths.map(async (path) => [path, await readFile(join(projectRoot, path))] as const)),
    )

    await expect(
      syncProject(defaultOptions({ sync: 'license', license: 'MIT' }), {
        signal: controller.signal,
        writeFiles: async (...args) => {
          const result = await writeGeneratedFiles(...args)
          controller.abort('sync cancelled')
          return result
        },
      }),
    ).rejects.toMatchObject({ name: 'AbortError', message: 'sync cancelled' })

    for (const path of paths) {
      expect(await readFile(join(projectRoot, path))).toEqual(before.get(path))
    }
  })

  it('syncs github url to project state and interface metadata', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-github-test' }))
    process.chdir(join(root, 'maa-github-test'))

    const result = await syncProject(
      defaultOptions({ sync: 'github-url', syncValue: 'https://github.com/MaaXYZ/MaaTest/' }),
    )

    expect(result.config.project.github).toBe('https://github.com/MaaXYZ/MaaTest')
    expect(await readJson(join(root, 'maa-github-test', 'interface.json'))).toMatchObject({
      github: 'https://github.com/MaaXYZ/MaaTest',
    })
    expect((await runDoctor(join(root, 'maa-github-test'))).lines.join('\n')).toContain(
      'Interface metadata matches project config',
    )
  })

  it('rejects invalid github urls during sync', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-github-url-test' }))
    process.chdir(join(root, 'maa-github-url-test'))

    for (const syncValue of [
      'http://github.com/MaaXYZ/MaaTest',
      'https://example.com/MaaXYZ/MaaTest',
      'https://github.com/MaaXYZ',
      'https://github.com/MaaXYZ/MaaTest/issues/1',
      'https://github.com/MaaXYZ/MaaTest?tab=readme',
    ]) {
      await expect(syncProject(defaultOptions({ sync: 'github-url', syncValue }))).rejects.toThrow(
        'Use an HTTPS GitHub repository URL',
      )
    }
  })

  it('syncs network mode to project state', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-network-test' }))
    process.chdir(join(root, 'maa-network-test'))

    const result = await syncProject(defaultOptions({ sync: 'network', network: 'official' }))

    expect(result.config.network.mode).toBe('official')
    expect(await readJson(join(root, 'maa-network-test', 'maa-project.json'))).toMatchObject({
      network: { mode: 'official' },
    })
  })

  it('syncs controller metadata from project state to interface json', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(
      defaultOptions({
        name: 'maa-controller-test',
        controllers: [
          'Win32',
        ],
      }),
    )
    const projectRoot = join(root, 'maa-controller-test')
    const interfacePath = join(projectRoot, 'interface.json')
    const interfaceJson = (await readJson(interfacePath)) as Record<string, unknown>
    interfaceJson.controller = []
    await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4), 'utf8')

    process.chdir(projectRoot)
    await syncProject(defaultOptions({ sync: 'metadata' }))

    expect(await readJson(interfacePath)).toMatchObject({
      controller: [
        { name: 'Windows', label: 'Windows app', type: 'Win32' },
      ],
    })
  })

  it('rejects Chinese-only non-interactive project ID', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    await expect(createProject(defaultOptions({ name: '测试项目' }))).rejects.toThrow('Project ID cannot be inferred')
  })

  it('supports Chinese display name with an ASCII project slug', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const result = await createProject(defaultOptions({ name: 'maa-helper', displayName: '  明日方舟助手  ' }))

    expect(result.config.project.slug).toBe('maa-helper')
    expect(result.config.project.displayName).toBe('明日方舟助手')
  })

  it('rejects blank project display names', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    await expect(createProject(defaultOptions({ name: 'maa-blank-display', displayName: '   ' }))).rejects.toThrow(
      'Project display name cannot be blank',
    )
  })

  it('supports Chinese directory names when slug is provided', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const result = await createProject(defaultOptions({ name: '明日方舟助手', slug: 'arknights-helper' }))

    expect(result.root).toBe(join(root, '明日方舟助手'))
    expect(result.config.project.slug).toBe('arknights-helper')
    expect(result.config.project.displayName).toBe('明日方舟助手')
  })

  it('keeps uppercase directory names while normalizing slug', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const result = await createProject(defaultOptions({ name: 'MaaXX' }))

    expect(result.root).toBe(join(root, 'MaaXX'))
    expect(result.config.project.slug).toBe('maaxx')
    expect(result.config.project.displayName).toBe('MaaXX')
    expect(await readJson(join(root, 'MaaXX', 'interface.json'))).toMatchObject({
      name: 'maaxx',
      label: 'MaaXX',
    })
    expect(await readJson(join(root, 'MaaXX', 'interface.json'))).not.toHaveProperty('icon')
    expect(await readFile(join(root, 'MaaXX', '.github/workflows/release.yml'), 'utf8')).toContain(
      'archive="MaaXX-${{ matrix.artifact_os }}-${{ matrix.arch }}-${GITHUB_REF_NAME}-${gui_upper}.$ext"',
    )
    expect(await readFile(join(root, 'MaaXX', 'README.md'), 'utf8')).toContain('# MaaXX')
  })

  it('doctor reports interface metadata drift with a repair command', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-doctor-test' }))
    const projectRoot = join(root, 'maa-doctor-test')
    const interfacePath = join(projectRoot, 'interface.json')
    const interfaceJson = (await readJson(interfacePath)) as Record<string, unknown>
    interfaceJson.name = 'Wrong Display Name'
    await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4), 'utf8')

    const report = await runDoctor(projectRoot)

    expect(report.ok).toBe(false)
    expect(report.lines.join('\n')).toContain('interface.json name differs')
    expect(report.lines.join('\n')).toContain('create-maa-project --sync metadata')
  })

  it('doctor reports Node tooling file drift with a repair command', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-node-tooling-test' }))
    const projectRoot = join(root, 'maa-node-tooling-test')
    await clearPending(projectRoot)
    await writeFile(join(projectRoot, '.node-version'), '20\n', 'utf8')
    await writeFile(
      join(projectRoot, '.github/workflows/check.yml'),
      `name: Check
jobs:
  check:
    steps:
      - uses: actions/setup-node@v7
        with:
          node-version: 20
`,
      'utf8',
    )

    const report = await runDoctor(projectRoot)
    const output = report.lines.join('\n')

    expect(report.ok).toBe(false)
    expect(output).toContain('.node-version must pin Node 22')
    expect(output).toContain('.github/workflows/check.yml must use Node 22')
    expect(output).toContain('To fix: create-maa-project --add dev-tools')
    expect(output).toContain('To fix: create-maa-project --add github')

    process.chdir(projectRoot)
    await addDevTools(defaultOptions({ add: ['dev-tools'] }))
    await addGithub(defaultOptions({ add: ['github'] }))
    for (const name of ['det.onnx', 'rec.onnx', 'keys.txt']) {
      await writeFile(join(projectRoot, `resource/base/model/ocr/${name}`), 'model', 'utf8')
    }
    expect((await runDoctor(projectRoot)).ok).toBe(true)
  })

  it('doctor reports VS Code settings drift with a repair command', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-vscode-doctor', add: ['dev-tools', 'github', 'vscode'] }))
    const projectRoot = join(root, 'maa-vscode-doctor')
    const settingsPath = join(projectRoot, '.vscode/settings.json')
    const settings = (await readJson(settingsPath)) as Record<string, unknown>
    settings['editor.formatOnSave'] = false
    settings['[jsonc]'] = {}
    settings['json.schemas'] = []
    await writeFile(settingsPath, JSON.stringify(settings, null, 4) + '\n', 'utf8')

    const report = await runDoctor(projectRoot)
    const output = report.lines.join('\n')

    expect(report.ok).toBe(false)
    expect(output).toContain('.vscode/settings.json editor.formatOnSave must be true')
    expect(output).toContain('.vscode/settings.json [jsonc] editor.defaultFormatter must be esbenp.prettier-vscode')
    expect(output).toContain(
      '.vscode/settings.json json.schemas must map /interface.json to ./tools/schema/interface.schema.json',
    )
    expect(output).toContain('To fix: restore the interface.json schema mapping')
  })

  it('doctor reports path and resource config drift', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-path-test' }))
    const projectRoot = join(root, 'maa-path-test')
    const interfacePath = join(projectRoot, 'interface.json')
    const interfaceJson = (await readJson(interfacePath)) as Record<string, unknown>
    interfaceJson.import = [
      './tasks/missing.json',
    ]
    await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4), 'utf8')
    await writeFile(
      join(projectRoot, 'tasks/tutorial.json'),
      JSON.stringify({ path: 'resource\\base' }, null, 4),
      'utf8',
    )
    await writeFile(
      join(projectRoot, 'maatools.config.mts'),
      `export default {
  maaVersion: 'latest',
  interfacePath: 'interface.json',
  check: {}
}
`,
      'utf8',
    )

    const report = await runDoctor(projectRoot)
    const output = report.lines.join('\n')

    expect(report.ok).toBe(false)
    expect(output).toContain('interface.json import path is missing')
    expect(output).toContain('[OK] Maa tools config fields are present.')

    await writeFile(
      join(projectRoot, 'maatools.config.mts'),
      `import { defineConfig } from '@nekosu/maa-tools'

export default defineConfig({
})
`,
      'utf8',
    )
    const defineConfigReport = await runDoctor(projectRoot)
    expect(defineConfigReport.ok).toBe(false)
    expect(defineConfigReport.lines.join('\n')).toContain(
      'maatools.config.mts must not use @nekosu/maa-tools defineConfig',
    )
    expect(defineConfigReport.lines.join('\n')).toContain('create-maa-project --sync metadata')
  })

  it('rejects interface paths outside the project root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-path-boundary-test' }))
    const projectRoot = join(root, 'maa-path-boundary-test')
    await clearPending(projectRoot)
    const outsidePath = join(root, 'outside.json')
    await writeFile(outsidePath, '{}\n', 'utf8')
    const interfacePath = join(projectRoot, 'interface.json')
    const interfaceJson = (await readJson(interfacePath)) as Record<string, unknown>

    for (const unsafePath of [
      '',
      '.',
      '../outside.json',
      outsidePath.split('\\').join('/'),
    ]) {
      interfaceJson.import = [
        unsafePath,
      ]
      await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4) + '\n', 'utf8')

      const report = await runDoctor(projectRoot)
      expect(report.ok).toBe(false)
      expect(report.lines.join('\n')).toContain(
        `interface.json import path must stay within project root: ${unsafePath}`,
      )

      await expect(
        execFileAsync(process.execPath, ['tools/build-release.mjs', '--dry-run'], { cwd: projectRoot }),
      ).rejects.toThrow('release paths must stay within the project root')
    }
  })

  it('validates welcome notice paths resolved from the language files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-welcome-notice-test' }))
    const projectRoot = join(root, 'maa-welcome-notice-test')
    const interfacePath = join(projectRoot, 'interface.json')
    const interfaceJson = (await readJson(interfacePath)) as Record<string, unknown>
    interfaceJson.languages = { zh_cn: 'locales/zh_cn.json' }
    interfaceJson.welcome = ['$Welcome.1']
    await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4) + '\n', 'utf8')
    await mkdir(join(projectRoot, 'locales'), { recursive: true })
    await writeFile(
      join(projectRoot, 'locales', 'zh_cn.json'),
      JSON.stringify({ 'Welcome.1': 'announcement/introduction.md' }, null, 4) + '\n',
      'utf8',
    )
    await mkdir(join(projectRoot, 'announcement'), { recursive: true })
    await writeFile(join(projectRoot, 'announcement', 'introduction.md'), '# notice\n', 'utf8')

    await expect(
      execFileAsync(process.execPath, ['tools/build-release.mjs', '--dry-run'], { cwd: projectRoot }),
    ).resolves.toBeDefined()

    await rm(join(projectRoot, 'announcement', 'introduction.md'))

    await expect(
      execFileAsync(process.execPath, ['tools/build-release.mjs', '--dry-run'], { cwd: projectRoot }),
    ).rejects.toThrow('release referenced path does not exist: announcement/introduction.md')
  })

  it('generated schema validation script checks local project JSON shape', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-schema-test' }))
    const projectRoot = join(root, 'maa-schema-test')

    await expect(runSchemaValidator(projectRoot)).resolves.toBeDefined()

    const interfacePath = join(projectRoot, 'interface.json')
    const interfaceJson = (await readJson(interfacePath)) as Record<string, unknown>
    interfaceJson.interface_version = 1
    await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4) + '\n', 'utf8')

    await expect(runSchemaValidator(projectRoot)).rejects.toThrow('must be equal to constant')

    interfaceJson.interface_version = 2
    interfaceJson.resource = [
      { name: 'base', path: './resource/base' },
    ]
    await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4) + '\n', 'utf8')

    await expect(runSchemaValidator(projectRoot)).rejects.toThrow('must be array')
  })

  it('generated schema validation script checks nested task JSON files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-nested-task-schema-test' }))
    const projectRoot = join(root, 'maa-nested-task-schema-test')
    const nestedTaskPath = join(projectRoot, 'tasks', 'presets', 'invalid.json')

    await mkdir(dirname(nestedTaskPath), { recursive: true })
    await writeFile(nestedTaskPath, '[]\n', 'utf8')

    await expect(runSchemaValidator(projectRoot)).rejects.toThrow('must be object')
  })

  it('checks generated interface schema baseline files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-schema-reference-test' }))
    const projectRoot = join(root, 'maa-schema-reference-test')
    await clearPending(projectRoot)
    await rm(join(projectRoot, 'tools/schema/interface.schema.json'))

    const report = await runDoctor(projectRoot)
    expect(report.ok).toBe(false)
    expect(report.lines.join('\n')).toContain('Required project file is missing: tools/schema/interface.schema.json')

    await expect(runSchemaValidator(projectRoot)).rejects.toThrow('interface.schema.json')
  })

  it('generated schema validation script accepts agent project shape', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-agent-schema-test', template: 'agent' }))
    const projectRoot = join(root, 'maa-agent-schema-test')

    await expect(runSchemaValidator(projectRoot)).resolves.toBeDefined()
  })

  it('writes the MaaFW controller type for every --controller kind', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(
      defaultOptions({ name: 'maa-controller-type-test', controllers: [...SCAFFOLD_CONTROLLER_KINDS] }),
    )
    const projectRoot = join(root, 'maa-controller-type-test')

    // `name` is the controller ID, `label` the display text, and `type` MaaFW's enum. The CLI kind
    // is that same enum, so `Adb` must not become "Android" and the wlroots target is `Linux`.
    // The generated project's own check:schema validates this file against the synced
    // upstream interface.schema.json, so an unknown type fails there too.
    expect(await readJson(join(projectRoot, 'interface.json'))).toMatchObject({
      controller: [
        { name: 'Adb', label: 'Android / Emulator', type: 'Adb', display_short_side: 720 },
        { name: 'Windows', label: 'Windows app', type: 'Win32', display_short_side: 720 },
        { name: 'PlayCover', label: 'PlayCover iOS app', type: 'PlayCover', display_short_side: 720 },
        { name: 'macOS', label: 'macOS app', type: 'MacOS', display_short_side: 720 },
        { name: 'Linux', label: 'wlroots app (Linux)', type: 'Linux', display_short_side: 720 },
        { name: 'Browser', label: 'Browser', type: 'Browser', display_short_side: 720 },
        { name: 'iOS', label: 'iOS device', type: 'IOS', display_short_side: 720 },
        { name: 'HarmonyOS', label: 'HarmonyOS device', type: 'HarmonyOS', display_short_side: 720 },
        { name: 'Gamepad', label: 'Gamepad (Windows)', type: 'Gamepad', display_short_side: 720 },
        {
          name: 'Win32ChildSession',
          label: 'Windows child session',
          type: 'Win32ChildSession',
          display_short_side: 720,
        },
      ],
    })

    await expect(runSchemaValidator(projectRoot)).resolves.toBeDefined()
  })

  it('generated release staging ships locales and rewrites agent child exec without changing source interface', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-agent-release-test', template: 'agent' }))
    const projectRoot = join(root, 'maa-agent-release-test')
    await clearPending(projectRoot)
    await mkdir(join(projectRoot, 'runtimes'), { recursive: true })
    await mkdir(join(projectRoot, 'libs/MaaAgentBinary'), { recursive: true })
    await mkdir(join(projectRoot, 'plugins'), { recursive: true })

    const interfacePath = join(projectRoot, 'interface.json')
    const sourceInterface = (await readJson(interfacePath)) as {
      $schema?: unknown
      version?: unknown
      agent?: Array<{ child_exec?: unknown; child_args?: unknown }>
      languages?: Record<string, string>
    }
    sourceInterface.languages = {
      zh_cn: 'locales/zh_cn.json',
      en_us: 'i18n/en_us.json',
    }
    await writeFile(interfacePath, JSON.stringify(sourceInterface, null, 4) + '\n', 'utf8')
    await mkdir(join(projectRoot, 'locales/agent'), { recursive: true })
    await writeFile(join(projectRoot, 'locales/zh_cn.json'), '{}\n', 'utf8')
    await writeFile(join(projectRoot, 'locales/agent/zh_cn.json'), '{}\n', 'utf8')
    await writeFile(join(projectRoot, 'locales/extra-unused.txt'), 'extra\n', 'utf8')
    await mkdir(join(projectRoot, 'i18n'), { recursive: true })
    await writeFile(join(projectRoot, 'i18n/en_us.json'), '{}\n', 'utf8')
    await mkdir(join(projectRoot, 'agent', '__pycache__'), { recursive: true })
    await writeFile(join(projectRoot, 'agent', '__pycache__', 'main.cpython-313.pyc'), 'cache', 'utf8')
    await writeFile(join(projectRoot, 'agent', 'main.pyo'), 'cache', 'utf8')

    for (const runtimePlatform of [
      'win-x64',
      'osx-arm64',
      'linux-x64',
    ]) {
      const nativeRuntimeRoot = join(projectRoot, 'runtimes', runtimePlatform, 'native')
      await mkdir(nativeRuntimeRoot, { recursive: true })
      await writeFile(join(nativeRuntimeRoot, 'MaaPiCli'), 'cli', { mode: 0o666 })
      for (const name of frameworkLibraryNamesForTest(runtimePlatform)) {
        await writeFile(join(nativeRuntimeRoot, name), 'maafw', 'utf8')
      }
      const guiRoot = join(projectRoot, '.create-maa-project/runtime/mfaa', runtimePlatform)
      await mkdir(guiRoot, { recursive: true })
      await writeFile(join(guiRoot, runtimePlatform.startsWith('win-') ? 'MFAAvalonia.exe' : 'MFAAvalonia'), 'gui', {
        mode: 0o666,
      })
      const pythonRuntimeRoot = join(projectRoot, '.create-maa-project/runtime/python', runtimePlatform)
      if (runtimePlatform.startsWith('win-')) {
        await mkdir(pythonRuntimeRoot, { recursive: true })
        await writeFile(join(pythonRuntimeRoot, 'python.exe'), 'python', 'utf8')
      } else {
        await mkdir(join(pythonRuntimeRoot, 'bin'), { recursive: true })
        await writeFile(join(pythonRuntimeRoot, 'bin/python3'), 'python', 'utf8')
      }
      const wheelMaaBin = wheelMaaBinPath(pythonRuntimeRoot, runtimePlatform)
      await mkdir(wheelMaaBin, { recursive: true })
      await writeFile(join(wheelMaaBin, 'MaaFramework.dll'), 'wheel-copy', 'utf8')

      await expect(
        execFileAsync(
          process.execPath,
          [
            'tools/build-release.mjs',
          ],
          {
            cwd: projectRoot,
            env: {
              ...process.env,
              GITHUB_REF_NAME: 'v2.0.0',
              CREATE_MAA_PROJECT_RUNTIME_PLATFORM: runtimePlatform,
            },
          },
        ),
      ).resolves.toBeDefined()

      const packageInterface = (await readJson(join(projectRoot, 'dist/package-mfaa/interface.json'))) as {
        $schema?: unknown
        version?: unknown
        agent?: Array<{ child_exec?: unknown; child_args?: unknown }>
        languages?: Record<string, string>
      }
      const expectedChildExec = runtimePlatform.startsWith('win-') ? 'python/python.exe' : 'python/bin/python3'

      expect(packageInterface.$schema).toBeUndefined()
      expect(packageInterface.version).toBe('v2.0.0')
      expect(packageInterface.agent?.[0]?.child_exec).toBe(expectedChildExec)
      expect(packageInterface.agent?.[0]?.child_args).toEqual(['-u', 'agent/main.py'])
      expect(sourceInterface.agent?.[0]?.child_args).not.toEqual(packageInterface.agent?.[0]?.child_args)
      const packagedEntry = await readFile(join(projectRoot, 'dist/package-mfaa', 'agent/main.py'), 'utf8')
      expect(packagedEntry).toContain('Python >=3.13,<3.14 is required')
      expect(await pathExists(join(projectRoot, 'dist/package-mfaa/agent/__pycache__'))).toBe(false)
      expect(await pathExists(join(projectRoot, 'dist/package-mfaa/agent/main.pyo'))).toBe(false)
      expect(packageInterface.languages).toEqual(sourceInterface.languages)
      for (const relativePath of [
        'locales/zh_cn.json',
        'locales/agent/zh_cn.json',
        'locales/extra-unused.txt',
        'i18n/en_us.json',
      ]) {
        expect(await pathExists(join(projectRoot, 'dist/package-mfaa', relativePath))).toBe(true)
      }
      // Every platform ships the interpreter with the dependencies preinstalled: no
      // wheelhouse inputs and no runtime install.
      expect(await pathExists(join(projectRoot, 'dist/package-mfaa', expectedChildExec))).toBe(true)
      expect(await pathExists(join(projectRoot, 'dist/package-mfaa/requirements.txt'))).toBe(false)
      expect(await pathExists(join(projectRoot, 'dist/package-mfaa/deps'))).toBe(false)
      // The wheel copy is stripped; the Agent loads the copy the GUI ships next to it.
      expect(await pathExists(wheelMaaBinPath(join(projectRoot, 'dist/package-mfaa/python'), runtimePlatform))).toBe(
        false,
      )
      expect(
        await pathExists(join(projectRoot, 'dist/package-mfaa/python/.create-maa-project-requirements.sha256')),
      ).toBe(false)
      if (!runtimePlatform.startsWith('win-') && process.platform !== 'win32') {
        expect(
          (
            await stat(
              join(projectRoot, 'dist/package-mfaa', mfaaEntrypointForTest('maa-agent-release-test', runtimePlatform)),
            )
          ).mode & 0o111,
        ).not.toBe(0)
        expect(
          (await stat(join(projectRoot, 'dist/package-mfaa/runtimes', runtimePlatform, 'native/MaaPiCli'))).mode &
            0o111,
        ).not.toBe(0)
      }
    }

    expect(sourceInterface.$schema).toBeUndefined()
    expect(sourceInterface.version).toBe('v0.1.0')
  })

  it('generated release staging keeps the platform agent command for MXU packages', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-mxu-release-test', template: 'agent' }))
    const projectRoot = join(root, 'maa-mxu-release-test')
    await clearPending(projectRoot)

    const configPath = join(projectRoot, 'maa-project.json')
    const projectConfig = (await readJson(configPath)) as { runtime?: Record<string, unknown> }
    projectConfig.runtime = {
      mfa: { enabled: false },
      mxu: { enabled: true },
    }
    await writeFile(configPath, JSON.stringify(projectConfig, null, 4) + '\n', 'utf8')

    for (const runtimePlatform of [
      'win-x64',
      'osx-arm64',
      'linux-x64',
    ]) {
      const nativeRuntimeRoot = join(projectRoot, 'runtimes', runtimePlatform, 'native')
      await mkdir(nativeRuntimeRoot, { recursive: true })
      for (const name of frameworkLibraryNamesForTest(runtimePlatform)) {
        await writeFile(join(nativeRuntimeRoot, name), 'maafw', 'utf8')
      }
      await mkdir(join(projectRoot, 'libs/MaaAgentBinary'), { recursive: true })
      const guiRoot = join(projectRoot, '.create-maa-project/runtime/mxu', runtimePlatform)
      await mkdir(guiRoot, { recursive: true })
      if (runtimePlatform.startsWith('osx-')) {
        // MXU 2.10 ships macOS as mxu.app/Contents/MacOS/mxu; the release build lifts the binary
        // out of the bundle into the flat portable layout.
        const bundleMacosDir = join(guiRoot, 'mxu.app/Contents/MacOS')
        await mkdir(bundleMacosDir, { recursive: true })
        await writeFile(join(bundleMacosDir, 'mxu'), 'gui', { mode: 0o666 })
      } else {
        await writeFile(join(guiRoot, runtimePlatform.startsWith('win-') ? 'mxu.exe' : 'mxu'), 'gui', {
          mode: 0o666,
        })
      }
      const pythonRuntimeRoot = join(projectRoot, '.create-maa-project/runtime/python', runtimePlatform)
      if (runtimePlatform.startsWith('win-')) {
        await mkdir(pythonRuntimeRoot, { recursive: true })
        await writeFile(join(pythonRuntimeRoot, 'python.exe'), 'python', 'utf8')
      } else {
        await mkdir(join(pythonRuntimeRoot, 'bin'), { recursive: true })
        await writeFile(join(pythonRuntimeRoot, 'bin/python3'), 'python', 'utf8')
      }
      const wheelMaaBin = wheelMaaBinPath(pythonRuntimeRoot, runtimePlatform)
      await mkdir(wheelMaaBin, { recursive: true })
      await writeFile(join(wheelMaaBin, 'MaaFramework.dll'), 'wheel-copy', 'utf8')

      await expect(
        execFileAsync(
          process.execPath,
          [
            'tools/build-release.mjs',
            '--release-tag',
            'v2.0.0',
          ],
          {
            cwd: projectRoot,
            env: {
              ...process.env,
              // No GITHUB_REF_NAME: --release-tag is what lets a package smoke build staging
              // packages on a branch.
              GITHUB_REF_NAME: undefined,
              CREATE_MAA_PROJECT_RUNTIME_PLATFORM: runtimePlatform,
            },
          },
        ),
      ).resolves.toBeDefined()

      const packageRoot = join(projectRoot, 'dist/package-mxu')
      // The GUI executable always lands flat at the package root; on macOS it is lifted out of
      // mxu.app and the bundle directory must not survive into the package.
      expect(
        await pathExists(
          join(packageRoot, runtimePlatform.startsWith('win-') ? 'maa-mxu-release-test.exe' : 'maa-mxu-release-test'),
        ),
      ).toBe(true)
      expect(await pathExists(join(packageRoot, 'mxu.app'))).toBe(false)
      const packageInterface = (await readJson(join(packageRoot, 'interface.json'))) as {
        title?: unknown
        agent?: Array<{ child_exec?: unknown; child_args?: unknown }>
      }
      const expectedChildExec = runtimePlatform.startsWith('win-') ? 'python/python.exe' : 'python/bin/python3'

      // The build no longer rewrites `title`: the client falls back to the protocol default
      // (`name` + `version`), and a project's own — possibly translated — `title` reaches it as-is.
      expect(packageInterface.title).toBeUndefined()
      expect(packageInterface.agent?.[0]?.child_exec).toBe(expectedChildExec)
      // The MXU GUI config must not re-declare the Agent command: prepareReleaseInterface owns it.
      expect(packageInterface.agent?.[0]?.child_args).toEqual(['-u', 'agent/main.py'])
      // MXU packages use the maafw layout instead of top-level runtimes/libs/plugins
      for (const relativePath of [
        'runtimes',
        'libs',
        'plugins',
      ]) {
        expect(await pathExists(join(packageRoot, relativePath))).toBe(false)
      }
      expect(await pathExists(join(packageRoot, 'maafw'))).toBe(true)
      expect(await pathExists(join(packageRoot, expectedChildExec))).toBe(true)
      expect(await pathExists(join(packageRoot, 'requirements.txt'))).toBe(false)
      expect(await pathExists(join(packageRoot, 'deps'))).toBe(false)
      expect(await pathExists(wheelMaaBinPath(join(packageRoot, 'python'), runtimePlatform))).toBe(false)
    }
  })

  it('doctor reports missing required project files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-missing-managed' }))
    const projectRoot = join(root, 'maa-missing-managed')
    await rm(join(projectRoot, 'tools/validate-schema.mjs'))

    const report = await runDoctor(projectRoot)
    const output = report.lines.join('\n')

    expect(report.ok).toBe(false)
    expect(output).toContain('Required project file is missing: tools/validate-schema.mjs')
    expect(output).toContain('create-maa-project --add dev-tools')
  })

  it('doctor warns about a leftover Agent bootstrap without failing the project', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-bootstrap-leftover', template: 'agent', skipDownload: true }))
    const projectRoot = join(root, 'maa-bootstrap-leftover')
    await clearPending(projectRoot)

    const before = await runDoctor(projectRoot)
    expect(before.lines.join('\n')).not.toContain('agent/bootstrap.py')

    // Projects created before the bundled runtime landed still carry the file; it is unused,
    // so the report tells the user to delete it without marking the project as broken.
    await writeFile(join(projectRoot, 'agent/bootstrap.py'), '# legacy bootstrap\n', 'utf8')
    const after = await runDoctor(projectRoot)
    const output = after.lines.join('\n')

    expect(after.ok).toBe(before.ok)
    expect(output).toContain('[WARN] agent/bootstrap.py is obsolete')
    expect(output).toContain('delete agent/bootstrap.py')
    expect(output).not.toContain('Required Python Agent file is missing: agent/bootstrap.py')
    expect(after.checks).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'python-tooling', status: 'pass' })]),
    )
  })

  it('doctor reports a missing pnpm lockfile', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-pnpm-lock-test' }))
    const projectRoot = join(root, 'maa-pnpm-lock-test')
    await clearPending(projectRoot, { writePnpmLock: false })

    const report = await runDoctor(projectRoot)
    const output = report.lines.join('\n')

    expect(report.ok).toBe(false)
    expect(output).toContain('pnpm-lock.yaml is missing')
    expect(output).toContain('To fix: pnpm install')
  })

  it('doctor reports Python Agent source, version, and dependency drift', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-python-doctor', template: 'agent', skipDownload: true }))
    const projectRoot = join(root, 'maa-python-doctor')
    await clearPending(projectRoot)
    await rm(join(projectRoot, 'agent/main.py'))
    await rm(join(projectRoot, 'requirements.txt'))
    await writeFile(join(projectRoot, '.python-version'), '3.12\n', 'utf8')
    const pyprojectPath = join(projectRoot, 'pyproject.toml')
    await writeFile(
      pyprojectPath,
      (await readFile(pyprojectPath, 'utf8')).replace('requires-python = ">=3.13,<3.14"', 'requires-python = ">=3.12"'),
      'utf8',
    )

    const report = await runDoctor(projectRoot)
    const output = report.lines.join('\n')

    expect(report.ok).toBe(false)
    expect(report.checks).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'python-tooling', status: 'fail' })]),
    )
    expect(output).toContain('Required Python Agent file is missing: agent/main.py')
    expect(output).toContain('Required Python dependency file is missing: requirements.txt')
    expect(output).toContain('.python-version must match python.recommendedPython (3.13)')
    expect(output).toContain('pyproject.toml requires-python must match python.requiresPython (>=3.13,<3.14)')
    expect(output).toContain('create-maa-project --add agent')
    expect(output).toContain('create-maa-project --update python-deps')

    process.chdir(projectRoot)
    const repair = await addAgent(defaultOptions({ add: ['agent'] }))
    expect(repair.written).toEqual(expect.arrayContaining(['.python-version', 'pyproject.toml', 'agent/main.py']))
    expect(await readFile(join(projectRoot, '.python-version'), 'utf8')).toBe('3.13\n')
    expect(await readFile(pyprojectPath, 'utf8')).toContain('requires-python = ">=3.13,<3.14"')
    expect(await pathExists(join(projectRoot, 'agent/main.py'))).toBe(true)
    expect(await pathExists(join(projectRoot, 'requirements.txt'))).toBe(false)

    const remainingReport = await runDoctor(projectRoot)
    const remainingOutput = remainingReport.lines.join('\n')
    expect(remainingOutput).not.toContain('create-maa-project --add agent')
    expect(remainingOutput).toContain('create-maa-project --update python-deps')
  })

  it('re-running --add agent rewrites managed files that drifted from the template', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-agent-refresh', template: 'agent', skipDownload: true }))
    const projectRoot = join(root, 'maa-agent-refresh')
    await clearPending(projectRoot)

    // A project created before maafw_paths existed: main.py predates the resolver call, the
    // once-owned custom schema carries a project extension, and pyproject.toml lists an extra
    // dependency the project added itself.
    const mainPath = join(projectRoot, 'agent/main.py')
    const staleMain = (await readFile(mainPath, 'utf8'))
      .split('\n')
      .filter((line) => !line.includes('ensure_maafw_binary_path') && !line.includes('from maafw_paths import'))
      .join('\n')
    expect(staleMain).not.toContain('ensure_maafw_binary_path')
    await writeFile(mainPath, staleMain, 'utf8')
    const customSchemaPath = join(projectRoot, 'tools/schema/custom.action.schema.json')
    const customSchema = await readFile(customSchemaPath, 'utf8')
    await writeFile(customSchemaPath, `${customSchema}\n`, 'utf8')
    const pyprojectPath = join(projectRoot, 'pyproject.toml')
    await writeFile(
      pyprojectPath,
      (await readFile(pyprojectPath, 'utf8')).replace('    "maafw",\n', '    "maafw",\n    "requests",\n'),
      'utf8',
    )

    process.chdir(projectRoot)
    const repair = await addAgent(defaultOptions({ add: ['agent'] }))

    expect(repair.written).toContain('agent/main.py')
    expect(await readFile(mainPath, 'utf8')).toContain('ensure_maafw_binary_path(project_root_dir)')
    expect(await readFile(pyprojectPath, 'utf8')).toContain('"requests",')
    expect(await readFile(customSchemaPath, 'utf8')).toBe(`${customSchema}\n`)
    expect(repair.written).not.toContain('tools/schema/custom.action.schema.json')
    expect(repair.written).not.toContain('pyproject.toml')
    expect(repair.written).not.toContain('.python-version')
  })

  it('updates schema files explicitly without creating project lock state', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-schema-update' }))
    const projectRoot = join(root, 'maa-schema-update')
    const schemaPath = join(projectRoot, 'tools/schema/interface.schema.json')
    const expected = await readFile(schemaPath, 'utf8')
    await writeFile(schemaPath, '{}\n', 'utf8')
    process.chdir(projectRoot)

    const result = await recordUpdateRequests(
      defaultOptions({
        update: [
          'schema',
        ],
      }),
    )

    expect(await readFile(schemaPath, 'utf8')).toBe(expected)
    expect(result.written).toContain('tools/schema/interface.schema.json')
    expect(result.pending).toEqual([])
    expect(await pathExists(join(projectRoot, 'maa-project.lock.json'))).toBe(false)
  })

  it('records remote asset update requests as pending and rejects update all', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-update-test' }))
    process.chdir(join(root, 'maa-update-test'))

    const result = await recordUpdateRequests(
      defaultOptions({
        update: [
          'maafw',
          'runtime:mfa',
        ],
      }),
      {
        productManifestResolver: async () => undefined,
      },
    )

    expect(result.pending).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'runtime',
          command: 'create-maa-project --update runtime:mfa',
        }),
        expect.objectContaining({
          kind: 'maafw',
          command: 'create-maa-project --update maafw',
        }),
      ]),
    )
    await expect(
      recordUpdateRequests(
        defaultOptions({
          update: [
            'all',
          ],
        }),
      ),
    ).rejects.toThrow('--update all is not supported')
  })

  it('copies explicitly mapped OCR submodule files within the configured roots', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(minimalOptions({ name: 'maa-ocr-submodule' }))
    const projectRoot = join(root, 'maa-ocr-submodule')
    const submoduleRoot = join(projectRoot, 'vendor/ocr-assets')
    await mkdir(join(submoduleRoot, 'models'), { recursive: true })
    await writeFile(join(submoduleRoot, 'models/det.onnx'), 'verified detector', 'utf8')
    const config = await readProjectConfig(projectRoot)
    config.ocr = {
      source: 'submodule',
      submodulePath: 'vendor/ocr-assets',
      files: {
        'det.onnx': 'models/det.onnx',
      },
    }
    await writeFile(join(projectRoot, 'maa-project.json'), `${JSON.stringify(config, null, 4)}\n`, 'utf8')
    process.chdir(projectRoot)

    const result = await recordUpdateRequests(
      defaultOptions({
        update: [
          'ocr-models',
        ],
      }),
    )

    expect(await readFile(join(projectRoot, 'resource/base/model/ocr/det.onnx'), 'utf8')).toBe('verified detector')
    expect(result.written).toContain('resource/base/model/ocr/det.onnx')
    expect(result.backupId).toBeTruthy()

    const restoreResult = await restoreBackup(projectRoot, result.backupId as string)

    expect(restoreResult.backupId).toBeTruthy()
    await expect(readFile(join(projectRoot, 'resource/base/model/ocr/det.onnx'), 'utf8')).resolves.toBe('')
  })

  it('rejects OCR submodule source and destination paths outside their allowed roots', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(minimalOptions({ name: 'maa-ocr-traversal' }))
    const projectRoot = join(root, 'maa-ocr-traversal')
    const submoduleRoot = join(projectRoot, 'vendor/ocr-assets')
    await mkdir(submoduleRoot, { recursive: true })
    await writeFile(join(submoduleRoot, 'safe.onnx'), 'safe source', 'utf8')
    await writeFile(join(projectRoot, 'secret.onnx'), 'project secret', 'utf8')
    const outsidePath = join(projectRoot, 'outside.txt')
    await writeFile(outsidePath, 'keep me', 'utf8')
    const config = await readProjectConfig(projectRoot)
    config.ocr = {
      source: 'submodule',
      submodulePath: 'vendor/ocr-assets',
      files: {
        'keys.txt': '../secret.onnx',
      },
    }
    await writeFile(join(projectRoot, 'maa-project.json'), `${JSON.stringify(config, null, 4)}\n`, 'utf8')
    process.chdir(projectRoot)
    const options = defaultOptions({
      update: [
        'ocr-models',
      ],
    })

    await expect(recordUpdateRequests(options)).rejects.toThrow('must be a project-relative path')

    config.ocr.files = {
      '../../../../outside.txt': 'safe.onnx',
    }
    await writeFile(join(projectRoot, 'maa-project.json'), `${JSON.stringify(config, null, 4)}\n`, 'utf8')
    await expect(recordUpdateRequests(options)).rejects.toThrow('must be a single file name')
    expect(await readFile(outsidePath, 'utf8')).toBe('keep me')
  })

  it('resolves MaaFramework, MFAAvalonia, and Python assets from GitHub release metadata', async () => {
    const mfa = await resolveProductAssetManifestFromGithubRelease(
      { product: 'MFAAvalonia', channel: 'stable', version: '', platform: 'win-x64' },
      {
        fetchJson: async (url, options) => {
          expect(url).toBe('https://api.github.com/repos/MaaXYZ/MFAAvalonia/releases/latest')
          expect(options.headers.Accept).toBe('application/vnd.github+json')
          return {
            tag_name: 'v2.12.1',
            assets: [
              {
                name: 'MFAAvalonia-v2.12.1-win-x64.zip',
                browser_download_url:
                  'https://github.com/MaaXYZ/MFAAvalonia/releases/download/v2.12.1/MFAAvalonia-v2.12.1-win-x64.zip',
                digest: `sha256:${'a'.repeat(64)}`,
                size: 94025878,
              },
              {
                name: 'MFAAvalonia-v2.12.1-android-arm64.zip',
                browser_download_url: 'https://example.test/android.zip',
                digest: `sha256:${'b'.repeat(64)}`,
                size: 1,
              },
            ],
          }
        },
      },
    )

    expect(mfa).toMatchObject({
      product: 'MFAAvalonia',
      tag: 'v2.12.1',
      platform: 'win-x64',
      assets: [
        {
          path: '.create-maa-project/runtime/mfaa/win-x64/MFAAvalonia-v2.12.1-win-x64.zip',
          sha256: 'a'.repeat(64),
          extract: {
            product: 'MFAAvalonia',
            platform: 'win-x64',
            format: 'zip',
          },
        },
      ],
    })

    const maafw = await resolveProductAssetManifestFromGithubRelease(
      { product: 'MaaFramework', channel: 'beta', version: 'v5.10.5', platform: 'linux-x64' },
      {
        fetchJson: async (url) => {
          expect(url).toBe('https://api.github.com/repos/MaaXYZ/MaaFramework/releases/tags/v5.10.5')
          return {
            tag_name: 'v5.10.5',
            assets: [
              {
                name: 'MAA-linux-x86_64-v5.10.5.zip',
                browser_download_url:
                  'https://github.com/MaaXYZ/MaaFramework/releases/download/v5.10.5/MAA-linux-x86_64-v5.10.5.zip',
                digest: `sha256:${'c'.repeat(64)}`,
                size: 70450783,
              },
            ],
          }
        },
      },
    )

    expect(maafw).toMatchObject({
      product: 'MaaFramework',
      tag: 'v5.10.5',
      platform: 'linux-x64',
      assets: [
        {
          path: 'plugins/linux-x64/MAA-linux-x86_64-v5.10.5.zip',
          sha256: 'c'.repeat(64),
          extract: {
            product: 'MaaFramework',
            platform: 'linux-x64',
            format: 'zip',
          },
        },
      ],
    })

    const beta = await resolveProductAssetManifestFromGithubRelease(
      { product: 'MaaFramework', channel: 'beta', version: '', platform: 'linux-x64' },
      {
        fetchJson: async (url) => {
          expect(url).toBe('https://api.github.com/repos/MaaXYZ/MaaFramework/releases?per_page=100')
          return [
            { tag_name: 'v5.11.0-alpha.1', prerelease: true, assets: [] },
            {
              tag_name: 'v5.11.0-rc.1',
              prerelease: true,
              assets: [
                {
                  name: 'MAA-linux-x86_64-v5.11.0-rc.1.zip',
                  browser_download_url: 'https://example.test/maafw-rc.zip',
                  digest: `sha256:${'f'.repeat(64)}`,
                  size: 1,
                },
              ],
            },
          ]
        },
      },
    )

    expect(beta).toMatchObject({ tag: 'v5.11.0-rc.1', channel: 'beta' })

    // `uv export` writes the PEP 440-normalized form; the release tag keeps the released one, so a
    // pinned beta is retried in the expanded spelling before the resolver gives up.
    const pinnedBeta = await resolveProductAssetManifestFromGithubRelease(
      { product: 'MaaFramework', channel: 'stable', version: '5.15.0b1', platform: 'linux-x64' },
      {
        fetchJson: async (url) => {
          if (url !== 'https://api.github.com/repos/MaaXYZ/MaaFramework/releases/tags/v5.15.0-beta.1') {
            throw new Error(`HTTP 404: ${url}`)
          }
          return {
            tag_name: 'v5.15.0-beta.1',
            assets: [
              {
                name: 'MAA-linux-x86_64-v5.15.0-beta.1.zip',
                browser_download_url: 'https://example.test/maafw-pinned-beta.zip',
                digest: `sha256:${'a'.repeat(64)}`,
                size: 1,
              },
            ],
          }
        },
      },
    )

    expect(pinnedBeta).toMatchObject({ tag: 'v5.15.0-beta.1' })

    const tagOnly = await resolveProductReleaseTag(
      { product: 'MaaFramework', channel: 'beta' },
      {
        fetchJson: async (url) => {
          expect(url).toBe('https://api.github.com/repos/MaaXYZ/MaaFramework/releases?per_page=100')
          return [
            { tag_name: 'v5.15.0-beta.1', prerelease: true, assets: [] },
            { tag_name: 'v5.14.3', prerelease: false, assets: [] },
          ]
        },
      },
    )

    expect(tagOnly).toEqual({ tag: 'v5.15.0-beta.1', version: '5.15.0-beta.1' })

    const python = await resolveProductAssetManifestFromGithubRelease(
      { product: 'Python', channel: '20260610', platform: 'osx-arm64' },
      {
        fetchJson: async (url) => {
          expect(url).toBe('https://api.github.com/repos/astral-sh/python-build-standalone/releases/tags/20260610')
          return {
            tag_name: '20260610',
            assets: [
              {
                name: 'cpython-3.13.14+20260610-aarch64-apple-darwin-install_only_stripped.tar.gz',
                browser_download_url:
                  'https://github.com/astral-sh/python-build-standalone/releases/download/20260610/cpython-3.13.14+20260610-aarch64-apple-darwin-install_only_stripped.tar.gz',
                digest: `sha256:${'d'.repeat(64)}`,
                size: 25135839,
              },
              {
                name: 'cpython-3.13.14+20260610-aarch64-apple-darwin-freethreaded-install_only_stripped.tar.gz',
                browser_download_url: 'https://example.test/freethreaded.tar.gz',
                digest: `sha256:${'e'.repeat(64)}`,
                size: 1,
              },
              {
                name: 'cpython-3.12.20+20260610-aarch64-apple-darwin-install_only_stripped.tar.gz',
                browser_download_url: 'https://example.test/py312.tar.gz',
                digest: `sha256:${'f'.repeat(64)}`,
                size: 1,
              },
            ],
          }
        },
      },
    )

    expect(python).toMatchObject({
      product: 'Python',
      tag: '20260610',
      platform: 'osx-arm64',
      assets: [
        {
          path: '.create-maa-project/runtime/python/osx-arm64/cpython-3.13.14+20260610-aarch64-apple-darwin-install_only_stripped.tar.gz',
          sha256: 'd'.repeat(64),
          extract: {
            product: 'Python',
            platform: 'osx-arm64',
            format: 'tar.gz',
          },
        },
      ],
    })

    const linuxPython = await resolveProductAssetManifestFromGithubRelease(
      { product: 'Python', channel: '20260610', platform: 'linux-arm64' },
      {
        fetchJson: async () => ({
          tag_name: '20260610',
          assets: [
            {
              name: 'cpython-3.13.14+20260610-aarch64-unknown-linux-gnu-install_only_stripped.tar.gz',
              browser_download_url: 'https://example.test/linux.tar.gz',
              digest: `sha256:${'a'.repeat(64)}`,
              size: 27111312,
            },
            {
              name: 'cpython-3.13.14+20260610-aarch64-unknown-linux-gnu-freethreaded-install_only_stripped.tar.gz',
              browser_download_url: 'https://example.test/linux-freethreaded.tar.gz',
              digest: `sha256:${'b'.repeat(64)}`,
              size: 1,
            },
          ],
        }),
      },
    )

    // Linux bundles the same standalone runtime as macOS; the freethreaded build stays filtered.
    expect(linuxPython).toMatchObject({
      product: 'Python',
      tag: '20260610',
      platform: 'linux-arm64',
      assets: [
        {
          path: '.create-maa-project/runtime/python/linux-arm64/cpython-3.13.14+20260610-aarch64-unknown-linux-gnu-install_only_stripped.tar.gz',
          sha256: 'a'.repeat(64),
          extract: {
            product: 'Python',
            platform: 'linux-arm64',
            format: 'tar.gz',
          },
        },
      ],
    })

    await withEnvironment(
      {
        GITHUB_ACTIONS: 'true',
        CREATE_MAA_PROJECT_RUNTIME_PLATFORM: undefined,
        CREATE_MAA_PROJECT_PLATFORM: undefined,
      },
      async () => {
        await expect(
          resolveProductAssetManifestFromGithubRelease(
            { product: 'Python', channel: 'latest' },
            {
              fetchJson: async () => {
                throw new Error('should not fetch without explicit platform')
              },
            },
          ),
        ).rejects.toThrow('Runtime platform must be explicit in GitHub Actions')
      },
    )
  })

  it('resolves a pinned MaaFramework release written without the v prefix', async () => {
    const requested: string[] = []
    const manifest = await resolveProductAssetManifestFromGithubRelease(
      { product: 'MaaFramework', channel: 'stable', version: '5.10.5', platform: 'linux-x64' },
      {
        fetchJson: async (url) => {
          requested.push(url)
          if (!url.endsWith('/tags/v5.10.5')) {
            throw new Error(`Failed to resolve GitHub release ${url}: HTTP 404`)
          }
          return {
            tag_name: 'v5.10.5',
            assets: [
              {
                name: 'MAA-linux-x86_64-v5.10.5.zip',
                browser_download_url:
                  'https://github.com/MaaXYZ/MaaFramework/releases/download/v5.10.5/MAA-linux-x86_64-v5.10.5.zip',
                digest: `sha256:${'c'.repeat(64)}`,
                size: 70450783,
              },
            ],
          }
        },
      },
    )

    expect(requested).toEqual([
      'https://api.github.com/repos/MaaXYZ/MaaFramework/releases/tags/5.10.5',
      'https://api.github.com/repos/MaaXYZ/MaaFramework/releases/tags/v5.10.5',
    ])
    expect(manifest).toMatchObject({
      product: 'MaaFramework',
      tag: 'v5.10.5',
      platform: 'linux-x64',
      assets: [
        {
          path: 'plugins/linux-x64/MAA-linux-x86_64-v5.10.5.zip',
        },
      ],
    })
  })

  it('reports the pinned spelling when neither a tag nor its v-prefixed form resolves', async () => {
    const requested: string[] = []
    await expect(
      resolveProductAssetManifestFromGithubRelease(
        { product: 'MaaFramework', channel: 'stable', version: '5.10.5', platform: 'linux-x64' },
        {
          fetchJson: async (url) => {
            requested.push(url)
            throw new Error(`Failed to resolve GitHub release ${url}: HTTP 404`)
          },
        },
      ),
    ).rejects.toThrow('releases/tags/5.10.5: HTTP 404')
    expect(requested).toEqual([
      'https://api.github.com/repos/MaaXYZ/MaaFramework/releases/tags/5.10.5',
      'https://api.github.com/repos/MaaXYZ/MaaFramework/releases/tags/v5.10.5',
    ])
  })

  it('extracts MFAAvalonia archives into the GUI release input layout and preserves executable bits', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-runtime-archive-update' }))
    const projectRoot = join(root, 'maa-runtime-archive-update')
    process.chdir(projectRoot)

    const archive = createTarGzArchive([
      {
        path: 'MFAAvalonia-v1/MFAAvalonia',
        content: Buffer.from('runner'),
        mode: 0o755,
      },
      {
        path: 'MFAAvalonia-v1/libhostfxr.so',
        content: Buffer.from('library'),
        mode: 0o644,
      },
    ])

    const result = await recordUpdateRequests(
      defaultOptions({
        update: [
          'runtime:mfa',
        ],
      }),
      {
        productManifestResolver: async () => ({
          schemaVersion: 1,
          product: 'MFAAvalonia',
          version: 'v1',
          assets: [
            {
              path: '.create-maa-project/runtime/mfaa/linux-x64/MFAAvalonia-v1-linux-x64.tar.gz',
              url: 'https://example.test/MFAAvalonia-v1-linux-x64.tar.gz',
              sha256: sha256(archive),
              size: archive.byteLength,
              extract: {
                product: 'MFAAvalonia',
                platform: 'linux-x64',
                format: 'tar.gz',
              },
            },
          ],
        }),
        assetDownloader: async () => archive,
      },
    )

    expect(result.pending.some((item) => item.kind === 'runtime')).toBe(false)
    expect(result.written).toEqual(
      expect.arrayContaining([
        '.create-maa-project/runtime/mfaa/linux-x64/MFAAvalonia',
        '.create-maa-project/runtime/mfaa/linux-x64/libhostfxr.so',
      ]),
    )
    expect(await readFile(join(projectRoot, '.create-maa-project/runtime/mfaa/linux-x64/MFAAvalonia'), 'utf8')).toBe(
      'runner',
    )
    if (process.platform !== 'win32') {
      expect(
        (await stat(join(projectRoot, '.create-maa-project/runtime/mfaa/linux-x64/MFAAvalonia'))).mode & 0o111,
      ).not.toBe(0)
    }
  })

  it('maps MaaFramework archive contents into agent binary and plugin directories', async () => {
    const archive = createTarGzArchive([
      {
        path: 'MAA/bin/MaaAgentBinary',
        content: Buffer.from('agent'),
        mode: 0o755,
      },
      {
        path: 'MAA/bin/libMaaCore.so',
        content: Buffer.from('core'),
        mode: 0o755,
      },
      {
        path: 'MAA/share/MaaAgentBinary/MaaAgentServer',
        content: Buffer.from('server'),
        mode: 0o755,
      },
      {
        path: 'MAA/bin/plugins/libMaaPlugin.so',
        content: Buffer.from('plugin'),
        mode: 0o644,
      },
    ])

    const assets = await downloadProjectManifestAssets(
      {
        schemaVersion: 1,
        product: 'MaaFramework',
        assets: [
          {
            path: 'plugins/linux-x64/MAA-linux-x86_64-v5.10.5.tar.gz',
            url: 'https://example.test/maa.tar.gz',
            sha256: sha256(archive),
            size: archive.byteLength,
            extract: {
              product: 'MaaFramework',
              platform: 'linux-x64',
              format: 'tar.gz',
            },
          },
        ],
      },
      {
        downloader: async () => archive,
        allowedPathPrefixes: [
          '.create-maa-project/runtime/',
          'runtimes/',
          'libs/',
          'plugins/',
        ],
      },
    )

    expect(assets.map((asset) => asset.path).sort()).toEqual([
      'libs/MaaAgentBinary/MaaAgentServer',
      'plugins/linux-x64/libMaaPlugin.so',
      'runtimes/linux-x64/native/MaaAgentBinary',
      'runtimes/linux-x64/native/libMaaCore.so',
    ])
  })

  it('rejects conflicting target files across project archives', async () => {
    const first = createZipArchive([{ path: 'MFAAvalonia.exe', content: Buffer.from('first') }])
    const second = createZipArchive([{ path: 'MFAAvalonia.exe', content: Buffer.from('second') }])

    await expect(
      downloadProjectManifestAssets(
        {
          schemaVersion: 1,
          product: 'MFAAvalonia',
          assets: [
            {
              path: '.create-maa-project/runtime/downloads/first.zip',
              url: 'https://example.test/first.zip',
              sha256: sha256(first),
              size: first.byteLength,
              extract: { product: 'MFAAvalonia', platform: 'win-x64', format: 'zip' },
            },
            {
              path: '.create-maa-project/runtime/downloads/second.zip',
              url: 'https://example.test/second.zip',
              sha256: sha256(second),
              size: second.byteLength,
              extract: { product: 'MFAAvalonia', platform: 'win-x64', format: 'zip' },
            },
          ],
        },
        {
          downloader: async (url) => (url.endsWith('first.zip') ? first : second),
          allowedPathPrefixes: ['.create-maa-project/runtime/'],
        },
      ),
    ).rejects.toThrow(
      'Project assets contain conflicting content for .create-maa-project/runtime/mfaa/win-x64/MFAAvalonia.exe.',
    )
  })

  it('downloads MFA runtime assets from a product manifest and clears runtime pending', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-runtime-update' }))
    const projectRoot = join(root, 'maa-runtime-update')
    process.chdir(projectRoot)

    const assets = new Map([
      [
        'https://example.test/MFAAvalonia.exe',
        Buffer.from('runtime'),
      ],
      [
        'https://example.test/MaaAgentBinary',
        Buffer.from('agent'),
      ],
      [
        'https://example.test/plugin.dll',
        Buffer.from('plugin'),
      ],
    ])
    const progress: string[] = []
    const requests: Array<{ product: string; channel?: string }> = []
    const result = await recordUpdateRequests(
      defaultOptions({
        update: [
          'runtime:mfa',
        ],
      }),
      {
        productManifestResolver: async (request) => {
          requests.push(request)
          return {
            schemaVersion: 1,
            product: 'MFAAvalonia',
            version: 'v1.2.3',
            assets: [
              {
                path: '.create-maa-project/runtime/mfaa/win-x64/MFAAvalonia.exe',
                url: 'https://example.test/MFAAvalonia.exe',
                sha256: sha256(assets.get('https://example.test/MFAAvalonia.exe') as Buffer),
                size: 7,
              },
              {
                path: 'libs/MaaAgentBinary/MaaAgentBinary',
                url: 'https://example.test/MaaAgentBinary',
                sha256: sha256(assets.get('https://example.test/MaaAgentBinary') as Buffer),
                size: 5,
              },
              {
                path: 'plugins/win-x64/plugin.dll',
                url: 'https://example.test/plugin.dll',
                sha256: sha256(assets.get('https://example.test/plugin.dll') as Buffer),
                size: 6,
              },
            ],
          }
        },
        assetDownloader: async (url) => {
          const content = assets.get(url)
          if (!content) throw new Error(`unexpected URL: ${url}`)
          return content
        },
        onProgress: (message) => progress.push(message),
      },
    )

    expect(requests).toEqual([
      { product: 'MFAAvalonia', channel: 'stable', version: '' },
    ])
    expect(result.written).toEqual(
      expect.arrayContaining([
        '.create-maa-project/runtime/mfaa/win-x64/MFAAvalonia.exe',
        'libs/MaaAgentBinary/MaaAgentBinary',
        'plugins/win-x64/plugin.dll',
      ]),
    )
    expect(result.pending.some((item) => item.kind === 'runtime')).toBe(false)
    expect(await readFile(join(projectRoot, '.create-maa-project/runtime/mfaa/win-x64/MFAAvalonia.exe'))).toEqual(
      assets.get('https://example.test/MFAAvalonia.exe'),
    )
    expect(progress).toEqual([
      'Resolving MFAAvalonia runtime assets...',
      'MFAAvalonia runtime assets downloaded.',
    ])
  })

  it('removes stale managed runtime assets and restores them from the update backup', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-runtime-replace' }))
    const projectRoot = join(root, 'maa-runtime-replace')
    process.chdir(projectRoot)

    let release = 1
    const update = () =>
      recordUpdateRequests(defaultOptions({ update: ['runtime:mfa'] }), {
        productManifestResolver: async () => {
          const files =
            release === 1
              ? [
                  ['MFAAvalonia.exe', 'old-runtime'],
                  ['obsolete.dll', 'obsolete'],
                ]
              : [['MFAAvalonia.exe', 'new-runtime']]
          return {
            schemaVersion: 1,
            product: 'MFAAvalonia',
            platform: 'win-x64',
            assets: files.map(([name, content]) => ({
              path: `.create-maa-project/runtime/mfaa/win-x64/${name}`,
              url: `https://example.test/${release}/${name}`,
              sha256: sha256(Buffer.from(content as string)),
              size: Buffer.byteLength(content as string),
            })),
          }
        },
        assetDownloader: async (url) =>
          Buffer.from(url.includes('/2/') ? 'new-runtime' : url.endsWith('obsolete.dll') ? 'obsolete' : 'old-runtime'),
      })

    await update()
    release = 2
    const second = await update()
    const runtimeRoot = join(projectRoot, '.create-maa-project/runtime/mfaa/win-x64')
    expect(await readFile(join(runtimeRoot, 'MFAAvalonia.exe'), 'utf8')).toBe('new-runtime')
    expect(await pathExists(join(runtimeRoot, 'obsolete.dll'))).toBe(false)

    await restoreBackup(projectRoot, second.backupId as string)
    expect(await readFile(join(runtimeRoot, 'MFAAvalonia.exe'), 'utf8')).toBe('old-runtime')
    expect(await readFile(join(runtimeRoot, 'obsolete.dll'), 'utf8')).toBe('obsolete')
  })

  it('downloads macOS embedded Python runtime assets and installs Agent requirements', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-python-runtime-macos', template: 'agent' }))
    const projectRoot = join(root, 'maa-python-runtime-macos')
    process.chdir(projectRoot)

    const archive = createTarGzArchive([
      {
        path: 'python/install/bin/python3.13',
        content: Buffer.from('python'),
        mode: 0o755,
      },
      {
        path: 'python/install/lib/python3.13/site-packages/README.txt',
        content: Buffer.from('site'),
        mode: 0o644,
      },
    ])
    const commands: Array<{ root: string; command: string; args: string[] }> = []
    const progress: string[] = []
    const existingRuntimeRoot = join(projectRoot, '.create-maa-project/runtime/python/osx-arm64')
    await mkdir(existingRuntimeRoot, { recursive: true })
    await writeFile(join(existingRuntimeRoot, 'old-runtime.txt'), 'old-runtime', 'utf8')

    await withEnvironment({ CREATE_MAA_PROJECT_RUNTIME_PLATFORM: 'osx-arm64' }, async () => {
      const result = await recordUpdateRequests(
        defaultOptions({
          update: [
            'python-runtime',
          ],
        }),
        {
          productManifestResolver: async (request) => {
            expect(request).toEqual({
              product: 'Python',
              channel: 'latest',
              platform: 'osx-arm64',
            })
            return {
              schemaVersion: 1,
              product: 'Python',
              version: '20260610',
              assets: [
                {
                  path: '.create-maa-project/runtime/python/osx-arm64/cpython-3.13.14+20260610-aarch64-apple-darwin-install_only_stripped.tar.gz',
                  url: 'https://example.test/python.tar.gz',
                  sha256: sha256(archive),
                  size: archive.byteLength,
                  extract: {
                    product: 'Python',
                    platform: 'osx-arm64',
                    format: 'tar.gz',
                  },
                },
              ],
            }
          },
          assetDownloader: async () => {
            expect(await readFile(join(existingRuntimeRoot, 'old-runtime.txt'), 'utf8')).toBe('old-runtime')
            return archive
          },
          commandRunner: async (cwd, command, args) => {
            commands.push({ root: cwd, command, args })
          },
          onProgress: (message) => progress.push(message),
        },
      )

      expect(result.pending.some((item) => item.kind === 'python-runtime')).toBe(false)
      expect(result.written).toEqual(
        expect.arrayContaining([
          '.create-maa-project/runtime/python/osx-arm64/bin/python3',
          '.create-maa-project/runtime/python/osx-arm64/lib/python3.13/site-packages/README.txt',
        ]),
      )
      expect(
        await readFile(join(projectRoot, '.create-maa-project/runtime/python/osx-arm64/bin/python3'), 'utf8'),
      ).toBe('python')
      expect(
        await readFile(join(projectRoot, '.create-maa-project/runtime/python/osx-arm64/bin/python3.13'), 'utf8'),
      ).toBe('python')
      if (process.platform !== 'win32') {
        expect(
          (await stat(join(projectRoot, '.create-maa-project/runtime/python/osx-arm64/bin/python3'))).mode & 0o111,
        ).not.toBe(0)
      }
    })

    expect(commands).toEqual([
      {
        root: projectRoot,
        command: 'uv',
        args: [
          'pip',
          'install',
          '--python',
          '.create-maa-project/runtime/python/osx-arm64/bin/python3',
          '--system',
          '--requirement',
          'requirements.txt',
        ],
      },
    ])
    expect(progress).toEqual([
      'Synchronizing Python release runtime assets...',
      'Python release runtime synchronized.',
    ])
  })

  it('downloads Windows embeddable Python runtime assets and patches site paths', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-python-runtime-windows', template: 'agent' }))
    const projectRoot = join(root, 'maa-python-runtime-windows')
    process.chdir(projectRoot)

    const archive = createZipArchive([
      {
        path: 'python.exe',
        content: Buffer.from('python'),
      },
      {
        path: 'python313._pth',
        content: Buffer.from('python313.zip\n.\n#import site\n'),
      },
      {
        path: 'Lib/site-packages/README.txt',
        content: Buffer.from('site'),
      },
    ])
    const commands: Array<{ root: string; command: string; args: string[] }> = []
    const progress: string[] = []
    const urls: string[] = []

    await withEnvironment({ CREATE_MAA_PROJECT_RUNTIME_PLATFORM: 'win-arm64' }, async () => {
      const result = await recordUpdateRequests(
        defaultOptions({
          update: [
            'python-runtime',
          ],
        }),
        {
          productManifestResolver: async () => {
            throw new Error('Windows Python runtime should not use GitHub release resolver')
          },
          assetDownloader: async (url) => {
            urls.push(url)
            return archive
          },
          commandRunner: async (cwd, command, args) => {
            commands.push({ root: cwd, command, args })
          },
          onProgress: (message) => progress.push(message),
        },
      )

      expect(result.pending.some((item) => item.kind === 'python-runtime')).toBe(false)
      expect(result.written).toEqual(
        expect.arrayContaining([
          '.create-maa-project/runtime/python/win-arm64/python.exe',
          '.create-maa-project/runtime/python/win-arm64/python313._pth',
          '.create-maa-project/runtime/python/win-arm64/Lib/site-packages/README.txt',
        ]),
      )
    })

    expect(urls).toEqual([
      `https://www.python.org/ftp/python/${PYTHON_EMBED_VERSION}/python-${PYTHON_EMBED_VERSION}-embed-arm64.zip`,
    ])
    expect(
      await readFile(join(projectRoot, '.create-maa-project/runtime/python/win-arm64/python313._pth'), 'utf8'),
    ).toContain('import site\nLib\nLib\\site-packages\nDLLs\n')
    expect(commands).toEqual([
      {
        root: projectRoot,
        command: 'uv',
        args: [
          'pip',
          'install',
          '--python',
          '.create-maa-project/runtime/python/win-arm64/python.exe',
          '--system',
          '--requirement',
          'requirements.txt',
        ],
      },
    ])
    expect(progress).toEqual([
      'Synchronizing Python release runtime assets...',
      'Python release runtime synchronized.',
    ])
  })

  it('downloads the Linux embedded Python runtime and installs Agent requirements', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-python-runtime-linux', template: 'agent' }))
    const projectRoot = join(root, 'maa-python-runtime-linux')
    process.chdir(projectRoot)

    const archive = createTarGzArchive([
      {
        path: 'python/install/bin/python3.13',
        content: Buffer.from('python'),
        mode: 0o755,
      },
      {
        path: 'python/install/lib/python3.13/site-packages/README.txt',
        content: Buffer.from('site'),
        mode: 0o644,
      },
    ])
    const commands: Array<{ root: string; command: string; args: string[] }> = []
    const progress: string[] = []
    const runtimeRoot = join(projectRoot, '.create-maa-project/runtime/python/linux-arm64')
    await mkdir(runtimeRoot, { recursive: true })
    await writeFile(join(runtimeRoot, 'old-runtime.txt'), 'old-runtime', 'utf8')

    await withEnvironment({ CREATE_MAA_PROJECT_RUNTIME_PLATFORM: 'linux-arm64' }, async () => {
      const result = await recordUpdateRequests(
        defaultOptions({
          update: [
            'python-runtime',
          ],
        }),
        {
          productManifestResolver: async (request) => {
            expect(request).toEqual({
              product: 'Python',
              channel: 'latest',
              platform: 'linux-arm64',
            })
            return {
              schemaVersion: 1,
              product: 'Python',
              version: '20260610',
              assets: [
                {
                  path: '.create-maa-project/runtime/python/linux-arm64/cpython-3.13.14+20260610-aarch64-unknown-linux-gnu-install_only_stripped.tar.gz',
                  url: 'https://example.test/python.tar.gz',
                  sha256: sha256(archive),
                  size: archive.byteLength,
                  extract: {
                    product: 'Python',
                    platform: 'linux-arm64',
                    format: 'tar.gz',
                  },
                },
              ],
            }
          },
          assetDownloader: async () => {
            expect(await readFile(join(runtimeRoot, 'old-runtime.txt'), 'utf8')).toBe('old-runtime')
            return archive
          },
          commandRunner: async (cwd, command, args) => {
            commands.push({ root: cwd, command, args })
          },
          onProgress: (message) => progress.push(message),
        },
      )

      expect(result.pending.some((item) => item.kind === 'python-runtime')).toBe(false)
      expect(result.written).toEqual(
        expect.arrayContaining([
          '.create-maa-project/runtime/python/linux-arm64/bin/python3',
          '.create-maa-project/runtime/python/linux-arm64/lib/python3.13/site-packages/README.txt',
        ]),
      )
      // python-build-standalone links bin/python3 to the versioned interpreter; the
      // extractor drops symlinks, so the runtime must still expose a real bin/python3.
      expect(await readFile(join(runtimeRoot, 'bin/python3'), 'utf8')).toBe('python')
      expect(await readFile(join(runtimeRoot, 'bin/python3.13'), 'utf8')).toBe('python')
      expect(await pathExists(join(runtimeRoot, 'old-runtime.txt'))).toBe(false)
    })

    expect(commands).toEqual([
      {
        root: projectRoot,
        command: 'uv',
        args: [
          'pip',
          'install',
          '--python',
          '.create-maa-project/runtime/python/linux-arm64/bin/python3',
          '--system',
          '--requirement',
          'requirements.txt',
        ],
      },
    ])
    expect(progress).toEqual([
      'Synchronizing Python release runtime assets...',
      'Python release runtime synchronized.',
    ])
  })

  it('rejects implicit Python runtime platform detection in GitHub Actions', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-python-runtime-gha', template: 'agent' }))
    const projectRoot = join(root, 'maa-python-runtime-gha')
    process.chdir(projectRoot)

    await withEnvironment(
      {
        GITHUB_ACTIONS: 'true',
        CREATE_MAA_PROJECT_RUNTIME_PLATFORM: undefined,
        CREATE_MAA_PROJECT_PLATFORM: undefined,
      },
      async () => {
        await expect(
          recordUpdateRequests(
            defaultOptions({
              update: [
                'python-runtime',
              ],
            }),
            {
              commandRunner: async () => {
                throw new Error('should not run')
              },
            },
          ),
        ).rejects.toThrow('Runtime platform must be explicit in GitHub Actions')
      },
    )
  })

  it('rejects python dependency updates outside Agent projects', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-no-python-deps' }))
    process.chdir(join(root, 'maa-no-python-deps'))

    await expect(
      recordUpdateRequests(
        defaultOptions({
          update: [
            'python-deps',
          ],
        }),
        {
          commandRunner: async () => {
            throw new Error('should not run')
          },
        },
      ),
    ).rejects.toThrow('--update python-deps requires an Agent project')
  })

  it('rejects python runtime updates outside Agent projects', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-no-python-runtime' }))
    process.chdir(join(root, 'maa-no-python-runtime'))

    await expect(
      recordUpdateRequests(
        defaultOptions({
          update: [
            'python-runtime',
          ],
        }),
      ),
    ).rejects.toThrow('--update python-runtime requires an Agent project')
  })

  it('protects non-empty target directories without force', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const target = join(root, 'existing')
    await mkdir(target, { recursive: true })
    await writeFile(join(target, 'note.txt'), 'important', 'utf8')
    process.chdir(root)

    await expect(createProject(defaultOptions({ name: 'existing' }))).rejects.toThrow('Target directory is not empty')
  })

  it('requires explicit non-git allowance for forced non-empty directories', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const target = join(root, 'existing-non-git')
    await mkdir(target, { recursive: true })
    await writeFile(join(target, 'note.txt'), 'important', 'utf8')
    process.chdir(root)

    await expect(assertCanCreateTarget(target, defaultOptions({ force: true }), async () => false)).rejects.toThrow(
      'without Git protection',
    )
    await expect(
      assertCanCreateTarget(target, defaultOptions({ force: true }), async () => true),
    ).resolves.toBeUndefined()
    await expect(
      assertCanCreateTarget(target, defaultOptions({ force: true, allowNonGitDir: true }), async () => false),
    ).resolves.toBeUndefined()

    const result = await createProject(defaultOptions({ name: 'existing-non-git', force: true, allowNonGitDir: true }))

    expect(result.written).toContain('interface.json')
    expect(await readFile(join(target, 'note.txt'), 'utf8')).toBe('important')
    expect(result.backupId).toBeTruthy()
    await writeFile(join(target, 'note.txt'), 'changed after create', 'utf8')
    await mkdir(join(target, 'docs'), { recursive: true })
    await writeFile(join(target, 'docs/later.txt'), 'later', 'utf8')
    await restoreBackup(target, result.backupId as string)
    expect(await readFile(join(target, 'note.txt'), 'utf8')).toBe('changed after create')
    expect(await readFile(join(target, 'docs/later.txt'), 'utf8')).toBe('later')
  })

  it('does not treat an arbitrary .git directory as repository protection', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const target = join(root, 'fake-git')
    await mkdir(join(target, '.git'), { recursive: true })
    await writeFile(join(target, 'note.txt'), 'important', 'utf8')

    await expect(assertCanCreateTarget(target, defaultOptions({ force: true }))).rejects.toThrow(
      'without Git protection',
    )
  })

  it('keeps local state excluded when initializing git in a forced directory with a custom gitignore', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const target = join(root, 'existing-gitignore')
    const commands: string[][] = []
    await mkdir(target, { recursive: true })
    await writeFile(join(target, '.gitignore'), 'custom-only/\n', 'utf8')
    process.chdir(root)

    await createProject(
      defaultOptions({
        name: 'existing-gitignore',
        force: true,
        allowNonGitDir: true,
        initializeGit: true,
        allowPendingCommit: true,
      }),
      {
        detectGitTree: async () => false,
        gitRunner: async (cwd, args) => {
          commands.push(args)
          if (args[0] === 'init') await mkdir(join(cwd, '.git/info'), { recursive: true })
        },
      },
    )

    expect(await readFile(join(target, '.gitignore'), 'utf8')).toBe('custom-only/\n')
    expect(await readFile(join(target, '.git/info/exclude'), 'utf8')).toBe('/.create-maa-project/\n/node_modules/\n')
    expect(commands).toContainEqual([
      'add',
      '--all',
      '--',
      '.',
    ])
  })

  it('initializes git without committing while generated project has pending actions', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const commands: Array<{ root: string; args: string[] }> = []
    const gitRunner: GitRunner = async (cwd, args) => {
      commands.push({ root: cwd, args })
    }
    process.chdir(root)

    const result = await createProject(defaultOptions({ name: 'maa-git-pending', initializeGit: true }), {
      gitRunner,
      detectGitTree: async () => false,
    })

    expect(result.git).toEqual({
      initialized: true,
      committed: false,
      reason: 'project has pending actions',
    })
    expect(commands).toEqual([
      {
        root: join(root, 'maa-git-pending'),
        args: [
          'init',
        ],
      },
    ])
  })

  it('allows initial commit with pending actions only when explicitly requested', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const commands: string[][] = []
    const gitRunner: GitRunner = async (_cwd, args) => {
      commands.push(args)
    }
    process.chdir(root)

    const result = await createProject(
      defaultOptions({
        name: 'maa-git-commit',
        initializeGit: true,
        allowPendingCommit: true,
      }),
      {
        gitRunner,
        detectGitTree: async () => false,
      },
    )

    expect(result.git).toEqual({
      initialized: true,
      committed: true,
    })
    expect(commands).toEqual([
      [
        'init',
      ],
      [
        'add',
        '--all',
        '--',
        '.',
      ],
      [
        'commit',
        '-m',
        'chore: scaffold MaaFW project',
      ],
    ])
  })

  it('removes a newly created partial git repository when initialization fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const result = await createProject(defaultOptions({ name: 'maa-git-init-fail', initializeGit: true }), {
      gitRunner: async (cwd) => {
        await mkdir(join(cwd, '.git'), { recursive: true })
        await writeFile(join(cwd, '.git/partial'), 'partial', 'utf8')
        throw new Error('simulated init failure')
      },
      detectGitTree: async () => false,
    })

    expect(result.git).toMatchObject({
      initialized: false,
      committed: false,
      reason: expect.stringContaining('partial .git directory was removed'),
    })
    expect(result.backupId).toBeTruthy()
    expect(await pathExists(join(result.root, '.git'))).toBe(false)
    expect(await pathExists(join(result.root, 'maa-project.json'))).toBe(true)
  })

  it('does not initialize git inside a parent git repository', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const commands: string[][] = []
    const gitRunner: GitRunner = async (_cwd, args) => {
      commands.push(args)
    }
    await mkdir(join(root, '.git'), { recursive: true })
    process.chdir(root)

    const result = await createProject(defaultOptions({ name: 'maa-git-parent', initializeGit: true }), {
      gitRunner,
      detectGitTree: async () => true,
    })

    expect(result.git).toEqual({
      initialized: false,
      committed: false,
      reason: 'target is inside an existing Git repository',
    })
    expect(commands).toEqual([])
  })

  it('rejects active and stale write locks with actionable errors', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-lock-test' }))
    const projectRoot = join(root, 'maa-lock-test')
    process.chdir(projectRoot)

    await writeFile(
      join(projectRoot, '.create-maa-project/run.lock'),
      JSON.stringify({ pid: process.pid, command: 'test', startedAt: new Date().toISOString() }),
      'utf8',
    )
    await expect(syncProject(defaultOptions({ sync: 'version', version: '0.2.0' }))).rejects.toThrow(
      'Another create-maa-project command is running',
    )

    await writeFile(
      join(projectRoot, '.create-maa-project/run.lock'),
      JSON.stringify({ ownerId: 'stale-owner', pid: 99999999, command: 'test', startedAt: new Date().toISOString() }),
      'utf8',
    )
    await expect(syncProject(defaultOptions({ sync: 'version', version: '0.2.0' }))).rejects.toThrow(
      'Stale write lock exists',
    )

    const result = await syncProject(defaultOptions({ sync: 'version', version: '0.2.0', clearStaleLock: true }))

    expect(result.config.project.version).toBe('0.2.0')
    expect(await pathExists(join(projectRoot, '.create-maa-project/run.lock'))).toBe(false)
  })

  it('cleans cache and restores backups', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-maintenance' }))
    const projectRoot = join(root, 'maa-maintenance')
    process.chdir(projectRoot)

    await mkdir(join(projectRoot, '.create-maa-project/cache'), { recursive: true })
    await writeFile(join(projectRoot, '.create-maa-project/cache/temp.txt'), 'cache', 'utf8')
    await mkdir(join(projectRoot, '.create-maa-project/backups/backup-1'), { recursive: true })
    await writeFile(join(projectRoot, '.create-maa-project/backups/backup-1/README.md'), '# Restored\n', 'utf8')

    expect(await cleanCache(projectRoot)).toBe(join(projectRoot, '.create-maa-project/cache'))
    const restoreResult = await restoreBackup(projectRoot, 'backup-1')

    expect(restoreResult.restored).toEqual([
      'README.md',
    ])
    expect(restoreResult.removed).toEqual([])
    expect(restoreResult.backupId).toBeTruthy()
    expect(await readFile(join(projectRoot, 'README.md'), 'utf8')).toBe('# Restored\n')
  })

  it('preserves cache when cleanup is already cancelled', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const cachePath = join(root, '.create-maa-project/cache')
    await mkdir(cachePath, { recursive: true })
    await writeFile(join(cachePath, 'temp.txt'), 'cache', 'utf8')
    const controller = new AbortController()
    controller.abort('cache cleanup cancelled')

    await expect(cleanCache(root, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
      message: 'cache cleanup cancelled',
    })
    expect(await readFile(join(cachePath, 'temp.txt'), 'utf8')).toBe('cache')
  })

  it('creates repository tooling project under resource/base', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const result = await createProject(defaultOptions({ name: 'Maa Test', add: ['dev-tools', 'github', 'vscode'] }))

    expect(result.config.project.slug).toBe('maa-test')
    expect(result.written).toContain('interface.json')
    expect(result.written).toContain('tasks/tutorial.json')
    expect(result.written).toContain('resource/base/pipeline/Tutorial/Tutorial.json')
    expect(result.written).toContain('tools/schema/interface.schema.json')
    expect(result.written).toContain('tools/schema/schema-manifest.json')
    expect(result.written).not.toContain('tools/sync-schema.mjs')
    expect(result.written).not.toContain('.github/workflows/schema-sync.yml')
    expect(result.written).toContain('resource/base/model/ocr/det.onnx')
    expect(result.written).toContain('resource/base/model/ocr/rec.onnx')
    expect(result.written).toContain('resource/base/model/ocr/keys.txt')
    expect(result.written).toContain('resource/base/model/ocr/README.md')
    const tutorial = await readFile(join(root, 'Maa Test', 'resource/base/pipeline/Tutorial/Tutorial.json'), 'utf8')
    const defaultPipeline = await readFile(join(root, 'Maa Test', 'resource/base/default_pipeline.json'), 'utf8')
    const readme = await readFile(join(root, 'Maa Test', 'README.md'), 'utf8')
    const readmeEn = await readFile(join(root, 'Maa Test', 'README.en.md'), 'utf8')
    const license = await readFile(join(root, 'Maa Test', 'LICENSE'), 'utf8')
    const syncRuntime = await readFile(join(root, 'Maa Test', 'tools/sync-runtime.mjs'), 'utf8')
    const emptyImage = await readFile(join(root, 'Maa Test', 'resource/base/image/empty.png'))
    const interfaceSchema = await readJson(join(root, 'Maa Test', 'tools/schema/interface.schema.json'))
    const vscodeSettings = await readJson(join(root, 'Maa Test', '.vscode/settings.json'))
    const vscodeTasks = (await readJson(join(root, 'Maa Test', '.vscode/tasks.json'))) as {
      tasks: unknown[]
    }
    expect(vscodeTasks.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: 'pnpm install --frozen-lockfile',
          label: 'pnpm install',
          runOptions: {
            runOn: 'folderOpen',
          },
        }),
      ]),
    )
    for (const label of ['check', 'format', 'release dry-run', 'uv sync']) {
      expect(vscodeTasks.tasks).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            label,
          }),
        ]),
      )
    }
    expect(readme).toContain('由 create-maa-project 生成')
    expect(readme).toContain('README.en.md')
    expect(readmeEn).toContain('MaaFW project generated')
    expect(readmeEn).toContain('README.md')
    expect(license).toContain('GNU AFFERO GENERAL PUBLIC LICENSE')
    expect(license).toContain('Version 3, 19 November 2007')
    expect(license).not.toContain('Replace this placeholder')
    expect(syncRuntime).toContain('create-maa-project@latest')
    expect(syncRuntime).toContain('"maafw"')
    expect(syncRuntime).toContain('"runtime:mfa"')
    expect(emptyImage.subarray(0, 8)).toEqual(
      Buffer.from([
        0x89,
        0x50,
        0x4e,
        0x47,
        0x0d,
        0x0a,
        0x1a,
        0x0a,
      ]),
    )
    expect(defaultPipeline).toContain('"rate_limit": 1000')
    expect(defaultPipeline).toContain('"recognition": "OCR"')
    expect(defaultPipeline).not.toMatch(/"next"\s*:/)
    expect(tutorial.indexOf('"recognition"')).toBeLessThan(tutorial.indexOf('"roi"'))
    expect(tutorial.indexOf('"roi"')).toBeLessThan(tutorial.indexOf('"expected"'))
    expect(tutorial.indexOf('"expected"')).toBeLessThan(tutorial.indexOf('"action"'))
    expect(await readJson(join(root, 'Maa Test', 'interface.json'))).toMatchObject({
      name: 'maa-test',
      label: 'Maa Test',
      controller: [
        { name: 'Adb', label: 'Android / Emulator', type: 'Adb' },
      ],
      resource: [
        {
          name: 'base',
          path: [
            './resource/base',
          ],
        },
      ],
      import: [
        './tasks/tutorial.json',
      ],
    })
    expect(await readJson(join(root, 'Maa Test', 'interface.json'))).not.toHaveProperty('icon')
    expect(await readJson(join(root, 'Maa Test', 'interface.json'))).not.toHaveProperty('task')
    expect(await readJson(join(root, 'Maa Test', 'interface.json'))).not.toHaveProperty('$schema')
    expect(interfaceSchema).toMatchObject({
      title: 'MaaFramework Project Interface V2',
      properties: {
        interface_version: {
          const: 2,
        },
      },
    })
    expect(vscodeSettings).toMatchObject({
      '[json]': {
        'editor.defaultFormatter': 'esbenp.prettier-vscode',
      },
      '[jsonc]': {
        'editor.defaultFormatter': 'esbenp.prettier-vscode',
      },
      'files.associations': {
        '*.json': 'jsonc',
        '*.jsonc': 'jsonc',
      },
      'json.schemas': expect.arrayContaining([
        expect.objectContaining({
          fileMatch: [
            '/interface.json',
          ],
          url: './tools/schema/interface.schema.json',
        }),
      ]),
    })
    expect(await readJson(join(root, 'Maa Test', 'maa-project.json'))).toMatchObject({
      schemaVersion: 2,
      maafw: {
        channel: 'stable',
        version: '',
      },
      controller: {
        kinds: [
          'Adb',
        ],
      },
      resources: [
        { path: 'resource/base' },
      ],
    })
    const packageJson = (await readJson(join(root, 'Maa Test', 'package.json'))) as {
      license?: string
      scripts?: Record<string, string>
    }
    expect(packageJson.license).toBe('AGPL-3.0-or-later')
    expect(packageJson.scripts).not.toHaveProperty('sync:schema')
    expect(packageJson.scripts).not.toHaveProperty('lint')
    expect(packageJson.scripts?.check).toBe(
      'pnpm format:check && pnpm check:schema && pnpm check:i18n && pnpm check:maa',
    )
    const customActionSchema = await readJson(join(root, 'Maa Test', 'tools/schema/custom.action.schema.json'))
    const customRecognitionSchema = await readJson(
      join(root, 'Maa Test', 'tools/schema/custom.recognition.schema.json'),
    )
    expect(customActionSchema).toMatchObject({
      properties: {
        custom_action: {},
        custom_action_param: {},
      },
    })
    expect(customActionSchema).not.toHaveProperty('$defs')
    expect(customRecognitionSchema).toMatchObject({
      properties: {
        custom_recognition: {},
        custom_recognition_param: {},
      },
    })
    expect(customRecognitionSchema).not.toHaveProperty('$defs')
    const schemaManifest = (await readJson(join(root, 'Maa Test', 'tools/schema/schema-manifest.json'))) as {
      files: Array<{ path: string }>
    }
    expect(schemaManifest.files.map((file: { path: string }) => file.path)).not.toEqual(
      expect.arrayContaining([
        'tools/schema/custom.action.schema.json',
        'tools/schema/custom.recognition.schema.json',
      ]),
    )
    expect(await pathExists(join(root, 'Maa Test', 'maa-project.lock.json'))).toBe(false)
    expect(await readJson(join(root, 'Maa Test', '.vscode/extensions.json'))).toMatchObject({
      recommendations: expect.arrayContaining([
        'windsland52.maa-log-analyzer',
      ]),
    })
    const editorconfig = await readFile(join(root, 'Maa Test', '.editorconfig'), 'utf8')
    expect(editorconfig).toContain('[*.{json,jsonc}]')
    expect(editorconfig).not.toContain('[*.{yml,yaml,json,jsonc}]')
    const gitattributes = await readFile(join(root, 'Maa Test', '.gitattributes'), 'utf8')
    expect(gitattributes).toContain('interface.json linguist-language=JSON-with-Comments')
    expect(gitattributes).toContain('resource/**/default_pipeline.json linguist-language=JSON-with-Comments')
    expect(gitattributes).toContain('resource/**/pipeline/**/*.json linguist-language=JSON-with-Comments')
    expect(await pathExists(join(root, 'Maa Test', '.github/workflows/schema-sync.yml'))).toBe(false)
    expect(await pathExists(join(root, 'Maa Test', 'tools/sync-schema.mjs'))).toBe(false)
    const checkWorkflow = await readFile(join(root, 'Maa Test', '.github/workflows/check.yml'), 'utf8')
    const releaseWorkflow = await readFile(join(root, 'Maa Test', '.github/workflows/release.yml'), 'utf8')
    expect(checkWorkflow).not.toContain('check-project.mjs')
    expect(checkWorkflow).toContain('pnpm audit --audit-level high')
    expect(checkWorkflow).toContain('continue-on-error: true')
    expect(checkWorkflow).toContain('pnpm release:dry-run')
    expect(releaseWorkflow).toContain('pnpm audit --audit-level high')
    expect(releaseWorkflow).toContain('continue-on-error: true')
    expect(releaseWorkflow).not.toContain('check-project.mjs')
    expect(releaseWorkflow).toContain('pnpm release:dry-run')
    expect(releaseWorkflow).toContain("if: github.event_name == 'workflow_dispatch'")
    expect(releaseWorkflow).toContain("if: github.event_name != 'workflow_dispatch'")
    expectReleaseWorkflowTargets(releaseWorkflow)
    expect(releaseWorkflow).toContain(
      'archive="Maa-Test-${{ matrix.artifact_os }}-${{ matrix.arch }}-${GITHUB_REF_NAME}-${gui_upper}.$ext"',
    )
    expect(releaseWorkflow).toContain('7z a "../$archive" .')
    expect(releaseWorkflow).toContain('tar -czf "../$archive" .')
    expect(releaseWorkflow).toContain('tar -tzvf "../$archive" > "../$archive.manifest"')
    expect(releaseWorkflow).toContain('package_dirs=(dist/package-*/)')
    expect(releaseWorkflow).toContain('if (( ${#package_dirs[@]} == 0 )); then')
    expect(releaseWorkflow).toContain('for pkg_dir in "${package_dirs[@]}"; do')
    expect(releaseWorkflow).toContain('if-no-files-found: error')
    expect(releaseWorkflow).toContain('- name: Apply app icon')
    expect(releaseWorkflow).toContain("hashFiles('logo.ico') != ''")
    expect(releaseWorkflow).toContain('cp logo.ico "$pkg_dir/logo.ico"')
    expect(releaseWorkflow).toContain('rcedit-x64.exe')
    expect(releaseWorkflow).toContain('3e7801db1a5edbec91b49a24a094aad776cb4515488ea5a4ca2289c400eade2a  rcedit.exe')
    expect(releaseWorkflow).toContain('sha256sum --check --strict')
    expect(releaseWorkflow).toContain('Unix archive executable metadata smoke passed')
    expect(releaseWorkflow).toContain('actions/download-artifact@v8')
    expect(releaseWorkflow).toContain('generate_release_notes: true')
    expect(releaseWorkflow).toContain('release-assets/*.zip')
    expect(releaseWorkflow).toContain('release-assets/*.tar.gz')
    expect(releaseWorkflow).toContain('- name: Dispatch post-release hooks')
    expect(releaseWorkflow).toContain('event_type=create-maa-project-release')
    expect(releaseWorkflow).toContain('client_payload[tag]="$GITHUB_REF_NAME"')
    expect(releaseWorkflow).not.toContain('files: release-assets/*')
    expect(releaseWorkflow).not.toContain('orhun/git-cliff-action@v4')
    expect(releaseWorkflow).not.toContain('package_paths=')
    expect(releaseWorkflow).not.toContain('|| true')
    expect(result.pending).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'node-deps',
          command: 'create-maa-project --update node-deps',
        }),
        expect.objectContaining({
          kind: 'ocr-model',
          command: 'create-maa-project --update ocr-models',
        }),
      ]),
    )
    const doctorOutput = (await runDoctor(join(root, 'Maa Test'))).lines.join('\n')
    expect(doctorOutput).toContain('pnpm-lock.yaml is missing')
    expect(doctorOutput).toContain('To fix: pnpm install')
  })
  it('migrates v1 release tags only through explicit config sync', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-migrate-selector' }))
    const projectRoot = join(root, 'maa-migrate-selector')
    const configPath = join(projectRoot, 'maa-project.json')
    const legacy = (await readJson(configPath)) as Record<string, unknown> & {
      maafw: Record<string, unknown>
      runtime: { mfa: Record<string, unknown> }
    }
    legacy.schemaVersion = 1
    legacy.maafw = { channel: 'v5.11.0-rc.1' }
    legacy.runtime.mfa = { channel: 'latest', enabled: true }
    await writeFile(configPath, `${JSON.stringify(legacy, null, 2)}\n`, 'utf8')
    await expect(readProjectConfig(projectRoot)).rejects.toThrow('Run create-maa-project --sync config')

    await syncProject(defaultOptions({ sync: 'config' }), { root: projectRoot })

    await expect(readProjectConfig(projectRoot)).resolves.toMatchObject({
      schemaVersion: 2,
      maafw: { channel: 'beta', version: 'v5.11.0-rc.1' },
      runtime: { mfa: { channel: 'stable', version: '' } },
    })
  })
  it('downloads OCR model assets during project creation and clears OCR pending', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const assets = new Map([
      [
        'https://example.test/det.onnx',
        Buffer.from([
          0,
          1,
          2,
          3,
        ]),
      ],
      [
        'https://example.test/rec.onnx',
        Buffer.from([
          4,
          5,
          6,
        ]),
      ],
      [
        'https://example.test/keys.txt',
        Buffer.from('hello\nworld\n'),
      ],
      [
        'https://example.test/README.md',
        Buffer.from('# OCR\n'),
      ],
    ])
    const progress: string[] = []
    const downloadProgress: DownloadProgress[] = []
    const result = await createProject(defaultOptions({ name: 'maa-create-ocr' }), {
      downloadOcrModels: true,
      ocrSource: 'download',
      ocrManifestResolver: async () => ({
        schemaVersion: 1,
        assets: [
          {
            path: 'det.onnx',
            url: 'https://example.test/det.onnx',
            sha256: sha256(assets.get('https://example.test/det.onnx') as Buffer),
            size: 4,
          },
          {
            path: 'rec.onnx',
            url: 'https://example.test/rec.onnx',
            sha256: sha256(assets.get('https://example.test/rec.onnx') as Buffer),
            size: 3,
          },
          {
            path: 'keys.txt',
            url: 'https://example.test/keys.txt',
            sha256: sha256(assets.get('https://example.test/keys.txt') as Buffer),
            size: 12,
          },
          {
            path: 'README.md',
            url: 'https://example.test/README.md',
            sha256: sha256(assets.get('https://example.test/README.md') as Buffer),
            size: 6,
          },
        ],
      }),
      assetDownloader: async (url, options) => {
        const content = assets.get(url)
        if (!content) throw new Error(`unexpected URL: ${url}`)
        const firstChunk = Math.max(1, Math.floor(content.byteLength / 2))
        options?.onProgress?.({
          url,
          downloadedBytes: firstChunk,
          totalBytes: content.byteLength,
        })
        options?.onProgress?.({
          url,
          downloadedBytes: content.byteLength,
          totalBytes: content.byteLength,
        })
        return content
      },
      onProgress: (message) => progress.push(message),
      onDownloadProgress: (event) => downloadProgress.push(event),
    })

    const projectRoot = join(root, 'maa-create-ocr')
    expect(result.written).toEqual(
      expect.arrayContaining([
        'resource/base/model/ocr/det.onnx',
        'resource/base/model/ocr/rec.onnx',
        'resource/base/model/ocr/keys.txt',
        'resource/base/model/ocr/README.md',
        'resource/base/model/ocr/manifest.json',
      ]),
    )
    expect(result.pending.some((item) => item.kind === 'ocr-model')).toBe(false)
    expect(await readFile(join(projectRoot, 'resource/base/model/ocr/det.onnx'))).toEqual(
      assets.get('https://example.test/det.onnx'),
    )
    expect(await readJson(join(projectRoot, 'resource/base/model/ocr/manifest.json'))).toMatchObject({
      assets: expect.arrayContaining([
        expect.objectContaining({
          path: 'det.onnx',
          sha256: sha256(assets.get('https://example.test/det.onnx') as Buffer),
          size: 4,
        }),
      ]),
    })
    expect(progress).toEqual([
      'Downloading OCR models...',
      'OCR models downloaded.',
    ])
    expect(downloadProgress).toContainEqual(
      expect.objectContaining({
        path: 'det.onnx',
        downloadedBytes: 2,
        totalBytes: 25,
      }),
    )
    expect(downloadProgress.at(-1)).toMatchObject({
      path: 'README.md',
      downloadedBytes: 25,
      totalBytes: 25,
    })
    const doctorOutput = (await runDoctor(projectRoot)).lines.join('\n')
    expect(doctorOutput).not.toContain('create-maa-project --update ocr-models')
    expect(doctorOutput).not.toContain('Managed file changed since last accepted baseline: resource/base/model/ocr')
  })
  it('adds git-cliff, community, and dependabot incrementally', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-addon-test' }))
    process.chdir(join(root, 'maa-addon-test'))

    await writeFile(join(root, 'maa-addon-test', 'CHANGELOG.md'), '# User Changelog\n', 'utf8')
    await writeFile(join(root, 'maa-addon-test', 'CONTRIBUTING.md'), '# User Guide\n', 'utf8')
    const gitCliffResult = await addGitCliff(
      defaultOptions({
        add: [
          'git-cliff',
        ],
      }),
    )
    const communityResult = await addCommunity(
      defaultOptions({
        add: [
          'community',
        ],
      }),
    )
    const dependabotResult = await addDependabot(
      defaultOptions({
        add: [
          'dependabot',
        ],
      }),
    )

    expect(gitCliffResult.written).toEqual(
      expect.arrayContaining([
        '.github/cliff.toml',
        '.github/workflows/release.yml',
      ]),
    )
    expect(gitCliffResult.skipped).not.toContain('CHANGELOG.md')
    expect(await readFile(join(root, 'maa-addon-test', 'CHANGELOG.md'), 'utf8')).toBe('# User Changelog\n')
    expect(await readFile(join(root, 'maa-addon-test', '.github/cliff.toml'), 'utf8')).not.toContain('[git.github]')
    expect(await readFile(join(root, 'maa-addon-test', '.github/cliff.toml'), 'utf8')).toContain('新功能 | Features')
    expect(await readFile(join(root, 'maa-addon-test', '.github/workflows/release.yml'), 'utf8')).toContain(
      'body_path: release-assets/CHANGES.md',
    )
    expect(await readFile(join(root, 'maa-addon-test', '.github/workflows/release.yml'), 'utf8')).toContain(
      'GITHUB_REPO: ${{ github.repository }}',
    )
    expect(await readFile(join(root, 'maa-addon-test', '.github/workflows/release.yml'), 'utf8')).not.toContain(
      'orhun/git-cliff-action@v4',
    )
    expect(communityResult.skipped).toContain('CONTRIBUTING.md')
    expect(communityResult.written).toEqual(
      expect.arrayContaining([
        '.github/ISSUE_TEMPLATE/config.yml',
        '.github/ISSUE_TEMPLATE/bug_report.yml',
        '.github/ISSUE_TEMPLATE/feature_request.yml',
        '.github/ISSUE_TEMPLATE/other_issue.yml',
        '.github/PULL_REQUEST_TEMPLATE.md',
      ]),
    )
    expect(await readFile(join(root, 'maa-addon-test', 'CONTRIBUTING.md'), 'utf8')).toBe('# User Guide\n')
    expect(await readFile(join(root, 'maa-addon-test', '.github/ISSUE_TEMPLATE/bug_report.yml'), 'utf8')).toContain(
      'maa-addon-test 版本 / maa-addon-test Version',
    )
    expect(await readFile(join(root, 'maa-addon-test', '.github/PULL_REQUEST_TEMPLATE.md'), 'utf8')).toContain(
      '验证 / Validation',
    )
    expect(dependabotResult.written).toContain('.github/dependabot.yml')
    const pipelineDependabot = await readFile(join(root, 'maa-addon-test', '.github/dependabot.yml'), 'utf8')
    expect(pipelineDependabot).toContain('package-ecosystem: npm')
    expect(pipelineDependabot).toContain('interval: daily')
    expect(pipelineDependabot).toContain('default-days: 1')
    expect(pipelineDependabot).not.toContain('package-ecosystem: uv')
    expect(await readJson(join(root, 'maa-addon-test', 'maa-project.json'))).toMatchObject({
      addons: {
        gitCliff: { enabled: true },
        community: { enabled: true },
        dependabot: { enabled: true },
      },
    })
  })
  it('generated release dry-run smoke checks package references', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-release-test' }))
    const projectRoot = join(root, 'maa-release-test')

    await clearPending(projectRoot)

    await expect(
      execFileAsync(
        process.execPath,
        [
          'tools/build-release.mjs',
          '--dry-run',
        ],
        {
          cwd: projectRoot,
        },
      ),
    ).resolves.toBeDefined()
    expectReleaseScriptTargets(await readFile(join(projectRoot, 'tools/build-release.mjs'), 'utf8'))

    await expect(
      execFileAsync(
        process.execPath,
        [
          'tools/build-release.mjs',
        ],
        {
          cwd: projectRoot,
          env: { ...process.env, GITHUB_REF: '', GITHUB_REF_NAME: '' },
        },
      ),
    ).rejects.toThrow('release build requires a SemVer Git tag')

    await expect(
      execFileAsync(
        process.execPath,
        [
          'tools/build-release.mjs',
          '--dry-run',
        ],
        {
          cwd: projectRoot,
          env: { ...process.env, GITHUB_REF: 'refs/tags/nightly', GITHUB_REF_NAME: '' },
        },
      ),
    ).rejects.toThrow('release tag must be a SemVer tag')

    await expect(
      execFileAsync(
        process.execPath,
        [
          'tools/build-release.mjs',
        ],
        {
          cwd: projectRoot,
          env: { ...process.env, GITHUB_REF_NAME: 'v1.2.3' },
        },
      ),
    ).resolves.toBeDefined()

    const runtimePlatform = currentRuntimePlatformForTest()
    const guiEntrypoint = mfaaEntrypointForTest('maa-release-test', runtimePlatform)
    const guiRoot = join(projectRoot, '.create-maa-project/runtime/mfaa', runtimePlatform)
    await mkdir(join(guiRoot, 'runtimes', runtimePlatform, 'native'), { recursive: true })
    await writeFile(
      join(guiRoot, runtimePlatform.startsWith('win-') ? 'MFAAvalonia.exe' : 'MFAAvalonia'),
      'gui',
      'utf8',
    )
    await writeFile(join(guiRoot, 'runtimes', runtimePlatform, 'native', 'libMaaCore.so'), 'gui-fw', 'utf8')

    await expect(
      execFileAsync(
        process.execPath,
        [
          'tools/build-release.mjs',
        ],
        {
          cwd: projectRoot,
          env: { ...process.env, GITHUB_REF_NAME: 'v1.2.3' },
        },
      ),
    ).rejects.toThrow('release package path is missing: runtimes')

    await mkdir(join(projectRoot, 'runtimes', runtimePlatform, 'native'), { recursive: true })
    await mkdir(join(projectRoot, 'libs/MaaAgentBinary'), { recursive: true })
    await mkdir(join(projectRoot, 'plugins'), { recursive: true })
    await writeFile(join(projectRoot, 'runtimes', runtimePlatform, 'native', 'libMaaCore.so'), 'maafw-fw', 'utf8')
    for (const name of frameworkLibraryNamesForTest(runtimePlatform)) {
      await writeFile(join(projectRoot, 'runtimes', runtimePlatform, 'native', name), 'maafw-fw', 'utf8')
    }
    await writeFile(join(projectRoot, 'logo.ico'), 'icon', 'utf8')
    await expect(
      execFileAsync(
        process.execPath,
        [
          'tools/build-release.mjs',
        ],
        {
          cwd: projectRoot,
          env: { ...process.env, GITHUB_REF_NAME: 'v1.2.3' },
        },
      ),
    ).resolves.toBeDefined()
    const packageInterface = (await readJson(join(projectRoot, 'dist/package-mfaa/interface.json'))) as Record<
      string,
      unknown
    >
    const sourceInterface = (await readJson(join(projectRoot, 'interface.json'))) as Record<string, unknown>
    expect(packageInterface.version).toBe('v1.2.3')
    expect(packageInterface.icon).toBe('logo.ico')
    expect(packageInterface.$schema).toBeUndefined()
    expect(sourceInterface.version).toBe('v0.1.0')
    expect(sourceInterface.$schema).toBeUndefined()
    expect((await readdir(join(projectRoot, 'dist/package-mfaa'))).sort()).toEqual(
      [
        'LICENSE',
        'README.md',
        'interface.json',
        'libs',
        'logo.ico',
        guiEntrypoint,
        'plugins',
        'resource',
        'runtimes',
        'tasks',
      ].sort(),
    )
    for (const devPath of [
      '.github',
      '.vscode',
      'package.json',
      'pnpm-lock.yaml',
      'maa-project.json',
      'tools/schema',
    ]) {
      expect(await pathExists(join(projectRoot, 'dist/package-mfaa', devPath))).toBe(false)
    }
    expect(await readFile(join(projectRoot, 'dist/package-mfaa/tasks/tutorial.json'), 'utf8')).toContain('Tutorial')
    expect(await readFile(join(projectRoot, 'dist/package-mfaa', guiEntrypoint), 'utf8')).toBe('gui')
    expect(
      await readFile(join(projectRoot, 'dist/package-mfaa/runtimes', runtimePlatform, 'native/libMaaCore.so'), 'utf8'),
    ).toBe('maafw-fw')
    expect(await readFile(join(projectRoot, 'tools/build-release.mjs'), 'utf8')).toContain(
      'const version = releaseTag ?? sourceVersion',
    )

    const interfacePath = join(projectRoot, 'interface.json')
    const interfaceJson = (await readJson(interfacePath)) as Record<string, unknown>
    interfaceJson.import = [
      './maa-project.json',
    ]
    await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4) + '\n', 'utf8')

    await expect(
      execFileAsync(
        process.execPath,
        [
          'tools/build-release.mjs',
        ],
        {
          cwd: projectRoot,
          env: { ...process.env, GITHUB_REF_NAME: 'v1.2.3' },
        },
      ),
    ).rejects.toThrow('release package smoke failed: referenced path is missing: ./maa-project.json')

    interfaceJson.import = [
      './tasks/missing.json',
    ]
    await writeFile(interfacePath, JSON.stringify(interfaceJson, null, 4) + '\n', 'utf8')

    await expect(
      execFileAsync(
        process.execPath,
        [
          'tools/build-release.mjs',
          '--dry-run',
        ],
        { cwd: projectRoot },
      ),
    ).rejects.toThrow('release referenced path does not exist')
  })
  it('backs up project state files before overwriting them', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-backup-test' }))
    const projectRoot = join(root, 'maa-backup-test')
    process.chdir(projectRoot)

    await syncProject(defaultOptions({ sync: 'version', version: '0.2.0' }))

    expect(await findBackedUpFile(join(projectRoot, '.create-maa-project/backups'), 'maa-project.json')).toBe(true)
  })
  it('downloads OCR model assets from a verified manifest and clears OCR pending', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-ocr-update' }), {
      ocrSource: 'download',
    })
    const projectRoot = join(root, 'maa-ocr-update')
    process.chdir(projectRoot)

    const assets = new Map([
      [
        'https://example.test/det.onnx',
        Buffer.from([
          0,
          1,
          2,
          3,
        ]),
      ],
      [
        'https://example.test/rec.onnx',
        Buffer.from([
          4,
          5,
          6,
        ]),
      ],
      [
        'https://example.test/keys.txt',
        Buffer.from('hello\nworld\n'),
      ],
      [
        'https://example.test/README.md',
        Buffer.from('# OCR\n'),
      ],
    ])
    const progress: string[] = []
    const result = await recordUpdateRequests(
      defaultOptions({
        update: [
          'ocr-models',
        ],
      }),
      {
        ocrManifestResolver: async () => ({
          schemaVersion: 1,
          assets: [
            {
              path: 'det.onnx',
              url: 'https://example.test/det.onnx',
              sha256: sha256(assets.get('https://example.test/det.onnx') as Buffer),
              size: 4,
            },
            {
              path: 'rec.onnx',
              url: 'https://example.test/rec.onnx',
              sha256: sha256(assets.get('https://example.test/rec.onnx') as Buffer),
              size: 3,
            },
            {
              path: 'keys.txt',
              url: 'https://example.test/keys.txt',
              sha256: sha256(assets.get('https://example.test/keys.txt') as Buffer),
              size: 12,
            },
            {
              path: 'README.md',
              url: 'https://example.test/README.md',
              sha256: sha256(assets.get('https://example.test/README.md') as Buffer),
              size: 6,
            },
          ],
        }),
        assetDownloader: async (url) => {
          const content = assets.get(url)
          if (!content) throw new Error(`unexpected URL: ${url}`)
          return content
        },
        onProgress: (message) => progress.push(message),
      },
    )

    expect(result.written).toEqual(
      expect.arrayContaining([
        'resource/base/model/ocr/det.onnx',
        'resource/base/model/ocr/rec.onnx',
        'resource/base/model/ocr/keys.txt',
        'resource/base/model/ocr/README.md',
        'resource/base/model/ocr/manifest.json',
      ]),
    )
    expect(result.pending.some((item) => item.kind === 'ocr-model')).toBe(false)
    expect(await readFile(join(projectRoot, 'resource/base/model/ocr/det.onnx'))).toEqual(
      assets.get('https://example.test/det.onnx'),
    )
    expect(await readJson(join(projectRoot, 'resource/base/model/ocr/manifest.json'))).toMatchObject({
      assets: expect.arrayContaining([
        expect.objectContaining({
          path: 'det.onnx',
          sha256: sha256(assets.get('https://example.test/det.onnx') as Buffer),
          size: 4,
        }),
      ]),
    })
    expect(progress).toEqual([
      'Downloading OCR models...',
      'OCR models downloaded.',
    ])
  })

  it('provisions OCR models from the MaaCommonAssets submodule during project creation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const fixture = await mkdtemp(join(tmpdir(), 'cmp-maaassets-'))
    const fixtureModelDir = join(fixture, 'OCR/ppocr_v6/small')
    await mkdir(fixtureModelDir, { recursive: true })
    await writeFile(join(fixtureModelDir, 'det.onnx'), 'fixture detector', 'utf8')
    await writeFile(join(fixtureModelDir, 'rec.onnx'), 'fixture recognizer', 'utf8')
    await writeFile(join(fixtureModelDir, 'keys.txt'), 'fixture keys\n', 'utf8')
    await writeFile(join(fixtureModelDir, 'README.md'), '# fixture OCR\n', 'utf8')
    const runGit = async (cwd: string, args: string[]): Promise<void> => {
      await execFileAsync('git', args, { cwd })
    }
    await runGit(fixture, ['init'])
    await runGit(fixture, ['add', '--all'])
    await runGit(fixture, [
      '-c',
      'user.name=fixture',
      '-c',
      'user.email=fixture@example.test',
      'commit',
      '-m',
      'fixture models',
    ])

    const progress: string[] = []
    const result = await createProject(
      defaultOptions({
        name: 'maa-ocr-submodule-provision',
        allowPendingCommit: true,
        initializeGit: true,
      }),
      {
        downloadOcrModels: true,
        ocrSource: 'submodule',
        gitRunner: async (cwd, args) => {
          if (args[0] === 'clone') {
            await runGit(cwd, [
              'clone',
              fixture,
              ...args.slice(4),
            ])
            return
          }
          await runGit(cwd, args)
        },
        onProgress: (message) => progress.push(message),
      },
    )

    const projectRoot = join(root, 'maa-ocr-submodule-provision')
    expect(result.config.ocr).toEqual({
      source: 'submodule',
      submodulePath: 'MaaCommonAssets/OCR',
      files: {
        'README.md': 'ppocr_v6/small/README.md',
        'det.onnx': 'ppocr_v6/small/det.onnx',
        'keys.txt': 'ppocr_v6/small/keys.txt',
        'rec.onnx': 'ppocr_v6/small/rec.onnx',
      },
    })
    expect(result.written).toEqual(
      expect.arrayContaining([
        'resource/base/model/ocr/det.onnx',
        'resource/base/model/ocr/rec.onnx',
        'resource/base/model/ocr/keys.txt',
        'resource/base/model/ocr/README.md',
        '.gitmodules',
      ]),
    )
    expect(result.pending.some((item) => item.kind === 'ocr-model')).toBe(false)
    expect(await readFile(join(projectRoot, 'resource/base/model/ocr/det.onnx'), 'utf8')).toBe('fixture detector')
    expect(await readFile(join(projectRoot, '.gitmodules'), 'utf8')).toContain(
      'url = https://github.com/MaaXYZ/MaaCommonAssets.git',
    )
    expect(await readFile(join(projectRoot, '.gitignore'), 'utf8')).toContain('resource/base/model/ocr/')
    await expect(stat(join(projectRoot, 'resource/base/model/ocr/manifest.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
    expect(progress).toEqual([
      'Fetching OCR models from the MaaCommonAssets submodule...',
      'OCR models provisioned from submodule.',
    ])

    const committedFiles = await execFileAsync('git', ['ls-files'], { cwd: projectRoot })
    expect(committedFiles.stdout).toContain('.gitmodules')
    expect(committedFiles.stdout).toContain('MaaCommonAssets')
    expect(committedFiles.stdout).not.toContain('resource/base/model/ocr/det.onnx')
  })

  it('downloads OCR models when Git is unavailable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const assets = new Map<string, Buffer>([
      ['https://example.test/det.onnx', Buffer.from([9])],
      ['https://example.test/rec.onnx', Buffer.from([8])],
      ['https://example.test/keys.txt', Buffer.from('k')],
      ['https://example.test/README.md', Buffer.from('# r')],
    ])
    const progress: string[] = []
    const result = await createProject(defaultOptions({ name: 'maa-ocr-fallback' }), {
      downloadOcrModels: true,
      detectGitAvailability: async () => false,
      ocrManifestResolver: async () => ({
        schemaVersion: 1,
        assets: [
          ...[
            ...assets.entries(),
          ].map(([url, content]) => ({
            path: url.split('/').at(-1) as string,
            url,
            sha256: sha256(content),
            size: content.byteLength,
          })),
        ],
      }),
      assetDownloader: async (url) => {
        const content = assets.get(url)
        if (!content) throw new Error(`unexpected URL: ${url}`)
        return content
      },
      onProgress: (message) => progress.push(message),
    })

    const projectRoot = join(root, 'maa-ocr-fallback')
    expect(result.config.ocr).toBeUndefined()
    expect(progress).toEqual([
      'Downloading OCR models...',
      'OCR models downloaded.',
    ])
    expect(await readFile(join(projectRoot, 'resource/base/model/ocr/det.onnx'))).toEqual(
      assets.get('https://example.test/det.onnx'),
    )
    expect(await readJson(join(projectRoot, 'resource/base/model/ocr/manifest.json'))).toMatchObject({
      schemaVersion: 1,
    })
    await expect(stat(join(projectRoot, '.gitmodules'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(join(projectRoot, 'MaaCommonAssets'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(projectRoot, '.gitignore'), 'utf8')).not.toContain('resource/base/model/ocr/')
  })

  it('errors with recovery guidance when ocr.source points at a missing submodule', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-ocr-switch-missing', skipDownload: true }), {
      ocrSource: 'download',
    })
    const projectRoot = join(root, 'maa-ocr-switch-missing')
    const config = await readProjectConfig(projectRoot)
    config.ocr = {
      source: 'submodule',
      submodulePath: 'MaaCommonAssets/OCR',
      files: {
        'det.onnx': 'ppocr_v6/small/det.onnx',
      },
    }
    await writeFile(join(projectRoot, 'maa-project.json'), `${JSON.stringify(config, null, 4)}\n`, 'utf8')
    process.chdir(projectRoot)

    await expect(
      recordUpdateRequests(
        defaultOptions({
          update: [
            'ocr-models',
          ],
        }),
      ),
    ).rejects.toThrow(/git submodule add https:\/\/github\.com\/MaaXYZ\/MaaCommonAssets\.git MaaCommonAssets/)
  })

  it('removes the OCR gitignore line when updating models from the download source', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-ocr-switch-download', skipDownload: true }), {
      ocrSource: 'submodule',
    })
    const projectRoot = join(root, 'maa-ocr-switch-download')
    expect(await readFile(join(projectRoot, '.gitignore'), 'utf8')).toContain('resource/base/model/ocr/')
    const config = await readProjectConfig(projectRoot)
    config.ocr = {
      source: 'download',
    }
    await writeFile(join(projectRoot, 'maa-project.json'), `${JSON.stringify(config, null, 4)}\n`, 'utf8')
    process.chdir(projectRoot)

    const assets = new Map<string, Buffer>([
      ['https://example.test/det.onnx', Buffer.from([1])],
      ['https://example.test/rec.onnx', Buffer.from([2])],
      ['https://example.test/keys.txt', Buffer.from('k')],
      ['https://example.test/README.md', Buffer.from('# r')],
    ])
    const result = await recordUpdateRequests(
      defaultOptions({
        update: [
          'ocr-models',
        ],
      }),
      {
        ocrManifestResolver: async () => ({
          schemaVersion: 1,
          assets: [
            ...[
              ...assets.entries(),
            ].map(([url, content]) => ({
              path: url.split('/').at(-1) as string,
              url,
              sha256: sha256(content),
              size: content.byteLength,
            })),
          ],
        }),
        assetDownloader: async (url) => {
          const content = assets.get(url)
          if (!content) throw new Error(`unexpected URL: ${url}`)
          return content
        },
      },
    )

    expect(await readFile(join(projectRoot, '.gitignore'), 'utf8')).not.toContain('resource/base/model/ocr/')
    expect(result.written).toContain('.gitignore')
    expect(await readFile(join(projectRoot, 'resource/base/model/ocr/det.onnx'))).toEqual(
      assets.get('https://example.test/det.onnx'),
    )
  })

  it('adds the OCR gitignore line when copying models from a vendored submodule directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-ocr-switch-submodule', skipDownload: true }), {
      ocrSource: 'download',
    })
    const projectRoot = join(root, 'maa-ocr-switch-submodule')
    expect(await readFile(join(projectRoot, '.gitignore'), 'utf8')).not.toContain('resource/base/model/ocr/')
    const vendored = join(projectRoot, 'vendor/ocr-assets/ppocr_v6/small')
    await mkdir(vendored, { recursive: true })
    await writeFile(join(vendored, 'det.onnx'), 'vendored detector', 'utf8')
    const config = await readProjectConfig(projectRoot)
    config.ocr = {
      source: 'submodule',
      submodulePath: 'vendor/ocr-assets',
      files: {
        'det.onnx': 'ppocr_v6/small/det.onnx',
      },
    }
    await writeFile(join(projectRoot, 'maa-project.json'), `${JSON.stringify(config, null, 4)}\n`, 'utf8')
    process.chdir(projectRoot)

    const result = await recordUpdateRequests(
      defaultOptions({
        update: [
          'ocr-models',
        ],
      }),
    )

    const gitignore = await readFile(join(projectRoot, '.gitignore'), 'utf8')
    expect(gitignore).toContain('resource/base/model/ocr/')
    expect(gitignore).toContain('# OCR models are copied from the MaaCommonAssets submodule')
    expect(result.written).toContain('.gitignore')
    expect(await readFile(join(projectRoot, 'resource/base/model/ocr/det.onnx'), 'utf8')).toBe('vendored detector')
  })

  it('keeps submodule intent and a pending action when the submodule clone fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const progress: string[] = []
    const result = await createProject(defaultOptions({ name: 'maa-ocr-clone-fail' }), {
      downloadOcrModels: true,
      gitRunner: async () => {
        throw new Error('github unreachable')
      },
      onProgress: (message) => progress.push(message),
    })

    const projectRoot = join(root, 'maa-ocr-clone-fail')
    expect(result.config.ocr).toEqual({
      source: 'submodule',
      submodulePath: 'MaaCommonAssets/OCR',
      files: {
        'README.md': 'ppocr_v6/small/README.md',
        'det.onnx': 'ppocr_v6/small/det.onnx',
        'keys.txt': 'ppocr_v6/small/keys.txt',
        'rec.onnx': 'ppocr_v6/small/rec.onnx',
      },
    })
    expect(progress).toEqual([
      'Fetching OCR models from the MaaCommonAssets submodule...',
      'OCR model provisioning failed (github unreachable); continuing with a pending action.',
    ])
    expect(result.pending).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'ocr-model',
          reason: expect.stringContaining('github unreachable'),
          command: 'create-maa-project --update ocr-models',
        }),
      ]),
    )
    const ocrPending = result.pending.find((item) => item.kind === 'ocr-model')
    expect(ocrPending?.reason).toContain('insteadOf')
    expect(ocrPending?.reason).toContain('CREATE_MAA_PROJECT_OCR_ZIP_PATH')
    expect(await readFile(join(projectRoot, '.gitmodules'), 'utf8')).toContain('MaaCommonAssets')
    expect(await readFile(join(projectRoot, '.gitignore'), 'utf8')).toContain('resource/base/model/ocr/')
    expect(await readFile(join(projectRoot, 'resource/base/model/ocr/det.onnx'), 'utf8')).toBe('')
    await expect(stat(join(projectRoot, 'resource/base/model/ocr/manifest.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })

  it('keeps submodule intent and a pending action when downloads are skipped', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)

    const result = await createProject(defaultOptions({ name: 'maa-ocr-skip', skipDownload: true }), {
      ocrSource: 'submodule',
    })

    const projectRoot = join(root, 'maa-ocr-skip')
    expect(result.config.ocr).toEqual({
      source: 'submodule',
      submodulePath: 'MaaCommonAssets/OCR',
      files: {
        'README.md': 'ppocr_v6/small/README.md',
        'det.onnx': 'ppocr_v6/small/det.onnx',
        'keys.txt': 'ppocr_v6/small/keys.txt',
        'rec.onnx': 'ppocr_v6/small/rec.onnx',
      },
    })
    expect(result.pending).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'ocr-model',
          reason: expect.stringContaining('submodule'),
          command: 'create-maa-project --update ocr-models',
        }),
      ]),
    )
    expect(await readFile(join(projectRoot, '.gitmodules'), 'utf8')).toContain('MaaCommonAssets')
    expect(await readFile(join(projectRoot, '.gitignore'), 'utf8')).toContain('resource/base/model/ocr/')
    expect(await readFile(join(projectRoot, 'resource/base/model/ocr/det.onnx'), 'utf8')).toBe('')
    await expect(stat(join(projectRoot, 'resource/base/model/ocr/manifest.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })

  it('initializes a registered but empty OCR submodule during --update ocr-models', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(
      defaultOptions({
        name: 'maa-ocr-autoinit',
        skipDownload: true,
        initializeGit: true,
      }),
      {
        ocrSource: 'submodule',
      },
    )
    const projectRoot = join(root, 'maa-ocr-autoinit')
    process.chdir(projectRoot)

    const commands: Array<{ command: string; args: string[] }> = []
    const result = await recordUpdateRequests(
      defaultOptions({
        update: [
          'ocr-models',
        ],
      }),
      {
        commandRunner: async (cwd, command, args) => {
          commands.push({
            command,
            args,
          })
          if (command === 'git' && args[0] === 'submodule') {
            const modelDir = join(cwd, 'MaaCommonAssets/OCR/ppocr_v6/small')
            await mkdir(modelDir, { recursive: true })
            await writeFile(join(modelDir, 'det.onnx'), 'autoinit detector', 'utf8')
            await writeFile(join(modelDir, 'rec.onnx'), 'autoinit recognizer', 'utf8')
            await writeFile(join(modelDir, 'keys.txt'), 'keys\n', 'utf8')
            await writeFile(join(modelDir, 'README.md'), '# readme\n', 'utf8')
            return
          }
          throw new Error(`unexpected command: ${command} ${args.join(' ')}`)
        },
      },
    )

    expect(commands).toEqual([
      {
        command: 'git',
        args: [
          'submodule',
          'update',
          '--init',
          '--depth',
          '1',
          '--',
          'MaaCommonAssets',
        ],
      },
    ])
    expect(await readFile(join(projectRoot, 'resource/base/model/ocr/det.onnx'), 'utf8')).toBe('autoinit detector')
    expect(result.pending.some((item) => item.kind === 'ocr-model')).toBe(false)
  })

  it('clones the OCR submodule directly when the project is not a Git repository', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(
      defaultOptions({
        name: 'maa-ocr-nogit-clone',
        skipDownload: true,
        initializeGit: false,
      }),
      {
        ocrSource: 'submodule',
      },
    )
    const projectRoot = join(root, 'maa-ocr-nogit-clone')
    process.chdir(projectRoot)

    const result = await recordUpdateRequests(
      defaultOptions({
        update: [
          'ocr-models',
        ],
      }),
      {
        commandRunner: async (cwd, command, args) => {
          if (command === 'git' && args[0] === 'clone') {
            const modelDir = join(cwd, 'MaaCommonAssets/OCR/ppocr_v6/small')
            await mkdir(modelDir, { recursive: true })
            await writeFile(join(modelDir, 'det.onnx'), 'cloned detector', 'utf8')
            await writeFile(join(modelDir, 'rec.onnx'), 'cloned recognizer', 'utf8')
            await writeFile(join(modelDir, 'keys.txt'), 'keys\n', 'utf8')
            await writeFile(join(modelDir, 'README.md'), '# readme\n', 'utf8')
            return
          }
          throw new Error(`unexpected command: ${command} ${args.join(' ')}`)
        },
      },
    )

    expect(await readFile(join(projectRoot, 'resource/base/model/ocr/det.onnx'), 'utf8')).toBe('cloned detector')
    expect(result.pending.some((item) => item.kind === 'ocr-model')).toBe(false)
  })

  it('runs dependency updates and clears resolved pending items', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const commands: Array<{ root: string; command: string; args: string[] }> = []
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-deps-update', template: 'agent' }))
    const projectRoot = join(root, 'maa-deps-update')
    process.chdir(projectRoot)

    const result = await recordUpdateRequests(
      defaultOptions({
        update: [
          'node-deps',
          'python-deps',
        ],
      }),
      {
        commandRunner: async (cwd, command, args) => {
          commands.push({ root: cwd, command, args })
          if (command === 'pnpm') {
            await writeFile(join(cwd, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n\n", 'utf8')
          }
          if (command === 'uv' && args[0] === 'lock') {
            await writeFile(join(cwd, 'uv.lock'), '# updated uv lock\n', 'utf8')
          }
          if (command === 'uv' && args[0] === 'run') {
            await writeFile(
              join(cwd, 'requirements.in'),
              '# Generated from [project].dependencies in pyproject.toml.\nloguru\nmaafw\n',
              'utf8',
            )
          }
          if (command === 'uv' && args[0] === 'export') {
            await writeFile(join(cwd, 'requirements.txt'), 'maa-fw==0.0.0\r\n', 'utf8')
          }
        },
      },
    )

    expect(commands).toEqual([
      {
        root: projectRoot,
        command: 'pnpm',
        args: [
          'install',
          '--ignore-scripts',
          '--ignore-pnpmfile',
          '--ignore-workspace',
          '--lockfile-dir',
          '.',
          '--modules-dir',
          'node_modules',
          '--virtual-store-dir',
          join(projectRoot, 'node_modules/.pnpm'),
        ],
      },
      {
        root: projectRoot,
        command: 'uv',
        args: [
          'run',
          '--no-project',
          '--python',
          '3.13',
          'python',
          expect.stringMatching(/[\\/]create-maa-project-python-deps-[0-9a-f-]+-[^\\/]+[\\/]sync-requirements-in\.py$/),
        ],
      },
      {
        root: projectRoot,
        command: 'uv',
        args: [
          'lock',
        ],
      },
      {
        root: projectRoot,
        command: 'uv',
        args: [
          'export',
          '--format',
          'requirements-txt',
          '--no-hashes',
          '--no-emit-project',
          '--no-group',
          'dev',
          '--no-annotate',
          '--output-file',
          'requirements.txt',
        ],
      },
    ])
    expect(await readFile(join(projectRoot, 'requirements.txt'), 'utf8')).toContain(
      '# Dependabot: use --universal when updating this file.',
    )
    expect(result.written).toEqual(
      expect.arrayContaining([
        'pnpm-lock.yaml',
        'uv.lock',
        'requirements.in',
        'requirements.txt',
        'maa-project.json',
      ]),
    )
    expect(result.pending.some((item) => item.kind === 'node-deps')).toBe(false)
    expect(result.pending.some((item) => item.kind === 'python-deps')).toBe(false)
    // Desktop-only Agent projects keep `maafw` floating: Dependabot's lockfile updates own it.
    expect(await readFile(join(projectRoot, 'pyproject.toml'), 'utf8')).toContain('"maafw",')
    await expect(runSchemaValidator(projectRoot)).resolves.toBeDefined()
  })

  it('pins the Android pairing target into pyproject before uv locks', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(
      defaultOptions({
        name: 'maa-android-target-pin',
        template: 'agent',
        add: [
          'android',
        ],
        skipDownload: true,
      }),
    )
    const projectRoot = join(root, 'maa-android-target-pin')
    const configPath = join(projectRoot, 'maa-project.json')
    const config = JSON.parse(await readFile(configPath, 'utf8')) as { maafw: { version: string } }
    config.maafw.version = '5.15.0-beta.1'
    await writeFile(configPath, `${JSON.stringify(config, null, 4)}\n`, 'utf8')
    process.chdir(projectRoot)

    const pinsAtLock: string[] = []
    const result = await recordUpdateRequests(defaultOptions({ update: ['python-deps'] }), {
      productReleaseResolver: async () => {
        throw new Error('an exact maafw.version must skip channel resolution')
      },
      commandRunner: async (cwd, command, args) => {
        if (command !== 'uv') return
        if (args[0] === 'run') {
          await writeFile(join(cwd, 'requirements.in'), 'loguru\nmaafw==5.15.0-beta.1\n', 'utf8')
        }
        if (args[0] === 'lock') {
          pinsAtLock.push(await readFile(join(cwd, 'pyproject.toml'), 'utf8'))
          await writeFile(join(cwd, 'uv.lock'), '# lock\n', 'utf8')
        }
        if (args[0] === 'export') {
          // uv writes the PEP 440-normalized spelling even when pyproject carries the release one.
          await writeFile(join(cwd, 'requirements.txt'), 'loguru==0.7.3\nmaafw==5.15.0b1\n', 'utf8')
        }
      },
    })

    expect(pinsAtLock).toHaveLength(1)
    expect(pinsAtLock[0]).toContain('"maafw==5.15.0-beta.1"')
    expect(await readFile(join(projectRoot, 'pyproject.toml'), 'utf8')).toContain('"maafw==5.15.0-beta.1"')
    expect(result.written).toEqual(expect.arrayContaining(['pyproject.toml', 'requirements.txt']))
  })

  it('resolves an empty maafw.version from the channel and pins the same release', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(
      defaultOptions({
        name: 'maa-android-channel-pin',
        template: 'agent',
        add: [
          'android',
        ],
        skipDownload: true,
      }),
    )
    const projectRoot = join(root, 'maa-android-channel-pin')
    const configPath = join(projectRoot, 'maa-project.json')
    const config = JSON.parse(await readFile(configPath, 'utf8')) as { maafw: { channel: string } }
    config.maafw.channel = 'beta'
    await writeFile(configPath, `${JSON.stringify(config, null, 4)}\n`, 'utf8')
    process.chdir(projectRoot)

    const requests: Array<{ product: string; channel: string | undefined }> = []
    await recordUpdateRequests(defaultOptions({ update: ['python-deps'] }), {
      productReleaseResolver: async (request) => {
        requests.push({ product: request.product, channel: request.channel })
        return { tag: 'v5.15.0-beta.1', version: '5.15.0-beta.1' }
      },
      commandRunner: async (cwd, command, args) => {
        if (command !== 'uv') return
        if (args[0] === 'run') {
          await writeFile(join(cwd, 'requirements.in'), 'loguru\nmaafw==5.15.0-beta.1\n', 'utf8')
        }
        if (args[0] === 'lock') await writeFile(join(cwd, 'uv.lock'), '# lock\n', 'utf8')
        if (args[0] === 'export') {
          await writeFile(join(cwd, 'requirements.txt'), 'loguru==0.7.3\nmaafw==5.15.0b1\n', 'utf8')
        }
      },
    })

    expect(requests).toEqual([
      {
        product: 'MaaFramework',
        channel: 'beta',
      },
    ])
    expect(await readFile(join(projectRoot, 'pyproject.toml'), 'utf8')).toContain('"maafw==5.15.0-beta.1"')
  })

  it('fails when uv exports a maafw version other than the pairing target', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(
      defaultOptions({
        name: 'maa-android-target-drift',
        template: 'agent',
        add: [
          'android',
        ],
        skipDownload: true,
      }),
    )
    const projectRoot = join(root, 'maa-android-target-drift')
    const configPath = join(projectRoot, 'maa-project.json')
    const config = JSON.parse(await readFile(configPath, 'utf8')) as { maafw: { version: string } }
    config.maafw.version = '5.15.0-beta.1'
    await writeFile(configPath, `${JSON.stringify(config, null, 4)}\n`, 'utf8')
    process.chdir(projectRoot)

    await expect(
      recordUpdateRequests(defaultOptions({ update: ['python-deps'] }), {
        commandRunner: async (cwd, command, args) => {
          if (command !== 'uv') return
          if (args[0] === 'run') await writeFile(join(cwd, 'requirements.in'), 'maafw==5.15.0-beta.1\n', 'utf8')
          if (args[0] === 'lock') await writeFile(join(cwd, 'uv.lock'), '# lock\n', 'utf8')
          if (args[0] === 'export') await writeFile(join(cwd, 'requirements.txt'), 'maafw==5.14.3\n', 'utf8')
        },
      }),
    ).rejects.toThrow(/the APK would mix two framework versions/)
  })

  it('updates Python dependency files without modifying external hard links', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    process.chdir(root)
    await createProject(defaultOptions({ name: 'maa-python-hard-links', template: 'agent' }))
    const projectRoot = join(root, 'maa-python-hard-links')
    const originals = new Map<string, string>()
    for (const name of ['requirements.in', 'uv.lock', 'requirements.txt']) {
      const projectFile = join(projectRoot, name)
      const content = await readFile(projectFile, 'utf8')
      const outsideFile = join(root, `outside-${name}`)
      originals.set(name, content)
      await writeFile(outsideFile, content, 'utf8')
      await rm(projectFile)
      await link(outsideFile, projectFile)
    }
    process.chdir(projectRoot)

    await recordUpdateRequests(defaultOptions({ update: ['python-deps'] }), {
      commandRunner: async (cwd, command, args) => {
        if (command !== 'uv') return
        if (args[0] === 'run') await writeFile(join(cwd, 'requirements.in'), 'updated input\n', 'utf8')
        if (args[0] === 'lock') await writeFile(join(cwd, 'uv.lock'), 'updated lock\n', 'utf8')
        if (args[0] === 'export') await writeFile(join(cwd, 'requirements.txt'), 'updated==1\n', 'utf8')
      },
    })

    for (const [name, content] of originals) {
      expect(await readFile(join(root, `outside-${name}`), 'utf8')).toBe(content)
      expect(await readFile(join(projectRoot, name), 'utf8')).not.toBe(content)
    }
  })

  it('preserves one-time files in existing git directories', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cmp-'))
    const target = join(root, 'existing-git')
    await mkdir(target, { recursive: true })
    await execFileAsync('git', ['init'], { cwd: target })
    await writeFile(join(target, 'README.md'), '# User README\n', 'utf8')
    await writeFile(join(target, 'LICENSE'), 'User license\n', 'utf8')
    await writeFile(join(target, '.gitignore'), 'custom-cache/\n', 'utf8')
    process.chdir(root)

    const result = await createProject(defaultOptions({ name: 'existing-git', force: true }))

    const gitignore = await readFile(join(target, '.gitignore'), 'utf8')
    expect(result.skipped).toEqual(
      expect.arrayContaining([
        'README.md',
        'LICENSE',
      ]),
    )
    expect(await readFile(join(target, 'README.md'), 'utf8')).toBe('# User README\n')
    expect(await readFile(join(target, 'LICENSE'), 'utf8')).toBe('User license\n')
    expect(gitignore).toBe('custom-cache/\n')

    await writeFile(join(target, '.gitignore'), `${gitignore}local-only/\n`, 'utf8')
    await clearPending(target)

    await expect(runSchemaValidator(target)).resolves.toBeDefined()
  })
})

function expectReleaseWorkflowTargets(releaseWorkflow: string): void {
  expect(releaseWorkflow.match(/artifact_os:/g) ?? []).toHaveLength(EXPECTED_RELEASE_TARGETS.length)
  for (const target of EXPECTED_RELEASE_TARGETS) {
    expect(releaseWorkflow).toContain(`          - os: ${target.runner}
            artifact_os: ${target.artifactOs}
            arch: ${target.arch}
            runtime_os: ${target.runtimeOs}
            runtime_arch: ${target.runtimeArch}
            ext: ${target.ext}`)
  }
}

function expectReleaseScriptTargets(releaseScript: string): void {
  for (const target of EXPECTED_RELEASE_TARGETS) {
    expect(releaseScript).toContain(`"${target.artifactOs}"`)
    expect(releaseScript).toContain(`"${target.arch}"`)
    expect(releaseScript).toContain(`"${target.ext}"`)
    expect(releaseScript).toContain('suffix: "MFAA"')
  }
}

function currentRuntimePlatformForTest(): string {
  const os =
    process.platform === 'win32'
      ? 'win'
      : process.platform === 'darwin'
        ? 'osx'
        : process.platform === 'linux'
          ? 'linux'
          : undefined
  const arch = process.arch === 'x64' ? 'x64' : process.arch === 'arm64' ? 'arm64' : undefined
  if (!os || !arch) {
    throw new Error(`unsupported test platform: ${process.platform}-${process.arch}`)
  }
  return `${os}-${arch}`
}

function mfaaEntrypointForTest(slug: string, runtimePlatform: string): string {
  return runtimePlatform.startsWith('win-') ? `${slug}.exe` : slug
}

// The release smoke requires both libraries the Agent loads; the names follow the platform, so a
// per-platform fixture has to spell them out instead of writing MaaFramework.dll everywhere.
// The prepared interpreter carries the Agent dependencies, including the copy of MaaFramework that
// lives inside the `maa` wheel and that the release build strips.
function wheelMaaBinPath(pythonRoot: string, runtimePlatform: string): string {
  return runtimePlatform.startsWith('win-')
    ? join(pythonRoot, 'Lib/site-packages/maa/bin')
    : join(pythonRoot, 'lib/python3.13/site-packages/maa/bin')
}

function frameworkLibraryNamesForTest(runtimePlatform: string): string[] {
  if (runtimePlatform.startsWith('win-')) return ['MaaFramework.dll', 'MaaAgentServer.dll']
  if (runtimePlatform.startsWith('osx-')) return ['libMaaFramework.dylib', 'libMaaAgentServer.dylib']
  return ['libMaaFramework.so', 'libMaaAgentServer.so']
}

function defaultOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    template: 'pipeline',
    add: [
      'dev-tools',
      'github',
    ],
    update: [],
    doctor: false,
    yes: true,
    noInteractive: true,
    force: false,
    clearStaleLock: false,
    allowNonGitDir: false,
    allowPendingCommit: false,
    skipDownload: false,
    verbose: false,
    noColor: false,
    assist: false,
    dryRun: false,
    listBackups: false,
    cleanCache: false,
    report: false,
    explicitTemplate: false,
    // Pin the legacy opt-in behavior so generic scaffold tests do not run real
    // git commands; the non-interactive default is covered in git-initialization.test.ts.
    initializeGit: false,
    ...overrides,
  }
}

function minimalOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return defaultOptions({ add: [], ...overrides })
}

function createTarGzArchive(
  files: Array<{
    path: string
    content: Buffer
    mode: number
  }>,
): Buffer {
  const chunks: Buffer[] = []
  for (const file of files) {
    const header = Buffer.alloc(512)
    writeTarString(header, file.path, 0, 100)
    writeTarOctal(header, file.mode, 100, 8)
    writeTarOctal(header, 0, 108, 8)
    writeTarOctal(header, 0, 116, 8)
    writeTarOctal(header, file.content.byteLength, 124, 12)
    writeTarOctal(header, 0, 136, 12)
    header.fill(0x20, 148, 156)
    header[156] = '0'.charCodeAt(0)
    writeTarString(header, 'ustar', 257, 6)
    writeTarString(header, '00', 263, 2)
    let checksum = 0
    for (const byte of header) checksum += byte
    writeTarOctal(header, checksum, 148, 8)
    chunks.push(header, file.content)
    const padding = (512 - (file.content.byteLength % 512)) % 512
    if (padding > 0) chunks.push(Buffer.alloc(padding))
  }
  chunks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(chunks))
}

function createZipArchive(
  files: Array<{
    path: string
    content: Buffer
    mode?: number
  }>,
): Buffer {
  const localChunks: Buffer[] = []
  const centralChunks: Buffer[] = []
  let offset = 0
  for (const file of files) {
    const name = Buffer.from(file.path, 'utf8')
    const checksum = crc32(file.content)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt32LE(0, 10)
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(file.content.byteLength, 18)
    local.writeUInt32LE(file.content.byteLength, 22)
    local.writeUInt16LE(name.byteLength, 26)
    local.writeUInt16LE(0, 28)
    localChunks.push(local, name, file.content)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt32LE(0, 12)
    central.writeUInt32LE(checksum, 16)
    central.writeUInt32LE(file.content.byteLength, 20)
    central.writeUInt32LE(file.content.byteLength, 24)
    central.writeUInt16LE(name.byteLength, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE((file.mode ?? 0o644) << 16, 38)
    central.writeUInt32LE(offset, 42)
    centralChunks.push(central, name)
    offset += local.byteLength + name.byteLength + file.content.byteLength
  }

  const centralDirectory = Buffer.concat(centralChunks)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralDirectory.byteLength, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)
  return Buffer.concat([
    ...localChunks,
    centralDirectory,
    end,
  ])
}

function writeTarString(buffer: Buffer, value: string, offset: number, length: number): void {
  buffer.write(value, offset, Math.min(Buffer.byteLength(value), length), 'utf8')
}

function writeTarOctal(buffer: Buffer, value: number, offset: number, length: number): void {
  const text = value
    .toString(8)
    .padStart(length - 1, '0')
    .slice(-(length - 1))
  buffer.write(`${text}\0`, offset, length, 'ascii')
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'))
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function clearPending(root: string, options: { writePnpmLock?: boolean } = {}): Promise<void> {
  if (options.writePnpmLock ?? true) {
    await writeFile(join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n\n", 'utf8')
  }
}

async function findBackedUpFile(root: string, target: string): Promise<boolean> {
  const entries = await readdir(root, { withFileTypes: true })
  for (const entry of entries) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) {
      if (await findBackedUpFile(path, target)) return true
      continue
    }
    if (path.replaceAll('\\', '/').endsWith(`/${target}`)) return true
  }
  return false
}

async function withEnvironment(values: Record<string, string | undefined>, action: () => Promise<void>): Promise<void> {
  const previous = new Map<string, string | undefined>()
  for (const name of Object.keys(values)) {
    previous.set(name, process.env[name])
    const value = values[name]
    if (value === undefined) {
      delete process.env[name]
    } else {
      process.env[name] = value
    }
  }
  try {
    await action()
  } finally {
    for (const [
      name,
      value,
    ] of previous) {
      if (value === undefined) {
        delete process.env[name]
      } else {
        process.env[name] = value
      }
    }
  }
}
