import { defineProject } from 'vitest/config';

export default defineProject({ test: { name: 'site', include: ['tests/**/*.test.mjs'], environment: 'node' } });
