# Changelog

## [1.0.0]

### Agregado
- Varios procesos de la API con `WEB_CONCURRENCY` (1 por omision): un proceso principal reparte las peticiones, reemplaza al que cae y apaga en orden. Las colas se consumen en un solo proceso.
- Variables `RATE_LIMIT_GLOBAL_PER_MINUTE` (120), `RATE_LIMIT_AUTH_PER_MINUTE` (10) y `DB_POOL_MAX` (10); `docker-compose.yml` las pasa al contenedor.
- Datos ficticios de carga (`pnpm db:seed:load`): 200 torneos, 5 000 jugadores y una cuenta lectora sin roles. Se niega a correr en produccion.
- Informe `docs/rendimiento.md`.

### Cambiado
- El guion de k6 usa la cuenta lectora y agrega la busqueda de torneos en convocatoria; conserva etapas y umbrales.
- `GET` y `HEAD` de la consulta de salud no cuentan para el limite global.
- Con varios procesos los limites por IP se reparten entre ellos y el bloqueo de correos inexistentes se suma en Redis.
- La version del paquete pasa a `1.0.0`.

### Corregido
- Un recurso sin escrituras no tenia version de cache en Redis y cada lectura contaba un fallo: la primera lectura la crea.

### Verificacion
- Carga y pico con k6 (hasta 250 usuarios virtuales) con 4 procesos: p95 de 95 ms, 0 % de peticiones fallidas, 100 % de comprobaciones, 352 peticiones por segundo, sin reinicios y cerca de 94 % de aciertos de Redis. Con un solo proceso el p95 queda entre 670 y 715 ms y no cumple el umbral de 200 ms.
- Contra la API en contenedor con la configuracion por omision: humo y script oficial de seguridad en verde.

## [0.5.0-e5.1]

### Agregado
- Pruebas de seguridad en `tests/security/` (script `pnpm security`): matriz de acceso por rol y torneo con una prueba de guarda para rutas nuevas, recursos propios y datos de contacto, asignacion masiva, entradas hostiles, endurecimiento de tokens, fuerza bruta, carreras de cuentas y de torneo, resiliencia HTTP y fugas en respuestas y registros.
- Copia del script oficial `scripts/security_robustness_test.js`.
- Informe `docs/seguridad.md`: mapa OWASP API Security Top 10 2023, hallazgos con severidad y prueba, y riesgos aceptados.

### Cambiado
- `POST /auth/login` responde 429 `ACCOUNT_LOCKED` tras cinco fallos seguidos tambien para un correo que no existe.
- En las operaciones sobre un recurso, quien no tiene el permiso recibe 403 aunque el id no exista.
- La version del paquete pasa a `0.5.0-e5.1`.

### Corregido
- `X-Frame-Options` pasa de `SAMEORIGIN` a `DENY`.
- `PATCH` y `DELETE` de jugadores ya no devuelven datos de contacto a roles que no pueden leerlos.
- Un byte nulo en el cuerpo (400) o en la consulta (422) y un cuerpo anidado a mas de 64 niveles se rechazan en lugar de terminar en error 500.
- Una ruta con codificacion de URL rota responde 400 en lugar de 500.
- Las pruebas de planes de ejecucion ya no dependen de la eleccion del planificador.
- `pnpm.overrides` fija `cross-spawn` `^7.1.0` (la trae `prisma`) por un aviso critico de inyeccion de comandos en Windows.

### Verificacion
- `pnpm test:cov` con Redis real: 142 archivos y 2 299 pruebas aprobadas, sin omitidas. Cobertura global de 97.8 % en sentencias, 93.0 % en ramas, 99.1 % en funciones y 99.1 % en lineas; cada carpeta de `src/domain/` supera 90 % de ramas.
- `pnpm typecheck` limpio y `pnpm audit` sin vulnerabilidades conocidas.
- Contra la API en contenedor: script oficial de seguridad 11 de 11 y humo 60 de 60.

## [0.4.0-e4.2]

