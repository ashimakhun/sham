// ARU-6: teachers and mentors create courses; students submit homework for a course (UI side).
// The access rules themselves are tested against the database in supabase/tests/aru6_courses.test.sql.
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import CoursesScreen from '@/app/(tabs)/courses';
import CourseDetailScreen from '@/app/courses/[id]';
import NewCourseScreen from '@/app/courses/new';
import HomeworkDetailScreen from '@/app/homework/[id]';
import NewHomeworkScreen from '@/app/homework/new';
import { HomeworkCard } from '@/components/HomeworkCard';
import { formatDate } from '@/lib/theme';
import { router } from 'expo-router';

import { courseA, courseB, fakeStore, hw, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));

const button = (name: string | RegExp) => screen.getByRole('button', { name });
// Since ARU-12 the Courses tab opens on "My courses"; ARU-6's list is the "All courses" view.
const showAll = () => fireEvent.press(screen.getByRole('tab', { name: 'Courses' }));

beforeEach(() => jest.clearAllMocks());

describe('Courses tab', () => {
  it.each(['T', 'M'] as const)('AC1: %s (teacher/mentor) sees "+ New course" above the list', async (who) => {
    setStore(fakeStore(who));
    await render(<CoursesScreen />);
    expect(button('+ New course')).toBeTruthy();
    await fireEvent.press(button('+ New course'));
    expect(router.push).toHaveBeenCalledWith('/courses/new');
  });

  it('AC4: a student sees the courses but no "+ New course"', async () => {
    setStore(fakeStore('S1'));
    await render(<CoursesScreen />);
    await showAll();
    expect(screen.queryByRole('button', { name: '+ New course' })).toBeNull();
    expect(screen.getByText('Algebra')).toBeTruthy();
    expect(screen.getByText('Biology')).toBeTruthy();
  });

  it('AC6: each course shows title, creator and creation date, in the store order (newest first)', async () => {
    // Since ARU-24 a student sees the owner line only on courses they are in, so S1 listens to both here.
    setStore(fakeStore('S1', { courseMembers: [member('A', 'S1'), member('B', 'S1')] }));
    await render(<CoursesScreen />);
    await showAll();
    const titles = screen.getAllByText(/^(Algebra|Biology)$/).map((t) => t.props.children);
    expect(titles).toEqual(['Biology', 'Algebra']);
    expect(screen.getByText(`Mentor Max · ${formatDate(courseA.createdAt)}`)).toBeTruthy();
    expect(screen.getByText(`Mentor Nina · ${formatDate(courseB.createdAt)}`)).toBeTruthy();
  });

  it('AC6: tapping a course opens its details', async () => {
    setStore(fakeStore('S1'));
    await render(<CoursesScreen />);
    await showAll();
    await fireEvent.press(screen.getByText('Algebra'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/courses/[id]', params: { id: 'A' } });
  });

  // ARU-63 AC 8: with nothing at all, the role-based empty state of the Courses view shows.
  it('edge: empty state with a hint per role', async () => {
    setStore(fakeStore('M', { courses: [] }));
    const { unmount } = await render(<CoursesScreen />);
    await showAll();
    expect(screen.getByText("You don't own or attend any course yet")).toBeTruthy();
    expect(screen.getByText('Create one with "+ New course" or ask to be added.')).toBeTruthy();
    await unmount();
    setStore(fakeStore('S1', { courses: [] }));
    await render(<CoursesScreen />);
    await showAll();
    expect(screen.getByText('Ask your teacher or mentor to add you.')).toBeTruthy();
  });

  it('edge: pull to refresh reloads', async () => {
    const store = fakeStore('S1');
    setStore(store);
    const { container } = await render(<CoursesScreen />);
    const list = container.queryAll((n) => typeof n.props.onRefresh === 'function')[0];
    list.props.onRefresh();
    expect(store.refresh).toHaveBeenCalled();
  });
});

describe('New course screen', () => {
  it('AC3: "Create course" is disabled while the title is empty or only spaces', async () => {
    setStore(fakeStore('M'));
    await render(<NewCourseScreen />);
    expect(button('Create course')).toBeDisabled();
    await fireEvent.changeText(screen.getByPlaceholderText('e.g. Algebra — Grade 7'), '   ');
    expect(button('Create course')).toBeDisabled();
    await fireEvent.changeText(screen.getByPlaceholderText('e.g. Algebra — Grade 7'), 'Geometry');
    expect(button('Create course')).toBeEnabled();
  });

  // ARU-263 AC 1: after creating, the course's details replace the form (was: back to the list).
  it('AC2: creates the course with title and optional description, then opens the new course', async () => {
    const store = fakeStore('T');
    setStore(store);
    await render(<NewCourseScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText('e.g. Algebra — Grade 7'), 'Geometry');
    await fireEvent.changeText(screen.getByPlaceholderText('What is this course about?'), 'Shapes');
    await fireEvent.press(button('Create course'));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(store.addCourse).toHaveBeenCalledWith({ id: expect.any(String), title: 'Geometry', description: 'Shapes' });
  });

  it('AC4: a student opening the route sees "Not allowed" and no form', async () => {
    setStore(fakeStore('S1'));
    await render(<NewCourseScreen />);
    expect(screen.getByText('Not allowed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create course' })).toBeNull();
  });

  it('edge: an error is shown, the text is kept, and the retry reuses the same id', async () => {
    const addCourse = jest.fn().mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValueOnce(undefined);
    setStore(fakeStore('M', { addCourse }));
    await render(<NewCourseScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText('e.g. Algebra — Grade 7'), 'Geometry');
    await fireEvent.press(button('Create course'));
    expect(await screen.findByText('Network request failed')).toBeTruthy();
    expect(screen.getByDisplayValue('Geometry')).toBeTruthy();
    // ARU-263 AC 5: no navigation on an error (was: router.back).
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    await fireEvent.press(button('Create course'));
    await waitFor(() => expect(router.replace).toHaveBeenCalledTimes(1));
    expect(addCourse.mock.calls[1][0].id).toBe(addCourse.mock.calls[0][0].id);
  });
});

describe('Course details', () => {
  // ARU-80: course details no longer lists homework (it moved to the Homework tab's Checked course filter).
  it('AC7: shows title, description and creator, and no homework list (ARU-80)', async () => {
    params.id = 'A';
    setStore(
      fakeStore('M', {
        visibleHomework: [hw({ id: 'h1', courseId: 'A', title: 'Fractions' }), hw({ id: 'h2', courseId: 'B', title: 'Cells' })],
      }),
    );
    await render(<CourseDetailScreen />);
    // Only the course title: no homework card repeats it (ARU-80).
    expect(screen.getAllByText('Algebra')).toHaveLength(1);
    expect(screen.getByText('Equations and more')).toBeTruthy();
    expect(screen.getByText(`Mentor Max · ${formatDate(courseA.createdAt)}`)).toBeTruthy();
    expect(screen.queryByText('Fractions')).toBeNull();
    expect(screen.queryByText('Cells')).toBeNull();
  });

  it('edge (ARU-80): a course with no visible homework shows no homework empty state', async () => {
    params.id = 'B';
    // Since ARU-24 a student who is not in the course gets the limited screen (no HOMEWORK section), so S2 is a listener here.
    setStore(fakeStore('S2', { courseMembers: [member('B', 'S2')] }));
    await render(<CourseDetailScreen />);
    expect(screen.getByText('Biology')).toBeTruthy();
    expect(screen.queryByText('No homework for this course yet')).toBeNull();
    expect(screen.queryByText('HOMEWORK')).toBeNull();
  });

  it('edge: an unknown course shows "Course not found"', async () => {
    params.id = 'nope';
    setStore(fakeStore('S2'));
    await render(<CourseDetailScreen />);
    expect(screen.getByText('Course not found')).toBeTruthy();
  });
});

// Changed by ARU-32: homework is sent for an assignment opened from New; the course is fixed (no course picker).
// What stays from ARU-6 AC 8-10: homework always has a course, the title is required, and nothing can be sent
// without a course.
describe('Add homework', () => {
  const titleInput = () => screen.getByPlaceholderText('e.g. Fractions — exercises 1–10');
  const asgB = { id: 'asgB', meetingId: 'mB', courseId: 'B', title: 'Cells', description: '', createdById: 'N', createdAt: '2026-10-20T10:00:00.000Z' };
  const s1InBoth = { courseMembers: [member('A', 'S1'), member('B', 'S1')], assignments: [asgB] };
  afterEach(() => {
    params.assignmentId = undefined;
  });

  it('AC8: the course is shown fixed and "Send to mentor" needs a title', async () => {
    params.assignmentId = 'asgB';
    setStore(fakeStore('S1', s1InBoth));
    await render(<NewHomeworkScreen />);
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.getByText('Biology')).toBeTruthy();
    await fireEvent.changeText(titleInput(), '   ');
    expect(button('Send to mentor')).toBeDisabled();
    await fireEvent.changeText(titleInput(), 'Cells');
    expect(button('Send to mentor')).toBeEnabled();
  });

  it('AC9: the homework is sent with the assignment\'s course', async () => {
    params.assignmentId = 'asgB';
    const store = fakeStore('S1', s1InBoth);
    setStore(store);
    await render(<NewHomeworkScreen />);
    await fireEvent.press(button('Send to mentor'));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(store.addHomework).toHaveBeenCalledWith(expect.objectContaining({ courseId: 'B', assignmentId: 'asgB', title: 'Cells' }));
  });

  it('AC10: without a course (no assignment) the screen explains and nothing can be sent', async () => {
    setStore(fakeStore('S1', { courses: [] }));
    await render(<NewHomeworkScreen />);
    expect(screen.getByText('Open a homework assignment from New to send homework.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send to mentor' })).toBeNull();
  });
});

