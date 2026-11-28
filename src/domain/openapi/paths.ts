// Un segmento es un parámetro solo si es :nombre completo; `a:b` o `:` sueltos son texto literal.
const PARAM_SEGMENT = /^:([A-Za-z_][A-Za-z0-9_]*)$/;

export function toOpenApiPath(path: string): string {
  return path
    .split('/')
    .map((segment) => {
      const match = PARAM_SEGMENT.exec(segment);
      return match ? `{${match[1]}}` : segment;
    })
    .join('/');
}

export function pathParamNames(path: string): string[] {
  const names: string[] = [];
  for (const segment of path.split('/')) {
    const match = PARAM_SEGMENT.exec(segment);
    if (match?.[1]) names.push(match[1]);
  }
  return names;
}
