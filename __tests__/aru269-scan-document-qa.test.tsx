// QA ARU-269: gaps in aru269-scan-document.test.tsx.
//   * AC 1 / AC 7 / AC 9: the button and both errors on the screen in Russian;
//   * AC 6: a scan that returns no pages attaches nothing and shows no error;
//   * AC 9: a page that can't be compressed fails the whole scan (nothing attached);
//   * AC 10: on the web the native scanner module is never loaded;
//   * edge case: leaving the screen while the PDF is made doesn't crash or attach anything.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { printToFileAsync } from 'expo-print';
import { Platform } from 'react-native';
import DocumentScanner from 'react-native-document-scanner-plugin';

import NewHomeworkScreen from '@/app/homework/new';
import { LanguageProvider } from '@/i18n/LanguageProvider';
import { SCAN_FAILED, scanToPdf } from '@/lib/scanDocument';
import type { HomeworkAssignment, User } from '@/lib/types';

import { fakeStore, member, users } from './helpers/fakeStore';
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
const assignment: HomeworkAssignment = {
  id: 'a1',
  courseId: 'A',
  meetingId: 'C1',
  title: 'Fractions',
  description: '',
  createdById: 'M',
  createdAt: '2026-10-20T10:00:00.000Z',
};

function openForm(language?: 'en' | 'ru') {
  params.assignmentId = 'a1';
  const me: User = { ...users.S1, language };
  setStore(fakeStore('S1', { currentUser: me, courseMembers: [member('A', 'S1')], assignments: [assignment] } as never));
}
const renderRu = () =>
  render(
    <LanguageProvider>
      <NewHomeworkScreen />
    </LanguageProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  scan.mockReset();
  print.mockReset();
  print.mockResolvedValue({ uri: 'file:///cache/print.pdf', numberOfPages: 1, base64: 'AAAA' });
});

describe('QA: Russian', () => {
  it('AC 1: the button reads «Отсканировать документ»', async () => {
    openForm('ru');
    await renderRu();
    expect(screen.getByRole('button', { name: 'Отсканировать документ' })).toBeTruthy();
  });

  it('AC 7: more than 20 pages shows the Russian limit', async () => {
    openForm('ru');
    scan.mockResolvedValueOnce({ status: 'success', scannedImages: Array.from({ length: 21 }, (_, i) => `p${i}`) });
    await renderRu();
    await fireEvent.press(screen.getByRole('button', { name: 'Отсканировать документ' }));
    await waitFor(() => expect(screen.getByText('Можно отсканировать не больше 20 страниц.')).toBeTruthy());
  });

  it('AC 9: a failed scan shows the Russian error', async () => {
    openForm('ru');
    scan.mockRejectedValueOnce(new Error('Camera access denied'));
    await renderRu();
    await fireEvent.press(screen.getByRole('button', { name: 'Отсканировать документ' }));
    await waitFor(() =>
      expect(
        screen.getByText(
          'Не удалось отсканировать документ. Разрешите доступ к камере в Настройках или прикрепите фото или PDF.',
        ),
      ).toBeTruthy(),
    );
  });
});

describe('QA: nothing attached', () => {
  it('AC 6: a scan that returns no pages attaches nothing and shows no error', async () => {
    openForm();
    scan.mockResolvedValueOnce({ status: 'success', scannedImages: [] });
    await render(<NewHomeworkScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Scan a document' }));
    await waitFor(() => expect(scan).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('homework-pdf-attached')).toBeNull();
    expect(screen.queryByText(SCAN_FAILED)).toBeNull();
    expect(print).not.toHaveBeenCalled();
  });

  it('AC 9: a page that cannot be compressed fails the scan and makes no PDF', async () => {
    require('expo-image-manipulator').__setImage('file:///bad.jpg', { fail: 'save' });
    scan.mockResolvedValueOnce({ status: 'success', scannedImages: ['file:///ok.jpg', 'file:///bad.jpg'] });
    await expect(scanToPdf()).rejects.toThrow(SCAN_FAILED);
    expect(print).not.toHaveBeenCalled();
  });
});

describe('QA AC 10: web', () => {
  it('never loads the native scanner module', async () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    try {
      openForm();
      await render(<NewHomeworkScreen />);
      expect(screen.queryByRole('button', { name: 'Scan a document' })).toBeNull();
      expect(scan).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    }
  });
});

describe('QA edge case: leaving while the PDF is made', () => {
  it('unmounting during Preparing… does not crash', async () => {
    openForm();
    let finish: (v: unknown) => void = () => {};
    print.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    scan.mockResolvedValueOnce({ status: 'success', scannedImages: ['file:///p1.jpg'] });
    const view = await render(<NewHomeworkScreen />);
    void fireEvent.press(screen.getByRole('button', { name: 'Scan a document' }));
    await screen.findByRole('button', { name: 'Preparing…' });
    await view.unmount();
    await act(async () => finish({ uri: 'file:///cache/print.pdf', base64: 'AAAA' }));
  });
});
