import Papa from 'papaparse';
import { dataUrlToUint8Array, uint8ArrayToDataUrl } from '../utils/pdfProcessor';

export const DEFAULT_CERT_DRIVE_FOLDER_URL =
  'https://drive.google.com/drive/folders/1BRGJPISK-HrCaWlHOeEDNNQwdVMKEjrD?usp=sharing';

export interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface SheetTabInfo {
  sheetId: number;
  title: string;
}

export interface SheetCertificateRow {
  rowIndex: number;
  timestamp: string;
  issueDate: string;
  studentName: string;
  studentEmail: string;
  college: string;
  initiativeName: string;
  certificateStatus: string;
  certificateLink: string;
  emailStatus: string;
  rawRecord: Record<string, string>;
}

export function extractDriveFolderId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch) return folderMatch[1];
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch) return idParamMatch[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed;
  return null;
}

export function extractDriveFileId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;
  const fileMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (fileMatch) return fileMatch[1];
  const docMatch = trimmed.match(/\/(?:document|presentation|spreadsheets)\/d\/([a-zA-Z0-9_-]+)/);
  if (docMatch) return docMatch[1];
  const openMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (openMatch) return openMatch[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed;
  return null;
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;
  const sheetMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (sheetMatch) return sheetMatch[1];
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch) return idParamMatch[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed;
  return null;
}

async function parseGoogleApiError(res: Response, context: string): Promise<Error> {
  let msg = `${context} failed (HTTP ${res.status})`;
  try {
    const data = await res.json();
    if (data?.error?.message) {
      msg = `${context}: ${data.error.message}`;
    }
  } catch {
    // ignore JSON parse failure
  }
  return new Error(msg);
}

export async function listSpreadsheetsInDrive(accessToken: string): Promise<DriveItem[]> {
  const query = encodeURIComponent(
    "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false"
  );
  const url = `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name,mimeType,modifiedTime,webViewLink)&orderBy=modifiedTime desc&pageSize=50&supportsAllDrives=true&includeItemsFromAllDrives=true`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) {
    throw await parseGoogleApiError(res, 'List Google Sheets');
  }
  const data = await res.json();
  return (data.files || []) as DriveItem[];
}

export async function listDriveFolderFiles(
  folderUrlOrId: string,
  accessToken: string
): Promise<DriveItem[]> {
  const folderId = extractDriveFolderId(folderUrlOrId);
  if (!folderId) {
    throw new Error('Invalid Google Drive folder link or Folder ID.');
  }

  const query = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
  const url = `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name,mimeType,size,modifiedTime,webViewLink)&orderBy=modifiedTime desc&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) {
    throw await parseGoogleApiError(res, 'Load Google Drive Folder');
  }
  const data = await res.json();
  return (data.files || []) as DriveItem[];
}

export async function downloadDriveFileAsDataUrl(
  fileUrlOrId: string,
  accessToken: string
): Promise<{
  fileId: string;
  fileName: string;
  mimeType: string;
  fileType: 'pdf' | 'image';
  dataUrl: string;
  bytes: Uint8Array;
  sizeKb: number;
}> {
  const fileId = extractDriveFileId(fileUrlOrId);
  if (!fileId) {
    throw new Error('Could not find a valid Google Drive File ID in that link.');
  }

  const metaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId
  )}?fields=id,name,mimeType,size&supportsAllDrives=true`;
  const metaRes = await fetch(metaUrl, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!metaRes.ok) {
    throw await parseGoogleApiError(metaRes, 'Read Google Drive File Info');
  }
  const meta = (await metaRes.json()) as {
    id: string;
    name?: string;
    mimeType?: string;
    size?: string;
  };

  let fileName = meta.name || `certificate-${fileId}.pdf`;
  let mimeType = meta.mimeType || 'application/pdf';
  let downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    fileId
  )}?alt=media&supportsAllDrives=true`;

  if (
    mimeType === 'application/vnd.google-apps.document' ||
    mimeType === 'application/vnd.google-apps.presentation' ||
    mimeType === 'application/vnd.google-apps.drawing'
  ) {
    downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}/export?mimeType=application/pdf`;
    mimeType = 'application/pdf';
    if (!fileName.toLowerCase().endsWith('.pdf')) {
      fileName = `${fileName}.pdf`;
    }
  } else if (mimeType === 'application/vnd.google-apps.spreadsheet') {
    throw new Error('That link points to a Google Sheet rather than a PDF or Image certificate.');
  } else if (mimeType === 'application/vnd.google-apps.folder') {
    throw new Error('That link points to a Google Drive Folder rather than a certificate file.');
  }

  const mediaRes = await fetch(downloadUrl, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!mediaRes.ok) {
    throw await parseGoogleApiError(mediaRes, 'Download Google Drive File');
  }

  const arrayBuffer = await mediaRes.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);

  const headerType = mediaRes.headers.get('content-type');
  if (headerType && !mimeType) {
    mimeType = headerType.split(';')[0].trim();
  }

  const isImage =
    mimeType.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(fileName);
  const resolvedMime = isImage
    ? mimeType.startsWith('image/')
      ? mimeType
      : 'image/jpeg'
    : 'application/pdf';

  const dataUrl = uint8ArrayToDataUrl(bytes, resolvedMime);
  return {
    fileId,
    fileName,
    mimeType: resolvedMime,
    fileType: isImage ? 'image' : 'pdf',
    dataUrl,
    bytes: dataUrlToUint8Array(dataUrl),
    sizeKb: Math.max(1, Math.round(bytes.byteLength / 1024))
  };
}

