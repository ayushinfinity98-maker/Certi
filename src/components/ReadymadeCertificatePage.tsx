import React, { useState, useEffect, useRef } from 'react';
import {
  Upload,
  FileText,
  Image as ImageIcon,
  Send,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  ExternalLink,
  RefreshCw,
  Award,
  Link2,
  Eye,
  Trash2,
  Download,
  Linkedin,
  UserCheck,
  Edit,
  Search,
  FolderOpen,
  FileSpreadsheet,
  Maximize2,
  X,
  Cloud,
  Layers,
  ChevronRight
} from 'lucide-react';
import { Certificate, Student } from '../types';
import { EditCertificateModal } from './EditCertificateModal';
import {
  issueReadymadeCertificate,
  subscribeToCertificates,
  subscribeToCertificatesForCA
} from '../services/dataService';
import { downloadCertificatePdf } from '../utils/certificatePdf';
import { useAuth } from '../context/AuthContext';
import {
  MAIN_ADMIN_EMAIL,
  WorkspaceRedirectStartedError,
  authorizeGoogleWorkspacePopup,
  authorizeGoogleWorkspaceRedirect,
  getWorkspaceAuthToken,
  isInAppBrowser,
  isInsideIframe,
  isMobileBrowser,
  isPrivilegedAdminEmail
} from '../services/googleWorkspaceAuth';
import { DEFAULT_ISSUING_ORGANIZATION_URL, parseIssuingOrganization } from '../utils/linkedinOrg';
import {
  PdfPagePreview,
  convertPdfPageToJpg,
  dataUrlToUint8Array,
  extractSinglePdfPage,
  renderPdfPagePreviews,
  uint8ArrayToDataUrl
} from '../utils/pdfProcessor';
import {
  DEFAULT_CERT_DRIVE_FOLDER_URL,
  DriveItem,
  SheetCertificateRow,
  SheetTabInfo,
  downloadDriveFileAsDataUrl,
  fetchSheetCertificateRows,
  fetchSpreadsheetMetaAndTabs,
  listDriveFolderFiles,
  listSpreadsheetsInDrive,
  parseCsvCertificateRows
} from '../services/googleDriveSheetsService';

interface ReadymadeCertificatePageProps {
  actorUid: string;
  actorEmail: string;
  actorName: string;
  actorRole: 'admin' | 'ca';
  caUid: string;
  caId: string;
  caName: string;
  students?: Student[];
  canSendEmails?: boolean;
  canIssueCertificates?: boolean;
}

interface SourcePdfState {
  fileName: string;
  bytes: Uint8Array;
  pageCount: number;
  previews: PdfPagePreview[];
  originLabel: string;
}

function generateCertCode(caId: string): string {
  const cleanCa = (caId || 'RM').replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || 'RM';
  const rand = Math.random().toString(36).substring(2, 7).toUpperCase();
  return `GSAP-2026-${cleanCa}-${rand}`;
}

function stripExtension(name: string): string {
  return name.replace(/\.[^/.]+$/, '') || 'certificate';
}

async function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read uploaded file.'));
    reader.readAsDataURL(file);
  });
}

async function optimizeImageIfNeeded(
  dataUrl: string,
  mimeType: string
): Promise<{ dataUrl: string; mimeType: string }> {
  if (dataUrl.length <= 750_000) {
    return { dataUrl, mimeType };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 2000;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ dataUrl, mimeType });
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const compressed = canvas.toDataURL('image/jpeg', 0.88);
      resolve({
        dataUrl: compressed.length < dataUrl.length ? compressed : dataUrl,
        mimeType: compressed.length < dataUrl.length ? 'image/jpeg' : mimeType
      });
    };
    img.onerror = () => resolve({ dataUrl, mimeType });
    img.src = dataUrl;
  });
}

