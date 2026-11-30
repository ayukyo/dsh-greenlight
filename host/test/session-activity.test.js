/**
 * The Host-side backstop for "this report may be out of date".
 *
 * The panel notices a Session finishing another round, but only while it is open.
 * DSH writes every Session to a JSONL log, and that file's modification time is
 * the Session's last activity, so the Host can answer the same question with one
 * `stat` - as long as the rules below hold.
 * Run with: node --test host/test
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { collectStaleReports, createSessionLogStat, STALE_GRACE_MS } from '../session-activity.js'

/**
 * @param submittedAt - when the card's report landed.
 * @param extra - fields to override on the card.
 * @returns a board with one card bound to a Session.
 */
function boardWith(submittedAt, extra) {
  return {
    revision: 1,
    projects: [{
      id: 'p1',
      name: 'P',
      tasks: [{
        id: 't1',
        title: 'T',
        status: 'review',
        sessionId: 'sess-1',
        submittedAt,
        staleAt: 0,
        ...extra,
      }],
    }],
  }
}

test('activity after the report marks the card', () => {
  const submitted = 1_700_000_000_000
  const statSession = () => submitted + STALE_GRACE_MS + 5000
  const marks = collectStaleReports(boardWith(submitted), { statSession })
  assert.equal(marks.length, 1)
  assert.deepEqual(marks[0], { projectId: 'p1', taskId: 't1', at: submitted + STALE_GRACE_MS + 5000 })
})

test('the tail of the submitting turn is not new activity', () => {
  // Submitting is a tool call: the result lands in the log right after the report,
  // and the rest of that turn may follow. Without a grace window every submission
  // would mark its own card stale moments later.
  const submitted = 1_700_000_000_000
  assert.deepEqual(collectStaleReports(boardWith(submitted), { statSession: () => submitted + 1000 }), [])
  assert.deepEqual(collectStaleReports(boardWith(submitted), { statSession: () => submitted + STALE_GRACE_MS }), [])
})

test('a card is only a candidate once it has a report and no mark', () => {
  const submitted = 1_700_000_000_000
  const later = submitted + 10 * 60 * 1000
  const statSession = () => later
  // Never reported.
  assert.deepEqual(collectStaleReports(boardWith(0), { statSession }), [])
  // Already marked: the sweep must not spend a stat or a write on it again.
  let calls = 0
  const counted = () => { calls += 1; return later }
  assert.deepEqual(collectStaleReports(boardWith(submitted, { staleAt: submitted + 1 }), { statSession: counted }), [])
  assert.equal(calls, 0)
  // Unbound.
  assert.deepEqual(collectStaleReports(boardWith(submitted, { sessionId: '' }), { statSession }), [])
})

test('a card that was already accepted is left alone', () => {
  // The chip is about judging a report; an accepted card has been judged, and a
  // Session that keeps working afterwards is new work rather than a stale verdict.
  const submitted = 1_700_000_000_000
  const later = submitted + 10 * 60 * 1000
  assert.deepEqual(collectStaleReports(boardWith(submitted, { status: 'done' }), { statSession: () => later }), [])
  // The same card in review is marked, so the exclusion is about the column only.
  assert.equal(collectStaleReports(boardWith(submitted, { status: 'review' }), { statSession: () => later }).length, 1)
})

test('a Session with no log yet reports no activity', () => {
  const submitted = 1_700_000_000_000
  assert.deepEqual(collectStaleReports(boardWith(submitted), { statSession: () => 0 }), [])
  assert.deepEqual(collectStaleReports(boardWith(submitted), {}), [])
})

test('the lookup finds a Session by id and reports the newest write in its directory', async () => {
  // The real layout: <sessions>/<workspace>/<sessionId>/session.v4.jsonl.zstd, and
  // ids are spelled both `session-<uuid>` and bare `<uuid>`.
  const root = await mkdtemp(join(tmpdir(), 'greenlight-sessions-'))
  const workspace = join(root, '--D-Projects-demo--')
  const sessionDir = join(workspace, 'session-abc-123')
  await mkdir(sessionDir, { recursive: true })
  const log = join(sessionDir, 'session.v4.jsonl.zstd')
  await writeFile(log, 'not really compressed', 'utf8')
  const stamp = new Date('2026-11-30T08:00:00Z')
  await utimes(log, stamp, stamp)

  const statSession = createSessionLogStat(root)
  const got = statSession('session-abc-123')
  assert.ok(Math.abs(got - stamp.getTime()) < 2000, 'the newest write in the Session directory is the activity time, got ' + got)

  // A second call reuses the resolved directory.
  assert.ok(Math.abs(statSession('session-abc-123') - stamp.getTime()) < 2000)
  assert.equal(statSession('session-missing'), 0)
  assert.equal(statSession(''), 0)

  // A bare-uuid Session id (the other spelling on disk) resolves to the same place.
  const bare = join(workspace, 'def-456')
  await mkdir(bare, { recursive: true })
  const bareLog = join(bare, 'session.v4.jsonl.zstd')
  await writeFile(bareLog, 'x', 'utf8')
  await utimes(bareLog, stamp, stamp)
  assert.ok(Math.abs(statSession('def-456') - stamp.getTime()) < 2000)
  assert.ok(Math.abs(statSession('session-def-456') - stamp.getTime()) < 2000, 'both spellings resolve to the same Session')
})

test('the log lookup survives a home directory that does not exist', () => {
  const statSession = createSessionLogStat(join(tmpdir(), 'greenlight-does-not-exist-' + Date.now()))
  assert.equal(statSession('anything'), 0)
})