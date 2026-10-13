import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { cloud } from './services/firebase';
import './index.css';

// D4: refresh this device in the cloud if a session was restored.
cloud?.session.start().catch(err => console.warn('[cloud] start failed', err));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
