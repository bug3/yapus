---
paths:
  - "**/*.ts"
  - "package.json"
---

# Test loop

- While editing a slice, run the test files its plan names with `npm run test:files -- <files>`.
- Give a slice of a plan this oracle, and run it after the slice's last edit on the tree you will commit: `npx tsc -p . && npx eslint --max-warnings 0 --flag unstable_native_nodejs_ts_config . && npm run test:files -- <the slice's test files>`; commit only when it passes.
- Run the whole `npm test` once on the tip that holds every slice of the plan, and for a change outside a plan on the tree you will commit.
