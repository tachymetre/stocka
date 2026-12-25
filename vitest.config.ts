import { defineConfig } from 'vitest/config';

/** Tests of the server and the shared code. The Angular tests run through `ng test`. */
export default defineConfig({
  test: {
    include: ['{server,shared}/**/*.spec.ts'],
    environment: 'node',
    setupFiles: 'testing/setup-properties.ts',
  },
});
