export type SessionNode = {
  id: string
  parent?: string
  title: string
  mtimeMs: number
}

export type View = { isBranchedOnly: boolean; page: number }

declare module 'claude-code' {
  interface PluginState {
    'session-tree': { sessions: Shaped<SessionNode[]>; view: Shaped<View> }
  }
}
