import { z } from 'zod';
import type { OperationDef } from '../../../domain/openapi/types.js';
import {
  createRegistrationSchema,
  listRegistrationsQuerySchema,
} from '../../registrations/registration.schemas.js';
import { idParams, TAG } from './common.js';
import { lists, registrationShape } from './shapes.js';

const registrationParams = idParams.extend({
  registrationId: z.uuid().describe('Identificador de la inscripción'),
});

const SCOPE_NOTE = 'El permiso se evalúa en el ámbito del torneo: sin asignación sobre él responde 403.';

export const registrationOperations: OperationDef[] = [
  {
    method: 'post',
    path: '/torneos/:id/inscripciones',
    aliases: ['/tournaments/{id}/registrations'],
    tag: TAG.registrations,
    summary: 'Inscribir a un jugador',
    description:
      `${SCOPE_NOTE} Códigos de error (409): \`REGISTRATION_CLOSED\`, \`CAPACITY_FULL\`, \`ALREADY_REGISTERED\`, ` +
      '`AGE_NOT_ELIGIBLE`, `TOURNAMENT_NOT_EDITABLE`. Un jugador o categoría inexistente responde 400 con `REFERENCE_NOT_FOUND`.',
    permission: 'registration:manage',
    params: idParams,
    body: createRegistrationSchema,
    bodyExample: {
      playerId: '0192f7b8-6d3e-7c1a-9b2f-3a4c5d6e7f81',
      categoryId: '0192f7b8-6d3e-7c1a-9b2f-3a4c5d6e7f82',
    },
    responses: [{ status: 201, description: 'Inscripción creada con su folio', schema: registrationShape }],
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'get',
    path: '/torneos/:id/inscripciones',
    aliases: ['/tournaments/{id}/registrations'],
    tag: TAG.registrations,
    summary: 'Listar las inscripciones de un torneo',
    description: `Listado paginado con filtros por categoría, estado y estado de pago. ${SCOPE_NOTE}`,
    permission: 'registration:manage',
    params: idParams,
    query: listRegistrationsQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.registrations }],
    errors: [401, 403, 404, 422],
  },
  {
    method: 'delete',
    path: '/torneos/:id/inscripciones/:registrationId',
    aliases: ['/tournaments/{id}/registrations/{registrationId}'],
    tag: TAG.registrations,
    summary: 'Cancelar una inscripción',
    description:
      'La inscripción no se borra: queda cancelada. Cancelar de nuevo no cambia nada. ' +
      `Un torneo finalizado o cancelado responde 409 con \`TOURNAMENT_NOT_EDITABLE\`. ${SCOPE_NOTE}`,
    permission: 'registration:manage',
    params: registrationParams,
    responses: [{ status: 200, description: 'Inscripción cancelada', schema: registrationShape }],
    errors: [401, 403, 404, 409],
  },
  {
    method: 'patch',
    path: '/torneos/:id/inscripciones/:registrationId/pago',
    aliases: ['/tournaments/{id}/registrations/{registrationId}/payment'],
    tag: TAG.registrations,
    summary: 'Confirmar el pago de una inscripción',
    description:
      `${SCOPE_NOTE} Códigos de error (409): \`PAYMENT_ALREADY_CONFIRMED\`, \`REGISTRATION_CANCELLED\`.`,
    permission: 'payment:confirm',
    params: registrationParams,
    responses: [{ status: 200, description: 'Inscripción con el pago confirmado', schema: registrationShape }],
    errors: [401, 403, 404, 409],
  },
];
