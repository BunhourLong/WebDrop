import { useEffect, useState } from 'react';

/**
 * True while this tab holds the `webdrop.room` lock. Tabs of one browser
 * share `webdrop.device`, so only one of them may join the room.
 */
export function useActiveTab() {
  // Insecure contexts (http://<LAN ip>) have no navigator.locks: every tab joins.
  const [active, setActive] = useState(() =>
    navigator.locks ? undefined : true,
  );
  useEffect(() => {
    if (!navigator.locks) return;
    let stopped = false;
    let release = () => {};
    // A lock granted after unmount (StrictMode, a closed tab) is let go at once.
    const hold = () => {
      if (stopped) return;
      setActive(true);
      return new Promise<void>(resolve => (release = resolve));
    };
    // Check first so another tab's lock shows at once, then queue for it.
    navigator.locks.request('webdrop.room', { ifAvailable: true }, lock => {
      if (lock) return hold();
      if (stopped) return;
      setActive(false);
      return navigator.locks.request('webdrop.room', hold);
    });
    return () => {
      stopped = true;
      release();
    };
  }, []);
  return active;
}
