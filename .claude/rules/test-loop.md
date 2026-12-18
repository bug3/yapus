---
paths:
  - "**/*.ts"
  - "package.json"
---

# Test loop

- While editing a slice, run the test files its plan names with `npm run test:files -- <files>`.
- After the last edit, run the whole `npm test` on the tree you will commit, and commit only when it passes.
