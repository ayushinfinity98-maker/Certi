import { doc, getDoc, setDoc, updateDoc, onSnapshot, Unsubscribe } from 'firebase/firestore';
import { auth, db } from '../firebase/config';
import { EmailTemplate, EmailLog, Certificate, Student } from '../types';
import { generateCertificatePdfBlob } from '../utils/certificatePdf';
import { handleFirestoreError, OperationType } from '../firebase/errors';
import { sendEmailViaGmailApi } from './gmailService';
import {
  MAIN_ADMIN_EMAIL,
  getActiveAdminGmailEmail,
  getWorkspaceAuthToken,
  getWorkspaceAuthorizedEmail,
  isAdminGmailAuthorized,
  isPrivilegedAdminEmail,
  formatPrivilegedAdminEmails
} from './googleWorkspaceAuth';

export const DEFAULT_TEMPLATE_ID = 'default_certificate';
export const OFFICIAL_SENDER_NAME = 'Google Student Ambassador Program 2026';

export const INITIAL_EMAIL_TEMPLATE: EmailTemplate = {
  id: DEFAULT_TEMPLATE_ID,
  subject: 'Google Student Ambassador Program 2026: Certificate of Participation - {{student_name}}',
  body: `Dear {{student_name}},

Congratulations! We are delighted to present you with your official Certificate of Participation for your active and successful contribution to "{{initiative_name}}" conducted at {{college_name}} ({{semester}}) under the Google Student Ambassador Program 2026.

Credential Details:
• Certificate ID: {{certificate_id}}
• Participation Date: {{participation_date}}
• Issuing Campus Ambassador: {{ca_name}}
• Recipient: {{student_name}} ({{student_email}})

Your authentic, digitally-signed PDF certificate is attached to this email. You can also verify or showcase your official certificate online at any time:
{{verification_url}}

Thank you for your passion, curiosity, and commitment to technological innovation!

Warm regards,
{{ca_name}}
Campus Ambassador, Google Student Ambassador Program 2026`,
  footer: 'This is an official communication from the Google Student Ambassador Program 2026. Certificates are cryptographically stamped with unique QR validation identifiers.',
  senderName: OFFICIAL_SENDER_NAME,
  senderEmail: MAIN_ADMIN_EMAIL
};

function normalizeEmailTemplate(data: EmailTemplate): EmailTemplate {
  const effectiveSenderEmail =
    !data.senderEmail || data.senderEmail === 'ambassador-certificates@google-student-ambassador.org'
      ? MAIN_ADMIN_EMAIL
      : data.senderEmail;
  const rawName = (data.senderName || '').replace(/[\r\n]/g, '').trim();
  const effectiveSenderName = !rawName || rawName.includes('@') ? OFFICIAL_SENDER_NAME : rawName;
  return {
    ...data,
    senderName: effectiveSenderName,
    senderEmail: effectiveSenderEmail
  };
}

/**
 * Fetches the active email template from Firestore, or creates the initial template if not present
 */
export async function getActiveEmailTemplate(): Promise<EmailTemplate> {
  try {
    const templateRef = doc(db, 'emailTemplates', DEFAULT_TEMPLATE_ID);
    const snap = await getDoc(templateRef);
    if (snap.exists()) {
      return normalizeEmailTemplate(snap.data() as EmailTemplate);
    }

    if (isPrivilegedAdminEmail(auth.currentUser?.email)) {
      await setDoc(templateRef, {
        ...INITIAL_EMAIL_TEMPLATE,
        updatedAt: new Date().toISOString()
      });
    }
    return INITIAL_EMAIL_TEMPLATE;
  } catch (error) {
    console.warn('Could not read email template, using default fallback:', error);
    return INITIAL_EMAIL_TEMPLATE;
  }
}

/**
 * Real-time subscription to the central email template so changes apply everywhere immediately.
 */
