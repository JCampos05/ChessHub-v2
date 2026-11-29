import type { OperationDef } from '../../../domain/openapi/types.js';
import { loginSchema, refreshSchema, registerSchema } from '../../auth/auth.schemas.js';
import { TAG } from './common.js';
import { loginShape, messageShape, tokensShape, userShape } from './shapes.js';

// Datos sintéticos: ninguna persona ni correo reales
const EXAMPLE_USER = {
  id: '0192f7b8-6d3e-7c1a-9b2f-3a4c5d6e7f80',
  email: 'juan.ejemplo@example.com',
  fullName: 'Juan Ejemplo',
  isActive: true,
  createdAt: '2026-01-15T16:30:00.000Z',
  roles: [],
};

const EXAMPLE_LOGIN = {
  token: 'eyJhbGciOiJIUzI1NiJ9.ejemplo.firma',
  accessToken: 'eyJhbGciOiJIUzI1NiJ9.ejemplo.firma',
  refreshToken: 'ejemplo-token-de-renovacion',
  tokenType: 'Bearer',
  expiresIn: 900,
  user: EXAMPLE_USER,
};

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
    bodyExample: { email: 'ana.ejemplo@example.com', password: 'Contrasena#2026', fullName: 'Ana Ejemplo' },
    responses: [{ status: 201, description: 'Cuenta creada', schema: userShape, example: EXAMPLE_USER }],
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
    bodyExample: { email: 'ana.ejemplo@example.com', password: 'Contrasena#2026' },
    responses: [{ status: 200, description: 'Sesión iniciada', schema: loginShape, example: EXAMPLE_LOGIN }],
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
    responses: [{ status: 200, description: 'Tokens renovados', schema: tokensShape }],
    errors: [400, 401, 429],
  },
  {
    method: 'get',
    path: '/auth/me',
    tag: TAG.auth,
    summary: 'Datos de la sesión actual',
    description: 'Devuelve la cuenta autenticada con sus roles y ámbitos. Cualquier persona con sesión válida.',
    responses: [{ status: 200, description: 'Cuenta autenticada', schema: userShape }],
    errors: [401, 403],
  },
  {
    method: 'post',
    path: '/auth/logout',
    tag: TAG.auth,
    summary: 'Cerrar la sesión actual',
    description: 'Revoca la sesión del token de acceso con el que se hace la petición.',
    responses: [{ status: 200, description: 'Sesión cerrada', schema: messageShape }],
    errors: [401, 403],
  },
];
