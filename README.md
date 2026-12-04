# Herdr Plus

**See what’s running, what changed, and how busy the machine is.**

A community layout for [Herdr Desktop](https://herdr.dev/). It builds on Herdr’s native Sheet layout, where the active tab, pane header, terminal and side panel share one surface. Plus adds worktree and agent tools and keeps a dedicated machine and Git status bar.

![Herdr Plus layout preview with connected tabs and terminal panes, the Changes panel, and the Plus sidebar and status bar](preview.png)

| | What you get |
|---|---|
| **Foldable worktrees** | Fold a project without stopping its agents. The parent row shows whether anything changed and the most urgent agent status across the group. Branch and `↑/↓` still describe the parent checkout. |
| **Branch-based worktrees** | Right-click a Git Space: **New branch and worktree…** creates a branch from a local or fetched remote base; **Checkout existing branch…** creates only a worktree for a local branch. |
| **Status at a glance** | An amber square marks uncommitted changes. A ring spins while an agent is working, `!` means blocked, and a dot marks done. Priority: blocked → working → done. |
| **Agents by project** | Open the **Agents** sort menu → **Grouped by project**. Projects and worktrees fold independently, and each agent gets its own row—even when several share a tab. |
| **Compact sidebar** | Collapse the sidebar to keep centered Space and Agent shortcuts, with worktree toggles and status badges beside the numbers. Hover a shortcut for its name. |
| **Live line counts** | Green `+` and red `−` show tracked text changes against `HEAD` under the focused terminal’s current directory, including staged and unstaged edits. |
| **Machine usage** | The status bar follows the active workspace’s machine (macOS or Linux). It shows one-second CPU snapshots every three seconds while the window is active, plus the latest memory usage. Hover for CPU load, memory totals, home disk space, and uptime. |
| **macOS Dock badge** | Counts blocked or finished agents you haven't viewed. Focus each agent’s terminal to clear its alert without clearing the others. |
| **Completion notifications** | Desktop alerts show the agent name and a plain-text excerpt from its final output. Click the alert to open Herdr at that agent, including agents on remote machines. |

Under **Settings → Look**, change pane gaps, choose whether the sidebar button folds or hides the sidebar, switch Space marks between color and letter, or choose whether agent helpers start folded.

With the [Herdr Plus key bindings](keys.json) installed, use these shortcuts in the Plus layout. The Space context menu shows the keys for your platform.

| Action | macOS | Windows / Linux |
|---|---|---|
| New branch and worktree | `⌘⇧N` | `Ctrl+Shift+N` |
| Remove worktree | `⌘⇧R` | `Ctrl+Shift+R` |

The new-worktree shortcut uses the focused terminal’s directory, preselects its current branch, and focuses the new branch name. You can still choose another base. The remove shortcut opens a confirmation for the current Space; it doesn’t delete the branch or remove the main checkout.

## Feature close-ups

![Atlas contains the Planner agent and a Checkout worktree with two separate agent rows. Studio is a separate project.](screenshots/agents-by-project.png)

*Grouped by project: expand Atlas and its Checkout worktree to see each agent and its status.*

![Folded Spaces sidebar with dirty and blocked badges on the Atlas project](screenshots/folded-worktrees.png)

*Folded Spaces: Atlas shows the dirty checkout and the agent that needs attention, even though its worktree row is hidden.*

![Status bar showing CPU history, memory usage, and Git additions and deletions](screenshots/status-bar.png)

*Status bar: machine usage on the left, Git line counts on the right.*

## Install

Requires Git and Herdr Desktop **0.1.20 or later**. Launch Herdr once before installing. Older Herdr releases can use [the last pre-Sheet version](https://github.com/gsgtzq/herdr-plus/tree/620f1bae63283c40392116c0c594114d3daa97bf).

### Ask your agent

Copy this prompt into your coding agent:

```text
Read ~/.config/herdr-app/AGENTS.md, then install and activate the Herdr Plus layout from https://github.com/gsgtzq/herdr-plus without overwriting my existing customizations.
```

### Install manually

```sh
git clone https://github.com/gsgtzq/herdr-plus.git
cd herdr-plus
app_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
cp -R layouts mods "$app_home/"
herdr-app do layout.switch --name herdr-plus
```

Back up any files you already have with these same names before copying. To switch back: `herdr-app do layout.switch --name main`.

To enable the shortcuts, merge the `layout:herdr-plus` section from the repository’s [`keys.json`](keys.json) into the app’s `keys.json`. Keep your other bindings and resolve any conflicting keys before saving.

For clickable system notifications: on macOS, `brew install terminal-notifier` and allow **terminal-notifier** in System Settings → Notifications. On Linux, install `notify-send` (libnotify 0.8+) and use a desktop notification service that supports actions. On Windows, Herdr Plus registers a per-user link handler for its toasts. Notifications sent before this version can’t take you to an agent.

[Build recipe](RECIPE.md) · [Apache 2.0](LICENSE) · [Upstream attribution](NOTICE)
