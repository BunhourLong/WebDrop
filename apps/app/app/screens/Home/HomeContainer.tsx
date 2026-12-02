import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import {
  loadDevice,
  useRoom,
  useTransfers,
  type Device,
  type OfferedFile,
} from '@webdrop/client';
import { environment } from '@environments/environment';
import {
  placeOf,
  receiveTo,
  rememberSaved,
  showFolder,
} from 'services/files/save';
import { sendable, type PickedFile } from 'services/files/pick';
import { cloud } from 'services/firebase';
import { storage } from 'services/storage/storage';
import { createPeer } from 'services/webrtc/peer';
import Toast from 'components/Toast';
import {
  interruptedToast,
  transferToast,
  type ToastNote,
} from 'lib/transferToast';
import HomeScreen from './HomeScreen';

const FRESH = Platform.select<Omit<Device, 'deviceUuid'>>({
  ios: { label: 'iPhone', platform: 'ios', clientKind: 'iOS app' },
  default: {
    label: 'Android phone',
    platform: 'android',
    clientKind: 'Android app',
  },
});

/** Joins the network room on mount, keeps the peer list live, pairs, sends. */
export default function HomeContainer() {
  // This install's identity (`webdrop.device`), read per mount so a saved
  // rename is picked up.
  const [device] = useState(() => loadDevice(storage, FRESH));
  const [sendError, setSendError] = useState<string>();
  const [toast, setToast] = useState<ToastNote>();
  const { rename, pair, redeemPin, closePairing, markUsed, link, ...room } =
    useRoom(environment.SIGNALLING_URL, device, storage, cloud?.roomHooks);
  const { transfers, send, accept, decline, cancel, resume, dismiss } =
    useTransfers(link, createPeer, {
      iceServers: environment.ICE_SERVERS,
      // A phone's JS takes chunks in slower than a sender can push them.
      paceReceive: true,
      // Its native send buffer under-reports, so it must not outrun the receiver.
      paceSend: true,
      open: (file: OfferedFile, _from: string, offerId: string) =>
        receiveTo(file.name, setSendError, saved => {
          rememberSaved(storage, offerId, file.name, saved); // for History
          setToast({
            message: `Saved ${saved.name} to ${placeOf(saved.folder)}`,
            kind: 'success',
            action:
              Platform.OS === 'ios'
                ? {
                    label: 'Show in Files',
                    onPress: () =>
                      showFolder(saved.folder).catch(() =>
                        setSendError('Could not open Files'),
                      ),
                  }
                : undefined,
          });
        }),
      // Each finished transfer goes to local history, then to the cloud
      // when there is a session.
      storage,
      hooks: cloud?.roomHooks,
      peerOf: id => room.peers.find(p => p.id === id),
      onDone(peerId) {
        const peer = room.peers.find(p => p.id === peerId);
        if (peer) markUsed(peer.deviceUuid);
      },
    });

  // Toast: a transfer that ended well or broke (pairing has its own sheet).
  const hideToast = useCallback(() => setToast(undefined), []);
  const labelOf = (id: string) =>
    room.peers.find(p => p.id === id)?.label ?? 'the other device';
  const toasted = useRef(new Set<string>());
  useEffect(() => {
    for (const t of transfers) {
      if (toasted.current.has(t.id)) continue;
      // The list already shows "interrupted"; the toast makes the drop
      // visible at once even when that row is below the fold.
      const note: ToastNote | undefined =
        transferToast(t, t.peerLabel ?? labelOf(t.peer)) ??
        (t.status === 'interrupted'
          ? interruptedToast(t.peerLabel ?? labelOf(t.peer))
          : undefined);
      if (!note) continue;
      toasted.current.add(t.id);
      setToast(note);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transfers]);

  const onSend = async (peer: string, files: PickedFile[]) => {
    setSendError(undefined);
    try {
      const outgoing = await Promise.all(files.map(sendable));
      setSendError(send(peer, outgoing));
    } catch (e) {
      setSendError(e instanceof Error ? e.message : 'Could not read file');
    }
  };

  return (
    <>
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
      <Toast
        message={toast?.message}
        kind={toast?.kind}
        action={toast?.action}
        onHide={hideToast}
      />
    </>
  );
}
