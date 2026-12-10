// A rule heading's text, as standards/ writes it: `ENG-1. <sentence>`.
const RULE_HEADING = /^([A-Z]+-[1-9]\d*)\. /u;
const HEADING_OPEN = 'heading_open';
// VitePress's anchor rule keeps an id a heading already has and slugs the
// rest, so this rule runs before it.
const ANCHOR_RULE = 'anchor';
const RULE_NAME = 'rule-heading-ids';

// The parts of markdown-it the rule uses, typed here because markdown-it is
// not a direct dependency.
interface Token {
  readonly type: string;
  readonly content: string;
  attrSet(name: string, value: string): void;
}

interface CoreState {
  readonly tokens: readonly Token[];
}

interface MarkdownIt {
  readonly core: {
    readonly ruler: {
      before(beforeName: string, ruleName: string, rule: (state: CoreState) => void): void;
    };
  };
}

// Gives each rule heading its rule id as its anchor, so rewording the rule
// keeps its links; any other heading keeps VitePress's default slug.
export function setRuleHeadingIds(md: MarkdownIt): void {
  md.core.ruler.before(ANCHOR_RULE, RULE_NAME, setIds);
}

function setIds(state: CoreState): void {
  for (const [index, token] of state.tokens.entries()) {
    const ruleId = RULE_HEADING.exec(state.tokens[index + 1]?.content ?? '')?.[1];

    if (token.type === HEADING_OPEN && ruleId !== undefined) {
      token.attrSet('id', ruleId.toLowerCase());
    }
  }
}
