import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  use: { baseURL: 'http://127.0.0.1:18080' },
  webServer: {
    command: 'npm start',
    url: 'http://127.0.0.1:18080/health',
    env: {
      APP_PASSWORD: 'workspace-browser-fixture',
      DB_DRIVER: 'sqlite',
      SQLITE_PATH: ':memory:',
      BACKUP_INTERVAL_HOURS: '0',
      COOKIE_SECURE: 'false',
      HOST: '127.0.0.1',
      PORT: '18080',
    },
  },
});
