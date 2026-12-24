---
title: ordo
description: How ordo installs the yapus standards and git hooks on the machine and the yapus setup in a repository, and what its hooks refuse
---

## ordo

ordo installs the yapus standards and git hooks on the machine and the yapus setup in a repository; `/ordo:upgrade` and `/ordo:repo` bring them up to the plugin's version. A standard is a file of numbered rules, such as `CODE-4`; every standard but PRINCIPLES.md names the file paths it applies to. Claude Code loads such a standard by itself when its Read tool, or a `cat` command of its shell, opens a matching file inside the folder the session started in. For a file read through the shell in another way, or in a worktree beside the checkout, it loads none. There orchestra puts the standards that cover a task's files into the prompt of a `builder` and a `finisher`, and its rules have the main agent read those that cover a file before it changes the file.

`/ordo:machine` writes the standards into `~/.claude/rules/yapus/ordo/` and the git hooks into `~/.yapus/ordo/hooks/git`. It sets the global `core.hooksPath` to those hooks when it is unset, refuses when another one is set, and prints the steps that undo it.

At the start of every session, ordo reports when it is not installed on the machine or when the installed version differs from the plugin's; it updates nothing itself.

During a session, ordo refuses a Write or Edit that puts a Unicode dash other than the ASCII hyphen into a Markdown file, except into a deep-dive research file, `.yapus/plans/<YYYY-MM>/<topic>/research/<digest>.md` in the session's project, whose dashes come from the sources it quotes.

`/ordo:exclude` turns ordo off in the session's project and its worktrees: it adds the repository's root to `~/.yapus/ordo/excluded.json` and a `claudeMdExcludes` entry for the ordo standards to the project's `.claude/settings.local.json`. There the git hooks check no subject or branch and add no trailer, the repository's own hooks still run, the dashes check and the line with the commit subject's rule are off, and orchestra judges no `gh pr create` or `gh issue create` form. `/ordo:include` takes both out.

### Standards

| File | Subject |
| --- | --- |
| [ACTIONS.md](standards/ACTIONS.md) | GitHub Actions workflows |
| [BASH.md](standards/BASH.md) | bash scripts |
| [CODE.md](standards/CODE.md) | command-line programs |
| [DATA.md](standards/DATA.md) | JSON, YAML and TOML files |
| [ENGINEERING.md](standards/ENGINEERING.md) | modules, types and boundaries |
| [GIT.md](standards/GIT.md) | commit scopes |
| [GO.md](standards/GO.md) | Go code |
| [IDENTIFIERS.md](standards/IDENTIFIERS.md) | machine identifiers and text for humans |
| [INSTRUCTIONS.md](standards/INSTRUCTIONS.md) | instruction files for agents |
| [MARKDOWN.md](standards/MARKDOWN.md) | Markdown prose |
| [NAMES.md](standards/NAMES.md) | file and folder names |
| [PRINCIPLES.md](standards/PRINCIPLES.md) | principles for every change |
| [PYTHON.md](standards/PYTHON.md) | Python code |
| [REPOSITORY.md](standards/REPOSITORY.md) | technology choice and repository layout |
| [TERMS.md](standards/TERMS.md) | words for the human and the AI |
| [TESTS.md](standards/TESTS.md) | tests |
| [TYPESCRIPT.md](standards/TYPESCRIPT.md) | TypeScript code |

### Git Hooks

The commit hook refuses a subject that is not `type(scope): verb ...` with each word listed in a catalog, or that is longer than 72 characters. The type and verb catalogs ship with the hooks (`hooks/shared/catalogs/`); the scopes come from the repository's `.claude/yapus/ordo/scopes.json`, and a repository without one accepts any scope of the form. A `!` before the colon marks a breaking change.

At the start of a session, ordo gives the main agent this rule in one line, with the listed words and a bound of 9 words after the colon. orchestra gives the same line to a `finisher` and a `plan-writer`. A project without a scope catalog gets the line once the hooks are installed on the machine.

Two subjects from this repository's history that pass:

```text
docs(readme): add the prompt log and its recall
refactor(ordo)!: rename the landmark plugin to ordo
```

The subject `update the readme` is refused with:

```text
yapus subject: "update the readme" is not in the form "type(scope): verb ...", such as "feat(hooks): add a check"; rewrite the subject
```

The repository's own `commit-msg` hook, which the global hooks path hides, runs after the yapus check, and its refusal stops the commit too.

Where Node is not on `PATH`, as in some graphical Git clients, the hook warns and lets the commit through unchecked; the repository's own hook still runs.

When an agent runs git (`CLAUDECODE=1`), a commit subject that passes gets the trailers `Assisted-by: Claude Code` and `Co-authored-by: yapus <noreply@yapus.dev>`, and git refuses a new branch not named `<type>/<slug>`: the type from `hooks/shared/catalogs/types.json`, the slug of lowercase letters and digits with a single hyphen between words, at most 50 characters.

### Repository Setup

`/ordo:repo` writes the yapus repository setup into the repository at the root of the session. Every install writes the workflow `.github/workflows/yapus.yml`, the scope catalog `.claude/yapus/ordo/scopes.json`, the name check `.claude/yapus/ordo/check-names.sh` and the chosen language in `.claude/yapus/ordo/language`.

| Argument | Writes | Next steps it prints |
| --- | --- | --- |
| `typescript`, the default | the ESLint and TypeScript base under `.claude/yapus/ordo/`, the root `eslint.config.ts` and `tsconfig.json` that build on it, the `check` script with the name check, the `test` script, the pinned devDependencies and `"type": "module"` in `package.json` | `npm install`, `npm test` |
| `go`, with `go.mod` at the root | the golangci-lint config `.golangci.yml` and the name check step in the workflow | the pinned golangci-lint install, the Go checks |

For TypeScript it removes the old ESLint config files and packages. It never runs `npm` or golangci-lint.

In a repository that carries its stamp (`.claude/yapus/ordo/version`), plain `/ordo:repo` upgrades only yapus's own files to the plugin's version, in the recorded language, and refuses an argument that names another language. The root files, `scripts.test` and the scope catalog belong to the project.

The command writes nothing while a path it would write or remove has an uncommitted change, and it prints the git steps that undo it.

### Commands

| Command | Effect |
| --- | --- |
| `/ordo:machine` | standards into `~/.claude` and git hooks into `~/.yapus`, once per machine |
| `/ordo:upgrade` | installed standards and git hooks up to the plugin's version |
| `/ordo:repo` | TypeScript setup of a new repository, upgrade of a set-up one in its recorded language |
| `/ordo:repo go` | Go setup of a new repository |
| `/ordo:exclude` | ordo off in the session's project and its worktrees |
| `/ordo:include` | ordo back on there |
