module.exports = {
  collectCoverageFrom: ['**/src/**/*.ts', '!**/*.d.ts'],
  moduleFileExtensions: ['ts', 'js', 'json', 'node'],
  testMatch: ['**/?(*.)(spec|test).ts'],
  // The monitor's tests run on Node's test runner.
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/apps/monitor/'],
  transform: {
    '\\.ts$': 'ts-jest',
  },
}
