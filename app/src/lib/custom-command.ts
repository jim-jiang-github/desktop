import { execFile, spawn, SpawnOptions } from 'child_process'
import { createHash, randomUUID } from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as Path from 'path'

/** Whether a command list belongs to a checkout or is shared by all repositories. */
export type CustomCommandScope = 'repository' | 'global'

/** A user-authored command saved locally on this computer. */
export interface ICustomCommand {
  readonly id: string
  readonly name: string
  readonly command: string
  readonly parameters?: ReadonlyArray<ICustomCommandParameter>
}

/** A PowerShell variable and its configured initial value. */
export interface ICustomCommandParameter {
  readonly name: string
  readonly value: string
}

function isCustomCommandParameter(
  value: unknown
): value is ICustomCommandParameter {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    typeof value.name === 'string' &&
    'value' in value &&
    typeof value.value === 'string'
  )
}

function parameterStorageKey(
  repositoryPath: string,
  scope: CustomCommandScope,
  id: string
) {
  const identity =
    scope === 'global' ? [scope, id] : [scope, repositoryPath, id]
  return `custom-command-parameters:${createHash('sha256')
    .update(JSON.stringify(identity))
    .digest('hex')}`
}

/** Fill configured parameters from the last successful run, or their defaults. */
export function getCustomCommandParameterValues(
  storage: Pick<Storage, 'getItem'>,
  repositoryPath: string,
  scope: CustomCommandScope,
  command: ICustomCommand
): ReadonlyArray<ICustomCommandParameter> {
  const configured = command.parameters ?? []
  const saved = storage.getItem(
    parameterStorageKey(repositoryPath, scope, command.id)
  )
  if (saved === null) {
    return configured
  }
  const values: unknown = JSON.parse(saved)
  if (!Array.isArray(values) || !values.every(isCustomCommandParameter)) {
    throw new Error('The saved custom command parameter values are invalid.')
  }
  const byName = new Map(values.map(p => [p.name.toLowerCase(), p.value]))
  return configured.map(p => ({
    ...p,
    value: byName.get(p.name.toLowerCase()) ?? p.value,
  }))
}

/** Save parameter values only after a successful command execution. */
export function saveCustomCommandParameterValues(
  storage: Pick<Storage, 'setItem'>,
  repositoryPath: string,
  scope: CustomCommandScope,
  command: ICustomCommand,
  parameters: ReadonlyArray<ICustomCommandParameter>,
  result: CustomCommandResult
) {
  if (
    result.kind !== 'exited' ||
    result.exitCode !== 0 ||
    parameters.length === 0
  ) {
    return
  }
  storage.setItem(
    parameterStorageKey(repositoryPath, scope, command.id),
    JSON.stringify(parameters)
  )
}

/** The outcome of an embedded command, after its output streams have closed. */
export type CustomCommandResult =
  | { readonly kind: 'exited'; readonly exitCode: number }
  | { readonly kind: 'cancelled' }

/** A running command owned by the execution dialog. */
export interface ICustomCommandExecution {
  /** Resolves on exit; rejects if the process could not start or was lost. */
  readonly result: Promise<CustomCommandResult>
  /** Stop this process and its children without affecting other terminals. */
  readonly stop: () => Promise<void>
}

function commandDurationKey(repositoryPath: string, command: ICustomCommand) {
  const key = createHash('sha256')
    .update(JSON.stringify([repositoryPath, command.id]))
    .digest('hex')
  return `custom-command-duration:${key}`
}

function commandHash(command: ICustomCommand) {
  return createHash('sha256').update(command.command).digest('hex')
}

/** Read the last successful duration for this command version and checkout. */
export function getCustomCommandDuration(
  storage: Pick<Storage, 'getItem'>,
  repositoryPath: string,
  command: ICustomCommand
): number | null {
  const saved = storage.getItem(commandDurationKey(repositoryPath, command))
  if (saved === null) {
    return null
  }
  const parsed: unknown = JSON.parse(saved)
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('commandHash' in parsed) ||
    typeof parsed.commandHash !== 'string' ||
    !('durationMs' in parsed) ||
    typeof parsed.durationMs !== 'number' ||
    !Number.isFinite(parsed.durationMs) ||
    parsed.durationMs <= 0
  ) {
    throw new Error('The saved custom command duration is invalid.')
  }
  return parsed.commandHash === commandHash(command) ? parsed.durationMs : null
}

