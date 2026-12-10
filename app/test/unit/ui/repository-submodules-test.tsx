import assert from 'node:assert/strict'
import { before, describe, it, mock } from 'node:test'
import * as React from 'react'
import { RepositorySectionTab } from '../../../src/lib/app-state'
import { RepositoryStateCache } from '../../../src/lib/stores/repository-state-cache'
import { Repository } from '../../../src/models/repository'
import { SubmoduleEntry } from '../../../src/models/submodule'
import { TutorialStep } from '../../../src/models/tutorial-step'
import { TestStatsStore } from '../../helpers/test-stats-store'
import { fireEvent, render, screen, waitFor } from '../../helpers/ui/render'

mock.module('../../../src/ui/changes/index.ts', {
  namedExports: {
    Changes: () => null,
    ChangesSidebar: React.forwardRef(() => null),
  },
})
mock.module('../../../src/ui/changes/no-changes.tsx', {
  namedExports: { NoChanges: () => null },
})

let RepositoryView: typeof import('../../../src/ui/repository').RepositoryView

describe('repository submodules tab', () => {
  before(async () => {
    ;({ RepositoryView } = await import('../../../src/ui/repository'))
  })

  function createProps(
    listSubmodules: () => Promise<ReadonlyArray<SubmoduleEntry>>
  ) {
    const repository = new Repository('C:\\repo', 1, null, false)
    const state = new RepositoryStateCache(new TestStatsStore()).get(repository)
    const changeRepositorySection = mock.fn(
      async (_repository: Repository, _section: RepositorySectionTab) => {}
    )
    const dispatcher = {
      listSubmodules,
      changeRepositorySection,
      updateCompareForm: () => {},
    }
    const width = { value: 250, min: 200, max: 350 }
    const props = {
      repository,
      state,
      dispatcher,
      sidebarWidth: width,
      commitSummaryWidth: width,
      stashedFilesWidth: width,
      currentTutorialStep: TutorialStep.NotApplicable,
      emoji: new Map(),
      accounts: [],
    } as unknown as React.ComponentProps<typeof RepositoryView>
    return { props, changeRepositorySection }
  }

  it('selects Submodules after loading a repository with submodules', async () => {
    const { props, changeRepositorySection } = createProps(async () => [
      new SubmoduleEntry('1234567', 'vendor/library', ''),
    ])
    const view = render(<RepositoryView {...props} />)
    await waitFor(() =>
      assert.equal(changeRepositorySection.mock.callCount(), 1)
    )
    assert.deepEqual(changeRepositorySection.mock.calls[0].arguments, [
      props.repository,
      RepositorySectionTab.Submodules,
    ])
    view.rerender(
      <RepositoryView
        {...props}
        state={{
          ...props.state,
          selectedSection: RepositorySectionTab.Submodules,
        }}
      />
    )
    assert.ok(screen.getByText('vendor/library'))
    assert.equal(
      screen
        .getByRole('tab', { name: 'Submodules' })
        .getAttribute('aria-selected'),
      'true'
    )
    const tabs = screen.getAllByRole('tab')
    assert.equal(tabs[tabs.length - 1]?.textContent?.trim(), 'Submodules')
  })

  it('hides the Submodules tab when there are no submodules', async () => {
    const list = mock.fn(async () => [] as ReadonlyArray<SubmoduleEntry>)
    const { props, changeRepositorySection } = createProps(list)
    render(<RepositoryView {...props} />)
    await waitFor(() => assert.equal(list.mock.callCount(), 1))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(changeRepositorySection.mock.callCount(), 0)
    assert.equal(screen.queryByRole('tab', { name: 'Submodules' }), null)
  })

  it('does not override a tab selected while loading', async () => {
    let finish: (value: ReadonlyArray<SubmoduleEntry>) => void = () => {}
    const pending = new Promise<ReadonlyArray<SubmoduleEntry>>(resolve => {
      finish = resolve
    })
    const { props, changeRepositorySection } = createProps(() => pending)
    render(<RepositoryView {...props} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Changes' }))
    finish([new SubmoduleEntry('1234567', 'vendor/library', '')])
    await pending
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(changeRepositorySection.mock.callCount(), 1)
    assert.equal(
      changeRepositorySection.mock.calls[0].arguments[1],
      RepositorySectionTab.Changes
    )
  })

  it('checks again when the current repository is selected again', async () => {
    const list = mock.fn(async () => [] as ReadonlyArray<SubmoduleEntry>)
    list.mock.mockImplementationOnce(
      async () => [new SubmoduleEntry('1234567', 'vendor/library', '')],
      1
    )
    const { props, changeRepositorySection } = createProps(list)
    const ref = React.createRef<InstanceType<typeof RepositoryView>>()
    render(<RepositoryView {...props} ref={ref} />)
    await waitFor(() => assert.equal(list.mock.callCount(), 1))
    await new Promise(resolve => setImmediate(resolve))
    fireEvent.click(screen.getByRole('tab', { name: 'Changes' }))
    ref.current?.selectSubmodulesIfPresent()
    await waitFor(() =>
      assert.equal(changeRepositorySection.mock.callCount(), 2)
    )
    assert.equal(
      changeRepositorySection.mock.calls[1].arguments[1],
      RepositorySectionTab.Submodules
    )
  })

  it('returns to Changes when the last submodule is removed', async () => {
    const { props, changeRepositorySection } = createProps(async () => [
      new SubmoduleEntry('1234567', 'vendor/library', ''),
    ])
    const ref = React.createRef<InstanceType<typeof RepositoryView>>()
    const view = render(<RepositoryView {...props} ref={ref} />)
    await waitFor(() =>
      assert.equal(changeRepositorySection.mock.callCount(), 1)
    )
    view.rerender(
      <RepositoryView
        {...props}
        ref={ref}
        state={{
          ...props.state,
          selectedSection: RepositorySectionTab.Submodules,
        }}
      />
    )

    ref.current?.updateSubmodules(props.repository, [])

    await waitFor(() =>
      assert.equal(changeRepositorySection.mock.callCount(), 2)
    )
    assert.equal(
      changeRepositorySection.mock.calls[1].arguments[1],
      RepositorySectionTab.Changes
    )
    assert.equal(screen.queryByRole('tab', { name: 'Submodules' }), null)
  })
})
