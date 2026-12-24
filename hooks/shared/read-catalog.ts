import { readFile } from 'node:fs/promises';
import {
  type Catalog, type CatalogViolation, makeViolation, parseCatalog,
} from './subject/parse-catalog.ts';
import type { partForms } from './part-forms.ts';

export type { Catalog, CatalogViolation } from './subject/parse-catalog.ts';

export async function readCatalog(
  path: string,
  partName: keyof typeof partForms,
): Promise<Catalog | CatalogViolation> {
  let catalogText: string;

  try {
    catalogText = await readFile(path, 'utf8');
  } catch {
    return makeViolation(path, 'cannot be read');
  }

  return parseCatalog(path, catalogText, partName);
}
