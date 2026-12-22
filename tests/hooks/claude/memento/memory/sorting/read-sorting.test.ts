import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  readSorting,
} from '../../../../../../hooks/claude/memento/memory/sorting/read-sorting.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const PATHS = { memory: '/p/.yapus/memory', personRules: '/h/.claude/.yapus/memory/rules' };

test('reads the approved order with each path in the places of its placeholder', () => {
  assert.deepEqual(readSorting(PATHS), {
    kind: 'text',
    text: [
      'A fact with no action to take: save nothing when the repository, git or a memory file already holds it, else take the first of steps 6 to 8 that fits. A lesson takes steps 1 to 5 only: write it as "When <situation>: <action>", then complete "next time <situation>, I meet this through <channel>" with the first channel, in this order, that can carry it: a check; a text loaded by its path or task; a rule handed at its call by its event: line; the list at the session\'s start. When a rule already answers a correction, stop sorting: move the rule to the next channel that can carry it when it had not reached you, and record home nothing with its path in the reason when you had read it and did not follow it, since another channel would not have helped. Otherwise take the first step that fits.',
      '1. Nothing: the repository, git, a rule or the corrected row itself already holds it, it will not recur, obeying it would cost more than the mistake, or no channel can carry it. Repair a wrong or unread holder in place.',
      '2. A check: a program can tell the violation from valid work, and you can write the failing input now. Not for judgment: a check holds the form of a branch name, while whether the name says the work goes to step 3.',
      '3. The repository\'s own text: an agent on a fresh clone without .yapus would make the same mistake because of what this repository requires or ships, and a text of this repository can hold the fix. Not for the person\'s own word for a feature, or a trait of their machine or tools: that is step 5.',
      '4. This project\'s memory: the lesson is about acting in this project and is false or empty with the project\'s nouns removed: /p/.yapus/memory/rules/<name>.md. Not when it would hold in another repository of the person\'s: that is step 5.',
      '5. The person\'s rules: the lesson holds beyond this project: <name>.md in /h/.claude/.yapus/memory/rules. Not for a step of a text the repository ships, such as a command\'s own steps: that is step 3.',
      'For steps 2 and 3: when the task you are on commits to this repository, make the change its own commit there; otherwise write it to /p/.yapus/memory/work/<name>.md. For step 3, list the repository\'s instruction holders among CLAUDE.md, .claude/rules/, agent, skill and command texts, docs and standards; change the narrowest one that loads when the lesson applies, of a kind the repository already has, and edit the sentence that failed before you add one; CLAUDE.md takes only a lesson every task needs. Ask the person before you add a standard or the first file of a kind the repository lacks: meanwhile write it to /p/.yapus/memory/work/<name>.md with the question, ask in the same message, and make the change when the person agrees.',
      'For steps 4 and 5, save now without asking; when a rule has the same situation, rewrite that file; keep the description within 150 characters and the group within its share at the session\'s start; merge or shorten rules until it is, and remove one only with the person\'s ok. Give a rule whose situation is a gh command or an agent launch a frontmatter line event: "gh <group> <action>" or event: "launch <agent type>".',
      '6. Every session needs it: keep it in auto memory with a top-level frontmatter line every-session: "<why every session needs it>" and state it in its MEMORY.md line.',
      '7. It can end, as open or deferred work does: /p/.yapus/memory/work/<name>.md, one file per item; for an item with a plan write what, why and when it was deferred and a frontmatter line plan: "<path of its plan.md>", and copy no slice state.',
      '8. Anything else: /p/.yapus/memory/reference/<name>.md.',
      'Start every memory file with frontmatter description: "<what it holds and when to read it>", for a rule "When <situation>: <action>"; <name> is lowercase letters, digits and hyphens.',
    ].join('\n'),
  });
});

test('names an unknown directory for the person\'s rules when none is given', () => {
  const sorting = readSorting({ ...PATHS, personRules: undefined });

  assert.ok(sorting.kind === 'text');
  assert.match(
    sorting.text,
    /^5\. The person's rules: the lesson holds beyond this project: <name>\.md in an unknown directory: leave the source in place until HOME is an absolute path, and CLAUDE_CONFIG_DIR too when it is set\. Not for /mu,
  );
});

test('keeps a dollar sign of the memory path as it is', () => {
  const sorting = readSorting({ ...PATHS, memory: '/p$&/.yapus/memory' });

  assert.ok(sorting.kind === 'text');
  assert.match(sorting.text, /^8\. Anything else: \/p\$&\/\.yapus\/memory\/reference\/<name>\.md\.$/mu);
});

test('keeps a dollar sign of the person\'s rules as it is', () => {
  const sorting = readSorting({ ...PATHS, personRules: '/h$&/rules' });

  assert.ok(sorting.kind === 'text');
  assert.match(sorting.text, / <name>\.md in \/h\$&\/rules\. Not for /u);
});

test('fails on a text file that is not on disk', (t) => {
  const sorting = readSorting(PATHS, join(makeTempDir(t), 'gone.md'));

  assert.ok(sorting.kind === 'failure');
  assert.match(sorting.detail, /^cannot read .*gone\.md: ENOENT/u);
});
