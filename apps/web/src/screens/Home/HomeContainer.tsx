import { useState } from 'react';
import {
  useRoom,
  useTransfers,
  type FileSink,
  type OfferedFile,
} from '@webdrop/client';
import { loadThisDevice } from '../../device';
import { environment } from '../../environment';
import { cloud } from '../../services/firebase';
import { createPeer } from '../../services/peer';
import { storage } from '../../services/storage';
import { useActiveTab } from '../../useActiveTab';
import HomeScreen from './HomeScreen';

/** One tab per browser joins the room; the others wait for it to close. */
export default function HomeContainer() {
  const active = useActiveTab();
  if (active === undefined) return null;
  if (active) return <Room />;
  return (
    <main className="screen">
      <h1 className="title">WebDrop</h1>
      <p className="hint">
        WebDrop is open in another tab. Close it to use this one.
      </p>
    </main>
  );
}

/**
 * Collects a received file's chunks as Blob parts (never one big buffer) and
 * saves it through the browser's downloads once checked.
 */
function download(file: OfferedFile): FileSink {
  let parts: ArrayBuffer[] = [];
  return {
    write: async data => void parts.push(data),
    async save() {
      save(file, new Blob(parts, { type: file.mime }));
      parts = [];
    },
    discard: () => void (parts = []),
  };
}

function save(file: OfferedFile, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Joins the network room on mount, keeps the peer list live, pairs, sends. */
function Room() {
  const [device] = useState(loadThisDevice);
  const [sendError, setSendError] = useState<string>();
  const { rename, pair, redeemPin, closePairing, markUsed, link, ...room } =
    useRoom(environment.SIGNALLING_URL, device, storage, cloud?.roomHooks);
  const { transfers, send, accept, decline, cancel, resume, dismiss } =
    useTransfers(link, createPeer, {
      iceServers: environment.ICE_SERVERS,
      useTurn: true,
      open: download,
      // Each finished transfer goes to local history, then to the cloud
      // (users/{uid}/transfers/{offerId}) when there is a session.
      storage,
      hooks: cloud?.roomHooks,
      peerOf: id => room.peers.find(p => p.id === id),
      onDone(peerId) {
        const peer = room.peers.find(p => p.id === peerId);
        if (peer) markUsed(peer.deviceUuid);
      },
    });

  const onSend = (peer: string, files: File[]) => {
    setSendError(undefined);
    const outgoing = files.map(f => ({
      name: f.name,
      mime: f.type || 'application/octet-stream',
      // Read a block at a time as it is sent, not the whole file up front.
      size: f.size,
      read: (start: number, end: number) => f.slice(start, end).arrayBuffer(),
    }));
    setSendError(send(peer, outgoing));
  };

  return (
    <HomeScreen
      {...room}
      error={room.error ?? sendError}
      onRename={rename}
      onPair={pair}
      onRedeemPin={redeemPin}
      onClosePairing={closePairing}
      transfer={{
        list: transfers,
        onSend,
        onAccept: accept,
        onDecline: decline,
        onCancel: cancel,
        onResume: resume,
        onDismiss: dismiss,
      }}
    />
  );
}
