import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores([
    'dist/**',
    'coverage/**',
    'profiles/results/**',
    '.vitest/**',
    '.idea/**',
    'node_modules/**',
    'tools/ffmpeg/**',
    '**/.next/**',
    '**/.architecture/**',
    'tools/browsers/**',
    'apps/web/next-env.d.ts',
  ]),
  {
    files: ['**/*.{mjs,ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      globals: globals.node,
    },
  },
  { files: ['apps/web/src/**/*.{ts,tsx}'], languageOptions: { globals: globals.browser } },
);
