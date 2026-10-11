module.exports = {
  preset: '@react-native/jest-preset',
  // The preset's list plus @react-navigation, which ships untranspiled ESM.
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-navigation)/)',
  ],
};
