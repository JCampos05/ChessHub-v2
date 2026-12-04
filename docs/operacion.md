# Guía de operación

Cómo levantar, vigilar, respaldar y restaurar el backend de ChessHub con Docker Compose. Todos los comandos se ejecutan desde la carpeta `Backend` del repositorio (donde está `docker-compose.yml`).

## 1. Requisitos

- Docker Desktop (Windows o macOS) o Docker Engine con el plugin Compose (Linux).
- Puertos libres en el equipo: `3000` (API), `5432` (PostgreSQL), `6379` (Redis), `1025` y `8025` (Mailpit).
- Para crear el primer administrador (sección 4): Node.js 22 o superior y pnpm, con las dependencias instaladas (`pnpm install`).

Los servicios que levanta Compose:

| Servicio | Contenedor | Para qué sirve |
|---|---|---|
| `postgres` | `backend_postgres` | Base de datos PostgreSQL 16 |
| `redis` | `backend_redis` | Caché y cola de notificaciones |
| `mailpit` | `backend_mailpit` | Buzón de pruebas de correo (interfaz en el puerto 8025) |
| `api` | `backend_api` | La API; aplica las migraciones al arrancar |
| `backup` | `backend_backup` | Respaldo automático de PostgreSQL |

## 2. Arranque desde cero

**Ejecuta en:** PowerShell, Git Bash o CMD
**Directorio:** `Backend`
```
docker compose up -d --build
```
**Para qué sirve:** construye la imagen de la API y levanta los cinco servicios. La API aplica las migraciones antes de escuchar.

**Ejecuta en:** PowerShell, Git Bash o CMD
**Directorio:** `Backend`
```
docker compose ps
```
**Para qué sirve:** confirma que los cinco servicios están arriba. `postgres` y `api` deben aparecer como `healthy`.

**Ejecuta en:** PowerShell
**Directorio:** `Backend`
```
curl.exe -s http://localhost:3000/api/v1/health
```
**Para qué sirve:** comprueba la salud de la API. Debe responder `200` con `"status":"ok"` y `"database":"up"`.

En Git Bash o CMD el mismo comando es `curl -s http://localhost:3000/api/v1/health`.

La documentación interactiva queda en `http://localhost:3000/api/docs` y el documento OpenAPI en `http://localhost:3000/api/docs-json`; ambas rutas son públicas.

Para detener todo sin borrar datos: `docker compose stop`. Para detener y quitar los contenedores conservando los volúmenes: `docker compose down`. **No uses `docker compose down -v` salvo que quieras borrar la base y los respaldos.**

## 3. Variables de entorno

Compose lee las variables del entorno de la terminal donde se ejecuta. Todas tienen un valor por omisión pensado para desarrollo; en un despliegue real se definen en el entorno del servidor o del sistema de despliegue. **No se versiona ningún archivo de entorno.**

Ejemplo para una sesión de PowerShell (los valores son ilustrativos):

```
$env:JWT_SECRET = "una-clave-larga-y-aleatoria"
$env:DB_PASSWORD = "otra-clave-distinta"
docker compose up -d --build
```

| Variable | Valor por omisión | Descripción |
|---|---|---|
| `DB_USER`, `DB_PASSWORD`, `DB_NAME` | `chesshub`, `chesshub`, `chesshub_dev` | Usuario, contraseña y nombre de la base. La API y el servicio de respaldo usan los mismos |
| `DB_PORT`, `REDIS_PORT`, `PORT` | `5432`, `6379`, `3000` | Puertos publicados en el equipo |
| `NODE_ENV` | `production` | Entorno de la API |
| `JWT_SECRET` | secreto de desarrollo | **Debe definirse en cualquier despliegue real.** El valor por omisión existe solo para desarrollo y no debe usarse con datos reales |
| `JWT_ACCESS_TTL_SECONDS`, `REFRESH_TTL_DAYS` | `900`, `7` | Vigencia del token de acceso y de renovación |
| `BCRYPT_COST` | `12` | Costo de bcrypt para las contraseñas (no bajarlo de 12 fuera de pruebas) |
| `CORS_ORIGINS` | `http://localhost:5173` | Orígenes permitidos, separados por coma. Un origen no listado no recibe cabeceras CORS |
| `MAIL_FROM`, `APP_BASE_URL` | ver `docker-compose.yml` | Remitente y URL base de los correos |
| `LOG_LEVEL` | `info` | Nivel de registro |
| `WEB_CONCURRENCY` | `1` | Procesos que atienden peticiones (1 a 16). Ver «Varios procesos» |
| `DB_POOL_MAX` | `10` | Conexiones máximas a PostgreSQL por proceso (hasta 90 entre todos) |
| `RATE_LIMIT_GLOBAL_PER_MINUTE`, `RATE_LIMIT_AUTH_PER_MINUTE` | `120`, `10` | Peticiones por IP y por minuto: en total y en las rutas de acceso. La consulta de salud no cuenta para el total |
| `REPORT_WORKERS`, `REPORT_TIMEOUT_MS`, `REPORT_INLINE_MAX_ROWS` | `2`, `10000`, `2000` | Hilos de cálculo, tiempo máximo (ms) y umbral para calcular en línea los reportes |
| `BACKUP_INTERVAL_HOURS` | `24` | Horas entre respaldos automáticos (entero, mínimo 1) |
| `BACKUP_RETENTION_DAYS` | `7` | Días que se conserva cada respaldo |