/** Remember a successful run without storing its command text or output. */
export function saveCustomCommandDuration(
  storage: Pick<Storage, 'setItem'>,
  repositoryPath: string,
  command: ICustomCommand,
  durationMs: number
): void {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Error('The custom command duration must be a positive number.')
  }
  storage.setItem(
    commandDurationKey(repositoryPath, command),
    JSON.stringify({ commandHash: commandHash(command), durationMs })
  )
}

/** Time-based estimate only; completion is determined by the process result. */
export function getCustomCommandProgress(
  elapsedMs: number,
  expectedDurationMs: number | null
): number | undefined {
  return expectedDurationMs === null
    ? undefined
    : Math.min(
        95,
        Math.max(0, Math.floor((elapsedMs / expectedDurationMs) * 100))
      )
}

function isCustomCommand(value: unknown): value is ICustomCommand {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    'name' in value &&
    typeof value.name === 'string' &&
    'command' in value &&
    typeof value.command === 'string' &&
    (!('parameters' in value) ||
      (Array.isArray(value.parameters) &&
        value.parameters.every(isCustomCommandParameter)))
  )
}

/** Return a validation message for incomplete or ambiguous command lists. */
export function getCustomCommandsValidationError(
  commands: ReadonlyArray<ICustomCommand>
): string | null {
  if (
    commands.some(
      c => c.name.trim().length === 0 || c.command.trim().length === 0
    )
  ) {
    return 'Each command needs a name and a PowerShell command.'
  }
  if (
    new Set(commands.map(c => c.name.trim().toLowerCase())).size !==
    commands.length
  ) {
    return 'Give each command a different name.'
  }
  if (new Set(commands.map(c => c.id)).size !== commands.length) {
    return 'Command identifiers must be unique.'
  }
  for (const command of commands) {
    const parameters = command.parameters ?? []
    if (
      parameters.some(
        p =>
          !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(p.name) ||
          /^__githubDesktop/i.test(p.name)
      )
    ) {
      return 'Parameter names must be PowerShell variable names using letters, numbers, and underscores.'
    }
    if (
      new Set(parameters.map(p => p.name.toLowerCase())).size !==
      parameters.length
    ) {
      return 'Give each parameter a different name.'
    }
  }
  return null
}

/** Read locally configured commands, never executable instructions from repository files. */
export function getCustomCommands(
  storage: Pick<Storage, 'getItem'>,
  repositoryPath: string,
  scope: CustomCommandScope = 'repository'
): ReadonlyArray<ICustomCommand> {
  const saved = storage.getItem(
    scope === 'global'
      ? 'global-custom-commands'
      : `custom-commands:${repositoryPath}`
  )
  if (saved === null) {
    if (scope === 'global') {
      return []
    }
    const legacyCommand = storage.getItem(`custom-command:${repositoryPath}`)
    return legacyCommand?.trim()
      ? [
          {
            id: 'legacy-command',
            name: 'Custom command',
            command: legacyCommand,
          },
        ]
      : []
  }

  const parsed: unknown = JSON.parse(saved)
  if (!Array.isArray(parsed) || !parsed.every(isCustomCommand)) {
    throw new Error('The saved custom command list is invalid.')
  }
  const error = getCustomCommandsValidationError(parsed)
  if (error !== null) {
    throw new Error(error)
  }
  return parsed
}

/** Save the entire validated list, including an empty list to forget all commands. */
export function saveCustomCommands(
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
  repositoryPath: string,
  commands: ReadonlyArray<ICustomCommand>,
  scope: CustomCommandScope = 'repository'
) {
  const error = getCustomCommandsValidationError(commands)
  if (error !== null) {
    throw new Error(error)
  }
  storage.setItem(
    scope === 'global'
      ? 'global-custom-commands'
      : `custom-commands:${repositoryPath}`,
    JSON.stringify(commands)
  )
  if (scope === 'repository') {
    storage.removeItem(`custom-command:${repositoryPath}`)
  }
}

/** Export portable command text, without checkout paths, identifiers or history. */
export function serializeCustomCommands(
  commands: ReadonlyArray<ICustomCommand>
): string {
  const error = getCustomCommandsValidationError(commands)
  if (error !== null || commands.length === 0) {
    throw new Error(error ?? 'Choose at least one command to export.')
  }
  return (
    JSON.stringify(
      {
        format: 'github-desktop-custom-commands',
        version: 1,
        commands: commands.map(({ name, command, parameters }) => ({
          name,
          command,
          ...(parameters === undefined ? {} : { parameters }),
        })),
      },
      null,
      2
    ) + '\n'
  )
}

