import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { DASHES } from '../../../../hooks/claude/dashes/findings/get-dash-lines.ts';
import { makeListingHome } from '../../../helpers/exclusion/make-listing-home.ts';
import { makeTempDir } from '../../../helpers/make-temp-dir.ts';
import { makeTempRepo } from '../../../helpers/make-temp-repo.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const PLUGIN = join(ROOT, 'plugins', 'ordo');
const RUN_DASHES = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/dashes';
// The step exits 0 on a payload of at most 65535 bytes (the count takes in
// the dot after it) that holds no judged dash and no JSON \u escape, which
// could decode to one; any other goes to run.sh as read. Before it reads
// stdin it turns xtrace and allexport off, with no trace of its own, and
// unsets p, so neither an option nor a p the environment exports traces the
// payload or carries it into the environment of run.sh, which a large
// payload would stop from starting.
const DASH_PATTERNS: readonly string[] = DASHES.map(
  (codePoint) => `*${ String.fromCodePoint(codePoint) }*`,
);
// It matches bytes, in the C locale, and gives run.sh the LC_ALL it was given.
// A capture whose cat fails hands the stdin left on to run.sh.
const STEP = '{ set +ax; } 2>/dev/null; '
  + 'unset -v p q; if p=$(cat && echo .); then q=${LC_ALL+.}${LC_ALL-}; LC_ALL=C; '
  + '[ ${#p} -gt 65536 ] || case $p in '
  + `${ ["*'\\u'*", ...DASH_PATTERNS].join(' | ') }) ;; *) exit 0 ;; esac; `
  + 'p=${p%.}; case $q in .*) LC_ALL=${q#.} ;; *) unset -v LC_ALL ;; esac; '
  + 'printf \'%s\' "$p" | ';
const COMMAND = `${ STEP }${ RUN_DASHES }; else ${ RUN_DASHES }; fi`;
// Multibyte locales that are not UTF-8, in which a dash's bytes can straddle
// two characters: those this machine has, by the name it lists (glibc lists
// zh_CN.gbk), none without a locale command.
const LOCALES_LISTED = spawnSync('locale', ['-a'], { encoding: 'utf8' });
const INSTALLED_LOCALES: readonly string[] = LOCALES_LISTED.error === undefined
  ? LOCALES_LISTED.stdout.split('\n')
  : [];
const BYTE_SPLIT_LOCALES: readonly string[] = ['zh_cn.gbk', 'zh_cn.gb18030', 'ja_jp.sjis']
  .flatMap((name) => INSTALLED_LOCALES.filter((listed) => listed.toLowerCase() === name));
const SHELLS: readonly string[] = ['bash', '/bin/sh', 'zsh'].filter(
  (shell) => spawnSync(shell, ['-c', 'exit 0']).status === 0,
);
const STAND_IN_STDERR = 'ran claude/dashes\n';
// Under the step's bound.
const MIDDLE_WRITE_BYTES = 60000;
// More than a program's arguments and environment may hold: 1 MiB on macOS,
// 128 KiB for one string on Linux.
const ARGUMENTS_LIMIT_BYTES = 1100 * 1024;
// Text of a Write that no trace may hold.
const PRIVATE_TEXT = 'a private line of the Write';
// The shell options under which a shell traces or exports each assignment.
const PAYLOAD_OPTIONS = ['xtrace', 'allexport'] as const;
const NOT_JSON = 'not json\n';
const NOT_JSON_MESSAGE = 'yapus dashes: cannot judge: stdin is not JSON; '
  + 'the call is blocked until the payload is valid\n';
const OTHER_TOOL_MESSAGE = 'yapus dashes: cannot judge: tool_name "Read" is not one of '
  + 'Write, Edit; the call is blocked until the payload is valid\n';
const CHECK_COMMAND =
  'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/ordo/check "${CLAUDE_PLUGIN_ROOT}"';
const SCOPES_COMMAND = 'bash "${CLAUDE_PLUGIN_ROOT}/runtime/run.sh" claude/ordo/scopes';
const SUBPROCESS_TIMEOUT_MS = 10000;
const OTHER_ROOT = '/nowhere/other';
// Sorts before any temporary directory, so a list that ends with it is unsorted.
const INVALID_ORDER_ROOT = '/a/one';
const DASH_FINDING = 'yapus dashes: /r/a.md:1: U+2014; use the ASCII hyphen\n';
const EM_DASH = String.fromCodePoint(0x2014);
const EM_DASH_WRITE = JSON.stringify({
  tool_name: 'Write',
  tool_input: { file_path: '/r/a.md', content: `a ${ EM_DASH } b\n` },
});
// Over the pipe buffer, so a hook that exits without reading it breaks the pipe.
const LARGE_WRITE_BYTES = 1024 * 1024;

