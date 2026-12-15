To install yapus for a person, take the steps below in order. The person may not be technical, so tell them in plain words what you do.

Install from your shell only when it runs on the person's own computer with the Claude Code configuration they use, as when you are a Claude Code session on their computer. In a cloud session, a container or a shell with another Claude Code configuration directory, install nothing: give the person the requirements line and the session line below, then skip to what to tell the person at the end.

Check the requirements next: without Node, every Claude Code session shows yapus hook errors at its start. Run `node --version`, `git --version`, `bash --version` and `claude --version`, and compare each answer with this line:

{requirements}

When `node`, `git` or `bash` fails or shows an older version, tell the person what is missing. Install it yourself only when the command asks for no password, such as no `sudo`: show the person the exact command and run it after their yes. Otherwise, for Node or git, give them the vendor's installer, linked on https://yapus.dev/quick-start; for bash, tell them what you saw and stop. Go on once these three checks pass.

When `claude` shows an older version, tell the person to update Claude Code, and go on once `claude --version` passes. When it is missing from your shell, ask whether they run Claude Code elsewhere: if they do, skip the shell install, give them the requirements line, which names the Claude Code version they need, and the session line below, then skip to what to tell the person at the end; if not, give them Claude Code's installer from the same page, and go on once `claude --version` passes.

Then run `claude plugin list`. When it fails, report it and stop. When it lists `delegator`, stop and give the person https://yapus.dev/from-delegator, the steps for moving from delegator. When it lists no `delegator`, install yapus from your shell:

{agent-install}

When the install fails, give the person the session line instead. Wherever you give the session line, give it with one condition and its two answers: where the earlier `delegator` plugin is installed, they follow https://yapus.dev/from-delegator instead of the line; otherwise they type it in a Claude Code session, add the marketplace when Claude Code asks, and keep the user scope:

{install}

Run nothing beyond these checks, `claude plugin list`, the installs above and this install: no `/ordo:machine`, no `/ordo:repo` and no other setup. Ask nothing for yapus itself, such as a star. When a command fails, report the exact command and its error.

After an install from your shell, run `claude plugin list` again and check that the five plugins named below are enabled; when one is not, tell the person which one and stop. Then, or once you have given the person the session line in place of an install, tell them:

- that yapus is installed, or that the session line with its two answers installs it, with its five plugins, ordo, memento, orchestra, contextus and autonomia, and the address of each plugin's page from the map below, its `.md` ending left off so that a browser shows the page;
- that after an install from the shell, the plugins load in a new Claude Code session, or in an open one once they type `/reload-plugins`, since you cannot type either;
- to type `/orchestra:status` in a session as the first thing to try once yapus is installed: an answer that names orchestra's mode shows that orchestra is loaded;
- that the next step, setting up the machine and a repository, is on https://yapus.dev/quick-start for them to take.
