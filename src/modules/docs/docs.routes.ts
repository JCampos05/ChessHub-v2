import { Router } from 'express';
import { docsController } from './docs.controller.js';
import { docsStaticAssets } from './docs.ui.js';

export const docsRouter = Router();

docsRouter.get('/', docsController.ui);
docsRouter.use(docsStaticAssets);

export const DOCS_JSON_PATHS = ['/api/docs-json', '/api/docs.json'];
