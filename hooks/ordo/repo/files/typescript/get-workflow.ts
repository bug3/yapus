// The workflow of .github/workflows/test.yml as one job that runs npm test. It
// is a list of lines because a .yml file outside .github is refused; a test
// finds every other line in that file, so the pinned versions rise together.
export function getWorkflow(): string {
  return `${ [
    'name: "test"',
    '',
    'on:',
    '  pull_request:',
    '  push:',
    '    branches: ["main"]',
    '',
    'permissions:',
    '  contents: "read"',
    '',
    'jobs:',
    '  test:',
    '    runs-on: "ubuntu-latest"',
    '    timeout-minutes: 10',
    '    steps:',
    '      - uses: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1" # v7.0.1',
    '      - uses: "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1" # v7.1.0',
    '        with:',
    '          node-version: "24"',
    '      - run: "npm ci --no-audit"',
    '      - run: "npm test"',
  ].join('\n') }\n`;
}