export function subscribeToActiveEmailTemplate(
  onUpdate: (template: EmailTemplate) => void
): Unsubscribe {
  try {
    return onSnapshot(
      doc(db, 'emailTemplates', DEFAULT_TEMPLATE_ID),
      (snap) => {
        if (snap.exists()) {
          onUpdate(normalizeEmailTemplate(snap.data() as EmailTemplate));
        }
      },
      (err) => {
        console.warn('Email template listener warning:', err);
      }
    );
  } catch (err) {
    console.warn('Could not attach emailTemplates listener:', err);
    return () => {};
  }
}

/**
 * Saves/updates the email template in Firestore (Admin only)
 */
export async function updateEmailTemplate(template: EmailTemplate, adminUid: string): Promise<void> {
  const templateRef = doc(db, 'emailTemplates', DEFAULT_TEMPLATE_ID);
  const payload = Object.fromEntries(
    Object.entries({
      ...template,
      id: DEFAULT_TEMPLATE_ID,
      senderName:
        template.senderName?.trim() && !template.senderName.includes('@')
          ? template.senderName.trim()
          : OFFICIAL_SENDER_NAME,
      senderEmail: template.senderEmail || MAIN_ADMIN_EMAIL,
      updatedBy: adminUid,
      updatedAt: new Date().toISOString()
    }).filter(([, v]) => v !== undefined)
  );
  try {
    await setDoc(templateRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `emailTemplates/${DEFAULT_TEMPLATE_ID}`);
  }
}

/**
 * Populates template placeholders with real student and certificate data
 */
export function renderEmailContent(
  template: EmailTemplate,
  student: Student,
  cert: Certificate
): { subject: string; body: string; footer: string } {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://google-student-ambassador-2026.web.app';
  const verificationUrl = `${origin}/verify/${cert.certificateId}`;

  const replaceMap: Record<string, string> = {
    '{{student_name}}': student.fullName,
    '{{student_email}}': student.email,
    '{{ca_name}}': cert.caName,
    '{{initiative_name}}': student.initiativeName,
    '{{college_name}}': student.college,
    '{{semester}}': student.semester,
    '{{certificate_id}}': cert.certificateId,
    '{{participation_date}}': student.participationDate,
    '{{verification_url}}': verificationUrl
  };

  let renderedSubject = template.subject;
  let renderedBody = template.body;
  let renderedFooter = template.footer;

  Object.entries(replaceMap).forEach(([token, val]) => {
    const reg = new RegExp(token.replace(/[{()}]/g, '\\$&'), 'g');
    renderedSubject = renderedSubject.replace(reg, val);
    renderedBody = renderedBody.replace(reg, val);
    renderedFooter = renderedFooter.replace(reg, val);
  });

  return {
    subject: renderedSubject,
    body: renderedBody,
    footer: renderedFooter
  };
}

