module.exports = {
  preset: '@react-native/jest-preset',
  // The preset's list plus packages that ship untranspiled ESM or a .ttf.
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community|-vector-icons)?|@react-navigation|@noble|@invertase)/)',
  ],
  // Icon fonts get the preset's image stub; jest can't parse a .ttf.
  transform: {
    '^.+\\.ttf$': require.resolve(
      '@react-native/jest-preset/jest/assetFileTransformer.js',
    ),
  },
  setupFiles: ['./jest.setup.js'],
};
