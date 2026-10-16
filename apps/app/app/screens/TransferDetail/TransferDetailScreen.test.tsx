import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import type { TransferEntry } from '@webdrop/client';
import PressableScale from 'components/PressableScale';
import TransferDetailScreen from './TransferDetailScreen';

const transfer: TransferEntry = {
  kind: 'transfer',
  id: 't1',
  at: 0,
  startedAt: 0,
  deviceUuid: 'pixel',
  label: 'Pixel',
  platform: 'android',
  direction: 'received',
  outcome: 'completed',
  totalBytes: 3_147_776,
  files: [
    { name: 'a.jpg', sizeBytes: 2048, mimeType: 'image/jpeg' },
    { name: 'b.pdf', sizeBytes: 3_145_728, mimeType: 'application/pdf' },
  ],
};

let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

test("shows each file's name, type and size, and goes back", async () => {
  const onBack = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <TransferDetailScreen transfer={transfer} onBack={onBack} />,
    );
  });
  const texts = tree.root.findAllByType(Text).map(t => t.props.children);
  expect(texts).toEqual(
    expect.arrayContaining([
      'Received from Pixel',
      'a.jpg',
      'image/jpeg · 2.0 KB',
      'b.pdf',
      'application/pdf · 3.0 MB',
    ]),
  );
  await act(() => tree.root.findByType(PressableScale).props.onPress());
  expect(onBack).toHaveBeenCalled();
});
