import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ChecksState, PrState, ReviewState, TrackedPr } from '../types'

const prs = atom({ plugin: 'session-prs', key: 'prs' } as const, [])

const PR_URL = /https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/g
const CREATES_PR = /\bgh\s+pr\s+create\b/
const POLL_MS = 2 * 60 * 1000

// Every PR URL in the text, once each, before gh has been asked about it.
export function findPrs(text: string): TrackedPr[] {
  const found = new Map<string, TrackedPr>()

  for (const [url, , repo = '', number] of text.matchAll(PR_URL)) {
    found.set(url, {
      url,
      repo,
      number: Number(number),
      title: '',
      state: 'open',
      review: 'none',
      checks: 'none',
    })
  }

  return [...found.values()]
}

type Check = { status?: string; conclusion?: string; state?: string }

const FAILED = ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE']

export function checksOf(rollup: Check[] | null | undefined): ChecksState {
  if (!rollup || rollup.length === 0) return 'none'

  const outcomes = rollup.map(c => c.conclusion || c.state || '')
  if (outcomes.some(o => FAILED.includes(o))) return 'failing'

  const isRunning = rollup.some(
    c => (c.status && c.status !== 'COMPLETED') || c.state === 'PENDING' || c.state === 'EXPECTED',
  )

  return isRunning ? 'running' : 'passing'
}

export function reviewOf(isDraft: boolean, decision: string | null | undefined): ReviewState {
  if (isDraft) return 'draft'
  if (decision === 'APPROVED') return 'approved'
  if (decision === 'CHANGES_REQUESTED') return 'changes_requested'
  if (decision === 'REVIEW_REQUIRED') return 'pending'

  return 'none'
}

// Asks gh for the PR's current state; on any failure keeps what was known.
async function fetchPr($: EngineInterface, pr: TrackedPr): Promise<TrackedPr> {
  try {
    const ran = await $.process.run(
      ['gh', 'pr', 'view', pr.url, '--json', 'state,isDraft,reviewDecision,title,statusCheckRollup'],
      { timeoutMs: 20_000 },
    )
    if (ran.exitCode !== 0) return pr

    const data = JSON.parse(ran.stdout)
    const state: PrState = data.state === 'MERGED' ? 'merged' : data.state === 'CLOSED' ? 'closed' : 'open'

    return {
      ...pr,
      title: typeof data.title === 'string' ? data.title : pr.title,
      state,
      review: reviewOf(Boolean(data.isDraft), data.reviewDecision),
      checks: checksOf(data.statusCheckRollup),
    }
  } catch {
    return pr
  }
}

const KEEP_SESSIONS = 50
const storeKey = (id: string) => `session:${id}`

// Changes the list and saves it under the session's id, so a resume finds it.
async function change($: EngineInterface, fn: (current: TrackedPr[]) => TrackedPr[]) {
  await update($, prs, fn)

  const key = storeKey(await $.session.id())
  await $.store.delete(key)
  await $.store.set(key, await read($, prs))

  const saved = (await $.store.keys()).filter(k => k.startsWith('session:'))
  for (const old of saved.slice(0, Math.max(0, saved.length - KEEP_SESSIONS))) {
    await $.store.delete(old)
  }
}

function isTrackedPr(value: unknown): value is TrackedPr {
  const pr = value as Partial<TrackedPr> | null
  return typeof pr?.url === 'string' && typeof pr.repo === 'string' && typeof pr.number === 'number'
}

// Brings back the list this session saved before it was resumed.
async function restore($: EngineInterface) {
  const stored = await $.store.get(storeKey(await $.session.id()))
  if (!Array.isArray(stored)) return

  const saved = stored.filter(isTrackedPr)
  if (saved.length === 0) return

  await update($, prs, current => [...saved.filter(p => !current.some(c => c.url === p.url)), ...current])
}

async function refresh($: EngineInterface, only?: string[]) {
  const list = await read($, prs)
  const due = list.filter(p => (only ? only.includes(p.url) : p.state === 'open'))
  if (due.length === 0) return

  const fresh = new Map((await Promise.all(due.map(p => fetchPr($, p)))).map(p => [p.url, p]))

  await change($, current => current.map(p => fresh.get(p.url) ?? p))
}

// Adds the PRs not already listed and answers their URLs, to be refreshed.
async function track($: EngineInterface, found: TrackedPr[]): Promise<string[]> {
  const known = new Set((await read($, prs)).map(p => p.url))
  const added = found.filter(p => !known.has(p.url))
  if (added.length === 0) return []

  await change($, current => [
    ...current,
    ...added.filter(p => !current.some(c => c.url === p.url)),
  ])

  return added.map(p => p.url)
}

const REVIEW_LABEL: Record<ReviewState, { text: string; color: string }> = {
  approved: { text: 'approved', color: 'success' },
  pending: { text: 'review pending', color: 'warning' },
  changes_requested: { text: 'changes requested', color: 'error' },
  draft: { text: 'draft', color: 'inactive' },
  none: { text: '', color: 'inactive' },
}

const CHECKS_LABEL: Record<ChecksState, { text: string; color: string }> = {
  passing: { text: 'CI ✓', color: 'success' },
  failing: { text: 'CI ✗', color: 'error' },
  running: { text: 'CI …', color: 'warning' },
  none: { text: '', color: 'inactive' },
}

// The icon and colour a PR is drawn with: its CI state while open, else how it ended.
export function badgeOf(pr: TrackedPr): { icon: string; color: string } {
  if (pr.state === 'merged') return { icon: '✓', color: 'merged' }
  if (pr.state === 'closed') return { icon: '○', color: 'inactive' }

  return { icon: '●', color: CHECKS_LABEL[pr.checks].color }
}

export function summary(list: TrackedPr[]) {
  if (list.length === 0) return 'No PRs opened in this session yet.'

  return list
    .map(p => {
      const status = p.state === 'open' ? [REVIEW_LABEL[p.review].text, CHECKS_LABEL[p.checks].text] : [p.state]
      const extra = status.filter(Boolean).join(', ')

      return `${p.repo}#${p.number} ${p.title}${extra ? ` (${extra})` : ''}\n  ${p.url}`
    })
    .join('\n')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)

    await $.command.register({
      name: 'prs',
      description: "Refreshes and lists this session's PRs with their links; `/prs clear` drops merged and closed ones.",
    })
    await restore($)
    $.clock.every(POLL_MS, () => void refresh($))
    void refresh($)

    return started
  })

  on('command.run', { command: 'prs' }, async ($, e) => {
    if (e.args.trim() === 'clear') {
      await change($, current => current.filter(p => p.state === 'open'))

      return { text: 'Cleared merged and closed PRs.' }
    }

    await refresh($)

    return { text: summary(await read($, prs)) }
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)

    if (ran.deny === undefined && CREATES_PR.test(e.command)) {
      const out = ran.result as { stdout?: string; stderr?: string } | undefined
      const found = findPrs(`${out?.stdout ?? ''}\n${out?.stderr ?? ''}`)

      const added = await track($, found)
      if (added.length > 0) void refresh($, added)
    }

    return ran
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, prs)
    if (e.props.hasSurvey || list.length === 0) return next(e)

    const { Link, Text } = $.ui.resolve(e)

    return (
      <Text>
        {list.map((p, i) => {
          const { icon, color } = badgeOf(p)

          return (
            <Text key={p.url} color={color} dimColor={p.state === 'closed'}>
              {i > 0 ? '  ' : ''}
              {icon} <Link href={p.url} label={`${p.repo}#${p.number}`} />
            </Text>
          )
        })}
      </Text>
    )
  })
}
