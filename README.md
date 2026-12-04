# ChessHub - Backend

API para la gestion de eventos y torneos de ajedrez: inscripciones, rondas, resultados, clasificacion y ratings.

## Requisitos

- Node.js 22 o superior
- pnpm 10
- Docker y Docker Compose

## Arranque rapido

Crear un archivo `.env` en la raiz con, como minimo:

```
DATABASE_URL=postgresql://chesshub:chesshub@localhost:5432/chesshub_dev
JWT_SECRET=un-secreto-de-al-menos-32-caracteres
```

El resto de variables tiene valor por omision (`PORT`, `BCRYPT_COST`, `CORS_ORIGINS`, `LOG_LEVEL`, `SMTP_*`, `APP_BASE_URL`, `STORAGE_DIR`).

Cache de lecturas (opcional):

| Variable | Descripcion | Por omision |
|---|---|---|
| `REDIS_URL` | URL de Redis (`redis://host:6379`). Sin ella se usa solo la memoria del proceso | sin definir |
| `CACHE_TTL_SECONDS` | Vigencia de cada entrada, de 1 a 3600 | 60 |
| `CACHE_LRU_CAPACITY` | Entradas del respaldo en memoria, de 10 a 100000 | 500 |

Notificaciones de cambios de estado (opcional):

| Variable | Descripcion | Por omision |
|---|---|---|
| `WORKER_ENABLED` | El servidor consume la cola de notificaciones; ponerla en `false` en replicas dedicadas a HTTP | `true` |
| `NOTIFICATION_ATTEMPTS` | Intentos por trabajo, de 1 a 20 | 5 |
| `NOTIFICATION_BACKOFF_MS` | Base de la espera exponencial entre intentos | 1000 |
| `MAIL_ENABLED` | Envia correo ademas de la bandeja (`SMTP_*`; Mailpit en local) | `false` |

Con `REDIS_URL` la cola vive en Redis (BullMQ); sin ella, en memoria del proceso.

Capacidad y limites (opcional):

| Variable | Descripcion | Por omision |
|---|---|---|
| `WEB_CONCURRENCY` | Procesos que atienden peticiones, de 1 a 16. Con mas de 1 exige `REDIS_URL` | 1 |
| `DB_POOL_MAX` | Conexiones a PostgreSQL por proceso, hasta 90 entre todos | 10 |
| `RATE_LIMIT_GLOBAL_PER_MINUTE` | Peticiones por IP y por minuto; la consulta de salud no cuenta | 120 |
| `RATE_LIMIT_AUTH_PER_MINUTE` | Peticiones por IP y por minuto en `/auth/*` | 10 |

```bash
pnpm install
docker compose up -d postgres redis mailpit
pnpm exec prisma generate --no-hints
pnpm db:deploy
pnpm db:seed
pnpm dev
```

La API queda en `http://localhost:3000`. Salud: `GET /api/v1/health`.

Para levantar todo en contenedores:

```bash
docker compose up -d --build api
```

## Documentacion interactiva

Con el servidor en marcha:

| Ruta | Contenido |
|---|---|
| `GET /api/docs` | Swagger UI para explorar y probar los endpoints |
| `GET /api/docs-json` (tambien `/api/docs.json`) | Documento OpenAPI 3.0.3 en JSON |

Las rutas son publicas. El documento se arma una sola vez, a partir de los mismos esquemas Zod que validan las peticiones y describe todas las rutas de la API, con sus alias en ingles, parametros, esquemas de respuesta, codigos de error y ejemplos con datos ficticios. En Swagger UI, el boton **Authorize** recibe el token de acceso que devuelve `POST /api/v1/auth/login`. Los datos de contacto de jugadores no aparecen en ningun ejemplo. Una prueba de contrato valida las respuestas reales contra lo documentado, y otra falla si alguna ruta del servidor no esta en el documento.

## Scripts

