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
  direction: 'sent',
  outcome: 'completed',
  totalBytes: 2048,
  files: [{ name: 'a.txt', sizeBytes: 2048, mimeType: 'text/plain' }],
};

// Unmount so FlatList's render batching timer stops with its test.
let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

test("shows the device's transfers and goes back", async () => {
  const onBack = jest.fn();
  const onOpen = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <HistoryDetailScreen entries={[entry]} onBack={onBack} onOpen={onOpen} />,
    );
  });
  const texts = tree.root.findAllByType(Text).map(t => t.props.children);
  expect(texts).toEqual(
    expect.arrayContaining(['Pixel', 'android', 'To Pixel']),
  );
  // Host Pressables carry the role; the first is Back, the second the row.
  const buttons = tree.root.findAll(
    n => n.props.accessibilityRole === 'button' && !!n.props.onPress,
  );
  const [back] = buttons;
  const row = buttons[buttons.length - 1];
  await act(() => back.props.onPress());
  expect(onBack).toHaveBeenCalled();
  await act(() => row.props.onPress());
  expect(onOpen).toHaveBeenCalledWith('offer-1');
});
