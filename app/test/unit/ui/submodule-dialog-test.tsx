import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import * as React from 'react'
import { ipcRenderer } from 'electron'
import { Repository } from '../../../src/models/repository'
import { SubmoduleEntry } from '../../../src/models/submodule'
import { SubmoduleDialogInitialMode } from '../../../src/models/popup'
import type { Dispatcher } from '../../../src/ui/dispatcher'
import { DialogStackContext } from '../../../src/ui/dialog/dialog'
import { SubmoduleDialog } from '../../../src/ui/repositories-list/submodule-dialog'
import { generateRepositoryListContextMenu } from '../../../src/ui/repositories-list/repository-list-item-context-menu'
import { fireEvent, render, screen, waitFor } from '../../helpers/ui/render'

const repository = new Repository('C:\\repositories\\project', 1, null, false)
const originalSend = ipcRenderer.send
const showModalDescriptor = Object.getOwnPropertyDescriptor(
  HTMLDialogElement.prototype,
  'showModal'
)
const closeDescriptor = Object.getOwnPropertyDescriptor(
  HTMLDialogElement.prototype,
  'close'
)

beforeEach(() => {
  ipcRenderer.send = () => {}
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})

afterEach(() => {
  ipcRenderer.send = originalSend
  for (const [name, descriptor] of [
    ['showModal', showModalDescriptor],
    ['close', closeDescriptor],
  ] as const) {
    if (descriptor === undefined) {
      Reflect.deleteProperty(HTMLDialogElement.prototype, name)
    } else {
      Object.defineProperty(HTMLDialogElement.prototype, name, descriptor)
    }
  }
})

function renderDialog(
  dispatcher: Dispatcher,
  onSubmodulesLoaded: (
    repository: Repository,
    submodules: ReadonlyArray<SubmoduleEntry>
  ) => void = () => {},
  initialMode?: SubmoduleDialogInitialMode
) {
  const onDismissed = mock.fn()
  render(
    <DialogStackContext.Provider value={{ isTopMost: true }}>
      <SubmoduleDialog
        repository={repository}
        dispatcher={dispatcher}
        onDismissed={onDismissed}
        initialMode={initialMode}
        onSubmodulesLoaded={onSubmodulesLoaded}
      />
    </DialogStackContext.Provider>
  )
  return onDismissed
}

