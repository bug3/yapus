import { getFirstLine } from '../../shared/get-first-line.ts';
import { buildCurrent } from './build-market.ts';
import { managePlugins } from './manage-plugins.ts';

try {
  const [action, directory, name = 'yapus', ...extra] = process.argv.slice(2);

  if (action === undefined || directory === undefined || extra.length > 0) {
    throw new Error('Use build|install|upgrade|doctor|remove <market-directory> [plugin|yapus]');
  }

  if (action === 'build') {
    buildCurrent(directory);
  } else {
    const client = { cli: 'codex', env: process.env };
    const notices = managePlugins(client, { action, directory, name });

    process.stdout.write(`${ notices.join('\n') }\n`);
  }
} catch (error) {
  process.stderr.write(`Yapus packages. ${ getFirstLine(error) }\n`);
  process.exitCode = 2;
}
