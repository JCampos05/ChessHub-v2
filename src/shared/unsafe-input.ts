// Detecta entradas que ningún cliente legítimo envía y que la base de datos no admite: bytes nulos en los
// textos (PostgreSQL los rechaza y la petición terminaría en 500) y estructuras anidadas sin sentido.

export const MAX_BODY_DEPTH = 64;

export type UnsafeInput = { path: string; reason: 'null-byte' | 'too-deep' };

const hasNullByte = (text: string): boolean => text.includes('\u0000');

// Primer problema encontrado en un valor ya interpretado como JSON, con la ruta del campo (`a.b.0.c`)
export function findUnsafeInput(value: unknown, path = '', depth = 0): UnsafeInput | null {
  if (typeof value === 'string') return hasNullByte(value) ? { path, reason: 'null-byte' } : null;
  if (typeof value !== 'object' || value === null) return null;
  if (depth >= MAX_BODY_DEPTH) return { path, reason: 'too-deep' };

  const entries = Array.isArray(value) ? value.map((item, index) => [String(index), item] as const) : Object.entries(value);
  for (const [key, item] of entries) {
    const here = path === '' ? key : `${path}.${key}`;
    if (hasNullByte(key)) return { path: here, reason: 'null-byte' };
    const found = findUnsafeInput(item, here, depth + 1);
    if (found) return found;
  }
  return null;
}

// La consulta cruda de la URL: `%00` en cualquier posición (mayúsculas o minúsculas) o el carácter literal
export function queryHasNullByte(url: string): boolean {
  const start = url.indexOf('?');
  if (start === -1) return false;
  const query = url.slice(start + 1);
  return /%00/i.test(query) || hasNullByte(query);
}