describe('submodule management', () => {
  it('opens management for the repository chosen from the context menu', () => {
    const manage = mock.fn()
    const items = generateRepositoryListContextMenu({
      repository,
      shellLabel: undefined,
      externalEditorLabel: undefined,
      askForConfirmationOnRemoveRepository: false,
      onViewOnGitHub: () => {},
      onOpenInShell: () => {},
      onShowRepository: () => {},
      onOpenInExternalEditor: () => {},
      onRemoveRepository: () => {},
      onChangeRepositoryAlias: () => {},
      onRemoveRepositoryAlias: () => {},
      onManageSubmodules: manage,
    })
    const item = items.find(
      entry =>
        entry.label ===
        (__DARWIN__ ? 'Manage Submodules…' : 'Manage submodules…')
    )
    assert.ok(item)
    item.action?.()
    assert.strictEqual(manage.mock.calls[0].arguments[0], repository)
  })

  it('shows direct submodule names and opens the selected repository', async () => {
    const listSubmodules = mock.fn(async () => [
      new SubmoduleEntry('root', 'vendor/library', ''),
      new SubmoduleEntry('empty', 'vendor/not-initialized', '', '-'),
    ])
    const openSubmoduleRepository = mock.fn(async () => null)
    const dispatcher = {
      listSubmodules,
      openSubmoduleRepository,
    } as unknown as Dispatcher
    const dismissed = renderDialog(dispatcher)

    await screen.findByText('library')
    assert.ok(screen.getByText('Not initialized'))
    assert.ok(
      screen.getByRole('button', { name: 'Remove submodule vendor/library' })
    )
    assert.equal(
      screen
        .getByRole('button', { name: 'Open submodule vendor/not-initialized' })
        .hasAttribute('disabled'),
      true
    )
    assert.equal(listSubmodules.mock.callCount(), 1)
    fireEvent.click(
      screen.getByRole('button', { name: 'Open submodule vendor/library' })
    )
    await waitFor(() =>
      assert.equal(openSubmoduleRepository.mock.callCount(), 1)
    )
    assert.deepEqual(openSubmoduleRepository.mock.calls[0].arguments, [
      repository,
      'vendor/library',
    ])
    assert.equal(dismissed.mock.callCount(), 1)
  })

  it('adds a submodule and refreshes the management list', async () => {
    const added = new SubmoduleEntry('new', 'vendor/new', '')
    const listSubmodules = mock.fn(
      async () => [] as ReadonlyArray<SubmoduleEntry>
    )
    listSubmodules.mock.mockImplementationOnce(async () => [added], 1)
    const addSubmodule = mock.fn(async () => {})
    const onSubmodulesLoaded = mock.fn()
    renderDialog(
      { listSubmodules, addSubmodule } as unknown as Dispatcher,
      onSubmodulesLoaded
    )

    await screen.findByText('This repository has no submodules.')
    fireEvent.click(screen.getByRole('button', { name: 'Add submodule' }))
    fireEvent.change(screen.getByLabelText('Repository URL'), {
      target: { value: 'https://example.com/new.git' },
    })
    fireEvent.change(screen.getByLabelText('Path'), {
      target: { value: 'vendor/new' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add submodule' }))

    await screen.findByRole('button', { name: 'Open submodule vendor/new' })
    assert.deepEqual(addSubmodule.mock.calls[0].arguments, [
      repository,
      'https://example.com/new.git',
      'vendor/new',
    ])
    assert.equal(listSubmodules.mock.callCount(), 2)
    assert.deepEqual(onSubmodulesLoaded.mock.calls[1].arguments, [
      repository,
      [added],
    ])
  })

  it('requires confirmation before removing a submodule', async () => {
    const listSubmodules = mock.fn(async () => [
      new SubmoduleEntry('root', 'vendor/library', ''),
    ])
    const removeSubmodule = mock.fn(async () => {})
    renderDialog({ listSubmodules, removeSubmodule } as unknown as Dispatcher)

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Remove submodule vendor/library',
      })
    )
    assert.equal(removeSubmodule.mock.callCount(), 0)
    assert.ok(screen.getByText(/stage the submodule removal/))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => assert.equal(removeSubmodule.mock.callCount(), 1))
    assert.deepEqual(removeSubmodule.mock.calls[0].arguments, [
      repository,
      'vendor/library',
    ])
  })

  it('shows a loading error and allows retry', async () => {
    const listSubmodules = mock.fn(
      async () => [] as ReadonlyArray<SubmoduleEntry>
    )
    listSubmodules.mock.mockImplementationOnce(async () => {
      throw new Error('read failed')
    })
    renderDialog({ listSubmodules } as unknown as Dispatcher)

    await screen.findByText(/Could not load submodules:.*read failed/)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByText('This repository has no submodules.')
    assert.equal(listSubmodules.mock.callCount(), 2)
  })

  it('keeps the form open when adding fails', async () => {
    const listSubmodules = mock.fn(
      async () => [] as ReadonlyArray<SubmoduleEntry>
    )
    const addSubmodule = mock.fn(async () => {
      throw new Error('clone failed')
    })
    renderDialog({ listSubmodules, addSubmodule } as unknown as Dispatcher)

    await screen.findByText('This repository has no submodules.')
    fireEvent.click(screen.getByRole('button', { name: 'Add submodule' }))
    fireEvent.change(screen.getByLabelText('Repository URL'), {
      target: { value: 'https://example.com/new.git' },
    })
    fireEvent.change(screen.getByLabelText('Path'), {
      target: { value: 'vendor/new' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add submodule' }))

    await screen.findByText(/clone failed/)
    assert.ok(screen.getByLabelText('Repository URL'))
    assert.equal(listSubmodules.mock.callCount(), 1)
  })

  it('opens the add form directly', async () => {
    const listSubmodules = mock.fn(
      async () => [] as ReadonlyArray<SubmoduleEntry>
    )
    renderDialog({ listSubmodules } as unknown as Dispatcher, undefined, {
      kind: 'add',
    })

    assert.ok(await screen.findByLabelText('Repository URL'))
    assert.ok(screen.getByLabelText('Path'))
  })

  it('dismisses the directly opened add form without showing management', async () => {
    const listSubmodules = mock.fn(
      async () => [] as ReadonlyArray<SubmoduleEntry>
    )
    const dismissed = renderDialog(
      { listSubmodules } as unknown as Dispatcher,
      undefined,
      { kind: 'add' }
    )

    await screen.findByLabelText('Repository URL')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    assert.equal(dismissed.mock.callCount(), 1)
    assert.equal(screen.queryByText('Manage submodules'), null)
  })

  it('dismisses directly opened removal with the dialog close control', async () => {
    const listSubmodules = mock.fn(async () => [
      new SubmoduleEntry('root', 'vendor/library', ''),
    ])
    const dismissed = renderDialog(
      { listSubmodules } as unknown as Dispatcher,
      undefined,
      { kind: 'remove', path: 'vendor/library' }
    )

    await screen.findByText('vendor/library')
    await waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Close' }))
      assert.equal(dismissed.mock.callCount(), 1)
    })
    assert.equal(screen.queryByText('Manage submodules'), null)
  })

  it('returns to management when the add form was opened from management', async () => {
    const listSubmodules = mock.fn(
      async () => [] as ReadonlyArray<SubmoduleEntry>
    )
    const dismissed = renderDialog({ listSubmodules } as unknown as Dispatcher)

    await screen.findByText('This repository has no submodules.')
    fireEvent.click(screen.getByRole('button', { name: 'Add submodule' }))
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    assert.equal(dismissed.mock.callCount(), 0)
    assert.ok(screen.getByText('Manage submodules'))
  })

  it('opens the remove confirmation directly', async () => {
    const listSubmodules = mock.fn(async () => [
      new SubmoduleEntry('root', 'vendor/library', ''),
    ])
    const removeSubmodule = mock.fn(async () => {})
    renderDialog(
      { listSubmodules, removeSubmodule } as unknown as Dispatcher,
      undefined,
      { kind: 'remove', path: 'vendor/library' }
    )

    await screen.findByText('vendor/library')
    assert.ok(screen.getByText(/stage the submodule removal/))
    const removeButton = screen.getByRole('button', { name: 'Remove' })
    assert.equal(removeButton.hasAttribute('disabled'), false)
    fireEvent.click(removeButton)
    await waitFor(() => assert.equal(removeSubmodule.mock.callCount(), 1))
    assert.deepEqual(removeSubmodule.mock.calls[0].arguments, [
      repository,
      'vendor/library',
    ])
  })
})
