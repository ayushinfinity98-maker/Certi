import React, { useEffect, useState } from 'react';
import { Certificate } from '../types';
import { getCertificateForVerification } from '../services/dataService';
import {
  ShieldCheck,
  ShieldAlert,
  Award,
  Calendar,
  School,
  Search,
  ArrowLeft,
  Download,
  CheckCircle2,
  Copy,
  Check,
  ExternalLink,
  Link2,
  Clock,
  Linkedin
} from 'lucide-react';
import { downloadCertificatePdf } from '../utils/certificatePdf';
import { CertificateTemplate } from './CertificateTemplate';
import { BrandLogo } from './BrandLogo';
import {
  DEFAULT_ISSUING_ORGANIZATION_URL,
  buildLinkedInCertificationUrl,
  parseIssuingOrganization
} from '../utils/linkedinOrg';

interface VerificationPageProps {
  initialCertId?: string;
  onBackToApp?: () => void;
}

function formatReadableDate(isoOrDate?: string): string {
  if (!isoOrDate) return 'N/A';
  const parsed = new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return isoOrDate;
  return parsed.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
}

function parseIssueYearMonth(dateStr?: string, fallbackIso?: string): { year: string; month: string } {
  const candidate = dateStr || fallbackIso || '';
  const match = candidate.match(/^(\d{4})-(\d{1,2})/);
  if (match) {
    return {
      year: match[1],
      month: String(Number(match[2]))
    };
  }
  const d = new Date(candidate || Date.now());
  if (!Number.isNaN(d.getTime())) {
    return {
      year: String(d.getFullYear()),
      month: String(d.getMonth() + 1)
    };
  }
  const now = new Date();
  return {
    year: String(now.getFullYear()),
    month: String(now.getMonth() + 1)
  };
}

