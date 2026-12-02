import parser from '@typescript-eslint/parser';

export default [
  { ignores: ['dist/**', '.sim/**', 'coverage/**'] },
  {
    files: ['**/*.ts'],
    languageOptions: { parser },
    rules: {
      'no-debugger': 'error',
      'no-duplicate-imports': ['error', { allowSeparateTypeImports: true }],
      'no-unreachable': 'error',
    },
  },
];
