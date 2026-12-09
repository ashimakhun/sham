// ARU-269: Scan a document on Add homework. The system scanner and expo-print are mocked; expo-image-manipulator is
// the jest.setup.js stand-in (each page comes back as a small base64 JPEG).
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as ImagePicker from 'expo-image-picker';
import { printToFileAsync } from 'expo-print';
import { Platform } from 'react-native';
import DocumentScanner from 'react-native-document-scanner-plugin';

import NewHomeworkScreen from '@/app/homework/new';
import { translate } from '@/i18n';
import { PDF_RULE } from '@/lib/files';
import { SCAN_FAILED, SCAN_MAX_PAGES, SCAN_PAGE_LIMIT, scanHtml } from '@/lib/scanDocument';
import type { HomeworkAssignment } from '@/lib/types';

import { fakeStore, member } from './helpers/fakeStore';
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
jest.mock('expo-print', () => ({ printToFileAsync: jest.fn() }));
jest.mock('react-native-document-scanner-plugin', () => ({ __esModule: true, default: { scanDocument: jest.fn() } }));

const scan = DocumentScanner.scanDocument as jest.Mock;
const print = printToFileAsync as jest.Mock;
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

function openForm(over: Record<string, unknown> = {}) {
  params.assignmentId = 'a1';
  const store = fakeStore('S1', { courseMembers: [member('A', 'S1')], assignments: [assignment], ...over });
  setStore(store);
  return store;
}
const pages = (n: number) => Array.from({ length: n }, (_, i) => `file:///page${i + 1}.jpg`);
/** A PDF of about `bytes` bytes, as printToFileAsync returns it with base64. */
const pdfOf = (bytes: number) => ({ uri: 'file:///cache/print.pdf', numberOfPages: 1, base64: 'A'.repeat((bytes / 3) * 4) });

beforeEach(() => {
  jest.clearAllMocks();
  scan.mockReset();
  print.mockReset();
  print.mockResolvedValue(pdfOf(1.5 * MB));
});