function isSharedCommand(
  value: unknown
): value is Pick<ICustomCommand, 'name' | 'command' | 'parameters'> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    typeof value.name === 'string' &&
    value.name.trim().length > 0 &&
    'command' in value &&
    typeof value.command === 'string' &&
    value.command.trim().length > 0 &&
    (!('parameters' in value) ||
      (Array.isArray(value.parameters) &&
        value.parameters.every(isCustomCommandParameter)))
  )
}

/** Append imported commands to a draft, assigning fresh identities and unique names. */
export function importCustomCommandsFromJSON(
  contents: string,
  existing: ReadonlyArray<ICustomCommand>
): ReadonlyArray<ICustomCommand> {
  const parsed: unknown = JSON.parse(contents.replace(/^\uFEFF/, ''))
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('format' in parsed) ||
    parsed.format !== 'github-desktop-custom-commands' ||
    !('version' in parsed) ||
    parsed.version !== 1 ||
    !('commands' in parsed) ||
    !Array.isArray(parsed.commands) ||
    parsed.commands.length === 0 ||
    !parsed.commands.every(isSharedCommand)
  ) {
    throw new Error(
      'Choose a version 1 Custom commands JSON export containing nonempty command names and scripts.'
    )
  }

  const usedNames = new Set(existing.map(c => c.name.trim().toLowerCase()))
  const imported = parsed.commands.map(entry => {
    let name = entry.name
    let suffix = 2
    while (usedNames.has(name.trim().toLowerCase())) {
      name = `${entry.name.trim()} (${suffix++})`
    }
    usedNames.add(name.trim().toLowerCase())
    return {
      id: randomUUID(),
      name,
      command: entry.command,
      ...(entry.parameters === undefined
        ? {}
        : { parameters: entry.parameters }),
    }
  })
  const error = getCustomCommandsValidationError(imported)
  if (error !== null) {
    throw new Error(error)
  }
  return [...existing, ...imported]
}

function buildPowerShellScript(command: string, hasParameters = false): string {
  return [
    '$ErrorActionPreference = "Stop"',
    '$ProgressPreference = "SilentlyContinue"',
    '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)',
    '$OutputEncoding = [Console]::OutputEncoding',
    '$global:LASTEXITCODE = 0',
    ...(hasParameters
      ? [
          '$__githubDesktopParameters = $env:GITHUB_DESKTOP_COMMAND_PARAMETERS | ConvertFrom-Json',
          'foreach ($__githubDesktopParameter in $__githubDesktopParameters) { if (Get-Variable -Name $__githubDesktopParameter.name -ErrorAction SilentlyContinue) { throw "Parameter name conflicts with a PowerShell variable: $($__githubDesktopParameter.name)" }; Set-Variable -Name $__githubDesktopParameter.name -Value $__githubDesktopParameter.value -ErrorAction Stop }',
          'Remove-Variable __githubDesktopParameters, __githubDesktopParameter -ErrorAction SilentlyContinue',
        ]
      : []),
    command,
    'if (-not $? -and $LASTEXITCODE -eq 0) { exit 1 }',
    'exit $LASTEXITCODE',
  ].join('\n')
}

/** Encode user-authored PowerShell without interpolating paths or shell arguments. */
export function getCustomCommandArguments(
  command: string,
  hasParameters = false
): ReadonlyArray<string> {
  if (command.trim().length === 0) {
    throw new Error('Enter a command to run.')
  }

  return [
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-OutputFormat',
    'Text',
    '-EncodedCommand',
    Buffer.from(
      buildPowerShellScript(command, hasParameters),
      'utf16le'
    ).toString('base64'),
  ]
}

