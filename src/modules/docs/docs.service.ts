import { buildDocument } from '../../domain/openapi/build-document.js';
import type { DocumentInfo, JsonObject } from '../../domain/openapi/types.js';
import { APP_VERSION } from '../../lib/app-version.js';
import { TAG_DEFS } from './registry/common.js';
import { operations } from './registry/index.js';

function documentInfo(): DocumentInfo {
  return {
    title: 'ChessHub API',
    description:
      'API para la gestión de eventos y torneos de ajedrez: inscripciones, rondas, emparejamientos, ' +
      'resultados, clasificación, ratings y reportes. Las rutas protegidas exigen un token Bearer; ' +
      'los permisos se validan en el servidor por rol y ámbito.',
    version: APP_VERSION,
    serverUrl: '/api/v1',
    serverDescription: 'API versión 1',
    tags: TAG_DEFS,
  };
}

// El documento no depende de la base de datos ni del reloj: se construye una vez y se reutiliza.
// Dos peticiones simultáneas comparten la misma construcción; si falla, no queda un error en memoria.
export function createDocsService(build: () => JsonObject = () => buildDocument(operations, documentInfo())) {
  let pending: Promise<JsonObject> | undefined;

  return {
    getDocument(): Promise<JsonObject> {
      pending ??= Promise.resolve()
        .then(build)
        .catch((error: unknown) => {
          pending = undefined;
          throw error;
        });
      return pending;
    },
    // Descarta el documento en memoria (lo usan las pruebas).
    reset(): void {
      pending = undefined;
    },
  };
}

export const docsService = createDocsService();
