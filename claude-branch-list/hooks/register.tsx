import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { SessionNode, View } from '../types'

const PANE = 'session-tree'
const TITLE = 'Session branches'
const HEAD_BYTES = 256 * 1024
const TAIL_BYTES = 256 * 1024

const sessions = atom({ plugin: 'session-tree', key: 'sessions' } as const, [], {
  shape: 'sessions-1',
})
const view = atom(
  { plugin: 'session-tree', key: 'view' } as const,
  { isBranchedOnly: false, page: 0 },
  { shape: 'view-1' },
)

// Parsed transcripts, keyed by path; a file is read again only when it changes.
const cache = new Map<string, { stamp: string; node: SessionNode }>()

export type Row = { node: SessionNode; prefix: string; depth: number }

/** The newest title row of `id` in `text`, or undefined. */
export function findTitle(text: string, id: string): string | undefined {
  let custom: string | undefined
  let ai: string | undefined
  let prompt: string | undefined
  for (const line of text.split('\n')) {
    if (!line.includes('"type":"custom-title"') && !line.includes('"type":"ai-title"') &&
        !line.includes('"type":"last-prompt"')) continue
    let row: { type?: string; sessionId?: string; customTitle?: string; aiTitle?: string; lastPrompt?: string }
    try { row = JSON.parse(line) } catch { continue }
    if (row.sessionId !== id) continue
    if (row.type === 'custom-title' && row.customTitle) custom = row.customTitle
    if (row.type === 'ai-title' && row.aiTitle) ai = row.aiTitle
    if (row.type === 'last-prompt' && row.lastPrompt) prompt = row.lastPrompt
  }

  return custom ?? ai ?? prompt
}