### Agregado
- Documentacion interactiva: Swagger UI en `GET /api/docs` y documento OpenAPI 3.0.3 en `GET /api/docs-json` (alias `/api/docs.json`). Publicas, con politica de contenido propia solo en `/api/docs`.
- Documento generado desde los esquemas Zod de validacion con un registro de operaciones por modulo (`src/modules/docs/registry/`) y la logica de armado en `src/domain/openapi/`. Cubre todas las rutas de la API con sus alias en ingles, parametros, esquemas de respuesta 2xx, errores, esquema de seguridad `bearerAuth` y ejemplos con datos ficticios. Se construye una sola vez.
- Pruebas de la documentacion: inventario de rutas del servidor contra el documento (falla si falta o sobra una), validez con `@apidevtools/swagger-parser`, contrato en vivo de las respuestas contra los esquemas declarados, privacidad (sin telefono, correo, nacimiento ni identificaciones en el documento) y rutas protegidas sin token (401).
- Pruebas de extremo a extremo (`tests/e2e/`): ciclo de vida completo del torneo en siete grupos, aislamiento de ambito entre torneos y plataforma (salud, documentacion, notificaciones, bitacora y eventos).
- Respaldo automatico de PostgreSQL: servicio `backup` de Compose con `pg_dump` en formato personalizado al iniciar y cada `BACKUP_INTERVAL_HOURS` horas, escritura a archivo temporal y renombrado al terminar, y retencion de `BACKUP_RETENTION_DAYS` dias aplicada solo tras un respaldo exitoso. Volumen `backups`.
- `scripts/backup.sh` y `scripts/restore.sh`: el segundo restaura en una base aparte (`chesshub_restore_check`) y compara los conteos de `users`, `roles`, `user_roles`, `sessions`, `tournaments`, `players`, `registrations`, `games` y `audit_logs`.
- Guia de operacion en `docs/operacion.md`: requisitos, arranque, variables, migraciones y primer administrador, salud y logs, respaldo, restauracion, actualizacion y privacidad.
- Variables `BACKUP_INTERVAL_HOURS` y `BACKUP_RETENTION_DAYS`, leidas solo por el servicio `backup`.
- Prueba de redaccion de registros: `authorization`, `cookie`, `password`, `refreshToken` y `token` salen como `[REDACTED]`.

### Cambiado
- El script `pnpm smoke` evalua el entregable e4.2 (60 rutas).
- Mailpit queda fijado en `axllent/mailpit:v1.33.0` en lugar de `latest`.
- La configuracion de redaccion del logger se exporta como `logRedaction` para probarla.
- La version del paquete pasa a `0.4.0-e4.2`; el documento OpenAPI la toma de `package.json`.
- `pnpm.overrides` fija versiones corregidas de dependencias indirectas: `lodash` `^4.18.0` y `effect` `^3.22.1` (las trae `prisma`) y `uuid` `^11.1.1` (la trae `exceljs`).

### Verificacion
- `pnpm audit` antes de los overrides: 2 altas (`lodash`, `effect`) y 2 moderadas (`lodash`, `uuid`), todas en dependencias indirectas; despues: sin vulnerabilidades conocidas.
- `pnpm typecheck` limpio. `pnpm test:cov`: 130 archivos y 1 882 pruebas aprobadas; 1 archivo y 13 pruebas omitidas (las que requieren Redis real, que se activan con `TEST_REDIS_URL`). Cobertura global de 97 % en sentencias y 92 % en ramas; cada carpeta de `src/domain/` supera 90 % de ramas, incluida `openapi/`.
- Humo contra la API en contenedor: 60 de 60.
- Salud con el contenedor: `database: up`, `redis: up`.
- Respaldo: el servicio genera el primer archivo al arrancar y uno manual con `backup.sh`; la retencion elimino un archivo de 2020 y conservo los recientes, sin archivos temporales.
- Restauracion: la base restaurada coincide con la de trabajo en las nueve tablas comparadas (con 2 usuarios, 10 roles, 1 asignacion de rol y 3 sesiones). Las tablas de torneos, jugadores, inscripciones, partidas y bitacora estaban vacias en esa prueba.

### Notas
- La semilla no corre dentro de la imagen (no incluye `src/`) y no crea administrador con `NODE_ENV=production`; el primer administrador se crea desde el equipo del operador, como indica `docs/operacion.md`.

## [0.4.0-e4.1]

