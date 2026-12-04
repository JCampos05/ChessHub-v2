# Rendimiento bajo carga

Resultados de las pruebas de carga y pico con k6 (diciembre de 2026).

## Resultado

Con cuatro procesos de la API se cumplen los tres umbrales con 100 usuarios virtuales sostenidos y un pico de 250.

| Medida | Resultado | Umbral |
|---|---|---|
| p95 de duración | 94.6 ms | menor que 200 ms |
| Peticiones fallidas | 0 de 25 036 | menos de 1 % |
| Comprobaciones correctas | 25 037 de 25 037 | más de 99 % |
| Caudal medio | 352 peticiones por segundo | |
| Media, mediana, p90, máximo | 27.6, 11.2, 75.0 y 553.8 ms | |
| Reinicios del contenedor | 0 | |
| `/health` al terminar | `database: up`, `redis: up` | |
| Errores en los registros | ninguno | |
| Aciertos de Redis | cerca de 94 % | al menos 80 % |

**Con la configuración por omisión (un proceso) el umbral de p95 no se cumple**: ver la sección de mediciones.

## Entorno

- API, PostgreSQL, Redis y el generador de carga comparten un mismo equipo con Windows 11 y Docker Desktop (15.5 GiB de memoria asignados). Las cifras describen ese equipo, no un servidor dedicado.
- Node.js 22, PostgreSQL 16, Redis 7 y k6 2.4.0 (imagen `grafana/k6`).
- Datos ficticios: 200 torneos (50 en convocatoria) y 5 000 jugadores, creados con `pnpm db:seed:load`.
- Cuenta usada: un lector sin roles, que recibe la vista pública de jugadores.

## Qué se pide en cada iteración

| Petición | Sesión |
|---|---|
| `POST /api/v1/auth/login` (una sola vez, al preparar) | no |
| `GET /api/v1/health` | no |
| `GET /api/v1/torneos?page=1&limit=20` | sí |
| `GET /api/v1/torneos?q=carga&estado=convocatoria&limit=10` | sí |
| `GET /api/v1/jugadores?ratingMin=1000&limit=10` | sí |
| `GET /api/v1/notificaciones/unread-count` | sí |

Etapas: 15 s hasta 20 usuarios virtuales, 30 s hasta 100, 10 s hasta 250 y 15 s hasta 0, con un segundo de pausa por iteración.

## Cómo repetirlo

En PowerShell, desde la carpeta del proyecto:

```powershell
docker compose up -d postgres redis mailpit
pnpm db:deploy
pnpm db:seed
pnpm db:seed:load

$env:NODE_ENV="production"; $env:WEB_CONCURRENCY="4"; $env:DB_POOL_MAX="20"; $env:RATE_LIMIT_GLOBAL_PER_MINUTE="1000000"
docker compose up -d --build --wait api

docker compose exec redis redis-cli info stats | Select-String keyspace
docker run --rm -v "${PWD}:/work" -w /work grafana/k6 run -e TARGET_URL=http://host.docker.internal:3000 scripts/k6_load_test.js
docker compose exec redis redis-cli info stats | Select-String keyspace
```

Al terminar se restauran los valores por omisión:

```powershell
Remove-Item Env:NODE_ENV, Env:WEB_CONCURRENCY, Env:DB_POOL_MAX, Env:RATE_LIMIT_GLOBAL_PER_MINUTE
docker compose up -d --wait api
```

Si se exporta el resumen con `--summary-export`, el archivo incluye el token de la sesión de prueba (`setup_data`): hay que quitarlo antes de compartirlo.

## Mediciones, antes y después

Se cambió una cosa a la vez. Entre dos corridas iguales se observó una variación de alrededor de ±10 % en el p95.

| # | Configuración | Peticiones | Por segundo | Mediana | p95 | Errores |
|---|---|---|---|---|---|---|
| 1 | Línea base: 1 proceso, modo desarrollo, pool 10 | 12 856 | 180 | 130 ms | 948 ms | 0 % |
| 2 | Modo producción | 12 886 | 181 | 188 ms | 812 ms | 0 % |
| 3 | Además, pool de 30 | 14 851 | 208 | 102 ms | 671 ms | 0 % |
| 4 | Además, registro en `warn` | 14 986 | 210 | 105 ms | 604 ms | 0 % |
| 5 | Repetición de la 3 | 13 621 | 192 | 141 ms | 715 ms | 0 % |
| 6 | 4 procesos, pool de 20 por proceso | 24 656 | 346 | 12 ms | 119 ms | 0 % |
| 7 | Además, versión de caché creada en la primera lectura | 25 036 | 352 | 11 ms | 95 ms | 0 % |

El nivel `warn` no se adoptó: la media y el caudal no cambiaron y la diferencia de p95 está dentro de la variación.

## Diagnóstico

Consumo en el momento del pico:

| Contenedor | 1 proceso (medición 5) | 4 procesos (medición 6) |
|---|---|---|
| API | 102 % | 417 % |
| PostgreSQL | 33 % | 143 % |
| Redis | 4 % | 13 % |

Con un solo proceso la API ocupaba un núcleo completo mientras la base y la caché tenían margen: el límite era el proceso de Node. Repartir las peticiones entre cuatro procesos fue lo que permitió cumplir el umbral.

## Caché

En la línea base Redis reportó 49 % de aciertos. La causa era que un recurso sin escrituras no tenía clave de versión y cada lectura cacheada contaba un fallo al buscarla. Ahora la primera lectura la crea.

En la medición 7 los contadores avanzaron 30 979 aciertos y 1 858 fallos (94 %). La lectura inicial se tomó antes de reconstruir el contenedor, así que el intervalo incluye además unas pocas pruebas de la caché.

## Configuración para cargas altas

| Variable | Por omisión | En la carga |
|---|---|---|
| `WEB_CONCURRENCY` | 1 | 4 |
| `DB_POOL_MAX` (por proceso) | 10 | 20 |
| `RATE_LIMIT_GLOBAL_PER_MINUTE` | 120 | 1 000 000 |

El límite por IP se sube solo para la prueba, porque toda la carga sale de una dirección. Los efectos de usar varios procesos están descritos en [operacion.md](operacion.md).

## Límites conocidos

- Solo se midieron lecturas. La concurrencia de escrituras (inscripciones, resultados, acceso) se verifica con pruebas de integración, no con k6.
- Un guion de carga sin inicio de sesión no puede cumplir el umbral de errores contra esta API: las rutas de torneos, jugadores y notificaciones exigen sesión y responden 401. Por eso el guion del proyecto inicia sesión al prepararse; las etapas y los umbrales son los previstos.
- El filtro de estado de torneos usa los nombres `convocatoria`, `inscripciones_cerradas`, `en_juego`, `ronda_en_curso`, `finalizado` y `cancelado`.
- La prueba dura poco más de un minuto: no dice nada sobre estabilidad en periodos largos.
