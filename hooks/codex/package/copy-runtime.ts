import { copyFileSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { SOURCE } from './resolve-plugins.ts';

const IMPORT = /(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;

// Follow local module imports, including the imports of an imported type.
// Node runs these files directly. Non-module assets are explicitly selected by the owner.
export function copyRuntime(destination: string, sources: readonly string[]): void {
  const paths = new Set(sources);

  for (const path of paths) {
    const source = join(SOURCE, path);
    const target = join(destination, path);

    if (normalize(path) !== path || !/^(hooks|standards|plugins)\//.test(path)
      || realpathSync(source) !== source || !statSync(source).isFile()) {
      throw new Error(`Unsafe package source ${ path }`);
    }

    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);

    if (source.endsWith('.ts')) {
      for (const [, dependency] of readFileSync(source, 'utf8').matchAll(IMPORT)) {
        if (dependency !== undefined) {
          paths.add(join(dirname(path), dependency));
        }
      }
    }
  }
}
