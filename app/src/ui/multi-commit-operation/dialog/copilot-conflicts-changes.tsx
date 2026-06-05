import * as React from 'react'
import * as Path from 'path'
import { readFile } from 'fs/promises'
import { Repository } from '../../../models/repository'
import { WorkingDirectoryFileChange } from '../../../models/status'
import { ITextDiff, ImageDiffType } from '../../../models/diff'
import { IFileResolution } from '../../../lib/copilot-conflict-resolution'
import { diffFromStrings } from '../../../lib/git/diff-from-strings'
import { Diff } from '../../diff'
import { DiffOptions } from '../../diff/diff-options'
import { Octicon } from '../../octicons'
import * as octicons from '../../octicons/octicons.generated'
import noop from 'lodash/noop'

interface ICopilotConflictsChangesProps {
  readonly repository: Repository
  readonly conflictedFiles: ReadonlyArray<WorkingDirectoryFileChange>
  readonly copilotResolutions: ReadonlyArray<IFileResolution> | null
}

interface ICopilotConflictsChangesState {
  readonly selectedFileIndex: number
  readonly diff: ITextDiff | null
  readonly isLoadingDiff: boolean
  readonly loadError: string | null
  readonly showSideBySideDiff: boolean
  readonly hideWhitespaceInDiff: boolean
}

/**
 * The Changes tab in the Copilot conflicts dialog, showing a diff preview
 * of Copilot's conflict resolutions.
 *
 * Left panel: file list with resolution status indicators.
 * Right panel: unified or side-by-side diff viewer for the selected file.
 */
export class CopilotConflictsChanges extends React.Component<
  ICopilotConflictsChangesProps,
  ICopilotConflictsChangesState
