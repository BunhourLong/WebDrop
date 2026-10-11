import { useCallback, useEffect, useRef, useState } from 'react';
import {
  SCHEMA_VERSION,
  type JoinRoomPayload,
  type Peer,
} from '@webdrop/shared';
import {
  createSignallingClient,
  type SignallingClient,
} from './signaling.client';

/** Who this device says it is on `room:join`. */
export type Device = Omit<JoinRoomPayload, 'schemaVersion'>;

/**
 * Joins the network room on mount and keeps the peer list live; leaves on
 * unmount. `device` must be stable (a module constant): a new object
 * reconnects.
 */
export function useRoom(url: string, device: Device) {
  const [peers, setPeers] = useState<Peer[]>([]);
  const [selfId, setSelfId] = useState<string>();
  const [error, setError] = useState<string>();
  const clientRef = useRef<SignallingClient>(null);

  useEffect(() => {
    // A cleaned-up effect's join rejects on disconnect (StrictMode does this
    // on every mount); that's not an error worth showing.
    let live = true;
    const client = createSignallingClient({ url });
    clientRef.current = client;
    // Read the id on every push: a reconnect is a new socket, so a new id.
    client.socket.on('room:peers', state => {
      setPeers(state.peers);
      setSelfId(client.socket.id);
      setError(undefined);
    });
    client
      .joinRoom({ schemaVersion: SCHEMA_VERSION, ...device })
      .catch((e: Error) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
      clientRef.current = null;
      client.disconnect();
    };
  }, [url, device]);

  // The server pushes the new list to the whole room, this device included.
  const rename = useCallback((label: string) => {
    clientRef.current?.rename(label).catch((e: Error) => setError(e.message));
  }, []);

  return { peers, selfId, error, rename };
}
