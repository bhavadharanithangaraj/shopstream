/** Tests import @shopstream/common straight from its TypeScript source (no build step needed). */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  moduleNameMapper: {
    '^@shopstream/common$': '<rootDir>/../../packages/common/src',
    '^@shopstream/common/testing$': '<rootDir>/../../packages/common/src/testing.ts',
  },
  testTimeout: 30000,
};