| Comando | Descripcion |
|---|---|
| `pnpm dev` | Servidor con recarga |
| `pnpm build` / `pnpm start` | Compila y ejecuta `dist/` |
| `pnpm worker` / `pnpm worker:start` | Consumidores de notificaciones y de eventos sin servidor HTTP (con `tsx` o desde `dist/`) |
| `pnpm typecheck` | Verificacion de tipos |
| `pnpm test` | Pruebas unitarias y de integracion |
| `pnpm test:cov` | Pruebas con cobertura (umbral 70 %) |
| `pnpm security` | Solo las pruebas de seguridad (`tests/security/`) |
| `pnpm db:deploy` | Aplica las migraciones |
| `pnpm db:seed` | Catalogo de roles y administrador de desarrollo |
| `pnpm db:seed:load` | Datos ficticios para las pruebas de carga (no corre en produccion) |
| `pnpm smoke` | Pruebas de humo contra el servidor en marcha |

## Rendimiento

El guion `scripts/k6_load_test.js` somete la API a 100 usuarios virtuales sostenidos y un pico de 250. Con `WEB_CONCURRENCY=4` cumple p95 menor que 200 ms y menos de 1 % de errores; con un solo proceso el p95 no llega a la meta. Mediciones, entorno y como repetirlo: [docs/rendimiento.md](docs/rendimiento.md).

## Pruebas

Las pruebas de integracion usan una base PostgreSQL real llamada `chesshub_test`. Crearla una vez:

```bash
docker compose exec postgres psql -U chesshub -d chesshub_dev -c "CREATE DATABASE chesshub_test"
```

Las migraciones se aplican solas al iniciar `pnpm test`.

Las pruebas de extremo a extremo (`tests/e2e/`) recorren la API completa con la base real: ciclo de vida del torneo (inscripcion, rondas, resultados, clasificacion, finalizacion y reportes), aislamiento de ambito entre torneos y plataforma (salud, documentacion, notificaciones y bitacora). Se ejecutan con el resto de la suite; para correrlas solas: `pnpm vitest run tests/e2e`.

La prueba de rendimiento (`tests/integration/read-performance.test.ts`) carga 50 000 jugadores y 5 000 torneos y tarda alrededor de 35 segundos.

### Integracion continua

El flujo `.github/workflows/ci.yml` se ejecuta en cada push, etiqueta `v*` y pull request: levanta PostgreSQL 16 y Redis 7 (con `TEST_REDIS_URL` corre la prueba de la cola BullMQ real; sin esa variable se omite), instala con `pnpm install --frozen-lockfile`, genera el cliente de Prisma y corre `pnpm typecheck`, `pnpm test:cov` (umbral global de 70 %) y `pnpm build`; ademas construye la imagen de Docker. Para reproducirlo en local basta con `pnpm typecheck && pnpm test:cov && pnpm build`.

**Cobertura:** el umbral global es de 70 % y la logica pura de `src/domain/` se mantiene por encima de 90 % de ramas en cada carpeta. La medicion excluye los puntos de entrada (`src/server.ts`, `src/primary.ts`, `src/http-process.ts` y `src/worker.ts`) y el cliente generado de Prisma (`src/generated/`): los primeros solo conectan procesos y senales, y su logica vive en `src/lib/cluster-supervisor.ts` y `src/worker-runtime.ts`, que si se miden. Tambien se excluyen los archivos que corren dentro de un hilo de calculo de reportes (`src/modules/reporting/report.worker.ts` y `src/lib/worker-thread.ts`), porque la cobertura de V8 no mide un hilo aparte; su logica vive en `src/lib/worker-protocol.ts`, que si se mide, y el pool real se prueba de extremo a extremo.

## Respaldo y operacion

`docker compose up -d --build` levanta, ademas de la API, el servicio `backup`: hace un respaldo de PostgreSQL (`pg_dump`, formato personalizado) al iniciar y despues cada `BACKUP_INTERVAL_HOURS` horas, y borra los que superan `BACKUP_RETENTION_DAYS` dias. Los archivos `chesshub_<fecha>.dump` quedan en el volumen `backups`.

| Variable | Descripcion | Por omision |
|---|---|---|
| `BACKUP_INTERVAL_HOURS` | Horas entre respaldos automaticos, al menos 1 | 24 |
| `BACKUP_RETENTION_DAYS` | Dias que se conserva cada respaldo | 7 |

Para probar una restauracion sin tocar la base de trabajo, `scripts/restore.sh <archivo.dump>` la carga en una base aparte y compara los conteos de las tablas principales. La guia completa (arranque, variables, primer administrador, salud, logs, respaldo manual, restauracion y actualizacion) esta en [docs/operacion.md](docs/operacion.md).

## Estructura

