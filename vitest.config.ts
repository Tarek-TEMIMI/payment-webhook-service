import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: './test/global-setup.ts',
    // All files share one database and truncate it between tests.
    fileParallelism: false,
  },
});
