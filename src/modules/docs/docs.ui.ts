import swaggerUi from 'swagger-ui-express';

export const DOCS_BASE_PATH = '/api/docs/';
export const DOCS_JSON_PATH = '/api/docs-json';

// La interfaz referencia sus recursos con rutas relativas (./swagger-ui.css). Sin la barra final
// (/api/docs) se resolverían contra /api/, así que se fija la base: la página responde 200 en ambas formas.
function withBase(html: string): string {
  return html.replace('<head>', `<head>\n  <base href="${DOCS_BASE_PATH}">`);
}

// Al generar el HTML la librería también prepara el archivo `swagger-ui-init.js` que sirven los
// recursos estáticos; por eso se genera una sola vez, al cargar el módulo.
export const docsUiHtml: string = withBase(
  swaggerUi.generateHTML(undefined, {
    customSiteTitle: 'ChessHub API · Documentación',
    swaggerOptions: { url: DOCS_JSON_PATH },
  }),
);

// Recursos estáticos de la interfaz (scripts, estilos, iconos) y su archivo de inicio.
export const docsStaticAssets = swaggerUi.serve;
