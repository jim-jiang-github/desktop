import * as React from 'react'

import { Commit, CommitOneLine, ICommitContext } from '../../models/commit'
import {
  HistoryTabMode,
  ICompareState,
  ICompareBranch,
  ComparisonMode,
  IDisplayHistory,
} from '../../lib/app-state'
import { CommitList } from './commit-list'
import { BranchComparisonGraph } from './branch-comparison-graph'
import { Repository } from '../../models/repository'
import { Branch } from '../../models/branch'
import { defaultErrorHandler, Dispatcher } from '../dispatcher'
import { ThrottledScheduler } from '../lib/throttled-scheduler'
import { BranchList } from '../branches'
import { TextBox } from '../lib/text-box'
import { IBranchListItem } from '../branches/group-branches'
import { TabBar } from '../tab-bar'
import { CompareBranchListItem } from './compare-branch-list-item'
import { FancyTextBox } from '../lib/fancy-text-box'
import * as octicons from '../octicons/octicons.generated'
import { SelectionSource } from '../lib/filter-list'
import { IMatches } from '../../lib/fuzzy-find'
import { Ref } from '../lib/ref'
import { MergeCallToActionWithConflicts } from './merge-call-to-action-with-conflicts'
import { AheadBehindStore } from '../../lib/stores/ahead-behind-store'
import { DragType } from '../../models/drag-drop'
import { PopupType } from '../../models/popup'
import { getUniqueCoauthorsAsAuthors } from '../../lib/unique-coauthors-as-authors'
import { GitResetMode } from '../../lib/git/reset'
import { getSquashedCommitDescription } from '../../lib/squash/squashed-commit-description'
import { doMergeCommitsExistAfterCommit } from '../../lib/git'
import { KeyboardInsertionData } from '../lib/list'
import { Account } from '../../models/account'
import { Emoji } from '../../lib/emoji'
import { formatNumber } from '../../lib/format-number'
import { Button } from '../lib/button'
import { Octicon } from '../octicons'
import { matchesCommitSearch } from '../../lib/git/log'
import { getTagPushStatuses } from '../../lib/git/tag'
import { IRemote } from '../../models/remote'

interface ICompareSidebarProps {
  readonly repository: Repository
  readonly isLocalRepository: boolean
  readonly compareState: ICompareState
  readonly emoji: Map<string, Emoji>
  readonly commitLookup: Map<string, Commit>
  readonly localCommitSHAs: ReadonlyArray<string>
  readonly askForConfirmationOnCheckoutCommit: boolean
  readonly dispatcher: Dispatcher
  readonly currentBranch: Branch | null
  readonly selectedCommitShas: ReadonlyArray<string>
  readonly onRevertCommit: (commit: Commit) => void
  readonly onAmendCommit: (commit: Commit, isLocalCommit: boolean) => void
  readonly onViewCommitOnGitHub: (sha: string) => void
  readonly onCompareListScrolled: (scrollTop: number) => void
  readonly onCherryPick: (
    repository: Repository,
    commits: ReadonlyArray<CommitOneLine>
  ) => void
  readonly compareListScrollTop?: number
  readonly localTags: Map<string, string> | null
  readonly tagsToPush: ReadonlyArray<string> | null
  readonly remote: IRemote | null
  readonly isPushPullFetchInProgress: boolean
  readonly lastFetched: Date | null
  readonly aheadBehindStore: AheadBehindStore
  readonly isMultiCommitOperationInProgress?: boolean
  readonly shasToHighlight: ReadonlyArray<string>
  readonly accounts: ReadonlyArray<Account>
  readonly preferAbsoluteDates: boolean
}
interface ICompareSidebarState {
  readonly tagPushStatuses: ReadonlyMap<
    string,
    'pushed' | 'unpushed' | 'different'
  > | null
  /**
   * This branch should only be used when tracking interactions that the user is performing.
   *
   * For all other cases, use the prop
   */
  readonly focusedBranch: Branch | null

  /** Data to be reordered via keyboard */
  readonly keyboardReorderData?: KeyboardInsertionData
}

/** If we're within this many rows from the bottom, load the next history batch. */
const CloseToBottomThreshold = 10

