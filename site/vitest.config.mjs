import { defineProject } from 'vitest/config';

/* A build with a buddy remakes her pictures in Python, which takes seconds, more on a busy machine. */
export default defineProject({ test: { name: 'site', include: ['tests/**/*.test.mjs'], environment: 'node', testTimeout: 120000 } });
