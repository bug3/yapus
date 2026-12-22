---
paths:
  - "hooks/ordo/repo/files/**"
---

# Delivered checks

- Before the version commit of a change to a check that `/ordo:repo` delivers into other repositories, run that check read-only over every repository on your machine that uses it, and tell the person, per repository, its exit code and each failure, as a true violation, a gap of the check or a name the repository chose.
