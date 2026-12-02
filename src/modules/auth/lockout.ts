import { createFailureTracker } from '../../domain/security/failure-tracker.js';

// Reglas del bloqueo por intentos fallidos, compartidas por las cuentas reales 
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

// Tope de correos distintos que se recuerdan a la vez: quien invente correos no agota la memoria
const UNKNOWN_EMAIL_CAPACITY = 10_000;

// Los correos inexistentes se bloquean igual que los reales para que la respuesta no delate qué
// cuentas existen. La clave es el correo normalizado, sin importar la IP.
export const unknownEmailFailures = createFailureTracker({
  maxFailures: MAX_FAILED_ATTEMPTS,
  lockMs: LOCK_MINUTES * 60 * 1000,
  capacity: UNKNOWN_EMAIL_CAPACITY,
});
