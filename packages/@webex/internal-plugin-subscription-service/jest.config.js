const config = require('@webex/jest-config-legacy');

module.exports = {
  ...config,
  preset: 'ts-jest',
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/../../../tsconfig.json',
        diagnostics: false,
      },
    ],
    '^.+\\.jsx?$': ['babel-jest', {rootMode: 'upward'}],
  },
};
