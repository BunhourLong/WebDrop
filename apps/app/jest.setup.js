/* global jest */
// Haptics needs its native module, which jest doesn't have.
jest.mock('react-native-haptic-feedback', () => ({ trigger: jest.fn() }));

// React Native Firebase needs its native modules. By default the tests see an
// install without google-services.json: no Firebase app, so no cloud.
// app/services/firebase/client.test.ts mocks these in detail.
jest.mock('@react-native-firebase/app', () => ({ getApps: () => [] }));
jest.mock('@react-native-firebase/auth', () => ({}));
jest.mock('@react-native-firebase/firestore', () => ({}));

// Native modules Home imports; app/services/webrtc/peer.test.ts mocks WebRTC
// in detail.
jest.mock('react-native-webrtc', () => ({ RTCPeerConnection: jest.fn() }));
jest.mock('@react-native-documents/picker', () => ({
  pick: jest.fn(),
  errorCodes: {},
  isErrorWithCode: () => false,
}));
jest.mock('react-native-fs', () => ({}));
