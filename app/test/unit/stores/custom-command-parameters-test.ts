import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Repository } from '../../../src/models/repository'
import { getCustomCommandParameterValues } from '../../../src/lib/custom-command'
import type { AppStore as AppStoreType } from '../../../src/lib/stores/app-store'
import { createTempDirectory } from '../../helpers/temp'

describe('custom command parameter persistence', () => {
  it('saves only after the actual command completes successfully', async t => {
    if (!__WIN32__) {
      return
    }
    const { AppStore } = await import('../../../src/lib/stores/app-store')
    const store: AppStoreType = Object.create(AppStore.prototype)
    const path = await createTempDirectory(t)
    const repository = new Repository(path, -1, null, false)
    const command = {
      id: 'parameter-persistence-test',
      name: 'Test',
      command: 'Write-Output $Configuration',
      parameters: [{ name: 'Configuration', value: 'default' }],
    }
    const success = store._executeCustomCommand(
      repository,
      command,
      () => {},
      [{ name: 'Configuration', value: 'successful' }],
      'repository'
    )
    assert.deepEqual(await success.result, { kind: 'exited', exitCode: 0 })
    assert.equal(
      getCustomCommandParameterValues(
        localStorage,
        path,
        'repository',
        command
      )[0].value,
      'successful'
    )
    const failed = store._executeCustomCommand(
      repository,
      { ...command, command: 'exit 1' },
      () => {},
      [{ name: 'Configuration', value: 'failed' }],
      'repository'
    )
    assert.deepEqual(await failed.result, { kind: 'exited', exitCode: 1 })
    assert.equal(
      getCustomCommandParameterValues(
        localStorage,
        path,
        'repository',
        command
      )[0].value,
      'successful'
    )
  })
})