> {
  private isMounted = false
  private diffRequestId = 0

  public constructor(props: ICopilotConflictsChangesProps) {
    super(props)
    this.state = {
      selectedFileIndex: 0,
      diff: null,
      isLoadingDiff: false,
      loadError: null,
      showSideBySideDiff: false,
      hideWhitespaceInDiff: false,
    }
  }

  public componentDidMount() {
    this.isMounted = true
    this.loadDiffForSelectedFile()
  }

  public componentWillUnmount() {
    this.isMounted = false
  }

  public componentDidUpdate(
    prevProps: ICopilotConflictsChangesProps,
    prevState: ICopilotConflictsChangesState
  ) {
    // Clamp selectedFileIndex if conflictedFiles changed
    if (prevProps.conflictedFiles !== this.props.conflictedFiles) {
      const maxIndex = Math.max(0, this.props.conflictedFiles.length - 1)
      if (this.state.selectedFileIndex > maxIndex) {
        this.setState({ selectedFileIndex: maxIndex }, () =>
          this.loadDiffForSelectedFile()
        )
        return
      }
    }

    // Reload diff if selection or whitespace setting changed
    if (
      prevState.selectedFileIndex !== this.state.selectedFileIndex ||
      prevState.hideWhitespaceInDiff !== this.state.hideWhitespaceInDiff
    ) {
      this.loadDiffForSelectedFile()
    }
  }

  private getResolutionForFile(filePath: string): IFileResolution | undefined {
    return this.props.copilotResolutions?.find(r => r.path === filePath)
  }

  private async loadDiffForSelectedFile() {
    const { conflictedFiles, repository } = this.props
    const { selectedFileIndex, hideWhitespaceInDiff } = this.state

    if (conflictedFiles.length === 0) {
      return
    }

    const file = conflictedFiles[selectedFileIndex]
    if (file === undefined) {
      return
    }

    const resolution = this.getResolutionForFile(file.path)
    if (resolution === undefined) {
      this.setState({ diff: null, isLoadingDiff: false, loadError: null })
      return
    }

    const requestId = ++this.diffRequestId
    this.setState({ isLoadingDiff: true, loadError: null })

    try {
      const originalContent = await readFile(
        Path.join(repository.path, file.path),
        'utf8'
      )

      // Check if this request is still current
      if (!this.isMounted || requestId !== this.diffRequestId) {
        return
      }

      const diff = await diffFromStrings(
        repository,
        originalContent,
        resolution.resolvedContent,
        hideWhitespaceInDiff
      )

      if (!this.isMounted || requestId !== this.diffRequestId) {
        return
      }

      this.setState({ diff, isLoadingDiff: false })
    } catch (e) {
      if (!this.isMounted || requestId !== this.diffRequestId) {
        return
      }

      log.error('Failed to load diff for Copilot resolution', e)
      this.setState({
        diff: null,
        isLoadingDiff: false,
        loadError: `Failed to load diff: ${
          e instanceof Error ? e.message : String(e)
        }`,
      })
    }
  }

  private onFileSelected = (index: number) => {
    this.setState({ selectedFileIndex: index })
  }

  private onShowSideBySideDiffChanged = (showSideBySideDiff: boolean) => {
    this.setState({ showSideBySideDiff })
  }

  private onHideWhitespaceInDiffChanged = (hideWhitespaceInDiff: boolean) => {
    this.setState({ hideWhitespaceInDiff })
  }

  public render() {
    return (
      <div className="copilot-changes-tab">
        {this.renderFileList()}
        {this.renderDiffPane()}
      </div>
    )
  }

  private onFileItemClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    const index = parseInt(event.currentTarget.dataset.index ?? '0', 10)
    this.onFileSelected(index)
  }

  private renderFileList() {
    const { conflictedFiles } = this.props
    const { selectedFileIndex } = this.state

    return (
      <div className="copilot-changes-file-list">
        {conflictedFiles.map((file, index) => {
          const resolution = this.getResolutionForFile(file.path)
          const isSelected = index === selectedFileIndex
          const className = `copilot-changes-file-item${
            isSelected ? ' selected' : ''
          }`

          return (
            <button
              key={file.path}
              className={className}
              data-index={index}
              onClick={this.onFileItemClick}
              type="button"
            >
              <span className="copilot-changes-file-status">
                {resolution !== undefined ? (
                  <Octicon
                    symbol={octicons.copilot}
                    className="copilot-resolved-icon"
                    title="Resolved by Copilot"
                  />
                ) : (
                  <Octicon
                    symbol={octicons.fileCode}
                    className="unresolved-icon"
                    title="Not resolved by Copilot"
                  />
                )}
              </span>
              <span className="copilot-changes-file-name">
                {Path.basename(file.path)}
              </span>
              {Path.dirname(file.path) !== '.' && (
                <span className="copilot-changes-file-dir">
                  {Path.dirname(file.path)}
                </span>
              )}
            </button>
          )
        })}
      </div>
    )
  }

  private renderDiffPane() {
    const { conflictedFiles } = this.props
    const { selectedFileIndex } = this.state

    if (conflictedFiles.length === 0) {
      return (
        <div className="copilot-changes-diff-pane">
          <div className="copilot-changes-diff-placeholder">
            No conflicted files to display.
          </div>
        </div>
      )
    }

    const file = conflictedFiles[selectedFileIndex]
    if (file === undefined) {
      return null
    }

    const resolution = this.getResolutionForFile(file.path)

    return (
      <div className="copilot-changes-diff-pane">
        {this.renderDiffHeader(file, resolution)}
        {this.renderDiffContent(file, resolution)}
      </div>
    )
  }

  private renderDiffHeader(
    file: WorkingDirectoryFileChange,
    resolution: IFileResolution | undefined
  ) {
    return (
      <div className="copilot-changes-diff-header">
        <div className="copilot-changes-diff-header-info">
          <span className="copilot-changes-diff-filename">{file.path}</span>
          {resolution !== undefined && (
            <span className="copilot-changes-diff-reasoning">
              {resolution.reasoning}
            </span>
          )}
        </div>
        <DiffOptions
          isInteractiveDiff={false}
          hideWhitespaceChanges={this.state.hideWhitespaceInDiff}
          onHideWhitespaceChangesChanged={this.onHideWhitespaceInDiffChanged}
          showSideBySideDiff={this.state.showSideBySideDiff}
          onShowSideBySideDiffChanged={this.onShowSideBySideDiffChanged}
          onDiffOptionsOpened={noop}
        />
      </div>
    )
  }

  private renderDiffContent(
    file: WorkingDirectoryFileChange,
    resolution: IFileResolution | undefined
  ) {
    if (resolution === undefined) {
      return (
        <div className="copilot-changes-diff-placeholder">
          <Octicon symbol={octicons.info} />
          <p>Diff preview is only available for files resolved by Copilot.</p>
        </div>
      )
    }

    const { isLoadingDiff, diff, loadError } = this.state

    if (loadError !== null) {
      return (
        <div className="copilot-changes-diff-placeholder">
          <Octicon symbol={octicons.alert} />
          <p>{loadError}</p>
        </div>
      )
    }

    if (isLoadingDiff) {
      return (
        <div className="copilot-changes-diff-placeholder">
          <p>Loading diff…</p>
        </div>
      )
    }

    if (diff === null) {
      return (
        <div className="copilot-changes-diff-placeholder">
          <Octicon symbol={octicons.check} />
          <p>No changes — the resolved content is identical to the original.</p>
        </div>
      )
    }

    return (
      <div className="copilot-changes-diff-container">
        <Diff
          repository={this.props.repository}
          readOnly={true}
          file={file}
          diff={diff}
          fileContents={null}
          imageDiffType={ImageDiffType.TwoUp}
          hideWhitespaceInDiff={this.state.hideWhitespaceInDiff}
          showSideBySideDiff={this.state.showSideBySideDiff}
          showDiffCheckMarks={false}
          onOpenBinaryFile={noop}
          onChangeImageDiffType={noop}
          onHideWhitespaceInDiffChanged={this.onHideWhitespaceInDiffChanged}
        />
      </div>
    )
  }
}
