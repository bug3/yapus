import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getOthersSkip,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/bash/get-others-skip.ts';
import {
  guardReasons,
} from '../../../../../../../hooks/claude/autonomia/afk/guard/bash/guard-reasons.ts';
import { readLineCommand } from './read-line-command.ts';

const { others } = guardReasons;

test('skips every command that sends a change off the machine', () => {
  const cases: readonly (readonly [string, string])[] = [
    ['git push', others.gitPush],
    ['git push --dry-run', others.gitPush],
    ['git -C repo push origin main', others.gitPush],
    ['git send-email HEAD~1', others.gitSendEmail],
    ['gh pr create --title list', others.gh],
    ['gh issue comment 3 --body view', others.gh],
    ['gh pr merge 3', others.gh],
    ['gh api -X POST repos/o/r/issues', others.ghApi],
    ['gh api --method=DELETE repos/o/r', others.ghApi],
    ['gh api repos/o/r/issues -f title=x', others.ghApi],
    ['gh api repos/o/r -Fbody=@f', others.ghApi],
    ['gh api graphql --raw-field query=x', others.ghApi],
    ['gh api repos/o/r --input body.json', others.ghApi],
    ['npm publish', others.publish],
    ['pnpm publish --access public', others.publish],
    ['yarn npm publish', others.publish],
    ['cargo publish', others.publish],
    ['ssh host ls', others.ssh],
    ['scp a.txt host:dir/', others.remoteCopy],
    ['rsync -av --exclude x d/ user@host:d/', others.remoteCopy],
    ['rsync -a d/ rsync://host/d/', others.remoteCopy],
    ['curl -X POST https://e.invalid', others.upload],
    ['curl -sXPUT https://e.invalid', others.upload],
    ['curl -X HEAD https://e.invalid', others.upload],
    ['curl -d a=1 https://e.invalid', others.upload],
    ['curl -sSd a=1 https://e.invalid', others.upload],
    ['curl --data-raw a https://e.invalid', others.upload],
    ['curl --json {} https://e.invalid', others.upload],
    ['curl -F f=@a https://e.invalid', others.upload],
    ['curl --form-string a=b https://e.invalid', others.upload],
    ['curl -T a.txt https://e.invalid', others.upload],
    ['curl -X "$M" https://e.invalid', others.upload],
    ['wget --post-data=a https://e.invalid', others.upload],
    ['wget --body-file f https://e.invalid', others.upload],
    ['wget --method=PUT https://e.invalid', others.upload],
    ['docker push image', others.dockerPush],
    ['docker image push image', others.dockerPush],
    ['gh label create status', others.gh],
    ['gh variable set list', others.gh],
    ['gh workflow run deploy.yml', others.gh],
    ['gh workflow run checks', others.gh],
    ['gh workflow run status --ref main', others.gh],
    ['gh pr merge list', others.gh],
    ['gh pr checkout status', others.gh],
    ['gh pr co list', others.gh],
    ['gh release delete view', others.gh],
    ['gh repo deploy-key add list', others.gh],
    ['gh run rerun 9', others.gh],
  ];

  for (const [line, reason] of cases) {
    assert.equal(getOthersSkip(readLineCommand(line)), reason, line);
  }
});

test('passes reads and commands that send nothing off the machine', () => {
  const lines: readonly string[] = [
    'git status',
    'git log --grep push',
    'git checkout -b push',
    'gh',
    'gh --version',
    'gh pr view 3',
    'gh pr list',
    'gh status',
    'gh pr diff 3',
    'gh pr checks 3',
    'gh run view 9 --log',
    'gh repo deploy-key list',
    'gh repo gitignore view Node',
    'gh search issues "stdin hang" --repo o/r',
    'gh search prs merge',
    'gh run view 9',
    'gh workflow list',
    'gh workflow view checks',
    'gh pr status',
    'gh release view v1',
    'gh -R o/r pr view 3',
    'gh pr list --state merged',
    'gh api repos/o/r',
    'gh api -X GET repos/o/r --jq .name',
    'npm test',
    'cargo build',
    'scp host:a.txt .',
    'rsync -a d/ e/',
    'curl -s https://e.invalid',
    'curl -fsSL -o out https://e.invalid',
    'curl -X get https://e.invalid',
    'curl -H "X-A: d" https://e.invalid',
    'wget https://e.invalid',
    'docker build .',
    'echo git push',
  ];

  for (const line of lines) {
    assert.equal(getOthersSkip(readLineCommand(line)), undefined, line);
  }
});
