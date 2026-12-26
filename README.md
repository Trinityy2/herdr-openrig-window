![OpenRig](banner.png)

# OpenRig (Tomo) for the Herdr app

A fork of the official [OpenRig layout](https://github.com/mvschwarz/herdr-openrig-window), with two changes:

- **A footer with AI and memory usage:** what's left of your Claude, Codex and OpenRouter limits, then CPU and memory for everything Herdr runs. Click the AI part for every limit and when it resets.
- **No Files and Changes buttons** in the tab bar. The side panel they open isn't part of this layout.

It installs as `openrig-tomo`, next to the official `openrig` layout if you have that too.

## What it shows

A Herdr layout that brings your [OpenRig](https://openrig.dev) team into the Herdr Mac app. OpenRig runs a team of coding agents (Claude Code, Codex and others) that hand work to each other. This layout shows that team inside Herdr:

- **Needs you:** what your agents are asking you. Answer in place: pick an option (the recommended one comes first), approve, or reply in your own words. The agent gets your answer and carries on.
- **Agents:** every agent on this Mac, with what it's doing and whether it asked you something. Click one to open its live terminal in a Herdr tab.
- **Work:** what's in progress and what finished, with each result.
- **Terminals:** Herdr's own tabs, as usual.

A new ask shows a Herdr notification and a badge on the Dock icon.

![The OpenRig layout in Herdr](preview.png)

## What you need

- **The Herdr app** 0.1.21 or later. Tested on macOS; Linux isn't tested yet.
- **OpenRig** running on the same machine (tested with OpenRig 0.7.32), with at least one team.
- **Your OpenRig person id,** which tells the window whose asks to show. `rig gateway participants` lists the people OpenRig knows, and `rig gateway default` shows the default one.
- **Python 3,** for the installer only.
- **For the AI usage,** any of: Claude Code signed in, the Codex CLI signed in, `OPENROUTER_API_KEY` set in `~/.zshenv`. One you don't have is left out.

## Install

```sh
git clone https://github.com/Trinityy2/herdr-openrig-window
cd herdr-openrig-window
sh install.sh --person <your OpenRig person id> --name "Your Name"
herdr-app check ~/.config/herdr-app/mods/openrig-status
herdr-app do layout.switch --name openrig-tomo
```

- **The installer copies the layout, its three mods and its theme** into Herdr's home (`~/.config/herdr-app`, or `$HERDR_APP_HOME`), and fills in your person id and OpenRig's address.
- **OpenRig at another address?** Add `--daemon http://127.0.0.1:<port>`. The default is `http://127.0.0.1:7433`.
- **It never overwrites anything.** If a file with the same name exists, it stops and tells you. The official layout's own mod and theme are reused when they're the same.
- **The AI usage can take a couple of minutes** to appear after you switch to the layout.
- **Your own layout stays as it was.** Press `ctrl-shift-l` to switch back.
- **A Herdr agent can also install it for you** from `RECIPE.md`, the way Herdr's layout gallery works.

## Keys

| Key | Does |
|---|---|
| `ctrl-1` … `ctrl-4` | Needs you, Agents, Work, Terminals |
| `ctrl-j` / `ctrl-k` | move the selection (asks or agents) |
| `ctrl-enter` | answer the selected ask with its recommended option (or approve it) |
| `ctrl-o` | open the selected agent's terminal |

**Your own `keys.json`:** if you already have one, the installer leaves it alone and tells you which section to add.

## Uninstall

Delete `layouts/openrig-tomo.json`, `mods/openrig-tabs/` and `mods/openrig-status/` from Herdr's home, and remove the `"layout:openrig-tomo"` section from `keys.json` if you added it. Delete `themes/openrig.json` and `mods/openrig/` too, unless you also use the official layout.

## What it does on your machine

- **OpenRig:** it reads your local OpenRig daemon every 2.5 seconds.
- **Answers:** it records your answers there, through the same route OpenRig's own apps use.
- **Agent terminals:** it opens them as Herdr tabs that attach to the agent's session (`tmux attach`).
- **AI usage (the footer):** at most every 5 minutes, it asks each provider how much is left, with the login already on this machine:
  - **Claude:** Claude Code's login, from the macOS Keychain or `~/.claude/.credentials.json`, sent only to `api.anthropic.com`. It also reads the Claude app's own usage file.
  - **Codex:** `codex app-server`, or else its newest session logs.
  - **OpenRouter:** `OPENROUTER_API_KEY`, sent only to `openrouter.ai`.
  - **What it keeps:** the last figures, and your Claude account's email and plan, in `data/vitals-usage.json` in Herdr's home. Never a login or key.
- **CPU and memory (the footer):** it runs `ps` every 3 seconds, and macOS's `sample` on Herdr once a minute.

## Limits

- One person per window.
- It shows the agents of the OpenRig daemon on this machine only.
- Agents that joined OpenRig from another terminal app (Rex, or a plain Herdr terminal) are listed, but their terminal opens in that app, not here.
- Polling, not push: a new ask can take a few seconds to appear.

## License

Apache-2.0. The original layout is © OpenRig Inc. `NOTICE` lists what was changed, and credits Herdr and herdr-vitals (MIT) for parts of the tab bar and footer.