test('registers the session check, the scope catalog and the dashes hook', () => {
  const hooks: unknown = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8'));

  assert.deepEqual(hooks, {
    hooks: {
      SessionStart: [
        {
          matcher: 'startup|resume|clear|compact|fork',
          hooks: [
            { type: 'command', command: CHECK_COMMAND, timeout: 30 },
            { type: 'command', command: SCOPES_COMMAND, timeout: 30 },
          ],
        },
      ],
      PreToolUse: [
        {
          matcher: 'Write|Edit',
          hooks: [{ type: 'command', command: COMMAND, timeout: 10, onFailure: 'block' }],
        },
      ],
    },
  });
});

test('links the plugin runtime to the repository hooks', () => {
  assert.equal(realpathSync(join(PLUGIN, 'runtime')), realpathSync(join(ROOT, 'hooks')));
});

test('exits 2 when the registered command runs on a Write that adds a dash', (t) => {
  const commandRun = runRegisteredCommand(t, makeTempDir(t));

  assert.deepEqual([commandRun.status, commandRun.stderr], [2, DASH_FINDING]);
});

test('exits 0 on a Write that adds a dash in a project on the exclusion list', (t) => {
  const project = makeTempRepo(t);
  const home = makeListingHome(t, [realpathSync(project)]);
  const commandRun = runRegisteredCommand(t, home, { project });

  assert.deepEqual([commandRun.status, commandRun.stderr], [0, '']);
});

test('reads a Write larger than the pipe buffer and exits 0 in a listed project', (t) => {
  const project = makeTempRepo(t);
  const home = makeListingHome(t, [realpathSync(project)]);
  const content = `${ 'a'.repeat(LARGE_WRITE_BYTES) }${ EM_DASH }\n`;
  const stdinText = JSON.stringify({
    tool_name: 'Write',
    tool_input: { file_path: '/r/a.md', content },
  });
  const commandRun = runRegisteredCommand(t, home, { project, stdinText });

  assert.deepEqual([commandRun.error, commandRun.status, commandRun.stderr], [undefined, 0, '']);
});

test('exits 2 on a Write that adds a dash in a project off the exclusion list', (t) => {
  const home = makeListingHome(t, [OTHER_ROOT]);
  const commandRun = runRegisteredCommand(t, home, { project: makeTempRepo(t) });

  assert.deepEqual([commandRun.status, commandRun.stderr], [2, DASH_FINDING]);
});

test('exits 2 with the finding when the project directory does not exist', (t) => {
  const home = makeListingHome(t, [OTHER_ROOT]);
  const commandRun = runRegisteredCommand(t, home, { project: join(makeTempDir(t), 'missing') });

  assert.deepEqual([commandRun.status, commandRun.stderr], [2, DASH_FINDING]);
});

test('exits 2 with the finding in a project when there is no exclusion list', (t) => {
  const commandRun = runRegisteredCommand(t, makeTempDir(t), { project: makeTempRepo(t) });

  assert.deepEqual([commandRun.status, commandRun.stderr], [2, DASH_FINDING]);
});

test('exits 2 with the finding when the exclusion list is invalid', (t) => {
  const project = makeTempRepo(t);
  const home = makeListingHome(t, [realpathSync(project), INVALID_ORDER_ROOT]);
  const commandRun = runRegisteredCommand(t, home, { project });

  assert.deepEqual([commandRun.status, commandRun.stderr], [2, DASH_FINDING]);
});

// The stand-in run.sh blocks, as run.sh does with no Node or one older than
// 24, so a call that adds no dash passes with an install that cannot judge.
test('exits 0 in the shell, without run.sh, on a payload with no judged dash', (t) => {
  const payloads = [
    makeWrite('# Notes\n\nRun the tests - all of them.\n'),
    makeWrite('a'.repeat(MIDDLE_WRITE_BYTES)),
    JSON.stringify({
      tool_name: 'Edit',
      tool_input: { file_path: '/r/a.md', old_string: 'a', new_string: 'b - c' },
    }),
    NOT_JSON,
    '',
  ];
  const registered = getRegisteredCommand();

  for (const shell of SHELLS) {
    for (const stdinText of payloads) {
      const standIn = makeStandInPlugin(t);
      const commandRun = runCommand(t, registered, { plugin: standIn, shell, stdinText });

      const isRun = existsSync(join(standIn, 'stdin'));

      assert.deepEqual(
        [commandRun.error, commandRun.status, commandRun.stderr, isRun],
        [undefined, 0, '', false],
        `${ shell } on ${ stdinText.slice(0, 80) }`,
      );
    }
  }
});

