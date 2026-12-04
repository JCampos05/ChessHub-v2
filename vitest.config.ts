import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/global-setup.ts'],
    // Las pruebas de integración comparten una sola base de datos real (C-40).
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://chesshub:chesshub@localhost:5432/chesshub_test',
      JWT_SECRET: 'secreto-de-pruebas-con-mas-de-32-caracteres',
      BCRYPT_COST: '4',
      REDIS_URL: '',
      // Un valor heredado de la consola no debe repartir las pruebas entre procesos
      WEB_CONCURRENCY: '1',
      // Reintentos cortos para que las pruebas de la cola no esperen segundos
      NOTIFICATION_ATTEMPTS: '3',
      NOTIFICATION_BACKOFF_MS: '1',
      // Lo mismo para los eventos de dominio: reintentos inmediatos y un barrido que no espera
      EVENT_ATTEMPTS: '3',
      EVENT_BACKOFF_MS: '1',
      EVENT_SWEEP_INTERVAL_MS: '50',
      EVENT_SWEEP_MIN_AGE_MS: '0',
      // Reportes: dos hilos y un tiempo máximo que no deja colgada una prueba
      REPORT_WORKERS: '2',
      REPORT_TIMEOUT_MS: '5000',
      LOG_LEVEL: 'silent',
    },
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Los puntos de entrada solo cablean señales del proceso; la lógica que arrancan se mide en worker-runtime.ts
      // El archivo del hilo corre en otro hilo, donde V8 no mide la cobertura; su lógica vive en worker-protocol.ts
      exclude: [
        'src/server.ts',
        'src/primary.ts',
        'src/http-process.ts',
        'src/worker.ts',
        'src/lib/worker-thread.ts',
        'src/modules/reporting/report.worker.ts',
        'src/generated/**',
      ],
      thresholds: {
        lines: 70,
        functions: 70,
        branches: 70,
        statements: 70,
      },
    },
  },
});
