import { useEffect, useState } from 'react';

/**
 * Whole seconds until `expiresAt` (epoch ms), ticking once a second; 0 once
 * past. ponytail: `expiresAt` is the server's clock, so device clock skew
 * shifts the countdown; the server's own expiry is what counts.
 */
export function useSecondsLeft(expiresAt: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.ceil((expiresAt - now) / 1000));
}
