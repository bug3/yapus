import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';
import { getPluginOrderProblems } from './get-plugin-order-problems.ts';

const MARKETPLACE = `{
  "plugins": [
    {
      "name": "ordo"
    },
    {
      "name": "memento"
    },
    {
      "name": "orchestra"
    },
    {
      "name": "contextus"
    },
    {
      "name": "autonomia"
    },
    {
      "name": "yapus"
    }
  ]
}
`;
const MANIFEST = `{
  "description": "All of yapus: ordo, memento, orchestra, contextus and autonomia.",
  "dependencies": [
    "ordo",
    "memento",
    "orchestra",
    "contextus",
    "autonomia"
  ]
}
`;
const README = `| **ordo** | standards | \`/ordo:repo\` |
| **memento** | memory | \`/memento:organize\` |
| **orchestra** | plans | \`/orchestra:write-plan\` |
| **contextus** | discussion | \`/contextus:discussion\` |
| **autonomia** | unattended runs | \`/afk\` |
`;
const CONFIG = `const SECTIONS = [
  { text: 'ordo', link: '/ordo' },
  { text: 'memento', link: '/memento' },
  { text: 'orchestra', link: '/orchestra' },
  { text: 'contextus', link: '/contextus' },
  { text: 'autonomia', link: '/autonomia' },
];
`;
const INDEX = '(**ordo**), (**memento**), (**orchestra**), (**contextus**), (**autonomia**)\n';

test('finds nothing when every list names the plugins in the one order', (t) => {
  assert.deepEqual(getPluginOrderProblems(makeTree(t, INDEX)), []);
});

test('names a list in another order by its file and first line', (t) => {
  const root = makeTree(
    t,
    '# Plugins\n\n(**ordo**), (**orchestra**), (**memento**), (**contextus**), (**autonomia**)\n',
  );

  assert.deepEqual(getPluginOrderProblems(root), [
    'docs/index.md:3 names the plugins as ordo, orchestra, memento, contextus, autonomia; '
    + 'write them as ordo, memento, orchestra, contextus, autonomia',
  ]);
});

test('names a list whose lines are gone as none at its first line', (t) => {
  assert.deepEqual(getPluginOrderProblems(makeTree(t, 'ordo and memento\n')), [
    'docs/index.md:1 names the plugins as none; write them as ordo, memento, orchestra, contextus, autonomia',
  ]);
});

function makeTree(t: TestContext, index: string): string {
  const root = makeTempDir(t);

  mkdirSync(join(root, '.claude-plugin'));
  mkdirSync(join(root, 'plugins', 'yapus', '.claude-plugin'), { recursive: true });
  mkdirSync(join(root, 'docs', '.vitepress'), { recursive: true });
  writeFileSync(join(root, '.claude-plugin', 'marketplace.json'), MARKETPLACE);
  writeFileSync(join(root, 'plugins', 'yapus', '.claude-plugin', 'plugin.json'), MANIFEST);
  writeFileSync(join(root, 'README.md'), README);
  writeFileSync(join(root, 'docs', '.vitepress', 'config.ts'), CONFIG);
  writeFileSync(join(root, 'docs', 'index.md'), index);

  return root;
}