```
src/
  config/        variables de entorno validadas
  lib/           prisma, logger, cache, redis, correo, cola de trabajos y pool de hilos
  lib/adapters/  adaptadores de la cola de trabajos (BullMQ sobre Redis y en memoria)
  shared/        errores, validacion, paginacion
  middlewares/   autenticacion, limite de peticiones, errores
  domain/        logica pura (coincidencia de nombres, edad, cache, permisos, emparejamiento suizo, desempates, Elo, reportes)
  modules/       auth, users, players, categories, tournaments, registrations, rounds, pairings, games, notifications, audit, events, summaries, reporting, health, docs
  app.ts         createApp()
  server.ts      punto de entrada: un proceso o varios
  primary.ts     proceso principal cuando hay varios
  http-process.ts  arranque y cierre ordenado del proceso que atiende peticiones
  modules/reporting/usecases/  casos de uso de reportes (clasificacion, analitica, balance y datos de exportacion)
  worker.ts      consumidores independientes (notificaciones y eventos)
  worker-runtime.ts  arranque y cierre de los consumidores y del barrido de eventos
prisma/          esquema, migraciones y semilla
tests/           unit, integration y e2e
scripts/         pruebas de humo, carga, respaldo y restauracion
docs/            operacion, seguridad y rendimiento
```

## Endpoints de la version actual

| Metodo y ruta | Auth | Descripcion |
|---|---|---|
| `GET /`, `GET /api/v1/health` | no | Estado del servicio y de la base de datos |
| `POST /api/v1/auth/register` | no | Registro de cuenta |
| `POST /api/v1/auth/login` | no | Inicio de sesion |
| `GET /api/v1/auth/me` | Bearer | Perfil con roles y ambitos |
| `POST /api/v1/auth/refresh-token` | no | Renueva el token de acceso |
| `POST /api/v1/auth/logout` | Bearer | Cierra la sesion actual |
| `POST /api/v1/players` | Bearer | Alta de jugador |
| `GET /api/v1/players/:id` | Bearer | Consulta de jugador |

### Recursos con CRUD (entidades y catalogos)

Cada recurso ofrece `GET /` (paginado), `POST /`, `GET /:id`, `PATCH /:id` y `DELETE /:id` (baja logica) bajo `/api/v1`, con Bearer. Leer requiere sesion; escribir requiere un rol con permiso (por ambito cuando aplica).

| Recurso (espanol / ingles) | Notas |
|---|---|
| `/categorias` / `/categories` | Nombre unico sin distinguir mayusculas; rango de edades y costo; filtro `edad` |
| `/torneos` / `/tournaments` | Filtros `q`, `estado` (varios), `ciudad`, `categoryId`, `abiertas`, `desde`, `hasta`; `/:id/categorias` vincula categorias |
| `/jugadores` / `/players` | Filtros `q` (nombre o FIDE), `fideId`, `sex`, `edadMin`, `edadMax`, `ratingMin`, `ratingMax`, `club`, `status` y `federation` (los tres ultimos admiten varios valores); el rating exige permiso propio |
| `/rondas` / `/rounds` | Numero unico por torneo, hasta las rondas planeadas |
| `/emparejamientos` / `/pairings` | Mesa y jugador unicos por ronda; sin negras es descanso (bye) |
| `/partidas` / `/games` | Resultado `PENDING` al crear; PGN y fecha opcionales |

Los listados usan `page`, `limit`, `sortBy`, `order` e `includeInactive`. Los filtros con varios valores los reciben separados por coma (maximo 10, por ejemplo `estado=3,4`); un valor invalido responde 422. Una referencia a un registro inexistente en el cuerpo responde 400 `REFERENCE_NOT_FOUND`.

### Inscripciones y generacion de rondas

| Metodo y ruta | Permiso | Descripcion |
|---|---|---|
| `POST /api/v1/torneos/:id/inscripciones` | `registration:manage` | Inscribe a `{ playerId, categoryId }`; responde 201 con el folio |
| `GET /api/v1/torneos/:id/inscripciones` | `registration:manage` | Lista paginada (por omision solo activas); filtros `status`, `paymentStatus`, `categoryId` |
| `DELETE /api/v1/torneos/:id/inscripciones/:registrationId` | `registration:manage` | Cancela, libera el cupo y conserva el folio |
| `PATCH /api/v1/torneos/:id/inscripciones/:registrationId/pago` | `payment:confirm` | Confirma el pago |
| `POST /api/v1/torneos/:id/rondas/generar` | `round:manage` | Cierra la ronda anterior y genera la siguiente |

