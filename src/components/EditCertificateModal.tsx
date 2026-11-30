import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Save,
  RefreshCw,
  Award,
  CheckCircle2,
  AlertCircle,
  Plus,
  Trash2,
  Upload,
  FileText,
  Image as ImageIcon,
  Mail
} from 'lucide-react';
import { Certificate, Student } from '../types';
import { updateCertificateDetails } from '../services/dataService';
import { DEFAULT_ISSUING_ORGANIZATION_URL, parseIssuingOrganization } from '../utils/linkedinOrg';

interface EditCertificateModalProps {
  isOpen: boolean;
  certificate: Certificate | null;
  linkedStudent?: Student | null;
  actorUid: string;
  actorEmail: string;
  actorRole: 'admin' | 'ca';
  onClose: () => void;
  onSaved?: (updated: Certificate) => void;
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

export const EditCertificateModal: React.FC<EditCertificateModalProps> = ({
  isOpen,
  certificate,
  linkedStudent,
  actorUid,
  actorEmail,
  actorRole,
  onClose,
  onSaved
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [studentName, setStudentName] = useState('');
  const [initiativeName, setInitiativeName] = useState('');
  const [college, setCollege] = useState('');
  const [semester, setSemester] = useState('');
  const [participationDate, setParticipationDate] = useState('');
  const [caName, setCaName] = useState('');
  const [programName, setProgramName] = useState('');
  const [issuingOrganization, setIssuingOrganization] = useState(DEFAULT_ISSUING_ORGANIZATION_URL);
  const [status, setStatus] = useState<'valid' | 'revoked'>('valid');
  const [customEntries, setCustomEntries] = useState<Array<{ key: string; value: string }>>([]);

  const [replacementFile, setReplacementFile] = useState<{
    fileType: 'pdf' | 'image';
    fileMime: string;
    fileName: string;
    fileDataUrl: string;
    sizeKb: number;
  } | null>(null);

  const [resendEmail, setResendEmail] = useState(false);
  const [recipientEmail, setRecipientEmail] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!certificate || !isOpen) return;
    setStudentName(certificate.studentName || '');
    setInitiativeName(certificate.initiativeName || '');
    setCollege(certificate.college || '');
    setSemester(certificate.semester || 'N/A');
    setParticipationDate(certificate.participationDate || '');
    setCaName(certificate.caName || '');
    setProgramName(certificate.programName || 'Google Student Ambassador Program 2026');
    setIssuingOrganization(certificate.issuingOrganization || DEFAULT_ISSUING_ORGANIZATION_URL);
    setStatus(certificate.status === 'revoked' ? 'revoked' : 'valid');

    const entries = Object.entries(certificate.customFields || {}).map(([key, value]) => ({
      key,
      value: String(value ?? '')
    }));
    setCustomEntries(entries);
    setReplacementFile(null);
    setResendEmail(false);
    setRecipientEmail(linkedStudent?.email || '');
    setErrorMsg(null);
    setSuccessMsg(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [certificate?.certificateId, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSaving, onClose]);

  if (!isOpen || !certificate) return null;

  const handleFileReplace = async (file: File) => {
    setErrorMsg(null);
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(file.name);
    if (!isPdf && !isImage) {
      setErrorMsg('Please select a PDF (.pdf) or Image (.png, .jpg, .webp) file.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setErrorMsg('File size must be under 8 MB.');
      return;
    }

    try {
      const rawDataUrl = await readFileAsDataUrl(file);
      if (isImage) {
        const optimized = await optimizeImageIfNeeded(rawDataUrl, file.type || 'image/png');
        setReplacementFile({
          fileType: 'image',
          fileMime: optimized.mimeType,
          fileName: file.name,
          fileDataUrl: optimized.dataUrl,
          sizeKb: Math.round((optimized.dataUrl.length * 0.75) / 1024)
        });
      } else {
        setReplacementFile({
          fileType: 'pdf',
          fileMime: 'application/pdf',
          fileName: file.name,
          fileDataUrl: rawDataUrl,
          sizeKb: Math.round(file.size / 1024)
        });
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed reading file.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!studentName.trim()) {
      setErrorMsg('Student Full Name cannot be empty.');
      return;
    }
    if (!initiativeName.trim()) {
      setErrorMsg('Initiative / Event Name cannot be empty.');
      return;
    }
    if (!caName.trim()) {
      setErrorMsg('Campus Ambassador / Signatory Name cannot be empty.');
      return;
    }
    if (resendEmail && !recipientEmail.trim()) {
      setErrorMsg('Please enter the recipient email address to re-send the updated certificate.');
      return;
    }

    const customFieldsRecord: Record<string, string> = {};
    customEntries.forEach(({ key, value }) => {
      const k = key.trim();
      if (k) {
        customFieldsRecord[k] = value.trim();
      }
    });

    setIsSaving(true);
    try {
      const res = await updateCertificateDetails(
        certificate.certificateId,
        {
          studentName: studentName.trim(),
          initiativeName: initiativeName.trim(),
          college: college.trim() || 'Independent / Campus',
          semester: semester.trim() || 'N/A',
          participationDate: participationDate.trim() || certificate.participationDate,
          caName: caName.trim(),
          programName: programName.trim() || 'Google Student Ambassador Program 2026',
          issuingOrganization: issuingOrganization.trim() || DEFAULT_ISSUING_ORGANIZATION_URL,
          status,
          customFields: customFieldsRecord,
          ...(replacementFile
            ? {
                readymadeFileType: replacementFile.fileType,
                readymadeFileMime: replacementFile.fileMime,
                readymadeFileName: replacementFile.fileName,
                readymadeFileDataUrl: replacementFile.fileDataUrl
              }
            : {})
        },
        actorUid,
        actorEmail,
        actorRole,
        {
          resendEmail,
          recipientEmail: recipientEmail.trim()
        }
      );

      let notice = 'Certificate details updated! The verification link and linked student record now reflect the corrected information.';
      if (res.emailResult?.success) {
        notice = 'Certificate updated and re-sent via email with the corrected details!';
      } else if (res.emailResult?.queued) {
        notice = 'Certificate updated and re-send email queued in the Admin Email Queue.';
      } else if (res.emailResult && !res.emailResult.success && res.emailResult.error) {
        notice = `Certificate updated, but email dispatch failed: ${res.emailResult.error}`;
      }

      setSuccessMsg(notice);
      if (onSaved) {
        onSaved(res.certificate);
      }
      if (!res.emailResult || res.emailResult.success || res.emailResult.queued) {
        setTimeout(() => {
          onClose();
        }, 650);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update certificate information.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) {
          onClose();
        }
      }}
    >
      <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-gray-100 space-y-4 my-6 max-h-[92vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-gray-100">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 bg-blue-50 text-blue-600 rounded-xl border border-blue-100">
              <Award className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-gray-900">
                Edit Certificate Information
              </h3>
              <p className="text-xs text-gray-500 font-mono">
                ID: {certificate.certificateId}
                {certificate.isReadymade && ' • Readymade Upload'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Student Full Name *
              </label>
              <input
                type="text"
                required
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Initiative / Event / Course *
              </label>
              <input
                type="text"
                required
                value={initiativeName}
                onChange={(e) => setInitiativeName(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                College / Institution *
              </label>
              <input
                type="text"
                required
                value={college}
                onChange={(e) => setCollege(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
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
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Participation / Issue Date *
              </label>
              <input
                type="text"
                required
                value={participationDate}
                onChange={(e) => setParticipationDate(e.target.value)}
                placeholder="YYYY-MM-DD"
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Signatory / Campus Ambassador Name *
              </label>
              <input
                type="text"
                required
                value={caName}
                onChange={(e) => setCaName(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Program Name (Certificate Text)
              </label>
              <input
                type="text"
                value={programName}
                onChange={(e) => setProgramName(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Issuing Organization (Name or LinkedIn URL)
              </label>
              <input
                type="text"
                value={issuingOrganization}
                onChange={(e) => setIssuingOrganization(e.target.value)}
                placeholder="Organization name or https://www.linkedin.com/company/googlegemini/"
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
              />
              <span className="text-[10px] text-blue-700 block mt-0.5">
                LinkedIn Organization Name: <span className="font-semibold">{parseIssuingOrganization(issuingOrganization).displayName}</span>
              </span>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-gray-700 mb-1">
                Certificate Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'valid' | 'revoked')}
                className="w-full px-3 py-2 border border-gray-300 rounded-xl text-xs bg-white focus:ring-2 focus:ring-blue-500 focus:outline-hidden"
              >
                <option value="valid">Valid (Authentic)</option>
                <option value="revoked">Revoked</option>
              </select>
            </div>
          </div>

          {/* Custom Fields Section */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-gray-700 uppercase tracking-wider">
                Custom Placeholder / Form Fields
              </span>
              <button
                type="button"
                onClick={() => setCustomEntries(prev => [...prev, { key: '', value: '' }])}
                className="px-2.5 py-1 bg-white hover:bg-blue-50 text-blue-600 border border-blue-200 rounded-lg text-[11px] font-semibold inline-flex items-center space-x-1"
              >
                <Plus className="w-3 h-3" />
                <span>Add Field</span>
              </button>
            </div>

            {customEntries.length === 0 ? (
              <p className="text-[11px] text-gray-400">
                No extra custom fields on this certificate.
              </p>
            ) : (
              <div className="space-y-2">
                {customEntries.map((entry, idx) => (
                  <div key={idx} className="flex items-center space-x-2">
                    <input
                      type="text"
                      value={entry.key}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCustomEntries(prev =>
                          prev.map((item, i) => (i === idx ? { ...item, key: val } : item))
                        );
                      }}
                      placeholder="Field Key (e.g. track)"
                      className="w-2/5 px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg text-xs font-mono"
                    />
                    <input
                      type="text"
                      value={entry.value}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCustomEntries(prev =>
                          prev.map((item, i) => (i === idx ? { ...item, value: val } : item))
                        );
                      }}
                      placeholder="Field Value"
                      className="flex-1 px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setCustomEntries(prev => prev.filter((_, i) => i !== idx))
                      }
                      className="p-1.5 text-gray-400 hover:text-red-600 rounded-lg"
                      title="Remove field"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Readymade File Replacement (only shown for readymade certificates) */}
          {certificate.isReadymade && (
            <div className="p-3.5 bg-indigo-50/60 border border-indigo-200 rounded-xl space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-indigo-950">
                  Replace Uploaded File (Optional — keeps same Certificate ID &amp; Link)
                </span>
                {replacementFile && (
                  <button
                    type="button"
                    onClick={() => setReplacementFile(null)}
                    className="text-[11px] font-semibold text-red-600 hover:underline"
                  >
                    Undo Replace
                  </button>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,application/pdf,image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileReplace(f);
                  e.target.value = '';
                }}
                className="hidden"
              />

              <div className="flex items-center justify-between gap-2 bg-white p-2.5 rounded-xl border border-indigo-200 text-xs">
                <div className="flex items-center space-x-2 min-w-0">
                  {(replacementFile?.fileType || certificate.readymadeFileType) === 'image' ? (
                    <ImageIcon className="w-4 h-4 text-indigo-600 shrink-0" />
                  ) : (
                    <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                  )}
                  <span className="truncate font-medium text-gray-800">
                    {replacementFile
                      ? `New: ${replacementFile.fileName} (${replacementFile.sizeKb} KB)`
                      : `Current: ${certificate.readymadeFileName || 'Uploaded Certificate'}`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold inline-flex items-center space-x-1 shrink-0"
                >
                  <Upload className="w-3 h-3" />
                  <span>Choose New File</span>
                </button>
              </div>
            </div>
          )}

          {/* Optional Re-send Email */}
          <div className="p-3.5 bg-purple-50/50 border border-purple-200 rounded-xl space-y-2">
            <label className="flex items-center space-x-2 text-xs font-semibold text-gray-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={resendEmail}
                onChange={(e) => setResendEmail(e.target.checked)}
                className="rounded text-purple-600 focus:ring-purple-500 w-4 h-4"
              />
              <Mail className="w-3.5 h-3.5 text-purple-600" />
              <span>Save &amp; re-send corrected certificate email to student</span>
            </label>

            {resendEmail && (
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">
                  Recipient Student Email *
                </label>
                <input
                  type="email"
                  required={resendEmail}
                  value={recipientEmail}
                  onChange={(e) => setRecipientEmail(e.target.value)}
                  placeholder="student@university.edu"
                  className="w-full px-3 py-1.5 bg-white border border-purple-200 rounded-xl text-xs focus:ring-2 focus:ring-purple-500 focus:outline-hidden"
                />
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start space-x-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-start space-x-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="flex items-center justify-end space-x-2 pt-2 border-t border-gray-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-semibold transition"
            >
              {successMsg ? 'Done' : 'Cancel'}
            </button>

            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition inline-flex items-center space-x-1.5 disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving Changes...</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Certificate Changes</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
