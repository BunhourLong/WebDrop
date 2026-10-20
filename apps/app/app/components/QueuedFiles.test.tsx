import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import QueuedFiles from './QueuedFiles';

let tree!: ReactTestRenderer.ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

const texts = () =>
  tree.root.findAllByType(Text).map(t => [t.props.children].flat().join(''));

test('says who the files go to, the total, and sends from below them', async () => {
  const onSend = jest.fn();
  const onRemove = jest.fn();
  await act(() => {
    tree = ReactTestRenderer.create(
      <QueuedFiles
        label="adasd"
        files={[
          { name: 'webdrop', size: 16 * 1024 },
          { name: 'notes.txt', size: 2048 },
        ]}
        onSend={onSend}
        onRemove={onRemove}
      />,
    );
  });
  const all = texts();
  expect(all[0]).toBe('Ready to send to adasd');
  expect(all).toContain('2 files · 18.0 KB');
  // The Send button is the last thing in the group.
  expect(all.at(-1)).toBe('Send 2 files');

  await act(() =>
    tree.root
      .findByProps({ accessibilityLabel: 'Send 2 files to adasd' })
      .props.onPress(),
  );
  expect(onSend).toHaveBeenCalled();
  await act(() =>
    tree.root
      .findByProps({ accessibilityLabel: 'Remove notes.txt' })
      .props.onPress(),
  );
  expect(onRemove).toHaveBeenCalledWith(1);
});

test('one file reads "Send 1 file"', async () => {
  await act(() => {
    tree = ReactTestRenderer.create(
      <QueuedFiles
        label="adasd"
        files={[{ name: 'webdrop', size: 16 * 1024 }]}
        onSend={jest.fn()}
        onRemove={jest.fn()}
      />,
    );
  });
  expect(texts()).toEqual(
    expect.arrayContaining(['1 file · 16.0 KB', 'Send 1 file']),
  );
});
