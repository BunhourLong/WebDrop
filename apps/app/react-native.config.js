/**
 * React Native CLI configuration.
 *
 * Expo is installed here as a BUILD TOOL ONLY — it gives us `expo/metro-config`
 * (react-native-web aliasing, the web bundler) so `npx expo start --web` works
 * without a hand-rolled webpack config. This project stays bare RN CLI.
 *
 * The `expo` npm package also ships an Android native module. RN's autolinker
 * finds it and tries to link it, but Expo's native modules need the
 * `expo-module-gradle-plugin` + `useExpoModules()` wiring that only
 * `npx install-expo-modules` installs — which cannot run against RN 0.87.
 * Without that wiring the Android build fails with:
 *   Plugin with id 'expo-module-gradle-plugin' not found.
 *
 * We do not want Expo's native runtime, so exclude it from autolinking (the
 * same applies to its iOS pod).
 * Remove this once an Expo SDK supports RN 0.87 and install-expo-modules runs.
 */
module.exports = {
  dependencies: {
    expo: {
      platforms: {
        android: null,
        ios: null,
      },
    },
  },
};
