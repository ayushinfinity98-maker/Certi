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

function buildCertificateHtmlEmail(params: {
  bodyText: string;
  footerText: string;
  certificateId: string;
  verificationUrl: string;
  studentName: string;
  initiativeName: string;
  fileLabel: string;
}): string {
  const safeId = escapeEmailHtml(params.certificateId);
  const safeUrl = escapeEmailHtml(params.verificationUrl);
  const safeStudent = escapeEmailHtml(params.studentName);
  const safeEvent = escapeEmailHtml(params.initiativeName);
  const safeFileLabel = escapeEmailHtml(params.fileLabel);

  return `<!DOCTYPE html>
<html>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: Arial, Helvetica, sans-serif; color: #1e293b;">
  <div style="max-width: 640px; margin: 24px auto; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden;">
    <div style="background: linear-gradient(135deg, #1d4ed8, #4338ca); padding: 20px 24px; color: #ffffff;">
      <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; opacity: 0.9; font-weight: bold;">Campus Ambassador System</div>
      <div style="font-size: 18px; font-weight: bold; margin-top: 4px;">Official Certificate &amp; Verification Link</div>
      <div style="font-size: 12px; opacity: 0.9; margin-top: 2px;">${safeStudent} &bull; ${safeEvent}</div>
    </div>

    <div style="padding: 24px;">
      <div style="font-size: 14px; line-height: 1.65; color: #202124; white-space: pre-wrap;">${linkifyHtmlBody(params.bodyText)}</div>

      <div style="margin-top: 24px; padding: 18px; background-color: #eff6ff; border: 1px solid #bfdbfe; border-radius: 12px;">
        <div style="font-size: 12px; font-weight: bold; color: #1e3a8a; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 10px;">
          Online Verification &amp; LinkedIn Credentials
        </div>

        <div style="font-size: 13px; color: #1e293b; margin-bottom: 6px;">
          <strong>Attachment:</strong> ${safeFileLabel} attached to this email
        </div>
        <div style="font-size: 13px; color: #1e293b; margin-bottom: 6px;">
          <strong>Certificate ID:</strong>
          <span style="font-family: monospace; background: #ffffff; border: 1px solid #bfdbfe; padding: 2px 8px; border-radius: 6px; font-weight: bold; color: #1d4ed8;">${safeId}</span>
        </div>
        <div style="font-size: 13px; color: #1e293b; margin-bottom: 14px; word-break: break-all;">
          <strong>Verification Link:</strong>
          <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color: #1d4ed8; text-decoration: underline;">${safeUrl}</a>
        </div>

        <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display: inline-block; background-color: #1d4ed8; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: bold; padding: 11px 20px; border-radius: 10px;">
          Open Certificate Verification Page &rarr;
        </a>

        <div style="font-size: 11px; color: #475569; margin-top: 10px; line-height: 1.5;">
          Open the link above anytime to view your certificate, copy your <strong>Certificate ID</strong> and <strong>Verification Link</strong>, see your live <strong>Verified On</strong> date, and add this credential directly to LinkedIn.
        </div>
      </div>

      <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0 14px 0;" />
      <div style="font-size: 12px; color: #64748b; line-height: 1.5;">${escapeEmailHtml(params.footerText)}</div>
    </div>
  </div>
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

    const htmlBody = buildCertificateHtmlEmail({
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

  return await sendEmailViaGmailApi({
    to: params.to,
    fromName: effectiveFromName,
    fromEmail: activeSenderEmail,
    subject: `[TEST] ${params.subject}`,
    textBody: `${params.body}\n\n---\n${params.footer}`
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
