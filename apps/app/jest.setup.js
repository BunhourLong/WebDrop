/* global jest */
// Haptics needs its native module, which jest doesn't have.
jest.mock('react-native-haptic-feedback', () => ({ trigger: jest.fn() }));