function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function linkifyHtmlBody(text: string): string {
  return escapeEmailHtml(text).replace(
    /(https?:\/\/[^\s<>"']+)/g,
    '<a href="$1" target="_blank" rel="noopener noreferrer" style="color: #1a73e8; text-decoration: underline; word-break: break-all;">$1</a>'
  );
}

export function buildBrandedEmailHtml(params: {
  bodyText: string;
  footerText: string;
  subtitle?: string;
  certificateId?: string;
  verificationUrl?: string;
  studentName?: string;
  initiativeName?: string;
  fileLabel?: string;
}): string {
  const safeId = params.certificateId ? escapeEmailHtml(params.certificateId) : '';
  const safeUrl = params.verificationUrl ? escapeEmailHtml(params.verificationUrl) : '';
  const safeStudent = params.studentName ? escapeEmailHtml(params.studentName) : '';
  const safeEvent = params.initiativeName ? escapeEmailHtml(params.initiativeName) : '';
  const safeFileLabel = params.fileLabel ? escapeEmailHtml(params.fileLabel) : '';
  const safeSubtitle = params.subtitle ? escapeEmailHtml(params.subtitle) : '';

  const verificationCardHtml =
    safeId && safeUrl
      ? `
      <div class="email-verify-box" style="margin-top: 24px; padding: 18px 20px; background-color: #f8fafc; border: 1px solid #dadce0; border-left: 4px solid #4285F4; border-radius: 12px;">
        <div class="email-verify-heading" style="font-size: 11px; font-weight: 700; color: #1a73e8; text-transform: uppercase; letter-spacing: 0.07em; margin-bottom: 10px;">
          Online Verification &amp; LinkedIn Credentials
        </div>
        ${
          safeFileLabel
            ? `<div class="email-text" style="font-size: 13px; color: #202124; margin-bottom: 6px;"><strong>Attachment:</strong> ${safeFileLabel} attached to this email</div>`
            : ''
        }
        <div class="email-text" style="font-size: 13px; color: #202124; margin-bottom: 6px;">
          <strong>Certificate ID:</strong>
          <span class="email-id-badge" style="font-family: 'Courier New', Courier, monospace; background-color: #ffffff; border: 1px solid #cbd5e1; padding: 2px 8px; border-radius: 6px; font-weight: 700; color: #1a73e8;">${safeId}</span>
        </div>
        <div class="email-text" style="font-size: 13px; color: #202124; margin-bottom: 14px; word-break: break-all;">
          <strong>Verification Link:</strong>
          <a class="email-link" href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color: #1a73e8; text-decoration: underline;">${safeUrl}</a>
        </div>
        <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display: inline-block; background-color: #1a73e8; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 700; padding: 11px 20px; border-radius: 10px;">
          Open Certificate Verification Page &rarr;
        </a>
        <div class="email-muted" style="font-size: 11px; color: #5f6368; margin-top: 10px; line-height: 1.5;">
          Open the link above anytime to view your certificate, copy your <strong>Certificate ID</strong> and <strong>Verification Link</strong>, see your live <strong>Verified On</strong> date, and add this credential directly to LinkedIn.
        </div>
      </div>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="color-scheme" content="light dark" />
  <meta name="supported-color-schemes" content="light dark" />
  <style>
    :root {
      color-scheme: light dark;
      supported-color-schemes: light dark;
    }
    @media (prefers-color-scheme: dark) {
      .email-bg { background-color: #0d0e11 !important; }
      .email-card { background-color: #131417 !important; border-color: #282a30 !important; }
      .email-header { background-color: #131417 !important; border-bottom-color: #282a30 !important; }
      .email-divider { border-top-color: #282a30 !important; }
      .email-pill { background-color: #1c1d22 !important; border-color: #444746 !important; color: #e8eaed !important; }
      .email-sparkle { color: #a8c7fa !important; }
      .email-program-title { color: #669df6 !important; }
      .email-subtitle { color: #c4c7c5 !important; }
      .email-body { background-color: #18191d !important; color: #e8eaed !important; }
      .email-text { color: #e8eaed !important; }
      .email-muted { color: #9aa0a6 !important; }
      .email-verify-box { background-color: #1e2026 !important; border-color: #333742 !important; border-left-color: #669df6 !important; }
      .email-verify-heading { color: #8ab4f8 !important; }
      .email-id-badge { background-color: #131417 !important; border-color: #3c4043 !important; color: #8ab4f8 !important; }
      .email-link { color: #8ab4f8 !important; }
    }
    [data-ogsc] .email-bg { background-color: #0d0e11 !important; }
    [data-ogsc] .email-card { background-color: #131417 !important; border-color: #282a30 !important; }
    [data-ogsc] .email-header { background-color: #131417 !important; }
    [data-ogsc] .email-pill { background-color: #1c1d22 !important; border-color: #444746 !important; color: #e8eaed !important; }
    [data-ogsc] .email-program-title { color: #669df6 !important; }
    [data-ogsc] .email-subtitle { color: #c4c7c5 !important; }
    [data-ogsc] .email-body { background-color: #18191d !important; color: #e8eaed !important; }
    [data-ogsc] .email-text { color: #e8eaed !important; }
    [data-ogsc] .email-muted { color: #9aa0a6 !important; }
    [data-ogsc] .email-verify-box { background-color: #1e2026 !important; border-color: #333742 !important; }
    [data-ogsc] .email-id-badge { background-color: #131417 !important; border-color: #3c4043 !important; color: #8ab4f8 !important; }
    [data-ogsc] .email-link { color: #8ab4f8 !important; }
  </style>
</head>
<body class="email-bg" style="margin: 0; padding: 0; background-color: #f1f3f4; font-family: Arial, Helvetica, sans-serif; color: #202124;">
  <table class="email-bg" role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: #f1f3f4; padding: 24px 12px;">
    <tr>
      <td align="center">
        <table class="email-card" role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width: 640px; background-color: #ffffff; border: 1px solid #dadce0; border-radius: 16px; overflow: hidden; box-shadow: 0 2px 12px rgba(60, 64, 67, 0.08);">
          <!-- Top 4-Color Google Accent Bar -->
          <tr>
            <td>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                <tr>
                  <td width="25%" height="5" style="background-color: #4285F4; font-size: 0; line-height: 0;">&nbsp;</td>
                  <td width="25%" height="5" style="background-color: #EA4335; font-size: 0; line-height: 0;">&nbsp;</td>
                  <td width="25%" height="5" style="background-color: #FBBC05; font-size: 0; line-height: 0;">&nbsp;</td>
                  <td width="25%" height="5" style="background-color: #34A853; font-size: 0; line-height: 0;">&nbsp;</td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Theme-Adaptive Google + Gemini Ambassador Header -->
          <tr>
            <td class="email-header" style="background-color: #f8f9fa; padding: 22px 26px 20px 26px; border-bottom: 1px solid #e8eaed;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                <tr>
                  <td align="left" valign="middle" style="font-family: Arial, Helvetica, sans-serif; font-size: 26px; font-weight: 700; letter-spacing: -0.5px; line-height: 1;">
                    <span style="color: #4285F4;">G</span><span style="color: #EA4335;">o</span><span style="color: #FBBC05;">o</span><span style="color: #4285F4;">g</span><span style="color: #34A853;">l</span><span style="color: #EA4335;">e</span>
                  </td>
                  <td align="right" valign="middle">
                    <span class="email-pill" style="display: inline-block; background-color: #ffffff; border: 1px solid #dadce0; border-radius: 999px; padding: 6px 14px; font-size: 12px; font-weight: 600; color: #3c4043; white-space: nowrap;">
                      <span class="email-sparkle" style="color: #1a73e8; font-size: 13px;">&#10022;</span>&nbsp;Gemini Ambassador
                    </span>
                  </td>
                </tr>
              </table>

              <div class="email-divider" style="border-top: 1px solid #e8eaed; margin: 16px 0 14px 0; font-size: 0; line-height: 0;">&nbsp;</div>

              <div class="email-program-title" style="font-size: 13px; font-weight: 700; color: #1a73e8; letter-spacing: 0.08em; text-transform: uppercase; line-height: 1.4;">
                GOOGLE STUDENT AMBASSADOR PROGRAM 2026
              </div>
              ${
                safeStudent || safeEvent || safeSubtitle
                  ? `<div class="email-subtitle" style="font-size: 12px; color: #5f6368; margin-top: 6px; line-height: 1.4;">${
                      safeStudent && safeEvent
                        ? `${safeStudent} &bull; ${safeEvent}`
                        : safeSubtitle || safeStudent || safeEvent
                    }</div>`
                  : ''
              }
            </td>
          </tr>

          <!-- Main Content Area -->
          <tr>
            <td class="email-body" style="padding: 26px; background-color: #ffffff; color: #202124;">
              <div class="email-text" style="font-size: 14px; line-height: 1.7; color: #202124; white-space: pre-wrap;">${linkifyHtmlBody(params.bodyText)}</div>

              ${verificationCardHtml}

              <div class="email-divider" style="border-top: 1px solid #e8eaed; margin: 24px 0 14px 0; font-size: 0; line-height: 0;">&nbsp;</div>
              <div class="email-muted" style="font-size: 12px; color: #5f6368; line-height: 1.55;">${escapeEmailHtml(params.footerText)}</div>
            </td>
          </tr>

          <!-- Subtle Bottom Color Strip -->
          <tr>
            <td>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                <tr>
                  <td width="25%" height="3" style="background-color: #4285F4; font-size: 0; line-height: 0;">&nbsp;</td>
                  <td width="25%" height="3" style="background-color: #EA4335; font-size: 0; line-height: 0;">&nbsp;</td>
                  <td width="25%" height="3" style="background-color: #FBBC05; font-size: 0; line-height: 0;">&nbsp;</td>
                  <td width="25%" height="3" style="background-color: #34A853; font-size: 0; line-height: 0;">&nbsp;</td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Dispatches an official email with PDF certificate attached strictly via the Main Admin's Gmail account.
 * Never marks an email as delivered unless Gmail API actually accepted it.
 */
export async function dispatchCertificateEmail(
  cert: Certificate,
  student: Student,
  template?: EmailTemplate
): Promise<{ success: boolean; queued?: boolean; logId: string; error?: string }> {
  const activeTemplate = template || (await getActiveEmailTemplate());
  const rendered = renderEmailContent(activeTemplate, student, cert);

  const logId = `log_${cert.certificateId}`;
  const logRef = doc(db, 'emailLogs', logId);
  const now = new Date().toISOString();

  try {
    await setDoc(logRef, {
      id: logId,
      certificateId: cert.certificateId,
      studentId: student.id,
      studentEmail: student.email,
      studentName: student.fullName,
      caUid: cert.caUid,
      status: 'processing',
      retryCount: 0,
      createdAt: now,
      updatedAt: now
    });

    const token = getWorkspaceAuthToken();
    const authorizedEmail = getWorkspaceAuthorizedEmail();

    if (!token || !isAdminGmailAuthorized()) {
      const reason = !token
        ? `Pending Admin Gmail (${formatPrivilegedAdminEmails()}) authorization. Sign in as ${formatPrivilegedAdminEmails()} via Google and dispatch from the Admin Email Queue.`
        : `Signed-in Google account (${authorizedEmail}) is not authorized to send official emails. Please authorize with ${formatPrivilegedAdminEmails()}.`;

      await updateDoc(logRef, {
        status: 'pending',
        errorMessage: reason,
        updatedAt: new Date().toISOString()
      });

      return { success: false, queued: true, logId, error: reason };
    }

    const activeSenderEmail = getActiveAdminGmailEmail();

    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://google-student-ambassador-2026.web.app';
    const verificationUrl = `${origin}/verify/${cert.certificateId}`;
    let finalBody = rendered.body;
    if (cert.isReadymade && cert.readymadeFileType === 'image') {
      finalBody = finalBody.replace(/digitally-signed PDF certificate/gi, 'official image certificate');
    }
    if (!finalBody.includes(cert.certificateId) || !finalBody.includes(verificationUrl)) {
      finalBody += `\n\nVerification Details:\n• Certificate ID: ${cert.certificateId}\n• Verification Link: ${verificationUrl}`;
    }

    let attachmentFilename: string;
    let attachmentBase64DataUrl: string;
    let attachmentMimeType: string;

    if (cert.isReadymade && cert.readymadeFileDataUrl) {
      const ext = cert.readymadeFileType === 'image' ? 'png' : 'pdf';
      attachmentFilename = cert.readymadeFileName || `Certificate_${cert.certificateId}.${ext}`;
      attachmentBase64DataUrl = cert.readymadeFileDataUrl;
      attachmentMimeType =
        cert.readymadeFileMime || (cert.readymadeFileType === 'image' ? 'image/png' : 'application/pdf');
    } else {
      // Generate verified PDF certificate attachment in memory
      const generated = await generateCertificatePdfBlob(cert);
      attachmentFilename = generated.filename;
      attachmentBase64DataUrl = generated.base64;
      attachmentMimeType = 'application/pdf';
    }

    const fileLabel =
      cert.isReadymade && cert.readymadeFileType === 'image'
        ? `Image Certificate (${attachmentFilename})`
        : `PDF Certificate (${attachmentFilename})`;

    const htmlBody = buildBrandedEmailHtml({
      bodyText: finalBody,
      footerText: rendered.footer,
      certificateId: cert.certificateId,
      verificationUrl,
      studentName: student.fullName,
      initiativeName: cert.initiativeName || student.initiativeName,
      fileLabel
    });

    // Send real email via authorized Admin / Supreme Gmail API
    const effectiveFromName =
      activeTemplate.senderName?.trim() && !activeTemplate.senderName.includes('@')
        ? activeTemplate.senderName.trim()
        : OFFICIAL_SENDER_NAME;

    await sendEmailViaGmailApi({
      to: student.email,
      toName: student.fullName,
      fromName: effectiveFromName,
      fromEmail: activeSenderEmail,
      subject: rendered.subject,
      textBody: `${finalBody}\n\nVerify Online (Copy Certificate ID, Verification Link & View Verified On Date):\n${verificationUrl}\n\n---\n${rendered.footer}`,
      htmlBody,
      attachmentFilename,
      attachmentBase64DataUrl,
      attachmentMimeType
    });

    await updateDoc(logRef, {
      status: 'delivered',
      errorMessage: '',
      sentAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    return { success: true, logId };
  } catch (err: any) {
    console.error('Failed dispatching certificate email via Gmail:', err);
    try {
      await updateDoc(logRef, {
        status: 'failed',
        errorMessage: err.message || 'Gmail delivery failed',
        updatedAt: new Date().toISOString()
      });
    } catch {
      // ignore secondary log update failure
    }
    return { success: false, logId, error: err.message || 'Email delivery failed' };
  }
}

/**
 * Sends a live test email directly through the Main Admin Gmail account
 */
export async function sendTestEmailViaGmail(params: {
  to: string;
  subject: string;
  body: string;
  footer: string;
  senderName: string;
}): Promise<{ messageId: string }> {
  if (!isAdminGmailAuthorized()) {
    throw new Error(
      `Please connect Admin Gmail (${formatPrivilegedAdminEmails()}) with Google first before sending a test email.`
    );
  }

  const activeSenderEmail = getActiveAdminGmailEmail();

  const effectiveFromName =
    params.senderName?.trim() && !params.senderName.includes('@')
      ? params.senderName.trim()
      : OFFICIAL_SENDER_NAME;

  const htmlBody = buildBrandedEmailHtml({
    bodyText: params.body,
    footerText: params.footer,
    subtitle: 'Official Certificate Communication Preview'
  });

  return await sendEmailViaGmailApi({
    to: params.to,
    fromName: effectiveFromName,
    fromEmail: activeSenderEmail,
    subject: `[TEST] ${params.subject}`,
    textBody: `${params.body}\n\n---\n${params.footer}`,
    htmlBody
  });
}

/**
 * Retries sending an email for a pending or failed log
 */
export async function retryEmailDispatch(
  log: EmailLog,
  cert: Certificate,
  student: Student
): Promise<{ success: boolean; error?: string }> {
  const logRef = doc(db, 'emailLogs', log.id);
  try {
    await updateDoc(logRef, {
      status: 'processing',
      retryCount: (log.retryCount || 0) + 1,
      updatedAt: new Date().toISOString()
    });

    const template = await getActiveEmailTemplate();
    const result = await dispatchCertificateEmail(cert, student, template);
    return { success: result.success, error: result.error };
  } catch (e: any) {
    console.error('Retry failed:', e);
    return { success: false, error: e.message || 'Retry failed' };
  }
}
