/**
 * @format
 */

// First: Hermes has no crypto.getRandomValues (device UUID, packages/client).
import 'react-native-get-random-values';
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

AppRegistry.registerComponent(appName, () => App);
