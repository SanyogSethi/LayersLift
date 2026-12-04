import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'modules/**/tests/**/*.test.ts'],
    environment: 'node',
  },
});