export class CompareSidebar extends React.Component<
  ICompareSidebarProps,
  ICompareSidebarState
> {
  private textbox: TextBox | null = null
  private readonly loadChangedFilesScheduler = new ThrottledScheduler(200)
  private branchList: BranchList | null = null
  private commitListRef = React.createRef<CommitList>()
  private comparisonGraphRef = React.createRef<HTMLElement>()
  private loadingMoreCommitsPromise: Promise<void> | null = null
  private resultCount = 0
  private tagStatusRequest = 0
  private mounted = false

  public constructor(props: ICompareSidebarProps) {
    super(props)

    this.state = { focusedBranch: null, tagPushStatuses: null }
  }

  public componentDidMount() {
    this.mounted = true
    void this.refreshTagPushStatuses()
  }

  public componentWillReceiveProps(nextProps: ICompareSidebarProps) {
    const newFormState = nextProps.compareState.formState
    const oldFormState = this.props.compareState.formState

    if (
      newFormState.kind !== oldFormState.kind &&
      newFormState.kind === HistoryTabMode.History
    ) {
      this.setState({
        focusedBranch: null,
      })
      return
    }

    if (
      newFormState.kind !== HistoryTabMode.History &&
      oldFormState.kind !== HistoryTabMode.History
    ) {
      const oldBranch = oldFormState.comparisonBranch
      const newBranch = newFormState.comparisonBranch

      if (oldBranch.name !== newBranch.name) {
        // ensure the focused branch is in sync with the chosen branch
        this.setState({
          focusedBranch: newBranch,
        })
      }
    }
  }

  public componentDidUpdate(prevProps: ICompareSidebarProps) {
    if (
      this.props.repository.path !== prevProps.repository.path ||
      this.props.remote?.name !== prevProps.remote?.name ||
      this.props.remote?.url !== prevProps.remote?.url ||
      this.props.currentBranch?.upstreamRemoteName !==
        prevProps.currentBranch?.upstreamRemoteName ||
      this.props.lastFetched?.getTime() !== prevProps.lastFetched?.getTime() ||
      (prevProps.isPushPullFetchInProgress &&
        !this.props.isPushPullFetchInProgress) ||
      JSON.stringify([...(this.props.localTags?.entries() ?? [])]) !==
        JSON.stringify([...(prevProps.localTags?.entries() ?? [])])
    ) {
      void this.refreshTagPushStatuses()
    }

    const { showBranchList } = this.props.compareState

    if (showBranchList === prevProps.compareState.showBranchList) {
      return
    }

    if (this.textbox !== null) {
      if (showBranchList) {
        this.textbox.focus()
      } else if (!showBranchList) {
        this.textbox.blur()
      }
    }
  }

  public focusHistory() {
    if (this.commitListRef.current !== null) {
      this.commitListRef.current.focus()
    } else {
      const graph = this.comparisonGraphRef.current
      const node =
        graph?.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ??
        graph?.querySelector('button')
      node?.focus()
    }
  }

  public componentWillMount() {
    this.props.dispatcher.initializeCompare(this.props.repository)
  }

  public componentWillUnmount() {
    this.mounted = false
    this.tagStatusRequest++
    this.textbox = null

    // by hiding the branch list here when the component is torn down
    // we ensure any ahead/behind computation work is discarded
    this.props.dispatcher.updateCompareForm(this.props.repository, {
      showBranchList: false,
    })
  }

  private async refreshTagPushStatuses() {
    const request = ++this.tagStatusRequest
    const { remote, currentBranch, repository, localTags } = this.props
    this.setState({ tagPushStatuses: null })
    if (remote === null || localTags === null || localTags.size === 0) {
      return
    }
    const remoteName = currentBranch?.upstreamRemoteName || remote.name
    try {
      const statuses = await getTagPushStatuses(repository, remoteName)
      if (this.mounted && request === this.tagStatusRequest) {
        this.setState({ tagPushStatuses: statuses })
      }
    } catch (error) {
      log.error('Could not determine tag push status', error)
    }
  }

  public render() {
    const { branches, filterText, showBranchList } = this.props.compareState
    const formState = this.props.compareState.formState
    const isComparisonGraph =
      formState.kind === HistoryTabMode.Compare &&
      formState.comparisonMode === ComparisonMode.Graph
    const graphIsVisible =
      this.props.compareState.showCommitGraph || isComparisonGraph
    const placeholderText = getPlaceholderText(this.props.compareState)

    return (
      <div id="compare-view" role="tabpanel" aria-labelledby="history-tab">
        <div className="compare-form">
          <FancyTextBox
            ariaLabel="Branch filter"
            symbol={octicons.gitBranch}
            displayClearButton={true}
            placeholder={placeholderText}
            onFocus={this.onTextBoxFocused}
            value={filterText}
            disabled={!branches.some(b => !b.isDesktopForkRemoteBranch)}
            onRef={this.onTextBoxRef}
            onValueChanged={this.onBranchFilterTextChanged}
            onKeyDown={this.onBranchFilterKeyDown}
            onSearchCleared={this.handleEscape}
          />
        </div>

        <div className="history-author-filter">
          {!isComparisonGraph && (
            <Button
              className="history-graph-toggle"
              size="small"
              onClick={this.onGraphToggled}
              ariaLabel={
                this.props.compareState.showCommitGraph
                  ? 'Hide commit graph'
                  : 'Show commit graph'
              }
              tooltip={
                this.props.compareState.showCommitGraph
                  ? 'Hide commit graph'
                  : 'Show commit graph'
              }
              ariaPressed={this.props.compareState.showCommitGraph}
              disabled={this.props.isMultiCommitOperationInProgress === true}
            >
              <Octicon symbol={octicons.gitBranch} />
            </Button>
          )}
          <TextBox
            ariaLabel="Search commits by author, title, or description"
            placeholder="Search author, title, or description"
            prefixedIcon={octicons.person}
            type="search"
            value={this.props.compareState.historySearchText}
            onValueChanged={this.onHistorySearchChanged}
            onSearchCleared={this.onHistorySearchCleared}
            onKeyDown={this.onHistorySearchKeyDown}
            disabled={this.props.isMultiCommitOperationInProgress === true}
          />
          {this.props.compareState.historySearchText.trim().length > 0 &&
            this.renderSearchNavigation()}
        </div>

        {graphIsVisible &&
          this.props.compareState.historySearchText.trim().length > 0 && (
            <div className="history-graph-search-note" role="status">
              Matches are highlighted. Other commits remain visible to preserve
              connections.
            </div>
          )}
        {showBranchList ? this.renderFilterList() : this.renderCommits()}
      </div>
    )
  }

  private onBranchesListRef = (branchList: BranchList | null) => {
    this.branchList = branchList
  }

  private renderCommits() {
    const formState = this.props.compareState.formState
    return (
      <div className="compare-commit-list">
        {formState.kind === HistoryTabMode.History
          ? this.renderCommitList()
          : this.renderTabBar(formState)}
      </div>
    )
  }

  private filterListResultsChanged = (resultCount: number) => {
    this.resultCount = resultCount
  }

  private viewHistoryForBranch = () => {
    this.props.dispatcher.executeCompare(this.props.repository, {
      kind: HistoryTabMode.History,
    })

    this.props.dispatcher.updateCompareForm(this.props.repository, {
      showBranchList: false,
    })
  }

  private renderCommitList() {
    const { formState, commitSHAs, historySearchText, showCommitGraph } =
      this.props.compareState
    const isHistorySearchActive = historySearchText.trim().length > 0
    const disablePositionActions = isHistorySearchActive || showCommitGraph

    let emptyListMessage: string | JSX.Element
    if (isHistorySearchActive) {
      emptyListMessage = 'No commits match this search'
    } else if (formState.kind === HistoryTabMode.History) {
      emptyListMessage = 'No history'
    } else {
      const currentlyComparedBranchName = formState.comparisonBranch.name

      emptyListMessage =
        formState.comparisonMode === ComparisonMode.Ahead ? (
          <p>
            The compared branch (<Ref>{currentlyComparedBranchName}</Ref>) is up
            to date with your branch
          </p>
        ) : (
          <p>
            Your branch is up to date with the compared branch (
            <Ref>{currentlyComparedBranchName}</Ref>)
          </p>
        )
    }

    return (
      <CommitList
        ref={this.commitListRef}
        gitHubRepository={this.props.repository.gitHubRepository}
        isLocalRepository={this.props.isLocalRepository}
        commitLookup={this.props.commitLookup}
        commitSHAs={commitSHAs}
        selectedSHAs={this.props.selectedCommitShas}
        shasToHighlight={this.props.shasToHighlight}
        localCommitSHAs={this.props.localCommitSHAs}
        canResetToCommits={formState.kind === HistoryTabMode.History}
        canUndoCommits={
          formState.kind === HistoryTabMode.History && !isHistorySearchActive
        }
        canAmendCommits={
          formState.kind === HistoryTabMode.History && !isHistorySearchActive
        }
        emoji={this.props.emoji}
        reorderingEnabled={
          formState.kind === HistoryTabMode.History && !disablePositionActions
        }
        onViewCommitOnGitHub={this.props.onViewCommitOnGitHub}
        onUndoCommit={this.onUndoCommit}
        onResetToCommit={this.onResetToCommit}
        onRevertCommit={
          ableToRevertCommit(this.props.compareState.formState)
            ? this.props.onRevertCommit
            : undefined
        }
        onAmendCommit={this.props.onAmendCommit}
        onCommitsSelected={this.onCommitsSelected}
        onScroll={this.onScroll}
        onCreateBranch={this.onCreateBranch}
        onCheckoutCommit={this.onCheckoutCommit}
        onCreateTag={this.onCreateTag}
        onPushTag={
          this.props.currentBranch === null ? undefined : this.onPushTag
        }
        onDeleteTag={this.onDeleteTag}
        onCherryPick={this.onCherryPick}
        onDropCommitInsertion={this.onDropCommitInsertion}
        onKeyboardReorder={this.onKeyboardReorder}
        onCancelKeyboardReorder={this.onCancelKeyboardReorder}
        onSquash={this.onSquash}
        emptyListMessage={emptyListMessage}
        onCompareListScrolled={this.props.onCompareListScrolled}
        compareListScrollTop={this.props.compareListScrollTop}
        tagsToPush={this.props.tagsToPush ?? []}
        tagPushStatuses={this.state.tagPushStatuses}
        onRenderCommitDragElement={this.onRenderCommitDragElement}
        onRemoveCommitDragElement={this.onRemoveCommitDragElement}
        disableReordering={
          formState.kind === HistoryTabMode.Compare || disablePositionActions
        }
        disableSquashing={
          formState.kind === HistoryTabMode.Compare || disablePositionActions
        }
        isMultiCommitOperationInProgress={
          this.props.isMultiCommitOperationInProgress
        }
        keyboardReorderData={this.state.keyboardReorderData}
        accounts={this.props.accounts}
        preferAbsoluteDates={this.props.preferAbsoluteDates}
        showCommitGraph={showCommitGraph}
        historySearchText={historySearchText}
        branches={this.props.compareState.branches}
        currentBranch={this.props.currentBranch}
      />
    )
  }

  private onCancelKeyboardReorder = () => {
    this.setState({ keyboardReorderData: undefined })
  }

  private onDropCommitInsertion = async (
    baseCommit: Commit | null,
    commitsToInsert: ReadonlyArray<Commit>,
    lastRetainedCommitRef: string | null
  ) => {
    this.setState({ keyboardReorderData: undefined })

    if (
      await doMergeCommitsExistAfterCommit(
        this.props.repository,
        lastRetainedCommitRef
      )
    ) {
      defaultErrorHandler(
        new Error(
          `Unable to reorder. Reordering replays all commits up to the last one required for the reorder. A merge commit cannot exist among those commits.`
        ),
        this.props.dispatcher
      )
      return
    }

    return this.props.dispatcher.reorderCommits(
      this.props.repository,
      commitsToInsert,
      baseCommit,
      lastRetainedCommitRef
    )
  }

  private onRenderCommitDragElement = (
    commit: Commit,
    selectedCommits: ReadonlyArray<Commit>
  ) => {
    this.props.dispatcher.setDragElement({
      type: DragType.Commit,
      commit,
      selectedCommits,
      gitHubRepository: this.props.repository.gitHubRepository,
    })
  }

  private onRemoveCommitDragElement = () => {
    this.props.dispatcher.clearDragElement()
  }

  private onGraphCommitSelected = (commit: Commit) => {
    this.onCommitsSelected([commit], true)
  }

  private renderActiveTab(view: ICompareBranch) {
    if (view.comparisonMode === ComparisonMode.Graph) {
      return (
        <BranchComparisonGraph
          containerRef={this.comparisonGraphRef}
          mainline={view.comparisonBranch}
          currentBranch={this.props.currentBranch}
          aheadBehind={view.aheadBehind}
          mergeBase={view.mergeBase}
          commitSHAs={this.props.compareState.commitSHAs}
          commitLookup={this.props.commitLookup}
          selectedSHA={this.props.selectedCommitShas[0]}
          searchText={this.props.compareState.historySearchText}
          onCommitSelected={this.onGraphCommitSelected}
        />
      )
    }

    return (
      <div className="compare-commit-list">
        {this.renderCommitList()}
        {view.comparisonMode === ComparisonMode.Behind
          ? this.renderMergeCallToAction(view)
          : null}
      </div>
    )
  }

  private renderFilterList() {
    const { defaultBranch, branches, recentBranches, filterText } =
      this.props.compareState

    return (
      <BranchList
        repository={this.props.repository}
        ref={this.onBranchesListRef}
        defaultBranch={defaultBranch}
        currentBranch={this.props.currentBranch}
        allBranches={branches}
        recentBranches={recentBranches}
        filterText={filterText}
        textbox={this.textbox!}
        selectedBranch={this.state.focusedBranch}
        canCreateNewBranch={false}
        onSelectionChanged={this.onSelectionChanged}
        onItemClick={this.onBranchItemClicked}
        onFilterTextChanged={this.onBranchFilterTextChanged}
        renderBranch={this.renderCompareBranchListItem}
        getBranchAriaLabel={this.getBranchAriaLabel}
        onFilterListResultsChanged={this.filterListResultsChanged}
      />
    )
  }

  private renderMergeCallToAction(formState: ICompareBranch) {
    if (this.props.currentBranch == null) {
      return null
    }

    return (
      <MergeCallToActionWithConflicts
        repository={this.props.repository}
        dispatcher={this.props.dispatcher}
        mergeStatus={this.props.compareState.mergeStatus}
        currentBranch={this.props.currentBranch}
        comparisonBranch={formState.comparisonBranch}
        commitsBehind={formState.aheadBehind.behind}
      />
    )
  }

  private onTabClicked = (index: number) => {
    const formState = this.props.compareState.formState

    if (formState.kind === HistoryTabMode.History) {
      return
    }

    const comparisonMode =
      index === 0
        ? ComparisonMode.Behind
        : index === 1
        ? ComparisonMode.Ahead
        : index === 2
        ? ComparisonMode.Graph
        : null
    if (comparisonMode === null) {
      return
    }
    const branch = formState.comparisonBranch

    this.props.dispatcher.executeCompare(this.props.repository, {
      kind: HistoryTabMode.Compare,
      branch,
      comparisonMode,
    })
  }

  private renderTabBar(formState: ICompareBranch) {
    const selectedTab =
      formState.comparisonMode === ComparisonMode.Behind
        ? 0
        : formState.comparisonMode === ComparisonMode.Ahead
        ? 1
        : 2

    return (
      <div className="compare-content">
        <TabBar selectedIndex={selectedTab} onTabClicked={this.onTabClicked}>
          <span>{`Behind (${formatNumber(
            formState.aheadBehind.behind
          )})`}</span>
          <span>{`Ahead (${formatNumber(formState.aheadBehind.ahead)})`}</span>
          <span>Graph</span>
        </TabBar>
        {this.renderActiveTab(formState)}
      </div>
    )
  }

  private renderCompareBranchListItem = (
    item: IBranchListItem,
    matches: IMatches
  ) => {
    return (
      <CompareBranchListItem
        branch={item.branch}
        currentBranch={this.props.currentBranch}
        matches={matches}
        repository={this.props.repository}
        aheadBehindStore={this.props.aheadBehindStore}
      />
    )
  }

  private getBranchAriaLabel = (item: IBranchListItem): string => {
    return item.branch.name
  }

  private onBranchFilterKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>
  ) => {
    const key = event.key

    if (key === 'Enter') {
      if (this.resultCount === 0) {
        event.preventDefault()
        return
      }
      const branch = this.state.focusedBranch

      if (branch === null) {
        this.viewHistoryForBranch()
      } else {
        this.props.dispatcher.executeCompare(this.props.repository, {
          kind: HistoryTabMode.Compare,
          comparisonMode: ComparisonMode.Behind,
          branch,
        })

        this.props.dispatcher.updateCompareForm(this.props.repository, {
          filterText: branch.name,
        })
      }

      if (this.textbox) {
        this.textbox.blur()
      }
    } else if (key === 'Escape') {
      this.handleEscape()
    } else if (key === 'ArrowDown') {
      if (this.branchList !== null) {
        this.branchList.selectNextItem(true, 'down')
      }
    } else if (key === 'ArrowUp') {
      if (this.branchList !== null) {
        this.branchList.selectNextItem(true, 'up')
      }
    }
  }

  private handleEscape = () => {
    this.clearFilterState()
    if (this.textbox) {
      this.textbox.blur()
    }
  }

  private onCommitsSelected = (
    commits: ReadonlyArray<Commit>,
    isContiguous: boolean
  ) => {
    const { formState, historySearchText, showCommitGraph } =
      this.props.compareState
    const graphIsVisible =
      showCommitGraph ||
      (formState.kind === HistoryTabMode.Compare &&
        formState.comparisonMode === ComparisonMode.Graph)
    this.props.dispatcher.changeCommitSelection(
      this.props.repository,
      commits.map(c => c.sha),
      isContiguous &&
        ((!graphIsVisible && historySearchText.trim().length === 0) ||
          commits.length <= 1)
    )

    this.loadChangedFilesScheduler.queue(() => {
      this.props.dispatcher.loadChangedFilesForCurrentSelection(
        this.props.repository
      )
    })
  }

  private onScroll = (start: number, end: number) => {
    const compareState = this.props.compareState
    const formState = compareState.formState

    if (formState.kind === HistoryTabMode.Compare) {
      // as the app is currently comparing the current branch to some other
      // branch, everything needed should be loaded
      return
    }

    const commits = compareState.commitSHAs
    if (commits.length - end <= CloseToBottomThreshold) {
      if (this.loadingMoreCommitsPromise != null) {
        // as this callback fires for any scroll event we need to guard
        // against re-entrant calls to loadCommitBatch
        return
      }

      this.loadingMoreCommitsPromise = this.props.dispatcher
        .loadNextCommitBatch(this.props.repository)
        .then(() => {
          // deferring unsetting this flag to some time _after_ the commits
          // have been appended to prevent eagerly adding more commits due
          // to scroll events (which fire indiscriminately)
          window.setTimeout(() => {
            this.loadingMoreCommitsPromise = null
          }, 500)
        })
    }
  }

  private onBranchFilterTextChanged = (filterText: string) => {
    if (filterText.length === 0) {
      this.setState({ focusedBranch: null })
    }

    this.props.dispatcher.updateCompareForm(this.props.repository, {
      filterText,
    })
  }

  private onHistorySearchChanged = (historySearchText: string) => {
    this.setState({ keyboardReorderData: undefined })
    this.props.dispatcher.setHistorySearchText(
      this.props.repository,
      historySearchText
    )
  }

  private onHistorySearchCleared = () => {
    this.onHistorySearchChanged('')
  }

  private getHistorySearchResults(): ReadonlyArray<string> {
    const { commitSHAs, historySearchText } = this.props.compareState
    if (historySearchText.trim().length === 0) {
      return []
    }

    return commitSHAs.filter(sha => {
      const commit = this.props.commitLookup.get(sha)
      return (
        commit !== undefined && matchesCommitSearch(commit, historySearchText)
      )
    })
  }

  private renderSearchNavigation() {
    const results = this.getHistorySearchResults()
    const selectedIndex = results.indexOf(
      this.props.selectedCommitShas[0] ?? ''
    )
    const disabled = this.props.isMultiCommitOperationInProgress === true

    return (
      <div className="history-search-navigation">
        <span aria-live="polite">
          {`${selectedIndex === -1 ? 0 : selectedIndex + 1} of ${
            results.length
          }`}
        </span>
        <Button
          ariaLabel="Previous matching commit"
          className="history-search-navigation-button"
          disabled={disabled || results.length === 0 || selectedIndex === 0}
          onClick={this.onPreviousSearchResult}
          size="small"
          tooltip="Previous matching commit"
        >
          <Octicon symbol={octicons.chevronUp} />
        </Button>
        <Button
          ariaLabel="Next matching commit"
          className="history-search-navigation-button"
          disabled={
            disabled ||
            results.length === 0 ||
            selectedIndex === results.length - 1
          }
          onClick={this.onNextSearchResult}
          size="small"
          tooltip="Next matching commit"
        >
          <Octicon symbol={octicons.chevronDown} />
        </Button>
      </div>
    )
  }

  private navigateSearchResults(direction: 'previous' | 'next'): boolean {
    const results = this.getHistorySearchResults()
    const selectedIndex = results.indexOf(
      this.props.selectedCommitShas[0] ?? ''
    )
    const nextIndex =
      selectedIndex === -1
        ? direction === 'next'
          ? 0
          : results.length - 1
        : selectedIndex + (direction === 'next' ? 1 : -1)

    if (nextIndex < 0 || nextIndex >= results.length) {
      return false
    }

    const sha = results[nextIndex]
    const commit = this.props.commitLookup.get(sha)
    if (commit === undefined) {
      return false
    }

    this.onCommitsSelected([commit], true)
    this.commitListRef.current?.scrollToRow(
      this.props.compareState.commitSHAs.indexOf(sha)
    )
    return true
  }

  private onPreviousSearchResult = () => {
    this.navigateSearchResults('previous')
  }

  private onNextSearchResult = () => {
    this.navigateSearchResults('next')
  }

  private onHistorySearchKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (event.key === 'ArrowUp' && this.navigateSearchResults('previous')) {
      event.preventDefault()
    } else if (
      event.key === 'ArrowDown' &&
      this.navigateSearchResults('next')
    ) {
      event.preventDefault()
    }
  }

  private onGraphToggled = () => {
    this.setState({ keyboardReorderData: undefined })
    this.props.dispatcher.setHistoryGraphEnabled(
      this.props.repository,
      !this.props.compareState.showCommitGraph
    )
  }

  private clearFilterState = () => {
    this.setState({
      focusedBranch: null,
    })

    this.props.dispatcher.updateCompareForm(this.props.repository, {
      filterText: '',
    })

    this.viewHistoryForBranch()
  }

  private onBranchItemClicked = (branch: Branch) => {
    this.props.dispatcher.executeCompare(this.props.repository, {
      kind: HistoryTabMode.Compare,
      comparisonMode: ComparisonMode.Behind,
      branch,
    })

    this.setState({
      focusedBranch: null,
    })

    this.props.dispatcher.updateCompareForm(this.props.repository, {
      filterText: branch.name,
      showBranchList: false,
    })
  }

  private onSelectionChanged = (
    branch: Branch | null,
    source: SelectionSource
  ) => {
    this.setState({
      focusedBranch: branch,
    })
  }

  private onTextBoxFocused = () => {
    this.props.dispatcher.updateCompareForm(this.props.repository, {
      showBranchList: true,
    })
  }

  private onTextBoxRef = (textbox: TextBox) => {
    this.textbox = textbox
  }

  private onCreateTag = (targetCommitSha: string) => {
    this.props.dispatcher.showCreateTagDialog(
      this.props.repository,
      targetCommitSha,
      this.props.localTags
    )
  }

  private onUndoCommit = (commit: Commit) => {
    this.props.dispatcher.undoCommit(this.props.repository, commit)
  }

  private onResetToCommit = (
    commit: Commit,
    mode: GitResetMode = GitResetMode.Soft
  ) => {
    this.props.dispatcher.resetToCommit(
      this.props.repository,
      commit,
      true,
      mode
    )
  }

  private onCreateBranch = (commit: CommitOneLine) => {
    const { repository, dispatcher } = this.props

    dispatcher.showPopup({
      type: PopupType.CreateBranch,
      repository,
      targetCommit: commit,
    })
  }

  private onCheckoutCommit = (commit: CommitOneLine) => {
    const { repository, dispatcher, askForConfirmationOnCheckoutCommit } =
      this.props
    if (!askForConfirmationOnCheckoutCommit) {
      dispatcher.checkoutCommit(repository, commit)
    } else {
      dispatcher.showPopup({
        type: PopupType.ConfirmCheckoutCommit,
        commit: commit,
        repository,
      })
    }
  }

  private onDeleteTag = (tagName: string) => {
    this.props.dispatcher.showDeleteTagDialog(this.props.repository, tagName)
  }

  private onPushTag = (tagName: string, commitSha: string) => {
    this.props.dispatcher.pushTag(this.props.repository, tagName, commitSha)
  }

  private onCherryPick = (commits: ReadonlyArray<CommitOneLine>) => {
    this.props.onCherryPick(this.props.repository, commits)
  }

  private onKeyboardReorder = (toReorder: ReadonlyArray<Commit>) => {
    const { commitSHAs } = this.props.compareState

    this.setState({
      keyboardReorderData: {
        type: DragType.Commit,
        commits: toReorder,
        itemIndices: toReorder.map(c => commitSHAs.indexOf(c.sha)),
      },
    })
  }

  private onSquash = async (
    toSquash: ReadonlyArray<Commit>,
    squashOnto: Commit,
    lastRetainedCommitRef: string | null,
    isInvokedByContextMenu: boolean
  ) => {
    const toSquashSansSquashOnto = toSquash.filter(
      c => c.sha !== squashOnto.sha
    )

    const allCommitsInSquash = [...toSquashSansSquashOnto, squashOnto]
    const coAuthors = getUniqueCoauthorsAsAuthors(allCommitsInSquash)

    const squashedDescription = getSquashedCommitDescription(
      toSquashSansSquashOnto,
      squashOnto
    )

    if (
      await doMergeCommitsExistAfterCommit(
        this.props.repository,
        lastRetainedCommitRef
      )
    ) {
      defaultErrorHandler(
        new Error(
          `Unable to squash. Squashing replays all commits up to the last one required for the squash. A merge commit cannot exist among those commits.`
        ),
        this.props.dispatcher
      )
      return
    }

    this.props.dispatcher.recordSquashInvoked(isInvokedByContextMenu)

    this.props.dispatcher.showPopup({
      type: PopupType.CommitMessage,
      repository: this.props.repository,
      coAuthors,
      showCoAuthoredBy: coAuthors.length > 0,
      commitMessage: {
        summary: squashOnto.summary,
        description: squashedDescription,
        timestamp: Date.now(),
      },
      dialogTitle: `Squash ${allCommitsInSquash.length} Commits`,
      dialogButtonText: `Squash ${allCommitsInSquash.length} Commits`,
      prepopulateCommitSummary: true,
      onSubmitCommitMessage: async (context: ICommitContext) => {
        this.props.dispatcher.closePopup(PopupType.CommitMessage)

        this.props.dispatcher.squash(
          this.props.repository,
          toSquashSansSquashOnto,
          squashOnto,
          lastRetainedCommitRef,
          context
        )
        return true
      },
    })
  }
}

function getPlaceholderText(state: ICompareState) {
  const { branches, formState } = state

  if (!branches.some(b => !b.isDesktopForkRemoteBranch)) {
    return __DARWIN__ ? 'No Branches to Compare' : 'No branches to compare'
  } else if (formState.kind === HistoryTabMode.History) {
    return __DARWIN__
      ? 'Select Branch to Compare…'
      : 'Select branch to compare…'
  } else {
    return undefined
  }
}

// determine if the `onRevertCommit` function should be exposed to the CommitList/CommitListItem.
// `onRevertCommit` is only exposed if the form state of the branch compare form is either
// 1: History mode, 2: Comparison Mode with the 'Ahead' list shown.
// When not exposed, the context menu item 'Revert this commit' is disabled.
function ableToRevertCommit(
  formState: IDisplayHistory | ICompareBranch
): boolean {
  return (
    formState.kind === HistoryTabMode.History ||
    formState.comparisonMode === ComparisonMode.Ahead
  )
}