export const ReadymadeCertificatePage: React.FC<ReadymadeCertificatePageProps> = ({
  actorUid,
  actorEmail,
  actorName,
  actorRole,
  caUid,
  caId,
  caName,
  students = [],
  canSendEmails = true,
  canIssueCertificates = true
}) => {
  const {
    isAdminGmailConnected,
    workspaceAuthorizedEmail,
    connectAdminGmail,
    connectAdminGmailRedirect
  } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const hasAutoLoadedAfterRedirectRef = useRef(false);

  // Form states
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [studentName, setStudentName] = useState('');
  const [studentEmail, setStudentEmail] = useState('');
  const [initiativeName, setInitiativeName] = useState('');
  const [college, setCollege] = useState('');
  const [semester, setSemester] = useState('N/A');
  const [participationDate, setParticipationDate] = useState(
    new Date().toISOString().split('T')[0]
  );
  const [issuingOrganization, setIssuingOrganization] = useState(DEFAULT_ISSUING_ORGANIZATION_URL);
  const [issuerName, setIssuerName] = useState(caName || actorName || 'Program Administrator');
  const [certificateId, setCertificateId] = useState(() => generateCertCode(caId));
  const [sendEmailNow, setSendEmailNow] = useState(true);

  // Uploaded / Processed certificate state
  const [uploadedFile, setUploadedFile] = useState<{
    fileType: 'pdf' | 'image';
    fileMime: string;
    fileName: string;
    fileDataUrl: string;
    sizeKb: number;
  } | null>(null);

  // PDF multi-page & PDF/JPG conversion state
  const [sourcePdf, setSourcePdf] = useState<SourcePdfState | null>(null);
  const [selectedPdfPage, setSelectedPdfPage] = useState<number | 'all'>(1);
  const [outputFormat, setOutputFormat] = useState<'pdf' | 'jpg'>('pdf');
  const [isProcessingPdf, setIsProcessingPdf] = useState(false);
  const [pdfPreviewViewMode, setPdfPreviewViewMode] = useState<'visual' | 'native'>('visual');
  const [isFullPreviewOpen, setIsFullPreviewOpen] = useState(false);

  // Google Sheets & Drive Sync state
  const [syncActiveTab, setSyncActiveTab] = useState<'sheets' | 'drive'>('sheets');
  const [isConnectingWorkspace, setIsConnectingWorkspace] = useState(false);
  const [workspaceFeedback, setWorkspaceFeedback] = useState<string | null>(null);

  // Google Drive folder browser state
  const [driveFolderUrl, setDriveFolderUrl] = useState(DEFAULT_CERT_DRIVE_FOLDER_URL);
  const [driveFolderFiles, setDriveFolderFiles] = useState<DriveItem[]>([]);
  const [isLoadingDriveFolder, setIsLoadingDriveFolder] = useState(false);
  const [directDriveFileLink, setDirectDriveFileLink] = useState('');
  const [isImportingDriveFile, setIsImportingDriveFile] = useState(false);

  // Google Sheets sync state
  const [availableSpreadsheets, setAvailableSpreadsheets] = useState<DriveItem[]>([]);
  const [isLoadingSpreadsheets, setIsLoadingSpreadsheets] = useState(false);
  const [sheetUrlInput, setSheetUrlInput] = useState('');
  const [sheetTitle, setSheetTitle] = useState('');
  const [sheetTabs, setSheetTabs] = useState<SheetTabInfo[]>([]);
  const [selectedSheetTab, setSelectedSheetTab] = useState('');
  const [sheetRows, setSheetRows] = useState<SheetCertificateRow[]>([]);
  const [sheetSearch, setSheetSearch] = useState('');
  const [activeSheetRowIndex, setActiveSheetRowIndex] = useState<number | null>(null);
  const [isSyncingSheet, setIsSyncingSheet] = useState(false);

  // Submission & History state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [issuedResult, setIssuedResult] = useState<{
    certificate: Certificate;
    emailResult?: { success: boolean; queued?: boolean; error?: string };
    storedInCloudFile: boolean;
  } | null>(null);

  const [readymadeHistory, setReadymadeHistory] = useState<Certificate[]>([]);
  const [historySearch, setHistorySearch] = useState('');
  const [historyTypeFilter, setHistoryTypeFilter] = useState<'all' | 'pdf' | 'image'>('all');
  const [previewCert, setPreviewCert] = useState<Certificate | null>(null);
  const [editingCert, setEditingCert] = useState<Certificate | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    const unsub =
      actorRole === 'admin'
        ? subscribeToCertificates((all) => {
            setReadymadeHistory(
              all
                .filter(c => c.isReadymade)
                .sort((a, b) => new Date(b.issuedAt || 0).getTime() - new Date(a.issuedAt || 0).getTime())
            );
          })
        : subscribeToCertificatesForCA(caUid, (certs) => {
            setReadymadeHistory(
              certs
                .filter(c => c.isReadymade)
                .sort((a, b) => new Date(b.issuedAt || 0).getTime() - new Date(a.issuedAt || 0).getTime())
            );
          });

    return () => unsub();
  }, [actorRole, caUid]);

  const origin =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'https://google-student-ambassador-2026.web.app';
  const cleanCertId = certificateId.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const liveVerificationUrl = cleanCertId ? `${origin}/verify/${cleanCertId}` : '';

  const copyText = async (key: string, val: string) => {
    if (!val) return;
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(val);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = val;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        ok = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(prev => (prev === key ? null : prev)), 2200);
    }
  };

  /**
   * Ensures a live Google Workspace OAuth token with Drive + Sheets + Gmail scopes.
   */
  const ensureWorkspaceToken = async (): Promise<string> => {
    const existing = getWorkspaceAuthToken();
    if (existing) return existing;

    setIsConnectingWorkspace(true);
    try {
      const authRes =
        actorRole === 'admin'
          ? await connectAdminGmail('readymade')
          : await authorizeGoogleWorkspacePopup(actorEmail || undefined, {
              allowRedirectFallback: true,
              returnTab: 'readymade'
            });
      setWorkspaceFeedback(`Connected Google Workspace (${authRes.email})`);
      return authRes.accessToken;
    } finally {
      setIsConnectingWorkspace(false);
    }
  };

  const handleConnectWorkspaceClick = async () => {
    setErrorMsg(null);
    setWorkspaceFeedback(null);
    try {
      const token = await ensureWorkspaceToken();
      // Auto-load user's spreadsheets and default Drive folder for fast workflow
      setIsLoadingSpreadsheets(true);
      setIsLoadingDriveFolder(true);
      const [sheetsRes, folderRes] = await Promise.allSettled([
        listSpreadsheetsInDrive(token),
        listDriveFolderFiles(driveFolderUrl, token)
      ]);
      if (sheetsRes.status === 'fulfilled') {
        setAvailableSpreadsheets(sheetsRes.value);
      }
      if (folderRes.status === 'fulfilled') {
        setDriveFolderFiles(folderRes.value);
      }
    } catch (err: any) {
      if (err instanceof WorkspaceRedirectStartedError || err?.name === 'WorkspaceRedirectStartedError') {
        setWorkspaceFeedback('Redirecting to Google for mobile authentication...');
        return;
      }
      setErrorMsg(err?.message || 'Google Workspace authorization was cancelled or failed.');
    } finally {
      setIsLoadingSpreadsheets(false);
      setIsLoadingDriveFolder(false);
    }
  };

  const handleConnectWorkspaceRedirect = async () => {
    setErrorMsg(null);
    setWorkspaceFeedback(null);
    setIsConnectingWorkspace(true);
    try {
      if (actorRole === 'admin') {
        await connectAdminGmailRedirect('readymade');
      } else {
        await authorizeGoogleWorkspaceRedirect(actorEmail || undefined, 'readymade');
      }
    } catch (err: any) {
      if (err instanceof WorkspaceRedirectStartedError || err?.name === 'WorkspaceRedirectStartedError') {
        return;
      }
      setErrorMsg(err?.message || 'Could not start mobile Google redirect.');
      setIsConnectingWorkspace(false);
    }
  };

  // Auto-load Sheets & Drive folder when returning from mobile OAuth redirect with a live token
  useEffect(() => {
    const token = getWorkspaceAuthToken();
    if (!token || hasAutoLoadedAfterRedirectRef.current) return;
    if (availableSpreadsheets.length > 0 || driveFolderFiles.length > 0) return;

    hasAutoLoadedAfterRedirectRef.current = true;
    setIsLoadingSpreadsheets(true);
    setIsLoadingDriveFolder(true);
    Promise.allSettled([
      listSpreadsheetsInDrive(token),
      listDriveFolderFiles(driveFolderUrl, token)
    ])
      .then(([sheetsRes, folderRes]) => {
        const sheetsCount = sheetsRes.status === 'fulfilled' ? sheetsRes.value.length : 0;
        const folderCount = folderRes.status === 'fulfilled' ? folderRes.value.length : 0;
        if (sheetsRes.status === 'fulfilled') {
          setAvailableSpreadsheets(sheetsRes.value);
        }
        if (folderRes.status === 'fulfilled') {
          setDriveFolderFiles(folderRes.value);
        }
        setWorkspaceFeedback(
          `Connected Google Workspace (${workspaceAuthorizedEmail || 'Active'}) • Loaded ${sheetsCount} Sheet(s) & ${folderCount} Drive item(s).`
        );
      })
      .finally(() => {
        setIsLoadingSpreadsheets(false);
        setIsLoadingDriveFolder(false);
      });
  }, [workspaceAuthorizedEmail, isAdminGmailConnected]);

  /**
   * Generates the exact deliverable (single-page PDF, full PDF, or high-res JPG)
   * from the loaded PDF bytes + chosen page & output format.
   */
  const applyPdfSelection = async (
    pdfState: SourcePdfState,
    pageChoice: number | 'all',
    format: 'pdf' | 'jpg'
  ) => {
    const effectivePage =
      format === 'jpg' && pageChoice === 'all' ? 1 : pageChoice;

    setSelectedPdfPage(effectivePage);
    setOutputFormat(format);
    setIsProcessingPdf(true);
    setErrorMsg(null);

    try {
      const baseName = stripExtension(pdfState.fileName);

      if (format === 'jpg') {
        const numericPage = typeof effectivePage === 'number' ? effectivePage : 1;
        const jpg = await convertPdfPageToJpg(pdfState.bytes, numericPage);
        setUploadedFile({
          fileType: 'image',
          fileMime: jpg.mimeType,
          fileName: `${baseName}_page${numericPage}.jpg`,
          fileDataUrl: jpg.dataUrl,
          sizeKb: jpg.sizeKb
        });
      } else if (effectivePage === 'all') {
        const fullDataUrl = uint8ArrayToDataUrl(pdfState.bytes, 'application/pdf');
        setUploadedFile({
          fileType: 'pdf',
          fileMime: 'application/pdf',
          fileName: pdfState.fileName.toLowerCase().endsWith('.pdf')
            ? pdfState.fileName
            : `${baseName}.pdf`,
          fileDataUrl: fullDataUrl,
          sizeKb: Math.max(1, Math.round(pdfState.bytes.byteLength / 1024))
        });
      } else {
        const singlePdf = await extractSinglePdfPage(pdfState.bytes, effectivePage);
        setUploadedFile({
          fileType: 'pdf',
          fileMime: 'application/pdf',
          fileName: `${baseName}_page${effectivePage}.pdf`,
          fileDataUrl: singlePdf.dataUrl,
          sizeKb: singlePdf.sizeKb
        });
      }
    } catch (err: any) {
      console.error('PDF processing error:', err);
      setErrorMsg(err?.message || 'Could not process the selected PDF page or format.');
    } finally {
      setIsProcessingPdf(false);
    }
  };

  /**
   * Loads raw PDF bytes (either from local upload or Google Drive),
   * renders visual page thumbnails, and applies Page 1 / selected format immediately.
   */
  const ingestPdfBytes = async (
    bytes: Uint8Array,
    fileName: string,
    originLabel: string
  ) => {
    setIsProcessingPdf(true);
    setErrorMsg(null);
    try {
      const { pageCount, previews } = await renderPdfPagePreviews(bytes, 15);
      const nextPdfState: SourcePdfState = {
        fileName,
        bytes,
        pageCount,
        previews,
        originLabel
      };
      setSourcePdf(nextPdfState);
      setPdfPreviewViewMode('visual');
      // Default to Page 1 in current outputFormat so Page 1 / Page 2 choice is immediate
      await applyPdfSelection(nextPdfState, 1, outputFormat);
    } catch (err: any) {
      console.error('PDF inspection error:', err);
      // Fallback: treat as single unparsed PDF if pdf.js fails on a non-standard stream
      const fallbackUrl = uint8ArrayToDataUrl(bytes, 'application/pdf');
      setSourcePdf(null);
      setUploadedFile({
        fileType: 'pdf',
        fileMime: 'application/pdf',
        fileName,
        fileDataUrl: fallbackUrl,
        sizeKb: Math.max(1, Math.round(bytes.byteLength / 1024))
      });
      setPdfPreviewViewMode('native');
    } finally {
      setIsProcessingPdf(false);
    }
  };

  const handleSelectExistingStudent = (id: string) => {
    setSelectedStudentId(id);
    if (!id) return;
    const found = students.find(s => s.id === id);
    if (found) {
      setStudentName(found.fullName);
      setStudentEmail(found.email);
      setInitiativeName(found.initiativeName);
      setCollege(found.college);
      setSemester(found.semester || 'N/A');
      if (found.participationDate) {
        setParticipationDate(found.participationDate);
      }
    }
  };

  const processSelectedFile = async (file: File) => {
    setErrorMsg(null);
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const isImage =
      file.type.startsWith('image/') ||
      /\.(png|jpe?g|webp)$/i.test(file.name);

    if (!isPdf && !isImage) {
      setErrorMsg('Please upload a valid PDF (.pdf) or Image (.png, .jpg, .jpeg, .webp) certificate file.');
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setErrorMsg('File is larger than 15 MB. Please upload a file under 15 MB.');
      return;
    }

    try {
      if (isPdf) {
        const buffer = await file.arrayBuffer();
        await ingestPdfBytes(new Uint8Array(buffer), file.name, 'Local Upload');
      } else {
        setSourcePdf(null);
        const rawDataUrl = await readFileAsDataUrl(file);
        const optimized = await optimizeImageIfNeeded(rawDataUrl, file.type || 'image/png');
        setUploadedFile({
          fileType: 'image',
          fileMime: optimized.mimeType,
          fileName: file.name,
          fileDataUrl: optimized.dataUrl,
          sizeKb: Math.round((optimized.dataUrl.length * 0.75) / 1024)
        });
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed reading uploaded file.');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processSelectedFile(file);
    }
    e.target.value = '';
  };

  // --- Google Drive Folder & File Import Handlers ---

  const handleLoadDriveFolder = async (overrideFolderUrl?: string) => {
    const target = (overrideFolderUrl ?? driveFolderUrl).trim();
    if (!target) {
      setErrorMsg('Please enter a Google Drive folder link or Folder ID.');
      return;
    }
    if (overrideFolderUrl) {
      setDriveFolderUrl(overrideFolderUrl);
    }

    setErrorMsg(null);
    setIsLoadingDriveFolder(true);
    try {
      const token = await ensureWorkspaceToken();
      const files = await listDriveFolderFiles(target, token);
      setDriveFolderFiles(files);
      setWorkspaceFeedback(`Loaded ${files.length} item${files.length === 1 ? '' : 's'} from Google Drive folder.`);
    } catch (err: any) {
      if (err instanceof WorkspaceRedirectStartedError || err?.name === 'WorkspaceRedirectStartedError') {
        setWorkspaceFeedback('Redirecting to Google for mobile authentication...');
        return;
      }
      setErrorMsg(err?.message || 'Could not load files from Google Drive folder.');
    } finally {
      setIsLoadingDriveFolder(false);
    }
  };

  const handleImportDriveCertificate = async (fileUrlOrId: string, label?: string) => {
    if (!fileUrlOrId.trim()) {
      setErrorMsg('Please paste a Google Drive file link or ID.');
      return;
    }
    setErrorMsg(null);
    setIsImportingDriveFile(true);
    try {
      const token = await ensureWorkspaceToken();
      const downloaded = await downloadDriveFileAsDataUrl(fileUrlOrId, token);

      if (downloaded.fileType === 'pdf') {
        await ingestPdfBytes(downloaded.bytes, downloaded.fileName, label || 'Google Drive');
      } else {
        setSourcePdf(null);
        const optimized = await optimizeImageIfNeeded(downloaded.dataUrl, downloaded.mimeType);
        setUploadedFile({
          fileType: 'image',
          fileMime: optimized.mimeType,
          fileName: downloaded.fileName,
          fileDataUrl: optimized.dataUrl,
          sizeKb: Math.max(1, Math.round((optimized.dataUrl.length * 0.75) / 1024))
        });
      }
      setWorkspaceFeedback(`Imported "${downloaded.fileName}" from Google Drive.`);
    } catch (err: any) {
      if (err instanceof WorkspaceRedirectStartedError || err?.name === 'WorkspaceRedirectStartedError') {
        setWorkspaceFeedback('Redirecting to Google for mobile authentication...');
        return;
      }
      setErrorMsg(err?.message || 'Could not import certificate from Google Drive.');
    } finally {
      setIsImportingDriveFile(false);
    }
  };

  // --- Google Sheets & CSV Sync Handlers ---

  const handleLoadSpreadsheetsList = async () => {
    setErrorMsg(null);
    setIsLoadingSpreadsheets(true);
    try {
      const token = await ensureWorkspaceToken();
      const list = await listSpreadsheetsInDrive(token);
      setAvailableSpreadsheets(list);
      setWorkspaceFeedback(`Found ${list.length} Google Sheet${list.length === 1 ? '' : 's'} in your Drive.`);
    } catch (err: any) {
      if (err instanceof WorkspaceRedirectStartedError || err?.name === 'WorkspaceRedirectStartedError') {
        setWorkspaceFeedback('Redirecting to Google for mobile authentication...');
        return;
      }
      setErrorMsg(err?.message || 'Could not list Google Sheets from Drive.');
    } finally {
      setIsLoadingSpreadsheets(false);
    }
  };

  const handleSyncSheet = async (overrideUrlOrId?: string, overrideTab?: string) => {
    const targetSheet = (overrideUrlOrId ?? sheetUrlInput).trim();
    if (!targetSheet) {
      setErrorMsg('Please select a Google Sheet or paste a Google Sheet link/ID.');
      return;
    }
    if (overrideUrlOrId) {
      setSheetUrlInput(overrideUrlOrId);
    }

    setErrorMsg(null);
    setIsSyncingSheet(true);
    try {
      const token = await ensureWorkspaceToken();
      const meta = await fetchSpreadsheetMetaAndTabs(targetSheet, token);
      setSheetTitle(meta.title);
      setSheetTabs(meta.tabs);

      const tabToRead =
        overrideTab && meta.tabs.some(t => t.title === overrideTab)
          ? overrideTab
          : meta.tabs[0]?.title || '';

      if (!tabToRead) {
        throw new Error('This Google Sheet has no readable tabs.');
      }

      setSelectedSheetTab(tabToRead);
      const rows = await fetchSheetCertificateRows(meta.spreadsheetId, tabToRead, token);
      setSheetRows(rows);
      setActiveSheetRowIndex(null);
      setWorkspaceFeedback(`Synced ${rows.length} rows from "${meta.title}" (${tabToRead}).`);
    } catch (err: any) {
      if (err instanceof WorkspaceRedirectStartedError || err?.name === 'WorkspaceRedirectStartedError') {
        setWorkspaceFeedback('Redirecting to Google for mobile authentication...');
        return;
      }
      setErrorMsg(err?.message || 'Could not sync Google Sheet.');
    } finally {
      setIsSyncingSheet(false);
    }
  };

  const handleTabChange = async (newTab: string) => {
    setSelectedSheetTab(newTab);
    if (!sheetUrlInput.trim() || !newTab) return;
    await handleSyncSheet(sheetUrlInput, newTab);
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg(null);
    try {
      const text = await file.text();
      const rows = parseCsvCertificateRows(text);
      setSheetTitle(`CSV: ${file.name}`);
      setSheetTabs([]);
      setSelectedSheetTab('');
      setSheetRows(rows);
      setActiveSheetRowIndex(null);
      setWorkspaceFeedback(`Loaded ${rows.length} rows from CSV "${file.name}".`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed parsing uploaded CSV file.');
    }
  };

  const handleLoadSheetRow = async (row: SheetCertificateRow) => {
    setErrorMsg(null);
    setActiveSheetRowIndex(row.rowIndex);
    setSelectedStudentId('');
    setStudentName(row.studentName || '');
    setStudentEmail(row.studentEmail || '');
    setCollege(row.college || '');
    setInitiativeName(row.initiativeName || '');
    setParticipationDate(row.issueDate || new Date().toISOString().split('T')[0]);
    setCertificateId(generateCertCode(caId));
    setIssuedResult(null);

    if (row.certificateLink) {
      setDirectDriveFileLink(row.certificateLink);
      await handleImportDriveCertificate(
        row.certificateLink,
        `Sheet Row #${row.rowIndex}`
      );
    } else {
      setWorkspaceFeedback(
        `Loaded recipient "${row.studentName}" from row #${row.rowIndex}. Upload or pick their certificate file.`
      );
    }
  };

  // --- Submit & Reset ---

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!canIssueCertificates) {
      setErrorMsg('Certificate issuance is currently disabled for your account.');
      return;
    }
    if (!uploadedFile) {
      setErrorMsg('Please upload or import a readymade PDF or Image certificate first.');
      return;
    }
    if (!studentName.trim()) {
      setErrorMsg('Please enter the recipient Student Name.');
      return;
    }
    if (sendEmailNow && !studentEmail.trim()) {
      setErrorMsg('Please enter the Student Email to send the certificate.');
      return;
    }
    if (!initiativeName.trim()) {
      setErrorMsg('Please enter the Event / Initiative / Course Name.');
      return;
    }
    if (cleanCertId.length < 6) {
      setErrorMsg('Certificate ID must be at least 6 characters (A-Z, 0-9, -, _).');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await issueReadymadeCertificate({
        certificateId: cleanCertId,
        studentId: selectedStudentId || undefined,
        studentName: studentName.trim(),
        studentEmail: studentEmail.trim(),
        initiativeName: initiativeName.trim(),
        college: college.trim() || 'Independent / Campus',
        semester: semester.trim() || 'N/A',
        participationDate,
        caUid,
        caName: issuerName.trim() || caName || actorName,
        caId,
        programName: parseIssuingOrganization(issuingOrganization).displayName || 'Google Gemini',
        issuingOrganization: issuingOrganization.trim() || DEFAULT_ISSUING_ORGANIZATION_URL,
        fileType: uploadedFile.fileType,
        fileMime: uploadedFile.fileMime,
        fileName: uploadedFile.fileName,
        fileDataUrl: uploadedFile.fileDataUrl,
        sendEmailNow: sendEmailNow && canSendEmails,
        actorUid,
        actorEmail,
        actorRole
      });

      setIssuedResult(res);
      setCertificateId(generateCertCode(caId));
    } catch (err: any) {
      console.error('Readymade certificate dispatch error:', err);
      setErrorMsg(err?.message || 'Failed to save or send readymade certificate.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetForm = () => {
    setSelectedStudentId('');
    setStudentName('');
    setStudentEmail('');
    setUploadedFile(null);
    setSourcePdf(null);
    setSelectedPdfPage(1);
    setActiveSheetRowIndex(null);
    setIssuedResult(null);
    setErrorMsg(null);
    setCertificateId(generateCertCode(caId));
  };

  // Visual preview helper for active page(s)
  const activeVisualPreviews: PdfPagePreview[] = React.useMemo(() => {
    if (!sourcePdf) return [];
    if (selectedPdfPage === 'all') return sourcePdf.previews;
    const match = sourcePdf.previews.find(p => p.pageNumber === selectedPdfPage);
    return match ? [match] : sourcePdf.previews.slice(0, 1);
  }, [sourcePdf, selectedPdfPage]);

  const filteredSheetRows = React.useMemo(() => {
    const q = sheetSearch.trim().toLowerCase();
    if (!q) return sheetRows;
    return sheetRows.filter(
      r =>
        r.studentName.toLowerCase().includes(q) ||
        r.studentEmail.toLowerCase().includes(q) ||
        r.college.toLowerCase().includes(q) ||
        r.initiativeName.toLowerCase().includes(q) ||
        r.certificateStatus.toLowerCase().includes(q)
    );
  }, [sheetRows, sheetSearch]);

  const activeToken = getWorkspaceAuthToken();

  return (
    <div className="space-y-6">
      {/* Page Header Banner */}
      <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs flex items-center justify-between flex-wrap gap-4">
        <div className="flex items-center space-x-3">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center shrink-0">
            <Upload className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-gray-900">
              Send Readymade Certificate (Google Sheets + Drive + PDF/JPG)
            </h2>
            <p className="text-xs text-gray-500">
              Sync rows from Google Sheets, import certificates from Google Drive, pick Page 1 / Page 2 from any PDF, choose PDF or JPG format, and preview everything live before sending.
            </p>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2">
          <button
            type="button"
            onClick={handleConnectWorkspaceClick}
            disabled={isConnectingWorkspace}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition flex items-center space-x-1.5 ${
              activeToken
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                : 'bg-blue-600 text-white border-blue-600 hover:bg-blue-700 shadow-xs'
            }`}
          >
            {isConnectingWorkspace ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Cloud className="w-3.5 h-3.5" />
            )}
            <span>
              {activeToken
                ? `Workspace Connected (${workspaceAuthorizedEmail || 'Active'})`
                : 'Connect Google Drive & Sheets'}
            </span>
          </button>

          {!activeToken && isMobileBrowser() && !isInsideIframe() && (
            <button
              type="button"
              onClick={handleConnectWorkspaceRedirect}
              disabled={isConnectingWorkspace}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition disabled:opacity-50"
            >
              Mobile Redirect Connect
            </button>
          )}

          <span
            className={`px-3 py-2 rounded-xl text-[11px] font-bold border ${
              isAdminGmailConnected
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            {isAdminGmailConnected
              ? `Direct Gmail (${
                  workspaceAuthorizedEmail && isPrivilegedAdminEmail(workspaceAuthorizedEmail)
                    ? workspaceAuthorizedEmail
                    : isPrivilegedAdminEmail(actorEmail)
                    ? actorEmail.toLowerCase().trim()
                    : MAIN_ADMIN_EMAIL
                })`
              : 'Queues for Admin Gmail'}
          </span>
        </div>
      </div>

      {isInAppBrowser() && (
        <div className="p-3.5 rounded-2xl border bg-amber-50 border-amber-300 text-xs text-amber-950 flex items-center justify-between flex-wrap gap-3">
          <span>
            Google blocks Drive &amp; Sheets OAuth inside WhatsApp, Instagram, or in-app browsers. Please open this page in Chrome or Safari.
          </span>
          {typeof window !== 'undefined' && (
            <button
              type="button"
              onClick={() => copyText('appLink', window.location.href)}
              className="px-3 py-1.5 bg-white border border-amber-300 hover:bg-amber-100 rounded-xl text-[11px] font-bold text-amber-900 transition shrink-0"
            >
              {copiedKey === 'appLink' ? 'Link Copied!' : 'Copy App Link'}
            </button>
          )}
        </div>
      )}

      {/* Google Sheets Sync & Google Drive Folder Import Panel */}
      <div className="bg-white rounded-2xl border border-gray-200/80 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50/90 border-b border-gray-200 flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={() => setSyncActiveTab('sheets')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition ${
                syncActiveTab === 'sheets'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Google Sheet Sync ({sheetRows.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setSyncActiveTab('drive')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition ${
                syncActiveTab === 'drive'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-white text-gray-700 border border-gray-300 hover:bg-gray-50'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Google Drive Folder ({driveFolderFiles.length})</span>
            </button>
          </div>

          {workspaceFeedback && (
            <span className="text-[11px] font-semibold text-emerald-700 flex items-center">
              <CheckCircle2 className="w-3.5 h-3.5 mr-1 shrink-0" />
              {workspaceFeedback}
            </span>
          )}
        </div>

        <div className="p-5 space-y-4">
          {syncActiveTab === 'sheets' ? (
            <div className="space-y-4">
              {/* Sheet URL + Picker + CSV Upload */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                <div className="lg:col-span-4 space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold text-gray-700">
                      Pick from Your Google Sheets
                    </label>
                    <button
                      type="button"
                      onClick={handleLoadSpreadsheetsList}
                      disabled={isLoadingSpreadsheets}
                      className="text-[11px] font-semibold text-indigo-600 hover:underline flex items-center"
                    >
                      <RefreshCw className={`w-3 h-3 mr-1 ${isLoadingSpreadsheets ? 'animate-spin' : ''}`} />
                      Fetch My Sheets
                    </button>
                  </div>
                  <select
                    value={availableSpreadsheets.some(s => s.id === sheetUrlInput) ? sheetUrlInput : ''}
                    onChange={(e) => {
                      const id = e.target.value;
                      if (id) handleSyncSheet(id);
                    }}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl text-xs focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  >
                    <option value="">
                      {availableSpreadsheets.length > 0
                        ? '-- Select a Google Sheet from Drive --'
                        : '-- Click "Fetch My Sheets" or paste link --'}
                    </option>
                    {availableSpreadsheets.map(sheet => (
                      <option key={sheet.id} value={sheet.id}>
                        {sheet.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-5 space-y-1">
                  <label className="text-[11px] font-bold text-gray-700 block">
                    Or Paste Google Sheet URL / Spreadsheet ID
                  </label>
                  <div className="flex items-center space-x-2">
                    <input
                      type="text"
                      value={sheetUrlInput}
                      onChange={(e) => setSheetUrlInput(e.target.value)}
                      placeholder="https://docs.google.com/spreadsheets/d/..."
                      className="flex-1 px-3 py-2 bg-white border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                    />
                    <button
                      type="button"
                      onClick={() => handleSyncSheet()}
                      disabled={isSyncingSheet}
                      className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 shrink-0 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isSyncingSheet ? 'animate-spin' : ''}`} />
                      <span>{isSyncingSheet ? 'Syncing...' : 'Sync Sheet'}</span>
                    </button>
                  </div>
                </div>

                <div className="lg:col-span-3 space-y-1">
                  <label className="text-[11px] font-bold text-gray-700 block">
                    Or Upload Exported Sheet (.CSV)
                  </label>
                  <input
                    ref={csvInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleCsvUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => csvInputRef.current?.click()}
                    className="w-full px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-gray-300 text-gray-800 rounded-xl text-xs font-semibold flex items-center justify-center space-x-1.5 transition"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import CSV File</span>
                  </button>
                </div>
              </div>

              {/* Dynamic Sheet Tab Selector & Search Bar */}
              {(sheetTabs.length > 0 || sheetRows.length > 0) && (
                <div className="flex items-center justify-between flex-wrap gap-3 pt-2 border-t border-gray-100">
                  <div className="flex items-center flex-wrap gap-2">
                    <span className="text-xs font-bold text-gray-800">
                      {sheetTitle || 'Synced Sheet'}
                    </span>
                    {sheetTabs.length > 0 && (
                      <select
                        value={selectedSheetTab}
                        onChange={(e) => handleTabChange(e.target.value)}
                        className="px-2.5 py-1 bg-indigo-50 border border-indigo-200 text-indigo-800 rounded-lg text-xs font-semibold focus:outline-hidden"
                      >
                        {sheetTabs.map(tab => (
                          <option key={tab.sheetId} value={tab.title}>
                            Tab: {tab.title}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="relative min-w-[230px]">
                    <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={sheetSearch}
                      onChange={(e) => setSheetSearch(e.target.value)}
                      placeholder="Filter rows by name, email, event..."
                      className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-gray-300 rounded-xl text-xs focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                    />
                  </div>
                </div>
              )}

              {/* Synced Rows Table */}
              {sheetRows.length > 0 ? (
                <div className="overflow-x-auto max-h-64 overflow-y-auto border border-gray-200 rounded-xl">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 bg-gray-50 z-10 border-b border-gray-200">
                      <tr className="text-[11px] font-bold text-gray-500 uppercase">
                        <th className="py-2 px-3">Row</th>
                        <th className="py-2 px-3">Name &amp; Email</th>
                        <th className="py-2 px-3">University</th>
                        <th className="py-2 px-3">Event</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {filteredSheetRows.map(row => {
                        const isSelected = activeSheetRowIndex === row.rowIndex;
                        return (
                          <tr
                            key={`${row.rowIndex}-${row.studentEmail}-${row.certificateLink}`}
                            className={isSelected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'}
                          >
                            <td className="py-2 px-3 text-gray-400 font-mono">#{row.rowIndex}</td>
                            <td className="py-2 px-3">
                              <span className="font-bold text-gray-900 block">
                                {row.studentName || '—'}
                              </span>
                              <span className="text-[11px] text-gray-500">
                                {row.studentEmail || 'No email'}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-gray-700">{row.college || '—'}</td>
                            <td className="py-2 px-3">
                              <span className="text-gray-800 font-medium block max-w-[220px] truncate">
                                {row.initiativeName || '—'}
                              </span>
                              <span className="text-[10px] text-gray-400">{row.issueDate}</span>
                            </td>
                            <td className="py-2 px-3">
                              <div className="flex flex-col gap-0.5">
                                {row.certificateStatus && (
                                  <span className="text-[10px] font-bold text-emerald-700">
                                    Cert: {row.certificateStatus}
                                  </span>
                                )}
                                {row.emailStatus && (
                                  <span className="text-[10px] font-semibold text-blue-700">
                                    Mail: {row.emailStatus}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => handleLoadSheetRow(row)}
                                disabled={isImportingDriveFile}
                                className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold inline-flex items-center space-x-1 transition disabled:opacity-50"
                              >
                                <span>
                                  {row.certificateLink ? 'Load Row & Import Cert' : 'Fill Details'}
                                </span>
                                <ChevronRight className="w-3 h-3" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-gray-300 text-xs text-gray-500 text-center">
                  Connect Google Drive &amp; Sheets above to pick your live response sheet, paste a Google Sheet link, or import a CSV (supports columns: Timestamp, Name, Email*, Universty, event, Certificate Status, Certificate Link, Email Status).
                </div>
              )}
            </div>
          ) : (
            /* Google Drive Folder Browser Tab */
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
                <div className="flex-1 space-y-1">
                  <label className="text-[11px] font-bold text-gray-700 block">
                    Google Drive Certificate Folder URL or Folder ID
                  </label>
                  <input
                    type="text"
                    value={driveFolderUrl}
                    onChange={(e) => setDriveFolderUrl(e.target.value)}
                    placeholder="https://drive.google.com/drive/folders/..."
                    className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl text-xs font-mono focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleLoadDriveFolder()}
                  disabled={isLoadingDriveFolder}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center justify-center space-x-1.5 shrink-0 disabled:opacity-50"
                >
                  <FolderOpen className={`w-3.5 h-3.5 ${isLoadingDriveFolder ? 'animate-pulse' : ''}`} />
                  <span>{isLoadingDriveFolder ? 'Loading Folder...' : 'Load Folder Files'}</span>
                </button>
              </div>

              {driveFolderFiles.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-64 overflow-y-auto pr-1">
                  {driveFolderFiles.map(item => {
                    const isFolder = item.mimeType === 'application/vnd.google-apps.folder';
                    const isSheet = item.mimeType === 'application/vnd.google-apps.spreadsheet';
                    return (
                      <div
                        key={item.id}
                        className="p-3 rounded-xl border border-gray-200 bg-slate-50/70 hover:bg-white hover:border-indigo-300 transition flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center space-x-2.5 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                              isSheet
                                ? 'bg-emerald-100 text-emerald-700'
                                : isFolder
                                ? 'bg-amber-100 text-amber-700'
                                : 'bg-indigo-100 text-indigo-700'
                            }`}
                          >
                            {isSheet ? (
                              <FileSpreadsheet className="w-4 h-4" />
                            ) : isFolder ? (
                              <FolderOpen className="w-4 h-4" />
                            ) : item.mimeType.startsWith('image/') ? (
                              <ImageIcon className="w-4 h-4" />
                            ) : (
                              <FileText className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-gray-900 truncate" title={item.name}>
                              {item.name}
                            </p>
                            <p className="text-[10px] text-gray-500 truncate">
                              {isSheet
                                ? 'Google Sheet'
                                : isFolder
                                ? 'Subfolder'
                                : item.size
                                ? `${Math.max(1, Math.round(Number(item.size) / 1024))} KB`
                                : item.mimeType.split('/').pop()}
                            </p>
                          </div>
                        </div>

                        {isFolder ? (
                          <button
                            type="button"
                            onClick={() => handleLoadDriveFolder(item.id)}
                            className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[11px] font-bold shrink-0"
                          >
                            Open
                          </button>
                        ) : isSheet ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSyncActiveTab('sheets');
                              handleSyncSheet(item.id);
                            }}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold shrink-0"
                          >
                            Sync Sheet
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleImportDriveCertificate(item.id, 'Drive Folder')}
                            disabled={isImportingDriveFile}
                            className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold shrink-0 disabled:opacity-50"
                          >
                            Import
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-gray-300 text-xs text-gray-500 text-center">
                  Your Drive certificate folder is pre-filled above. Click <strong>Load Folder Files</strong> to browse PDFs, images, and response sheets directly from Drive.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Main Two-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Upload / Drive Import, PDF Page & Format Selector, Recipient Details (6 cols) */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-6 bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs space-y-4"
        >
          {/* Step 1: Upload PDF / Image or Import by Drive Link */}
          <div className="space-y-2.5">
            <label className="text-xs font-bold text-gray-800 flex items-center justify-between">
              <span>1. Certificate Source (Local Upload or Google Drive File) *</span>
              {(uploadedFile || sourcePdf) && (
                <button
                  type="button"
                  onClick={() => {
                    setUploadedFile(null);
                    setSourcePdf(null);
                    setSelectedPdfPage(1);
                  }}
                  className="text-[11px] text-red-600 hover:underline font-semibold flex items-center"
                >
                  <Trash2 className="w-3 h-3 mr-1" />
                  Clear File
                </button>
              )}
            </label>

            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf,image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />

            <div
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file) processSelectedFile(file);
              }}
              className={`border-2 border-dashed rounded-2xl p-4 text-center cursor-pointer transition ${
                uploadedFile
                  ? 'border-emerald-300 bg-emerald-50/40'
                  : 'border-indigo-200 bg-indigo-50/30 hover:border-indigo-400 hover:bg-indigo-50/60'
              }`}
            >
              {uploadedFile ? (
                <div className="flex items-center justify-between text-left gap-3">
                  <div className="flex items-center space-x-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                      {uploadedFile.fileType === 'pdf' ? (
                        <FileText className="w-5 h-5" />
                      ) : (
                        <ImageIcon className="w-5 h-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-gray-900 truncate">
                        {uploadedFile.fileName}
                      </p>
                      <p className="text-[11px] text-emerald-700 font-medium">
                        {uploadedFile.fileType === 'image' ? 'JPG / Image' : 'PDF'} &bull; {uploadedFile.sizeKb} KB
                        {sourcePdf
                          ? ` • ${
                              selectedPdfPage === 'all'
                                ? `All ${sourcePdf.pageCount} pages`
                                : `Page ${selectedPdfPage} of ${sourcePdf.pageCount}`
                            }`
                          : ' • Ready to send'}
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 bg-white border border-gray-300 rounded-lg text-[11px] font-semibold text-gray-700 shrink-0">
                    Replace
                  </span>
                </div>
              ) : (
                <div className="space-y-1">
                  <Upload className="w-6 h-6 text-indigo-600 mx-auto" />
                  <p className="text-xs font-bold text-gray-800">
                    Click to upload or drag &amp; drop PDF / PNG / JPG
                  </p>
                  <p className="text-[11px] text-gray-500">
                    Or import directly from your synced Google Sheet or Drive folder above.
                  </p>
                </div>
              )}
            </div>

            {/* Direct Drive File URL importer */}
            <div className="flex items-center space-x-2">
              <input
                type="text"
                value={directDriveFileLink}
                onChange={(e) => setDirectDriveFileLink(e.target.value)}
                placeholder="Paste Google Drive certificate file link (https://drive.google.com/file/d/...)"
                className="flex-1 px-3 py-1.5 bg-slate-50 border border-gray-300 rounded-xl text-xs focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
              <button
                type="button"
                onClick={() => handleImportDriveCertificate(directDriveFileLink, 'Drive Link')}
                disabled={isImportingDriveFile || !directDriveFileLink.trim()}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-bold shrink-0 disabled:opacity-50 flex items-center space-x-1"
              >
                {isImportingDriveFile ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Cloud className="w-3.5 h-3.5" />
                )}
                <span>{isImportingDriveFile ? 'Importing...' : 'Import Drive File'}</span>
              </button>
            </div>

            {/* PDF Page Selector (Page 1 / Page 2 / All) & Format Switch (PDF vs JPG) */}
            {sourcePdf && (
              <div className="p-3.5 rounded-2xl bg-indigo-50/60 border border-indigo-200 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-xs font-bold text-indigo-950 flex items-center">
                    <Layers className="w-3.5 h-3.5 mr-1.5 text-indigo-600" />
                    PDF Page &amp; Output Format ({sourcePdf.pageCount}{' '}
                    {sourcePdf.pageCount === 1 ? 'Page' : 'Pages'} Detected)
                  </span>

                  {/* Format Toggle: PDF vs JPG */}
                  <div className="inline-flex rounded-xl bg-white border border-indigo-200 p-0.5">
                    <button
                      type="button"
                      disabled={isProcessingPdf}
                      onClick={() => applyPdfSelection(sourcePdf, selectedPdfPage, 'pdf')}
                      className={`px-3 py-1 rounded-lg text-[11px] font-bold transition ${
                        outputFormat === 'pdf'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-gray-700 hover:bg-indigo-50'
                      }`}
                    >
                      Send as PDF
                    </button>
                    <button
                      type="button"
                      disabled={isProcessingPdf}
                      onClick={() =>
                        applyPdfSelection(
                          sourcePdf,
                          selectedPdfPage === 'all' ? 1 : selectedPdfPage,
                          'jpg'
                        )
                      }
                      className={`px-3 py-1 rounded-lg text-[11px] font-bold transition ${
                        outputFormat === 'jpg'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-gray-700 hover:bg-emerald-50'
                      }`}
                    >
                      Send as JPG
                    </button>
                  </div>
                </div>

                {/* Page Selection Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {sourcePdf.previews.map(pg => {
                    const isChosen = selectedPdfPage === pg.pageNumber;
                    return (
                      <button
                        key={pg.pageNumber}
                        type="button"
                        disabled={isProcessingPdf}
                        onClick={() => applyPdfSelection(sourcePdf, pg.pageNumber, outputFormat)}
                        className={`group rounded-xl border p-1.5 text-left transition ${
                          isChosen
                            ? 'border-indigo-600 bg-white ring-2 ring-indigo-500/30'
                            : 'border-indigo-200/80 bg-white/80 hover:border-indigo-400'
                        }`}
                      >
                        <div className="w-full aspect-[1.414/1] bg-slate-100 rounded-lg overflow-hidden mb-1 border border-gray-100">
                          <img
                            src={pg.previewDataUrl}
                            alt={`Page ${pg.pageNumber}`}
                            className="w-full h-full object-contain"
                          />
                        </div>
                        <div className="flex items-center justify-between px-1">
                          <span
                            className={`text-[11px] font-bold ${
                              isChosen ? 'text-indigo-700' : 'text-gray-700'
                            }`}
                          >
                            Page {pg.pageNumber}
                          </span>
                          {isChosen && <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600" />}
                        </div>
                      </button>
                    );
                  })}

                  {sourcePdf.pageCount > 1 && outputFormat === 'pdf' && (
                    <button
                      type="button"
                      disabled={isProcessingPdf}
                      onClick={() => applyPdfSelection(sourcePdf, 'all', 'pdf')}
                      className={`rounded-xl border p-2 flex flex-col items-center justify-center text-center transition ${
                        selectedPdfPage === 'all'
                          ? 'border-indigo-600 bg-white ring-2 ring-indigo-500/30 text-indigo-700'
                          : 'border-indigo-200/80 bg-white/70 hover:border-indigo-400 text-gray-700'
                      }`}
                    >
                      <Layers className="w-5 h-5 mb-1" />
                      <span className="text-[11px] font-bold">All {sourcePdf.pageCount} Pages</span>
                      <span className="text-[10px] text-gray-500">Full PDF</span>
                    </button>
                  )}
                </div>

                {isProcessingPdf && (
                  <p className="text-[11px] font-semibold text-indigo-700 flex items-center">
                    <RefreshCw className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    Preparing {outputFormat.toUpperCase()} output...
                  </p>
                )}
              </div>
            )}

            {uploadedFile && uploadedFile.fileType === 'pdf' && uploadedFile.fileDataUrl.length > 920_000 && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                Tip: This PDF is larger than ~680 KB. Switching to <strong>Send as JPG</strong> or selecting a single page keeps it compact enough to show directly on the public Verification Page too!
              </div>
            )}
          </div>

          {/* Optional Quick Select Student */}
          {students.length > 0 && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
              <label className="text-[11px] font-bold text-gray-700 flex items-center">
                <UserCheck className="w-3.5 h-3.5 mr-1.5 text-blue-600" />
                Quick Fill from Registered Students (Optional)
              </label>
              <select
                value={selectedStudentId}
                onChange={(e) => handleSelectExistingStudent(e.target.value)}
                className="w-full px-3 py-1.5 bg-white border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              >
                <option value="">-- Enter recipient details manually --</option>
                {students.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.fullName} ({s.email}) — {s.initiativeName}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Step 2: Recipient & Credential Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Student / Recipient Name *
              </label>
              <input
                type="text"
                required
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                placeholder="e.g. Elena Rostova"
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Recipient Email {sendEmailNow ? '*' : '(Optional)'}
              </label>
              <input
                type="email"
                required={sendEmailNow}
                value={studentEmail}
                onChange={(e) => setStudentEmail(e.target.value)}
                placeholder="student@university.edu"
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Event / Credential Name *
              </label>
              <input
                type="text"
                required
                value={initiativeName}
                onChange={(e) => setInitiativeName(e.target.value)}
                placeholder="e.g. AI Innovation Summit 2026"
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                College / Institution
              </label>
              <input
                type="text"
                value={college}
                onChange={(e) => setCollege(e.target.value)}
                placeholder="e.g. Stanford University"
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Issue / Participation Date *
              </label>
              <input
                type="date"
                required
                value={participationDate}
                onChange={(e) => setParticipationDate(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Issuing Organization (Name or LinkedIn URL)
              </label>
              <input
                type="text"
                value={issuingOrganization}
                onChange={(e) => setIssuingOrganization(e.target.value)}
                placeholder="Organization name or https://www.linkedin.com/company/googlegemini/"
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
              <span className="text-[10px] text-indigo-700 block mt-0.5 truncate">
                LinkedIn Display Name:{' '}
                <span className="font-semibold">
                  {parseIssuingOrganization(issuingOrganization).displayName}
                </span>
              </span>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Authorized Signatory / CA Name
              </label>
              <input
                type="text"
                value={issuerName}
                onChange={(e) => setIssuerName(e.target.value)}
                placeholder="Issuer Name"
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Semester / Batch
              </label>
              <input
                type="text"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
                placeholder="e.g. Semester 6 or N/A"
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
              />
            </div>
          </div>

          {/* Step 3: Certificate ID & Verification Link */}
          <div className="p-3.5 bg-blue-50/60 border border-blue-200 rounded-2xl space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-bold text-blue-950">Certificate ID *</label>
                <button
                  type="button"
                  onClick={() => setCertificateId(generateCertCode(caId))}
                  className="text-[11px] font-bold text-blue-600 hover:text-blue-800 flex items-center"
                >
                  <RefreshCw className="w-3 h-3 mr-1" />
                  Generate New ID
                </button>
              </div>
              <div className="flex items-center space-x-1.5">
                <input
                  type="text"
                  value={certificateId}
                  onChange={(e) =>
                    setCertificateId(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))
                  }
                  maxLength={64}
                  placeholder="GSAP-2026-RM-XXXXX"
                  className="flex-1 px-3 py-1.5 bg-white border border-blue-200 rounded-xl text-xs font-mono font-bold text-blue-900 focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
                />
                <button
                  type="button"
                  onClick={() => copyText('formCertId', cleanCertId)}
                  className="p-2 bg-white hover:bg-blue-100 border border-blue-200 rounded-xl text-blue-700 transition"
                  title="Copy Certificate ID"
                >
                  {copiedKey === 'formCertId' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <span className="text-[11px] font-bold text-blue-950 block mb-1">
                Verification Link (Auto-Linked &amp; Ready for LinkedIn)
              </span>
              <div className="flex items-center space-x-1.5">
                <input
                  type="text"
                  readOnly
                  value={liveVerificationUrl}
                  className="flex-1 px-3 py-1.5 bg-white/80 border border-blue-200 rounded-xl text-[11px] font-mono text-gray-700"
                />
                <button
                  type="button"
                  onClick={() => copyText('formVerifyUrl', liveVerificationUrl)}
                  className="p-2 bg-white hover:bg-blue-100 border border-blue-200 rounded-xl text-blue-700 transition"
                  title="Copy Verification Link"
                >
                  {copiedKey === 'formVerifyUrl' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Email Send Toggle */}
          <label className="flex items-center space-x-2.5 text-xs text-gray-700 cursor-pointer select-none p-2.5 bg-slate-50 rounded-xl border border-slate-200">
            <input
              type="checkbox"
              checked={sendEmailNow && canSendEmails}
              disabled={!canSendEmails}
              onChange={(e) => setSendEmailNow(e.target.checked)}
              className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
            />
            <span>
              Send certificate via email immediately (attaches selected{' '}
              <strong>{uploadedFile?.fileType === 'image' ? 'JPG Image' : 'PDF'}</strong> + Verification Link)
            </span>
          </label>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start space-x-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-gray-100 gap-2">
            <button
              type="button"
              onClick={handleResetForm}
              className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-xl transition"
            >
              Reset
            </button>

            <button
              type="submit"
              disabled={isSubmitting || isProcessingPdf || !canIssueCertificates}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs transition flex items-center space-x-1.5 disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Processing...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>
                    {sendEmailNow && canSendEmails
                      ? `Register & Send (${uploadedFile?.fileType === 'image' ? 'JPG' : 'PDF'})`
                      : 'Register & Generate Verification Link'}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Right Column: Full Visual Preview & Issued Result Card (6 cols) */}
        <div className="lg:col-span-6 space-y-4">
          {issuedResult && (
            <div className="bg-white rounded-2xl border border-emerald-200 shadow-sm p-5 space-y-4 animate-in fade-in">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start space-x-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-bold text-gray-900">
                      Readymade Certificate Registered!
                    </h3>
                    <p className="text-xs text-gray-600 mt-0.5">
                      {issuedResult.emailResult?.success
                        ? 'Email sent with the selected certificate file, Certificate ID, and Verification Link.'
                        : issuedResult.emailResult?.queued
                        ? 'Saved for verification and queued in the Admin Email Dispatch Queue.'
                        : 'Saved in the verification registry and ready to share.'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 text-xs">
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[10px] font-bold text-gray-400 uppercase block">
                      Certificate ID
                    </span>
                    <span className="font-mono font-bold text-blue-700">
                      {issuedResult.certificate.certificateId}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('resId', issuedResult.certificate.certificateId)}
                    className="px-2.5 py-1 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg text-[11px] font-semibold flex items-center space-x-1"
                  >
                    {copiedKey === 'resId' ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedKey === 'resId' ? 'Copied' : 'Copy ID'}</span>
                  </button>
                </div>

                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[10px] font-bold text-gray-400 uppercase block">
                      Verification Link (with Verified On Date &amp; LinkedIn)
                    </span>
                    <span className="font-mono text-[11px] text-indigo-700 truncate block">
                      {issuedResult.certificate.verificationUrl}
                    </span>
                  </div>
                  <div className="flex items-center space-x-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyText('resLink', issuedResult.certificate.verificationUrl)}
                      className="px-2.5 py-1 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg text-[11px] font-semibold flex items-center space-x-1"
                    >
                      {copiedKey === 'resLink' ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Link2 className="w-3 h-3" />
                      )}
                      <span>{copiedKey === 'resLink' ? 'Copied' : 'Copy Link'}</span>
                    </button>
                    <a
                      href={issuedResult.certificate.verificationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[11px] font-bold inline-flex items-center space-x-1"
                    >
                      <span>Verify</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Full Output Preview Card */}
          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <span className="text-xs font-bold text-gray-900 flex items-center">
                  <Eye className="w-4 h-4 text-indigo-600 mr-1.5" />
                  Full Certificate Preview (Exact Output to Send)
                </span>
                {uploadedFile && (
                  <p className="text-[11px] text-gray-500 mt-0.5">
                    {uploadedFile.fileName} &bull;{' '}
                    <span className="font-semibold text-indigo-700">
                      {uploadedFile.fileType === 'image' ? 'JPG Image' : 'PDF Document'}
                    </span>{' '}
                    &bull; {uploadedFile.sizeKb} KB
                  </p>
                )}
              </div>

              <div className="flex items-center space-x-1.5">
                {uploadedFile?.fileType === 'pdf' && activeVisualPreviews.length > 0 && (
                  <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-gray-200">
                    <button
                      type="button"
                      onClick={() => setPdfPreviewViewMode('visual')}
                      className={`px-2 py-1 rounded-md text-[10px] font-bold transition ${
                        pdfPreviewViewMode === 'visual'
                          ? 'bg-white text-indigo-700 shadow-2xs'
                          : 'text-gray-600'
                      }`}
                    >
                      Rendered Page
                    </button>
                    <button
                      type="button"
                      onClick={() => setPdfPreviewViewMode('native')}
                      className={`px-2 py-1 rounded-md text-[10px] font-bold transition ${
                        pdfPreviewViewMode === 'native'
                          ? 'bg-white text-indigo-700 shadow-2xs'
                          : 'text-gray-600'
                      }`}
                    >
                      PDF Embed
                    </button>
                  </div>
                )}

                {uploadedFile && (
                  <button
                    type="button"
                    onClick={() => setIsFullPreviewOpen(true)}
                    className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-[11px] font-bold inline-flex items-center space-x-1 transition"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Full Preview</span>
                  </button>
                )}
              </div>
            </div>

            <div className="w-full min-h-[340px] bg-slate-100 border border-gray-200 rounded-xl overflow-hidden flex items-center justify-center p-2">
              {uploadedFile ? (
                uploadedFile.fileType === 'image' ? (
                  <img
                    src={uploadedFile.fileDataUrl}
                    alt="Full Certificate JPG Preview"
                    className="w-full max-h-[540px] object-contain rounded-lg shadow-xs bg-white"
                  />
                ) : pdfPreviewViewMode === 'visual' && activeVisualPreviews.length > 0 ? (
                  <div className="w-full max-h-[540px] overflow-y-auto space-y-3 p-1">
                    {activeVisualPreviews.map(pg => (
                      <div key={pg.pageNumber} className="space-y-1">
                        {activeVisualPreviews.length > 1 && (
                          <span className="text-[10px] font-bold text-gray-500 px-1">
                            Page {pg.pageNumber} of {sourcePdf?.pageCount}
                          </span>
                        )}
                        <img
                          src={pg.previewDataUrl}
                          alt={`PDF Page ${pg.pageNumber}`}
                          className="w-full h-auto object-contain rounded-lg shadow-xs bg-white border border-gray-200"
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <iframe
                    src={uploadedFile.fileDataUrl}
                    title="Uploaded Readymade PDF Preview"
                    className="w-full h-[480px] border-0 bg-white rounded-lg"
                  />
                )
              ) : (
                <div className="text-center p-8 space-y-2">
                  <Award className="w-11 h-11 text-gray-300 mx-auto" />
                  <p className="text-xs font-semibold text-gray-600">
                    Upload a certificate, import from Google Drive, or click a synced Sheet row to preview it here.
                  </p>
                  <p className="text-[11px] text-gray-400">
                    Multi-page PDFs automatically show Page 1, Page 2, and PDF/JPG format options.
                  </p>
                </div>
              )}
            </div>

            {/* Live Recipient Summary Strip */}
            {(studentName || initiativeName || cleanCertId) && uploadedFile && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className="text-gray-400 block">Recipient</span>
                  <span className="font-bold text-gray-900">{studentName || '—'}</span>
                </div>
                <div>
                  <span className="text-gray-400 block">Event</span>
                  <span className="font-semibold text-gray-800 truncate block">
                    {initiativeName || '—'}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Sent Readymade Certificates History */}
      {(() => {
        const q = historySearch.trim().toLowerCase();
        const filteredHistory = readymadeHistory.filter(cert => {
          const matchesType =
            historyTypeFilter === 'all' || (cert.readymadeFileType || 'pdf') === historyTypeFilter;
          if (!matchesType) return false;
          if (!q) return true;
          return (
            (cert.certificateId || '').toLowerCase().includes(q) ||
            (cert.studentName || '').toLowerCase().includes(q) ||
            (cert.initiativeName || '').toLowerCase().includes(q) ||
            (cert.college || '').toLowerCase().includes(q) ||
            (cert.programName || '').toLowerCase().includes(q) ||
            (cert.issuingOrganization || '').toLowerCase().includes(q) ||
            (cert.readymadeFileName || '').toLowerCase().includes(q) ||
            (cert.caName || '').toLowerCase().includes(q)
          );
        });

        return (
          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div>
                <h3 className="text-sm font-bold text-gray-900">
                  Sent Readymade Certificates ({filteredHistory.length}
                  {filteredHistory.length !== readymadeHistory.length
                    ? ` of ${readymadeHistory.length}`
                    : ''}
                  )
                </h3>
                <p className="text-xs text-gray-500">
                  Every readymade certificate gets a permanent Certificate ID, live Verification Link, Verified On timestamp, and LinkedIn credential support.
                </p>
              </div>

              <div className="flex items-center flex-wrap gap-2">
                <div className="relative min-w-[230px]">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="Search by Certificate ID, student, event..."
                    className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-gray-300 rounded-xl text-xs focus:bg-white focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                  />
                </div>

                <select
                  value={historyTypeFilter}
                  onChange={(e) => setHistoryTypeFilter(e.target.value as 'all' | 'pdf' | 'image')}
                  className="px-3 py-1.5 bg-slate-50 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 focus:outline-hidden"
                >
                  <option value="all">All Files</option>
                  <option value="pdf">PDF Only</option>
                  <option value="image">Image Only</option>
                </select>

                {(historySearch || historyTypeFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setHistorySearch('');
                      setHistoryTypeFilter('all');
                    }}
                    className="px-2.5 py-1.5 text-xs font-semibold text-gray-600 hover:text-gray-900 bg-gray-100 hover:bg-gray-200 rounded-xl transition"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto border border-gray-200/80 rounded-xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-gray-50 text-[11px] font-bold text-gray-500 uppercase tracking-wider border-b border-gray-200">
                    <th className="py-2.5 px-3">Recipient</th>
                    <th className="py-2.5 px-3">Event / Credential</th>
                    <th className="py-2.5 px-3">Certificate ID</th>
                    <th className="py-2.5 px-3">File</th>
                    <th className="py-2.5 px-3">Issued Date</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-gray-400">
                        {readymadeHistory.length === 0
                          ? 'No readymade certificates uploaded yet.'
                          : 'No sent readymade certificates match your search.'}
                      </td>
                    </tr>
                  ) : (
                    filteredHistory.map(cert => {
                      const verifyUrl = `${origin}/verify/${cert.certificateId}`;
                      return (
                        <tr key={cert.certificateId} className="hover:bg-gray-50/70">
                          <td className="py-2.5 px-3">
                            <span className="font-bold text-gray-900 block">{cert.studentName}</span>
                            <span className="text-[11px] text-gray-500">{cert.college}</span>
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="font-medium text-gray-800 block">{cert.initiativeName}</span>
                            <span className="text-[10px] text-blue-600">
                              {parseIssuingOrganization(cert.issuingOrganization || cert.programName).displayName}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center space-x-1.5">
                              <span className="font-mono font-bold text-blue-700">
                                {cert.certificateId}
                              </span>
                              <button
                                type="button"
                                onClick={() => copyText(`hist_id_${cert.certificateId}`, cert.certificateId)}
                                className="p-1 text-gray-400 hover:text-blue-600 rounded"
                                title="Copy Certificate ID"
                              >
                                {copiedKey === `hist_id_${cert.certificateId}` ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 uppercase">
                              {cert.readymadeFileType || 'file'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-gray-600">{cert.participationDate}</td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="flex items-center justify-end space-x-1.5">
                              <button
                                type="button"
                                onClick={() => copyText(`hist_url_${cert.certificateId}`, verifyUrl)}
                                className="px-2 py-1 bg-slate-100 hover:bg-blue-50 text-gray-700 hover:text-blue-700 rounded-lg text-[11px] font-semibold transition flex items-center space-x-1"
                                title="Copy Verification Link"
                              >
                                {copiedKey === `hist_url_${cert.certificateId}` ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Link2 className="w-3 h-3" />
                                )}
                                <span>
                                  {copiedKey === `hist_url_${cert.certificateId}` ? 'Copied' : 'Copy Link'}
                                </span>
                              </button>

                              <a
                                href={verifyUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg text-[11px] font-semibold transition inline-flex items-center space-x-1"
                                title="Open Verification Page (with Verified On & LinkedIn)"
                              >
                                <Linkedin className="w-3 h-3" />
                                <span>Verify</span>
                              </a>

                              {cert.readymadeFileDataUrl && (
                                <button
                                  type="button"
                                  onClick={() => setPreviewCert(cert)}
                                  className="p-1.5 text-gray-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition"
                                  title="Preview Uploaded Certificate"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {cert.readymadeFileDataUrl && (
                                <button
                                  type="button"
                                  onClick={() => downloadCertificatePdf(cert)}
                                  className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition"
                                  title="Download Original File"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => setEditingCert(cert)}
                                className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[11px] font-semibold inline-flex items-center space-x-1 transition"
                                title="Edit Certificate Information or Replace File"
                              >
                                <Edit className="w-3 h-3" />
                                <span>Edit</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* Expandable Full Output Preview Modal */}
      {isFullPreviewOpen && uploadedFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-gray-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-gray-900 truncate">
                  Full Certificate Preview &bull; {uploadedFile.fileName}
                </h4>
                <p className="text-[11px] text-gray-500">
                  Format: <strong>{uploadedFile.fileType === 'image' ? 'JPG Image' : 'PDF Document'}</strong>
                  {sourcePdf
                    ? ` • ${
                        selectedPdfPage === 'all'
                          ? `All ${sourcePdf.pageCount} Pages`
                          : `Page ${selectedPdfPage} of ${sourcePdf.pageCount}`
                      }`
                    : ''}
                  {' '}• Size: {uploadedFile.sizeKb} KB • Recipient: {studentName || 'Not set'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsFullPreviewOpen(false)}
                className="p-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 transition"
                title="Close Full Preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center">
              {uploadedFile.fileType === 'image' ? (
                <img
                  src={uploadedFile.fileDataUrl}
                  alt="Full Size Certificate Preview"
                  className="max-w-full max-h-[75vh] object-contain rounded-xl shadow-md bg-white"
                />
              ) : activeVisualPreviews.length > 0 && pdfPreviewViewMode === 'visual' ? (
                <div className="w-full max-w-4xl space-y-4">
                  {activeVisualPreviews.map(pg => (
                    <img
                      key={pg.pageNumber}
                      src={pg.previewDataUrl}
                      alt={`Full PDF Page ${pg.pageNumber}`}
                      className="w-full h-auto object-contain rounded-xl shadow-md bg-white"
                    />
                  ))}
                </div>
              ) : (
                <iframe
                  src={uploadedFile.fileDataUrl}
                  title="Full PDF Preview"
                  className="w-full h-[75vh] rounded-xl border border-gray-200 bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Preview Modal for History Item */}
      {previewCert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-4xl w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-gray-100">
              <div>
                <h4 className="text-sm font-bold text-gray-900">
                  {previewCert.studentName} &bull; {previewCert.certificateId}
                </h4>
                <p className="text-[11px] text-gray-500">
                  {previewCert.initiativeName} ({previewCert.readymadeFileName})
                </p>
              </div>
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => downloadCertificatePdf(previewCert)}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold flex items-center space-x-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewCert(null)}
                  className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-xs font-semibold"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="w-full aspect-[1.414/1] bg-slate-50 rounded-xl overflow-hidden border border-gray-200">
              {previewCert.readymadeFileType === 'image' ? (
                <img
                  src={previewCert.readymadeFileDataUrl}
                  alt={previewCert.studentName}
                  className="w-full h-full object-contain"
                />
              ) : (
                <iframe
                  src={previewCert.readymadeFileDataUrl}
                  title={previewCert.certificateId}
                  className="w-full h-full border-0"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Readymade Certificate Modal */}
      <EditCertificateModal
        isOpen={!!editingCert}
        certificate={editingCert}
        linkedStudent={
          editingCert
            ? students.find(s => s.id === editingCert.studentId) || null
            : null
        }
        actorUid={actorUid}
        actorEmail={actorEmail}
        actorRole={actorRole}
        onClose={() => setEditingCert(null)}
        onSaved={(updated) => {
          setReadymadeHistory(prev =>
            prev.map(c => (c.certificateId === updated.certificateId ? updated : c))
          );
        }}
      />
    </div>
  );
};
