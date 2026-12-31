module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  roots: ['<rootDir>', '<rootDir>/../test'],
  testRegex: '.*\\.spec\\.ts$',
  transform: {
    '^.+\\.ts$': 'ts-jest',
    '^.+\\.m?js$': ['@swc/jest', { jsc: { target: 'es2022' }, module: { type: 'commonjs' } }],
  },
  transformIgnorePatterns: ['/node_modules/(?!(@nestjs/|file-type/|uint8array-extras/|strtok3/|token-types/|peek-readable/|@tokenizer/|ansi-styles/))'],
  collectCoverageFrom: [
    '**/*.(t|j)s',
    '!**/*.module.ts',
    '!**/*.dto.ts',
    '!**/node_modules/**',
  ],
  coverageDirectory: '../coverage',
  testEnvironment: 'node',
  setupFilesAfterEnv: ['<rootDir>/../test/setup.ts'],
  testTimeout: 30000,
  setupFiles: ['<rootDir>/../test/dotenv-setup.ts', '<rootDir>/../test/security-env.cjs'],

  // ✅ جديد: ترجمة المسارات المطلقة (src/* → rootDir/*)
  moduleNameMapper: {
    '^src/(.*)$': '<rootDir>/$1',
    '^puppeteer$': '<rootDir>/../test/mocks/puppeteer.mock',
  },
};