### Agregado
- Clasificacion: `GET /reportes/clasificacion` (alias `/reports/standings`) con `torneoId`, `categoriaId`, `desempates`, `page` y `limit`. Con `torneoId` devuelve una fila por jugador con puntos, valor de cada desempate y datos publicos (nombre, club, federacion y rating); sin el, los torneos del alcance con su podio. Con `categoriaId` la posicion se renumera dentro de la categoria (1, 2, 2, 4). Rutas auxiliares `GET /torneos/:id/clasificacion` y `GET /torneos/:id/desempates` (con alias en ingles).
- Analitica: `GET /reportes/analitica` (alias `/reports/analytics`) con jugadores por club, federacion y rango de rating de 200 puntos, resultados, partidas por ronda, duracion media, inscripciones por categoria, rendimiento por jugador y cuadro de honor (tres primeros de cada categoria de los torneos finalizados). Con `torneoId` suma la variacion de Elo estimada, rotulada como estimada y con la fecha del rating usado; no se guarda ni modifica ningun rating.
- Balance: `GET /reportes/balance` (alias `/reports/balance`) con ingresos confirmados y pendientes, cancelaciones y ocupacion por torneo y categoria, sumando centavos enteros.
- Exportaciones: `GET /reportes/exportar/excel` y `GET /reportes/exportar/pdf` (alias `/reports/export/excel` y `/reports/export/pdf`) con el parametro `reporte` (`clasificacion`, `analitica` o `balance`). El archivo se genera y se envia en la misma respuesta, sin guardarse en el servidor; la descarga se llama `reporte-<tipo>-<AAAA-MM-DD>`.
- Permisos `report:read` (SUPER_ADMIN, FEDERATION_ADMIN, STATE_ADMIN, MUNICIPAL_ADMIN y ORGANIZER) y `report:balance` (los anteriores y TREASURER). Sin `torneoId` el agregado solo incluye los torneos del alcance del usuario; un torneo ajeno responde 403 `OUT_OF_SCOPE`. Orden de respuesta: 401, 403, 422, 404.
- Clasificacion final: la tabla `final_standings`, de solo insercion, guarda la copia de la clasificacion al pasar un torneo a `finalizado`, dentro de la misma transaccion del cambio de estado. Un torneo finalizado se sirve de esa copia.
- Cache de la clasificacion de los torneos en curso, invalidada por cada cambio auditado (resultado, inscripcion, estado y demas operaciones de la unidad de trabajo).
- Calculo de reportes en un pool de Worker Threads con tiempo maximo: la entrada pequena se calcula en linea y la grande en un hilo, sin bloquear el ciclo de eventos. Si se excede el tiempo maximo responde 503 `REPORT_TIMEOUT` con `Retry-After: 5`. El pool se cierra en el apagado ordenado del servidor.
- Variables `REPORT_WORKERS`, `REPORT_TIMEOUT_MS` y `REPORT_INLINE_MAX_ROWS`; `docker-compose.yml` las pasa al contenedor.
- Logica pura en `src/domain/reports` (clasificacion con renumeracion por categoria, analitica, balance y tablas de exportacion) y `src/domain/elo/tournament-elo.ts`.
- Dependencias `exceljs` y `pdfkit`.
- Migracion `final_standings`: tabla, restriccion CHECK, indice por posicion y trigger de solo insercion.
- Pruebas de calculo contra tablas hechas a mano, copia final y su reversion, cache, hilos, exportaciones, matriz de roles y ambito de todas las rutas, privacidad (sin telefono, correo, nacimiento ni documento en respuestas, celdas de Excel ni PDF), no bloqueo del ciclo de eventos y contrato.

### Cambiado
- El script `pnpm smoke` evalua el entregable e4.1.
- La unidad de trabajo invalida la cache de clasificaciones despues del commit, solo si la operacion escribio bitacora.
- La medicion de cobertura excluye los archivos que corren dentro de un hilo de calculo (`src/modules/reporting/report.worker.ts` y `src/lib/worker-thread.ts`); su logica vive en `src/lib/worker-protocol.ts`.

## [0.3.0-e3.2]

