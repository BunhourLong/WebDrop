/**
 * Document and collection paths as strings, so the web SDK, React Native
 * Firebase and the Admin SDK all build the same references.
 */
import { COLLECTIONS } from './constants';

export const userDoc = (uid: string) => `${COLLECTIONS.users}/${uid}`;

export const devicesCol = (uid: string) =>
  `${userDoc(uid)}/${COLLECTIONS.devices}`;
export const deviceDoc = (uid: string, deviceUuid: string) =>
  `${devicesCol(uid)}/${deviceUuid}`;

export const pairsCol = (uid: string, deviceUuid: string) =>
  `${deviceDoc(uid, deviceUuid)}/${COLLECTIONS.trustedPairs}`;
export const pairDoc = (uid: string, deviceUuid: string, peerUuid: string) =>
  `${pairsCol(uid, deviceUuid)}/${peerUuid}`;

export const transfersCol = (uid: string) =>
  `${userDoc(uid)}/${COLLECTIONS.transfers}`;
export const transferDoc = (uid: string, transferId: string) =>
  `${transfersCol(uid)}/${transferId}`;

export const pairingsCol = (uid: string) =>
  `${userDoc(uid)}/${COLLECTIONS.pairings}`;
export const pairingDoc = (uid: string, pairingId: string) =>
  `${pairingsCol(uid)}/${pairingId}`;
