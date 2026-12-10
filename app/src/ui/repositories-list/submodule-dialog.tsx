import * as React from 'react'
import { Repository } from '../../models/repository'
import { SubmoduleEntry } from '../../models/submodule'
import { SubmoduleDialogInitialMode } from '../../models/popup'
import { Dispatcher } from '../dispatcher'
import { Dialog, DialogContent, DialogError, DialogFooter } from '../dialog'
import { OkCancelButtonGroup } from '../dialog/ok-cancel-button-group'
import { Button } from '../lib/button'
import { Row } from '../lib/row'
import { TextBox } from '../lib/text-box'

interface ISubmoduleDialogProps {
  readonly repository: Repository
  readonly dispatcher: Dispatcher
  readonly onDismissed: () => void
  readonly initialMode?: SubmoduleDialogInitialMode
  readonly onSubmodulesLoaded: (
    repository: Repository,
    submodules: ReadonlyArray<SubmoduleEntry>
  ) => void
}

type SubmoduleDialogMode =
  | { readonly kind: 'list' }
  | SubmoduleDialogInitialMode

interface ISubmoduleDialogState {
  readonly mode: SubmoduleDialogMode
  readonly submodules: ReadonlyArray<SubmoduleEntry> | null
  readonly loading: boolean
  readonly working: boolean
  readonly url: string
  readonly path: string
  readonly error: string | null
}

/** Manage the submodules belonging to a repository. */
export class SubmoduleDialog extends React.Component<
  ISubmoduleDialogProps,
  ISubmoduleDialogState