### Agregado
- Resultados de partidas: `PUT` y `PATCH /partidas/:id/resultado` (alias `/games/:id/result`) con `{ result, version?, reason? }`. El resultado admite `1-0`, `0-1`, `1/2-1/2`, `blancas`, `negras`, `tablas` o el codigo. Requiere `game:manage` sobre el torneo.
- Control optimista con la columna `version` de `games`: cada resultado o correccion la incrementa y una version desactualizada responde 409 `VERSION_CONFLICT`. Peticiones simultaneas sobre la misma partida no se pisan.
- Correccion de resultados con historial: `GET /partidas/:id/historial-resultados` (alias `/games/:id/result-history`). Corregir con la ronda terminada responde 409 `ROUND_NOT_IN_PROGRESS`.
- `GET /partidas/pendientes` (alias `/games/pending`): partidas sin resultado de rondas en curso dentro del ambito del usuario.
- Bitacora de auditoria inmutable (`audit_logs`) con actor, accion, entidad, estado anterior y posterior, identificador de la peticion e IP, y `GET /audit-logs` con filtros `entidad`, `entidadId`, `actorId`, `accion`, `desde` y `hasta`. Cubre torneos, vinculo de categorias, inscripciones, pagos, rondas, emparejamientos, partidas y cambios de estado.
- Triggers de solo insercion en `audit_logs` y `game_result_history`: `UPDATE` y `DELETE` se rechazan. `TRUNCATE` no se bloquea; en produccion el usuario de la aplicacion no debe ser dueno de las tablas ni tener ese privilegio.
- Eventos de dominio con patron outbox (`domain_events`) y `GET /eventos` (alias `/events`) con filtros `type`, `aggregateId`, `desde`, `hasta` y `processed`. El evento se inserta en la misma transaccion que el cambio y se encola despues del commit.
- Consumidor idempotente de eventos sobre BullMQ, con reintentos y espera exponencial, y barrido periodico de eventos sin procesar.
- Proyeccion de lectura `tournament_summaries` y `GET /torneos/:id/resumen` (alias `/tournaments/:id/summary`), eventualmente consistente.
- Unidad de trabajo atomica: el cambio, la bitacora y el evento se confirman o se revierten juntos; el contexto de la peticion (actor, identificador, IP) viaja por `AsyncLocalStorage`.
- `/audit-logs` y `/eventos` solo para el ambito federativo (SUPER_ADMIN y FEDERATION_ADMIN); un permiso limitado a un torneo responde 403 `OUT_OF_SCOPE`.
- Variables `EVENT_ATTEMPTS`, `EVENT_BACKOFF_MS`, `EVENT_SWEEP_INTERVAL_MS`, `EVENT_SWEEP_MIN_AGE_MS` y `EVENT_SWEEP_BATCH`.
- Codigos `ROUND_NOT_IN_PROGRESS` y `VERSION_CONFLICT` (409).
- Migracion `results_events_audit`: tablas `game_result_history`, `domain_events`, `audit_logs` y `tournament_summaries`, columna `games.version` y triggers de solo insercion.
- Pruebas de cobertura de la bitacora por operacion, reversion con fallos forzados en eventos, bitacora e historial, inmutabilidad, privacidad (sin datos personales en bitacora, eventos ni respuestas), aislamiento por ambito y consumidor contra un Redis real.

### Cambiado
- La comprobacion de salud consulta la base con la API de Prisma, sin SQL crudo.
- El arranque y el cierre de los consumidores quedan en `src/worker-runtime.ts`; `server.ts` y `worker.ts` solo conectan procesos y senales y se excluyen de la medicion de cobertura junto con el cliente generado de Prisma.
- Cobertura global de 96 % de sentencias y de 92 % de ramas, con la logica de `src/domain/` por encima de 90 % de ramas en cada carpeta.
- El script `pnpm smoke` evalua el entregable e3.2.

## [0.3.0-e3.1]

