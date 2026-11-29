// QA ARU-192: gaps in aru192-homework-pdf.test.tsx.
//   * AC 2: a refused file keeps everything else on the form (text, an already attached PDF); a renamed program;
//   * AC 5: a failed send keeps the text and the PDF and can be sent again; Send can't be pressed twice;
//   * AC 7: the card text, English and Russian, and the card after the PDF was removed;
//   * AC 8: a user with only a PDF gets the banner and both buttons; the Russian reminder forms;
//   * AC 9: the single ZIP goes to Download by course when the PDFs don't fit one part; file counts in Russian;
//   * the form with a mentor sending as a listener.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';

import HomeworkScreen from '@/app/(tabs)/homework';
import NewHomeworkScreen from '@/app/homework/new';
import { translate } from '@/i18n';
import { PDF_RULE } from '@/lib/files';
import { remindersFor } from '@/lib/reminders';
import type { Homework, HomeworkAssignment } from '@/lib/types';

import { fakeStore, hw, member } from './helpers/fakeStore';
import { expoRouter, params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
}));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

const docs = DocumentPicker as jest.Mocked<typeof DocumentPicker>;
const MB = 1024 * 1024;
const assignment: HomeworkAssignment = {
  id: 'a1',
  courseId: 'A',
  meetingId: 'C1',
  title: 'Fractions',
  description: '',
  createdById: 'M',
  createdAt: '2026-10-20T10:00:00.000Z',
};

function openForm(who = 'S1', over: Record<string, unknown> = {}) {
  params.assignmentId = 'a1';
  const store = fakeStore(who, { courseMembers: [member('A', who)], assignments: [assignment], ...over });
  setStore(store);
  return store;
}
function pickPdf(asset: Partial<DocumentPicker.DocumentPickerAsset> = {}) {
  docs.getDocumentAsync.mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri: 'file:///Essay.pdf', name: 'Essay.pdf', size: 1.2 * MB, mimeType: 'application/pdf', lastModified: 0, ...asset }],
  } as never);
}

beforeEach(() => {
  jest.clearAllMocks();
  docs.getDocumentAsync.mockReset();
});