describe('Homework card and details', () => {
  it('AC9: the card shows the course name', async () => {
    setStore(fakeStore('S1'));
    await render(<HomeworkCard item={hw({ id: 'h1', courseId: 'A' })} />);
    expect(screen.getByText('Algebra')).toBeTruthy();
  });

  it('AC11: homework without a course is labelled "No course" on the card', async () => {
    setStore(fakeStore('M'));
    await render(<HomeworkCard item={hw({ id: 'old' })} />);
    expect(screen.getByText('No course')).toBeTruthy();
  });

  it('AC9: the details screen shows the course name', async () => {
    params.id = 'h1';
    setStore(fakeStore('S1', { visibleHomework: [hw({ id: 'h1', courseId: 'B' })] }));
    await render(<HomeworkDetailScreen />);
    expect(screen.getByText('Biology')).toBeTruthy();
  });

  // ARU-223: without the course only the teacher's rule (every course) can hold, so the teacher checks it.
  it('AC11/AC12: homework with an unknown course shows "No course" and the teacher can check it', async () => {
    params.id = 'old';
    const store = fakeStore('T', { visibleHomework: [hw({ id: 'old' })] });
    setStore(store);
    await render(<HomeworkDetailScreen />);
    expect(screen.getByText('No course')).toBeTruthy();
    await fireEvent.press(button('✓ Mark as checked'));
    await waitFor(() => expect(store.checkHomework).toHaveBeenCalledWith('old', ''));
  });
});
