import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import type { TransferEntry } from '@webdrop/client';
import HistoryDetailScreen from './HistoryDetailScreen';

const entry: TransferEntry = {
  kind: 'transfer',
  id: 'offer-1',
  at: 0,
  startedAt: 0,
  deviceUuid: 'pixel',
  label: 'Pixel',
  platform: 'android',
  direction: 'received',
  outcome: 'declined',
  totalBytes: 3,
  files: [{ name: 'a.txt', sizeBytes: 3, mimeType: 'text/plain' }],
};

// Unmount so FlatList's render batching timer stops with its test.
let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

test("shows the device's transfers and goes back", async () => {
  const onBack = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <HistoryDetailScreen
        entries={[
          { ...entry, id: 'offer-2', direction: 'sent', outcome: 'completed' },
          entry,
        ]}
        onBack={onBack}
      />,
    );
  });
  const texts = tree.root.findAllByType(Text).map(t => t.props.children);
  expect(texts).toEqual(
    expect.arrayContaining([
      'Pixel',
      'android',
      'Sent a.txt',
      'Declined a.txt',
    ]),
  );
  await act(() =>
    tree.root.findByProps({ accessibilityRole: 'button' }).props.onPress(),
  );
  expect(onBack).toHaveBeenCalled();
});