Alias en ingles: `/tournaments/:id/registrations` y `/tournaments/:id/rounds/generate`. Los permisos se evaluan por rol y ambito del torneo.

- **Cupo y folio:** se reservan con una sola sentencia condicional en la base; no se vende un cupo de mas ni se repite un folio aunque lleguen muchas peticiones a la vez. Errores de conflicto: `CAPACITY_FULL`, `ALREADY_REGISTERED`, `REGISTRATION_CLOSED`, `AGE_NOT_ELIGIBLE`.
- **Generar ronda:** requiere al menos 2 inscripciones activas y que las partidas de la ronda anterior tengan resultado; la ronda anterior pasa a `FINISHED` y la nueva queda `IN_PROGRESS`, todo en una transaccion. Errores de conflicto: `NOT_ENOUGH_PLAYERS`, `PREVIOUS_ROUND_UNFINISHED`, `ROUNDS_COMPLETE`, `ROUND_DUPLICATE`, `NO_VALID_PAIRING`.
- **Emparejamiento:** sistema suizo; ordena por puntaje, Buchholz, rating y folio; el jugador que queda solo en su grupo de puntaje baja al grupo mas cercano; nadie repite rival ni descansa dos veces; el balance de color se mantiene entre -2 y +2.
- Los listados de inscripciones nunca incluyen telefono ni correo.

### Estados del torneo y notificaciones

Ciclo: `REGISTRATION_OPEN` (convocatoria) → `REGISTRATION_CLOSED` (inscripciones cerradas) → `IN_PROGRESS` (en juego) ⇄ `ROUND_IN_PROGRESS` (ronda en curso) → `FINISHED` (finalizado); `CANCELLED` (cancelado) es posible desde cualquier estado no final. Finalizado y cancelado no tienen salida.

| Metodo y ruta | Permiso | Descripcion |
|---|---|---|
| `PATCH /api/v1/torneos/:id/estado` | `tournament:update` | Cambia el estado con `{ estado, motivo? }`; el estado puede ir como codigo, nombre en espanol o numero (1 a 6) |
| `PATCH /api/v1/torneos/:id/convocatoria`, `/inscripciones_cerradas`, `/en_juego`, `/ronda_en_curso`, `/finalizado`, `/cancelado` | `tournament:update` | Lo mismo con el destino fijado por la ruta; solo `/cancelado` usa `motivo` |
| `GET /api/v1/torneos/:id/historial-estados` | autenticado | Cambios de estado, del mas reciente al mas antiguo |
| `GET /api/v1/notificaciones` | autenticado | Bandeja propia, paginada; filtro `leida=true\|false` |
| `GET /api/v1/notificaciones/unread-count` | autenticado | `{ count }` de las no leidas |
| `PATCH /api/v1/notificaciones/:id/leida` | autenticado | Marca una como leida (idempotente); una ajena responde 404 |
| `PATCH /api/v1/notificaciones/leer-todas` | autenticado | Marca todas las propias; responde `{ updated }` |

Alias en ingles: `/tournaments/:id/status`, `/status-history`, `/notifications`, `/:id/read` y `/read-all`.

- **Transiciones:** se validan en el dominio y se aplican en una transaccion con el torneo bloqueado, junto con el historial y el encolado del aviso. Errores: 422 `INVALID_STATE_TRANSITION` (la transicion no existe) y 422 `STATE_PRECONDITION_FAILED` (faltan condiciones: al menos 2 inscritos para iniciar, ronda con mesas para ponerla en curso, partidas con resultado para cerrarla, rondas terminadas para finalizar). Un estado desconocido responde 400.
- **Rondas:** `ronda_en_curso` inicia la ronda abierta y volver a `en_juego` la cierra. Generar una ronda exige el torneo en `IN_PROGRESS` (409 `TOURNAMENT_NOT_IN_PROGRESS` en caso contrario).
- **Avisos:** el cambio genera un trabajo en la cola; un consumidor crea una notificacion para el creador del torneo y para quien tenga un rol con ambito de ese torneo. El proceso es idempotente: un reintento no duplica filas ni correos. Si la cola no acepta el trabajo, la transaccion se revierte y la API responde 503 `QUEUE_UNAVAILABLE`.
- **Consumidor:** va integrado en el servidor (`WORKER_ENABLED=true`) o corre aparte con `pnpm worker`.

