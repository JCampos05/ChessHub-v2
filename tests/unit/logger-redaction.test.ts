import { Writable } from 'node:stream';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { logRedaction } from '../../src/lib/logger.js';

// Registra con la misma configuración de redacción del logger de la aplicación y devuelve la línea emitida
function emit(payload: Record<string, unknown>): Record<string, any> {
  let line = '';
  const sink = new Writable({
    write(chunk, _encoding, done) {
      line += chunk.toString();
      done();
    },
  });
  pino({ redact: logRedaction }, sink).info(payload, 'prueba');
  return JSON.parse(line) as Record<string, any>;
}

const SECRETO = 'valor-secreto-que-no-debe-salir';

describe('[RNF01-plan][C-17] redacción de datos sensibles en los registros', () => {
  it('oculta authorization y cookie de los encabezados de la petición', () => {
    const log = emit({ req: { headers: { authorization: `Bearer ${SECRETO}`, cookie: `sid=${SECRETO}`, accept: 'json' } } });
    expect(log.req.headers.authorization).toBe('[REDACTED]');
    expect(log.req.headers.cookie).toBe('[REDACTED]');
    expect(log.req.headers.accept).toBe('json');
  });

  it('oculta password, refreshToken y token en el primer nivel', () => {
    const log = emit({ password: SECRETO, refreshToken: SECRETO, token: SECRETO, email: 'ana.ejemplo@example.com' });
    expect(log.password).toBe('[REDACTED]');
    expect(log.refreshToken).toBe('[REDACTED]');
    expect(log.token).toBe('[REDACTED]');
    expect(log.email).toBe('ana.ejemplo@example.com');
  });

  it('oculta password, refreshToken y token un nivel adentro', () => {
    const log = emit({ body: { password: SECRETO, refreshToken: SECRETO, token: SECRETO, nombre: 'Ana' } });
    expect(log.body.password).toBe('[REDACTED]');
    expect(log.body.refreshToken).toBe('[REDACTED]');
    expect(log.body.token).toBe('[REDACTED]');
    expect(log.body.nombre).toBe('Ana');
  });

  it('ningún secreto aparece en la línea completa del registro', () => {
    let line = '';
    const sink = new Writable({
      write(chunk, _encoding, done) {
        line += chunk.toString();
        done();
      },
    });
    pino({ redact: logRedaction }, sink).info(
      { req: { headers: { authorization: SECRETO, cookie: SECRETO } }, password: SECRETO, user: { token: SECRETO } },
      'prueba',
    );
    expect(line).not.toContain(SECRETO);
  });
});