test('hands each judged dash, plain or escaped, on to run.sh byte for byte', (t) => {
  const payloads = [
    ...getDashPayloads(),
    `${ makeWrite(`a${ EM_DASH }`) }\n\n`,
    `not json ${ EM_DASH }`,
    makeWrite('a'.repeat(LARGE_WRITE_BYTES)),
    makeWrite(`${ 'a'.repeat(LARGE_WRITE_BYTES) }${ EM_DASH }`),
  ];
  const registered = getRegisteredCommand();

  for (const shell of SHELLS) {
    for (const stdinText of payloads) {
      const standIn = makeStandInPlugin(t);
      const commandRun = runCommand(t, registered, { plugin: standIn, shell, stdinText });

      assert.deepEqual(
        [commandRun.status, commandRun.stderr, readFileSync(join(standIn, 'stdin'), 'utf8')],
        [2, STAND_IN_STDERR, stdinText],
        `${ shell } on ${ stdinText.slice(0, 80) }`,
      );
    }
  }
});

test('answers as the dashes hook alone does wherever the shell step answers', (t) => {
  const payloads = [
    ...getDashPayloads(),
    makeWrite('# Notes\n\nRun the tests - all of them.\n'),
    makeWrite('a'.repeat(MIDDLE_WRITE_BYTES)),
    makeWrite(`${ 'a'.repeat(LARGE_WRITE_BYTES) }${ EM_DASH }`),
    `not json ${ EM_DASH }`,
  ];

  for (const stdinText of payloads) {
    const answers = [getRegisteredCommand(), RUN_DASHES].map((command) => {
      const commandRun = runCommand(t, command, { plugin: PLUGIN, shell: 'bash', stdinText });

      return [commandRun.status, commandRun.stdout, commandRun.stderr];
    });

    assert.deepEqual(answers[0], answers[1], stdinText.slice(0, 80));
  }
});

// Answers the step changes on stdin Claude Code does not send: text that is
// not JSON, or JSON that is not a Write or an Edit, holding no dash.
test('exits 0 on stdin that is not a Write or an Edit and holds no dash', (t) => {
  const payloads = [NOT_JSON, JSON.stringify({ tool_name: 'Read', tool_input: {} })];
  const answers = payloads.map((stdinText) =>
    [getRegisteredCommand(), RUN_DASHES].map((command) => {
      const commandRun = runCommand(t, command, { plugin: PLUGIN, shell: 'bash', stdinText });

      return [commandRun.status, commandRun.stderr];
    }));

  assert.deepEqual(answers, [
    [[0, ''], [2, NOT_JSON_MESSAGE]],
    [[0, ''], [2, OTHER_TOOL_MESSAGE]],
  ]);
});

// A p the environment exports would carry the payload into the environment
// of run.sh, which a payload past the limit of arguments stops from starting.
test('exits 2 with the finding on a large Write that adds a dash with p exported', (t) => {
  const stdinText = makeWrite(`${ 'a'.repeat(ARGUMENTS_LIMIT_BYTES) }${ EM_DASH }`);
  const commandRun = runCommand(t, getRegisteredCommand(), {
    plugin: PLUGIN,
    shell: 'bash',
    stdinText,
    env: { p: 'exported' },
  });

  assert.deepEqual([commandRun.status, commandRun.stderr], [2, DASH_FINDING]);
});

// In GBK, あ (E3 81 82) before U+05BE (D6 BE) groups as E3 81, 82 D6, BE E3,
// so a shell matching characters misses the dash, and the same holds for the
// backslash of a \u escape after it.
test('hands a judged dash on to run.sh in a multibyte locale that is not UTF-8', {
  skip: BYTE_SPLIT_LOCALES.length === 0 && 'no such locale installed',
}, (t) => {
  const payloads = [makeWrite('あ־あ'), makeWrite('あ').replace('あ', 'あ\\u2014')];

  for (const locale of BYTE_SPLIT_LOCALES) {
    for (const shell of SHELLS) {
      for (const stdinText of payloads) {
        const standIn = makeStandInPlugin(t);
        const commandRun = runCommand(t, getRegisteredCommand(), {
          plugin: standIn,
          shell,
          stdinText,
          env: { LC_ALL: locale },
        });

        assert.deepEqual(
          [commandRun.status, commandRun.stderr, readFileSync(join(standIn, 'stdin'), 'utf8')],
          [2, STAND_IN_STDERR, stdinText],
          `${ shell } in ${ locale } on ${ stdinText }`,
        );
      }
    }
  }
});

