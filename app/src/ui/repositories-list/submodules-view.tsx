import * as React from 'react'
import { Repository } from '../../models/repository'
import { SubmoduleEntry } from '../../models/submodule'
import { PopupType } from '../../models/popup'
import { Dispatcher } from '../dispatcher'
import { Button } from '../lib/button'

interface ISubmodulesViewProps {
  readonly repository: Repository
  readonly dispatcher: Dispatcher
  readonly submodules: ReadonlyArray<SubmoduleEntry> | null
  readonly loading: boolean
  readonly error: string | null
  readonly onRefresh: () => void
}

function submoduleStatus(entry: SubmoduleEntry): string {
  switch (entry.status) {
    case '-':
      return 'Not initialized'
    case '+':
      return 'Checked out at a different commit'
    case 'U':
      return 'Merge conflict'
    case ' ':
      return 'Up to date'
  }
}

function submoduleStatusText(entry: SubmoduleEntry, loading: boolean): string {
  if (loading) {
    return 'Checking status…'
  }

  const status = submoduleStatus(entry)

  return entry.sha.length > 0 ? `${status} · ${entry.sha.slice(0, 7)}` : status
}

/** Direct submodules of the selected repository. */
export function SubmodulesView(props: ISubmodulesViewProps) {
  const { dispatcher, repository } = props
  const onOpen = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const path = event.currentTarget.dataset.submodulePath
      if (path !== undefined) {
        void dispatcher
          .openSubmoduleRepository(repository, path)
          .catch(error => dispatcher.postError(error))
      }
    },
    [dispatcher, repository]
  )
  const onAdd = React.useCallback(() => {
    dispatcher.showPopup({
      type: PopupType.ManageSubmodules,
      repository,
      initialMode: { kind: 'add' },
    })
  }, [dispatcher, repository])
  const onRemove = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const path = event.currentTarget.dataset.submodulePath
      if (path !== undefined) {
        dispatcher.showPopup({
          type: PopupType.ManageSubmodules,
          repository,
          initialMode: { kind: 'remove', path },
        })
      }
    },
    [dispatcher, repository]
  )

  return (
    <div className="submodules-view">
      <div className="submodules-view-header">
        <div>
          <h2>Submodules</h2>
          <p>Direct submodules in {props.repository.name}</p>
        </div>
        <div className="submodules-view-actions">
          <Button onClick={onAdd}>Add submodule</Button>
          <Button
            onClick={props.onRefresh}
            disabled={props.loading}
            size="small"
          >
            Refresh
          </Button>
        </div>
      </div>
      {props.error !== null && (
        <div role="alert" className="submodules-view-error">
          {props.error}
        </div>
      )}
      {props.loading && (
        <p className="submodules-view-loading">
          {props.submodules === null
            ? 'Loading submodules…'
            : 'Checking submodule status…'}
        </p>
      )}
      {!props.loading &&
        props.submodules !== null &&
        props.submodules.length === 0 && (
          <p>This repository has no submodules.</p>
        )}
      {props.submodules !== null && props.submodules.length > 0 && (
        <div className="submodules-view-list">
          {props.submodules.map(entry => (
            <div className="submodules-view-row" key={entry.path}>
              <button
                type="button"
                className="submodule-open"
                data-submodule-path={entry.path}
                aria-label={`Open submodule ${entry.path}`}
                disabled={!entry.isInitialized || props.loading}
                onClick={onOpen}
              >
                <div className="submodules-view-details">
                  <strong>{entry.path.split('/').pop()}</strong>
                  <span>{entry.path}</span>
                  <span>{submoduleStatusText(entry, props.loading)}</span>
                </div>
              </button>
              <button
                type="button"
                className="button-component small-button"
                aria-label={`Remove submodule ${entry.path}`}
                data-submodule-path={entry.path}
                disabled={props.loading}
                onClick={onRemove}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
