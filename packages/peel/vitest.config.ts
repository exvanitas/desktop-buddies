import { defineProject } from 'vitest/config';

export default defineProject({ test: { name: 'peel', include: ['tests/**/*.test.ts'], environment: 'node' } });