### Agregado
- Maquina de estados del torneo (`domain/state-machines`): convocatoria, inscripciones cerradas, en juego, ronda en curso, finalizado y cancelado, con las transiciones validas y sus condiciones (al menos 2 inscritos para iniciar, una ronda con mesas para ponerla en curso, partidas con resultado para cerrarla y rondas terminadas para finalizar). Finalizado y cancelado no tienen salida.
- `PATCH /torneos/:id/estado` (alias `/tournaments/:id/status`) con `{ estado, motivo? }`, donde el estado puede ir como codigo, nombre en espanol o numero del ciclo, y las rutas por nombre `/convocatoria`, `/inscripciones_cerradas`, `/en_juego`, `/ronda_en_curso`, `/finalizado` y `/cancelado`. Requieren `tournament:update` sobre el torneo.
- `GET /torneos/:id/historial-estados` (alias `/status-history`): cambios de estado paginados, del mas reciente al mas antiguo, con actor y motivo.
- La transicion se aplica en una sola transaccion con el torneo bloqueado: estado, efecto sobre la ronda (inicio o cierre), historial y encolado del aviso. Veinte peticiones simultaneas a la misma transicion dan un solo 200.
- Notificaciones: `GET /notificaciones` (alias `/notifications`, filtro `leida`), `GET /notificaciones/unread-count`, `PATCH /notificaciones/:id/leida` y `PATCH /notificaciones/leer-todas`. Solo se ven y modifican las propias; una ajena responde 404.
- Cola de notificaciones: BullMQ sobre Redis cuando hay `REDIS_URL` y cola en memoria sin ella. El trabajo se encola dentro de la transaccion; si la cola no responde en 2 s, la transaccion se revierte y la API responde 503 `QUEUE_UNAVAILABLE`. El consumidor es idempotente (reintentos con espera exponencial, sin filas ni correos duplicados) y avisa al creador del torneo y a quien tiene un rol con ambito de ese torneo.
- Correo opcional de cada aviso con Nodemailer (`MAIL_ENABLED`, `SMTP_*`).
- Consumidor integrado en el servidor (`WORKER_ENABLED`) y proceso independiente con `pnpm worker` y `pnpm worker:start`; cierre ordenado antes de Redis y Prisma.
- Variables `WORKER_ENABLED`, `NOTIFICATION_ATTEMPTS`, `NOTIFICATION_BACKOFF_MS` y `MAIL_ENABLED`.
- Codigos `INVALID_STATE_TRANSITION` y `STATE_PRECONDITION_FAILED` (422), `TOURNAMENT_NOT_IN_PROGRESS` (409) y `QUEUE_UNAVAILABLE` (503).
- Migracion de historial de estados y notificaciones: tablas `state_changes` y `notifications`, unico `(user_id, dedupe_key)`, indice parcial de no leidas y restricciones CHECK.
- Pruebas de transiciones, concurrencia, reversion (fallo del encolado y del historial, incluido el efecto sobre la ronda), aislamiento por ambito de las siete rutas de estado y de las notificaciones, y cola BullMQ contra un Redis real.
- El flujo de integracion continua suma un servicio Redis 7 y `TEST_REDIS_URL` para ejecutar la prueba de BullMQ real.
- Ratings por sistema (FIDE, nacional y estatal) y ritmo (estandar, rapido y blitz) con historial de solo insercion: `GET` y `POST /jugadores/:id/ratings` (alias `/players/:id/ratings`). Lectura para cualquier usuario autenticado; el alta requiere el permiso `rating:update`.
- El torneo declara el rating con el que se siembra y empareja: `ratingSystem` (FIDE por omision), `ratingPace` (STANDARD por omision) y `ratingStateCode`. Si falta el valor preferido se respalda en FIDE, nacional y estatal del mismo ritmo, y en ritmo estandar en la columna `ratingElo`.
- Desempates puros en `domain/tiebreaks`: Buchholz, Buchholz corte 1, Buchholz mediano 1, Sonneborn-Berger, victorias, victorias con negras, enfrentamiento directo y puntaje progresivo, con orden configurable y posiciones compartidas (`rankStandings`).
- Codigo de conflicto `RATING_DUPLICATE`.
- Migracion `player_ratings`: tabla de ratings con restricciones CHECK e indice unico por version, y preferencia de rating en torneos.
- Integracion continua con GitHub Actions: tipos, pruebas con cobertura contra PostgreSQL 16, compilacion y construccion de la imagen de Docker en cada push, etiqueta y pull request.