export async function fetchSpreadsheetMetaAndTabs(
  sheetUrlOrId: string,
  accessToken: string
): Promise<{ spreadsheetId: string; title: string; tabs: SheetTabInfo[] }> {
  const spreadsheetId = extractSpreadsheetId(sheetUrlOrId);
  if (!spreadsheetId) {
    throw new Error('Invalid Google Sheet URL or Spreadsheet ID.');
  }

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=properties.title,sheets.properties(sheetId,title)`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) {
    throw await parseGoogleApiError(res, 'Load Google Sheet Metadata');
  }
  const data = await res.json();

  const tabs: SheetTabInfo[] = (data.sheets || []).map((s: any) => ({
    sheetId: Number(s?.properties?.sheetId ?? 0),
    title: String(s?.properties?.title || 'Sheet1')
  }));

  return {
    spreadsheetId,
    title: String(data?.properties?.title || 'Untitled Spreadsheet'),
    tabs
  };
}

export function parseTimestampToIsoDate(raw: string): string {
  const fallback = new Date().toISOString().split('T')[0];
  const val = (raw || '').trim();
  if (!val) return fallback;

  if (/^\d{4}-\d{2}-\d{2}/.test(val)) {
    return val.slice(0, 10);
  }

  // Handle MM/DD/YYYY HH:mm:ss (Google Forms default timestamp format)
  const slashMatch = val.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slashMatch) {
    let first = parseInt(slashMatch[1], 10);
    let second = parseInt(slashMatch[2], 10);
    const year = parseInt(slashMatch[3], 10);
    // If first > 12, treat as DD/MM/YYYY
    if (first > 12 && second <= 12) {
      const tmp = first;
      first = second;
      second = tmp;
    }
    const mm = String(Math.min(12, Math.max(1, first))).padStart(2, '0');
    const dd = String(Math.min(31, Math.max(1, second))).padStart(2, '0');
    return `${year}-${mm}-${dd}`;
  }

  const parsed = new Date(val);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().split('T')[0];
  }
  return fallback;
}

function normalizeHeaderKey(header: string, colIndex: number): string {
  const clean = (header || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!clean && colIndex === 0) return 'timestamp';
  if (clean.includes('timestamp') || clean === 'date' || clean === 'time') return 'timestamp';
  if (clean === 'name' || clean.includes('studentname') || clean.includes('fullname')) return 'name';
  if (clean.includes('email') && !clean.includes('status')) return 'email';
  if (
    clean.includes('universty') ||
    clean.includes('university') ||
    clean.includes('college') ||
    clean.includes('institution')
  ) {
    return 'college';
  }
  if (clean === 'event' || clean.includes('eventname') || clean.includes('initiative') || clean.includes('program')) {
    return 'event';
  }
  if (clean.includes('certificatestatus') || clean === 'status') return 'certificateStatus';
  if (clean.includes('certificatelink') || clean.includes('drivelink') || clean.includes('link') || clean.includes('url')) {
    return 'certificateLink';
  }
  if (clean.includes('emailstatus')) return 'emailStatus';
  return clean || `col_${colIndex}`;
}

function rowsMatrixToCertificateRows(matrix: string[][]): SheetCertificateRow[] {
  if (!matrix || matrix.length < 2) return [];
  const rawHeaders = matrix[0].map(h => String(h ?? '').trim());
  const normalizedKeys = rawHeaders.map((h, idx) => normalizeHeaderKey(h, idx));

  const results: SheetCertificateRow[] = [];

  for (let r = 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const hasAnyValue = row.some(cell => String(cell ?? '').trim() !== '');
    if (!hasAnyValue) continue;

    const mapped: Record<string, string> = {};
    const rawRecord: Record<string, string> = {};

    for (let c = 0; c < Math.max(normalizedKeys.length, row.length); c++) {
      const val = String(row[c] ?? '').trim();
      const key = normalizedKeys[c] || `col_${c}`;
      const label = rawHeaders[c] || (c === 0 ? 'Timestamp' : `Column ${c + 1}`);
      if (!mapped[key]) mapped[key] = val;
      rawRecord[label] = val;
    }

    const timestamp = mapped.timestamp || '';
    const studentName = mapped.name || '';
    const studentEmail = mapped.email || '';
    const college = mapped.college || '';
    const initiativeName = mapped.event || '';
    const certificateStatus = mapped.certificateStatus || '';
    const certificateLink = mapped.certificateLink || '';
    const emailStatus = mapped.emailStatus || '';

    if (!studentName && !studentEmail && !certificateLink) continue;

    results.push({
      rowIndex: r + 1,
      timestamp,
      issueDate: parseTimestampToIsoDate(timestamp),
      studentName,
      studentEmail,
      college,
      initiativeName,
      certificateStatus,
      certificateLink,
      emailStatus,
      rawRecord
    });
  }

  return results;
}

export async function fetchSheetCertificateRows(
  sheetUrlOrId: string,
  sheetTabTitle: string,
  accessToken: string
): Promise<SheetCertificateRow[]> {
  const spreadsheetId = extractSpreadsheetId(sheetUrlOrId);
  if (!spreadsheetId) {
    throw new Error('Invalid Google Sheet URL or Spreadsheet ID.');
  }

  const escapedTab = `'${sheetTabTitle.replace(/'/g, "''")}'!A1:Z1000`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(escapedTab)}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) {
    throw await parseGoogleApiError(res, 'Sync Google Sheet Rows');
  }
  const data = await res.json();
  const values: string[][] = Array.isArray(data.values) ? data.values : [];
  return rowsMatrixToCertificateRows(values);
}

export function parseCsvCertificateRows(csvText: string): SheetCertificateRow[] {
  const parsed = Papa.parse<string[]>(csvText, {
    skipEmptyLines: true
  });
  const matrix = (parsed.data || []) as string[][];
  return rowsMatrixToCertificateRows(matrix);
}