test('gives run.sh the LC_ALL the environment holds, or none', (t) => {
  const root = makeTempDir(t);
  const baseEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name !== 'LC_ALL'),
  );

  mkdirSync(join(root, 'runtime'));
  writeFileSync(join(root, 'runtime', 'run.sh'), 'printf \'%s\' "${LC_ALL-none}" >&2\nexit 2\n');

  for (const shell of SHELLS) {
    const answers = [{}, { LC_ALL: 'POSIX' }].map((localeEnv) =>
      spawnSync(shell, ['-c', getRegisteredCommand()], {
        encoding: 'utf8',
        env: { ...baseEnv, ...localeEnv, CLAUDE_PLUGIN_ROOT: root },
        input: EM_DASH_WRITE,
        timeout: SUBPROCESS_TIMEOUT_MS,
      }).stderr);

    assert.deepEqual(answers, ['none', 'POSIX'], shell);
  }
});

// The step turns xtrace and allexport off before it reads stdin, so the
// payload reaches no trace, and run.sh starts with a payload past the limit
// of arguments.
for (const option of PAYLOAD_OPTIONS) {
  for (const shell of SHELLS) {
    test(`exits 2 with the finding on a large Write with ${ option } on under ${ shell }`, (t) => {
      const stdinText = makeWrite(
        `${ PRIVATE_TEXT }${ 'a'.repeat(ARGUMENTS_LIMIT_BYTES) }${ EM_DASH }`,
      );
      const commandRun = runCommand(t, getRegisteredCommand(), {
        plugin: PLUGIN,
        shell,
        stdinText,
        option,
      });

      assert.deepEqual(
        [commandRun.status, commandRun.stdout, commandRun.stderr],
        [2, '', DASH_FINDING],
      );
    });
  }
}

// When cat reads part of stdin and fails, the command blocks the call at exit
// 2 with the dashes hook's message for stdin that is not JSON.
for (const shell of SHELLS) {
  test(`exits 2 as on stdin that is not JSON when cat reads part of it under ${ shell }`, (t) => {
    const commandRun = runCommand(t, getRegisteredCommand(), {
      plugin: PLUGIN,
      shell,
      stdinText: makeWrite(`${ 'a'.repeat(100) }${ EM_DASH }`),
      env: { PATH: makeShortCatPath(t) },
    });

    assert.deepEqual([commandRun.status, commandRun.stderr], [2, NOT_JSON_MESSAGE]);
  });
}

// When cat reads the first 50 bytes of stdin and fails, run.sh gets the bytes
// after them, byte for byte.
for (const shell of SHELLS) {
  test(`hands run.sh the stdin after the part cat read before it failed under ${ shell }`, (t) => {
    const stdinText = makeWrite(`${ 'a'.repeat(100) }${ EM_DASH }`);
    const standIn = makeStandInPlugin(t);
    const commandRun = runCommand(t, getRegisteredCommand(), {
      plugin: standIn,
      shell,
      stdinText,
      env: { PATH: makeShortCatPath(t) },
    });

    assert.deepEqual(
      [commandRun.status, readFileSync(join(standIn, 'stdin'), 'utf8')],
      [2, stdinText.slice(50)],
    );
  });
}

test('hands stdin on to run.sh when no cat is on PATH', (t) => {
  const root = makeTempDir(t);

  mkdirSync(join(root, 'runtime'));
  writeFileSync(
    join(root, 'runtime', 'run.sh'),
    'IFS= read -r l\nprintf \'%s\' "$l" >&2\nexit 2\n',
  );

  for (const shell of SHELLS) {
    const commandRun = runCommand(t, getRegisteredCommand(), {
      plugin: root,
      shell,
      stdinText: EM_DASH_WRITE,
      env: { PATH: makeNoCatPath(t) },
    });

    // The shell names the cat it did not find first.
    assert.deepEqual(
      [commandRun.status, commandRun.stderr.endsWith(EM_DASH_WRITE)],
      [2, true],
      shell,
    );
  }
});

