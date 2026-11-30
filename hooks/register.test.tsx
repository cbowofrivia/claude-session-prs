import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { badgeOf, checksOf, findPrs, reviewOf, summary } from './register'

const BAND = {
  plugin: 'session-prs',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const URL = 'https://github.com/octo-org/example-repo/pull/1234'

// Answers the store calls a save makes, with nothing kept.
function stubStore(on: Parameters<TestBody>[1]) {
  on('session.id', () => ({ value: 'abc' }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('store.keys', () => ({ value: [] }))
}

test('a PR that gh pr create opens is listed above the prompt', async ($, on) => {
  stubStore(on)
  on('store.get', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'prs' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ({
    value: {
      exitCode: 0,
      stdout: JSON.stringify({
        state: 'OPEN',
        isDraft: false,
        reviewDecision: 'REVIEW_REQUIRED',
        title: 'Fix the thing',
        statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }],
      }),
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  }))
  on('tool.call', () => ({
    result: { stdout: `Creating pull request\n${URL}\n`, stderr: '', interrupted: false },
  }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --title x --body y' })

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const link = await ui.find({ type: 'Link' })
  expect(link?.props.href).toBe(URL)
  expect((await ui.find({ type: 'Text', text: /●/ }))?.text).not.toContain('PRs')
  await ui.unmount()
})

test('other commands that print PR URLs are ignored', async ($, on) => {
  on('tool.call', () => ({ result: { stdout: URL, stderr: '', interrupted: false } }))

  await $.tool.call({ tool: 'Bash', command: 'gh pr list' })

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Link' })).toBeUndefined()
  await ui.unmount()
})

test('the helpers read gh output', () => {
  expect(findPrs(`a ${URL} b ${URL}`).length).toBe(1)
  expect(findPrs(URL)[0]?.repo).toBe('example-repo')
  expect(reviewOf(true, 'APPROVED')).toBe('draft')
  expect(reviewOf(false, 'CHANGES_REQUESTED')).toBe('changes_requested')
  expect(checksOf([{ status: 'IN_PROGRESS' }])).toBe('running')
  expect(checksOf([{ conclusion: 'FAILURE' }, { status: 'IN_PROGRESS' }])).toBe('failing')
  expect(checksOf([])).toBe('none')
  expect(summary([])).toBe('No PRs opened in this session yet.')

  const pr = findPrs(URL)[0]!
  expect(badgeOf({ ...pr, checks: 'failing' })).toEqual({ icon: '●', color: 'error' })
  expect(badgeOf({ ...pr, checks: 'passing' }).color).toBe('success')
  expect(badgeOf({ ...pr, state: 'merged' }).icon).toBe('✓')
})

test('a resumed session brings back the PRs it saved', async ($, on) => {
  const saved = [{ ...findPrs(URL)[0]!, title: 'Saved', checks: 'failing' }]
  stubStore(on)

  on('command.register', () => ({ value: { command: 'prs' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('store.get', (_, e) => ({ value: e.key === 'session:abc' ? saved : undefined }))
  on('process.run', () => ({
    value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Link' }))?.props.href).toBe(URL)
  await ui.unmount()
})
