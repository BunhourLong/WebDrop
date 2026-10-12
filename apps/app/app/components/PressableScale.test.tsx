import ReactTestRenderer, { act } from 'react-test-renderer';
import { trigger } from 'react-native-haptic-feedback';
import PressableScale from './PressableScale';

test('plays the haptic on press-in only when one is given', async () => {
  const onPressIn = jest.fn();
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(() => {
    tree = ReactTestRenderer.create(
      <>
        <PressableScale haptic="impactLight" onPressIn={onPressIn} />
        <PressableScale />
      </>,
    );
  });
  // The first child is the animated Pressable that gets our handlers.
  const [withHaptic, plain] = tree.root
    .findAllByType(PressableScale)
    .map(n => n.children[0] as ReactTestRenderer.ReactTestInstance);

  await act(() => withHaptic.props.onPressIn({}));
  await act(() => plain.props.onPressIn({}));

  expect(trigger).toHaveBeenCalledTimes(1);
  expect(trigger).toHaveBeenCalledWith('impactLight');
  expect(onPressIn).toHaveBeenCalledTimes(1);
});