// A PATH with no cat: links to the shells and to node alone.
function makeNoCatPath(t: TestContext): string {
  const bin = makeTempDir(t);

  for (const name of ['bash', 'zsh', 'node']) {
    const found = spawnSync('/bin/sh', ['-c', `command -v ${ name }`], { encoding: 'utf8' });

    if (found.status === 0) {
      symlinkSync(found.stdout.trim(), join(bin, name));
    }
  }

  return bin;
}

// A PATH whose first cat copies 50 bytes of its stdin and fails, as a short
// read that ends in an error does, then the PATH of the tests. dd reads one
// byte at a time, so the rest of stdin is left to the next reader.
function makeShortCatPath(t: TestContext): string {
  const bin = makeTempDir(t);

  writeFileSync(join(bin, 'cat'), '#!/bin/sh\ndd bs=1 count=50 2>/dev/null\nexit 1\n', {
    mode: 0o755,
  });

  return `${ bin }:${ process.env.PATH ?? '' }`;
}

// Runs the registered command on stdinText, a Write that adds a dash unless
// given, with home as HOME and project, when given, as the session's project
// directory.
function runRegisteredCommand(
  t: TestContext,
  home: string,
  { project, stdinText = EM_DASH_WRITE }: { project?: string; stdinText?: string } = {},
) {
  const tempDir = makeTempDir(t);
  const sessionEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name !== 'CLAUDE_PROJECT_DIR'),
  );
  const projectEnv = project === undefined ? {} : { CLAUDE_PROJECT_DIR: project };

  return spawnSync('bash', ['-c', getRegisteredCommand()], {
    encoding: 'utf8',
    env: { ...sessionEnv, ...projectEnv, CLAUDE_PLUGIN_ROOT: PLUGIN, HOME: home, TMPDIR: tempDir },
    input: stdinText,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// Runs command under shell, started with option when given, on stdinText with
// plugin as the plugin root and the variables of env, in a session with no
// project directory and no exclusion list.
function runCommand(
  t: TestContext,
  command: string,
  { plugin, shell, stdinText, env = {}, option }: {
    plugin: string;
    shell: string;
    stdinText: string;
    env?: Readonly<Record<string, string>>;
    option?: string;
  },
) {
  const sessionEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name !== 'CLAUDE_PROJECT_DIR'),
  );
  const options = option === undefined ? [] : ['-o', option];

  return spawnSync(shell, [...options, '-c', command], {
    encoding: 'utf8',
    env: {
      ...sessionEnv,
      ...env,
      CLAUDE_PLUGIN_ROOT: plugin,
      HOME: makeTempDir(t),
      TMPDIR: makeTempDir(t),
    },
    input: stdinText,
    maxBuffer: 4 * LARGE_WRITE_BYTES,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// A plugin whose runtime/run.sh keeps its stdin in the plugin's stdin file
// and blocks, naming its program. It keeps stdin with the system's cat, which
// a cat first on a test's PATH does not replace.
function makeStandInPlugin(t: TestContext): string {
  const root = makeTempDir(t);

  mkdirSync(join(root, 'runtime'));
  writeFileSync(
    join(root, 'runtime', 'run.sh'),
    'command -p cat >"$(dirname "$0")/../stdin"\nprintf \'ran %s\\n\' "$1" >&2\nexit 2\n',
  );

  return root;
}

// A Write of content to a markdown file.
function makeWrite(content: string): string {
  return JSON.stringify({ tool_name: 'Write', tool_input: { file_path: '/r/a.md', content } });
}

// For each judged dash, a Write that adds it, then the same Write with the
// dash as a JSON escape in lowercase and in uppercase hexadecimal.
function getDashPayloads(): string[] {
  return DASHES.flatMap((codePoint) => {
    const dash = String.fromCodePoint(codePoint);
    const write = makeWrite(`a ${ dash } b\n`);
    const digits = dash.split('').map((unit) => unit.charCodeAt(0).toString(16).padStart(4, '0'));
    const lower = digits.map((unit) => `\\u${ unit }`).join('');
    const upper = digits.map((unit) => `\\u${ unit.toUpperCase() }`).join('');

    return [write, write.replace(dash, lower), write.replace(dash, upper)];
  });
}

// The command string of the hooks.json entry, as the harness would run it.
function getRegisteredCommand(): string {
  const hooksText = readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8');
  const commandJson = /"command": ("(?:[^"\\]|\\.)*claude\/dashes; fi")/.exec(hooksText)?.[1] ?? '""';
  const command: unknown = JSON.parse(commandJson);

  return typeof command === 'string' ? command : '';
}
