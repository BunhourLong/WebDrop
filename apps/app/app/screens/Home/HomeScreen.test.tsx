import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text, TextInput } from 'react-native';
import type { TransferView } from '@webdrop/client';
import type { Peer } from '@shared/events';
import HomeScreen from './HomeScreen';

type Props = Parameters<typeof HomeScreen>[0];

const peer = { deviceUuid: '', clientKind: '', joinedAt: 0 };
const peers: Peer[] = [
  { ...peer, id: 'me', label: 'iPhone', platform: 'ios' },
  { ...peer, id: 'other', label: 'Laptop', platform: 'macos' },
];

// Unmount so the PIN countdown's interval stops with its test.
let mounted: ReactTestRenderer.ReactTestRenderer | undefined;
afterEach(() => act(() => mounted?.unmount()));

async function renderHome(props: Partial<Props> = {}) {
  const handlers = {
    onRename: jest.fn(),
    onPair: jest.fn(),
    onRedeemPin: jest.fn(),
    onClosePairing: jest.fn(),
  };
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(() => {
    tree = ReactTestRenderer.create(
      <HomeScreen
        peers={peers}
        selfId="me"
        trusted={{}}
        {...handlers}
        {...props}
      />,
    );
  });
  mounted = tree;
  return { tree, ...handlers };
}

/** Each wrapper layer repeats the props, so look buttons up by their text. */
function press(tree: ReactTestRenderer.ReactTestRenderer, label: string) {
  const button = tree.root.find(
    n =>
      n.props.accessibilityRole === 'button' &&
      n.props.onPress &&
      n.findAllByType(Text).some(t => t.props.children === label),
  );
  return act(() => button.props.onPress());
}

const texts = (tree: ReactTestRenderer.ReactTestRenderer) =>
  tree.root.findAllByType(Text).map(t => [t.props.children].flat().join(''));

test('your own row is renamed, and the label is sent trimmed', async () => {
  const { tree, onRename } = await renderHome();

  await press(tree, 'edit');
  const input = tree.root.findByType(TextInput);
  expect(input.props.value).toBe('iPhone');

  await act(() => input.props.onChangeText('  Hour phone  '));
  await act(() => tree.root.findByType(TextInput).props.onSubmitEditing());
  expect(onRename).toHaveBeenCalledWith('Hour phone');
  expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
});

test('other rows can be paired', async () => {
  const { tree, onPair } = await renderHome();
  await press(tree, 'pair');
  expect(onPair).toHaveBeenCalledWith('other');
});

test('sender sees the PIN digits and can cancel', async () => {
  const { tree, onClosePairing } = await renderHome({
    pairing: { step: 'showing', peer: 'other', pin: '0420', expiresAt: 0 },
  });
  expect(texts(tree)).toEqual(
    expect.arrayContaining(['Pair with Laptop', '0', '4', '2', '0', '0s left']),
  );
  // No second pairing while one is open.
  expect(texts(tree)).not.toContain('pair');
  await press(tree, 'Cancel');
  expect(onClosePairing).toHaveBeenCalledWith('other');
});

test('receiver types the PIN into 4 cells; the 4th digit sends it', async () => {
  const { tree, onRedeemPin } = await renderHome({
    pairing: { step: 'entering', peer: 'other', attemptsLeft: 2 },
  });
  expect(texts(tree)).toContain('Wrong PIN, 2 tries left.');
  expect(texts(tree)).not.toContain('Pair');
  const field = () => tree.root.findByProps({ accessibilityLabel: 'PIN' });

  await act(() => field().props.onChangeText('04a2'));
  expect(field().props.value).toBe('042');
  expect(texts(tree)).toEqual(expect.arrayContaining(['0', '4', '2']));
  expect(onRedeemPin).not.toHaveBeenCalled();

  await act(() => field().props.onChangeText('0420'));
  expect(onRedeemPin).toHaveBeenCalledWith('other', '0420');
  expect(field().props.value).toBe('');
});

test('shows why a pairing ended', async () => {
  const { tree } = await renderHome({
    pairing: { step: 'failed', peer: 'other', reason: 'cancelled' },
  });
  expect(texts(tree)).toContain('Laptop cancelled.');
});

const transfer = (list: TransferView[] = []) => ({
  list,
  onPick: jest.fn(),
  onAccept: jest.fn(),
  onDecline: jest.fn(),
  onCancel: jest.fn(),
  onDismiss: jest.fn(),
});

test('a trusted row sends files instead of pairing', async () => {
  const controls = transfer();
  const { tree } = await renderHome({
    trusted: {
      '': { label: 'Laptop', platform: 'macos', pairedAt: 0, lastUsedAt: 0 },
    },
    transfer: controls,
  });
  expect(texts(tree)).not.toContain('pair');
  await press(tree, 'send');
  expect(controls.onPick).toHaveBeenCalledWith('other');
});

test('an incoming offer is accepted or declined; progress shows', async () => {
  const offer: TransferView = {
    id: 'o1',
    peer: 'other',
    direction: 'in',
    files: [{ fileId: 'f1', name: 'cat.jpg', mime: 'image/jpeg', size: 2048 }],
    totalBytes: 2048,
    status: 'offered',
    percent: 0,
    speed: 0,
  };
  const controls = transfer([offer]);
  const { tree } = await renderHome({ transfer: controls });
  expect(texts(tree)).toEqual(
    expect.arrayContaining([
      'From Laptop',
      'cat.jpg · 2.0 KB · Laptop wants to send this',
    ]),
  );
  await press(tree, 'accept');
  expect(controls.onAccept).toHaveBeenCalledWith('o1');
  await press(tree, 'decline');
  expect(controls.onDecline).toHaveBeenCalledWith('o1');

  await act(() =>
    tree.update(
      <HomeScreen
        peers={peers}
        selfId="me"
        trusted={{}}
        onRename={jest.fn()}
        onPair={jest.fn()}
        onRedeemPin={jest.fn()}
        onClosePairing={jest.fn()}
        transfer={transfer([
          { ...offer, status: 'receiving', percent: 42.7, speed: 1024 },
        ])}
      />,
    ),
  );
  expect(texts(tree)).toContain('cat.jpg · 2.0 KB · 42% · 1.0 KB/s');
});