### Cambiado
- La generacion de rondas siembra con el rating configurado en el torneo en lugar de solo la columna `ratingElo`.
- Generar una ronda exige el torneo en juego: con una ronda en curso o antes de iniciar responde 409 `TOURNAMENT_NOT_IN_PROGRESS`.
- El script `pnpm smoke` evalua el entregable e3.1.

## [0.2.0-e2.2]

### Agregado
- Inscripciones por torneo y categoria: `POST`, `GET`, `DELETE` y `PATCH …/pago` bajo `/torneos/:id/inscripciones` (alias `/tournaments/:id/registrations`; los campos aceptan `jugadorId` y `categoriaId`).
- Cupo atomico: el cupo y el folio se reservan con una sola sentencia `UPDATE` condicional en la base, de modo que nunca se supera `max_players`; un fallo posterior revierte el cupo y el folio en la misma transaccion.
- Folio consecutivo por torneo, unico y sin reutilizarse al cancelar; una sola inscripcion activa por jugador y torneo (indice unico parcial); cancelar libera el cupo y permite reinscribirse.
- Elegibilidad: torneo en convocatoria, categoria vinculada, jugador no inactivo y edad cumplida a la fecha de inicio dentro del rango de la categoria.
- Pago de la inscripcion (`PENDING` a `CONFIRMED`) con el permiso `payment:confirm`; el permiso `registration:manage` rige el alta, el listado y la cancelacion.
- `POST /torneos/:id/rondas/generar` (alias `/tournaments/:id/rounds/generate`): cierra la ronda anterior y genera la siguiente en una sola transaccion con el torneo bloqueado; crea las mesas con origen `AUTO` y una partida pendiente por mesa.
- Emparejamiento suizo puro y determinista (`domain/swiss`): grupos de puntaje, flotadores al grupo mas cercano, balance de color de -2 a +2 sin tres colores iguales seguidos, descanso (bye) unico por jugador, sin rivales repetidos y con tope de busqueda.
- Buchholz basico (`domain/tiebreaks`) para ordenar dentro de cada grupo de puntaje.
- Codigos de conflicto: `CAPACITY_FULL`, `ALREADY_REGISTERED`, `REGISTRATION_CLOSED`, `AGE_NOT_ELIGIBLE`, `CAPACITY_BELOW_REGISTERED`, `PAYMENT_ALREADY_CONFIRMED`, `REGISTRATION_CANCELLED`, `NOT_ENOUGH_PLAYERS`, `PREVIOUS_ROUND_UNFINISHED`, `ROUNDS_COMPLETE` y `NO_VALID_PAIRING`.
- El torneo expone `registeredCount`; el emparejamiento expone `origin` (`MANUAL` o `AUTO`).
- Migracion `registrations_and_rounds`: tabla `registrations`, contadores de cupo y folio en torneos con restricciones CHECK, y origen de las mesas.
- Pruebas de concurrencia (20 peticiones por el ultimo cupo, 50 folios simultaneos, generaciones simultaneas) y de rollback con fallos forzados.

### Cambiado
- Un torneo no admite bajar `max_players` por debajo de las inscripciones activas.
- El script `pnpm smoke` evalua el entregable e2.2.

## [0.2.0-e2.1]

### Agregado
- Busqueda avanzada de jugadores: `q` (nombre o FIDE), `fideId`, `sex`, `edadMin` y `edadMax` (edad cumplida), `ratingMin`, `ratingMax` y valores multiples en `status`, `club` y `federation`.
- Filtros de torneos: `ciudad`, `categoryId`, `abiertas` (inscripcion abierta y aun sin iniciar), `desde`, `hasta` y valores multiples en `estado`; nuevos campos de ordenamiento (`name`, `startDate`, `endDate`, `city`, `createdAt`).
- Filtro `edad` en `/categorias`: devuelve las categorias cuyo rango de edades incluye esa edad.
- Valores multiples separados por coma, con maximo 10 por filtro; un valor invalido o de mas responde 422.
- Cache de lecturas con Redis y respaldo LRU en memoria del proceso: listados y detalle de torneos y categorias, y la vista publica del listado de jugadores. Se invalida en cada escritura y nunca guarda datos de contacto.
- Si Redis no responde, la API sigue funcionando con la cache en memoria o consultando la base; un fallo de cache no produce errores HTTP.
- `/health` informa el estado de Redis (`up` o `down`) sin devolver 503 cuando solo falla la cache.
- Variables `REDIS_URL`, `CACHE_TTL_SECONDS` y `CACHE_LRU_CAPACITY`.
- Migracion `search_indexes`: extension `pg_trgm`, indices GIN de trigramas para nombre de jugador y nombre, sede y ciudad de torneo, e indice por fecha de nacimiento.
- Pruebas de planes `EXPLAIN` con tablas grandes y prueba de rendimiento con 50 000 jugadores y 5 000 torneos: p95 menor a 200 ms sin cache y menor a 50 ms con cache.

