// ARU-269: scan paper pages with the phone's own document scanner (VisionKit on iOS, ML Kit on Android) and turn them
// into one PDF, which Add homework then attaches exactly like a picked PDF (ARU-192).
import { printToFileAsync } from 'expo-print';
import { Platform } from 'react-native';
import type { ResponseType } from 'react-native-document-scanner-plugin';

import { base64Bytes, preparePhoto } from './compressPhoto';
import { PDF_MAX_BYTES, PDF_RULE } from './files';
import type { PickedFile } from './types';

/** AC 7: the most pages one scan may have (Android's scanner stops here; iOS is checked after the scan). */
export const SCAN_MAX_PAGES = 20;
export const SCAN_FILE_NAME = 'scan.pdf';
export const SCAN_PAGE_LIMIT = 'You can scan up to 20 pages.';
export const SCAN_FAILED = "Couldn't scan the document. Allow camera access in Settings, or attach photos or a PDF instead.";

/** AC 10: there is no system document scanner on the web. */
export const canScan = () => Platform.OS === 'ios' || Platform.OS === 'android';

/** A4 at 72 points per inch: the size of each PDF page. */
const PAGE = { width: 595, height: 842 };

type Scanner = typeof import('react-native-document-scanner-plugin').default;

/** Loaded on first use: the native module throws when it is missing (web, or a build made before ARU-269). */
function scanner(): Scanner {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily, see above
  return require('react-native-document-scanner-plugin').default;
}

/** One PDF page per image, in order, each scaled to fit the page without margins. */
export function scanHtml(pagesBase64: string[]) {
  const pages = pagesBase64
    .map((b64) => `<div class="page"><img src="data:image/jpeg;base64,${b64}" /></div>`)
    .join('');
  return (
    '<!DOCTYPE html><html><head><meta charset="utf-8" /><style>' +
    '@page { size: A4; margin: 0; } html, body { margin: 0; padding: 0; }' +
    `.page { width: ${PAGE.width}px; height: ${PAGE.height}px; display: flex; align-items: center; ` +
    'justify-content: center; overflow: hidden; page-break-after: always; break-after: page; }' +
    '.page:last-child { page-break-after: auto; break-after: auto; }' +
    '.page img { max-width: 100%; max-height: 100%; object-fit: contain; }' +
    `</style></head><body>${pages}</body></html>`
  );
}

/**
 * Opens the scanner and returns the scanned pages as one PDF, or null when the scan was closed without saving
 * (AC 6). `onScanned` runs once the pages are back, before the PDF is made (the screen shows "Preparing…").
 * Throws SCAN_PAGE_LIMIT (AC 7), PDF_RULE (AC 8) or SCAN_FAILED (AC 9).
 */
export async function scanToPdf(onScanned?: () => void): Promise<PickedFile | null> {
  let images: string[];
  try {
    const result = await scanner().scanDocument({
      maxNumDocuments: SCAN_MAX_PAGES,
      croppedImageQuality: 100,
      // The enum's value; importing the enum itself would load the native module.
      responseType: 'imageFilePath' as ResponseType,
    });
    if (result.status === 'cancel') return null;
    images = result.scannedImages ?? [];
  } catch {
    throw new Error(SCAN_FAILED);
  }
  if (!images.length) return null;
  if (images.length > SCAN_MAX_PAGES) throw new Error(SCAN_PAGE_LIMIT);
  onScanned?.();

  let pdf: { uri: string; base64?: string };
  try {
    // AC 8: every page is resized and compressed as a homework photo (ARU-105), one at a time, in scan order.
    const pages: string[] = [];
    for (const uri of images) pages.push((await preparePhoto(uri)).base64);
    pdf = await printToFileAsync({
      html: scanHtml(pages),
      width: PAGE.width,
      height: PAGE.height,
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
      base64: true,
    });
  } catch {
    throw new Error(SCAN_FAILED);
  }
  const size = base64Bytes(pdf.base64 ?? '');
  if (!size) throw new Error(SCAN_FAILED);
  if (size > PDF_MAX_BYTES) throw new Error(PDF_RULE);
  return { uri: pdf.uri, name: SCAN_FILE_NAME, size, mimeType: 'application/pdf' };
}
