import type { OperationDef } from '../../../domain/openapi/types.js';
import { loginSchema, refreshSchema, registerSchema } from '../../auth/auth.schemas.js';
import { TAG } from './common.js';

export const authOperations: OperationDef[] = [
  {
    method: 'post',
    path: '/auth/register',
    tag: TAG.auth,
    summary: 'Registrar una cuenta',
    description:
      'Crea una cuenta nueva sin roles. El nombre completo también se acepta como `fullname`, `name` o `nombre`. ' +
      'Códigos de error: `VALIDATION_ERROR`, `EMAIL_ALREADY_REGISTERED`.',
    public: true,
    body: registerSchema,
    responses: [{ status: 201, description: 'Cuenta creada' }],
    errors: [400, 409, 429],
  },
  {
    method: 'post',
    path: '/auth/login',
    tag: TAG.auth,
    summary: 'Iniciar sesión',
    description:
      'Devuelve el token de acceso y el de renovación. Los mensajes de error son genéricos. ' +
      'Códigos de error: `INVALID_CREDENTIALS`, `ACCOUNT_DISABLED`.',
    public: true,
    body: loginSchema,
    responses: [{ status: 200, description: 'Sesión iniciada' }],
    errors: [400, 401, 403, 429],
  },
  {
    method: 'post',
    path: '/auth/refresh-token',
    aliases: ['/auth/refresh'],
    tag: TAG.auth,
    summary: 'Renovar el token de acceso',
    description: 'Canjea un token de renovación vigente por un par nuevo. Código de error: `REFRESH_TOKEN_INVALID`.',
    public: true,
    body: refreshSchema,
    responses: [{ status: 200, description: 'Tokens renovados' }],
    errors: [400, 401, 429],
  },
  {
    method: 'get',
    path: '/auth/me',
    tag: TAG.auth,
    summary: 'Datos de la sesión actual',
    description: 'Devuelve la cuenta autenticada con sus roles y ámbitos. Cualquier persona con sesión válida.',
    responses: [{ status: 200 }],
    errors: [401, 403],
  },
  {
    method: 'post',
    path: '/auth/logout',
    tag: TAG.auth,
    summary: 'Cerrar la sesión actual',
    description: 'Revoca la sesión del token de acceso con el que se hace la petición.',
    responses: [{ status: 200, description: 'Sesión cerrada' }],
    errors: [401, 403],
  },
];
