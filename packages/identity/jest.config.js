module.exports = {
  preset: 'ts-jest',
  rootDir: './src/',
  testMatch: ['<rootDir>/**/?(*.)+(spec|test).ts?(x)'],
  verbose: true,
  restoreMocks: true,
}
