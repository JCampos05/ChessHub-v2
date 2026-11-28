export type AliasMap = Readonly<Record<string, readonly string[]>>;

// Permite que los clientes envíen un campo con otro nombre (por ejemplo en español).
// La función devuelta expone su mapa en `aliases` para poder documentarlo sin repetirlo.
export function withAliases(aliases: AliasMap) {
  const normalize = (raw: unknown): unknown => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
    const input = raw as Record<string, unknown>;
    const output: Record<string, unknown> = { ...input };
    for (const [canonical, names] of Object.entries(aliases)) {
      if (output[canonical] !== undefined) continue;
      for (const name of names) {
        if (input[name] !== undefined) {
          output[canonical] = input[name];
          break;
        }
      }
    }
    return output;
  };
  return Object.assign(normalize, { aliases });
}