### Ratings por sistema y ritmo

| Metodo y ruta | Permiso | Descripcion |
|---|---|---|
| `GET /api/v1/jugadores/:id/ratings` | autenticado | Historial paginado, del mas reciente al mas antiguo; filtros `system` y `pace` |
| `POST /api/v1/jugadores/:id/ratings` | `rating:update` | Agrega una version `{ system, pace, value, stateCode?, validFrom? }`; responde 201 |

Alias en ingles: `/players/:id/ratings`.

- **Sistemas y ritmos:** `FIDE`, `NATIONAL` y `STATE` (este ultimo lleva `stateCode`, de 2 a 5 letras) en `STANDARD`, `RAPID` y `BLITZ`. El historial solo crece: corregir un valor es registrar otro con vigencia posterior. Un duplicado exacto responde 409 `RATING_DUPLICATE`.
- **Rating del torneo:** `ratingSystem` (por omision `FIDE`), `ratingPace` (`STANDARD`) y `ratingStateCode` indican con que rating se siembra y empareja. Si el jugador no tiene el preferido se usa FIDE, luego nacional y luego estatal del mismo ritmo; en ritmo estandar, como ultimo recurso, la columna `ratingElo`.
- **Desempates:** `domain/tiebreaks` incluye Buchholz, corte 1, mediano 1, Sonneborn-Berger, victorias, victorias con negras, enfrentamiento directo y progresivo; `rankStandings` los aplica en el orden que se le indique.

### Resultados de partidas

| Metodo y ruta | Permiso | Descripcion |
|---|---|---|
| `PUT /api/v1/partidas/:id/resultado` (tambien `PATCH`) | `game:manage` sobre el torneo | Registra o corrige el resultado con `{ result, version?, reason? }`; responde 200 con la partida y su `version` |
| `GET /api/v1/partidas/:id/historial-resultados` | autenticado | Historial paginado de resultados, con quien lo cambio, el motivo y si fue una correccion |
| `GET /api/v1/partidas/pendientes` | autenticado | Partidas sin resultado de rondas en curso, dentro del ambito del usuario; filtro `tournamentId` |

Alias en ingles: `/games/:id/result`, `/games/:id/result-history` y `/games/pending`. El campo `result` admite `1-0`, `0-1`, `1/2-1/2`, `blancas`, `negras`, `tablas` o el codigo; tambien se aceptan `resultado` y `motivo`.

- **Version:** cada partida empieza en `version` 1 y cada resultado o correccion la incrementa. Si se envia `version` y ya cambio, responde 409 `VERSION_CONFLICT`; dos peticiones simultaneas nunca se pisan.
- **Correccion:** cambiar un resultado ya registrado queda en el historial con `isCorrection`. Solo se registra o corrige mientras la ronda esta en curso; si ya termino responde 409 `ROUND_NOT_IN_PROGRESS`.
- **Ambito:** un usuario sin permiso sobre el torneo recibe 403 `OUT_OF_SCOPE`; una partida inexistente o con identificador mal formado, 404.

### Bitacora de auditoria y eventos

| Metodo y ruta | Permiso | Descripcion |
|---|---|---|
| `GET /api/v1/audit-logs` | `audit:read` (ambito federativo) | Bitacora paginada; filtros `entidad`, `entidadId`, `actorId`, `accion`, `desde`, `hasta` |
| `GET /api/v1/eventos` (alias `/events`) | `audit:read` (ambito federativo) | Eventos de dominio paginados; filtros `type`, `aggregateId`, `desde`, `hasta`, `processed` |
| `GET /api/v1/torneos/:id/resumen` (alias `/tournaments/:id/summary`) | autenticado | Resumen del torneo: inscripciones activas, rondas generadas y terminadas, partidas jugadas y pendientes |

