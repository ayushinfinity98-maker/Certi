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
  Mail,
  Eye,
  Trash2,
  Download,
  Linkedin,
  UserCheck,
  Edit,
  Search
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
import { MAIN_ADMIN_EMAIL } from '../services/googleWorkspaceAuth';
import { DEFAULT_ISSUING_ORGANIZATION_URL, parseIssuingOrganization } from '../utils/linkedinOrg';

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

function generateCertCode(caId: string): string {
  const cleanCa = (caId || 'RM').replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || 'RM';
  const rand = Math.random().toString(36).substring(2, 7).toUpperCase();
  return `GSAP-2026-${cleanCa}-${rand}`;
}

async function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read uploaded file.'));
    reader.readAsDataURL(file);
  });
}

async function optimizeImageIfNeeded(dataUrl: string, mimeType: string): Promise<{ dataUrl: string; mimeType: string }> {
  // Keep original untouched if already comfortably below Firestore 1MB limit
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
  const { isAdminGmailConnected } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const [uploadedFile, setUploadedFile] = useState<{
    fileType: 'pdf' | 'image';
    fileMime: string;
    fileName: string;
    fileDataUrl: string;
    sizeKb: number;
  } | null>(null);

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

    if (file.size > 8 * 1024 * 1024) {
      setErrorMsg('File is larger than 8 MB. Please upload a file under 8 MB.');
      return;
    }

    try {
      const rawDataUrl = await readFileAsDataUrl(file);
      if (isImage) {
        const optimized = await optimizeImageIfNeeded(rawDataUrl, file.type || 'image/png');
        setUploadedFile({
          fileType: 'image',
          fileMime: optimized.mimeType,
          fileName: file.name,
          fileDataUrl: optimized.dataUrl,
          sizeKb: Math.round((optimized.dataUrl.length * 0.75) / 1024)
        });
      } else {
        setUploadedFile({
          fileType: 'pdf',
          fileMime: 'application/pdf',
          fileName: file.name,
          fileDataUrl: rawDataUrl,
          sizeKb: Math.round(file.size / 1024)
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!canIssueCertificates) {
      setErrorMsg('Certificate issuance is currently disabled for your account.');
      return;
    }
    if (!uploadedFile) {
      setErrorMsg('Please upload a readymade PDF or Image certificate first.');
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
      // Prepare fresh ID for next upload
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
    setIssuedResult(null);
    setErrorMsg(null);
    setCertificateId(generateCertCode(caId));
  };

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
              Send Readymade Certificate (PDF or Image)
            </h2>
            <p className="text-xs text-gray-500">
              Upload an already-finished certificate with zero editing — attach it directly, generate an official Certificate ID &amp; Verification Link with a live <span className="font-semibold text-emerald-700">Verified On</span> date for LinkedIn credentials.
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          <span
            className={`px-3 py-1 rounded-full text-[11px] font-bold border ${
              isAdminGmailConnected
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            {isAdminGmailConnected
              ? `Direct Send Ready (${MAIN_ADMIN_EMAIL})`
              : 'Queues for Admin Gmail Dispatch'}
          </span>
        </div>
      </div>

      {/* Main Two-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Upload & Recipient Details (6 cols) */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-6 bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs space-y-4"
        >
          {/* Step 1: Upload PDF or Image */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-gray-800 flex items-center justify-between">
              <span>1. Upload Readymade Certificate (PDF / Image) *</span>
              {uploadedFile && (
                <button
                  type="button"
                  onClick={() => setUploadedFile(null)}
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
              className={`border-2 border-dashed rounded-2xl p-5 text-center cursor-pointer transition ${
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
                        {uploadedFile.fileType.toUpperCase()} &bull; {uploadedFile.sizeKb} KB &bull; Ready to send unedited
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 bg-white border border-gray-300 rounded-lg text-[11px] font-semibold text-gray-700 shrink-0">
                    Replace
                  </span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Upload className="w-7 h-7 text-indigo-600 mx-auto" />
                  <p className="text-xs font-bold text-gray-800">
                    Click to upload or drag &amp; drop PDF / PNG / JPG
                  </p>
                  <p className="text-[11px] text-gray-500">
                    No template editing or text overlay will be added to your uploaded file.
                  </p>
                </div>
              )}
            </div>

            {uploadedFile && uploadedFile.fileType === 'pdf' && uploadedFile.fileDataUrl.length > 920_000 && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                Note: This PDF is larger than ~680 KB, so it will be attached directly in the email, while the public Verification Page will verify the Certificate ID, Student Name, and Verified On date without cloud file preview. Keep PDFs under ~680 KB to include public preview/download.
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
                LinkedIn Display Name: <span className="font-semibold">{parseIssuingOrganization(issuingOrganization).displayName}</span>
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
                <label className="text-[11px] font-bold text-blue-950">
                  Certificate ID *
                </label>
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
              Send certificate via email immediately (includes Certificate ID, Verification Link &amp; original uploaded file)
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
              disabled={isSubmitting || !canIssueCertificates}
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
                      ? 'Register & Send Certificate'
                      : 'Register & Generate Verification Link'}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Right Column: Live Unedited Preview & Issued Result Card (6 cols) */}
        <div className="lg:col-span-6 space-y-4">
          {/* Issued Result Banner */}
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
                        ? 'Email sent with your uploaded certificate attached, Certificate ID, and Verification Link.'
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
                    <span className="text-[10px] font-bold text-gray-400 uppercase block">Certificate ID</span>
                    <span className="font-mono font-bold text-blue-700">{issuedResult.certificate.certificateId}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('resId', issuedResult.certificate.certificateId)}
                    className="px-2.5 py-1 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg text-[11px] font-semibold flex items-center space-x-1"
                  >
                    {copiedKey === 'resId' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedKey === 'resId' ? 'Copied' : 'Copy ID'}</span>
                  </button>
                </div>

                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[10px] font-bold text-gray-400 uppercase block">Verification Link (with Verified On Date &amp; LinkedIn)</span>
                    <span className="font-mono text-[11px] text-indigo-700 truncate block">{issuedResult.certificate.verificationUrl}</span>
                  </div>
                  <div className="flex items-center space-x-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyText('resLink', issuedResult.certificate.verificationUrl)}
                      className="px-2.5 py-1 bg-white hover:bg-gray-100 border border-gray-300 rounded-lg text-[11px] font-semibold flex items-center space-x-1"
                    >
                      {copiedKey === 'resLink' ? <Check className="w-3 h-3 text-emerald-600" /> : <Link2 className="w-3 h-3" />}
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

          {/* Unedited File Preview Box */}
          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-gray-800 flex items-center">
                <Eye className="w-4 h-4 text-indigo-600 mr-1.5" />
                Live File Preview (Zero Editing Applied)
              </span>
              {uploadedFile && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                  {uploadedFile.fileType.toUpperCase()} &bull; {uploadedFile.sizeKb} KB
                </span>
              )}
            </div>

            <div className="w-full aspect-[1.414/1] bg-slate-50 border border-gray-200 rounded-xl overflow-hidden flex items-center justify-center">
              {uploadedFile ? (
                uploadedFile.fileType === 'image' ? (
                  <img
                    src={uploadedFile.fileDataUrl}
                    alt="Uploaded Readymade Certificate"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <iframe
                    src={uploadedFile.fileDataUrl}
                    title="Uploaded Readymade PDF Preview"
                    className="w-full h-full border-0"
                  />
                )
              ) : (
                <div className="text-center p-6 space-y-2">
                  <Award className="w-10 h-10 text-gray-300 mx-auto" />
                  <p className="text-xs font-semibold text-gray-500">
                    Upload a PDF or Image certificate on the left to preview it here.
                  </p>
                  <p className="text-[11px] text-gray-400">
                    Your file will be sent and verified exactly as uploaded.
                  </p>
                </div>
              )}
            </div>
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
              {filteredHistory.length !== readymadeHistory.length ? ` of ${readymadeHistory.length}` : ''})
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
                          <span className="font-mono font-bold text-blue-700">{cert.certificateId}</span>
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
                      <td className="py-2.5 px-3 text-gray-600">
                        {cert.participationDate}
                      </td>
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
                            <span>{copiedKey === `hist_url_${cert.certificateId}` ? 'Copied' : 'Copy Link'}</span>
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