async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const VerificationPage: React.FC<VerificationPageProps> = ({
  initialCertId,
  onBackToApp
}) => {
  const [certIdQuery, setCertIdQuery] = useState(initialCertId || '');
  const [certificate, setCertificate] = useState<Certificate | null>(null);
  const [verifiedAt, setVerifiedAt] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [showFullCertificate, setShowFullCertificate] = useState(Boolean(initialCertId));
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (initialCertId) {
      setCertIdQuery(initialCertId);
      setShowFullCertificate(true);
      handleLookup(initialCertId);
    }
  }, [initialCertId]);

  const handleLookup = async (id: string) => {
    if (!id.trim()) return;
    setIsLoading(true);
    setSearched(true);
    setVerifiedAt('');
    try {
      const found = await getCertificateForVerification(id.trim());
      setCertificate(found);
      if (found) {
        setVerifiedAt(new Date().toISOString());
      }
    } catch (err) {
      console.error('Verification error:', err);
      setCertificate(null);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleLookup(certIdQuery);
  };

  const copyText = async (key: string, value: string) => {
    if (!value) return;
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(prev => (prev === key ? null : prev)), 2200);
    }
  };

  const origin =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'https://google-student-ambassador-2026.web.app';

  const verificationUrl = certificate
    ? `${origin}/verify/${certificate.certificateId}`
    : '';

  const canDisplayVisual = certificate
    ? !certificate.isReadymade || Boolean(certificate.readymadeFileDataUrl)
    : false;

  const { year: issueYear, month: issueMonth } = certificate
    ? parseIssueYearMonth(certificate.participationDate, certificate.issuedAt)
    : { year: '', month: '' };

  const issuingOrg = parseIssuingOrganization(
    certificate?.issuingOrganization || DEFAULT_ISSUING_ORGANIZATION_URL
  );

  const linkedInAddUrl = certificate
    ? buildLinkedInCertificationUrl({
        credentialName: certificate.initiativeName || certificate.programName,
        issuingOrganization: certificate.issuingOrganization || DEFAULT_ISSUING_ORGANIZATION_URL,
        issueYear,
        issueMonth,
        certId: certificate.certificateId,
        certUrl: verificationUrl
      })
    : '';

  const verifiedOnDateFormatted = verifiedAt ? formatReadableDate(verifiedAt) : '';
  const verifiedOnTimeFormatted = verifiedAt
    ? new Date(verifiedAt).toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit'
      })
    : '';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
      {/* Top Header */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-30 shadow-xs">
        <div className="max-w-6xl mx-auto px-4 py-3 sm:px-6 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <BrandLogo size="md" />
            <div className="h-5 w-[1px] bg-gray-300" />
            <span className="text-xs sm:text-sm font-semibold text-gray-700">
              Certificate Verification Portal
            </span>
          </div>

          {onBackToApp && (
            <button
              onClick={onBackToApp}
              className="inline-flex items-center px-3 py-1.5 text-xs font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition"
            >
              <ArrowLeft className="w-3.5 h-3.5 mr-1" />
              Ambassador Portal
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-4xl w-full mx-auto px-4 py-8 flex-1 flex flex-col justify-center">
        {/* Search bar */}
        <div className="text-center mb-8">
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 mb-3">
            <Award className="w-3.5 h-3.5 mr-1.5 text-blue-600" />
            Campus Ambassador System
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 tracking-tight">
            Verify Certificate Authenticity
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 mt-1 max-w-lg mx-auto">
            Enter the unique Certificate ID printed on the certificate or encoded in the verification QR code.
          </p>

          <form onSubmit={handleSubmit} className="mt-6 max-w-md mx-auto flex space-x-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={certIdQuery}
                onChange={(e) => setCertIdQuery(e.target.value.toUpperCase())}
                placeholder="e.g. GSAP-2026-CA001-A9F82"
                className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-300 rounded-xl text-xs sm:text-sm font-mono tracking-wider focus:ring-2 focus:ring-blue-500 focus:outline-hidden shadow-xs"
              />
            </div>
            <button
              type="submit"
              disabled={isLoading || !certIdQuery.trim()}
              className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs sm:text-sm font-bold shadow-xs transition disabled:opacity-50"
            >
              {isLoading ? 'Verifying...' : 'Verify'}
            </button>
          </form>
        </div>

        {/* Result Area */}
        {isLoading && (
          <div className="flex flex-col items-center justify-center p-12 bg-white rounded-2xl border border-gray-200 shadow-sm">
            <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs text-gray-500 mt-4 font-medium">
              Checking cryptographic certificate registry...
            </p>
          </div>
        )}

        {!isLoading && searched && !certificate && (
          <div className="p-8 bg-white rounded-2xl border border-red-200 shadow-xs text-center space-y-3">
            <div className="w-12 h-12 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-gray-900">
              Certificate Not Found
            </h2>
            <p className="text-xs sm:text-sm text-gray-500 max-w-md mx-auto">
              No official record matches the certificate ID <span className="font-mono font-semibold text-gray-800">&quot;{certIdQuery}&quot;</span>. Please ensure the identifier is typed correctly.
            </p>
          </div>
        )}

        {!isLoading && certificate && (
          <div className="bg-white rounded-2xl border border-gray-200 shadow-lg overflow-hidden animate-in fade-in duration-300">
            {/* Status Banner */}
            <div className={`p-4 sm:p-5 flex items-center justify-between flex-wrap gap-3 ${
              certificate.status === 'valid'
                ? 'bg-emerald-50 border-b border-emerald-100'
                : 'bg-amber-50 border-b border-amber-100'
            }`}>
              <div className="flex items-center space-x-3">
                {certificate.status === 'valid' ? (
                  <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-xs">
                    <ShieldCheck className="w-6 h-6" />
                  </div>
                ) : (
                  <div className="w-10 h-10 rounded-full bg-amber-600 text-white flex items-center justify-center shadow-xs">
                    <ShieldAlert className="w-6 h-6" />
                  </div>
                )}
                <div>
                  <div className="flex items-center flex-wrap gap-2">
                    <h2 className="text-base sm:text-lg font-bold text-gray-900">
                      {certificate.status === 'valid' ? 'Valid & Authentic Certificate' : 'Certificate Revoked'}
                    </h2>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                      certificate.status === 'valid'
                        ? 'bg-emerald-200 text-emerald-900'
                        : 'bg-amber-200 text-amber-900'
                    }`}>
                      {certificate.status}
                    </span>
                    {certificate.isReadymade && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-blue-100 text-blue-800">
                        Verified Original Upload
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-600 mt-0.5">
                    <span className="font-mono">ID: {certificate.certificateId}</span>
                    {verifiedOnDateFormatted && (
                      <span className="inline-flex items-center font-semibold text-emerald-800">
                        <Clock className="w-3 h-3 mr-1 text-emerald-600" />
                        Verified On: {verifiedOnDateFormatted} ({verifiedOnTimeFormatted})
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center space-x-2">
                {canDisplayVisual && (
                  <button
                    type="button"
                    onClick={() => setShowFullCertificate(!showFullCertificate)}
                    className="px-3 py-1.5 bg-white text-gray-700 hover:bg-gray-50 text-xs font-semibold rounded-lg border border-gray-300 shadow-2xs transition"
                  >
                    {showFullCertificate ? 'Hide Visual' : 'View Visual Certificate'}
                  </button>
                )}
                {canDisplayVisual && (
                  <button
                    type="button"
                    onClick={() => downloadCertificatePdf(certificate)}
                    className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-2xs transition flex items-center"
                  >
                    <Download className="w-3.5 h-3.5 mr-1" />
                    {certificate.isReadymade && certificate.readymadeFileType === 'image'
                      ? 'Download Image'
                      : 'Download PDF'}
                  </button>
                )}
              </div>
            </div>

            {/* Public Verified Attributes (Guaranteed ZERO Student Email or Private PII) */}
            <div className="p-6 sm:p-8 space-y-6">
              {/* Highlighted Certificate ID, Verification Link & Verified On Date */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-200 flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider block">
                      Certificate ID
                    </span>
                    <p className="text-xs sm:text-sm font-mono font-bold text-gray-900 truncate mt-0.5">
                      {certificate.certificateId}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('certId', certificate.certificateId)}
                    className="px-2.5 py-1.5 bg-white hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-[11px] font-bold transition shrink-0 inline-flex items-center space-x-1"
                    title="Copy Certificate ID"
                  >
                    {copiedKey === 'certId' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy ID</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider block">
                    Verified On
                  </span>
                  <p className="text-xs sm:text-sm font-bold text-emerald-950 mt-0.5">
                    {verifiedOnDateFormatted || formatReadableDate(new Date().toISOString())}
                  </p>
                  <span className="text-[10px] text-emerald-700 block mt-0.5">
                    Live Registry Check ({verifiedOnTimeFormatted || 'Active'})
                  </span>
                </div>

                <div className="p-4 rounded-xl bg-indigo-50/70 border border-indigo-200 flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <span className="text-[10px] font-bold text-indigo-700 uppercase tracking-wider block">
                      Verification Link
                    </span>
                    <p className="text-[11px] font-mono text-indigo-950 truncate mt-0.5">
                      {verificationUrl}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('verifyUrl', verificationUrl)}
                    className="px-2.5 py-1.5 bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-[11px] font-bold transition shrink-0 inline-flex items-center space-x-1"
                    title="Copy Verification Link"
                  >
                    {copiedKey === 'verifyUrl' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Copied!</span>
                      </>
                    ) : (
                      <>
                        <Link2 className="w-3.5 h-3.5" />
                        <span>Copy Link</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Visual Certificate Preview */}
              {showFullCertificate && canDisplayVisual && (
                <div className="p-4 sm:p-6 bg-slate-100 rounded-2xl border border-gray-200">
                  <CertificateTemplate certificate={certificate} showActions={false} />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-100">
                  <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-1">
                    Student Full Name
                  </span>
                  <p className="text-base sm:text-lg font-bold text-gray-900">
                    {certificate.studentName}
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-100">
                  <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-1">
                    Initiative / Event
                  </span>
                  <p className="text-base sm:text-lg font-bold text-blue-600">
                    {certificate.initiativeName}
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-100">
                  <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-1">
                    Institution &amp; Semester
                  </span>
                  <p className="text-sm font-semibold text-gray-800 flex items-center mt-1">
                    <School className="w-4 h-4 mr-1.5 text-gray-400" />
                    {certificate.college} ({certificate.semester})
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-100">
                  <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-1">
                    Participation / Issue Date
                  </span>
                  <p className="text-sm font-semibold text-gray-800 flex items-center mt-1">
                    <Calendar className="w-4 h-4 mr-1.5 text-gray-400" />
                    {certificate.participationDate}
                    {certificate.issuedAt && (
                      <span className="text-xs font-normal text-gray-500 ml-2">
                        (Issued {formatReadableDate(certificate.issuedAt)})
                      </span>
                    )}
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-100 sm:col-span-2">
                  <span className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-1">
                    Issuing Authority &amp; Program
                  </span>
                  <div className="flex items-center justify-between mt-1">
                    <div>
                      <p className="text-sm font-bold text-gray-900">
                        {certificate.caName}
                      </p>
                      <p className="text-xs text-blue-600 font-medium">
                        Campus Ambassador ({certificate.caId}) &bull; {issuingOrg.displayName}
                      </p>
                      {issuingOrg.companyUrl && (
                        <a
                          href={issuingOrg.companyUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] text-[#0A66C2] hover:underline inline-flex items-center space-x-1 mt-0.5"
                        >
                          <span>{issuingOrg.companyUrl}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    {certificate.signatureUrl && (
                      <div className="h-10 border-l border-gray-200 pl-4 flex items-center">
                        <img
                          src={certificate.signatureUrl}
                          alt="Signature"
                          className="max-h-8 object-contain"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* LinkedIn Credential Ready Card */}
              {certificate.status === 'valid' && (
                <div className="p-5 rounded-2xl bg-gradient-to-br from-[#0A66C2]/5 via-blue-50/60 to-slate-50 border border-[#0A66C2]/25 space-y-4">
                  <div className="flex items-center justify-between flex-wrap gap-3">
                    <div className="flex items-center space-x-2.5">
                      <div className="w-9 h-9 rounded-xl bg-[#0A66C2] text-white flex items-center justify-center shadow-xs">
                        <Linkedin className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-gray-900">
                          Add to LinkedIn Profile (Licenses &amp; Certifications)
                        </h3>
                        <p className="text-[11px] text-gray-600">
                          Use these verified credential details on LinkedIn with your live Verification Link &amp; Verified On date.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center space-x-2">
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            'linkedinAll',
                            `Name: ${certificate.initiativeName}\nIssuing Organization: ${issuingOrg.displayName}${issuingOrg.companyUrl ? ` (${issuingOrg.companyUrl})` : ''}\nIssue Date: ${certificate.participationDate}\nVerified On: ${verifiedOnDateFormatted}\nCredential ID: ${certificate.certificateId}\nCredential URL: ${verificationUrl}`
                          )
                        }
                        className="px-3 py-1.5 bg-white hover:bg-gray-50 text-gray-700 border border-gray-300 rounded-xl text-xs font-semibold transition flex items-center space-x-1"
                      >
                        {copiedKey === 'linkedinAll' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Copied All!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy Details</span>
                          </>
                        )}
                      </button>

                      <a
                        href={linkedInAddUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-4 py-1.5 bg-[#0A66C2] hover:bg-[#004182] text-white rounded-xl text-xs font-bold shadow-xs transition inline-flex items-center space-x-1.5"
                      >
                        <Linkedin className="w-3.5 h-3.5" />
                        <span>Add to LinkedIn</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                    <div className="p-2.5 bg-white rounded-xl border border-gray-200/80">
                      <span className="text-[10px] font-bold text-gray-400 uppercase block">Credential Name</span>
                      <span className="font-semibold text-gray-900 line-clamp-1">{certificate.initiativeName}</span>
                    </div>
                    <div className="p-2.5 bg-white rounded-xl border border-gray-200/80">
                      <span className="text-[10px] font-bold text-gray-400 uppercase block">Issuing Organization</span>
                      <span className="font-semibold text-gray-900 line-clamp-1">{issuingOrg.displayName}</span>
                      {issuingOrg.companyUrl && (
                        <a
                          href={issuingOrg.companyUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[10px] text-[#0A66C2] hover:underline truncate block mt-0.5"
                        >
                          {issuingOrg.companyUrl}
                        </a>
                      )}
                    </div>
                    <div className="p-2.5 bg-white rounded-xl border border-gray-200/80">
                      <span className="text-[10px] font-bold text-gray-400 uppercase block">Credential ID</span>
                      <span className="font-mono font-bold text-blue-700 line-clamp-1">{certificate.certificateId}</span>
                    </div>
                    <div className="p-2.5 bg-white rounded-xl border border-gray-200/80">
                      <span className="text-[10px] font-bold text-gray-400 uppercase block">Verified On</span>
                      <span className="font-semibold text-emerald-700 line-clamp-1">{verifiedOnDateFormatted}</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Privacy disclaimer */}
              <div className="p-3 bg-blue-50/60 rounded-xl border border-blue-100 flex items-center space-x-2 text-xs text-blue-800">
                <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
                <span>
                  Privacy Protected: Personal contact information and emails are redacted in compliance with security guidelines.
                </span>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-gray-200 py-4 text-center text-xs text-gray-500">
        Campus Ambassador System &bull; Official Digital Verification Service
      </footer>
    </div>
  );
};
