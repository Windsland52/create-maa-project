import type { ControllerKind, MaaProjectConfig } from './types.js'

/**
 * Every controller type MaaFW's synced `interface.schema.json` publishes. `--doctor` and `--sync`
 * recognize all of them so a hand-written `interface.json` is never misreported.
 * `tests/controllers.test.ts` asserts this stays equal to the schema enum, in schema order.
 */
export const CONTROLLER_KINDS: ControllerKind[] = [
  'Adb',
  'Win32',
  'PlayCover',
  'MacOS',
  'Linux',
  'Browser',
  'IOS',
  'HarmonyOS',
  'Gamepad',
  'Custom',
  'Win32ChildSession',
]

/**
 * The subset `--controller`, the interactive prompt, MCP and the generated `interface.json` can
 * actually produce. A `Custom` controller is a project-defined dynamic library with a required
 * `custom` block the CLI cannot invent, so it is recognized (`CONTROLLER_KINDS`) but not
 * scaffolded. Every other type works with just `name` and `type`: `Browser` defaults to attaching
 * to a local Chrome page, and `HarmonyOS` / `Win32ChildSession` need no per-controller block.
 */
export const SCAFFOLD_CONTROLLER_KINDS: ControllerKind[] = [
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
]

export const DEFAULT_CONTROLLER_KINDS: ControllerKind[] = [
  'Adb',
]

/**
 * Spellings accepted from projects and scripts written before the kind was renamed to MaaFW's own
 * `Linux`. They normalize to it on read, so an existing `maa-project.json` keeps working, but the
 * CLI only ever writes `SCAFFOLD_CONTROLLER_KINDS` back.
 */
export const LEGACY_CONTROLLER_KINDS = [
  'WlRoots',
] as const

/**
 * Everything a CLI-written `controller.kinds` and the MCP tool accept: the scaffoldable kinds plus
 * the pre-rename spellings. `Custom` is deliberately absent — it has no CLI-expressible config.
 */
export const CONTROLLER_KIND_INPUTS: string[] = [
  ...SCAFFOLD_CONTROLLER_KINDS,
  ...LEGACY_CONTROLLER_KINDS,
]

export function normalizeControllerKind(value: string): ControllerKind | undefined {
  const normalized = value.trim().toLowerCase()
  switch (normalized) {
    case 'adb':
    case 'android':
      return 'Adb'
    case 'ios':
      return 'IOS'
    case 'win32':
    case 'windows':
      return 'Win32'
    case 'macos':
    case 'mac':
      return 'MacOS'
    case 'playcover':
      return 'PlayCover'
    case 'gamepad':
      return 'Gamepad'
    case 'linux':
      return 'Linux'
    case 'browser':
      return 'Browser'
    case 'harmonyos':
      return 'HarmonyOS'
    case 'win32childsession':
      return 'Win32ChildSession'
    case 'custom':
      return 'Custom'
    // Spellings from projects created before the rename.
    case 'wlroots':
    case 'wl-roots':
      return 'Linux'
    default:
      return undefined
  }
}

export function controllerUnavailableMessage(value: string): string {
  return `Unsupported controller: ${value}. Supported controllers: ${SCAFFOLD_CONTROLLER_KINDS.join(', ')}.`
}

/** Normalizes one controller value, throwing for a target the CLI does not know. */
export function parseControllerKind(value: string): ControllerKind {
  const kind = normalizeControllerKind(value)
  if (kind === undefined) throw new Error(controllerUnavailableMessage(value.trim() || value))
  return kind
}

/**
 * Like `parseControllerKind`, but rejects kinds the CLI cannot scaffold. `Custom` needs a
 * project-defined dynamic library, so `--controller` cannot stand one up — the project adds it to
 * `interface.json` itself.
 */
export function parseScaffoldControllerKind(value: string): ControllerKind {
  const kind = parseControllerKind(value)
  if (!SCAFFOLD_CONTROLLER_KINDS.includes(kind)) {
    throw new Error(
      `The ${kind} controller cannot be scaffolded: it needs a project-defined dynamic library. Add it to interface.json directly.`,
    )
  }
  return kind
}

export function projectControllerKinds(config: MaaProjectConfig): ControllerKind[] {
  const controller = (
    config as MaaProjectConfig & {
      controller?: {
        kinds?: unknown
        kind?: unknown
      }
    }
  ).controller
  if (Array.isArray(controller?.kinds)) {
    const kinds = (controller.kinds as unknown[])
      .filter((item): item is string => typeof item === 'string')
      .map((item) => normalizeControllerKind(item))
      .filter((item): item is ControllerKind => item !== undefined)
    const unique = uniqueControllerKinds(kinds)
    return unique.length > 0 ? unique : DEFAULT_CONTROLLER_KINDS
  }
  if (typeof controller?.kind === 'string') {
    if (controller.kind === 'None') return []
    const kind = normalizeControllerKind(controller.kind)
    if (kind)
      return [
        kind,
      ]
  }
  return DEFAULT_CONTROLLER_KINDS
}

export function uniqueControllerKinds(kinds: ControllerKind[]): ControllerKind[] {
  const seen = new Set<ControllerKind>()
  const result: ControllerKind[] = []
  for (const kind of kinds) {
    if (seen.has(kind)) continue
    seen.add(kind)
    result.push(kind)
  }
  return result
}
