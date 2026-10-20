import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import FindingDevices, { SLOW_MS } from './FindingDevices';

let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

const texts = () => tree.root.findAllByType(Text).map(t => t.props.children);

test('after a while it says the first connection can be slow', async () => {
  jest.useFakeTimers();
  await act(() => {
    tree = ReactTestRenderer.create(<FindingDevices />);
  });
  expect(texts()).toEqual(['Looking for devices on this Wi-Fi…']);
  act(() => jest.advanceTimersByTime(SLOW_MS));
  expect(texts()).toContain(
    'Still connecting. The first connection can take up to a minute.',
  );
});
