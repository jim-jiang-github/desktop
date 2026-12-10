import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Repository } from '../../../src/models/repository'
import { git } from '../../../src/lib/git/core'
import { createTag, getTagPushStatuses } from '../../../src/lib/git/tag'
import {
  setupFixtureRepository,
  setupLocalForkOfRepository,
} from '../../helpers/repositories'

describe('tag push status', () => {
  it('compares annotated and lightweight tags with the push destination', async t => {
    const path = await setupFixtureRepository(t, 'test-repo')
    const remote = new Repository(path, -1, null, false)
    await createTag(remote, 'annotated', 'HEAD')
    await createTag(remote, 'changed', 'HEAD')
    await git(['tag', 'lightweight'], remote.path, 'testCreateTag')
    const repository = await setupLocalForkOfRepository(t, remote)
    await createTag(repository, 'local-only', 'HEAD')
    await git(['tag', '-d', 'changed'], repository.path, 'testDeleteTag')
    await git(['tag', 'changed'], repository.path, 'testCreateTag')

    const statuses = await getTagPushStatuses(repository, 'origin')
    assert.equal(statuses.get('annotated'), 'pushed')
    assert.equal(statuses.get('lightweight'), 'pushed')
    assert.equal(statuses.get('local-only'), 'unpushed')
    assert.equal(statuses.get('changed'), 'different')
  })

  it('reports an unavailable remote instead of treating tags as unpushed', async t => {
    const path = await setupFixtureRepository(t, 'test-repo')
    const repository = new Repository(path, -1, null, false)
    await assert.rejects(getTagPushStatuses(repository, 'missing'))
  })

  it('uses the push URL rather than the fetch URL', async t => {
    const fetchPath = await setupFixtureRepository(t, 'test-repo')
    const fetchRemote = new Repository(fetchPath, -1, null, false)
    await createTag(fetchRemote, 'only-on-fetch-remote', 'HEAD')
    const repository = await setupLocalForkOfRepository(t, fetchRemote)
    const pushPath = await setupFixtureRepository(t, 'test-repo')
    await git(
      ['remote', 'set-url', '--push', 'origin', pushPath],
      repository.path,
      'testSetPushURL'
    )

    const statuses = await getTagPushStatuses(repository, 'origin')
    assert.equal(statuses.get('only-on-fetch-remote'), 'unpushed')
  })
})
