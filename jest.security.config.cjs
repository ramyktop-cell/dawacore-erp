const base = require('./jest.config.js');
module.exports = {
  ...base,
  testRegex: '/test/security(-client)?\\.spec\\.ts$',
  setupFiles: ['<rootDir>/../test/security-env.cjs'],
  setupFilesAfterEnv: [],
};
