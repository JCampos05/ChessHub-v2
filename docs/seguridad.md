# Informe de seguridad

Auditoría de la API de ChessHub (versión `0.5.0-e5.1`) contra el OWASP API Security Top 10 (2023): control de acceso
por objeto y por rol, autenticación, validación de entradas, concurrencia y resiliencia HTTP.

## Cómo ejecutar las pruebas

Las pruebas usan la base PostgreSQL de pruebas (`chesshub_test`), con los servicios de Compose en marcha.

```bash
pnpm security
```

Ejecuta todo `tests/security/`. Las mismas pruebas forman parte de `pnpm test` y de la integración continua.

Contra la API en contenedor:

```bash
node scripts/security_robustness_test.js
pnpm smoke
```

El primero lanza intentos fallidos de acceso a propósito: conviene esperar un minuto antes del segundo para que venza
el límite por IP de `/auth/*`.

## Mapa OWASP API Security Top 10 (2023)

| Riesgo | Cómo se cubre | Pruebas (`tests/security/`) |
|---|---|---|
| API1 · Autorización a nivel de objeto (BOLA/IDOR) | Cada operación sobre un id resuelve el torneo al que pertenece y comprueba permiso y ámbito. Los recursos propios ajenos responden 404 | `bola-matrix`, `bola-personal` |
| API2 · Autenticación rota | Solo `HS256`, sesión verificada en la base en cada petición, refresh con rotación, bloqueo por fallos | `jwt-hardening`, `brute-force` |
| API3 · Autorización a nivel de propiedad | Los campos desconocidos se descartan, los que controla el servidor no se asignan desde el cuerpo y los datos de contacto solo salen a quien puede leerlos | `mass-assignment`, `bola-personal` |
| API4 · Consumo irrestricto de recursos | Límite de peticiones, cuerpo máximo de 100 KB, `limit` máximo de 100 y tiempo máximo de reportes (503) | `http-resilience`, `brute-force`, `input-validation` |
| API5 · Autorización a nivel de función | Matriz de roles sobre las operaciones protegidas; una prueba de guarda falla si aparece una ruta sin clasificar | `bola-matrix` |
| API6 · Flujos de negocio sensibles | Cupo, pago, cancelación, estado, rondas y resultados atómicos ante peticiones simultáneas | `race-conditions` (cupo y resultados tienen además sus pruebas en `tests/integration/`) |
| API7 · Falsificación de peticiones del lado del servidor | No aplica: el servidor no consulta direcciones que envíe el cliente | — |
| API8 · Configuración de seguridad incorrecta | Cabeceras de seguridad, CORS por lista, errores sin trazas ni SQL | `http-resilience` |
| API9 · Gestión inadecuada del inventario | El documento OpenAPI cubre el total de las rutas | `tests/integration/` (inventario y contrato de la documentación) |
| API10 · Consumo inseguro de APIs | No aplica: el único servicio externo es el correo, configurado por entorno | — |

## Controles vigentes

- **Orden de verificación** en operaciones sobre un recurso: 401 sin token, 403 `FORBIDDEN` sin el permiso, 404 si el id
  no existe o está mal formado, 403 `OUT_OF_SCOPE` fuera del ámbito.
- **Fuerza bruta**: cinco contraseñas incorrectas seguidas bloquean el correo 15 minutos (429 `ACCOUNT_LOCKED` con
  `Retry-After`), exista o no la cuenta. Además, por omisión, 10 peticiones por minuto en `/auth/*` y 120 en total por
  IP (configurables). `GET` y `HEAD` de la consulta de salud no cuentan para el límite total.
- **Tokens**: se rechazan con 401 la firma alterada, otro algoritmo (incluido `none`), el token vencido, sin sesión o
  con una sesión ajena, cerrada o vencida. Una cuenta desactivada recibe 403 `ACCOUNT_DISABLED`.
- **Entradas**: validación con Zod en el borde; un byte nulo o un cuerpo anidado a más de 64 niveles se rechazan.
- **Errores**: un 500 responde un mensaje genérico con el id de petición. Contraseñas, hashes y refresh tokens no se
  escriben en las respuestas de error ni en los registros.