/** The session `text` was forked from, from its first `forkedFrom` field. */
export function findParent(text: string): string | undefined {
  return /"forkedFrom":\{"sessionId":"([0-9a-f-]+)"/.exec(text)?.[1]
}

/** Lays the sessions out as tree rows, newest activity first at every level. */
export function layout(nodes: readonly SessionNode[], isBranchedOnly: boolean): Row[] {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const kids = new Map<string, SessionNode[]>()
  const roots: SessionNode[] = []
  for (const n of nodes) {
    if (n.parent && n.parent !== n.id && byId.has(n.parent)) {
      kids.set(n.parent, [...(kids.get(n.parent) ?? []), n])
    } else {
      roots.push(n)
    }
  }
  const latest = new Map<string, number>()
  const newest = (n: SessionNode): number => {
    const known = latest.get(n.id)
    if (known !== undefined) return known
    latest.set(n.id, n.mtimeMs)
    const t = Math.max(n.mtimeMs, ...(kids.get(n.id) ?? []).map(newest))
    latest.set(n.id, t)

    return t
  }
  const order = (list: SessionNode[]) => [...list].sort((a, b) => newest(b) - newest(a))

  const rows: Row[] = []
  const seen = new Set<string>()
  const walk = (n: SessionNode, lead: string, isLast: boolean, depth: number) => {
    if (seen.has(n.id)) return
    seen.add(n.id)
    rows.push({ node: n, depth, prefix: depth === 0 ? '' : lead + (isLast ? '└─ ' : '├─ ') })
    const children = order(kids.get(n.id) ?? [])
    const next = depth === 0 ? '' : lead + (isLast ? '   ' : '│  ')
    children.forEach((c, i) => walk(c, next, i === children.length - 1, depth + 1))
  }
  for (const r of order(roots)) {
    if (isBranchedOnly && !kids.has(r.id)) continue
    walk(r, '', true, 0)
  }

  return rows
}

export function age(ms: number, now: number): string {
  const s = Math.max(0, (now - ms) / 1000)
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`

  return `${Math.floor(s / (86400 * 30))}mo`
}

async function projectDir($: EngineInterface) {
  const { transcriptPath } = await $.session.info()

  return transcriptPath.slice(0, transcriptPath.lastIndexOf('/'))
}

async function scan($: EngineInterface): Promise<SessionNode[]> {
  const dir = await projectDir($)
  const entries = await $.fs.list(dir)
  const out: SessionNode[] = []
  for (const entry of entries) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.jsonl')) continue
    const id = entry.name.slice(0, -'.jsonl'.length)
    const path = `${dir}/${entry.name}`
    const stamp = `${entry.size}:${entry.mtimeMs}`
    const hit = cache.get(path)
    if (hit?.stamp === stamp) { out.push(hit.node); continue }
    try {
      const head: string = await $.fs.read(path, { length: HEAD_BYTES })
      const tail: string = entry.size > HEAD_BYTES
        ? await $.fs.read(path, { offset: Math.max(HEAD_BYTES, entry.size - TAIL_BYTES) })
        : ''
      // A transcript with no conversation rows (an empty start) is no session to resume.
      if (!head.includes('"type":"user"')) continue
      const node: SessionNode = {
        id,
        parent: findParent(head),
        title: (findTitle(tail, id) ?? findTitle(head, id) ?? '(untitled)').replace(/\s+/g, ' '),
        mtimeMs: entry.mtimeMs,
      }
      cache.set(path, { stamp, node })
      out.push(node)
    } catch {
      // unreadable or vanished mid-scan: leave it out
    }
  }

  return out
}

async function refresh($: EngineInterface) {
  await update($, sessions, () => [] as SessionNode[])
  const found = await scan($)
  await update($, sessions, () => found)

  return found
}

function asText(rows: Row[], current: string, now: number) {
  return rows.length === 0
    ? 'No sessions in this project.'
    : rows
        .map(r => `${r.node.id === current ? '●' : ' '} ${r.prefix}${r.node.title}  (${age(r.node.mtimeMs, now)}, ${r.node.id.slice(0, 8)})`)
        .join('\n')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'list-branch',
      description: 'Show this project\'s sessions as a branch tree; Enter resumes one. "text" prints it instead',
    })

    return next(e)
  })

  on('command.run', { command: 'list-branch' }, async ($, e) => {
    const found = await refresh($)
    const current = await $.session.id()
    if (e.args.trim() === 'text') {
      return { text: asText(layout(found, false), current, Date.now()) }
    }
    await update($, view, v => ({ ...v, page: 0 }))
    const opened = await $.ui.open({ id: PANE, title: TITLE, focus: true, closeOnEscape: true })
    if (!opened.isPlaced) {
      return { text: asText(layout(found, false), current, Date.now()) }
    }
    const forks = found.filter(n => n.parent).length

    return { text: `${found.length} sessions, ${forks} of them branches. ↑↓ to move, Enter to resume, Esc to close.` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const list = await read($, sessions)
    const v: View = await read($, view)
    const current = await $.session.id()
    const now = Date.now()
    const rows = layout(list, v.isBranchedOnly)
    const room = Math.max(3, (e.props.scroll?.bodyRows ?? e.viewport?.rows ?? 24) - 3)
    const pages = Math.max(1, Math.ceil(rows.length / room))
    const page = Math.min(v.page, pages - 1)
    const shown = rows.slice(page * room, page * room + room)
    const width = Math.max(20, (e.props.bodyColumns ?? 80) - 2)

    const resume = async (id: string) => {
      if (id === current) {
        $.ui.toast('That is this session.')

        return
      }
      try {
        const done = await $.session.load({ id })
        if (done.skip) { $.ui.toast(`Not resumed: ${done.skip}`); return }
        await $.ui.close({ id: PANE })
      } catch (err) {
        $.ui.toast(`Not resumed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={2}>
          <Text dimColor>
            {rows.length} shown · page {page + 1}/{pages}
          </Text>
          <Button plain hotkey="b" onPress={() => update($, view, x => ({ isBranchedOnly: !x.isBranchedOnly, page: 0 }))}>
            {v.isBranchedOnly ? 'show all' : 'branched only'}
          </Button>
          {pages > 1 && (
            <Button plain hotkey="n" onPress={() => update($, view, x => ({ ...x, page: (page + 1) % pages }))}>
              next
            </Button>
          )}
          {pages > 1 && (
            <Button plain hotkey="p" onPress={() => update($, view, x => ({ ...x, page: (page - 1 + pages) % pages }))}>
              prev
            </Button>
          )}
          <Button plain hotkey="r" onPress={() => refresh($)}>refresh</Button>
        </Box>
        {list.length === 0 && <Text dimColor>Reading sessions…</Text>}
        {list.length > 0 && rows.length === 0 && <Text dimColor>No branched sessions here. Press b to show all.</Text>}
        {shown.map((r, i) => {
          const isHere = r.node.id === current
          const tag = `${age(r.node.mtimeMs, now)} ${r.node.id.slice(0, 8)}`
          const room = Math.max(8, width - r.prefix.length - tag.length - 4)
          const title = r.node.title.length > room ? r.node.title.slice(0, room - 1) + '…' : r.node.title

          return (
            <Button key={r.node.id} plain autoFocus={i === 0 ? true : undefined} onPress={() => resume(r.node.id)}>
              <Text dimColor>{r.prefix}</Text>
              <Text color={isHere ? 'green' : undefined} bold={r.depth === 0}>
                {isHere ? '● ' : ''}{title}
              </Text>
              <Text dimColor> {tag}</Text>
            </Button>
          )
        })}
      </Box>
    )
  })
}
