import { expect, test } from 'claude-code/testing'

const DIR = '/home/p/.claude/projects/-proj'
const ROOT = 'b896b00d-0000-0000-0000-000000000000'
const CHILD = '444f7a89-0000-0000-0000-000000000000'
const GRAND_A = '2a705ad5-0000-0000-0000-000000000000'
const GRAND_B = 'd0313118-0000-0000-0000-000000000000'
const LONE = 'aaaaaaaa-0000-0000-0000-000000000000'

const user = (id: string, parent?: string) =>
  JSON.stringify({ type: 'user', sessionId: id, ...(parent ? { forkedFrom: { sessionId: parent, messageUuid: 'x' } } : {}) })
const title = (id: string, t: string) => JSON.stringify({ type: 'custom-title', customTitle: t, sessionId: id })

const FILES: Record<string, string> = {
  [ROOT]: [user(ROOT), title(ROOT, 'Tree root')].join('\n'),
  // A fork copies its parent's rows, the parent's title row among them: it must not win.
  [CHILD]: [user(CHILD, ROOT), title(ROOT, 'Tree root'), title(CHILD, 'Child')].join('\n'),
  [GRAND_A]: [user(GRAND_A, CHILD), title(GRAND_A, 'Grandchild A')].join('\n'),
  [GRAND_B]: [user(GRAND_B, CHILD), title(GRAND_B, 'Grandchild B')].join('\n'),
  [LONE]: [user(LONE), title(LONE, 'Lone session')].join('\n'),
}
const MTIME: Record<string, number> = { [ROOT]: 1, [CHILD]: 2, [GRAND_A]: 3, [GRAND_B]: 5, [LONE]: 4 }

const PANE = {
  plugin: 'session-tree',
  component: 'Pane',
  requestId: 'session-tree',
  props: {
    title: 'Session branches',
    isFocused: true,
    bodyColumns: 100,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const engine = (on: any) => {
  on('command.register', () => ({ value: { command: 'list-branch' } }))
  on('ui.open', () => ({ value: { isPlaced: false } }))
  on('session.info', () => ({ value: { transcriptPath: `${DIR}/${GRAND_B}.jsonl` } }))
  on('session.id', () => ({ value: GRAND_B }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('fs.list', () => ({
    value: [
      ...Object.keys(FILES).map(id => ({ name: `${id}.jsonl`, kind: 'file', size: FILES[id]!.length, mtimeMs: MTIME[id]!, isLink: false })),
      { name: ROOT, kind: 'directory', size: 0, mtimeMs: 0, isLink: false },
    ],
  }))
  on('fs.read', (_: unknown, e: any) => {
    const id = String(e.path ?? e[0] ?? '').split('/').pop()!.replace('.jsonl', '')

    return { value: FILES[id] ?? '' }
  })
}

test('the text view draws parents above their branches', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const out: any = await $.command.run({ command: 'list-branch', args: 'text' })
  const text: string = out.text ?? out.value?.text
  const lines = text.split('\n').map(l => l.replace(/\s+\(.*\)$/, ''))
  expect(lines).toEqual([
    '  Tree root',
    '  └─ Child',
    '●    ├─ Grandchild B',
    '     └─ Grandchild A',
    '  Lone session',
  ])
})

test('the pane lists every session and marks this one', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'list-branch', args: '' })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /Grandchild B/ }))?.text).toBe('● Grandchild B')
  expect(await ui.find({ type: 'Text', text: /Lone session/ })).toBeDefined()
  await ui.press({ key: 'b' }).catch(() => undefined)
  await ui.unmount()
})