### Varios procesos

Un proceso de Node usa un solo núcleo. Con `WEB_CONCURRENCY` mayor que 1 un proceso principal reparte las peticiones entre varios y reemplaza al que caiga; si caen más de cinco en un minuto, detiene el servicio para que el contenedor se reinicie. Las cifras medidas están en [rendimiento.md](rendimiento.md).

- Requiere `REDIS_URL` (Compose ya la define). `WEB_CONCURRENCY` por `DB_POOL_MAX` no puede pasar de 90 y cada límite por IP debe ser al menos `WEB_CONCURRENCY`; si no, la API no arranca y dice qué variable corregir.
- Cada proceso aplica la parte entera de límite entre procesos. La suma nunca supera lo configurado, pero un cliente puede recibir 429 antes de alcanzarlo.
- Las colas de notificaciones y eventos se consumen en un solo proceso.
- Con Redis caído cada proceso usa su propia caché de respaldo y no se enteran de las escrituras de los demás: un dato puede verse desactualizado hasta `CACHE_TTL_SECONDS`. El bloqueo de correos inexistentes vuelve a contarse por proceso.

## 4. Migraciones y primer administrador

**Migraciones.** La imagen de la API ejecuta `prisma migrate deploy` cada vez que arranca, así que un arranque desde cero (o una actualización) deja el esquema al día sin pasos manuales. Las migraciones se revisan a mano y nunca se usa `db push` en un entorno compartido.

**Roles y primer administrador.** Los roles de referencia y el administrador inicial los crea la semilla (`prisma/seed.ts`):

- Siempre crea o actualiza los roles de referencia.
- Solo crea al administrador (`admin@chesshub.local`, rol `SUPER_ADMIN`) cuando `NODE_ENV` **no** es `production`. Con `production` termina después de los roles.
- La contraseña del administrador sale de `SEED_ADMIN_PASSWORD`; si falta, usa una de desarrollo que **no debe usarse con datos reales**.

La imagen de la API no incluye el código fuente que necesita la semilla, así que se ejecuta desde un equipo con el repositorio, apuntando a la base de Compose (puerto `5432` publicado).

**Ejecuta en:** PowerShell
**Directorio:** `Backend`
```
$env:DATABASE_URL = "postgresql://chesshub:chesshub@localhost:5432/chesshub_dev"
$env:NODE_ENV = "development"
$env:SEED_ADMIN_PASSWORD = "una-contraseña-larga-propia"
pnpm db:seed
```
**Para qué sirve:** crea los roles y el administrador inicial. Ajusta usuario, contraseña y nombre de la base si cambiaste `DB_USER`, `DB_PASSWORD` o `DB_NAME`. Ejecútalo una sola vez después del primer arranque; repetirlo no duplica nada.

Después de crear el administrador, cierra esa terminal o borra las variables (`Remove-Item Env:SEED_ADMIN_PASSWORD`) para que la contraseña no quede en el entorno.

## 5. Salud y registros

**Ejecuta en:** PowerShell, Git Bash o CMD
**Directorio:** `Backend`
```
docker compose logs --tail 100 api
```
**Para qué sirve:** muestra los últimos registros de la API. Son líneas JSON (pino) con el identificador de cada petición; las claves sensibles (`authorization`, `cookie`, `password`, `refreshToken`, `token`) aparecen como `[REDACTED]`.

Para seguirlos en vivo, agrega `-f`. El servicio `postgres` tiene su propio estado de salud (`docker compose ps`) y la API reporta Redis en `GET /api/v1/health` (`up`, `down` o `disabled`); sin Redis la API sigue funcionando con caché en memoria.

## 6. Respaldo automático y manual

El servicio `backup` ejecuta `pg_dump` en formato personalizado al arrancar y después cada `BACKUP_INTERVAL_HOURS` horas. Guarda los archivos como `chesshub_AAAAMMDD-HHMMSS.dump` en el volumen `backups`, que **no se publica** en ningún puerto. Cada archivo se escribe primero como `.tmp` y se renombra al terminar, así que no queda un `.dump` incompleto. Tras cada respaldo exitoso se borran los de más de `BACKUP_RETENTION_DAYS` días; si un respaldo falla, se registra el error y no se borra nada.

