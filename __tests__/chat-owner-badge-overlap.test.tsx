// Course chat: a message of the course owner shows OWNER (ARU-236: no role badge any more; the name is coloured). On iOS the header row wrapped OWNER to a
// second line that got no height, so it was drawn over the message text. The row must not wrap; the name shrinks.
import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import CourseChatScreen from '@/app/courses/[id]/chat';
import { roleColor } from '@/lib/theme';
import type { CourseMessage } from '@/lib/types';

import { fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const message: CourseMessage = {
  id: 'm1',
  courseId: 'A',
  authorId: 'M', // M owns course A
  body: 'The course chat message',
  createdAt: new Date(2026, 10, 30, 22, 4).toISOString(),
};

it('the owner message header is one row that never wraps, with the coloured name, the Owner badge and the body below it', async () => {
  params.id = 'A';
  setStore(
    fakeStore('S1', {
      courseMembers: [member('A', 'S1')],
      loadMessages: jest.fn(async () => ({ messages: [message], hasMore: false })),
    }),
  );
  await render(<CourseChatScreen />);
  const meta = await screen.findByTestId('chat-message-meta-m1');
  const style = StyleSheet.flatten(meta.props.style);
  expect(style.flexDirection).toBe('row');
  expect(style.flexWrap).toBe('nowrap');
  expect(within(meta).queryByText('Mentor')).toBeNull();
  expect(within(meta).getByText('Owner')).toBeTruthy();
  // The name is cut short (one line), never the badge.
  const name = within(meta).getByTestId('chat-author-m1');
  expect(name.props.numberOfLines).toBe(1);
  expect(StyleSheet.flatten(name.props.style).color).toBe(roleColor.mentor);
  // The body is a sibling after the header, not inside it.
  expect(within(meta).queryByText('The course chat message')).toBeNull();
  expect(screen.getByText('The course chat message')).toBeTruthy();
});
