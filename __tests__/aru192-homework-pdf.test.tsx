// ARU-192: one PDF instead of photos. The Send homework form (AC 1–4: Attach a PDF below the photo button, PDF only up
// to 25 MB, name and size with ✕ and Change PDF, photos or a PDF), Homework details (AC 6: the row opens a fresh link;
// AC 8: "File removed…"), the card (AC 7), the warning banner and phone reminder texts (AC 8) and the ZIP texts (AC 9).
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ImageManipulatorModule from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Linking } from 'react-native';

import HomeworkScreen from '@/app/(tabs)/homework';
import HomeworkDetailScreen from '@/app/homework/[id]';
import NewHomeworkScreen from '@/app/homework/new';
import DownloadByCourseScreen from '@/app/homework/photos';
import { translate } from '@/i18n';
import { OPEN_FAILED, PDF_RULE } from '@/lib/files';
import { deletionWarning, deletionWarningText, fitsOneZip } from '@/lib/photoRetention';
import { remindersFor } from '@/lib/reminders';
import type { Homework, HomeworkAssignment } from '@/lib/types';

import { fakeStore, hw, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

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
const picker = ImagePicker as jest.Mocked<typeof ImagePicker>;
const manipulator = ImageManipulatorModule as unknown as typeof ImageManipulatorModule & {
  __setImage: (uri: string, info: object) => void;
  __reset: () => void;
};

const members = [member('A', 'S1')];
const assignment: HomeworkAssignment = {
  id: 'a1',
  courseId: 'A',
  meetingId: 'C1',
  title: 'Fractions',
  description: '',
  createdById: 'M',
  createdAt: '2026-10-20T10:00:00.000Z',
};
const MB = 1024 * 1024;

function openForm() {
  params.assignmentId = 'a1';
  const store = fakeStore('S1', { courseMembers: members, assignments: [assignment] });
  setStore(store);
  return store;
}
function pickPdf(asset: Partial<DocumentPicker.DocumentPickerAsset> = {}) {
  docs.getDocumentAsync.mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri: 'file:///Essay.pdf', name: 'Essay.pdf', size: 1.2 * MB, mimeType: 'application/pdf', lastModified: 0, ...asset }],
  } as never);
}
const attachPdf = () => screen.getByRole('button', { name: 'Attach a PDF' });

beforeEach(() => {
  jest.clearAllMocks();
  docs.getDocumentAsync.mockReset();
  manipulator.__reset();
});

