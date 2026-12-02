import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { generateVapidKeys } from '../scripts/generate-vapid.mjs';

const push=generateVapidKeys();
const port=process.env.WORKSPACE_E2E_PORT||'18080';
const baseURL=`http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: '.',
  use: { baseURL },
  webServer: {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    command: 'node --experimental-strip-types src/server.ts',
    url: `${baseURL}/health`,
    env: {
      APP_PASSWORD: 'workspace-browser-fixture',
      DB_DRIVER: 'sqlite',
      SQLITE_PATH: ':memory:',
      BACKUP_INTERVAL_HOURS: '0',
      COOKIE_SECURE: 'false',
      VAPID_SUBJECT: 'mailto:fixture@example.com',
      VAPID_PUBLIC_KEY: push.publicKey,
      VAPID_PRIVATE_KEY: push.privateKey,
      VAPID_PRIVATE_KEY_FILE: '',
      HOST: '127.0.0.1',
      PORT: port,
    },
  },
});
