import { authorize, type ContextResolver } from '../../middlewares/authorize.js';

// La bitácora y los eventos son de ámbito federativo: un rol con el permiso solo en un torneo no pasa.
// Un recurso sin torneo y sin dueño obliga a que el rol tenga ámbito FEDERATION
const federationOnly: ContextResolver = async () => ({ ownerId: null });

export const requireAuditRead = authorize('audit:read', federationOnly);
