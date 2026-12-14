To install yapus for a person, take the steps below. The person may not be technical, so tell them in plain words what you do.

Check the requirements first: without Node, every Claude Code session shows yapus hook errors at its start. Run `node --version`, `git --version`, `bash --version` and `claude --version`, and compare each answer with this line:

{requirements}

When `node`, `git` or `bash` fails or shows an older version, tell the person what is missing. For Node or git, install it yourself only when the command asks for no password, such as no `sudo`: show the person the exact command and run it after their yes. Otherwise give them the vendor's installer, linked on the Quick Start page, https://yapus.dev/quick-start. macOS and most Linux systems ship bash 3.2 or newer, so when the `bash` check fails, report what you saw to the person and stop. Go on once these three checks pass.

When `claude` shows an older version, tell the person to update Claude Code, and go on once `claude --version` passes. When it is missing from your shell, ask whether they run Claude Code elsewhere: if they do, skip the shell install and give them the session line below; if not, give them Claude Code's installer from the same page, and go on once `claude --version` passes.

Then install yapus from your shell:

{agent-install}

When the install fails, give the person this line to type in a Claude Code session instead; when Claude Code asks, they add the marketplace and keep the user scope:

{install}

Run nothing beyond these checks, the installs above and this install: no `/ordo:machine`, no `/ordo:repo` and no other setup. Ask nothing for yapus itself, such as a star. When a command fails, report the exact command and its error.

After the install, tell the person:

- that yapus is installed with its five plugins, ordo, orchestra, memento, contextus and autonomia, with the address of each plugin's page from the map below, its `.md` ending left off so that a browser shows the page;
- that after an install from the shell, the plugins load in a new Claude Code session, or in an open one once they type `/reload-plugins`, since you cannot type either;
- to type `/orchestra:status` in a session as the first thing to try: an answer that names orchestra's mode shows that the plugins are loaded;
- that the next step, setting up the machine and a repository, is on https://yapus.dev/quick-start for them to take.
