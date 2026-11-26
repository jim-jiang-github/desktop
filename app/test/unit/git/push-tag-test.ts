import assert from 'node:assert/strict'
import { before, describe, it, mock } from 'node:test'
import { Repository } from '../../../src/models/repository'

const git = mock.fn(
  async (
    _args: ReadonlyArray<string>,
    _path: string,
    _name: string,
    _options: object
  ) => {}
)

before(() => {
  mock.module('../../../src/lib/git/core.ts', { namedExports: { git } })
  mock.module('../../../src/lib/git/environment.ts', {
    namedExports: { envForRemoteOperation: async () => ({}) },
  })
})

describe('pushTag', () => {
  it('pushes only the named tag and does not follow other tags', async () => {
    const { pushTag } = await import('../../../src/lib/git/push')
    const repository = new Repository('repository-path', 1, null, false)
    await pushTag(repository, { name: 'origin', url: 'remote-url' }, 'v1')

    assert.deepEqual(git.mock.calls[0].arguments.slice(0, 3), [
      [
        'push',
        '--no-follow-tags',
        '--recurse-submodules=no',
        '--',
        'origin',
        'refs/tags/v1:refs/tags/v1',
      ],
      repository.path,
      'pushTag',
    ])
    assert.deepEqual(git.mock.calls[0].arguments[3], {
      env: {},
      interceptHooks: ['pre-push'],
      onHookProgress: undefined,
      onHookFailure: undefined,
      onTerminalOutputAvailable: undefined,
    })
  })
})
