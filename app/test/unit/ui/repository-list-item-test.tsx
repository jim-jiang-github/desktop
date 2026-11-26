import assert from 'node:assert'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import * as React from 'react'

import { Repository } from '../../../src/models/repository'
import { GitHubRepository } from '../../../src/models/github-repository'
import { Owner } from '../../../src/models/owner'
import { RepositoryListItem } from '../../../src/ui/repositories-list/repository-list-item'
import { RepositoriesList } from '../../../src/ui/repositories-list/repositories-list'
import { SubmoduleEntry } from '../../../src/models/submodule'
import type { Dispatcher } from '../../../src/ui/dispatcher'
import { render, fireEvent, screen, waitFor } from '../../helpers/ui/render'
import { IMatches } from '../../../src/lib/fuzzy-find'
import {
  advanceTimersBy,
  enableTestTimers,
  resetTestTimers,
} from '../../helpers/ui/timers'

const noMatches: IMatches = { title: [], subtitle: [] }
const fixtureRepositoryPath = '/tmp/desktop-fixture'

function createRepository(alias: string | null = null) {
  const owner = new Owner('octocat', 'https://api.github.com', 1)
  const gitHubRepository = new GitHubRepository('desktop', owner, 99)

  return new Repository(
    fixtureRepositoryPath,
    123,
    gitHubRepository,
    false,
    alias
  )
}

describe('RepositoriesList submodules', () => {
  it('reloads a managed repository after the dialog closes', async t => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'ResizeObserver')
    Object.defineProperty(window, 'ResizeObserver', {
      configurable: true,
      value: globalThis.ResizeObserver,
    })
    t.after(() => {
      if (descriptor === undefined) {
        Reflect.deleteProperty(window, 'ResizeObserver')
      } else {
        Object.defineProperty(window, 'ResizeObserver', descriptor)
      }
    })
    const repository = createRepository()
    const listSubmodules = mock.fn(
      async (): Promise<ReadonlyArray<SubmoduleEntry>> => [
        new SubmoduleEntry('sha', 'vendor/library', ''),
      ]
    )
    const dispatcher = { listSubmodules } as unknown as Dispatcher
    const props = {
      dispatcher,
      selectedRepository: repository,
      repositories: [repository],
      recentRepositories: [],
      localRepositoryStateLookup: new Map(),
      onSelectionChanged: () => {},
      askForConfirmationOnRemoveRepository: false,
      onRemoveRepository: () => {},
      onShowRepository: () => {},
      onViewOnGitHub: () => {},
      onOpenInShell: () => {},
      onOpenInExternalEditor: () => {},
      onFilterTextChanged: () => {},
      filterText: '',
      submoduleCache: new Map(),
    }
    const view = render(
      <RepositoriesList {...props} managedSubmoduleRepository={null} />
    )
    await waitFor(() => assert.equal(listSubmodules.mock.callCount(), 1))
    view.rerender(
      <RepositoriesList {...props} managedSubmoduleRepository={repository} />
    )
    view.rerender(
      <RepositoriesList {...props} managedSubmoduleRepository={null} />
    )
    await waitFor(() => assert.equal(listSubmodules.mock.callCount(), 2))
  })

  it('immediately reuses cached submodules when reopened and refreshes them', async t => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'ResizeObserver')
    Object.defineProperty(window, 'ResizeObserver', {
      configurable: true,
      value: globalThis.ResizeObserver,
    })
    t.after(() => {
      if (descriptor === undefined) {
        Reflect.deleteProperty(window, 'ResizeObserver')
      } else {
        Object.defineProperty(window, 'ResizeObserver', descriptor)
      }
    })
    const repository = createRepository()
    const submoduleCache = new Map()
    let finishRefresh: (
      entries: ReadonlyArray<SubmoduleEntry>
    ) => void = () => {
      throw new Error('Refresh not started')
    }
    const refresh = new Promise<ReadonlyArray<SubmoduleEntry>>(resolve => {
      finishRefresh = resolve
    })
    const listSubmodules = mock.fn(
      async (): Promise<ReadonlyArray<SubmoduleEntry>> => [
        new SubmoduleEntry('sha', 'vendor/library', ''),
      ]
    )
    listSubmodules.mock.mockImplementationOnce(() => refresh, 1)
    const props = {
      dispatcher: { listSubmodules } as unknown as Dispatcher,
      selectedRepository: repository,
      repositories: [repository],
      recentRepositories: [],
      localRepositoryStateLookup: new Map(),
      onSelectionChanged: () => {},
      askForConfirmationOnRemoveRepository: false,
      onRemoveRepository: () => {},
      onShowRepository: () => {},
      onViewOnGitHub: () => {},
      onOpenInShell: () => {},
      onOpenInExternalEditor: () => {},
      onFilterTextChanged: () => {},
      filterText: '',
      managedSubmoduleRepository: null,
      submoduleCache,
    }
    const first = render(<RepositoriesList {...props} />)
    await waitFor(() => {
      assert.deepEqual(submoduleCache.get(repository.id)?.entries, [
        'vendor/library',
      ])
    })
    first.unmount()

    const ref = React.createRef<RepositoriesList>()
    render(<RepositoriesList {...props} ref={ref} />)
    assert.deepEqual(
      ref.current?.state.submodules.get(repository.id)?.entries,
      ['vendor/library']
    )
    await waitFor(() => assert.equal(listSubmodules.mock.callCount(), 2))
    finishRefresh([])
    await waitFor(() => {
      assert.deepEqual(
        ref.current?.state.submodules.get(repository.id)?.entries,
        []
      )
      assert.deepEqual(submoduleCache.get(repository.id)?.entries, [])
    })
  })
})