> {
  private mounted = false

  public constructor(props: ISubmoduleDialogProps) {
    super(props)
    this.state = {
      mode: props.initialMode ?? { kind: 'list' },
      submodules: null,
      loading: true,
      working: false,
      url: '',
      path: '',
      error: null,
    }
  }

  public componentDidMount() {
    this.mounted = true
    void this.loadSubmodules()
  }

  public componentWillUnmount() {
    this.mounted = false
  }

  public render() {
    const { mode, working, error, loading, submodules } = this.state
    const removeTargetExists =
      mode.kind === 'remove' &&
      submodules?.some(entry => entry.path === mode.path) === true
    const title =
      mode.kind === 'list'
        ? 'Manage submodules'
        : mode.kind === 'add'
        ? 'Add submodule'
        : 'Remove submodule'

    return (
      <Dialog
        id="manage-submodules"
        title={title}
        onSubmit={this.onSubmit}
        onDismissed={this.onDismissed}
        disabled={working}
        dismissDisabled={working}
        loading={working}
      >
        {error !== null && <DialogError>{error}</DialogError>}
        <DialogContent>
          {mode.kind === 'list' ? (
            this.renderList()
          ) : mode.kind === 'add' ? (
            this.renderAdd()
          ) : (
            <p>
              Remove <strong>{mode.path}</strong> from this repository? Git will
              remove its working copy and stage the submodule removal. Commit or
              stash any changes inside it first.
            </p>
          )}
        </DialogContent>
        <DialogFooter>
          {mode.kind === 'list' ? (
            <div className="button-group">
              <Button onClick={this.onAdd} disabled={this.state.loading}>
                Add submodule
              </Button>
              <Button onClick={this.props.onDismissed}>Close</Button>
            </div>
          ) : (
            <OkCancelButtonGroup
              okButtonText={mode.kind === 'add' ? 'Add submodule' : 'Remove'}
              cancelButtonText={
                this.props.initialMode === undefined ? 'Back' : 'Cancel'
              }
              onCancelButtonClick={this.onBackClick}
              okButtonDisabled={
                working ||
                (mode.kind === 'remove' && (loading || !removeTargetExists)) ||
                (mode.kind === 'add' &&
                  (this.state.url.trim().length === 0 ||
                    this.state.path.trim().length === 0))
              }
              destructive={mode.kind === 'remove'}
            />
          )}
        </DialogFooter>
      </Dialog>
    )
  }

  private renderList() {
    const { loading, submodules, error } = this.state
    if (loading) {
      return <p>Loading submodules…</p>
    }
    if (submodules === null) {
      return (
        <Button onClick={this.loadSubmodules} disabled={error === null}>
          Retry
        </Button>
      )
    }
    if (submodules.length === 0) {
      return <p>This repository has no submodules.</p>
    }

    return (
      <>
        <p>Submodules in {this.props.repository.name}:</p>
        <div className="submodule-management-list">
          {submodules.map(entry => (
            <div className="submodule-management-row" key={entry.path}>
              <div className="submodule-management-name">
                <button
                  type="button"
                  className="submodule-open"
                  aria-label={`Open submodule ${entry.path}`}
                  disabled={!entry.isInitialized}
                  onClick={this.onOpen}
                  data-submodule-path={entry.path}
                >
                  {entry.path.split('/').pop()}
                </button>
                {!entry.isInitialized && <small>Not initialized</small>}
              </div>
              <button
                type="button"
                className="button-component small-button"
                aria-label={`Remove submodule ${entry.path}`}
                onClick={this.onRemove}
                data-submodule-path={entry.path}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      </>
    )
  }

  private renderAdd() {
    return (
      <>
        <Row>
          <TextBox
            label="Repository URL"
            placeholder="https://github.com/owner/repository.git"
            value={this.state.url}
            onValueChanged={this.onURLChanged}
            disabled={this.state.working}
            autoFocus={true}
          />
        </Row>
        <Row>
          <TextBox
            label="Path"
            placeholder="path/to/submodule"
            value={this.state.path}
            onValueChanged={this.onPathChanged}
            disabled={this.state.working}
          />
        </Row>
        <p>Adding a submodule stages its configuration and path.</p>
      </>
    )
  }

  private loadSubmodules = async () => {
    this.setState({ loading: true, error: null })
    try {
      const submodules = await this.props.dispatcher.listSubmodules(
        this.props.repository
      )
      if (this.mounted) {
        this.props.onSubmodulesLoaded(this.props.repository, submodules)
        this.setState({ submodules, loading: false })
      }
    } catch (error) {
      log.error('Failed to load repository submodules', error)
      if (this.mounted) {
        this.setState({
          submodules: null,
          loading: false,
          error: `Could not load submodules: ${error}`,
        })
      }
    }
  }

  private onAdd = () => {
    this.setState({ mode: { kind: 'add' }, url: '', path: '', error: null })
  }

  private onRemove = (event: React.MouseEvent<HTMLButtonElement>) => {
    const path = event.currentTarget.dataset.submodulePath
    if (path !== undefined) {
      this.setState({ mode: { kind: 'remove', path }, error: null })
    }
  }

  private onOpen = (event: React.MouseEvent<HTMLButtonElement>) => {
    const path = event.currentTarget.dataset.submodulePath
    if (path !== undefined) {
      this.props.onDismissed()
      void this.props.dispatcher
        .openSubmoduleRepository(this.props.repository, path)
        .catch(error => this.props.dispatcher.postError(error))
    }
  }

  private onDismissed = () => {
    if (
      this.state.mode.kind === 'list' ||
      this.props.initialMode !== undefined
    ) {
      this.props.onDismissed()
    } else {
      this.setState({ mode: { kind: 'list' }, error: null })
    }
  }

  private onBackClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    this.onDismissed()
  }

  private onURLChanged = (url: string) => {
    this.setState({ url, error: null })
  }

  private onPathChanged = (path: string) => {
    this.setState({ path, error: null })
  }

  private onSubmit = async () => {
    const { mode, url, path } = this.state
    if (mode.kind === 'list' || this.state.working) {
      return
    }

    this.setState({ working: true, error: null })
    try {
      if (mode.kind === 'add') {
        await this.props.dispatcher.addSubmodule(
          this.props.repository,
          url,
          path
        )
      } else {
        await this.props.dispatcher.removeSubmodule(
          this.props.repository,
          mode.path
        )
      }
    } catch (error) {
      log.error('Failed to update repository submodules', error)
      if (this.mounted) {
        this.setState({ working: false, error: `${error}` })
      }
      return
    }

    if (this.mounted) {
      this.setState({ mode: { kind: 'list' }, working: false })
      await this.loadSubmodules()
    }
  }
}