/** Run hidden PowerShell with streamed output for the application's execution UI. */
export function startCustomCommand(
  repositoryPath: string,
  command: string,
  onOutput: (chunk: Buffer) => void,
  pushRequestPath?: string,
  parameters: ReadonlyArray<ICustomCommandParameter> = []
): ICustomCommandExecution {
  if (!__WIN32__) {
    throw new Error('Custom commands are currently supported on Windows only.')
  }

  const hasParameters = parameters.length > 0
  const validationError = getCustomCommandsValidationError([
    { id: 'run', name: 'run', command, parameters },
  ])
  if (validationError !== null) {
    throw new Error(validationError)
  }
  const rawArgs = getCustomCommandArguments(command, hasParameters)
  let args = rawArgs
  let tempScriptPath: string | null = null

  // Windows limits command lines to 8191 (cmd.exe) or 32767 chars (CreateProcessW).
  // A multi-line script encoded with UTF-16LE + Base64 quickly exceeds this limit,
  // causing `spawn ENAMETOOLONG`. When the encoded argument exceeds 2048 chars,
  // write the script to a temporary .ps1 file and execute with -File.
  const encodedArg = rawArgs[rawArgs.length - 1]
  if (encodedArg.length > 2048) {
    tempScriptPath = Path.join(
      os.tmpdir(),
      `github-desktop-custom-command-${randomUUID()}.ps1`
    )
    // eslint-disable-next-line no-sync
    fs.writeFileSync(
      tempScriptPath,
      '\uFEFF' + buildPowerShellScript(command, hasParameters),
      { encoding: 'utf8' }
    )
    args = [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      tempScriptPath,
    ]
  }

  const cleanupTempScript = () => {
    if (tempScriptPath !== null) {
      try {
        // eslint-disable-next-line no-sync
        fs.unlinkSync(tempScriptPath)
      } catch {}
      tempScriptPath = null
    }
  }

  const systemDirectory = Path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32'
  )
  const executable = Path.join(
    systemDirectory,
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )

  const spawnOptions: SpawnOptions = {
    cwd: repositoryPath,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    shell: false,
    ...(pushRequestPath === undefined && !hasParameters
      ? {}
      : {
          env: {
            ...process.env,
            ...(pushRequestPath === undefined
              ? {}
              : { GITHUB_DESKTOP_PUSH_REQUEST: pushRequestPath }),
            ...(hasParameters
              ? {
                  GITHUB_DESKTOP_COMMAND_PARAMETERS: JSON.stringify(parameters),
                }
              : {}),
          },
        }),
  }

  let child: ReturnType<typeof spawn>
  try {
    child = spawn(executable, args, spawnOptions)
  } catch (error: any) {
    if (error?.code === 'ENAMETOOLONG' && tempScriptPath === null) {
      tempScriptPath = Path.join(
        os.tmpdir(),
        `github-desktop-custom-command-${randomUUID()}.ps1`
      )
      // eslint-disable-next-line no-sync
      fs.writeFileSync(
        tempScriptPath,
        '\uFEFF' + buildPowerShellScript(command, hasParameters),
        { encoding: 'utf8' }
      )
      args = [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        tempScriptPath,
      ]
      child = spawn(executable, args, spawnOptions)
    } else {
      cleanupTempScript()
      throw error
    }
  }

  child.stdout?.on('data', onOutput)
  child.stderr?.on('data', onOutput)

  let closed = false
  let cancelled = false
  let stopRequest: Promise<void> | null = null
  const result = new Promise<CustomCommandResult>((resolve, reject) => {
    child.once('error', error => {
      cleanupTempScript()
      reject(error)
    })
    child.once('close', (code, signal) => {
      cleanupTempScript()
      closed = true
      const finish = () => {
        if (cancelled) {
          resolve({ kind: 'cancelled' })
        } else if (code !== null) {
          resolve({ kind: 'exited', exitCode: code })
        } else {
          reject(
            new Error(
              `The command ended unexpectedly (${signal ?? 'unknown signal'}).`
            )
          )
        }
      }
      // taskkill may close PowerShell before reporting that the tree was killed.
      if (stopRequest !== null) {
        stopRequest.then(finish, finish)
      } else {
        finish()
      }
    })
  })

  const stop = (): Promise<void> => {
    if (closed) {
      return Promise.resolve()
    }
    if (stopRequest !== null) {
      return stopRequest
    }
    const pid = child.pid
    if (pid === undefined) {
      return Promise.reject(new Error('The command process has not started.'))
    }
    stopRequest = new Promise<void>((resolve, reject) => {
      execFile(
        Path.join(systemDirectory, 'taskkill.exe'),
        ['/PID', String(pid), '/T', '/F'],
        { windowsHide: true },
        error => {
          if (error !== null && !closed) {
            reject(
              new Error(
                'Could not stop the command process tree. Try Stop command again.'
              )
            )
          } else {
            cancelled = error === null
            resolve()
          }
        }
      )
    }).catch(error => {
      stopRequest = null
      throw error
    })
    return stopRequest
  }

  return { result, stop }
}
