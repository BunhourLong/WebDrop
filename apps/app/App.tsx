/**
 * @format
 */

import { useEffect } from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CloudContext } from '@webdrop/client';
import Navigation from 'navigation';
import { cloud } from 'services/firebase';

// Cache for the data selector hooks (useFetchDataSelector / useFetchDefaultData).
const queryClient = new QueryClient();

function App() {
  // D4: refresh this device in the cloud if a session was restored.
  useEffect(() => {
    cloud?.session
      .start()
      .catch(err => console.warn('[cloud] start failed', err));
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <CloudContext.Provider value={cloud}>
        <SafeAreaProvider>
          {/* The UI is light-only (paper background), so the bar is always dark. */}
          <StatusBar barStyle="dark-content" />
          <Navigation />
        </SafeAreaProvider>
      </CloudContext.Provider>
    </QueryClientProvider>
  );
}

export default App;
