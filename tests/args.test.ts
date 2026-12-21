import { describe, expect, it } from 'vitest'
import { applyCliEnvironment, formatCliHelp, parseArgs, validateCommandModes } from '../src/args.js'

describe('parseArgs', () => {
  it('parses create options', () => {
    const options = parseArgs([
      '测试项目',
      '--name',
      '显示名',
      '--template',
      'agent',
      '--skip-download',
      '--slug',
      'arknights-helper',
      '--controller',
      'Win32',
    ])

    expect(options.name).toBe('测试项目')
    expect(options.displayName).toBe('显示名')
    expect(options.template).toBe('agent')
    expect(options.slug).toBe('arknights-helper')
    expect(options.skipDownload).toBe(true)
    expect(options.controllers).toEqual([
      'Win32',
    ])
  })

  it('parses multiple control targets', () => {
    const options = parseArgs([
      '--controller',
      'ADB,Win32',
      '--controller',
      'macos',
    ])

    expect(options.controllers).toEqual([
      'Adb',
      'Win32',
      'MacOS',
    ])
  })

  it('accepts the controller kind MaaFW writes into interface.json', () => {
    const options = parseArgs([
      '--controller',
      'Linux',
    ])

    expect(options.controllers).toEqual([
      'Linux',
    ])
  })

  it('accepts the iOS device controller kind', () => {
    const options = parseArgs([
      '--controller',
      'ios',
    ])

    expect(options.controllers).toEqual([
      'IOS',
    ])
  })

  it('still accepts the pre-rename WlRoots spelling', () => {
    const options = parseArgs([
      '--controller',
      'WlRoots',
    ])

    expect(options.controllers).toEqual([
      'Linux',
    ])
  })

  it('rejects the Custom controller because a dynamic library cannot be scaffolded', () => {
    expect(() =>
      parseArgs([
        '--controller',
        'Custom',
      ]),
    ).toThrow('cannot be scaffolded')
  })

  it('accepts the HarmonyOS and Win32ChildSession controller kinds', () => {
    const options = parseArgs([
      '--controller',
      'harmonyos,win32childsession',
    ])

    expect(options.controllers).toEqual([
      'HarmonyOS',
      'Win32ChildSession',
    ])
  })

  it('accepts the Browser controller kind', () => {
    const options = parseArgs([
      '--controller',
      'browser',
    ])

    expect(options.controllers).toEqual([
      'Browser',
    ])
  })

  it('rejects unknown options', () => {
    expect(() =>
      parseArgs([
        '--bad',
      ]),
    ).toThrow('Unknown option')
  })

  it('parses resource pack folder after --add resource-pack', () => {
    const options = parseArgs([
      '--add',
      'resource-pack',
      'extra',
      '--label',
      '额外资源',
    ])

    expect(options.add).toEqual([
      'resource-pack',
    ])
    expect(options.resourcePackSlug).toBe('extra')
    expect(options.label).toBe('额外资源')
  })

  it('parses sync positional value', () => {
    const options = parseArgs([
      '--sync',
      'github-url',
      'https://github.com/MaaXYZ/MaaXX',
    ])

    expect(options.sync).toBe('github-url')
    expect(options.syncValue).toBe('https://github.com/MaaXYZ/MaaXX')
  })

  it('parses doctor report mode', () => {
    const options = parseArgs([
      '--doctor',
      '--report',
    ])

    expect(options.doctor).toBe(true)
    expect(options.report).toBe(true)
  })

  it('parses MCP server mode', () => {
    const options = parseArgs([
      '--mcp',
      '--root',
      './workspace',
    ])

    expect(options.mcp).toBe(true)
    expect(options.mcpRoot).toBe('./workspace')
    expect(() => validateCommandModes(options)).not.toThrow()
  })

  it('parses help and CLI version aliases without changing project --version', () => {
    expect(parseArgs(['--help']).help).toBe(true)
    expect(parseArgs(['-h']).help).toBe(true)
    expect(parseArgs(['--cli-version']).cliVersion).toBe(true)
    expect(parseArgs(['-V']).cliVersion).toBe(true)
    expect(parseArgs(['--version', '1.2.3']).version).toBe('1.2.3')
  })

  it('parses interactive prompt language', () => {
    expect(
      parseArgs([
        '--lang',
        'zh',
      ]).lang,
    ).toBe('zh-CN')
    expect(
      parseArgs([
        '--lang',
        'en',
      ]).lang,
    ).toBe('en')
    expect(() =>
      parseArgs([
        '--lang',
        'fr',
      ]),
    ).toThrow('--lang must be one of: auto, en, zh-CN')
  })

  it('parses explicit git initialization choices and leaves unset default undefined', () => {
    expect(parseArgs(['my-project']).initializeGit).toBeUndefined()
    expect(
      parseArgs([
        'my-project',
        '--git',
      ]).initializeGit,
    ).toBe(true)
    expect(
      parseArgs([
        'my-project',
        '--no-git',
      ]).initializeGit,
    ).toBe(false)
  })

  it('documents default git initialization behavior in help text', () => {
    const help = formatCliHelp('0.1.0')
    expect(help).toContain('--git | --no-git')
    expect(help).toContain('Default: initialize')
    expect(help).toContain('unless the target is inside an existing Git repository')
  })

  it('parses explicit stale lock cleanup', () => {
    expect(
      parseArgs([
        '--clear-stale-lock',
      ]).clearStaleLock,
    ).toBe(true)
  })

  it('makes --yes non-interactive while preserving its distinct intent', () => {
    expect(parseArgs(['my-project', '--yes'])).toMatchObject({
      name: 'my-project',
      yes: true,
      noInteractive: true,
    })
  })

  it('rejects removed managed-file options', () => {
    expect(() => parseArgs(['--diff'])).toThrow('Unknown option: --diff')
    expect(() => parseArgs(['--accept-changes'])).toThrow('Unknown option: --accept-changes')
  })

  it('parses reserved assist and migration options', () => {
    const assisted = parseArgs([
      'my-project',
      '--assist',
      '--from',
      '../M9A',
    ])
    const migration = parseArgs([
      '--migrate',
      '.',
      '--target',
      './new-project',
      '--dry-run',
    ])

    expect(assisted.assist).toBe(true)
    expect(assisted.from).toBe('../M9A')
    expect(migration.migrate).toBe('.')
    expect(migration.target).toBe('./new-project')
    expect(migration.dryRun).toBe(true)
  })

  it('parses backup inspection and restore preview options', () => {
    expect(parseArgs(['--list-backups']).listBackups).toBe(true)
    expect(parseArgs(['--show-backup', 'backup-1']).showBackup).toBe('backup-1')
    expect(parseArgs(['--restore', 'backup-2', '--dry-run'])).toMatchObject({
      restore: 'backup-2',
      dryRun: true,
    })
  })
})