**Ejecuta en:** PowerShell, Git Bash o CMD
**Directorio:** `Backend`
```
docker compose logs backup
```
**Para qué sirve:** muestra la bitácora del respaldo (hora, tamaño y resultado de cada corrida).

**Ejecuta en:** PowerShell, Git Bash o CMD
**Directorio:** `Backend`
```
docker compose exec backup ls -l /backups
```
**Para qué sirve:** lista los respaldos disponibles.

**Respaldo manual.**

**Ejecuta en:** PowerShell, Git Bash o CMD
**Directorio:** `Backend`
```
docker compose exec backup sh /opt/scripts/backup.sh
```
**Para qué sirve:** crea un respaldo en el momento, con la misma lógica y retención que el automático.

**Copiar un respaldo fuera del volumen** (por ejemplo a un disco externo):

**Ejecuta en:** PowerShell, Git Bash o CMD
**Directorio:** `Backend`
```
docker compose cp backup:/backups/chesshub_AAAAMMDD-HHMMSS.dump .
```
**Para qué sirve:** copia el archivo indicado a la carpeta actual. Sustituye el nombre por el de un respaldo real. **Los respaldos contienen datos personales: no los subas a un repositorio, no los compartas por canales abiertos y guárdalos en un lugar con acceso restringido.**

## 7. Restauración y su prueba

La restauración se prueba siempre en una base **aparte** (`chesshub_restore_check`), nunca sobre la de trabajo. El script la recrea, restaura el respaldo y compara los conteos de `users`, `roles`, `user_roles`, `sessions`, `tournaments`, `players`, `registrations`, `games` y `audit_logs` con los de la base de trabajo.

**Ejecuta en:** PowerShell, Git Bash o CMD
**Directorio:** `Backend`
```
docker compose exec backup sh /opt/scripts/restore.sh /backups/chesshub_AAAAMMDD-HHMMSS.dump
```
**Para qué sirve:** restaura el respaldo indicado (sustituye el nombre por uno de la lista de la sección 6) y muestra una tabla con cada conteo del origen y del destino marcado «COINCIDE» o «DIFIERE». Termina con error si alguna tabla difiere.

Si la base de trabajo cambió después del respaldo (hubo altas o cambios), los conteos pueden diferir de forma legítima; para una prueba limpia, haz un respaldo manual justo antes y restáuralo de inmediato.

**Prueba de la retención.**

**Ejecuta en:** PowerShell, Git Bash o CMD
**Directorio:** `Backend`
```
docker compose exec backup touch -d "2020-01-01 00:00:00" /backups/chesshub_20200101-000000.dump
```
**Para qué sirve:** crea un archivo con fecha antigua para comprobar que la retención lo elimina.

Después ejecuta un respaldo manual (sección 6): el registro debe mostrar «Retención: se eliminó /backups/chesshub_20200101-000000.dump» y el archivo ya no debe aparecer en `ls -l /backups`.

**Restaurar sobre la base de trabajo** (recuperación ante un desastre) es una operación distinta y destructiva: detén la API (`docker compose stop api`), restaura con `pg_restore --clean --if-exists --no-owner` contra la base de trabajo desde una copia verificada con el procedimiento anterior, y vuelve a levantar la API. No se hace sin haber comprobado antes el respaldo en `chesshub_restore_check`.

## 8. Actualizar a una versión nueva

1. Haz un respaldo manual (sección 6).
2. Obtén el código de la versión (etiqueta) que vas a desplegar.
3. Ejecuta `docker compose up -d --build` desde `Backend`: reconstruye la imagen y la API aplica las migraciones nuevas al arrancar.
4. Verifica `docker compose ps` y `GET /api/v1/health` (sección 2).

Si una migración falla, la API no arranca y el registro (`docker compose logs api`) muestra el motivo; los datos no cambian a medias porque cada migración corre en una transacción. Restaura el respaldo en la base de comprobación para inspeccionarlo antes de decidir cómo seguir.

## 9. Privacidad y seguridad

- Los respaldos y la base contienen nombres, fechas de nacimiento, identificaciones y datos de contacto de personas, entre ellas menores. No se versionan, no se suben a repositorios ni se comparten.
- El volumen de respaldos no se publica en ningún puerto.
- El valor por omisión de `JWT_SECRET` y de las contraseñas de base de datos en `docker-compose.yml` es solo para desarrollo. En un despliegue real se definen valores propios.
- Las rutas públicas son solo la salud, la raíz, el registro e inicio de sesión, la renovación del token y la documentación. Cualquier otra exige un token y se valida en el servidor por rol y ámbito.
