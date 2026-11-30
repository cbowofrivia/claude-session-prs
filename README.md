# session-prs

A Claude Code mod that keeps the GitHub pull requests opened in a session on one line above the prompt,
so you don't have to scroll back through the transcript to find their links.

```
● my-api#1234  ● web-app#56  ✓ docs#78
```

- Each PR is a clickable `repo#number` link.
- The `●` is coloured by CI state: green passing, red failing, yellow running, grey no checks.
  Merged PRs show a purple `✓`, closed ones a dim `○`.
- PRs are picked up whenever `gh pr create` runs in the session, from any directory or worktree,
  including when `gh` reports that a PR for the branch already exists.
- Their state is refreshed with `gh pr view` every two minutes.
- The list is saved per session, so `claude --resume` brings it back.

Commands:

- `/prs` refreshes the list and prints each PR with its title, review state, CI state and full URL.
- `/prs clear` drops merged and closed PRs from the line.

## Install

At the prompt of a terminal session:

```
/plugin install session-prs --marketplace cbowofrivia/claude-session-prs
```

From a shell:

```
claude plugin install session-prs --marketplace cbowofrivia/claude-session-prs
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins,
Add marketplace with `cbowofrivia/claude-session-prs`, then Add plugin.

## Requirements

- The GitHub CLI (`gh`), signed in to an account that can read the repositories you open PRs in.

## Links show the full URL?

Claude Code only draws clickable links when it thinks the terminal supports them (OSC 8). Some terminals
support them but hide it, for example foot with `term=xterm-256color`, and Claude Code then prints the URL
after each label. Set `FORCE_HYPERLINK=1` in the environment Claude Code starts in. For foot, add this to
`~/.config/foot/foot.ini` and open a new window:

```ini
[environment]
FORCE_HYPERLINK=1
```

## Developing

```
claude plugin validate .
claude plugin test .
```
