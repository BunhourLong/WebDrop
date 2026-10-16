import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import type { TransferEntry } from '@webdrop/client';
import PressableScale from 'components/PressableScale';
import HistoryScreen from './HistoryScreen';

const file = { name: 'a.jpg', sizeBytes: 2048, mimeType: 'image/jpeg' };
const sent: TransferEntry = {
  kind: 'transfer',
  id: 't1',
  at: 0,
  startedAt: 0,
  deviceUuid: 'pixel',
  label: 'Pixel',
  platform: 'android',
  direction: 'sent',
  outcome: 'completed',
  totalBytes: 2048,
  files: [file],
};
const received: TransferEntry = {
  ...sent,
  id: 't2',
  label: 'iPad',
  direction: 'received',
  totalBytes: 5120,
  files: [file, { ...file, sizeBytes: 3072 }],
};

// Unmount so FlatList's render batching timer stops with its test.
let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

const texts = () => tree.root.findAllByType(Text).map(t => t.props.children);

test('lists finished transfers and opens a tapped one', async () => {
  const onOpen = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <HistoryScreen transfers={[]} onOpen={onOpen} />,
    );
  });
  expect(texts()).toContain('No files sent or received yet.');

  await act(() =>
    tree.update(<HistoryScreen transfers={[sent, received]} onOpen={onOpen} />),
  );
  expect(texts()).toEqual(
    expect.arrayContaining([
      'a.jpg',
      'Sent to Pixel · 2.0 KB',
      '2 files',
      'Received from iPad · 5.0 KB',
    ]),
  );
  await act(() => tree.root.findAllByType(PressableScale)[1].props.onPress());
  expect(onOpen).toHaveBeenCalledWith(received);
});
