import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CloudContext } from '@webdrop/client';
import App from './App';
import { loadThisDevice } from './device';
import { cloud } from './services/firebase';
import './index.css';

// The identity must exist before the session starts: start() writes
// users/{uid}/devices/{deviceUuid} from it, and skips that write when there
// is none yet (a first launch, before Home has mounted).
loadThisDevice();
// D4: refresh this device in the cloud if a session was restored.
cloud?.session.start().catch(err => console.warn('[cloud] start failed', err));

// Cache for the data selector hooks (useFetchDataSelector / useFetchDefaultData).
const queryClient = new QueryClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <CloudContext.Provider value={cloud}>
        <App />
      </CloudContext.Provider>
    </QueryClientProvider>
  </StrictMode>,
);
