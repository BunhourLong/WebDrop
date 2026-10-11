/**
 * Web entry point.
 *
 * Mirrors index.js (the native entry) — both mount App.tsx. The extra pieces
 * are @expo/metro-runtime (HMR + web runtime) and the explicit runApplication
 * call, which is what attaches the RN-web root to the DOM.
 *
 * @format
 */

import '@expo/metro-runtime';
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import '@customs/webFonts';

AppRegistry.registerComponent(appName, () => App);

const rootTag =
  document.getElementById('root') ?? document.getElementById('main');

AppRegistry.runApplication(appName, { rootTag });