describe('RepositoryListItem', () => {
  beforeEach(() => {
    enableTestTimers(['setTimeout'])
  })

  afterEach(() => {
    resetTestTimers()
  })

  it('renders the repository name and status indicators', () => {
    const repository = createRepository()
    const view = render(
      <RepositoryListItem
        repository={repository}
        needsDisambiguation={false}
        matches={noMatches}
        aheadBehind={{ ahead: 2, behind: 1 }}
        changedFilesCount={3}
      />
    )

    const name = view.container.querySelector('.name')
    const aheadBehind = view.container.querySelector('.ahead-behind')
    const changeIndicator = view.container.querySelector(
      '.change-indicator-wrapper'
    )

    assert.equal(name?.textContent, 'desktop')
    assert.notEqual(aheadBehind, null)
    assert.notEqual(changeIndicator, null)
    assert.equal(aheadBehind?.querySelectorAll('svg').length, 2)
  })

  it('does not render submodule controls in the repository row', () => {
    const repository = createRepository()
    const view = render(
      <RepositoryListItem
        repository={repository}
        needsDisambiguation={false}
        matches={noMatches}
        aheadBehind={null}
        changedFilesCount={0}
      />
    )

    const row = view.container.querySelector('.repository-list-item')
    assert.equal(row?.querySelector('button'), null)
    assert.ok(row?.querySelector('.icon-for-repository'))
  })

  it('shows submodule paths in the indicator tooltip and updates when removed', async () => {
    const repository = createRepository()
    const view = render(
      <RepositoryListItem
        repository={repository}
        needsDisambiguation={false}
        matches={noMatches}
        aheadBehind={null}
        changedFilesCount={0}
        submodules={['vendor/library', 'vendor/other']}
      />
    )
    const indicator = view.container.querySelector('.submodule-indicator')
    assert.ok(indicator)
    fireEvent.mouseEnter(indicator, { clientX: 20, clientY: 20 })
    fireEvent.mouseMove(indicator, { clientX: 20, clientY: 20 })
    advanceTimersBy(400)
    await waitFor(() => {
      assert.ok(screen.getByText('vendor/library'))
      assert.ok(screen.getByText('vendor/other'))
    })
    view.rerender(
      <RepositoryListItem
        repository={repository}
        needsDisambiguation={false}
        matches={noMatches}
        aheadBehind={null}
        changedFilesCount={0}
        submodules={[]}
      />
    )
    assert.equal(view.container.querySelector('.submodule-indicator'), null)
  })

  it('renders owner prefix and alias when disambiguation is required', () => {
    const repository = createRepository('desktop-app')
    const view = render(
      <RepositoryListItem
        repository={repository}
        needsDisambiguation={true}
        matches={noMatches}
        aheadBehind={null}
        changedFilesCount={0}
      />
    )

    const prefix = view.container.querySelector('.prefix')
    const name = view.container.querySelector('.name')

    assert.equal(prefix?.textContent, 'octocat/')
    assert.equal(name?.textContent, 'octocat/desktop-app')
  })

  it('shows tooltip content for the repository full name, alias, and path', async () => {
    const repository = createRepository('desktop-app')
    const view = render(
      <RepositoryListItem
        repository={repository}
        needsDisambiguation={true}
        matches={noMatches}
        aheadBehind={null}
        changedFilesCount={0}
      />
    )

    const row = view.container.querySelector('.repository-list-item')

    assert.notEqual(row, null)

    if (row === null) {
      throw new Error('Expected repository row to be rendered')
    }

    fireEvent.mouseEnter(row, { clientX: 20, clientY: 20 })
    fireEvent.mouseMove(row, { clientX: 20, clientY: 20 })
    advanceTimersBy(400)

    await waitFor(() => {
      assert.ok(screen.getByText('octocat/desktop', { selector: 'strong' }))
      assert.ok(screen.getByText(fixtureRepositoryPath))
    })
  })
})
