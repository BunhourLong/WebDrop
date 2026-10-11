/**
 * @format
 */

import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Navigation from 'navigation';

function App() {
  return (
    <SafeAreaProvider>
      {/* The UI is light-only (paper background), so the bar is always dark. */}
      <StatusBar barStyle="dark-content" />
      <Navigation />
    </SafeAreaProvider>
  );
}

export default App;
