import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const DATA_FILES = [
  'src/db/**',
  'src/features/**/dal.ts',
  'src/features/**/*-dal.ts',
  'src/features/checkout/create-order.ts',
  'src/features/checkout/webhook.ts',
  'src/features/checkout/expire-orders.ts',
  'src/features/admin/audit.ts',
  'tests/**',
  'scripts/**',
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      'react/no-danger': 'error',
      'no-console': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      'no-restricted-syntax': [
        'error',
        { selector: "MemberExpression[object.name='sql'][property.name='raw']", message: 'sql.raw está prohibido.' },
        { selector: "Identifier[name='unsafeMetadata']", message: 'unsafeMetadata no se lee nunca.' },
        { selector: "CallExpression[callee.name='parseFloat']", message: 'Los montos son enteros en centavos.' },
        { selector: "MemberExpression[object.name='process'][property.name='env']", message: 'Leé el entorno desde @/env.' },
      ],
    },
  },
  {
    files: ['src/**'],
    ignores: DATA_FILES,
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [{ name: '@/db/client', message: 'Solo los archivos de datos (DAL) importan db.' }] },
      ],
    },
  },
  {
    files: ['src/env.ts', 'tests/**', 'scripts/**', '*.config.ts', 'src/db/seed.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
  globalIgnores(['.next/**', 'out/**', 'build/**', 'next-env.d.ts', 'src/db/migrations/**']),
]);

export default eslintConfig;