describe('AC 1 / AC 10: the button', () => {
  it('shows Scan a document between Attach photos and Attach a PDF', async () => {
    openForm();
    await render(<NewHomeworkScreen />);
    const order = ['Attach photos', 'Scan a document', 'Attach a PDF'].map((n) =>
      screen.getAllByRole('button').indexOf(screen.getByRole('button', { name: n })),
    );
    expect(order[0]).toBeLessThan(order[1]);
    expect(order[1]).toBeLessThan(order[2]);
  });

  it('has a Russian label', () => {
    expect(translate('ru', 'homework.scanDocument')).toBe('Отсканировать документ');
  });

  it('is not shown on the web', async () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    try {
      openForm();
      await render(<NewHomeworkScreen />);
      expect(screen.queryByRole('button', { name: 'Scan a document' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Attach a PDF' })).toBeTruthy();
    } finally {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    }
  });
});

describe('AC 2–4: scanning attaches one PDF', () => {
  it('compresses every page in order, makes one A4 PDF and attaches it as scan.pdf', async () => {
    const addHomework = jest.fn(async () => {});
    openForm({ addHomework });
    scan.mockResolvedValueOnce({ status: 'success', scannedImages: pages(3) });
    await render(<NewHomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Scan a document' }));
    await waitFor(() => expect(screen.getByTestId('homework-pdf-attached')).toBeTruthy());
    expect(scan).toHaveBeenCalledWith(expect.objectContaining({ maxNumDocuments: SCAN_MAX_PAGES }));
    const manipulate = require('expo-image-manipulator').ImageManipulator.manipulate as jest.Mock;
    expect(manipulate.mock.calls.map((c) => c[0])).toEqual(pages(3));
    expect(print).toHaveBeenCalledTimes(1);
    const options = print.mock.calls[0][0];
    expect(options).toMatchObject({ width: 595, height: 842, base64: true });
    expect(options.html.match(/<img /g)).toHaveLength(3);
    expect(screen.getByText('scan.pdf · 1.5 MB')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change PDF' })).toBeTruthy();
    // AC 4: sent through the ARU-192 PDF path.
    await fireEvent.press(screen.getByRole('button', { name: 'Send to mentor' }));
    await waitFor(() => expect(addHomework).toHaveBeenCalledTimes(1));
    expect(addHomework.mock.calls[0]).toEqual([
      expect.objectContaining({
        photoUris: [],
        pdf: { uri: 'file:///cache/print.pdf', name: 'scan.pdf', size: 1.5 * MB, mimeType: 'application/pdf' },
      }),
    ]);
  });

  it('shows Preparing… and blocks every button while the PDF is made', async () => {
    openForm();
    let finish: (v: unknown) => void = () => {};
    print.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    scan.mockResolvedValueOnce({ status: 'success', scannedImages: pages(1) });
    await render(<NewHomeworkScreen />);
    // Not awaited: the press only ends once the PDF is made, which this test holds back.
    void fireEvent.press(screen.getByRole('button', { name: 'Scan a document' }));
    const preparing = await screen.findByRole('button', { name: 'Preparing…' });
    expect(preparing).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Attach photos' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Attach a PDF' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send to mentor' })).toBeDisabled();
    await act(async () => finish(pdfOf(MB)));
    await waitFor(() => expect(screen.getByTestId('homework-pdf-attached')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Scan a document' })).toBeEnabled();
  });

  it('puts the pages in the HTML in scan order, one page each', () => {
    const html = scanHtml(['AAA', 'BBB']);
    expect(html.indexOf('base64,AAA')).toBeLessThan(html.indexOf('base64,BBB'));
    expect(html).toContain('margin: 0');
  });
});

describe('AC 5: photos or one PDF', () => {
  it('is disabled while photos are attached', async () => {
    openForm();
    (ImagePicker.launchImageLibraryAsync as jest.Mock).mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///p1.jpg', width: 10, height: 10 }],
    });
    await render(<NewHomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Attach photos' }));
    await waitFor(() => expect(screen.getAllByTestId('homework-photo-preview')).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Scan a document' })).toBeDisabled();
    expect(screen.getByText('Remove the photos to attach a PDF instead.')).toBeTruthy();
  });

  it('a new scan replaces the attached PDF', async () => {
    openForm();
    scan.mockResolvedValue({ status: 'success', scannedImages: pages(1) });
    print.mockResolvedValueOnce(pdfOf(2 * MB)).mockResolvedValueOnce(pdfOf(3 * MB));
    await render(<NewHomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Scan a document' }));
    await waitFor(() => expect(screen.getByText('scan.pdf · 2.0 MB')).toBeTruthy());
    await fireEvent.press(screen.getByRole('button', { name: 'Scan a document' }));
    await waitFor(() => expect(screen.getByText('scan.pdf · 3.0 MB')).toBeTruthy());
    expect(screen.getAllByTestId('homework-pdf-attached')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Attach photos' })).toBeDisabled();
  });
});

describe('AC 6–9: nothing attached', () => {
  async function scanThenRescan(second: () => void) {
    openForm();
    scan.mockResolvedValueOnce({ status: 'success', scannedImages: pages(1) });
    await render(<NewHomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Scan a document' }));
    await waitFor(() => expect(screen.getByText('scan.pdf · 1.5 MB')).toBeTruthy());
    second();
    await fireEvent.press(screen.getByRole('button', { name: 'Scan a document' }));
  }

  it('AC 6: closing the scanner keeps the attached PDF and shows no error', async () => {
    await scanThenRescan(() => scan.mockResolvedValueOnce({ status: 'cancel' }));
    await waitFor(() => expect(scan).toHaveBeenCalledTimes(2));
    expect(screen.getByText('scan.pdf · 1.5 MB')).toBeTruthy();
    expect(screen.queryByText(SCAN_FAILED)).toBeNull();
  });

  it('AC 7: more than 20 pages attaches nothing; 20 pages are fine', async () => {
    openForm();
    scan.mockResolvedValueOnce({ status: 'success', scannedImages: pages(21) });
    scan.mockResolvedValueOnce({ status: 'success', scannedImages: pages(20) });
    await render(<NewHomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Scan a document' }));
    await waitFor(() => expect(screen.getByText(SCAN_PAGE_LIMIT)).toBeTruthy());
    expect(screen.queryByTestId('homework-pdf-attached')).toBeNull();
    expect(print).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Scan a document' }));
    await waitFor(() => expect(screen.getByTestId('homework-pdf-attached')).toBeTruthy());
    expect(screen.queryByText(SCAN_PAGE_LIMIT)).toBeNull();
  });

  it('AC 8: a PDF over 25 MB attaches nothing and shows the PDF rule', async () => {
    openForm();
    scan.mockResolvedValueOnce({ status: 'success', scannedImages: pages(2) });
    print.mockResolvedValueOnce(pdfOf(25 * MB + 3));
    await render(<NewHomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Scan a document' }));
    await waitFor(() => expect(screen.getByText(PDF_RULE)).toBeTruthy());
    expect(screen.queryByTestId('homework-pdf-attached')).toBeNull();
  });

  it.each([
    ['the scanner throws (camera access denied)', () => scan.mockRejectedValueOnce(new Error('denied'))],
    [
      'the PDF cannot be made',
      () => {
        scan.mockResolvedValueOnce({ status: 'success', scannedImages: pages(1) });
        print.mockRejectedValueOnce(new Error('print failed'));
      },
    ],
  ])('AC 9: %s keeps the attached PDF and shows the scan error', async (_, fail) => {
    await scanThenRescan(fail);
    await waitFor(() => expect(screen.getByText(SCAN_FAILED)).toBeTruthy());
    expect(screen.getByText('scan.pdf · 1.5 MB')).toBeTruthy();
  });

  it('AC 9: the errors are translated', () => {
    expect(translate('ru', 'homework.scanFailed')).toContain('Не удалось отсканировать документ');
    expect(translate('ru', 'homework.scanPageLimit')).toBe('Можно отсканировать не больше 20 страниц.');
    expect(translate('en', 'homework.scanFailed')).toBe(SCAN_FAILED);
    expect(translate('en', 'homework.scanPageLimit')).toBe(SCAN_PAGE_LIMIT);
  });
});
