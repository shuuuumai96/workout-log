import babelParser from '@babel/eslint-parser';
import stylistic from '@stylistic/eslint-plugin';

export default [
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'android/**',
      'data/**',
      'backups/**',
      'test-results/**',
      'playwright-report/**',
      'coverage/**',
      '.agents/**',
    ],
  },
  {
    files: ['**/*.{js,ts,tsx}'],
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          babelrc: false,
          configFile: false,
          parserOpts: { plugins: ['typescript'] },
        },
      },
    },
    plugins: { '@stylistic': stylistic },
    rules: {
      'one-var': ['error', 'never'],
      curly: ['error', 'all'],
      '@stylistic/lines-between-class-members': ['error', 'always'],
      '@stylistic/padding-line-between-statements': [
        'error',
        { blankLine: 'always', prev: 'import', next: '*' },
        { blankLine: 'any', prev: 'import', next: 'import' },
        {
          blankLine: 'always',
          prev: '*',
          next: ['function', 'class', 'export', 'return'],
        },
        {
          blankLine: 'always',
          prev: ['block-like', 'function', 'class'],
          next: '*',
        },
        { blankLine: 'always', prev: ['const', 'let'], next: '*' },
        { blankLine: 'any', prev: ['const', 'let'], next: ['const', 'let'] },
      ],
    },
  },
  {
    files: ['**/*.tsx'],
    languageOptions: {
      parserOptions: {
        babelOptions: { parserOpts: { plugins: ['typescript', 'jsx'] } },
      },
    },
  },
];
