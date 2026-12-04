import Papa from 'papaparse';
import { CampusAmbassador, Certificate, FormSubmission, Student } from '../types';

function formatTimestampForFilename(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(
    date.getHours()
  )}-${pad(date.getMinutes())}`;
}

function sanitizeFilename(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'export'
  );
}

function triggerCsvDownload(csvText: string, filenamePrefix: string): void {
  const blob = new Blob(['\uFEFF' + csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `${sanitizeFilename(filenamePrefix)}-${formatTimestampForFilename()}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function collectCustomFieldKeys(records: Array<{ customFields?: Record<string, string> }>): string[] {
  const keySet = new Set<string>();
  records.forEach((rec) => {
    if (rec.customFields && typeof rec.customFields === 'object') {
      Object.keys(rec.customFields).forEach((key) => {
        const trimmed = key.trim();
        if (trimmed) keySet.add(trimmed);
      });
    }
  });
  return Array.from(keySet).sort((a, b) => a.localeCompare(b));
}

function getSafeOrigin(): string {
  return typeof window !== 'undefined' ? window.location.origin : '';
}

export interface ExportStudentsOptions {
  caByUid?: Map<string, CampusAmbassador>;
  certById?: Map<string, Certificate>;
  fallbackCa?: CampusAmbassador;
}

export function exportStudentsToCsv(
  students: Student[],
  filenamePrefix = 'all-students',
  options?: ExportStudentsOptions
): void {
  if (students.length === 0) return;

  const customKeys = collectCustomFieldKeys(students);
  const origin = getSafeOrigin();

  const rows = students.map((student) => {
    const ca = options?.caByUid?.get(student.caUid) || options?.fallbackCa;
    const cert = student.certificateId ? options?.certById?.get(student.certificateId) : undefined;
    const verificationUrl =
      cert?.verificationUrl ||
      (student.certificateId && origin ? `${origin}/verify/${student.certificateId}` : '');

    const row: Record<string, string> = {
      'Student ID': student.id || '',
      'Full Name': student.fullName || '',
      Email: student.email || '',
      College: student.college || '',
      'Semester / Batch': student.semester || '',
      'Initiative / Event': student.initiativeName || '',
      'Participation Date': student.participationDate || '',
      'Campus Ambassador': ca?.name || '',
      'CA ID': student.caId || ca?.caId || '',
      'Certificate Status': student.certificateStatus || 'not_issued',
      'Certificate ID': student.certificateId || '',
      'Verification URL': verificationUrl,
      'Issued At': cert?.issuedAt || '',
      'Source Form ID': student.sourceFormId || '',
      'Submission ID': student.submissionId || '',
      'Created At': student.createdAt || '',
      'Updated At': student.updatedAt || ''
    };

    customKeys.forEach((key) => {
      const colName = Object.prototype.hasOwnProperty.call(row, key) ? `Custom: ${key}` : key;
      row[colName] = student.customFields?.[key] ?? '';
    });

    return row;
  });

  const csv = Papa.unparse(rows);
  triggerCsvDownload(csv, filenamePrefix);
}

export function exportFormResponsesToCsv(
  submissions: FormSubmission[],
  filenamePrefix = 'form-responses'
): void {
  if (submissions.length === 0) return;

  const customKeys = collectCustomFieldKeys(submissions);

  const rows = submissions.map((sub) => {
    const isStandardCaReferral = Boolean(
      sub.referringCaUid && sub.formCreatorUid && sub.referringCaUid !== sub.formCreatorUid
    );

    const row: Record<string, string> = {
      'Response ID': sub.id || '',
      'Submitted At': sub.submittedAt || '',
      'Form Title': sub.formTitle || '',
      'Form ID': sub.formId || '',
      'Form Creator': sub.formCreatorName || '',
      'Referring CA Name': sub.referringCaName || '',
      'Referring CA ID': sub.referringCaId || sub.caId || '',
      'Referral Source': isStandardCaReferral ? 'Standard CA Referral' : 'Direct / Main CA',
      'Referring CA College': sub.referringCaCollege || '',
      'Student Full Name': sub.fullName || '',
      Email: sub.email || '',
      College: sub.college || '',
      'Semester / Batch': sub.semester || '',
      'Initiative / Event': sub.initiativeName || '',
      'Participation Date': sub.participationDate || '',
      'Sync Status': sub.status || 'pending',
      'Imported Student ID': sub.importedStudentId || '',
      'Imported At': sub.importedAt || ''
    };

    customKeys.forEach((key) => {
      const colName = Object.prototype.hasOwnProperty.call(row, key) ? `Custom: ${key}` : key;
      row[colName] = sub.customFields?.[key] ?? '';
    });

    return row;
  });

  const csv = Papa.unparse(rows);
  triggerCsvDownload(csv, filenamePrefix);
}