- **Cabeceras**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Strict-Transport-Security` y sin
  `X-Powered-By`.

## Hallazgos

| ID | Hallazgo | Severidad | Estado | Prueba |
|---|---|---|---|---|
| H-01 | Un correo inexistente nunca se bloqueaba, así que el 429 delataba qué cuentas existían | Media | Corregido: el mismo bloqueo para correos existentes e inexistentes | [brute-force](../tests/security/brute-force.test.ts), [failure-tracker](../tests/unit/failure-tracker.test.ts) |
| H-02 | `X-Frame-Options` salía como `SAMEORIGIN` | Baja | Corregido: `DENY` | [http-resilience](../tests/security/http-resilience.test.ts) |
| H-03 | `PATCH` y `DELETE` de jugadores devolvían correo, teléfono, nacimiento e identificación a roles que no pueden leerlos (oficial de rating, organizador y administradores estatal y municipal) | Alta | Corregido: la respuesta usa la misma vista que la consulta | [bola-personal](../tests/security/bola-personal.test.ts) |
| H-04 | El historial de resultados es de lectura abierta y expone el id de la cuenta que registró o corrigió | Informativa | Riesgo aceptado (ver abajo) | [bola-personal](../tests/security/bola-personal.test.ts) |
| H-05 | Canjear dos veces a la vez el mismo refresh token revoca la sesión | Informativa | Comportamiento buscado (detección de reutilización): nunca hay error 500 y como máximo un canje entrega tokens | [race-conditions](../tests/security/race-conditions.test.ts) |
| H-06 | Sin permiso, un id inexistente respondía 404 y uno existente 403, lo que permitía sondear ids | Baja | Corregido: el permiso se comprueba antes de buscar el recurso | [bola-matrix](../tests/security/bola-matrix.test.ts), [bola-personal](../tests/security/bola-personal.test.ts) |
| H-07 | Un byte nulo en un texto del cuerpo o de la consulta terminaba en error 500 | Media | Corregido: 400 en el cuerpo y 422 en la consulta | [input-validation](../tests/security/input-validation.test.ts), [unsafe-input](../tests/unit/unsafe-input.test.ts) |
| H-08 | Una ruta con codificación de URL rota terminaba en error 500 | Baja | Corregido: los errores del cliente conservan su estado 4xx | [input-validation](../tests/security/input-validation.test.ts), [error-handler](../tests/unit/error-handler.test.ts) |

### Cambios de comportamiento derivados

- `POST /auth/login` responde 429 tras cinco fallos también para un correo que no existe.
- Quien no tiene el permiso recibe 403 aunque el id no exista (antes 404).
- La edición y la baja de jugadores devuelven la vista pública a quien no puede leer datos de contacto.

## Riesgos aceptados y recomendaciones

| Riesgo | Detalle | Recomendación |
|---|---|---|
| Bloqueo de cuentas ajenas | Quien conozca un correo puede bloquearlo 15 minutos fallando a propósito; el límite por IP lo frena en parte | Vigilar los eventos `ACCOUNT_LOCKED` de la bitácora de accesos |
| El registro revela si un correo existe | `POST /auth/register` responde 409 por contrato | Mantener el límite por IP |
| Id de la cuenta en el historial de resultados | Es un identificador interno, sin nombre, correo ni teléfono; saber quién corrigió un resultado es parte de la trazabilidad | Ocultarlo a quien no administra el torneo si deja de ser necesario |
| Contadores en memoria | Con `WEB_CONCURRENCY` mayor que 1 los límites por IP se reparten entre procesos y el bloqueo de correos inexistentes se suma en Redis; con Redis caído vuelve a contarse por proceso. Entre varias réplicas del contenedor los límites por IP se multiplican | Mover los límites a un almacén común antes de usar réplicas |
| Salud sin límite | La consulta de salud toca la base y Redis y no tiene límite en la aplicación | Limitarla en el proxy si el servicio queda expuesto |
| Límites por IP detrás de un proxy | Sin configurar `trust proxy`, todas las peticiones comparten la IP del proxy | Configurarlo con la lista de proxies de confianza al desplegar detrás de uno |
| Tiempos máximos del servidor HTTP | Se usan los valores por omisión de Node para cabeceras y petición | Fijarlos según el despliegue o delegarlos al proxy |
| Caché de las respuestas de autenticación | `/auth/*` no envía `Cache-Control: no-store` | Añadirlo o imponerlo en el proxy |

## Fuera del alcance de esta auditoría

TLS, red, firewall de aplicaciones, denegación de servicio distribuida, herramientas externas de escaneo, doble factor,
CAPTCHA y rotación del secreto de firma.
