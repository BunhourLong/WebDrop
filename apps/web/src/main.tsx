import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CloudContext } from '@webdrop/client';
import App from './App';
import { cloud } from './services/firebase';
import './index.css';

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
