import { hashText } from '../../../shared/files/hash-text.ts';
import { type Fields, field } from '../../../shared/files/read-record.ts';
import { projectIdentity } from '../../../shared/history/project-identity.ts';
import { sources } from '../../orchestra/roles/sources.ts';
import { agreementKey } from '../agreement-key.ts';

interface Location {
  readonly env: NodeJS.ProcessEnv;
  readonly initial: string;
  readonly session: string;
}

// Bind the outcome to this source checkout and this approval. Only paths and
// digests need to survive after the last worker has finished.
export function researchProof(where: Location, plan: string, groups: unknown): string {
  const { env, initial, session } = where;
  const project = projectIdentity(initial, env);
  const evidence = agreementKey(
    { home: env.HOME ?? '', env, project: project.primary, session },
    plan,
  );

  if (!Array.isArray(groups) || groups.length < 3 || groups.length > 12) {
    throw new Error('Missing research source list');
  }

  const trees = groups.map((paths: unknown) =>
    paths === 'web' ? 'web' : sources(initial, paths).tree);

  return hashText(JSON.stringify([initial, project.id, plan, evidence, trees]));
}

export function checkResearch(where: Location, record: Fields): void {
  if (field(record, 'proof') !== researchProof(where, field(record, 'plan'), record.groups)) {
    throw new Error('Sources or agreement changed. Repeat the research with current evidence');
  }
}
