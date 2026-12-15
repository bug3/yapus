import { mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { makeTempDir } from '../make-temp-dir.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', 'hooks');
const STEP_FILE = 'shell-step.sh';

// Two plugin roots, as CLAUDE_PLUGIN_ROOT names one, whose runtime runs the
// same run.sh and program: one with the program's shell step, one without.
export interface StepRuntime {
  readonly withStep: string;
  readonly withoutStep: string;
}

// The root with the step links its runtime to the hooks, as a plugin does.
// The root without it holds a runtime of links to the same files but for the
// program's shell-step.sh, so run.sh hands every call to Node. Node follows
// each link to the file, so a program imports its modules from the hooks.
export function makeStepRuntime(t: TestContext, program: string, hooks = HOOKS): StepRuntime {
  const withStep = makeTempDir(t);
  const withoutStep = makeTempDir(t);

  symlinkSync(hooks, join(withStep, 'runtime'));
  linkAllBut(hooks, join(withoutStep, 'runtime'), [...program.split('/'), STEP_FILE]);

  return { withStep, withoutStep };
}

// Makes target a directory of links to the entries of source, but for the
// entry the path's first segment names: that one it makes in the same way
// from the rest of the path, or leaves out at the path's last segment. It
// throws when no entry matches the segment, since it would then link the
// step it is to leave out.
function linkAllBut(source: string, target: string, path: readonly string[]): void {
  const [segment = '', ...rest] = path;
  const entries = readdirSync(source);

  if (!entries.includes(segment)) {
    throw new Error(`no ${ segment } in ${ source }; name a program that has a shell step`);
  }

  mkdirSync(target);

  for (const entry of entries) {
    if (entry !== segment) {
      symlinkSync(join(source, entry), join(target, entry));
    } else if (rest.length > 0) {
      linkAllBut(join(source, entry), join(target, entry), rest);
    }
  }
}
