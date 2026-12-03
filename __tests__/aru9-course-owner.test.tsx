// ARU-9: course owner (UI side). Rules are tested in supabase/tests/aru9_course_owner.test.sql.
// M owns A; M2 is a mentor listener of A (the TEST DESIGN's L); N a mentor with no link; T the teacher; S1 a student.
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import EditCourseScreen from '@/app/courses/[id]/edit';
import ChangeOwnerScreen from '@/app/courses/[id]/owner';
import { CourseCard } from '@/components/CourseCard';
import { formatDate } from '@/lib/theme';
import { router } from 'expo-router';

import { courseA, fakeStore, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const members = [member('A', 'S1'), member('A', 'M2')];
const button = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('Owner label', () => {
  it('AC1: the course card and details say "Owner: <name>"', async () => {
    setStore(fakeStore('S1', { courseMembers: members }));
    await render(<CourseCard course={courseA} />);
    expect(screen.getByText(`Owner: Mentor Max · ${formatDate(courseA.createdAt)}`)).toBeTruthy();
  });

  it('AC2: a new owner from the (live-refetched) store is shown', async () => {
    setStore(fakeStore('S1', { courses: [{ ...courseA, createdById: 'N' }], courseMembers: members }));
    await render(<CourseDetailScreen />);
    expect(screen.getByText(`Owner: Mentor Nina · ${formatDate(courseA.createdAt)}`)).toBeTruthy();
  });
});

describe('Change owner action (ARU-103: pencil → Edit course → Change owner)', () => {
  it.each(['M', 'T'] as const)('AC3: %s (owner, teacher) sees it', async (who) => {
    setStore(fakeStore(who, { courseMembers: members }));
    const view = await render(<CourseDetailScreen />);
    await fireEvent.press(button('Edit course'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/courses/[id]/edit', params: { id: 'A' } });
    await view.rerender(<EditCourseScreen />);
    await fireEvent.press(button('Change owner'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/courses/[id]/owner', params: { id: 'A' } });
  });

  // ARU-223 AC 9: only the course's owner or the teacher changes the owner.
  it.each(['N', 'M2'] as const)('ARU-223 AC 9: %s (unrelated mentor, listener-mentor) has no pencil and gets "Not allowed"', async (who) => {
    setStore(fakeStore(who, { courseMembers: members }));
    const view = await render(<CourseDetailScreen />);
    expect(screen.queryByRole('button', { name: 'Edit course' })).toBeNull();
    await view.rerender(<ChangeOwnerScreen />);
    expect(screen.getByText('Not allowed')).toBeTruthy();
    expect(screen.getByText("Only the course's owner or the teacher can change its owner.")).toBeTruthy();
  });

  it('AC3: a student does not see it', async () => {
    setStore(fakeStore('S1', { courseMembers: members }));
    await render(<CourseDetailScreen />);
    expect(screen.queryByRole('button', { name: 'Edit course' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change owner' })).toBeNull();
  });
});

describe('Owner picker', () => {
  it('AC4/AC6: lists teachers and mentors except the owner; a listener is disabled with a hint', async () => {
    setStore(fakeStore('T', { courseMembers: members }));
    await render(<ChangeOwnerScreen />);
    const names = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel);
    // ARU-233: the teacher's block, then the mentors' block, each sorted; no M (owner), no students.
    // A listener's label also reads the note (ARU-233 analysis note 3).
    // ARU-236 AC 2: each row reads the role right after the name.
    expect(names).toEqual(['Teacher Tess, teacher', 'Mentor Mo, mentor, Listener of this course — remove them first', 'Mentor Nina, mentor']);
    expect(button(/^Mentor Mo/)).toBeDisabled();
    expect(screen.getByText('Listener of this course — remove them first')).toBeTruthy();
    expect(button('Mentor Nina, mentor')).toBeEnabled();
  });

  it('AC5: tapping a person changes the owner at once and goes back; the list is locked while saving', async () => {
    let finish: () => void = () => {};
    const changeCourseOwner = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    setStore(fakeStore('M', { courseMembers: members, changeCourseOwner }));
    await render(<ChangeOwnerScreen />);
    await fireEvent.press(button('Mentor Nina, mentor'));
    expect(changeCourseOwner).toHaveBeenCalledWith('A', 'N');
    expect(button('Teacher Tess, teacher')).toBeDisabled(); // no second tap while saving
    finish();
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(changeCourseOwner).toHaveBeenCalledTimes(1);
  });

  it('AC7: a rejection is shown and the picker stays open', async () => {
    const changeCourseOwner = jest.fn(async () => {
      throw new Error('Only a teacher or mentor can own a course.');
    });
    setStore(fakeStore('M', { courseMembers: members, changeCourseOwner }));
    await render(<ChangeOwnerScreen />);
    await fireEvent.press(button('Mentor Nina, mentor'));
    expect(await screen.findByText('Only a teacher or mentor can own a course.')).toBeTruthy();
    expect(router.back).not.toHaveBeenCalled();
    expect(button('Mentor Nina, mentor')).toBeEnabled(); // re-enabled for a retry
  });

  it('AC14: a student opening the picker route is not allowed', async () => {
    setStore(fakeStore('S1', { courseMembers: members }));
    await render(<ChangeOwnerScreen />);
    expect(screen.getByText('Not allowed')).toBeTruthy();
  });

  it('edge: nobody else to choose from', async () => {
    const onlyM = { M: users.M, S1: users.S1 };
    setStore(fakeStore('M', { users: Object.values(onlyM), courseMembers: members }));
    await render(<ChangeOwnerScreen />);
    expect(screen.getByText('No other teachers or mentors to choose from')).toBeTruthy();
  });
});
