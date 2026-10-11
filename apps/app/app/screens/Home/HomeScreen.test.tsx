import ReactTestRenderer, { act } from 'react-test-renderer';
import { TextInput } from 'react-native';
import type { Peer } from '@shared/events';
import HomeScreen from './HomeScreen';

const peer = { deviceUuid: '', clientKind: '', joinedAt: 0 };
const peers: Peer[] = [
  { ...peer, id: 'me', label: 'iPhone', platform: 'ios' },
  { ...peer, id: 'other', label: 'Laptop', platform: 'macos' },
];

test('only your own row can be renamed, and the label is sent trimmed', async () => {
  const onRename = jest.fn();
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(() => {
    tree = ReactTestRenderer.create(
      <HomeScreen peers={peers} selfId="me" onRename={onRename} />,
    );
  });

  // Each wrapper layer repeats the props, so count distinct handlers.
  const buttons = new Set(
    tree.root
      .findAll(n => n.props.accessibilityRole === 'button' && n.props.onPress)
      .map(n => n.props.onPress),
  );
  expect(buttons.size).toBe(1);

  await act(() => [...buttons][0]());
  const input = tree.root.findByType(TextInput);
  expect(input.props.value).toBe('iPhone');

  await act(() => input.props.onChangeText('  Hour phone  '));
  await act(() => tree.root.findByType(TextInput).props.onSubmitEditing());
  expect(onRename).toHaveBeenCalledWith('Hour phone');
  expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
});