- **Bitacora inmutable:** cada operacion que cambia datos del torneo (torneo, vinculo de categorias, inscripciones, pagos, rondas, emparejamientos, partidas y estados) escribe una fila con el actor, la accion, la entidad, el estado anterior y el posterior, el identificador de la peticion y la IP. La fila se inserta en la misma transaccion que el cambio: si algo falla, no queda ni el cambio ni la bitacora. Los triggers de la base rechazan `UPDATE` y `DELETE` en `audit_logs` y en `game_result_history`, y la API no ofrece ningun verbo de escritura sobre ellas. Nunca incluyen telefono, correo, fecha de nacimiento, identificacion, tokens ni contrasenas.
- **`TRUNCATE` no se bloquea:** los triggers no lo interceptan. En produccion el usuario de la aplicacion no debe ser dueno de las tablas ni tener el privilegio `TRUNCATE`, y las migraciones se aplican con otro usuario.
- **Solo ambito federativo:** `/audit-logs` y `/eventos` responden 200 a SUPER_ADMIN y FEDERATION_ADMIN; quien tiene el permiso solo sobre un torneo recibe 403 `OUT_OF_SCOPE`, y sin sesion, 401.
- **Eventos de dominio:** `tournament.state_changed`, `tournament.updated`, `tournament.structure_changed`, `registration.created`, `registration.cancelled`, `round.generated` y `game.result_recorded`. Se guardan en `domain_events` dentro de la misma transaccion del cambio (patron outbox) y se encolan despues del commit.
- **Consistencia eventual del resumen:** un consumidor idempotente procesa cada evento y reconstruye el resumen del torneo desde las tablas de origen, por lo que el resumen puede ir unos instantes por detras de la escritura. Si el encolado falla, el evento queda sin procesar y un barrido periodico lo reintenta; reprocesar un evento no altera el resultado.

Variables del consumidor de eventos (opcionales):

| Variable | Descripcion | Por omision |
|---|---|---|
| `EVENT_ATTEMPTS` | Intentos por evento, de 1 a 20 | 5 |
| `EVENT_BACKOFF_MS` | Base de la espera exponencial entre intentos | 1000 |
| `EVENT_SWEEP_INTERVAL_MS` | Cada cuanto se buscan eventos sin procesar | 30000 |
| `EVENT_SWEEP_MIN_AGE_MS` | Antiguedad minima de un evento para reencolarlo | 15000 |
| `EVENT_SWEEP_BATCH` | Eventos reencolados por barrido, de 1 a 1000 | 100 |

### Reportes, clasificacion y exportaciones

| Metodo y ruta | Permiso | Descripcion |
|---|---|---|
| `GET /api/v1/reportes/clasificacion` (alias `/reports/standings`) | `report:read` | Con `torneoId`, la clasificacion del torneo con sus desempates; sin el, los torneos del alcance con su podio |
| `GET /api/v1/reportes/analitica` (alias `/reports/analytics`) | `report:read` | Jugadores por club, federacion y rango de rating, resultados, partidas por ronda, duracion media, inscripciones, rendimiento, cuadro de honor y, con `torneoId`, la variacion de Elo estimada |
| `GET /api/v1/reportes/balance` (alias `/reports/balance`) | `report:balance` | Ingresos confirmados y pendientes, cancelaciones y ocupacion por torneo y categoria |
| `GET /api/v1/reportes/exportar/excel` (alias `/reports/export/excel`) | `report:read` (`report:balance` con `reporte=balance`) | El mismo reporte como archivo `.xlsx` |
| `GET /api/v1/reportes/exportar/pdf` (alias `/reports/export/pdf`) | `report:read` (`report:balance` con `reporte=balance`) | El mismo reporte como PDF |
| `GET /api/v1/torneos/:id/clasificacion` (alias `/tournaments/:id/standings`) | `report:read` | Clasificacion de un torneo, con `categoriaId`, `desempates`, `page` y `limit` |
| `GET /api/v1/torneos/:id/desempates` (alias `/tournaments/:id/tiebreaks`) | `report:read` | Orden de desempates aplicado, criterios disponibles y el valor de cada uno por jugador |

Parametros (todos opcionales): `torneoId`, `categoriaId`, `desde` y `hasta` (filtran por la fecha de inicio del torneo), `desempates` (criterios separados por coma: `BUCHHOLZ`, `BUCHHOLZ_CUT1`, `BUCHHOLZ_MEDIAN1`, `SONNEBORN_BERGER`, `WINS`, `BLACK_WINS`, `DIRECT_ENCOUNTER`, `PROGRESSIVE`), `page` y `limit`, y en las exportaciones `reporte` (`clasificacion` por omision, `analitica` o `balance`). Tambien se aceptan los nombres en ingles (`tournamentId`, `categoryId`, `from`, `to`, `tiebreaks`, `report`).

