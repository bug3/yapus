---
paths:
  - "**/*.ts"
  - "package.json"
---

# Test loop

- While editing, run the test files you work on with `npm run test:files -- <files>`.
- Before a commit, run `npm run test:affected` on the tree you will commit, and commit only when it passes: it checks the types, lints and runs the test files the change can affect. Give a plan and each of its slices this oracle, a slice with `-- --base <the commit it started from>`. The versions tests read commits, so from the first committed change of a plugin until its version raise is committed, run it as `YAPUS_VERSIONS_BASE=HEAD npm run test:affected`.
- After a branch's last commit and before its push, run `npm run test:files -- tests/repository/versions/versions.test.ts`: it reads the commits, so a run before them cannot see a missing version raise.
- Leave the whole `npm test` to CI, which runs it on every pull request; run it yourself only when the person asks.
