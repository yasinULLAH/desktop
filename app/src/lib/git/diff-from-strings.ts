import * as Path from 'path'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { Repository } from '../../models/repository'
import { ITextDiff, DiffType } from '../../models/diff'
import { DiffParser } from '../diff-parser'
import { git } from './core'
import { forceUnwrap } from '../fatal-error'

/**
 * Compute an ITextDiff by diffing two strings.
 *
 * This writes the strings to temp files and runs `git diff --no-index`
 * to produce a standard unified diff, then parses the output into the
 * same structure used throughout Desktop's diff rendering pipeline.
 *
 * @param repository - Used for the git working directory context
 * @param originalContent - The "before" content (e.g. conflict markers)
 * @param resolvedContent - The "after" content (e.g. Copilot's resolution)
 * @param hideWhitespaceInDiff - Whether to hide whitespace-only changes
 */
export async function diffFromStrings(
  repository: Repository,
  originalContent: string,
  resolvedContent: string,
  hideWhitespaceInDiff: boolean = false
): Promise<ITextDiff | null> {
  const tempDir = await mkdtemp(Path.join(tmpdir(), 'desktop-diff-'))
  const originalPath = Path.join(tempDir, 'original')
  const resolvedPath = Path.join(tempDir, 'resolved')

  try {
    await writeFile(originalPath, originalContent, 'utf8')
    await writeFile(resolvedPath, resolvedContent, 'utf8')

    const args = [
      'diff',
      '--no-index',
      '--no-ext-diff',
      '--patch-with-raw',
      '-z',
      '--no-color',
      ...(hideWhitespaceInDiff ? ['-w'] : []),
      '--',
      originalPath,
      resolvedPath,
    ]

    // git diff --no-index returns exit code 1 when differences are found,
    // 0 when files are identical
    const successExitCodes = new Set([0, 1])

    const { stdout } = await git(args, repository.path, 'diffFromStrings', {
      successExitCodes,
      encoding: 'buffer',
    })

    // If the output is empty (files are identical), return null
    if (stdout.length === 0) {
      return null
    }

    const result = stdout.toString('utf-8')
    const pieces = result.split('\0')
    const parser = new DiffParser()
    const rawDiff = parser.parse(
      forceUnwrap('Invalid diff output', pieces.at(-1))
    )

    return {
      kind: DiffType.Text,
      text: rawDiff.contents,
      hunks: rawDiff.hunks,
      maxLineNumber: rawDiff.maxLineNumber,
      hasHiddenBidiChars: rawDiff.hasHiddenBidiChars,
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
}
