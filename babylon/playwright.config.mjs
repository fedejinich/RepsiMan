import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.KUSNEMAN_EVIDENCE ??= mkdtempSync(join(tmpdir(), 'kusneman-native-browser-'));
const port = Number(process.env.PORT ?? 4176);
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: './e2e',
  outputDir: process.env.KUSNEMAN_EVIDENCE,
  workers: 1,
  timeout: 60_000,
  use: {
    baseURL,
    viewport: { width: 1120, height: 740 },
    screenshot: 'only-on-failure',
    launchOptions: {
      channel: process.env.CHROME_CHANNEL || undefined,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
  webServer: {
    command: `node scripts/serve.mjs${process.env.KUSNEMAN_PACK ? ' --private' : ''}`,
    env: { PORT: String(port) },
    url: baseURL,
    reuseExistingServer: false,
  },
});
