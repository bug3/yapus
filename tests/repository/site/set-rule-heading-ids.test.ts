import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setRuleHeadingIds } from '../../../docs/.vitepress/set-rule-heading-ids.ts';

interface FakeToken {
  readonly type: string;
  readonly content: string;
  readonly attrs: Map<string, string>;
  attrSet(name: string, value: string): void;
}

type CoreRule = (state: { readonly tokens: readonly FakeToken[] }) => void;

interface Registration {
  readonly beforeName: string;
  readonly ruleName: string;
  readonly rule: CoreRule;
}

test('registers its rule before the anchor rule', () => {
  assert.equal(register().beforeName, 'anchor');
});

test('gives a rule heading its rule id', () => {
  assert.equal(getId('ENG-1. Split a file on ...'), 'eng-1');
});

test('gives a rule heading with a two-digit number its rule id', () => {
  assert.equal(getId('CODE-21. Keep data ...'), 'code-21');
});

test('gives a heading that is not a rule no id', () => {
  assert.equal(getId('Quick Start'), undefined);
});

// The id the rule leaves on the opening token of a heading with this text.
function getId(text: string): string | undefined {
  const open = makeToken('heading_open', '');

  register().rule({ tokens: [open, makeToken('inline', text), makeToken('heading_close', '')] });

  return open.attrs.get('id');
}

function register(): Registration {
  const registrations: Registration[] = [];

  setRuleHeadingIds({
    core: {
      ruler: {
        before: (beforeName: string, ruleName: string, rule: CoreRule) => {
          registrations.push({ beforeName, ruleName, rule });
        },
      },
    },
  });

  const [registration] = registrations;

  assert.ok(registration !== undefined);

  return registration;
}

function makeToken(type: string, content: string): FakeToken {
  const attrs = new Map<string, string>();

  return {
    type,
    content,
    attrs,
    attrSet: (name, value) => {
      attrs.set(name, value);
    },
  };
}
