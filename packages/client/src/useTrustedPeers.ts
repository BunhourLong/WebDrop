import { useCallback, useEffect, useRef, useState } from 'react';
import type { RoomHooks } from './cloud';
import type { Storage } from './storage';
import { loadTrusted, onTrustedChange, removeTrusted } from './trusted';

/**
 * The trusted peers for a screen that doesn't join the room (Settings, UC-9),
 * kept live, and a way to forget one. `hooks` (e.g. `cloud.roomHooks`) hear
 * about removals so the cloud copy goes too.
 */
export function useTrustedPeers(storage: Storage, hooks?: RoomHooks) {
  const [trusted, setTrusted] = useState(() => loadTrusted(storage));
  const hooksRef = useRef(hooks);
  hooksRef.current = hooks;

  useEffect(() => {
    // Re-read in case it changed between the first render and now.
    setTrusted(loadTrusted(storage));
    return onTrustedChange(() => setTrusted(loadTrusted(storage)));
  }, [storage]);

  const forget = useCallback(
    (peerUuid: string) => {
      removeTrusted(storage, peerUuid);
      hooksRef.current?.onForgotten?.(peerUuid);
    },
    [storage],
  );

  return { trusted, forget };
}
