import { limits } from '../../../shared/orchestra/limits.ts';

export function shouldShorten(text: string, isRetry: boolean, isStructured: boolean): boolean {
  return !isStructured && !isRetry && text.length > limits.returnCharacters;
}
