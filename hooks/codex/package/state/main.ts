import { isAbsolute } from 'node:path';
import { getFirstLine } from '../../../shared/get-first-line.ts';
import { activate, preview, rollback } from '../../../shared/history/activate.ts';
import { getConfigDirectory } from '../../../shared/state/get-config-directory.ts';

// An offline user command. No plugin or skill invokes a migration.
function main(): object {
  const [operation, origin, flag, token, ...extra] = process.argv.slice(2);
  const { env } = process;
  const home = env.HOME ?? '';
  const config = getConfigDirectory(env);

  if (!isAbsolute(home) || config === undefined || !isAbsolute(config)
    || origin === undefined || extra.length !== 0) {
    throw new Error('Specify an operation and the Claude marketplace origin or inline');
  }

  const source = { home, config, origin };

  if (operation === 'preview' && flag === undefined) {
    return { ...source, ...preview(source) };
  }

  if (flag !== '--confirm' || token === undefined) {
    throw new Error('Preview first. Close both clients before explicitly confirming the digest');
  }

  if (operation === 'activate') {
    return activate(source, token);
  }

  if (operation === 'rollback') {
    rollback(source, token);

    return { status: 'restored', config, origin };
  }

  throw new Error('Use preview, activate or rollback');
}

try {
  process.stdout.write(`${ JSON.stringify(main()) }\n`);
} catch (error) {
  process.stderr.write(`Yapus history. ${ getFirstLine(error) }\n`);
  process.exitCode = 2;
}
