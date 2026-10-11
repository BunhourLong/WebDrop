module.exports = function (api) {
  api.cache(true);

  return {
    presets: ['module:@react-native/babel-preset'],
    plugins: [
      [
        'module-resolver',
        {
          root: ['./app'],
          extensions: [
            '.android.js',
            '.js',
            '.android.ts',
            '.ts',
            '.android.tsx',
            '.tsx',
            '.json',
          ],
          // Keep in sync with `paths` in tsconfig.json.
          alias: {
            '@styles': './app/_styles',
            '@customs': './app/customs',
            '@environments': './app/environments',
            '@images': './assets/images',
            '@boot': './app/boot',
            '@shared': '../../packages/shared/src',
          },
        },
      ],
    ],
  };
};