describe('QA AC 2: a refused file leaves the form as it was', () => {
  it('keeps the description and the PDF that was already attached', async () => {
    openForm();
    pickPdf();
    pickPdf({ name: 'Notes.docx', mimeType: 'application/msword' });
    await render(<NewHomeworkScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText('What did you do? Any questions for your mentor?'), 'My answer');
    await fireEvent.press(screen.getByRole('button', { name: 'Attach a PDF' }));
    await waitFor(() => expect(screen.getByText('Essay.pdf · 1.2 MB')).toBeTruthy());
    await fireEvent.press(screen.getByRole('button', { name: 'Change PDF' }));
    await waitFor(() => expect(screen.getByText(PDF_RULE)).toBeTruthy());
    expect(screen.getByText('Essay.pdf · 1.2 MB')).toBeTruthy();
    expect(screen.getByDisplayValue('My answer')).toBeTruthy();
  });

  it.each([
    ['a program without a type', { name: 'setup.exe', mimeType: undefined }],
    ['a program renamed to .pdf whose type the picker knows', { name: 'setup.pdf', mimeType: 'application/x-msdownload' }],
    ['a photo', { name: 'scan.jpg', mimeType: 'image/jpeg' }],
    ['a PDF one byte over 25 MB', { size: 25 * MB + 1 }],
  ])('%s is refused', async (_, asset) => {
    openForm();
    pickPdf(asset);
    await render(<NewHomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Attach a PDF' }));
    await waitFor(() => expect(screen.getByText(PDF_RULE)).toBeTruthy());
    expect(screen.queryByTestId('homework-pdf-attached')).toBeNull();
  });

  // The story's edge case "no content check": the form trusts the picker's type or the .pdf name.
  it('a file the picker calls a PDF is attached whatever is inside (no content check, as the story says)', async () => {
    openForm();
    pickPdf({ name: 'setup.pdf', mimeType: 'application/pdf', size: 10 });
    await render(<NewHomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Attach a PDF' }));
    await waitFor(() => expect(screen.getByTestId('homework-pdf-attached')).toBeTruthy());
  });
});

describe('QA AC 5: a failed send', () => {
  it('keeps the description and the PDF, shows the error, and the same PDF can be sent again', async () => {
    const addHomework = jest
      .fn<Promise<void>, [unknown]>()
      .mockRejectedValueOnce(new Error("The PDF wasn't uploaded. Try again."))
      .mockResolvedValueOnce(undefined);
    openForm('S1', { addHomework });
    pickPdf();
    await render(<NewHomeworkScreen />);
    await fireEvent.changeText(screen.getByPlaceholderText('What did you do? Any questions for your mentor?'), 'My answer');
    await fireEvent.press(screen.getByRole('button', { name: 'Attach a PDF' }));
    await waitFor(() => expect(screen.getByTestId('homework-pdf-attached')).toBeTruthy());
    await fireEvent.press(screen.getByRole('button', { name: 'Send to mentor' }));
    await waitFor(() => expect(screen.getByText("The PDF wasn't uploaded. Try again.")).toBeTruthy());
    expect(screen.getByText('Essay.pdf · 1.2 MB')).toBeTruthy();
    expect(screen.getByDisplayValue('My answer')).toBeTruthy();
    expect(expoRouter.router.back).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Send to mentor' }));
    await waitFor(() => expect(addHomework).toHaveBeenCalledTimes(2));
    const [first, second] = addHomework.mock.calls.map((c) => c[0] as { id: string; pdf: { uri: string } });
    expect(second.id).toBe(first.id); // the same homework id, so nothing is saved twice
    expect(second.pdf.uri).toBe('file:///Essay.pdf');
  });

  it('edge case: while a large PDF is sending, Send shows "Sending…" and a second tap does nothing', async () => {
    let finish: () => void = () => {};
    const addHomework = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    openForm('S1', { addHomework });
    pickPdf({ size: 25 * MB });
    await render(<NewHomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Attach a PDF' }));
    await waitFor(() => expect(screen.getByTestId('homework-pdf-attached')).toBeTruthy());
    await fireEvent.press(screen.getByRole('button', { name: 'Send to mentor' }));
    const sending = await screen.findByRole('button', { name: 'Sending…' });
    expect(sending).toBeDisabled();
    await fireEvent.press(sending);
    expect(screen.getByRole('button', { name: 'Change PDF' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove PDF' })).toBeDisabled();
    expect(addHomework).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  it('a mentor who is a listener gets the same form', async () => {
    const store = openForm('M');
    pickPdf();
    await render(<NewHomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Attach a PDF' }));
    await waitFor(() => expect(screen.getByTestId('homework-pdf-attached')).toBeTruthy());
    await fireEvent.press(screen.getByRole('button', { name: 'Send to mentor' }));
    expect(store.addHomework).toHaveBeenCalledWith(expect.objectContaining({ pdf: expect.objectContaining({ name: 'Essay.pdf' }) }));
  });
});

const checked = (id: string, over: Partial<Homework> = {}): Homework =>
  hw({ id, courseId: 'A', status: 'checked', checkedAt: '2026-05-10T10:00:00Z', ...over });
const pdfOf = (id: string, mb = 1) => ({ path: `S1/${id}/file.pdf`, name: 'E.pdf', size: mb * MB, url: `https://signed/${id}` });
const photosOf = (id: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ path: `S1/${id}/${i + 1}.jpg`, url: `https://signed/${id}/${i}` }));

describe('QA AC 7: the homework card', () => {
  it('the text is "📎 PDF" in English and, as the criterion says, the same in Russian', () => {
    expect(translate('en', 'homework.cardPdf')).toBe('📎 PDF');
    expect(translate('ru', 'homework.cardPdf')).toBe('📎 PDF');
  });

  it('a photo homework keeps its photo count, and a homework whose PDF was removed shows no 📎', async () => {
    const list = [
      checked('ph', { title: 'With photos', photos: photosOf('ph', 3) }),
      checked('gone', { title: 'Removed', pdfRemovedAt: '2026-11-10T03:00:00Z' }),
      checked('pdf', { title: 'With PDF', pdf: pdfOf('pdf') }),
    ];
    setStore(fakeStore('S1', { courseMembers: [member('A', 'S1')], visibleHomework: list }));
    await render(<HomeworkScreen />);
    await fireEvent.press(screen.getByText(/^Checked/));
    expect(screen.getAllByText(/📎/)).toHaveLength(2);
    expect(screen.getByText(/· 📎 3 photos$/)).toBeTruthy();
    expect(screen.getByText(/· 📎 PDF$/)).toBeTruthy();
  });
});

describe('QA AC 8 / AC 9: a user whose only stored file is a PDF', () => {
  // Checked 10 May 2026 -> deleted 10 Nov 2026; "today" is inside the 30-day window.
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-11-01T10:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }));
  afterEach(() => jest.useRealTimers());

  it('sees the banner with the new text, "Download photos and files", and "Download my photos and files"', async () => {
    const store = fakeStore('S1', {
      courseMembers: [member('A', 'S1')],
      visibleHomework: [checked('p', { pdf: pdfOf('p') })],
      photoDeletionStart: '2026-01-01',
    });
    setStore(store);
    await render(<HomeworkScreen />);
    expect(screen.getByText('Photos and files of 1 homework will be deleted on 10 Nov 2026. Download them now.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download photos and files' })).toBeTruthy();
    await fireEvent.press(screen.getByText(/^Checked/));
    expect(screen.getByRole('button', { name: 'Download my photos and files' })).toBeTruthy();
  });

  // ARU-212 (ANALYSIS: CRITERION CHANGE): one ZIP holds at most 50 MB of PDFs (it was 100 MB), so three 25 MB PDFs
  // open Download by course and two fit. The next two tests were updated by the dev with that change.
  it('five 25 MB PDFs don\'t fit one ZIP: the button opens Download by course and asks for no link', async () => {
    const list = ['a', 'b', 'c', 'd', 'e'].map((id, i) => checked(id, { pdf: pdfOf(id, 25), createdAt: `2026-04-1${i}T10:00:00.000Z` }));
    const store = fakeStore('S1', { courseMembers: [member('A', 'S1')], visibleHomework: list, photoDeletionStart: '2026-01-01' });
    setStore(store);
    await render(<HomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Download photos and files' }));
    expect(expoRouter.router.push).toHaveBeenCalledWith('/homework/photos');
    expect(store.requestPhotoZip).not.toHaveBeenCalled();
  });

  it('three 25 MB PDFs don\'t fit one ZIP either (ARU-212): the button opens Download by course', async () => {
    const list = ['a', 'b', 'c'].map((id, i) => checked(id, { pdf: pdfOf(id, 25), createdAt: `2026-04-1${i}T10:00:00.000Z` }));
    const store = fakeStore('S1', { courseMembers: [member('A', 'S1')], visibleHomework: list, photoDeletionStart: '2026-01-01' });
    setStore(store);
    await render(<HomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Download photos and files' }));
    expect(expoRouter.router.push).toHaveBeenCalledWith('/homework/photos');
    expect(store.requestPhotoZip).not.toHaveBeenCalled();
  });

  it('two 25 MB PDFs fit: the button asks for one ZIP', async () => {
    const list = ['a', 'b'].map((id, i) => checked(id, { pdf: pdfOf(id, 25), createdAt: `2026-04-1${i}T10:00:00.000Z` }));
    const store = fakeStore('S1', { courseMembers: [member('A', 'S1')], visibleHomework: list, photoDeletionStart: '2026-01-01' });
    setStore(store);
    await render(<HomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Download photos and files' }));
    await waitFor(() => expect(store.requestPhotoZip).toHaveBeenCalledTimes(1));
    expect(expoRouter.router.push).not.toHaveBeenCalledWith('/homework/photos');
  });
});

describe('QA AC 8 / AC 9: Russian forms', () => {
  const reminder = (count: number) => {
    const homework = Array.from({ length: count }, (_, i) => checked(`p${i}`, i === 0 ? { pdf: pdfOf('p0') } : { photos: photosOf(`p${i}`, 2) }));
    return remindersFor({
      userId: 'S1',
      role: 'student',
      settings: {},
      courses: [],
      courseMembers: [],
      meetings: [],
      assignments: [],
      now: new Date('2026-10-01T10:00:00Z'),
      lang: 'ru',
      homework,
      photoDeletionStart: '2026-01-01',
    }).filter((r) => r.id.includes(':photos:'));
  };
  it.each<[number, string]>([
    [1, 'Фото и файлы 1 домашнего задания будут удалены 10 ноября 2026. Откройте Sham → Задания, чтобы скачать их.'],
    [2, 'Фото и файлы 2 домашних заданий будут удалены 10 ноября 2026. Откройте Sham → Задания, чтобы скачать их.'],
    [5, 'Фото и файлы 5 домашних заданий будут удалены 10 ноября 2026. Откройте Sham → Задания, чтобы скачать их.'],
    [21, 'Фото и файлы 21 домашнего задания будут удалены 10 ноября 2026. Откройте Sham → Задания, чтобы скачать их.'],
  ])('the phone reminder for %i homework, one of them a PDF: one reminder per mark, counting homework', (count, text) => {
    const list = reminder(count);
    expect(list).toHaveLength(2); // the 30-day and the 7-day mark, one each
    expect(new Set(list.map((r) => r.body))).toEqual(new Set([text]));
  });

  it.each<[number, string, string]>([
    [1, '1 file', '1 файл'],
    [2, '2 files', '2 файла'],
    [5, '5 files', '5 файлов'],
    [21, '21 files', '21 файл'],
    [50, '50 files', '50 файлов'],
  ])('file count %i', (count, en, ru) => {
    expect(translate('en', 'homework.fileCount', { count })).toBe(en);
    expect(translate('ru', 'homework.fileCount', { count })).toBe(ru);
  });

  it('the other new texts match the story', () => {
    expect(translate('ru', 'homework.filesByCourseIntro')).toBe(
      'Фото и файлы ваших домашних заданий, один ZIP-архив на курс (не больше 50 файлов в каждом).',
    );
    expect(translate('ru', 'db.homework_photos_or_pdf')).toBe('В домашнем задании могут быть фото или один PDF, но не вместе.');
    expect(translate('ru', 'db.homework_pdf_not_yours')).toBe('Файл домашнего задания должен быть в вашей папке.');
    expect(translate('ru', 'db.homework_pdf_missing')).toBe('PDF не загрузился. Попробуйте ещё раз.');
    expect(translate('en', 'db.homework_photos_or_pdf')).toBe('A homework can have photos or one PDF, not both.');
    expect(translate('en', 'db.homework_pdf_not_yours')).toBe('A homework file must be in your own folder.');
    expect(translate('en', 'db.homework_pdf_missing')).toBe("The PDF wasn't uploaded. Try again.");
    // Unchanged texts (out of scope to rename).
    expect(translate('en', 'homework.downloadMyPhotos')).toBe('Download my photos');
    expect(translate('en', 'homework.downloadPhotos')).toBe('Download photos');
  });
});