### Cambiado
- El script `pnpm smoke` evalua el entregable e2.1.

## [0.1.0-e1.2]

### Agregado
- Entidades de negocio con migracion revisada: categorias, torneos (con vinculo a categorias), rondas, emparejamientos y partidas; el rating Elo es una columna de jugadores.
- CRUD con baja logica (`DELETE` responde 200 con el recurso y es idempotente) para `/categorias`, `/torneos`, `/jugadores`, `/rondas`, `/emparejamientos` y `/partidas`, con alias en ingles (`/categories`, `/tournaments`, `/players`, `/rounds`, `/pairings`, `/games`).
- Vinculo de categorias a torneos: `GET /torneos/:id/categorias` lista, y `PUT` y `DELETE /torneos/:id/categorias/:categoryId` vinculan y desvinculan.
- Listados paginados `{ data, meta }` con ordenamiento permitido por lista blanca y filtros por recurso (texto, estado, fechas, club, rango de rating, torneo, ronda, jugador y resultado).
- Integridad en la base de datos: llaves foraneas RESTRICT, llave compuesta de emparejamientos y partidas hacia rondas, restricciones CHECK (fechas, rangos, mesa, rating) y nombre de categoria unico sin distinguir mayusculas.
- Indices B-Tree: rating y FIDE de jugadores, club, fecha y estado de torneos, y ronda de partidas.
- Emparejamientos: mesa unica por ronda, un jugador por ronda aunque cambie de color, descanso (bye) sin jugador de negras; las escrituras de una ronda se serializan con bloqueo de fila.
- Permisos por rol y ambito evaluados en el servidor para torneos, catalogos, jugadores, rating, rondas y partidas.
- Codigo `REFERENCE_NOT_FOUND` (400) para referencias del cuerpo a registros inexistentes o inactivos, y codigos de conflicto `ROUND_DUPLICATE`, `ROUND_NOT_EDITABLE`, `BOARD_TAKEN`, `PLAYER_ALREADY_PAIRED`, `GAME_DUPLICATE`, `GAME_HAS_RESULT` y `TOURNAMENT_NOT_EDITABLE`.
- Pruebas de integracion por recurso, de concurrencia, de integridad referencial y de uso de indices con `EXPLAIN`.

### Cambiado
- El script `pnpm smoke` evalua el entregable e1.2.
- El rating de jugadores se expone como `ratingElo` y solo se modifica con el permiso de rating.

## [0.1.0-e1.1]

### Agregado
- Estructura del proyecto en TypeScript estricto (ESM), Express 5, Prisma 7 y PostgreSQL 16.
- Entorno Docker: PostgreSQL con volumen persistente, Redis, Mailpit y la API con migraciones al arrancar.
- Validacion de variables de entorno con falla rapida.
- Manejo central de errores con formato uniforme, identificador de peticion y registros sin datos sensibles.
- Autenticacion: registro, inicio de sesion, perfil (`/auth/me`), renovacion de token con rotacion y cierre de sesion.
- Sesiones del lado del servidor, bitacora de accesos, bloqueo tras 5 intentos fallidos y limite de peticiones.
- Catalogo de roles con ambito (federacion, estado, municipio, torneo).
- Jugadores: alta y consulta, con normalizacion de nombres y datos de contacto fuera de la respuesta publica.
- Endpoints de salud y ruta raiz.
- Pruebas unitarias y de integracion contra base de datos real (cobertura global superior al 80 %).
