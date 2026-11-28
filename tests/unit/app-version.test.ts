import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import pkg from '../../package.json' with { type: 'json' };
import { APP_VERSION, FALLBACK_VERSION, readPackageVersion } from '../../src/lib/app-version.js';

const dir = mkdtempSync(join(tmpdir(), 'app-version-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('[RNF-13] versión del paquete', () => {
  it('la versión leída coincide con la de package.json', () => {
    expect(APP_VERSION).toBe(pkg.version);
  });

  it('lee la versión de un archivo indicado', () => {
    const file = join(dir, 'ok.json');
    writeFileSync(file, JSON.stringify({ version: '1.2.3' }));
    expect(readPackageVersion(file)).toBe('1.2.3');
  });

  it('con un archivo inexistente devuelve el valor de respaldo', () => {
    expect(readPackageVersion(join(dir, 'no-existe.json'))).toBe(FALLBACK_VERSION);
  });

  it('con JSON ilegible devuelve el valor de respaldo', () => {
    const file = join(dir, 'roto.json');
    writeFileSync(file, '{ no es json');
    expect(readPackageVersion(file)).toBe(FALLBACK_VERSION);
  });

  it('sin campo version o con un tipo distinto devuelve el valor de respaldo', () => {
    const sinVersion = join(dir, 'sin-version.json');
    writeFileSync(sinVersion, JSON.stringify({ name: 'x' }));
    expect(readPackageVersion(sinVersion)).toBe(FALLBACK_VERSION);

    const numerica = join(dir, 'numerica.json');
    writeFileSync(numerica, JSON.stringify({ version: 3 }));
    expect(readPackageVersion(numerica)).toBe(FALLBACK_VERSION);

    const nulo = join(dir, 'nulo.json');
    writeFileSync(nulo, 'null');
    expect(readPackageVersion(nulo)).toBe(FALLBACK_VERSION);
  });
});
