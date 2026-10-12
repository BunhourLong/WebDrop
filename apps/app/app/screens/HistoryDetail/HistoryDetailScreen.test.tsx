import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import type { HistoryEntry } from '@webdrop/client';
import HistoryDetailScreen from './HistoryDetailScreen';

const entry: HistoryEntry = {
  kind: 'pairing',
  at: 0,
  deviceUuid: 'pixel',
  label: 'Pixel',
  platform: 'android',
  role: 'receiver',
  outcome: 'closed',
};

// Unmount so FlatList's render batching timer stops with its test.
let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

test("shows the device's pairings and goes back", async () => {
  const onBack = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <HistoryDetailScreen
        entries={[{ ...entry, role: 'sender', outcome: 'paired' }, entry]}
        onBack={onBack}
      />,
    );
  });
  const texts = tree.root.findAllByType(Text).map(t => t.props.children);
  expect(texts).toEqual(
    expect.arrayContaining(['Pixel', 'android', 'Paired', 'You declined']),
  );
  await act(() =>
    tree.root.findByProps({ accessibilityRole: 'button' }).props.onPress(),
  );
  expect(onBack).toHaveBeenCalled();
});