describe('validateCommandModes', () => {
  it.each([
    {
      argv: [
        '--doctor',
        '--sync',
        'version',
        '--version',
        '9.9.9',
      ],
      modes: '--doctor, --sync',
    },
    {
      argv: [
        '--clean-cache',
        '--restore',
        'backup-1',
      ],
      modes: '--restore, --clean-cache',
    },
    {
      argv: ['--list-backups', '--show-backup', 'backup-1'],
      modes: '--list-backups, --show-backup',
    },
    {
      argv: [
        '--update',
        'schema',
        '--add',
        'github',
      ],
      modes: '--update, --add',
    },
    {
      argv: [
        '--mcp',
        '--doctor',
      ],
      modes: '--doctor, --mcp',
    },
    {
      argv: [
        'new-project',
        '--doctor',
      ],
      modes: 'create, --doctor',
    },
    {
      argv: [
        '--help',
        '--doctor',
      ],
      modes: '--help, --doctor',
    },
    {
      argv: [
        '--cli-version',
        '--mcp',
      ],
      modes: '--cli-version, --mcp',
    },
  ])('rejects conflicting command modes: $modes', ({ argv, modes }) => {
    expect(() => validateCommandModes(parseArgs(argv))).toThrow(
      `Command modes are mutually exclusive; choose only one: ${modes}`,
    )
  })

  it.each([
    { argv: [] },
    {
      argv: [
        '--doctor',
        '--report',
      ],
    },
    {
      argv: [
        '--update',
        'schema',
        '--update',
        'node-deps',
      ],
    },
    {
      argv: [
        '--add',
        'dev-tools',
        '--add',
        'github',
      ],
    },
    {
      argv: [
        'new-project',
        '--add',
        'github',
      ],
    },
    { argv: ['--list-backups'] },
    { argv: ['--show-backup', 'backup-1', '--report'] },
    { argv: ['--restore', 'backup-1', '--dry-run'] },
  ])('accepts a single command mode: $argv', ({ argv }) => {
    expect(() => validateCommandModes(parseArgs(argv))).not.toThrow()
  })

  it('rejects dry-run without restore', () => {
    expect(() => validateCommandModes(parseArgs(['--dry-run']))).toThrow('--dry-run requires --restore <backup-id>.')
  })

  it.each([
    { argv: ['--doctor', '--template', 'agent'], message: '--template is not valid with --doctor.' },
    { argv: ['--update', 'schema', '--skip-download'], message: '--skip-download is not valid with --update.' },
    { argv: ['--add', 'community', '--license', 'MIT'], message: '--license is only valid' },
    { argv: ['--sync', 'version', '--name', 'Wrong field'], message: '--name is only valid' },
    { argv: ['--clean-cache', '--clear-stale-lock'], message: '--clear-stale-lock is not valid' },
    { argv: ['--mcp', '--report'], message: '--report is not valid with --mcp.' },
    { argv: ['--mcp', '--verbose'], message: '--verbose is not valid with --mcp.' },
    { argv: ['--doctor', '--root', './workspace'], message: '--root is not valid with --doctor.' },
    { argv: ['--help', '--no-color'], message: '--no-color is not valid with --help.' },
    { argv: ['--help', '--log-file', 'help.log'], message: '--log-file is not valid with --help.' },
    { argv: ['--add', 'github', '--label', 'Ignored'], message: '--label is only valid' },
  ])('rejects options that do not apply to the selected command: $argv', ({ argv, message }) => {
    expect(() => validateCommandModes(parseArgs(argv))).toThrow(message)
  })

  it.each([
    { argv: ['--sync', 'display-name', '--name', 'New name'] },
    { argv: ['--sync', 'version', '--version', '1.2.3'] },
    { argv: ['--sync', 'license', '--license', 'MIT'] },
    { argv: ['--sync', 'network', '--network', 'official'] },
    { argv: ['--add', 'resource-pack', 'extra', '--label', 'Extra Resource'] },
    { argv: ['--restore', 'backup-1', '--clear-stale-lock'] },
  ])('accepts options with a command that consumes them: $argv', ({ argv }) => {
    expect(() => validateCommandModes(parseArgs(argv))).not.toThrow()
  })

  it('applies standard no-color variables for this process and child tools', () => {
    const environment: NodeJS.ProcessEnv = {}
    applyCliEnvironment(parseArgs(['--no-color']), environment)

    expect(environment).toMatchObject({ NO_COLOR: '1', FORCE_COLOR: '0' })
  })

  it.each([
    { argv: ['--sync', 'display-name', 'One', '--name', 'Two'], option: '--name' },
    { argv: ['--sync', 'version', '1.0.0', '--version', '2.0.0'], option: '--version' },
    { argv: ['--sync', 'license', 'MIT', '--license', 'AGPL-3.0-or-later'], option: '--license' },
    { argv: ['--sync', 'network', 'auto', '--network', 'official'], option: '--network' },
  ])('rejects duplicate positional and named sync value sources: $argv', ({ argv, option }) => {
    expect(() => validateCommandModes(parseArgs(argv))).toThrow(`use either its positional value or ${option}`)
  })
})

describe('formatCliHelp', () => {
  it('documents creation, maintenance, version, and representative examples', () => {
    const help = formatCliHelp('1.2.3')

    expect(help).toContain('create-maa-project 1.2.3')
    expect(help).toContain('create-maa-project [project] [creation options]')
    expect(help).toContain('--add <addon>')
    expect(help).toContain('--sync <target> [value]')
    expect(help).toContain('--update <target>')
    expect(help).toContain('runtime:mfa, runtime:mxu')
    expect(help).toContain('--doctor')
    expect(help).toContain('--list-backups')
    expect(help).toContain('--show-backup <backup-id>')
    expect(help).toContain('--restore <backup-id>')
    expect(help).toContain('--dry-run')
    expect(help).toContain('--clean-cache')
    expect(help).toContain('--mcp')
    expect(help).toContain('--root <path>')
    expect(help).toContain('--verbose')
    expect(help).toContain('--no-color')
    expect(help).toContain('-V, --cli-version')
    expect(help).toContain('--version <semver>')
    expect(help).toContain('Examples:')
  })
})
