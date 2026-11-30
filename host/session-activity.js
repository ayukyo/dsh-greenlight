/**
 * Session activity, seen from the Host half.
 *
 * A card's report goes stale when the Session that produced it keeps working, and
 * the panel is the surface that normally notices - it watches the live snapshot.
 * That only works while the board page is open. This module is the backstop for
 * the closed case: DSH persists every Session as a JSONL log under
 * `<home>/sessions/<workspace>/<sessionId>*.jsonl`, and the log's modification
 * time *is* the Session's last activity, so one `stat` per bound Session is enough
 * to answer "has anything happened since that report?".
 *
 * Two deliberate constraints:
 *   - only timestamps are read, never the log contents;
 *   - the sweep is driven from the Host on a slow interval (see index.js) and does
 *     no work at all when no card is a candidate.
 */
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Default wait after a report before a later log write counts as activity.
 *
 * Submitting is itself a tool call, so the Session log is appended *after* the
 * report lands (the tool result, then the tail of the turn). Without a grace
 * window every submission would mark its own card stale a second later.
 */
export const STALE_GRACE_MS = 60 * 1000

/** Most cards one sweep may mark, so a big board cannot turn a tick into a storm. */
const MAX_MARKS_PER_SWEEP = 50

/**
 * Build a lookup of Session logs by Session id.
 *
 * On disk a Session is its own directory: `<sessions>/<workspace-slug>/<sessionId>/`
 * holding `session.v4.jsonl.zstd` (the name carries the format version, so the
 * suffix is matched rather than hard-coded). The newest write inside that
 * directory is the Session's last activity. Ids appear both as `session-<uuid>`
 * and as a bare `<uuid>`, so both spellings are tried.
 * @param sessionsDir - absolute path of the Session log root.
 * @returns a function mapping a Session id to its last activity in ms (0 when unknown).
 */
export function createSessionLogStat(sessionsDir) {
  const cache = new Map()

  /**
   * @param dir - a Session's directory.
   * @returns the newest write inside it, or 0.
   */
  const newestInside = (dir) => {
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch (error) {
      return 0
    }
    // The log file is what carries the activity; the directory's own mtime also
    // moves when anything is added beside it, so it is only the fallback.
    let newest = 0
    for (const entry of entries) {
      if (!entry.isFile()) continue
      try {
        const at = statSync(join(dir, entry.name)).mtimeMs
        if (at > newest) newest = at
      } catch (error) {
        /* a file that vanished between listing and stat */
      }
    }
    if (newest > 0) return newest
    try {
      return statSync(dir).mtimeMs
    } catch (error) {
      return 0
    }
  }

  /**
   * @param sessionId - Session id to resolve.
   * @returns the path of its directory, or '' when it cannot be found.
   */
  const resolve = (sessionId) => {
    // The id is spelled two ways in practice; try the other spelling as well.
    const spellings = [sessionId]
    if (sessionId.startsWith('session-')) spellings.push(sessionId.slice('session-'.length))
    else spellings.push('session-' + sessionId)
    let dirs = []
    try {
      dirs = readdirSync(sessionsDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
    } catch (error) {
      return ''
    }
    for (const dir of dirs) {
      const workspace = join(sessionsDir, dir)
      let entries = []
      try {
        entries = readdirSync(workspace, { withFileTypes: true })
      } catch (error) {
        continue
      }
      const names = new Set(entries.filter(entry => entry.isDirectory()).map(entry => entry.name))
      for (const spelling of spellings) {
        if (names.has(spelling)) return join(workspace, spelling)
      }
    }
    return ''
  }

  /**
   * @param sessionId - Session id to look at.
   * @returns the Session's last activity in epoch milliseconds, or 0 when there is no log yet.
   */
  return function statSession(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') return 0
    const cached = cache.get(sessionId)
    if (cached !== undefined) {
      const at = newestInside(cached)
      if (at > 0) return at
      // The directory moved (a new workspace): resolve it again.
      cache.delete(sessionId)
    }
    const found = resolve(sessionId)
    if (found === '') return 0
    cache.set(sessionId, found)
    return newestInside(found)
  }
}

/**
 * Which cards a sweep should mark as "the report may be out of date".
 *
 * Pure on purpose: the caller supplies the clock and the Session lookup, so the
 * rule can be tested without a running Host, a real Session, or a filesystem.
 * @param board - current board document.
 * @param options - `statSession` (Session id to last-activity ms), `now` (ms), `graceMs` (ms).
 * @returns `{ projectId, taskId, at }` entries, newest activity first, capped.
 */
export function collectStaleReports(board, options) {
  const statSession = options === null || options === undefined ? undefined : options.statSession
  if (typeof statSession !== 'function') return []
  const graceMs = typeof options.graceMs === 'number' ? options.graceMs : STALE_GRACE_MS
  const projects = board !== null && board !== undefined && Array.isArray(board.projects) ? board.projects : []
  const marks = []
  for (const project of projects) {
    const tasks = Array.isArray(project.tasks) ? project.tasks : []
    for (const task of tasks) {
      if (typeof task.id !== 'string' || task.id === '') continue
      if (typeof task.sessionId !== 'string' || task.sessionId === '') continue
      // A card that was already accepted has been decided: its report has served
      // its purpose, and a Session that keeps working afterwards is new work, not
      // an outdated verdict. Marking it would only add noise to a closed card.
      if (task.status === 'done') continue
      // Nothing was reported, or the card already says its report is old.
      if (!(task.submittedAt > 0)) continue
      if (task.staleAt > 0) continue
      const lastActivity = statSession(task.sessionId)
      if (lastActivity <= 0) continue
      // The submit's own tool call lands in the log after the report, so only a
      // write that is clearly later than the whole turn counts as new activity.
      if (lastActivity - graceMs <= task.submittedAt) continue
      // Round it: mtime carries a fractional part, and every other timestamp the
      // board stores is a whole millisecond.
      marks.push({ projectId: project.id, taskId: task.id, at: Math.round(lastActivity) })
    }
  }
  marks.sort((left, right) => right.at - left.at)
  return marks.slice(0, MAX_MARKS_PER_SWEEP)
}