import { type Project, projectIdentity } from '../../shared/history/project-identity.ts';

// Project history is shared. A local command still belongs to the checkout
// where the thread started, including when called from a subdirectory.
export function currentProject(initial: string, env: NodeJS.ProcessEnv): Project {
  const project = projectIdentity(initial, env);
  const current = projectIdentity(process.cwd(), env);

  if (current.id !== project.id || current.directory !== project.directory) {
    throw new Error('Run this command in the worktree where this thread started');
  }

  return project;
}
