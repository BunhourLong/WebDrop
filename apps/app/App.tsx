/**
 * @format
 */

import { useEffect } from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Navigation from 'navigation';
import { cloud } from 'services/firebase';

function App() {
  // D4: refresh this device in the cloud if a session was restored.
  useEffect(() => {
    cloud?.session
      .start()
      .catch(err => console.warn('[cloud] start failed', err));
  }, []);

  return (
    <SafeAreaProvider>
      {/* The UI is light-only (paper background), so the bar is always dark. */}
      <StatusBar barStyle="dark-content" />
      <Navigation />
    </SafeAreaProvider>
  );
}

export default App;
