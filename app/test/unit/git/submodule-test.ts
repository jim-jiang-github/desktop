import { describe, it } from 'node:test'
import assert from 'node:assert'
import * as path from 'path'
import { readFile, writeFile } from 'fs/promises'

import { Repository } from '../../../src/models/repository'
import {
  addSubmodule,
  listSubmodules,
  removeSubmodule,
  resetSubmodulePaths,
} from '../../../src/lib/git/submodule'
import { checkoutBranch, getBranches, git } from '../../../src/lib/git'
import { setupFixtureRepository } from '../../helpers/repositories'

describe('git/submodule', () => {
  describe('listSubmodules', () => {
    it('returns the submodule entry', async t => {
      const testRepoPath = await setupFixtureRepository(
        t,
        'submodule-basic-setup'
      )
      const repository = new Repository(testRepoPath, -1, null, false)
      let configuredPaths: ReadonlyArray<string> = []
      const result = await listSubmodules(repository, {
        onPathsLoaded: paths => {
          configuredPaths = paths
        },
      })
      assert.equal(result.length, 1)
      assert.deepEqual(configuredPaths, ['foo/submodule'])
      assert.equal(result[0].sha, 'c59617b65080863c4ca72c1f191fa1b423b92223')
      assert.equal(result[0].path, 'foo/submodule')
      assert.equal(result[0].describe, 'first-tag~2')
      assert.equal(result[0].status, ' ')
      assert.equal(result[0].isInitialized, true)
    })

    it('includes uninitialized and nested submodules', async t => {
      const testRepoPath = await setupFixtureRepository(
        t,
        'submodule-basic-setup'
      )
      const repository = new Repository(testRepoPath, -1, null, false)
      await git(
        ['submodule', 'deinit', '--force', '--', 'foo/submodule'],
        testRepoPath,
        'test'
      )

      const result = await listSubmodules(repository)
      assert.equal(result.length, 1)
      assert.equal(result[0].path, 'foo/submodule')
      assert.equal(result[0].status, '-')
      assert.equal(result[0].isInitialized, false)
    })

    it('reports invalid submodule configuration when requested', async t => {
      const testRepoPath = await setupFixtureRepository(
        t,
        'submodule-basic-setup'
      )
      const repository = new Repository(testRepoPath, -1, null, false)
      await writeFile(path.join(testRepoPath, '.gitmodules'), '[invalid')

      await assert.rejects(listSubmodules(repository, { failOnError: true }))
    })

    it('can list only direct submodules', async t => {
      const testRepoPath = await setupFixtureRepository(
        t,
        'submodule-basic-setup'
      )
      const repository = new Repository(testRepoPath, -1, null, false)
      const childPath = path.join(testRepoPath, 'foo', 'submodule')
      await git(
        [
          '-c',
          'protocol.file.allow=always',
          'submodule',
          'add',
          '--',
          childPath,
          'nested',
        ],
        childPath,
        'test'
      )
      const recursive = await listSubmodules(repository)
      const direct = await listSubmodules(repository, { recursive: false })
      assert.ok(recursive.some(entry => entry.path === 'foo/submodule/nested'))
      assert.deepEqual(
        direct.map(entry => entry.path),
        ['foo/submodule']
      )
    })

    describe('addSubmodule', () => {
      it('rejects absolute and traversing paths', async t => {
        const testRepoPath = await setupFixtureRepository(
          t,
          'submodule-basic-setup'
        )
        const repository = new Repository(testRepoPath, -1, null, false)

        await assert.rejects(
          addSubmodule(
            repository,
            'https://example.com/repo.git',
            '../outside'
          ),
          /relative submodule path/
        )
      })
    })

    describe('removeSubmodule', () => {
      it('refuses to delete a submodule with local changes', async t => {
        const testRepoPath = await setupFixtureRepository(
          t,
          'submodule-basic-setup'
        )
        const repository = new Repository(testRepoPath, -1, null, false)
        const filePath = path.join(
          testRepoPath,
          'foo',
          'submodule',
          'README.md'
        )
        await writeFile(filePath, 'local changes', { encoding: 'utf8' })

        await assert.rejects(
          removeSubmodule(repository, 'foo/submodule'),
          /has local changes/
        )
      })

      it('removes a clean submodule and stages the parent change', async t => {
        const testRepoPath = await setupFixtureRepository(
          t,
          'submodule-basic-setup'
        )
        const repository = new Repository(testRepoPath, -1, null, false)

        await removeSubmodule(repository, 'foo/submodule')

        const status = await git(
          ['status', '--porcelain', '--', 'foo/submodule'],
          testRepoPath,
          'test'
        )
        assert.match(status.stdout, /^D\s+foo\/submodule/m)
        await assert.rejects(
          readFile(path.join(testRepoPath, 'foo', 'submodule')),
          { code: 'ENOENT' }
        )
      })
    })

    it('returns the expected tag', async t => {
      const testRepoPath = await setupFixtureRepository(
        t,
        'submodule-basic-setup'
      )
      const repository = new Repository(testRepoPath, -1, null, false)

      const submodulePath = path.join(testRepoPath, 'foo', 'submodule')
      const submoduleRepository = new Repository(submodulePath, -1, null, false)

      const branches = await getBranches(
        submoduleRepository,
        'refs/remotes/origin/feature-branch'
      )

      if (branches.length === 0) {
        throw new Error(`Could not find branch: feature-branch`)
      }

      await checkoutBranch(submoduleRepository, branches[0], null)

      const result = await listSubmodules(repository)
      assert.equal(result.length, 1)
      assert.equal(result[0].sha, '14425bb2a4ee361af7f789a81b971f8466ae521d')
      assert.equal(result[0].path, 'foo/submodule')
      assert.equal(result[0].describe, 'heads/feature-branch')
    })
  })

  describe('resetSubmodulePaths', () => {
    it('update submodule to original commit', async t => {
      const testRepoPath = await setupFixtureRepository(
        t,
        'submodule-basic-setup'
      )
      const repository = new Repository(testRepoPath, -1, null, false)

      const submodulePath = path.join(testRepoPath, 'foo', 'submodule')
      const submoduleRepository = new Repository(submodulePath, -1, null, false)

      const branches = await getBranches(
        submoduleRepository,
        'refs/remotes/origin/feature-branch'
      )

      if (branches.length === 0) {
        throw new Error(`Could not find branch: feature-branch`)
      }

      await checkoutBranch(submoduleRepository, branches[0], null)

      let result = await listSubmodules(repository)
      assert.equal(result[0].describe, 'heads/feature-branch')

      await resetSubmodulePaths(repository, ['foo/submodule'])

      result = await listSubmodules(repository)
      assert.equal(result[0].describe, 'first-tag~2')
    })

    it('eliminate submodule dirty state', async t => {
      const testRepoPath = await setupFixtureRepository(
        t,
        'submodule-basic-setup'
      )
      const repository = new Repository(testRepoPath, -1, null, false)

      const submodulePath = path.join(testRepoPath, 'foo', 'submodule')

      const filePath = path.join(submodulePath, 'README.md')
      await writeFile(filePath, 'changed', { encoding: 'utf8' })

      await resetSubmodulePaths(repository, ['foo/submodule'])

      const result = await readFile(filePath, { encoding: 'utf8' })
      assert.equal(result, '# submodule-test-case')
    })
  })
})
