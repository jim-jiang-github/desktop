import assert from 'node:assert/strict'
import { describe, it, mock } from 'node:test'
import * as React from 'react'
import { Repository } from '../../../src/models/repository'
import { SubmoduleEntry } from '../../../src/models/submodule'
import type { Dispatcher } from '../../../src/ui/dispatcher'
import { SubmodulesView } from '../../../src/ui/repositories-list/submodules-view'
import { fireEvent, render, screen } from '../../helpers/ui/render'

describe('SubmodulesView', () => {
  const repository = new Repository('C:\\repo', 1, null, false)

  it('shows direct submodule details and opens initialized repositories', () => {
    const openSubmoduleRepository = mock.fn(
      async (_repository: Repository, _path: string) => null
    )
    const showPopup = mock.fn()
    const dispatcher = {
      openSubmoduleRepository,
      showPopup,
    } as unknown as Dispatcher
    render(
      <SubmodulesView
        repository={repository}
        dispatcher={dispatcher}
        submodules={[
          new SubmoduleEntry('1234567890', 'vendor/library', ''),
          new SubmoduleEntry('abcdef1234', 'vendor/missing', '', '-'),
        ]}
        loading={false}
        error={null}
        onRefresh={() => {}}
      />
    )

    assert.ok(screen.getByText('vendor/library'))
    assert.ok(screen.getByText('Up to date · 1234567'))
    assert.ok(screen.getByText('Not initialized · abcdef1'))
    const missingSubmoduleButton = screen.getByRole('button', {
      name: 'Open submodule vendor/missing',
    })
    assert.ok(missingSubmoduleButton instanceof HTMLButtonElement)
    assert.equal(missingSubmoduleButton.disabled, true)
    fireEvent.click(
      screen.getByRole('button', { name: 'Open submodule vendor/library' })
    )
    assert.deepEqual(openSubmoduleRepository.mock.calls[0].arguments, [
      repository,
      'vendor/library',
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Add submodule' }))
    assert.deepEqual(showPopup.mock.calls[0].arguments[0], {
      type: 'ManageSubmodules',
      repository,
      initialMode: { kind: 'add' },
    })
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Remove submodule vendor/library',
      })
    )
    assert.deepEqual(showPopup.mock.calls[1].arguments[0], {
      type: 'ManageSubmodules',
      repository,
      initialMode: { kind: 'remove', path: 'vendor/library' },
    })
  })

  it('shows load failures and allows retrying', () => {
    const onRefresh = mock.fn()
    render(
      <SubmodulesView
        repository={repository}
        dispatcher={{} as Dispatcher}
        submodules={null}
        loading={false}
        error="Could not load submodules"
        onRefresh={onRefresh}
      />
    )
    assert.equal(
      screen.getByRole('alert').textContent,
      'Could not load submodules'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    assert.equal(onRefresh.mock.callCount(), 1)
  })
})
