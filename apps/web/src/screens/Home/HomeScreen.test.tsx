import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { Peer } from '@webdrop/shared';
import HomeScreen from './HomeScreen';

afterEach(cleanup);

const peer = { deviceUuid: '', joinedAt: 0 };
const peers: Peer[] = [
  {
    ...peer,
    id: 'me',
    label: 'Laptop',
    platform: 'macos',
    clientKind: 'browser',
  },
  {
    ...peer,
    id: 'other',
    label: 'Pixel',
    platform: 'android',
    clientKind: 'Android app',
  },
];

function renderHome(props: Partial<Parameters<typeof HomeScreen>[0]> = {}) {
  const onRename = vi.fn();
  render(
    <HomeScreen peers={peers} selfId="me" onRename={onRename} {...props} />,
  );
  return onRename;
}

const nameField = () => screen.getByRole('textbox', { name: 'Device name' });

test('lists every peer with its meta line and marks you', () => {
  renderHome();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('WebDrop');
  expect(screen.getByText('2')).toBeTruthy();
  const rows = screen.getAllByRole('listitem').map(li => li.textContent);
  expect(rows).toEqual([
    'Laptop (you)macos · browseredit',
    'Pixelandroid · Android app',
  ]);
});

test('only your own row can be renamed', () => {
  renderHome();
  expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual([
    'edit',
  ]);
});

test('nothing is editable before the join lands', () => {
  renderHome({ selfId: undefined });
  expect(screen.queryAllByRole('button')).toHaveLength(0);
  expect(screen.queryByText(/\(you\)/)).toBeNull();
});

test('edit opens a focused field with the current name and stays open', () => {
  const onRename = renderHome();
  fireEvent.click(screen.getByRole('button', { name: 'edit' }));

  expect(onRename).not.toHaveBeenCalled();
  expect((nameField() as HTMLInputElement).value).toBe('Laptop');
  expect(document.activeElement).toBe(nameField());
  expect(nameField().getAttribute('maxlength')).toBe('40');
  expect(screen.getByRole('button').textContent).toBe('save');
});

test('Enter sends the trimmed name and closes the field', () => {
  const onRename = renderHome();
  fireEvent.click(screen.getByRole('button', { name: 'edit' }));
  fireEvent.change(nameField(), { target: { value: '  Hour laptop  ' } });
  fireEvent.submit(nameField());

  expect(onRename).toHaveBeenCalledExactlyOnceWith('Hour laptop');
  expect(screen.queryByRole('textbox')).toBeNull();
});

test('the save button sends the name too', () => {
  const onRename = renderHome();
  fireEvent.click(screen.getByRole('button', { name: 'edit' }));
  fireEvent.change(nameField(), { target: { value: 'Desk' } });
  fireEvent.click(screen.getByRole('button', { name: 'save' }));

  expect(onRename).toHaveBeenCalledExactlyOnceWith('Desk');
  expect(screen.queryByRole('textbox')).toBeNull();
});

test('a blank name closes the field without renaming', () => {
  const onRename = renderHome();
  fireEvent.click(screen.getByRole('button', { name: 'edit' }));
  fireEvent.change(nameField(), { target: { value: '   ' } });
  fireEvent.submit(nameField());

  expect(onRename).not.toHaveBeenCalled();
  expect(screen.getByText('Laptop (you)')).toBeTruthy();
});

test('shows the error as an alert only when there is one', () => {
  renderHome();
  expect(screen.queryByRole('alert')).toBeNull();
  cleanup();

  renderHome({ error: 'operation has timed out' });
  expect(screen.getByRole('alert').textContent).toBe('operation has timed out');
});
