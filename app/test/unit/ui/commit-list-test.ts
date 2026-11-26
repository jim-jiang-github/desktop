import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import * as React from 'react'
import { GitResetMode } from '../../../src/lib/git/reset'
import { IMenuItem } from '../../../src/lib/menu-item'
import { Commit } from '../../../src/models/commit'
import { CommitIdentity } from '../../../src/models/commit-identity'
import { CommitList } from '../../../src/ui/history/commit-list'

type CommitListTestInstance = {
  props: React.ComponentProps<typeof CommitList>
  getContextMenuForSingleCommit: (
    row: number,
    commit: Commit
  ) => ReadonlyArray<IMenuItem>
}

describe('CommitList', () => {
  it('pushes the selected commit tag, including tags not created in Desktop', () => {
    const identity = new CommitIdentity(
      'Author',
      'author@example.com',
      new Date()
    )
    const commit = new Commit(
      'target-sha',
      'target',
      'Tagged commit',
      '',
      identity,
      identity,
      [],
      [],
      ['external-tag']
    )
    let pushed: { tag: string; sha: string } | undefined
    const list = new CommitList({
      gitHubRepository: null,
      commitSHAs: [commit.sha],
      commitLookup: new Map([[commit.sha, commit]]),
      selectedSHAs: [commit.sha],
      localCommitSHAs: [],
      tagsToPush: [],
      emoji: new Map(),
      isLocalRepository: false,
      accounts: [],
      preferAbsoluteDates: true,
      disableReordering: false,
      isMultiCommitOperationInProgress: false,
      onPushTag: (tag, sha) => {
        pushed = { tag, sha }
      },
    } as React.ComponentProps<typeof CommitList>) as unknown as CommitListTestInstance

    const item = list
      .getContextMenuForSingleCommit(0, commit)
      .find(menuItem => menuItem.label === 'Push tag external-tag')
    assert.equal(item?.enabled, true)
    item?.action?.()
    assert.deepEqual(pushed, { tag: 'external-tag', sha: commit.sha })

    const disabledList = new CommitList({
      ...list.props,
      onPushTag: undefined,
    }) as unknown as CommitListTestInstance
    const disabledItem = disabledList
      .getContextMenuForSingleCommit(0, commit)
      .find(menuItem => menuItem.label === 'Push tag external-tag')
    assert.equal(disabledItem?.enabled, false)
  })

  it('offers each tag separately when a commit has multiple tags', () => {
    const identity = new CommitIdentity(
      'Author',
      'author@example.com',
      new Date()
    )
    const commit = new Commit(
      'target-sha',
      'target',
      'Tagged commit',
      '',
      identity,
      identity,
      [],
      [],
      ['first', 'second']
    )
    let pushed: string | undefined
    const list = new CommitList({
      gitHubRepository: null,
      commitSHAs: [commit.sha],
      commitLookup: new Map([[commit.sha, commit]]),
      selectedSHAs: [commit.sha],
      localCommitSHAs: [],
      emoji: new Map(),
      isLocalRepository: false,
      accounts: [],
      preferAbsoluteDates: true,
      disableReordering: false,
      isMultiCommitOperationInProgress: false,
      onPushTag: tag => {
        pushed = tag
      },
    } as React.ComponentProps<typeof CommitList>) as unknown as CommitListTestInstance

    const item = list
      .getContextMenuForSingleCommit(0, commit)
      .find(menuItem => menuItem.label === 'Push tag…')
    assert.deepEqual(
      item?.submenu?.map(entry => entry.label),
      ['Push tag first', 'Push tag second']
    )
    item?.submenu?.[1].action?.()
    assert.equal(pushed, 'second')
  })

  it('allows soft resetting to a previous published commit', () => {
    const commit = new Commit(
      'target-sha',
      'target',
      'Previous commit',
      '',
      new CommitIdentity('Author', 'author@example.com', new Date()),
      new CommitIdentity('Committer', 'committer@example.com', new Date()),
      [],
      [],
      []
    )
    let resetCall: { commit: Commit; mode?: GitResetMode } | null = null
    const list = new CommitList({
      gitHubRepository: null,
      commitSHAs: ['head-sha', commit.sha],
      commitLookup: new Map([[commit.sha, commit]]),
      selectedSHAs: [commit.sha],
      canResetToCommits: true,
      localCommitSHAs: [],
      emoji: new Map(),
      isLocalRepository: false,
      accounts: [],
      preferAbsoluteDates: true,
      disableReordering: false,
      isMultiCommitOperationInProgress: false,
      onResetToCommit: (c, m) => {
        resetCall = { commit: c, mode: m }
      },
    } as React.ComponentProps<typeof CommitList>) as unknown as CommitListTestInstance

    const softResetItem = list
      .getContextMenuForSingleCommit(1, commit)
      .find(
        item =>
          item.label === 'Soft reset to commit…' ||
          item.label === 'Soft Reset to Commit…'
      )

    assert.equal(softResetItem?.enabled, true)
    softResetItem?.action?.()
    assert.deepEqual(resetCall, { commit, mode: GitResetMode.Soft })

    const hardResetItem = list
      .getContextMenuForSingleCommit(1, commit)
      .find(
        item =>
          item.label === 'Hard reset to commit…' ||
          item.label === 'Hard Reset to Commit…'
      )

    assert.equal(hardResetItem?.enabled, true)
    resetCall = null
    hardResetItem?.action?.()
    assert.deepEqual(resetCall, { commit, mode: GitResetMode.Hard })
  })
})
