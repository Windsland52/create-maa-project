import { execFile } from 'node:child_process'
import { access, chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import { Ajv, type AnySchema } from 'ajv'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import packageJson from '../package.json' with { type: 'json' }
import { createMcpServer } from '../src/mcp.js'
import { inspectProjectBackup, listProjectBackups, withProjectWriteLock, writeGeneratedFiles } from '../src/project.js'
import { testChildEnv } from './child-env.js'

type JsonRpcResponse = {
  jsonrpc: '2.0'
  id: number
  result?: unknown
  error?: {
    code: number
    message: string
  }
}

type JsonReport = {
  schemaVersion: 1
  tool: 'create-maa-project'
  command: string
  ok: boolean
  exitCode: number
  root: string
  pending: Array<{ kind: string; reason: string; command: string }>
  written: string[]
  removed: string[]
  backupId?: string
  backupScope?: string
  backup?: {
    operation: string
    backupId?: string
    restored?: string[]
    removed?: string[]
    preRestoreBackupId?: string
    backups?: Array<{ id: string }>
    backup?: {
      id: string
      status?: string
      entries: Array<{ path: string; action: string }>
    }
  }
  doctor?: {
    lines: string[]
    checks: Array<{ id: string; status: 'pass' | 'fail' | 'skipped'; summary: string; details: string[] }>
  }
  error?: { message: string; code: string; causeCode?: string }
}

type ProjectContextOutput = {
  schemaVersion: 1
  tool: 'get_project_context'
  ok: boolean
  serverRoot: string
  projectPath: string
  projectRoot: string | null
  projectConfigPath: string | null
  hasProjectConfig: boolean
  error?: { message: string }
}

type ToolCallResult = {
  content: Array<{ type: 'text'; text: string }>
  structuredContent?: JsonReport | ProjectContextOutput
  isError?: boolean
}

type ListedSchema = {
  type?: string
  properties?: Record<string, ListedSchema>
  required?: string[]
  items?: ListedSchema
  enum?: unknown[]
  const?: unknown
  oneOf?: ListedSchema[]
  allOf?: ListedSchema[]
  anyOf?: ListedSchema[]
  not?: ListedSchema
  if?: ListedSchema
  then?: ListedSchema
  contains?: ListedSchema
  additionalProperties?: boolean
  minItems?: number
  uniqueItems?: boolean
  [keyword: string]: unknown
}

type ToolListResult = {
  tools: Array<{
    name: string
    description?: string
    inputSchema: ListedSchema & { type: 'object' }
    outputSchema?: ListedSchema & { type: 'object' }
    annotations?: {
      title?: string
      readOnlyHint?: boolean
      destructiveHint?: boolean
      idempotentHint?: boolean
      openWorldHint?: boolean
    }
  }>
}

const execFileAsync = promisify(execFile)
const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const distCli = join(repoRoot, 'dist/index.js')
const tempRoots: string[] = []
const sessions: McpSession[] = []
const MCP_TEST_TIMEOUT_MS = 40000
// A cancelled child can stay unkillable for seconds on a loaded runner, because SIGKILL is
// delivered only once the target is scheduled again; the death check gets its own budget.
const MCP_CANCEL_PROCESS_TIMEOUT_MS = 15000
const schemaAjv = new Ajv({ allErrors: true, strict: false })

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.close()))
  await Promise.all(tempRoots.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

afterAll(async () => {
  await Promise.all(sessions.splice(0).map((session) => session.close()))
})

describe('MCP server', () => {
  it(
    'responds to initialize over MCP transport',
    async () => {
      const session = await startSession(await tempRoot())
      const response = await initialize(session)

      expect(response.error).toBeUndefined()
      expect(response.result).toMatchObject({
        serverInfo: {
          name: 'create-maa-project',
          version: packageJson.version,
        },
        capabilities: {
          tools: {},
        },
      })
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'publishes schemas that discriminate input and output variants',
    async () => {
      const session = await startSession(await tempRoot())
      await initialize(session)
      const response = await session.request('tools/list')
      const tools = (response.result as ToolListResult).tools
      const createTool = toolByName(tools, 'create_project')
      const syncTool = toolByName(tools, 'sync')
      const updateTool = toolByName(tools, 'update')
      const addTool = toolByName(tools, 'add')

      expect(schemaProperty(createTool.inputSchema, 'controllers')).toMatchObject({
        minItems: 1,
        uniqueItems: true,
      })
      expect(createTool.inputSchema.allOf).toHaveLength(2)
      expect(syncTool.inputSchema.oneOf).toHaveLength(4)
      expect(schemaProperty(updateTool.inputSchema, 'targets')).toMatchObject({ minItems: 1 })
      expect(schemaProperty(addTool.inputSchema, 'addons')).toMatchObject({ minItems: 1, uniqueItems: true })
      expect(addTool.inputSchema.allOf).toHaveLength(2)

      expectSchemaValidity(createTool.inputSchema, {
        name: 'project',
        template: 'pipeline',
        controllers: ['Adb'],
      })
      expectSchemaValidity(
        createTool.inputSchema,
        { name: 'project', template: 'pipeline', controllers: ['Adb', 'Adb'] },
        false,
      )
      expectSchemaValidity(
        createTool.inputSchema,
        { name: 'project', template: 'pipeline', controllers: ['Adb'], add: ['resource-pack'] },
        false,
      )
      expectSchemaValidity(createTool.inputSchema, {
        name: 'project',
        template: 'pipeline',
        controllers: ['Adb'],
        add: ['resource-pack'],
        resourcePackSlug: 'extra',
      })
      expectSchemaValidity(syncTool.inputSchema, { target: 'metadata' })
      expectSchemaValidity(syncTool.inputSchema, { target: 'metadata', value: 'unexpected' }, false)
      expectSchemaValidity(syncTool.inputSchema, { target: 'license', value: 'invalid' }, false)
      expectSchemaValidity(syncTool.inputSchema, { target: 'license', value: 'MIT' })
      expectSchemaValidity(updateTool.inputSchema, { targets: [] }, false)
      expectSchemaValidity(addTool.inputSchema, {}, false)
      expectSchemaValidity(addTool.inputSchema, { addon: 'community' })
      expectSchemaValidity(addTool.inputSchema, { addons: ['community', 'dependabot'] })
      expectSchemaValidity(addTool.inputSchema, { addon: 'community', addons: ['dependabot'] }, false)
      expectSchemaValidity(addTool.inputSchema, { addons: [] }, false)
      expectSchemaValidity(addTool.inputSchema, { addons: ['community', 'community'] }, false)
      expectSchemaValidity(addTool.inputSchema, { addon: 'resource-pack' }, false)
      expectSchemaValidity(addTool.inputSchema, { addon: 'resource-pack', resourcePackSlug: 'extra' })
      expectSchemaValidity(addTool.inputSchema, { addons: ['community', 'resource-pack'] }, false)
      expectSchemaValidity(addTool.inputSchema, {
        addons: ['community', 'resource-pack'],
        resourcePackSlug: 'extra',
      })
      expectSchemaValidity(addTool.inputSchema, { addon: 'community', label: 'ignored' }, false)

      const reportCommands: Record<string, string> = {
        create_project: 'create',
        doctor: 'doctor',
        sync: 'sync',
        update: 'update',
        add: 'add',
        list_backups: 'backup',
        show_backup: 'backup',
        restore: 'backup',
        clean_cache: 'clean-cache',
      }
      for (const [name, command] of Object.entries(reportCommands)) {
        const schema = toolByName(tools, name).outputSchema
        expect(schema?.additionalProperties, name).toBe(false)
        expect(schemaProperty(schema, 'command').const, name).toBe(command)
        expect(schema?.oneOf?.length, name).toBeGreaterThanOrEqual(2)
      }

      const createOutput = createTool.outputSchema
      const createSuccess = jsonReportFixture('create')
      expectSchemaValidity(createOutput, createSuccess)
      expectSchemaValidity(createOutput, { ...createSuccess, backupId: 'backup-1' }, false)
      expectSchemaValidity(createOutput, {
        ...createSuccess,
        backupId: 'backup-1',
        backupScope: 'managed-files',
      })
      expectSchemaValidity(createOutput, {
        ...createSuccess,
        git: { initialized: true, committed: true },
      })
      expectSchemaValidity(createOutput, {
        ...createSuccess,
        git: { initialized: false, committed: false, reason: 'git is not installed' },
      })
      expectSchemaValidity(createOutput, { ...createSuccess, command: 'update' }, false)
      expectSchemaValidity(createOutput, {
        ...createSuccess,
        ok: false,
        exitCode: 1,
        error: { message: 'failed', code: 'CMP_CREATE_FAILED' },
      })
      expectSchemaValidity(createOutput, { ...createSuccess, ok: false, exitCode: 1 }, false)

      const doctorOutput = toolByName(tools, 'doctor').outputSchema
      expectSchemaValidity(doctorOutput, {
        ...jsonReportFixture('doctor'),
        ok: false,
        exitCode: 1,
        doctor: { lines: ['[ERR] invalid'], checks: [] },
      })
      expectSchemaValidity(doctorOutput, {
        ...jsonReportFixture('doctor'),
        ok: false,
        exitCode: 1,
        error: { message: 'failed', code: 'CMP_DOCTOR_FAILED' },
      })
      expectSchemaValidity(doctorOutput, { ...jsonReportFixture('doctor'), ok: false, exitCode: 1 }, false)

      const listOutput = toolByName(tools, 'list_backups').outputSchema
      const listReport = {
        ...jsonReportFixture('backup'),
        backupScope: 'managed-files',
        backup: { operation: 'list', backups: [] },
      }
      expectSchemaValidity(listOutput, listReport)
      expect(schemaProperty(schemaProperty(listOutput, 'backup'), 'operation').const).toBe('list')

      const showOutput = toolByName(tools, 'show_backup').outputSchema
      const inspection = {
        id: 'backup-1',
        format: 'managed-files',
        createdAt: '2026-07-28T00:00:00.000Z',
        command: 'test',
        status: 'complete',
        entries: [],
      }
      expectSchemaValidity(showOutput, {
        ...jsonReportFixture('backup'),
        backupScope: 'managed-files',
        backup: { operation: 'show', backup: inspection },
      })
      expectSchemaValidity(showOutput, listReport, false)

      const restoreOutput = toolByName(tools, 'restore').outputSchema
      expectSchemaValidity(restoreOutput, {
        ...jsonReportFixture('backup'),
        backupScope: 'managed-files',
        backup: { operation: 'restore-preview', backup: inspection },
      })
      expectSchemaValidity(restoreOutput, {
        ...jsonReportFixture('backup'),
        backupId: 'pre-restore-backup',
        backupScope: 'managed-files',
        backup: {
          operation: 'restore',
          backupId: 'selected-backup',
          restored: ['maa-project.json'],
          removed: [],
          preRestoreBackupId: 'pre-restore-backup',
        },
      })
      expectSchemaValidity(
        restoreOutput,
        {
          ...jsonReportFixture('backup'),
          backupId: 'impossible-for-preview',
          backupScope: 'managed-files',
          backup: { operation: 'restore-preview', backup: inspection },
        },
        false,
      )
      expectSchemaValidity(restoreOutput, listReport, false)

      const contextOutput = toolByName(tools, 'get_project_context').outputSchema
      const contextBase = {
        schemaVersion: 1,
        tool: 'get_project_context',
        serverRoot: 'C:/workspace',
        projectPath: '.',
        hasProjectConfig: false,
      }
      expectSchemaValidity(contextOutput, {
        ...contextBase,
        ok: true,
        projectRoot: 'C:/workspace',
        projectConfigPath: 'C:/workspace/maa-project.json',
      })
      expectSchemaValidity(contextOutput, {
        ...contextBase,
        ok: false,
        projectRoot: null,
        projectConfigPath: null,
        error: { message: 'invalid path' },
      })
      expectSchemaValidity(
        contextOutput,
        { ...contextBase, ok: false, projectRoot: null, projectConfigPath: null },
        false,
      )
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'validates actual tool results against their advertised output schemas',
    async () => {
      const root = await tempRoot()
      const session = await startSession(root)
      await initialize(session)
      const toolsResponse = await session.request('tools/list')
      const tools = (toolsResponse.result as ToolListResult).tools
      const callAndValidate = async (name: string, args: Record<string, unknown>): Promise<ToolCallResult> => {
        const response = await session.request('tools/call', { name, arguments: args })
        expect(response.error, name).toBeUndefined()
        const result = response.result as ToolCallResult
        const payload = JSON.parse(result.content[0]!.text) as unknown
        expect(result.structuredContent, name).toEqual(payload)
        expectSchemaValidity(toolByName(tools, name).outputSchema, payload)
        return result
      }

      await callAndValidate('get_project_context', {})
      const created = await callAndValidate('create_project', {
        name: 'schema-project',
        template: 'pipeline',
        controllers: ['Adb'],
        skipDownload: true,
        git: false,
      })
      expect(created.isError).toBeFalsy()

      const projectArguments = { projectPath: 'schema-project' }
      await callAndValidate('get_project_context', projectArguments)
      await callAndValidate('doctor', projectArguments)
      await callAndValidate('sync', { ...projectArguments, target: 'metadata' })
      await callAndValidate('update', { ...projectArguments, targets: ['runtime:mxu'] })
      await callAndValidate('add', { ...projectArguments, addon: 'community' })
      const listed = await callAndValidate('list_backups', projectArguments)
      const listPayload = listed.structuredContent as JsonReport
      const backupId = listPayload.backup?.backups?.[0]?.id
      expect(backupId).toEqual(expect.any(String))
      await callAndValidate('show_backup', { ...projectArguments, backupId })
      await callAndValidate('restore', { ...projectArguments, backupId, dryRun: true })
      await callAndValidate('clean_cache', projectArguments)

      const invalidUpdate = await callAndValidate('update', { ...projectArguments, targets: [] })
      expect(invalidUpdate.isError).toBe(true)
      const invalidContext = await callAndValidate('get_project_context', { projectPath: '../outside' })
      expect(invalidContext.isError).toBe(true)
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'lists all MCP tools with expected schemas',
    async () => {
      const session = await startSession(await tempRoot())
      await initialize(session)

      const response = await session.request('tools/list')
      expect(response.error).toBeUndefined()
      const tools = (response.result as ToolListResult).tools
      expect(tools.map((tool) => tool.name)).toEqual([
        'get_project_context',
        'create_project',
        'doctor',
        'sync',
        'update',
        'add',
        'list_backups',
        'show_backup',
        'restore',
        'clean_cache',
      ])
      expect(toolByName(tools, 'create_project').inputSchema.required).toEqual([
        'name',
        'template',
        'controllers',
      ])
      expect(toolByName(tools, 'create_project').inputSchema.properties?.controllers).toMatchObject({
        type: 'array',
        items: {
          enum: [
            'Adb',
            'Win32',
            'PlayCover',
            'MacOS',
            'Linux',
            'Browser',
            'IOS',
            'HarmonyOS',
            'Gamepad',
            'Win32ChildSession',
          ],
        },
      })
      expect(toolByName(tools, 'sync').inputSchema.required).toEqual([
        'target',
      ])
      expect(toolByName(tools, 'sync').inputSchema.properties?.target).toMatchObject({
        enum: expect.arrayContaining([
          'config',
          'metadata',
        ]),
      })
      expect(toolByName(tools, 'update').inputSchema.required).toEqual([
        'targets',
      ])
      expect(toolByName(tools, 'update').inputSchema.properties?.targets).toMatchObject({
        items: {
          enum: expect.arrayContaining([
            'runtime:mfa',
            'runtime:mxu',
          ]),
        },
      })
      expect(toolByName(tools, 'add').inputSchema.properties?.addon).toMatchObject({
        enum: expect.arrayContaining([
          'dev-tools',
          'resource-pack',
          'schema-sync',
        ]),
      })
      expect(toolByName(tools, 'add').inputSchema.properties?.addons).toMatchObject({
        type: 'array',
        minItems: 1,
        uniqueItems: true,
      })
      expect(toolByName(tools, 'create_project').description).toContain('MCP mode is non-interactive')
      expect(toolByName(tools, 'create_project').inputSchema.properties?.resourcePackSlug).toMatchObject({
        type: 'string',
        description: expect.stringContaining('Required when add includes "resource-pack"'),
      })
      expect(toolByName(tools, 'create_project').inputSchema.properties?.resourcePackLabel).toMatchObject({
        type: 'string',
      })
      expect(toolByName(tools, 'add').description).toContain('resourcePackSlug')
      expect(toolByName(tools, 'add').inputSchema.properties?.resourcePackSlug).toMatchObject({
        type: 'string',
        description: expect.stringContaining('addon or addons includes "resource-pack"'),
      })
      expect(toolByName(tools, 'show_backup').inputSchema.required).toEqual(['backupId'])
      expect(toolByName(tools, 'restore').inputSchema.properties?.dryRun).toMatchObject({ type: 'boolean' })
      expect(toolByName(tools, 'get_project_context').outputSchema?.required).toEqual(
        expect.arrayContaining(['serverRoot', 'projectPath', 'projectRoot', 'hasProjectConfig']),
      )
      for (const tool of tools.filter((tool) => tool.name !== 'get_project_context')) {
        expect(tool.outputSchema?.type, tool.name).toBe('object')
        expect(tool.outputSchema?.required, tool.name).toEqual(
          expect.arrayContaining([
            'schemaVersion',
            'command',
            'ok',
            'root',
          ]),
        )
      }
      for (const tool of tools) {
        expect(tool.annotations, tool.name).toMatchObject({
          title: expect.any(String),
          readOnlyHint: expect.any(Boolean),
          destructiveHint: expect.any(Boolean),
          idempotentHint: expect.any(Boolean),
          openWorldHint: expect.any(Boolean),
        })
      }
      expect(toolByName(tools, 'get_project_context').annotations).toMatchObject({ readOnlyHint: true })
      expect(toolByName(tools, 'doctor').annotations).toMatchObject({ readOnlyHint: true })
      expect(toolByName(tools, 'list_backups').annotations).toMatchObject({ readOnlyHint: true })
      expect(toolByName(tools, 'restore').annotations).toMatchObject({ destructiveHint: true })
      for (const name of [
        'get_project_context',
        'doctor',
        'sync',
        'update',
        'add',
        'list_backups',
        'show_backup',
        'restore',
        'clean_cache',
      ]) {
        expect(toolByName(tools, name).inputSchema.properties?.projectPath, name).toMatchObject({
          type: 'string',
          description: expect.stringContaining('relative to the MCP server root'),
        })
      }
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'reports the configured server root and resolved project context',
    async () => {
      const root = await tempRoot()
      const projectRoot = join(root, 'nested', 'project')
      await mkdir(projectRoot, { recursive: true })
      await writeFile(join(projectRoot, 'maa-project.json'), '{}\n', 'utf8')
      const session = await startSession(root)
      await initialize(session)

      const response = await session.request('tools/call', {
        name: 'get_project_context',
        arguments: { projectPath: 'nested/project' },
      })

      expect(response.error).toBeUndefined()
      const result = response.result as ToolCallResult
      expect(result.isError).toBe(false)
      const output = JSON.parse(result.content[0]!.text) as ProjectContextOutput
      const canonicalRoot = await realpath(root)
      const canonicalProjectRoot = await realpath(projectRoot)
      expect(output).toEqual({
        schemaVersion: 1,
        tool: 'get_project_context',
        ok: true,
        serverRoot: canonicalRoot,
        projectPath: 'nested/project',
        projectRoot: canonicalProjectRoot,
        projectConfigPath: join(canonicalProjectRoot, 'maa-project.json'),
        hasProjectConfig: true,
      })
      expect(result.structuredContent).toEqual(output)
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'keeps resource-pack labels separate from the project display name',
    async () => {
      const root = await tempRoot()
      const session = await startSession(root)
      await initialize(session)

      const response = await session.request('tools/call', {
        name: 'create_project',
        arguments: {
          name: 'maa-mcp-labeled-pack',
          template: 'pipeline',
          controllers: ['Adb'],
          add: [
            'resource-pack',
          ],
          resourcePackSlug: 'extra',
          resourcePackLabel: 'Extra Resource',
          skipDownload: true,
        },
      })
      const { result, report } = parseToolReport(response)
      const config = JSON.parse(await readFile(join(root, 'maa-mcp-labeled-pack', 'maa-project.json'), 'utf8')) as {
        project: { displayName: string }
        resources: Array<{ slug: string; label: string }>
      }

      expect(result.isError).toBeFalsy()
      expect(report).toMatchObject({ command: 'create', ok: true, root: join(root, 'maa-mcp-labeled-pack') })
      expect(config.project.displayName).toBe('maa-mcp-labeled-pack')
      expect(config.resources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ slug: 'extra', label: 'Extra Resource' }),
        ]),
      )
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'accepts the pre-rename controller spelling and stores the canonical kind',
    async () => {
      const root = await tempRoot()
      const session = await startSession(root)
      await initialize(session)

      const response = await session.request('tools/call', {
        name: 'create_project',
        arguments: {
          name: 'maa-mcp-legacy-controller',
          template: 'pipeline',
          controllers: ['WlRoots'],
          skipDownload: true,
        },
      })
      const { result, report } = parseToolReport(response)
      const config = JSON.parse(
        await readFile(join(root, 'maa-mcp-legacy-controller', 'maa-project.json'), 'utf8'),
      ) as { controller: { kinds: string[] } }

      // `WlRoots` is what this CLI used to write; a client holding that older enum keeps working and
      // the project it creates carries `Linux`.
      expect(result.isError).toBeFalsy()
      expect(report).toMatchObject({ command: 'create', ok: true })
      expect(config.controller.kinds).toEqual([
        'Linux',
      ])
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'returns a successful CliJsonReport for doctor on a valid project',
    async () => {
      const projectRoot = await createValidProject('maa-mcp-doctor')
      const session = await startSession(projectRoot)
      await initialize(session)

      const response = await session.request('tools/call', {
        name: 'doctor',
        arguments: {},
      })
      const { result, report } = parseToolReport(response)

      expect(result.isError).toBeFalsy()
      expect(report).toMatchObject({
        schemaVersion: 1,
        tool: 'create-maa-project',
        command: 'doctor',
        ok: true,
        exitCode: 0,
        root: projectRoot,
      })
      expect(report.doctor?.lines.join('\n')).toContain('[OK] Project:')
      expect(report.doctor?.checks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'project-config', status: 'pass' }),
          expect.objectContaining({ id: 'interface-metadata', status: 'pass' }),
        ]),
      )
      expect(report.pending).toEqual([])
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'keeps project roots isolated across multiple server instances',
    async () => {
      const firstRoot = await createValidProject('maa-mcp-first')
      const secondRoot = await createValidProject('maa-mcp-second')
      const firstSession = await startSession(firstRoot)
      const secondSession = await startSession(secondRoot)
      await Promise.all([initialize(firstSession), initialize(secondSession)])

      const response = await firstSession.request('tools/call', {
        name: 'sync',
        arguments: {
          target: 'display-name',
          value: 'First MCP Project',
        },
      })
      const { result, report } = parseToolReport(response)
      const firstConfig = JSON.parse(await readFile(join(firstRoot, 'maa-project.json'), 'utf8')) as {
        project: { displayName: string }
      }
      const secondConfig = JSON.parse(await readFile(join(secondRoot, 'maa-project.json'), 'utf8')) as {
        project: { displayName: string }
      }

      expect(result.isError).toBeFalsy()
      expect(report.root).toBe(firstRoot)
      expect(firstConfig.project.displayName).toBe('First MCP Project')
      expect(secondConfig.project.displayName).toBe('maa-mcp-second')
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'maintains a newly created child project through projectPath in the same session',
    async () => {
      const serverRoot = await tempRoot()
      const session = await startSession(serverRoot)
      await initialize(session)
      const projectPath = 'projects/maa-child'
      const projectRoot = join(serverRoot, 'projects', 'maa-child')

      const created = parseToolReport(
        await session.request('tools/call', {
          name: 'create_project',
          arguments: {
            name: projectPath,
            template: 'pipeline',
            controllers: ['Adb'],
            skipDownload: true,
            git: false,
          },
        }),
      )
      const synchronized = parseToolReport(
        await session.request('tools/call', {
          name: 'sync',
          arguments: {
            projectPath,
            target: 'display-name',
            value: 'Maintained Child',
          },
        }),
      )
      const added = parseToolReport(
        await session.request('tools/call', {
          name: 'add',
          arguments: {
            projectPath,
            addon: 'community',
          },
        }),
      )
      const updated = parseToolReport(
        await session.request('tools/call', {
          name: 'update',
          arguments: {
            projectPath,
            targets: ['schema'],
          },
        }),
      )
      const diagnosed = parseToolReport(
        await session.request('tools/call', {
          name: 'doctor',
          arguments: { projectPath },
        }),
      )
      const cacheFile = join(projectRoot, '.create-maa-project', 'cache', 'asset.bin')
      await mkdir(dirname(cacheFile), { recursive: true })
      await writeFile(cacheFile, 'cached', 'utf8')
      const cleaned = parseToolReport(
        await session.request('tools/call', {
          name: 'clean_cache',
          arguments: { projectPath },
        }),
      )

      expect(created.result.isError).toBeFalsy()
      expect(created.report.root).toBe(projectRoot)
      expect(synchronized.result.isError).toBeFalsy()
      expect(synchronized.report.root).toBe(projectRoot)
      expect(added.result.isError).toBeFalsy()
      expect(added.report).toMatchObject({ command: 'add', root: projectRoot })
      expect(updated.result.isError).toBeFalsy()
      expect(updated.report).toMatchObject({ command: 'update', root: projectRoot })
      expect(diagnosed.result.isError).toBeFalsy()
      expect(diagnosed.report.root).toBe(projectRoot)
      expect(diagnosed.report.doctor?.lines.join('\n')).toContain('[OK] Project: Maintained Child')
      expect(cleaned.result.isError).toBeFalsy()
      expect(cleaned.report).toMatchObject({
        command: 'clean-cache',
        root: projectRoot,
        written: [],
        removed: [
          '.create-maa-project/cache',
        ],
      })
      await expect(readFile(cacheFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(readFile(join(projectRoot, 'CONTRIBUTING.md'), 'utf8')).resolves.toContain('Maintained Child')
      const backupCommands = (await listProjectBackups(projectRoot)).map((backup) => backup.command)
      for (const tool of ['create_project', 'sync', 'add', 'update']) {
        expect(backupCommands).toEqual(expect.arrayContaining([expect.stringContaining(`MCP ${tool} `)]))
      }
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'confines projectPath to real directories under the MCP server root',
    async () => {
      const serverRoot = await tempRoot()
      const outsideRoot = await tempRoot()
      await symlink(outsideRoot, join(serverRoot, 'escape'), process.platform === 'win32' ? 'junction' : 'dir')
      const session = await startSession(serverRoot)
      await initialize(session)

      for (const projectPath of [
        '../outside',
        outsideRoot,
        'escape',
      ]) {
        const contextResponse = await session.request('tools/call', {
          name: 'get_project_context',
          arguments: { projectPath },
        })
        expect(contextResponse.error).toBeUndefined()
        const contextResult = contextResponse.result as ToolCallResult
        const contextOutput = JSON.parse(contextResult.content[0]!.text) as ProjectContextOutput
        expect(contextResult.isError, projectPath).toBe(true)
        expect(contextOutput.error?.message, projectPath).toContain('MCP server root')

        const { result, report } = parseToolReport(
          await session.request('tools/call', {
            name: 'doctor',
            arguments: { projectPath },
          }),
        )
        expect(result.isError, projectPath).toBe(true)
        expect(report.error?.message, projectPath).toContain('MCP server root')
      }
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'confines create_project targets to the MCP server root',
    async () => {
      const serverRoot = await tempRoot()
      const outsideRoot = await tempRoot()
      await symlink(outsideRoot, join(serverRoot, 'escape'), process.platform === 'win32' ? 'junction' : 'dir')
      const session = await startSession(serverRoot)
      await initialize(session)

      const attempts = [
        { name: `../${basename(outsideRoot)}/traversal-child`, target: join(outsideRoot, 'traversal-child') },
        { name: join(outsideRoot, 'absolute-child'), target: join(outsideRoot, 'absolute-child') },
        { name: 'escape/symlink-child', target: join(outsideRoot, 'symlink-child') },
      ]
      for (const attempt of attempts) {
        const { result, report } = parseToolReport(
          await session.request('tools/call', {
            name: 'create_project',
            arguments: {
              name: attempt.name,
              template: 'pipeline',
              controllers: ['Adb'],
              skipDownload: true,
              git: false,
            },
          }),
        )
        expect(result.isError, attempt.name).toBe(true)
        expect(report.error?.message, attempt.name).toContain('MCP server root')
        await expect(readFile(join(attempt.target, 'maa-project.json'), 'utf8')).rejects.toMatchObject({
          code: 'ENOENT',
        })
      }
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'reports the resolved target root when project creation fails',
    async () => {
      const serverRoot = await tempRoot()
      const targetRoot = join(serverRoot, 'existing-target')
      await mkdir(targetRoot, { recursive: true })
      await writeFile(join(targetRoot, 'note.txt'), 'keep me\n', 'utf8')
      const session = await startSession(serverRoot)
      await initialize(session)

      const { result, report } = parseToolReport(
        await session.request('tools/call', {
          name: 'create_project',
          arguments: {
            name: 'existing-target',
            template: 'pipeline',
            controllers: ['Adb'],
            skipDownload: true,
            git: false,
          },
        }),
      )

      expect(result.isError).toBe(true)
      expect(report.root).toBe(targetRoot)
      expect(report.error?.message).toContain('Target directory is not empty')
      expect(await readFile(join(targetRoot, 'note.txt'), 'utf8')).toBe('keep me\n')
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'applies multiple add-ons through one managed-files backup',
    async () => {
      const root = await createValidProject('maa-mcp-batch-addons')
      const backupsBefore = await listProjectBackups(root)
      const session = await startSession(root)
      await initialize(session)

      const { result, report } = parseToolReport(
        await session.request('tools/call', {
          name: 'add',
          arguments: { addons: ['community', 'dependabot'] },
        }),
      )
      const backupsAfter = await listProjectBackups(root)
      const newBackupIds = backupsAfter
        .map((backup) => backup.id)
        .filter((id) => !backupsBefore.some((backup) => backup.id === id))
      const config = JSON.parse(await readFile(join(root, 'maa-project.json'), 'utf8')) as {
        addons: { community?: { enabled: boolean }; dependabot?: { enabled: boolean } }
      }

      expect(result.isError).toBeFalsy()
      expect(report).toMatchObject({
        command: 'add',
        ok: true,
        root,
        backupScope: 'managed-files',
      })
      expect(newBackupIds).toEqual([report.backupId])
      expect(config.addons.community?.enabled).toBe(true)
      expect(config.addons.dependabot?.enabled).toBe(true)
      expect(await readFile(join(root, '.github', 'dependabot.yml'), 'utf8')).toContain('version: 2')
      expect(await readFile(join(root, 'CONTRIBUTING.md'), 'utf8')).toContain('Contributing')
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'migrates legacy project config only through an explicit sync target',
    async () => {
      const root = await createValidProject('maa-mcp-migrate')
      const configPath = join(root, 'maa-project.json')
      const legacy = JSON.parse(await readFile(configPath, 'utf8')) as {
        schemaVersion: number
        maafw: { channel: string; version?: string }
        runtime: { mfa: { channel: string; version?: string; enabled: boolean } }
      }
      legacy.schemaVersion = 1
      legacy.maafw = { channel: 'v5.11.0-rc.1' }
      legacy.runtime.mfa = { channel: 'latest', enabled: true }
      await writeFile(configPath, `${JSON.stringify(legacy, null, 4)}\n`, 'utf8')
      const session = await startSession(root)
      await initialize(session)

      const response = await session.request('tools/call', {
        name: 'sync',
        arguments: { target: 'config' },
      })
      const { result, report } = parseToolReport(response)
      const migrated = JSON.parse(await readFile(configPath, 'utf8')) as {
        schemaVersion: number
        maafw: { channel: string; version?: string }
      }

      expect(result.isError).toBeFalsy()
      expect(report).toMatchObject({
        command: 'sync',
        ok: true,
        root,
        written: [
          'maa-project.json',
        ],
      })
      expect(report.backupId).toBeTruthy()
      expect(migrated).toMatchObject({
        schemaVersion: 2,
        maafw: { channel: 'beta', version: 'v5.11.0-rc.1' },
      })
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'returns doctor findings outside a project without treating them as MCP execution errors',
    async () => {
      const session = await startSession(await tempRoot())
      await initialize(session)

      const response = await session.request('tools/call', {
        name: 'doctor',
        arguments: {},
      })
      const { result, report } = parseToolReport(response)

      expect(result.isError).toBe(false)
      expect(report).toMatchObject({
        command: 'doctor',
        ok: false,
        exitCode: 1,
      })
      expect(report.error).toBeUndefined()
      expect(report.doctor?.lines.join('\n')).toContain('No maa-project.json found')
      expect(session.exitCode()).toBeNull()

      const listAfterError = await session.request('tools/list')
      expect(listAfterError.error).toBeUndefined()
      expect((listAfterError.result as ToolListResult).tools.length).toBeGreaterThan(0)
      expect(session.exitCode()).toBeNull()
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'preserves malformed config details in MCP doctor diagnostics',
    async () => {
      const root = await createValidProject('maa-mcp-invalid-config')
      await writeFile(join(root, 'maa-project.json'), '{ invalid', 'utf8')
      const session = await startSession(root)
      await initialize(session)

      const response = await session.request('tools/call', {
        name: 'doctor',
        arguments: {},
      })
      const { result, report } = parseToolReport(response)

      expect(result.isError).toBe(false)
      expect(report).toMatchObject({ command: 'doctor', ok: false, exitCode: 1 })
      expect(report.error).toBeUndefined()
      expect(report.doctor?.lines.join('\n')).toContain('[ERR] maa-project.json could not be read:')
      expect(report.doctor?.checks).toEqual([
        expect.objectContaining({ id: 'project-config', status: 'fail' }),
      ])
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'rejects missing or inapplicable MCP sync values',
    async () => {
      const session = await startSession(await tempRoot())
      await initialize(session)

      const missingNetwork = await session.request('tools/call', {
        name: 'sync',
        arguments: { target: 'network' },
      })
      const missingNetworkReport = parseToolReport(missingNetwork)
      expect(missingNetworkReport.result.isError).toBe(true)
      expect(missingNetworkReport.report.error?.message).toContain('sync target "network" requires value')
      expect(missingNetworkReport.report.error?.code).toBe('CMP_SYNC_FAILED')

      const extraMetadata = await session.request('tools/call', {
        name: 'sync',
        arguments: { target: 'metadata', value: 'ignored' },
      })
      const extraMetadataReport = parseToolReport(extraMetadata)
      expect(extraMetadataReport.result.isError).toBe(true)
      expect(extraMetadataReport.report.error?.message).toContain('sync target "metadata" does not accept value')
      expect(session.exitCode()).toBeNull()
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'rejects undeclared arguments for every MCP tool',
    async () => {
      const root = await tempRoot()
      const session = await startSession(root)
      await initialize(session)
      const contextResponse = await session.request('tools/call', {
        name: 'get_project_context',
        arguments: { force: true },
      })
      expect(contextResponse.error).toBeUndefined()
      const contextResult = contextResponse.result as ToolCallResult
      const contextOutput = JSON.parse(contextResult.content[0]!.text) as ProjectContextOutput
      expect(contextResult.isError).toBe(true)
      expect(contextOutput.error?.message).toContain('Unknown argument for MCP tool get_project_context:')

      const calls = [
        { name: 'create_project', arguments: { name: 'must-not-exist', skipDownloads: true } },
        { name: 'doctor', arguments: { verbose: true } },
        { name: 'sync', arguments: { target: 'metadata', force: true } },
        { name: 'update', arguments: { targets: ['schema'], force: true } },
        { name: 'add', arguments: { addon: 'community', force: true } },
        { name: 'list_backups', arguments: { limit: 1 } },
        { name: 'show_backup', arguments: { backupId: 'missing', verbose: true } },
        { name: 'restore', arguments: { backupId: 'missing', force: true } },
        { name: 'clean_cache', arguments: { dryRun: true } },
      ]

      for (const call of calls) {
        const response = await session.request('tools/call', call)
        const { result, report } = parseToolReport(response)
        expect(result.isError, call.name).toBe(true)
        expect(report.error?.message, call.name).toContain(`Unknown argument for MCP tool ${call.name}:`)
      }
      await expect(readFile(join(root, 'must-not-exist', 'maa-project.json'), 'utf8')).rejects.toMatchObject({
        code: 'ENOENT',
      })
      expect(session.exitCode()).toBeNull()
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'rejects update calls with an empty target list',
    async () => {
      const session = await startSession(await tempRoot())
      await initialize(session)

      const response = await session.request('tools/call', {
        name: 'update',
        arguments: {
          targets: [],
        },
      })
      const { result, report } = parseToolReport(response)

      expect(result.isError).toBe(true)
      expect(report).toMatchObject({
        command: 'update',
        ok: false,
        exitCode: 1,
      })
      expect(report.error?.message).toContain('targets must contain at least one item')
      expect(session.exitCode()).toBeNull()
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'accepts the shared runtime:mxu update target',
    async () => {
      const root = await createValidProject('maa-mcp-mxu')
      const session = await startSession(root)
      await initialize(session)

      const response = await session.request('tools/call', {
        name: 'update',
        arguments: {
          targets: [
            'runtime:mxu',
          ],
        },
      })
      const { result, report } = parseToolReport(response)

      expect(result.isError).toBeFalsy()
      expect(report).toMatchObject({
        command: 'update',
        ok: true,
        skipped: [
          'runtime:mxu (disabled in config)',
        ],
      })
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'requires an explicit project template and controller list',
    async () => {
      const session = await startSession(await tempRoot())
      await initialize(session)

      const cases = [
        {
          arguments: { name: 'missing-template', controllers: ['Adb'], skipDownload: true },
          message: 'template is required',
        },
        {
          arguments: { name: 'missing-controllers', template: 'pipeline', skipDownload: true },
          message: 'controllers is required',
        },
        {
          arguments: {
            name: 'duplicate-controllers',
            template: 'pipeline',
            controllers: ['Adb', 'Adb'],
            skipDownload: true,
          },
          message: 'controllers must not contain duplicate values',
        },
        {
          // The pre-rename spelling normalizes to `Linux` before the duplicate check, so a client
          // cannot sneak the same controller in twice by naming it both ways.
          arguments: {
            name: 'duplicate-controller-spellings',
            template: 'pipeline',
            controllers: ['Linux', 'WlRoots'],
            skipDownload: true,
          },
          message: 'controllers must not contain duplicate values',
        },
      ]
      for (const testCase of cases) {
        const { result, report } = parseToolReport(
          await session.request('tools/call', {
            name: 'create_project',
            arguments: testCase.arguments,
          }),
        )
        expect(result.isError).toBe(true)
        expect(report.error?.message).toContain(testCase.message)
      }
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'rejects create_project resource-pack add-ons without a resourcePackSlug',
    async () => {
      const session = await startSession(await tempRoot())
      await initialize(session)

      const response = await session.request('tools/call', {
        name: 'create_project',
        arguments: {
          name: 'maa-mcp-resource-pack',
          template: 'pipeline',
          controllers: ['Adb'],
          add: [
            'resource-pack',
          ],
          skipDownload: true,
        },
      })
      const { result, report } = parseToolReport(response)

      expect(result.isError).toBe(true)
      expect(report).toMatchObject({
        command: 'create',
        ok: false,
        exitCode: 1,
      })
      expect(report.error?.message).toContain('resourcePackSlug is required')
      expect(session.exitCode()).toBeNull()
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'rejects invalid incremental resource-pack fields',
    async () => {
      const session = await startSession(await tempRoot())
      await initialize(session)

      const response = await session.request('tools/call', {
        name: 'add',
        arguments: {
          addon: 'resource-pack',
        },
      })
      const { result, report } = parseToolReport(response)

      expect(result.isError).toBe(true)
      expect(report).toMatchObject({
        command: 'add',
        ok: false,
        exitCode: 1,
      })
      expect(report.error?.message).toContain('resourcePackSlug is required')

      const unrelatedFields = parseToolReport(
        await session.request('tools/call', {
          name: 'add',
          arguments: {
            addon: 'community',
            label: 'Ignored label',
          },
        }),
      )
      expect(unrelatedFields.result.isError).toBe(true)
      expect(unrelatedFields.report.error?.message).toContain(
        'resourcePackSlug and label are only valid when addon or addons includes "resource-pack"',
      )
      expect(session.exitCode()).toBeNull()
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'lists, inspects, and previews backups without changing project files',
    async () => {
      const root = await createValidProject('maa-mcp-backup-inspection')
      const configBefore = await readFile(join(root, 'maa-project.json'), 'utf8')
      const session = await startSession(root)
      await initialize(session)

      const listed = parseToolReport(
        await session.request('tools/call', {
          name: 'list_backups',
          arguments: {},
        }),
      )
      const backupId = listed.report.backup?.backups?.[0]?.id
      expect(listed.result.isError).toBeFalsy()
      expect(listed.report).toMatchObject({
        command: 'backup',
        ok: true,
        backupScope: 'managed-files',
        backup: { operation: 'list', backups: expect.any(Array) },
      })
      expect(backupId).toEqual(expect.any(String))

      const shown = parseToolReport(
        await session.request('tools/call', {
          name: 'show_backup',
          arguments: { backupId },
        }),
      )
      const previewed = parseToolReport(
        await session.request('tools/call', {
          name: 'restore',
          arguments: { backupId, dryRun: true },
        }),
      )

      expect(shown.result.isError).toBeFalsy()
      expect(shown.report.backup).toMatchObject({
        operation: 'show',
        backup: { id: backupId, entries: expect.any(Array) },
      })
      expect(previewed.result.isError).toBeFalsy()
      expect(previewed.report.backup).toMatchObject({
        operation: 'restore-preview',
        backup: { id: backupId, entries: expect.any(Array) },
      })
      expect(await readFile(join(root, 'maa-project.json'), 'utf8')).toBe(configBefore)
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'lists and inspects a stable backup snapshot without joining the write-lock queue',
    async () => {
      const root = await createValidProject('maa-mcp-live-backup')
      const session = await startSession(root)
      await initialize(session)
      let activeBackupId = ''
      let markReady: () => void = () => undefined
      let releaseWriter: () => void = () => undefined
      const ready = new Promise<void>((resolve) => {
        markReady = resolve
      })
      const writerGate = new Promise<void>((resolve) => {
        releaseWriter = resolve
      })
      const writer = withProjectWriteLock(root, 'held writer for read-only MCP test', async (operation) => {
        await writeGeneratedFiles(root, [{ path: 'held-writer.txt', content: 'written', managed: true }], {
          force: true,
          backup: true,
        })
        activeBackupId = operation.backupId
        markReady()
        await writerGate
      })

      await ready
      const queuePath = join(root, '.create-maa-project', 'run-locks', 'queue.log')
      const queueBefore = await readFile(queuePath, 'utf8')
      try {
        const listed = parseToolReport(
          await session.request('tools/call', {
            name: 'list_backups',
            arguments: {},
          }),
        )
        const shown = parseToolReport(
          await session.request('tools/call', {
            name: 'show_backup',
            arguments: { backupId: activeBackupId },
          }),
        )

        expect(listed.result.isError).toBeFalsy()
        expect(listed.report.backup?.backups).toEqual(
          expect.arrayContaining([expect.objectContaining({ id: activeBackupId })]),
        )
        expect(shown.result.isError).toBeFalsy()
        expect(shown.report.backup?.backup).toMatchObject({
          id: activeBackupId,
          status: 'in-progress',
          entries: [{ path: 'held-writer.txt', action: 'remove' }],
        })
        expect(await readFile(queuePath, 'utf8')).toBe(queueBefore)
      } finally {
        releaseWriter()
        await writer
      }
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'reports a successful restore even when it removes the project configuration',
    async () => {
      const root = await createValidProject('maa-mcp-restore-created-project')
      let sourceBackupId: string | undefined
      for (const summary of await listProjectBackups(root)) {
        const inspection = await inspectProjectBackup(root, summary.id)
        if (inspection.entries.some((entry) => entry.path === 'maa-project.json' && entry.action === 'remove')) {
          sourceBackupId = summary.id
          break
        }
      }
      expect(sourceBackupId).toEqual(expect.any(String))
      const session = await startSession(root)
      await initialize(session)

      const response = await session.request('tools/call', {
        name: 'restore',
        arguments: { backupId: sourceBackupId },
      })
      const { result, report } = parseToolReport(response)

      expect(result.isError).toBeFalsy()
      expect(report).toMatchObject({
        command: 'backup',
        ok: true,
        backupScope: 'managed-files',
        backup: {
          operation: 'restore',
          backupId: sourceBackupId,
          restored: [],
          removed: expect.arrayContaining([
            'maa-project.json',
          ]),
          preRestoreBackupId: expect.any(String),
        },
      })
      expect(report.written).toEqual([])
      expect(report.removed).toEqual(expect.arrayContaining(['maa-project.json']))
      expect(report.backupId).toBe(report.backup?.preRestoreBackupId)
      const preRestoreBackup = (await listProjectBackups(root)).find(
        (backup) => backup.id === report.backup?.preRestoreBackupId,
      )
      expect(preRestoreBackup?.command).toContain('MCP restore ')
      await expect(readFile(join(root, 'maa-project.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'rejects a malformed restore source before creating a pre-restore backup',
    async () => {
      const root = await tempRoot()
      const backupsRoot = join(root, '.create-maa-project', 'backups')
      const backupRoot = join(backupsRoot, 'broken-backup')
      await mkdir(backupRoot, { recursive: true })
      await writeFile(join(backupRoot, '.create-maa-project-backup.json'), '{broken', 'utf8')
      const backupIdsBefore = (await readdir(backupsRoot)).sort()
      const session = await startSession(root)
      await initialize(session)

      const response = await session.request('tools/call', {
        name: 'restore',
        arguments: { backupId: 'broken-backup' },
      })
      const { result, report } = parseToolReport(response)

      expect(result.isError).toBe(true)
      expect(report.error?.message).toContain('malformed')
      expect((await readdir(backupsRoot)).sort()).toEqual(backupIdsBefore)
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'cancels child processes and releases the project lock',
    async () => {
      const projectRoot = await createValidProject('maa-mcp-cancel')
      const commandRoot = await tempRoot()
      const workerPath = join(commandRoot, 'worker.mjs')
      const commandPath = join(commandRoot, process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm')
      const startedPath = join(projectRoot, 'cancel-child-started')
      const completedPath = join(projectRoot, 'cancel-child-completed')
      await writeFile(
        workerPath,
        [
          "import { writeFile } from 'node:fs/promises'",
          "import { join } from 'node:path'",
          "import { setTimeout as delay } from 'node:timers/promises'",
          "await writeFile(join(process.cwd(), 'cancel-child-started'), String(process.pid))",
          'await delay(10000)',
          "await writeFile(join(process.cwd(), 'cancel-child-completed'), 'completed')",
          '',
        ].join('\n'),
        'utf8',
      )
      await writeFile(
        commandPath,
        process.platform === 'win32'
          ? `@echo off\r\n"${process.execPath}" "%~dp0worker.mjs"\r\n`
          : `#!/bin/sh\nexec "${process.execPath.replaceAll('"', '\\"')}" "$(dirname "$0")/worker.mjs"\n`,
        'utf8',
      )
      if (process.platform !== 'win32') await chmod(commandPath, 0o755)

      const previousPath = process.env.PATH
      process.env.PATH = `${commandRoot}${delimiter}${previousPath ?? ''}`
      try {
        const session = await startSession(projectRoot)
        await initialize(session)
        const pending = session.startRequest('tools/call', {
          name: 'update',
          arguments: { targets: ['node-deps'] },
        })

        await waitUntil(() => pathExists(startedPath))
        const childPid = Number(await readFile(startedPath, 'utf8'))
        expect(Number.isSafeInteger(childPid)).toBe(true)
        await session.cancelRequest(pending.id, 'test cancellation')
        await expect(pending.response).rejects.toThrow('test cancellation')
        await waitUntil(async () => {
          const lockEntries = await readdir(join(projectRoot, '.create-maa-project', 'run-locks')).catch(() => [])
          return (
            !lockEntries.some((entry) => entry.endsWith('.json')) &&
            !(await pathExists(join(projectRoot, '.create-maa-project', 'run.lock')))
          )
        })

        await waitUntil(() => !isProcessAlive(childPid), MCP_CANCEL_PROCESS_TIMEOUT_MS)
        expect(await pathExists(completedPath)).toBe(false)
        const followup = await session.request('tools/call', {
          name: 'update',
          arguments: { targets: ['schema'] },
        })
        const { result, report } = parseToolReport(followup)
        expect(result.isError).toBeFalsy()
        expect(report.ok).toBe(true)
        expect(session.hasUnexpectedResponse(pending.id)).toBe(false)
      } finally {
        if (previousPath === undefined) delete process.env.PATH
        else process.env.PATH = previousPath
      }
    },
    MCP_TEST_TIMEOUT_MS,
  )

  it(
    'returns an error report and keeps serving when the server cwd was deleted',
    async () => {
      const root = await tempRoot()
      const session = await startSession(root)
      await initialize(session)
      await rm(root, { recursive: true, force: true })

      const response = await session.request('tools/call', {
        name: 'doctor',
        arguments: {},
      })
      const { result, report } = parseToolReport(response)

      expect(result.isError).toBe(true)
      expect(report).toMatchObject({
        command: 'doctor',
        ok: false,
        exitCode: 1,
        root,
      })
      expect(report.error?.message).toEqual(expect.any(String))
      expect(report.error).toMatchObject({ code: 'CMP_DOCTOR_FAILED', causeCode: 'ENOENT' })
      expect(session.exitCode()).toBeNull()

      const listAfterError = await session.request('tools/list')
      expect(listAfterError.error).toBeUndefined()
      expect((listAfterError.result as ToolListResult).tools.length).toBeGreaterThan(0)
      expect(session.exitCode()).toBeNull()
    },
    MCP_TEST_TIMEOUT_MS,
  )
})

async function createValidProject(name: string): Promise<string> {
  const root = await tempRoot()
  await execFileAsync(
    process.execPath,
    [
      distCli,
      name,
      '--skip-download',
      '--report',
    ],
    {
      cwd: root,
      env: testChildEnv(),
    },
  )
  const projectRoot = join(root, name)
  await writeFile(join(projectRoot, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n\n", 'utf8')
  for (const modelFile of [
    'det.onnx',
    'rec.onnx',
    'keys.txt',
  ]) {
    await writeFile(join(projectRoot, 'resource/base/model/ocr', modelFile), 'model', 'utf8')
  }
  return projectRoot
}

async function startSession(cwd: string): Promise<McpSession> {
  const session = await McpSession.create(cwd)
  sessions.push(session)
  return session
}

async function initialize(session: McpSession): Promise<JsonRpcResponse> {
  const response = await session.request('initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: {
      name: 'create-maa-project-vitest',
      version: '0.0.0',
    },
  })
  session.notify('notifications/initialized')
  return response
}

function toolByName(tools: ToolListResult['tools'], name: string): ToolListResult['tools'][number] {
  const tool = tools.find((item) => item.name === name)
  if (!tool) throw new Error(`Missing tool: ${name}`)
  return tool
}

function parseToolReport(response: JsonRpcResponse): {
  result: ToolCallResult
  report: JsonReport
} {
  expect(response.error).toBeUndefined()
  const result = response.result as ToolCallResult
  expect(result.content).toHaveLength(1)
  expect(result.content[0]).toMatchObject({
    type: 'text',
  })
  const text = result.content[0]?.text
  expect(text).toEqual(expect.any(String))
  const report = JSON.parse(text as string) as JsonReport
  expect(result.structuredContent).toEqual(report)
  return {
    result,
    report,
  }
}

function schemaProperty(schema: ListedSchema | undefined, name: string): ListedSchema {
  const property = schema?.properties?.[name]
  if (!property) throw new Error(`Schema is missing property: ${name}`)
  return property
}

function expectSchemaValidity(schema: ListedSchema | undefined, value: unknown, expected = true): void {
  if (!schema) throw new Error('Expected tool schema to be defined.')
  const validate = schemaAjv.compile(schema as AnySchema)
  expect(validate(value), JSON.stringify(validate.errors)).toBe(expected)
}

function jsonReportFixture(command: string): Record<string, unknown> {
  return {
    schemaVersion: 1,
    tool: 'create-maa-project',
    command,
    ok: true,
    timestamp: '2026-07-28T00:00:00.000Z',
    durationMs: 0,
    exitCode: 0,
    executionId: 'test-execution',
    root: 'C:/workspace',
    logPath: null,
    written: [],
    removed: [],
    skipped: [],
    pending: [],
    suggestedCommands: [],
  }
}

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'cmp-mcp-'))
  tempRoots.push(root)
  return root
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function waitUntil(check: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() >= deadline) throw new Error(`Timed out after ${timeoutMs}ms waiting for MCP test condition.`)
    await delay(25)
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

class McpSession {
  private clientTransport: InMemoryTransport
  private nextId = 1
  private closed = false
  private exit: number | null = null
  private unexpectedResponseIds = new Set<number>()
  private pending = new Map<
    number,
    {
      resolve: (response: JsonRpcResponse) => void
      reject: (error: Error) => void
      timer: NodeJS.Timeout
    }
  >()

  private constructor(clientTransport: InMemoryTransport) {
    this.clientTransport = clientTransport
    this.clientTransport.onmessage = (message) => {
      this.handleMessage(message as JsonRpcResponse)
    }
    this.clientTransport.onerror = (error) => {
      this.failPending(error)
    }
    this.clientTransport.onclose = () => {
      this.exit = 0
      this.failPending(new Error('MCP transport closed before response.'))
    }
  }

  static async create(cwd: string): Promise<McpSession> {
    const [
      clientTransport,
      serverTransport,
    ] = InMemoryTransport.createLinkedPair()
    const server = createMcpServer(cwd)
    const session = new McpSession(clientTransport)
    await server.connect(serverTransport)
    await clientTransport.start()
    return session
  }

  request(method: string, params?: unknown): Promise<JsonRpcResponse> {
    return this.startRequest(method, params).response
  }

  startRequest(method: string, params?: unknown): { id: number; response: Promise<JsonRpcResponse> } {
    const id = this.nextId
    this.nextId += 1
    const payload = params === undefined ? { jsonrpc: '2.0', id, method } : { jsonrpc: '2.0', id, method, params }
    const promise = new Promise<JsonRpcResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Timed out waiting for ${method}.`))
      }, 10000)
      this.pending.set(id, {
        resolve,
        reject,
        timer,
      })
    })
    void this.clientTransport.send(payload as JSONRPCMessage)
    return { id, response: promise }
  }

  async cancelRequest(id: number, reason: string): Promise<void> {
    await this.clientTransport.send({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: id, reason },
    } as JSONRPCMessage)
    const waiter = this.pending.get(id)
    if (!waiter) return
    this.pending.delete(id)
    clearTimeout(waiter.timer)
    waiter.reject(new Error(reason))
  }

  notify(method: string, params?: unknown): void {
    const payload = params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params }
    void this.clientTransport.send(payload as JSONRPCMessage)
  }

  exitCode(): number | null {
    return this.exit
  }

  hasUnexpectedResponse(id: number): boolean {
    return this.unexpectedResponseIds.has(id)
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    await this.clientTransport.close()
  }

  private handleMessage(response: JsonRpcResponse): void {
    if (response.id === undefined) return
    const waiter = this.pending.get(response.id)
    if (!waiter) {
      this.unexpectedResponseIds.add(response.id)
      return
    }
    this.pending.delete(response.id)
    clearTimeout(waiter.timer)
    waiter.resolve(response)
  }

  private failPending(error: Error): void {
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer)
      waiter.reject(error)
    }
    this.pending.clear()
  }
}
