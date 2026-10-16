import { useState } from 'react';
import { Platform } from 'react-native';
import {
  errorCodes,
  isErrorWithCode,
  pick,
} from '@react-native-documents/picker';
import {
  loadDevice,
  useRoom,
  useTransfers,
  type Device,
} from '@webdrop/client';
import type { PeerId } from '@webdrop/shared';
import { environment } from '@environments/environment';
import { cloud } from 'services/firebase';
import { storage } from 'services/storage/storage';
import { saveReceived } from 'services/files/save';
import { createPeer } from 'services/webrtc/peer';
import { defaultLabel } from 'lib/deviceLabel';
import HomeScreen from './HomeScreen';

const FRESH = Platform.select<Omit<Device, 'deviceUuid'>>({
  ios: {
    label: defaultLabel('ios', Platform.constants),
    platform: 'ios',
    clientKind: 'iOS app',
  },
  default: {
    label: defaultLabel('android', Platform.constants),
    platform: 'android',
    clientKind: 'Android app',
  },
});

/** Joins the network room on mount, keeps the peer list live, pairs, sends. */
export default function HomeContainer() {
  // This install's identity (`webdrop.device`), read per mount so a saved
  // rename is picked up.
  const [device] = useState(() => loadDevice(storage, FRESH));
  const [fileError, setFileError] = useState<string>();
  const { rename, pair, redeemPin, closePairing, markUsed, link, ...room } =
    useRoom(environment.SIGNALLING_URL, device, storage, cloud?.roomHooks);
  const { transfers, send, accept, decline, cancel, dismiss } = useTransfers(
    link,
    createPeer,
    {
      iceServers: environment.ICE_SERVERS,
      onFile: (file, data) =>
        saveReceived(file.name, data).catch(e =>
          setFileError(`Couldn't save ${file.name}: ${(e as Error).message}`),
        ),
      // Each finished transfer goes to local history, then to the cloud
      // (users/{uid}/transfers/{offerId}) when there is a session.
      storage,
      hooks: cloud?.roomHooks,
      peerOf: id => room.peers.find(p => p.id === id),
      onDone(peerId) {
        const peer = room.peers.find(p => p.id === peerId);
        if (peer) markUsed(peer.deviceUuid);
      },
    },
  );

  const onPick = async (peer: PeerId) => {
    setFileError(undefined);
    try {
      const picked = await pick({ allowMultiSelection: true });
      // ponytail: whole files in memory (RN fetch reads content:// and
      // file://); stream from disk if big files run out of memory.
      const files = await Promise.all(
        picked.map(async f => ({
          name: f.name ?? 'file',
          mime: f.type ?? 'application/octet-stream',
          data: await (await fetch(f.uri)).arrayBuffer(),
        })),
      );
      setFileError(send(peer, files));
    } catch (e) {
      if (isErrorWithCode(e) && e.code === errorCodes.OPERATION_CANCELED) {
        return;
      }
      setFileError(`Couldn't read the file: ${(e as Error).message}`);
    }
  };

  return (
    <HomeScreen
      {...room}
      error={room.error ?? fileError}
      onRename={rename}
      onPair={pair}
      onRedeemPin={redeemPin}
      onClosePairing={closePairing}
      transfer={{
        list: transfers,
        onPick,
        onAccept: accept,
        onDecline: decline,
        onCancel: cancel,
        onDismiss: dismiss,
      }}
    />
  );
}