- **Permisos y ambito:** `report:read` lo tienen SUPER_ADMIN, FEDERATION_ADMIN, STATE_ADMIN, MUNICIPAL_ADMIN y ORGANIZER; `report:balance` ademas TREASURER. Sin `torneoId` el agregado solo incluye los torneos del alcance del usuario (todos con ambito federativo; los asignados y los que creo en otro caso). El orden de respuesta es 401 sin token, 403 `FORBIDDEN` sin permiso, 422 por parametros invalidos, 404 si el torneo no existe y 403 `OUT_OF_SCOPE` si no tiene ambito sobre el.
- **Clasificacion final:** al pasar un torneo a `finalizado` se guarda una copia de su clasificacion en `final_standings` (solo insercion, dentro de la misma transaccion del cambio de estado). Un torneo finalizado se sirve de esa copia; uno en curso se deriva de los resultados y se guarda en cache hasta el siguiente cambio auditado. Pedir otro orden de `desempates`, o un torneo finalizado antes de existir la copia, se calcula al momento. Con `categoriaId` la posicion se renumera dentro de la categoria (1, 2, 2, 4).
- **Calculo en hilos:** los reportes se calculan en el proceso del servidor si la entrada es pequena y en un pool de Worker Threads si no, para no bloquear la atencion de otras peticiones. Si un calculo excede el tiempo maximo responde 503 `REPORT_TIMEOUT` con `Retry-After: 5`.
- **Exportaciones en streaming:** el `.xlsx` y el PDF se generan y se envian en la misma respuesta; no se guarda ningun archivo en el servidor. El nombre de la descarga es `reporte-<tipo>-<AAAA-MM-DD>` con su extension. El backend no recibe ni guarda archivos Excel.
- **Elo estimado:** la variacion que muestra la analitica con `torneoId` es una estimacion con el rating vigente a la fecha de inicio del torneo (factor K del jugador, 20 si no tiene); no se guarda ni modifica ningun rating.
- **Privacidad:** ni las respuestas ni las celdas de Excel ni el texto del PDF incluyen telefono, correo, fecha de nacimiento ni identificaciones; solo nombre, club, federacion y rating.

Variables de los reportes (opcionales):

| Variable | Descripcion | Por omision |
|---|---|---|
| `REPORT_WORKERS` | Hilos del pool de calculo, de 1 a 8 | 2 |
| `REPORT_TIMEOUT_MS` | Tiempo maximo de un calculo en un hilo, de 100 a 120000 | 10000 |
| `REPORT_INLINE_MAX_ROWS` | Con menos filas de entrada se calcula en linea; con 0 siempre se usa un hilo | 2000 |

Con `LOG_LEVEL=debug` el registro indica si cada reporte se calculo en linea o en un hilo.

## Cache

Los listados y el detalle de torneos y categorias, y la vista publica del listado de jugadores, se guardan en Redis con respaldo en memoria. Cada escritura invalida el recurso afectado. La vista con datos de contacto nunca se guarda. Si Redis no esta disponible la API sigue respondiendo, y `GET /api/v1/health` muestra `redis: down` sin devolver 503.

Las busquedas por texto usan indices de trigramas (`pg_trgm`); la migracion `search_indexes` crea la extension, por lo que el usuario de la base necesita permiso para ello.

Los errores tienen la forma `{ status, statusCode, code, message, errors? }`.

## Seguridad

- Contrasenas con bcrypt (costo 12; 4 solo con `NODE_ENV=test`).
- JWT con sesion verificada en base de datos en cada peticion.
- Refresh token con rotacion y deteccion de reutilizacion.
- Bloqueo temporal tras 5 intentos fallidos, exista o no la cuenta, y limite de peticiones.
- Permisos por rol y ambito comprobados antes de buscar el recurso.
- Entradas con bytes nulos o anidadas en exceso se rechazan; los errores no incluyen trazas ni SQL.
- Los datos de contacto de jugadores no salen en respuestas publicas ni a roles sin permiso para leerlos.

El informe de la auditoria (mapa OWASP API 2023, hallazgos, riesgos aceptados y como ejecutar las pruebas) esta en [docs/seguridad.md](docs/seguridad.md).
