import type { Lab } from '../../fixtures/make-lab.ts';
import { runScenario } from '../../fixtures/run-scenario.ts';
import type { Step } from '../../fixtures/start-provider.ts';
import {
  finish, lineOf, type Ran, reviewedInstallation, revise, scripted, shell, START, STORE, type Turn,
  writeList,
} from './run-of.ts';

// A run whose stop passes as a wait: its list written and revised, the given
// turns taken, its failing item checked by a stop, then asked.
export async function startWaiting(lab: Lab, ...turns: readonly Turn[]): Promise<Ran> {
  return runScenario(lab, scripted(lab, [writeList, revise, ...turns, finish, ask]), {
    prompt: START, install: await reviewedInstallation(lab), control: true, store: STORE,
  });
}

function ask(lab: Lab, thread: string): Step {
  return shell(`${ lineOf(lab, thread, 'Record') } ask F1 --question "Which name?" `
    + '--reason "the text leaves it open"');
}
