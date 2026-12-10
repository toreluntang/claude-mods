# claude-mods

Mods for Claude Code.

## claude-branch-list (`session-tree`)

Adds `/list-branch`: a pane that shows the current project's sessions as a tree, with each branch (made with `/branch` or `--fork-session`) under the session it came from. The session you are in is marked `●`.

![/list-branch pane showing a session with nested branches](claude-branch-list/docs/list-branch.png)

| Key | Does |
|---|---|
| ↑↓ / Enter | Move, then resume that session |
| `b` | Switch between branched trees only and all sessions |
| `n` / `p` | Next or previous page |
| `r` | Read the session files again |
| Esc | Close the pane |

`/list-branch text` prints the tree into the chat instead.

### Install

At the prompt of a terminal session:

```
/plugin install session-tree --marketplace toreluntang/claude-mods
```

Answer `y` to add the marketplace, then pick a scope.

From a shell:

```
claude plugin install session-tree --marketplace toreluntang/claude-mods
```

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `toreluntang/claude-mods`, then Add plugin.

### How it works

Sessions live in `~/.claude/projects/<project>/<id>.jsonl`. A branched session's rows carry `forkedFrom.sessionId`, naming its parent. Titles come from the session's custom title, then its AI title, then its last prompt. Only the first and last 256 KB of each file are read, so a very long session renamed mid-file may show an older title.

### Develop

```
claude --plugin-dir ./claude-branch-list
claude plugin test ./claude-branch-list
```
