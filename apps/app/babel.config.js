module.exports = function (api) {
  api.cache(true);

  return {
    // babel-preset-expo is a superset of @react-native/babel-preset that also
    // knows how to compile for `web`. Native output is unchanged.
    presets: ['babel-preset-expo'],
    plugins: [
      [
        'module-resolver',
        {
          root: ['./app'],
          extensions: [
            '.android.js',
            '.web.js',
            '.js',
            '.android.ts',
            '.web.ts',
            '.ts',
            '.android.tsx',
            '.web.tsx',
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
