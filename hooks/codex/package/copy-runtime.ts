import { copyFileSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import ts from 'typescript';
import { SOURCE } from './resolve-plugins.ts';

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
      const sourceText = readFileSync(source, 'utf8');
      const { importedFiles } = ts.preProcessFile(sourceText, true, true);

      for (const { fileName } of importedFiles) {
        if (fileName.startsWith('.')) {
          paths.add(join(dirname(path), fileName));
        }
      }
    }
  }
}
