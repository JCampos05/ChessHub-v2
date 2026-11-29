import type { OperationDef } from '../../../domain/openapi/types.js';
import {
  createCategorySchema,
  listCategoriesQuerySchema,
  updateCategorySchema,
} from '../../categories/category.schemas.js';
import { idParams, TAG } from './common.js';
import { categoryShape, lists } from './shapes.js';

export const categoryOperations: OperationDef[] = [
  {
    method: 'get',
    path: '/categorias',
    aliases: ['/categories'],
    tag: TAG.categories,
    summary: 'Listar categorías',
    description: 'Catálogo paginado. `edad` devuelve las categorías que admiten esa edad (un límite vacío cuenta como abierto).',
    query: listCategoriesQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.categories }],
    errors: [401, 403, 422],
  },
  {
    method: 'post',
    path: '/categorias',
    aliases: ['/categories'],
    tag: TAG.categories,
    summary: 'Crear una categoría',
    description: 'Código de error: `CATEGORY_DUPLICATE`.',
    permission: 'catalog:manage',
    body: createCategorySchema,
    responses: [{ status: 201, description: 'Categoría creada', schema: categoryShape }],
    errors: [400, 401, 403, 409],
  },
  {
    method: 'get',
    path: '/categorias/:id',
    aliases: ['/categories/{id}'],
    tag: TAG.categories,
    summary: 'Consultar una categoría',
    params: idParams,
    responses: [{ status: 200, description: 'Categoría', schema: categoryShape }],
    errors: [401, 403, 404],
  },
  {
    method: 'patch',
    path: '/categorias/:id',
    aliases: ['/categories/{id}'],
    tag: TAG.categories,
    summary: 'Actualizar una categoría',
    description: 'Actualización parcial. Código de error: `CATEGORY_DUPLICATE`.',
    permission: 'catalog:manage',
    params: idParams,
    body: updateCategorySchema,
    responses: [{ status: 200, description: 'Categoría actualizada', schema: categoryShape }],
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'delete',
    path: '/categorias/:id',
    aliases: ['/categories/{id}'],
    tag: TAG.categories,
    summary: 'Dar de baja una categoría',
    description: 'Baja lógica: las inscripciones y torneos que la usaron conservan su historial.',
    permission: 'catalog:manage',
    params: idParams,
    responses: [{ status: 200, description: 'Categoría dada de baja', schema: categoryShape }],
    errors: [401, 403, 404],
  },
];
