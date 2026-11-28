import { readFileSync } from 'node:fs';

// Valor que se usa cuando no se puede leer package.json 
export const FALLBACK_VERSION = '0.0.0';

// package.json queda dos niveles arriba tanto de src/lib como de dist/lib.
const DEFAULT_PACKAGE_JSON = new URL('../../package.json', import.meta.url);

export function readPackageVersion(path: string | URL = DEFAULT_PACKAGE_JSON): string {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'version' in parsed &&
      typeof parsed.version === 'string' &&
      parsed.version.length > 0
    ) {
      return parsed.version;
    }
  } catch {
    // Se devuelve el valor de respaldo: la versión es informativa y no debe impedir el arranque.
  }
  return FALLBACK_VERSION;
}

export const APP_VERSION = readPackageVersion();
