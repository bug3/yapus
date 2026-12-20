import { getFirstLine } from '../../shared/get-first-line.ts';
import { buildCurrent } from './build-market.ts';
import { managePlugins } from './manage-plugins.ts';
import { FLAG } from './store-roots.ts';

try {
  const args = process.argv.slice(2);
  const isGrant = args.includes(FLAG);
  const [action, directory, name = 'yapus', ...extra] = args.filter((arg) => arg !== FLAG);

  if (action === undefined || directory === undefined || extra.length > 0) {
    throw new Error('Use build|install|upgrade|doctor|remove <market-directory> [plugin|yapus], '
      + `and ${ FLAG } with install or doctor to let sandboxed commands write `
      + 'the decision record');
  }

  if (isGrant && action !== 'install' && action !== 'doctor') {
    throw new Error(`Use ${ FLAG } with install or doctor`);
  }

  if (action === 'build') {
    buildCurrent(directory);
  } else {
    const client = { cli: 'codex', env: process.env };
    const notices = managePlugins(client, { action, directory, name, writableRoots: isGrant });

    process.stdout.write(`${ notices.join('\n') }\n`);
  }
} catch (error) {
  process.stderr.write(`Yapus packages. ${ getFirstLine(error) }\n`);
  process.exitCode = 2;
}