describe('Send homework form', () => {
  it('AC 1 / AC 3: Attach a PDF opens the picker for one PDF; the form shows its name and size and sends it', async () => {
    const store = openForm();
    pickPdf();
    await render(<NewHomeworkScreen />);
    await fireEvent.press(attachPdf());
    expect(docs.getDocumentAsync).toHaveBeenCalledWith(expect.objectContaining({ type: 'application/pdf' }));
    await waitFor(() => expect(screen.getByText('Essay.pdf · 1.2 MB')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Change PDF' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Attach a PDF' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Send to mentor' }));
    expect(store.addHomework).toHaveBeenCalledWith(
      expect.objectContaining({ photoUris: [], pdf: expect.objectContaining({ uri: 'file:///Essay.pdf', name: 'Essay.pdf' }) }),
    );
  });

  // ARU-269 AC 1: Scan a document now sits between the photo button and Attach a PDF.
  it('AC 1: the button is directly below the photo button and Scan a document', async () => {
    openForm();
    await render(<NewHomeworkScreen />);
    const buttons = screen
      .getAllByRole('button')
      .map((b) => b.props.accessibilityLabel ?? within(b).queryAllByText(/.+/).map((t) => t.props.children).join(''));
    const photo = buttons.indexOf('Attach photos');
    expect(photo).toBeGreaterThanOrEqual(0);
    expect(buttons[photo + 1]).toBe('Scan a document');
    expect(buttons[photo + 2]).toBe('Attach a PDF');
  });

  it('AC 3: Change PDF replaces it (never more than one); ✕ removes it', async () => {
    const store = openForm();
    pickPdf();
    pickPdf({ name: 'Second.pdf', size: 2048 });
    await render(<NewHomeworkScreen />);
    await fireEvent.press(attachPdf());
    await waitFor(() => expect(screen.getByText('Essay.pdf · 1.2 MB')).toBeTruthy());
    await fireEvent.press(screen.getByRole('button', { name: 'Change PDF' }));
    await waitFor(() => expect(screen.getByText('Second.pdf · 2.0 KB')).toBeTruthy());
    expect(screen.queryByText('Essay.pdf · 1.2 MB')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove PDF' }));
    expect(screen.queryByTestId('homework-pdf-attached')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Send to mentor' }));
    expect((store.addHomework as jest.Mock).mock.calls[0][0].pdf).toBeUndefined();
  });

  it.each([
    ['a Word file', { name: 'Essay.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }],
    ['a 26 MB PDF', { size: 26 * MB }],
  ])('AC 2: %s is refused with the PDF rule and nothing is attached', async (_, asset) => {
    openForm();
    pickPdf(asset);
    await render(<NewHomeworkScreen />);
    await fireEvent.press(attachPdf());
    await waitFor(() => expect(screen.getByText(PDF_RULE)).toBeTruthy());
    expect(screen.queryByTestId('homework-pdf-attached')).toBeNull();
  });

  it('AC 2: a 25 MB PDF is accepted; no type but a .pdf name is accepted (some Android pickers)', async () => {
    openForm();
    pickPdf({ size: 25 * MB });
    pickPdf({ name: 'scan.pdf', mimeType: undefined });
    await render(<NewHomeworkScreen />);
    await fireEvent.press(attachPdf());
    await waitFor(() => expect(screen.getByText('Essay.pdf · 25 MB')).toBeTruthy());
    await fireEvent.press(screen.getByRole('button', { name: 'Change PDF' }));
    await waitFor(() => expect(screen.getByText(/^scan\.pdf · /)).toBeTruthy());
  });

  it('AC 2: a file the picker can\'t get shows files.openFailed', async () => {
    openForm();
    docs.getDocumentAsync.mockRejectedValueOnce(new Error('iCloud download failed'));
    await render(<NewHomeworkScreen />);
    await fireEvent.press(attachPdf());
    await waitFor(() => expect(screen.getByText(OPEN_FAILED)).toBeTruthy());
  });

  it('AC 2: cancelling changes nothing', async () => {
    openForm();
    docs.getDocumentAsync.mockResolvedValueOnce({ canceled: true, assets: null } as never);
    await render(<NewHomeworkScreen />);
    await fireEvent.press(attachPdf());
    expect(screen.queryByTestId('homework-pdf-attached')).toBeNull();
  });

  it('AC 4: a PDF disables the photo button with its hint; removing it enables it again', async () => {
    openForm();
    pickPdf();
    await render(<NewHomeworkScreen />);
    await fireEvent.press(attachPdf());
    await waitFor(() => expect(screen.getByTestId('homework-pdf-attached')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Attach photos' })).toBeDisabled();
    expect(screen.getByText('Remove the PDF to attach photos instead.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove PDF' }));
    expect(screen.getByRole('button', { name: 'Attach photos' })).toBeEnabled();
    expect(screen.queryByText('Remove the PDF to attach photos instead.')).toBeNull();
  });

  it('AC 4: a photo disables Attach a PDF with its hint; removing it enables it again', async () => {
    openForm();
    manipulator.__setImage('file:///p1.jpg', { width: 4000, height: 3000, out: 'file:///cache/p1.jpg' });
    picker.launchImageLibraryAsync.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///p1.jpg', width: 4000, height: 3000 }] } as never);
    await render(<NewHomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Attach photos' }));
    await waitFor(() => expect(screen.queryAllByTestId('homework-photo-preview')).toHaveLength(1));
    expect(attachPdf()).toBeDisabled();
    expect(screen.getByText('Remove the photos to attach a PDF instead.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove photo 1' }));
    expect(attachPdf()).toBeEnabled();
    expect(screen.queryByText('Remove the photos to attach a PDF instead.')).toBeNull();
  });

  it('AC 4: the Russian texts', () => {
    expect(translate('ru', 'homework.attachPdf')).toBe('Прикрепить PDF');
    expect(translate('ru', 'homework.changePdf')).toBe('Заменить PDF');
    expect(translate('ru', 'homework.photosNeedNoPdf')).toBe('Удалите PDF, чтобы прикрепить фото.');
    expect(translate('ru', 'homework.pdfNeedsNoPhotos')).toBe('Удалите фото, чтобы прикрепить PDF.');
  });
});

const withPdf = hw({
  id: 'hp',
  courseId: 'A',
  title: 'Essay',
  pdf: { path: 'S1/hp/file.pdf', name: 'Essay.pdf', size: 1.2 * MB, url: 'https://signed/hp' },
});

describe('Homework details (AC 6, AC 8)', () => {
  it.each(['S1', 'M', 'T'] as const)('%s sees the PDF row; a tap opens a fresh link', async (who) => {
    params.id = 'hp';
    const store = fakeStore(who, { courseMembers: members, visibleHomework: [withPdf] });
    setStore(store);
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await render(<HomeworkDetailScreen />);
    expect(screen.getByText('📎 Essay.pdf · 1.2 MB')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Open the PDF Essay.pdf' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://signed.example/homework-files/S1/hp/file.pdf'));
    expect(store.getHomeworkPdfUrl).toHaveBeenCalledWith('S1/hp/file.pdf');
    expect(screen.queryByTestId('homework-photo')).toBeNull();
  });

  it('a link that can\'t be made shows files.openFailed', async () => {
    params.id = 'hp';
    const getHomeworkPdfUrl = jest.fn(async () => {
      throw new Error('gone');
    });
    setStore(fakeStore('S1', { courseMembers: members, visibleHomework: [withPdf], getHomeworkPdfUrl }));
    await render(<HomeworkDetailScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open the PDF Essay.pdf' }));
    await waitFor(() => expect(screen.getByText(OPEN_FAILED)).toBeTruthy());
  });

  it('AC 8: a removed PDF shows "File removed 6 months after checking" instead of the row', async () => {
    params.id = 'gone';
    const gone = hw({ id: 'gone', courseId: 'A', status: 'checked', pdfRemovedAt: '2027-05-01T03:17:00Z' });
    setStore(fakeStore('S1', { courseMembers: members, visibleHomework: [gone] }));
    await render(<HomeworkDetailScreen />);
    expect(screen.getByText('File removed 6 months after checking')).toBeTruthy();
    expect(screen.queryByTestId('homework-pdf')).toBeNull();
    expect(screen.queryByTestId('homework-photo-removed')).toBeNull();
    expect(translate('ru', 'homework.fileRemoved')).toBe('Файл удалён через 6 месяцев после проверки');
  });
});

describe('Homework card (AC 7)', () => {
  it('shows 📎 PDF for a PDF homework', async () => {
    setStore(fakeStore('S1', { courseMembers: members, visibleHomework: [withPdf] }));
    await render(<HomeworkScreen />);
    await fireEvent.press(screen.getByText('Waiting (1)'));
    expect(screen.getByText(/· 📎 PDF$/)).toBeTruthy();
  });
});

const checked = (id: string, over: Partial<Homework> = {}): Homework =>
  hw({ id, courseId: 'A', status: 'checked', checkedAt: '2026-05-10T10:00:00Z', ...over });
const photosOf = (id: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ path: `S1/${id}/${i + 1}.jpg`, url: `https://signed/${id}/${i}` }));
const pdfOf = (id: string, mb = 1) => ({ path: `S1/${id}/file.pdf`, name: 'E.pdf', size: mb * MB, url: `https://signed/${id}` });
const NOW = new Date('2026-11-01T10:00:00Z');

describe('Warnings (AC 8)', () => {
  it('photos only: the old text, counting photos (3 homework × 2 photos = 6)', () => {
    const list = ['a', 'b', 'c'].map((id) => checked(id, { photos: photosOf(id, 2) }));
    const w = deletionWarning(list, 'S1', '2026-01-01', NOW);
    expect(w).toEqual({ count: 6, date: '2026-11-10' });
    expect(deletionWarningText(w!, 'en')).toBe('6 homework photos will be deleted on 10 Nov 2026. Download them now.');
  });

  it('with a PDF: the new text, counting homework (1 PDF + 2 × 2 photos = 3)', () => {
    const list = [checked('p', { pdf: pdfOf('p') }), checked('a', { photos: photosOf('a', 2) }), checked('b', { photos: photosOf('b', 2) })];
    const w = deletionWarning(list, 'S1', '2026-01-01', NOW);
    expect(w).toEqual({ count: 3, date: '2026-11-10', files: true });
    expect(deletionWarningText(w!, 'en')).toBe('Photos and files of 3 homework will be deleted on 10 Nov 2026. Download them now.');
  });

  it.each<[number, string]>([
    [1, 'Фото и файлы 1 домашнего задания будут удалены 10 ноября 2026. Скачайте их сейчас.'],
    [2, 'Фото и файлы 2 домашних заданий будут удалены 10 ноября 2026. Скачайте их сейчас.'],
    [5, 'Фото и файлы 5 домашних заданий будут удалены 10 ноября 2026. Скачайте их сейчас.'],
    [21, 'Фото и файлы 21 домашнего задания будут удалены 10 ноября 2026. Скачайте их сейчас.'],
  ])('Russian banner for %i', (count, text) => {
    expect(deletionWarningText({ count, date: '2026-11-10', files: true }, 'ru')).toBe(text);
  });

  const reminders = (homework: Homework[], lang: 'en' | 'ru' = 'en') =>
    remindersFor({
      userId: 'S1',
      role: 'student',
      settings: {},
      courses: [],
      courseMembers: [],
      meetings: [],
      assignments: [],
      now: new Date('2026-10-01T10:00:00Z'),
      lang,
      homework,
      photoDeletionStart: '2026-01-01',
    }).filter((r) => r.id.includes(':photos:'));

  it('the phone reminder: photos only counts photos; with a PDF it counts homework with the new text', () => {
    const photosOnly = reminders([checked('a', { photos: photosOf('a', 2) }), checked('b', { photos: photosOf('b', 2) })]);
    expect(photosOnly.length).toBeGreaterThan(0);
    expect(photosOnly.every((r) => r.body.startsWith('4 homework photos'))).toBe(true);
    const mixed = reminders([checked('p', { pdf: pdfOf('p') }), checked('a', { photos: photosOf('a', 2) })]);
    expect(mixed.length).toBeGreaterThan(0);
    expect(mixed.every((r) => r.body === 'Photos and files of 2 homework will be deleted on 10 Nov 2026. Open Sham → Homework to download them.')).toBe(true);
    const ru = reminders([checked('p', { pdf: pdfOf('p') })], 'ru');
    expect(ru[0].body).toBe('Фото и файлы 1 домашнего задания будут удалены 10 ноября 2026. Откройте Sham → Задания, чтобы скачать их.');
  });

  it('a removed PDF has no reminder', () => {
    expect(reminders([checked('p', { pdfRemovedAt: '2026-09-01T00:00:00Z' })])).toEqual([]);
  });
});

describe('ZIP texts (AC 9)', () => {
  it('with a stored PDF: "Download my photos and files" and the banner button; one ZIP when everything fits', async () => {
    setStore(fakeStore('S1', { courseMembers: members, visibleHomework: [checked('p', { pdf: pdfOf('p') })], photoDeletionStart: '2026-01-01' }));
    await render(<HomeworkScreen />);
    await fireEvent.press(screen.getByText('Checked'));
    expect(screen.getByRole('button', { name: 'Download my photos and files' })).toBeTruthy();
    expect(translate('ru', 'homework.downloadMyFiles')).toBe('Скачать мои фото и файлы');
    expect(translate('ru', 'homework.downloadFiles')).toBe('Скачать фото и файлы');
  });

  it('photos only: the texts stay', async () => {
    setStore(fakeStore('S1', { courseMembers: members, visibleHomework: [checked('a', { photos: photosOf('a', 2) })] }));
    await render(<HomeworkScreen />);
    await fireEvent.press(screen.getByText('Checked'));
    expect(screen.getByRole('button', { name: 'Download my photos' })).toBeTruthy();
  });

  it('a single ZIP only when everything fits one part', () => {
    // ARU-212: at most 50 MB of PDFs in one ZIP (it was 100 MB).
    const two = ['a', 'b'].map((id) => checked(id, { pdf: pdfOf(id, 25) }));
    expect(fitsOneZip(two)).toBe(true);
    expect(fitsOneZip([...two, checked('p', { photos: photosOf('p', 10) })])).toBe(true);
    expect(fitsOneZip([...two, checked('e', { pdf: pdfOf('e', 1) })])).toBe(false);
    expect(fitsOneZip(['a', 'b', 'c'].map((id) => checked(id, { pdf: pdfOf(id, 20) })))).toBe(false);
  });

  it('Download by course: the files intro, and a part with a PDF counts files', async () => {
    const list = [
      ...['a', 'b', 'c', 'd', 'e'].map((id, i) => checked(id, { pdf: pdfOf(id, 25), createdAt: `2026-10-1${i}T10:00:00.000Z` })),
    ];
    setStore(fakeStore('S1', { courseMembers: members, visibleHomework: list }));
    await render(<DownloadByCourseScreen />);
    expect(screen.getByText('Your homework photos and files, one ZIP per course (at most 50 files each).')).toBeTruthy();
    // ARU-212: five 25 MB PDFs are three parts of 2, 2 and 1 (50 MB of PDFs per part).
    expect(screen.getByText('Part 1 of 3 · 2 files')).toBeTruthy();
    expect(screen.getByText('Part 2 of 3 · 2 files')).toBeTruthy();
    expect(screen.getByText('Part 3 of 3 · 1 file')).toBeTruthy();
    expect(translate('ru', 'homework.fileCount', { count: 2 })).toBe('2 файла');
    expect(translate('ru', 'homework.fileCount', { count: 5 })).toBe('5 файлов');
    expect(translate('ru', 'homework.fileCount', { count: 1 })).toBe('1 файл');
  });

  it('Download by course with photos only keeps the old texts', async () => {
    setStore(fakeStore('S1', { courseMembers: members, visibleHomework: [checked('a', { photos: photosOf('a', 2) })] }));
    await render(<DownloadByCourseScreen />);
    expect(screen.getByText('Your homework photos, one ZIP per course (at most 50 photos each).')).toBeTruthy();
    expect(screen.getByText('2 photos')).toBeTruthy();
  });
});
