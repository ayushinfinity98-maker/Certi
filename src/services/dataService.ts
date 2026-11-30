import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  Unsubscribe
} from 'firebase/firestore';
import {
  createUserWithEmailAndPassword,
  signOut as firebaseSignOut
} from 'firebase/auth';
import { ACTIVE_FIRESTORE_DB_ID, auth, db, defaultDb, getSecondaryAuth } from '../firebase/config';
import { Student, Certificate, CampusAmbassador, EmailLog, AuditLog } from '../types';
import { handleFirestoreError, OperationType } from '../firebase/errors';
import { dispatchCertificateEmail } from './emailService';
import { DEFAULT_ISSUING_ORGANIZATION_URL, parseIssuingOrganization } from '../utils/linkedinOrg';
import { generateScriptSignatureDataUrl } from '../utils/signatureUtils';
 
// Storage cache keys for absolute persistence ("sara data save rhe")
const KEY_STUDENTS = 'gsap_students_persistent_cache_v2';
const KEY_DELETED_STUDENTS = 'gsap_deleted_students_v1';
const KEY_CAS = 'gsap_cas_persistent_cache_v2';
const KEY_DELETED_CAS = 'gsap_deleted_cas_v1';
const KEY_CERTS = 'gsap_certs_persistent_cache_v2';
const KEY_AUDIT = 'gsap_audit_logs_persistent_cache_v2';
const KEY_EMAIL_LOGS = 'gsap_email_logs_persistent_cache_v2';

function getDeletedStudentIdSet(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(KEY_DELETED_STUDENTS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return new Set(parsed.filter(v => typeof v === 'string'));
    }
  } catch {
    // ignore
  }
  return new Set();
}

function markStudentIdsDeleted(ids: string[]): void {
  if (typeof window === 'undefined' || ids.length === 0) return;
  const set = getDeletedStudentIdSet();
  ids.forEach(id => set.add(id));
  try {
    localStorage.setItem(KEY_DELETED_STUDENTS, JSON.stringify(Array.from(set)));
  } catch {
    // ignore
  }
}

function getDeletedCaUidSet(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(KEY_DELETED_CAS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return new Set(parsed.filter(v => typeof v === 'string'));
    }
  } catch {
    // ignore
  }
  return new Set();
}

function markCaUidDeleted(uid: string): void {
  if (typeof window === 'undefined') return;
  const set = getDeletedCaUidSet();
  set.add(uid);
  try {
    localStorage.setItem(KEY_DELETED_CAS, JSON.stringify(Array.from(set)));
  } catch {
    // ignore
  }
}

function unmarkCaUidDeleted(uid: string): void {
  if (typeof window === 'undefined') return;
  const set = getDeletedCaUidSet();
  if (set.delete(uid)) {
    try {
      localStorage.setItem(KEY_DELETED_CAS, JSON.stringify(Array.from(set)));
    } catch {
      // ignore
    }
  }
}
 
function loadCache<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed as unknown as T;
      if (typeof parsed === 'object' && parsed !== null) return parsed as unknown as T;
    }
  } catch (e) {
    console.warn(`Cache read error for ${key}:`, e);
  }
  return fallback;
}
 
function saveCache<T>(key: string, data: T): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (e) {
    console.warn(`Cache write error for ${key}:`, e);
  }
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(item => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, any> = {};
    Object.entries(value as Record<string, any>).forEach(([k, v]) => {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    });
    return out as T;
  }
  return value;
}

function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, ms);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}
 
// Default Seed Data for 100% Reliability
const INITIAL_CAS: CampusAmbassador[] = [
  {
    uid: 'ca_demo_stanford_001',
    caId: 'CA-2026-001',
    name: 'Priya Sharma',
    email: 'priya.sharma@stanford.edu',
    college: 'Stanford University',
    phone: '+1 650-723-2300',
    status: 'active',
    signatureUrl: generateScriptSignatureDataUrl('Priya Sharma'),
    signatureUpdatedAt: new Date().toISOString(),
    initialPassword: 'Ambassador@Priya26',
    allowGoogleLogin: true,
    googleEmail: 'priya.sharma@stanford.edu',
    permissions: {
      canIssueCertificates: true,
      canImportCsv: true,
      canEditStudents: true,
      canSendEmails: true
    },
    totalStudents: 3,
    totalCertificates: 2,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    uid: 'ca_demo_mit_002',
    caId: 'CA-2026-002',
    name: 'Marcus Vance',
    email: 'marcus.vance@mit.edu',
    college: 'Massachusetts Institute of Technology',
    phone: '+1 617-253-1000',
    status: 'active',
    signatureUrl: generateScriptSignatureDataUrl('Marcus Vance'),
    signatureUpdatedAt: new Date().toISOString(),
    initialPassword: 'Ambassador@Marcus26',
    allowGoogleLogin: true,
    googleEmail: 'marcus.vance@mit.edu',
    permissions: {
      canIssueCertificates: true,
      canImportCsv: true,
      canEditStudents: true,
      canSendEmails: true
    },
    totalStudents: 2,
    totalCertificates: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
];
 
const INITIAL_STUDENTS: Student[] = [
  {
    id: 'stu_demo_101',
    caUid: 'ca_demo_stanford_001',
    caId: 'CA-2026-001',
    fullName: 'Elena Rostova',
    email: 'elena.rostova@stanford.edu',
    college: 'Stanford University',
    semester: 'Semester 6',
    initiativeName: 'Google Cloud & Gemini AI Study Jam 2026',
    participationDate: '2026-11-08',
    certificateStatus: 'issued',
    certificateId: 'GSAP-2026-CA001-ELN72',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: 'stu_demo_102',
    caUid: 'ca_demo_stanford_001',
    caId: 'CA-2026-001',
    fullName: 'Liam Chen',
    email: 'liam.chen@stanford.edu',
    college: 'Stanford University',
    semester: 'Semester 6',
    initiativeName: 'Google Cloud & Gemini AI Study Jam 2026',
    participationDate: '2026-11-08',
    certificateStatus: 'issued',
    certificateId: 'GSAP-2026-CA001-LM831',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: 'stu_demo_103',
    caUid: 'ca_demo_stanford_001',
    caId: 'CA-2026-001',
    fullName: 'Aisha Al-Mansoor',
    email: 'aisha.m@stanford.edu',
    college: 'Stanford University',
    semester: 'Semester 4',
    initiativeName: 'Google Cloud & Gemini AI Study Jam 2026',
    participationDate: '2026-11-08',
    certificateStatus: 'not_issued',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: 'stu_demo_201',
    caUid: 'ca_demo_mit_002',
    caId: 'CA-2026-002',
    fullName: 'David Kim',
    email: 'david.kim@mit.edu',
    college: 'Massachusetts Institute of Technology',
    semester: 'Semester 5',
    initiativeName: 'Android & Firebase Hackathon 2026',
    participationDate: '2026-11-09',
    certificateStatus: 'issued',
    certificateId: 'GSAP-2026-CA002-KIM94',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
];
 
const INITIAL_CERTS: Certificate[] = [
  {
    certificateId: 'GSAP-2026-CA001-ELN72',
    studentId: 'stu_demo_101',
    studentName: 'Elena Rostova',
    initiativeName: 'Google Cloud & Gemini AI Study Jam 2026',
    semester: 'Semester 6',
    college: 'Stanford University',
    participationDate: '2026-11-08',
    caUid: 'ca_demo_stanford_001',
    caName: 'Priya Sharma',
    caId: 'CA-2026-001',
    signatureUrl: generateScriptSignatureDataUrl('Priya Sharma'),
    programName: 'Google Student Ambassador Program 2026',
    status: 'valid',
    verificationUrl: 'https://google-student-ambassador-2026.web.app/verify/GSAP-2026-CA001-ELN72',
    issuedAt: new Date().toISOString()
  },
  {
    certificateId: 'GSAP-2026-CA001-LM831',
    studentId: 'stu_demo_102',
    studentName: 'Liam Chen',
    initiativeName: 'Google Cloud & Gemini AI Study Jam 2026',
    semester: 'Semester 6',
    college: 'Stanford University',
    participationDate: '2026-11-08',
    caUid: 'ca_demo_stanford_001',
    caName: 'Priya Sharma',
    caId: 'CA-2026-001',
    signatureUrl: generateScriptSignatureDataUrl('Priya Sharma'),
    programName: 'Google Student Ambassador Program 2026',
    status: 'valid',
    verificationUrl: 'https://google-student-ambassador-2026.web.app/verify/GSAP-2026-CA001-LM831',
    issuedAt: new Date().toISOString()
  },
  {
    certificateId: 'GSAP-2026-CA002-KIM94',
    studentId: 'stu_demo_201',
    studentName: 'David Kim',
    initiativeName: 'Android & Firebase Hackathon 2026',
    semester: 'Semester 5',
    college: 'Massachusetts Institute of Technology',
    participationDate: '2026-11-09',
    caUid: 'ca_demo_mit_002',
    caName: 'Marcus Vance',
    caId: 'CA-2026-002',
    signatureUrl: generateScriptSignatureDataUrl('Marcus Vance'),
    programName: 'Google Student Ambassador Program 2026',
    status: 'valid',
    verificationUrl: 'https://google-student-ambassador-2026.web.app/verify/GSAP-2026-CA002-KIM94',
    issuedAt: new Date().toISOString()
  }
];
 
/**
 * Log system audit event (immutable security requirement)
 */
export async function logAuditEvent(
  actorUid: string,
  actorEmail: string,
  actorRole: 'admin' | 'ca' | 'system',
  action: string,
  details: string,
  targetId?: string
): Promise<void> {
  const logId = `audit_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const newLog: AuditLog = {
    id: logId,
    actorUid,
    actorEmail: actorEmail || 'system@google.com',
    actorRole,
    action,
    details,
    targetId: targetId || '',
    timestamp: new Date().toISOString()
  };
 
  // Immediate local cache save
  const cached = loadCache<AuditLog[]>(KEY_AUDIT, []);
  saveCache(KEY_AUDIT, [newLog, ...cached.slice(0, 500)]);
 
  try {
    await setDoc(doc(db, 'auditLogs', logId), stripUndefined(newLog));
  } catch (error) {
    console.warn('Could not record audit log to firestore:', error);
  }
}
 
/**
 * Real-Time Subscriptions ("jo bhi ho vo real time data m chale")
 */
export function subscribeToCampusAmbassadorProfile(
  caUid: string,
  onUpdate: (ca: CampusAmbassador) => void
): Unsubscribe {
  try {
    return onSnapshot(
      doc(db, 'campusAmbassadors', caUid),
      (snap) => {
        if (snap.exists()) {
          const updatedCa = { ...snap.data(), uid: snap.id } as CampusAmbassador;
          const cached = loadCache<CampusAmbassador[]>(KEY_CAS, []);
          const nextCache = [updatedCa, ...cached.filter(c => c.uid !== updatedCa.uid)];
          saveCache(KEY_CAS, nextCache);
          onUpdate(updatedCa);
        }
      },
      (error) => {
        console.warn('Real-time CA profile listener warning:', error);
      }
    );
  } catch (err) {
    console.warn('Could not attach CA profile listener:', err);
    return () => {};
  }
}

export function subscribeToStudentsForCA(
  caUid: string,
  onUpdate: (students: Student[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  // Emit cached data only if available while Firestore connects
  const cached = loadCache<Student[]>(KEY_STUDENTS, []);
  if (cached.length > 0) {
    onUpdate(cached.filter(s => s.caUid === caUid));
  }

  try {
    const q = query(collection(db, 'students'), where('caUid', '==', caUid));
    return onSnapshot(
      q,
      (snapshot) => {
        const fromDb = snapshot.docs.map(d => ({ ...d.data(), id: d.id } as Student));
        const otherCached = loadCache<Student[]>(KEY_STUDENTS, []).filter(s => s.caUid !== caUid);
        saveCache(KEY_STUDENTS, [...fromDb, ...otherCached]);
        onUpdate(fromDb);
      },
      (error) => {
        console.warn('Real-time students listener warning:', error);
        if (onError) onError(error);
      }
    );
  } catch (err: any) {
    console.warn('Could not attach onSnapshot for students:', err);
    return () => {};
  }
}

export function subscribeToAllCampusAmbassadors(
  onUpdate: (cas: CampusAmbassador[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const deletedUids = getDeletedCaUidSet();
  const cached = loadCache<CampusAmbassador[]>(KEY_CAS, []).filter(c => !deletedUids.has(c.uid));
  if (cached.length > 0) {
    onUpdate(cached);
  }

  try {
    const q = query(collection(db, 'campusAmbassadors'));
    return onSnapshot(
      q,
      (snapshot) => {
        const currentDeleted = getDeletedCaUidSet();
        const fromDb = snapshot.docs
          .map(d => ({ ...d.data(), uid: d.id } as CampusAmbassador))
          .filter(c => !currentDeleted.has(c.uid));
        saveCache(KEY_CAS, fromDb);
        onUpdate(fromDb);

        // Whenever Super Admin is authenticated in Firebase Auth, keep all Firestore CAs & caDirectory normalized
        if (auth.currentUser?.email?.toLowerCase().trim() === 'ayushinfinity98@gmail.com') {
          void syncCasToCloud(fromDb, []).catch(() => {});
        }
      },
      (error) => {
        console.warn('Real-time campus ambassadors listener warning:', error);
        if (onError) onError(error);
      }
    );
  } catch (err: any) {
    console.warn('Could not attach onSnapshot for ambassadors:', err);
    return () => {};
  }
}

export function subscribeToCertificates(
  onUpdate: (certs: Certificate[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const cached = loadCache<Certificate[]>(KEY_CERTS, []);
  if (cached.length > 0) {
    onUpdate(cached);
  }

  try {
    const q = query(collection(db, 'certificates'));
    return onSnapshot(
      q,
      (snapshot) => {
        const fromDb = snapshot.docs.map(d => ({ ...d.data(), certificateId: d.id } as Certificate));
        saveCache(KEY_CERTS, fromDb);
        onUpdate(fromDb);
      },
      (error) => {
        console.warn('Real-time certificates listener warning:', error);
        if (onError) onError(error);
      }
    );
  } catch (err: any) {
    console.warn('Could not attach onSnapshot for certificates:', err);
    return () => {};
  }
}

export function subscribeToCertificatesForCA(
  caUid: string,
  onUpdate: (certs: Certificate[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const cached = loadCache<Certificate[]>(KEY_CERTS, []).filter(c => c.caUid === caUid);
  if (cached.length > 0) {
    onUpdate(cached);
  }

  try {
    const q = query(collection(db, 'certificates'), where('caUid', '==', caUid));
    return onSnapshot(
      q,
      (snapshot) => {
        const fromDb = snapshot.docs.map(d => ({ ...d.data(), certificateId: d.id } as Certificate));
        const others = loadCache<Certificate[]>(KEY_CERTS, []).filter(c => c.caUid !== caUid);
        saveCache(KEY_CERTS, [...fromDb, ...others]);
        onUpdate(fromDb);
      },
      (error) => {
        console.warn('Real-time CA certificates listener warning:', error);
        if (onError) onError(error);
      }
    );
  } catch (err: any) {
    console.warn('Could not attach onSnapshot for CA certificates:', err);
    return () => {};
  }
}

export function subscribeToAllStudents(
  onUpdate: (students: Student[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const deletedIds = getDeletedStudentIdSet();
  const cached = loadCache<Student[]>(KEY_STUDENTS, [])
    .filter(s => !deletedIds.has(s.id))
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  if (cached.length > 0) {
    onUpdate(cached);
  }

  try {
    const q = query(collection(db, 'students'));
    return onSnapshot(
      q,
      (snapshot) => {
        const currentDeleted = getDeletedStudentIdSet();
        const fromDb = snapshot.docs
          .map(d => ({ ...d.data(), id: d.id } as Student))
          .filter(s => !currentDeleted.has(s.id))
          .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        saveCache(KEY_STUDENTS, fromDb);
        onUpdate(fromDb);
      },
      (error) => {
        console.warn('Real-time all-students listener warning:', error);
        if (onError) onError(error);
      }
    );
  } catch (err: any) {
    console.warn('Could not attach onSnapshot for all students:', err);
    return () => {};
  }
}

/**
 * CA Student Management
 */
export async function getStudentsForCA(caUid: string): Promise<Student[]> {
  try {
    const q = query(collection(db, 'students'), where('caUid', '==', caUid));
    const snap = await getDocs(q);
    const fromDb = snap.docs.map(d => ({ ...d.data(), id: d.id } as Student));
    const otherCached = loadCache<Student[]>(KEY_STUDENTS, []).filter(s => s.caUid !== caUid);
    saveCache(KEY_STUDENTS, [...fromDb, ...otherCached]);
    return fromDb;
  } catch (error) {
    console.warn('Firestore getStudentsForCA fallback to cache:', error);
  }

  return loadCache<Student[]>(KEY_STUDENTS, []).filter(s => s.caUid === caUid);
}
 
export async function addStudent(
  studentData: Omit<Student, 'id' | 'createdAt' | 'updatedAt' | 'certificateStatus'>,
  caUid: string,
  caEmail: string
): Promise<Student> {
  const currentStudents = await getStudentsForCA(caUid);
  const duplicate = currentStudents.find(
    s => s.email.toLowerCase().trim() === studentData.email.toLowerCase().trim() &&
         s.initiativeName.toLowerCase().trim() === studentData.initiativeName.toLowerCase().trim()
  );
 
  if (duplicate) {
    throw new Error(`Student with email "${studentData.email}" is already registered for "${studentData.initiativeName}".`);
  }
 
  const studentId = `stu_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const now = new Date().toISOString();
 
  const newStudent: Student = {
    ...studentData,
    email: studentData.email.toLowerCase().trim(),
    id: studentId,
    caUid,
    certificateStatus: 'not_issued',
    createdAt: now,
    updatedAt: now
  };
 
  // Immediate save to cache
  const cachedAll = loadCache<Student[]>(KEY_STUDENTS, []);
  saveCache(KEY_STUDENTS, [newStudent, ...cachedAll]);

  try {
    await setDoc(doc(db, 'students', studentId), stripUndefined(newStudent));
  } catch (error) {
    console.warn('Firestore addStudent offline fallback:', error);
  }

  await logAuditEvent(caUid, caEmail, 'ca', 'STUDENT_ADDED', `Added student ${newStudent.fullName} (${newStudent.email})`, studentId);
  return newStudent;
}

export async function updateStudent(studentId: string, updates: Partial<Student>, caUid: string, caEmail: string): Promise<void> {
  const now = new Date().toISOString();
  const cachedAll = loadCache<Student[]>(KEY_STUDENTS, []);
  const updatedAll = cachedAll.map(s => (s.id === studentId ? { ...s, ...updates, updatedAt: now } : s));
  saveCache(KEY_STUDENTS, updatedAll);

  try {
    const ref = doc(db, 'students', studentId);
    await updateDoc(ref, stripUndefined({
      ...updates,
      updatedAt: now
    }));
  } catch (error) {
    console.warn('Firestore updateStudent offline fallback:', error);
  }

  await logAuditEvent(caUid, caEmail, 'ca', 'STUDENT_UPDATED', `Updated student ${studentId}`, studentId);
}

export async function deleteStudent(studentId: string, caUid: string, caEmail: string): Promise<void> {
  const cachedAll = loadCache<Student[]>(KEY_STUDENTS, []);
  saveCache(KEY_STUDENTS, cachedAll.filter(s => s.id !== studentId));
  markStudentIdsDeleted([studentId]);

  try {
    const ref = doc(db, 'students', studentId);
    await deleteDoc(ref);
  } catch (error) {
    console.warn('Firestore deleteStudent offline fallback:', error);
  }
 
  await logAuditEvent(caUid, caEmail, 'ca', 'STUDENT_DELETED', `Deleted student record ${studentId}`, studentId);
}

export async function deleteStudentsBulkByAdmin(
  students: Student[],
  adminUid: string,
  adminEmail: string,
  options?: { deleteCertificate?: boolean }
): Promise<void> {
  if (students.length === 0) return;

  if (!auth.currentUser || auth.currentUser.email?.toLowerCase().trim() !== 'ayushinfinity98@gmail.com') {
    throw new Error('Please connect your Super Admin Google session (ayushinfinity98@gmail.com) first so Firestore allows deleting student records.');
  }

  const deleteCertificate = Boolean(options?.deleteCertificate);
  const deletedStudentIds: string[] = [];
  const deletedCertIds: string[] = [];

  for (const student of students) {
    await withTimeout(
      deleteDoc(doc(db, 'students', student.id)),
      12000,
      'Deleting student record from Firestore timed out. Please check your internet connection and try again.'
    );
    deletedStudentIds.push(student.id);

    if (deleteCertificate) {
      if (student.certificateId) {
        await withTimeout(
          deleteDoc(doc(db, 'certificates', student.certificateId)),
          12000,
          'Deleting associated certificate timed out. Please check your connection and try again.'
        );
        deletedCertIds.push(student.certificateId);
      }

      try {
        const logsSnap = await withTimeout(
          getDocs(query(collection(db, 'emailLogs'), where('studentId', '==', student.id))),
          8000,
          'Fetching student email logs timed out.'
        );
        await Promise.all(logsSnap.docs.map(d => deleteDoc(d.ref).catch(() => {})));
      } catch (logErr) {
        console.warn('Email log cleanup notice on student delete:', logErr);
      }
    }
  }

  const deletedIdSet = new Set(deletedStudentIds);
  markStudentIdsDeleted(deletedStudentIds);
  saveCache(KEY_STUDENTS, loadCache<Student[]>(KEY_STUDENTS, []).filter(s => !deletedIdSet.has(s.id)));

  if (deleteCertificate) {
    const deletedCertSet = new Set(deletedCertIds);
    if (deletedCertSet.size > 0) {
      saveCache(KEY_CERTS, loadCache<Certificate[]>(KEY_CERTS, []).filter(c => !deletedCertSet.has(c.certificateId)));
    }
    saveCache(KEY_EMAIL_LOGS, loadCache<EmailLog[]>(KEY_EMAIL_LOGS, []).filter(l => !deletedIdSet.has(l.studentId)));
  }

  if (students.length === 1) {
    const s = students[0];
    void logAuditEvent(
      adminUid,
      adminEmail,
      'admin',
      'STUDENT_DELETED_BY_ADMIN',
      `Deleted student ${s.fullName} (${s.email}, CA: ${s.caId})${deleteCertificate && s.certificateId ? ` along with certificate ${s.certificateId}` : ''}`,
      s.id
    ).catch(() => {});
  } else {
    void logAuditEvent(
      adminUid,
      adminEmail,
      'admin',
      'STUDENTS_BULK_DELETED_BY_ADMIN',
      `Bulk deleted ${students.length} student records${deleteCertificate ? ' along with associated certificates & email logs' : ''}`,
      deletedStudentIds[0]
    ).catch(() => {});
  }
}

export async function deleteStudentByAdmin(
  student: Student,
  adminUid: string,
  adminEmail: string,
  options?: { deleteCertificate?: boolean }
): Promise<void> {
  return deleteStudentsBulkByAdmin([student], adminUid, adminEmail, options);
}
 
/**
 * Bulk CSV Student Import
 */
export async function importStudentsBatch(
  studentsList: Array<Omit<Student, 'id' | 'createdAt' | 'updatedAt' | 'certificateStatus'>>,
  caUid: string,
  caEmail: string
): Promise<{ added: number; skipped: number; errors: string[] }> {
  let added = 0;
  let skipped = 0;
  const errors: string[] = [];
 
  const currentStudents = await getStudentsForCA(caUid);
  const existingSet = new Set(currentStudents.map(s => `${s.email.toLowerCase()}_${s.initiativeName.toLowerCase()}`));
 
  for (const s of studentsList) {
    const key = `${s.email.toLowerCase().trim()}_${s.initiativeName.toLowerCase().trim()}`;
    if (existingSet.has(key)) {
      skipped++;
      continue;
    }
 
    try {
      await addStudent(s, caUid, caEmail);
      existingSet.add(key);
      added++;
    } catch (err: any) {
      errors.push(`${s.fullName} (${s.email}): ${err.message}`);
    }
  }
 
  return { added, skipped, errors };
}
 
/**
 * Certificate Issuance
 */
export async function issueCertificateForStudent(
  student: Student,
  ca: CampusAmbassador,
  actorEmail: string
): Promise<{ certificate: Certificate; emailResult: { success: boolean; error?: string } }> {
  // If student already has a valid certificate, retrieve from Firestore first
  if (student.certificateId) {
    try {
      const existingSnap = await getDoc(doc(db, 'certificates', student.certificateId));
      if (existingSnap.exists()) {
        const existingCert = existingSnap.data() as Certificate;
        if (existingCert.status === 'valid') {
          const emailResult = await dispatchCertificateEmail(existingCert, student);
          return { certificate: existingCert, emailResult };
        }
      }
    } catch {
      // Fallback to cache check below
    }
    const cachedCerts = loadCache<Certificate[]>(KEY_CERTS, []);
    const found = cachedCerts.find(c => c.certificateId === student.certificateId);
    if (found && found.status === 'valid') {
      const emailResult = await dispatchCertificateEmail(found, student);
      return { certificate: found, emailResult };
    }
  }

  const cleanCaId = (ca.caId || 'CA001').replace(/[^A-Za-z0-9]/g, '');
  const certRandom = Math.random().toString(36).substring(2, 7).toUpperCase();
  const certificateId = `GSAP-2026-${cleanCaId}-${certRandom}`;

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://google-student-ambassador-2026.web.app';
  const verificationUrl = `${origin}/verify/${certificateId}`;
  const now = new Date().toISOString();

  const newCertificate: Certificate = {
    certificateId,
    studentId: student.id,
    studentName: student.fullName,
    initiativeName: student.initiativeName,
    semester: student.semester,
    college: student.college,
    participationDate: student.participationDate,
    caUid: ca.uid,
    caName: ca.name,
    caId: ca.caId,
    signatureUrl: ca.signatureUrl || '',
    programName: 'Google Student Ambassador Program 2026',
    issuingOrganization: DEFAULT_ISSUING_ORGANIZATION_URL,
    status: 'valid',
    verificationUrl,
    customFields: student.customFields,
    issuedAt: now
  };

  // 1. Immediately cache Certificate
  const cachedCerts = loadCache<Certificate[]>(KEY_CERTS, []);
  saveCache(KEY_CERTS, [newCertificate, ...cachedCerts]);

  // 2. Update Student status in cache
  const cachedStudents = loadCache<Student[]>(KEY_STUDENTS, []);
  saveCache(
    KEY_STUDENTS,
    cachedStudents.map(s => s.id === student.id ? { ...s, certificateStatus: 'issued' as const, certificateId, updatedAt: now } : s)
  );

  // 3. Update in Firestore
  try {
    await setDoc(doc(db, 'certificates', certificateId), stripUndefined(newCertificate));
    await updateDoc(doc(db, 'students', student.id), {
      certificateStatus: 'issued',
      certificateId,
      updatedAt: now
    });
  } catch (err) {
    console.warn('Firestore cert issuance notice:', err);
  }
 
  // 4. Automated Email Dispatch
  const emailResult = await dispatchCertificateEmail(newCertificate, student);
 
  // 5. Audit Log
  await logAuditEvent(
    ca.uid,
    actorEmail,
    'ca',
    'CERTIFICATE_ISSUED',
    `Issued certificate ${certificateId} to ${student.fullName} (${student.email})`,
    certificateId
  );
 
  return { certificate: newCertificate, emailResult };
}

export interface IssueReadymadeCertificateInput {
  certificateId?: string;
  studentId?: string;
  studentName: string;
  studentEmail: string;
  initiativeName: string;
  college: string;
  semester?: string;
  participationDate: string;
  caUid: string;
  caName: string;
  caId: string;
  programName?: string;
  issuingOrganization?: string;
  fileType: 'pdf' | 'image';
  fileMime: string;
  fileName: string;
  fileDataUrl: string;
  sendEmailNow?: boolean;
  actorUid: string;
  actorEmail: string;
  actorRole: 'admin' | 'ca';
}

export async function issueReadymadeCertificate(
  input: IssueReadymadeCertificateInput
): Promise<{
  certificate: Certificate;
  emailResult?: { success: boolean; queued?: boolean; error?: string };
  storedInCloudFile: boolean;
}> {
  const cleanCaId = (input.caId || 'RM').replace(/[^A-Za-z0-9]/g, '') || 'RM';
  const randomCode = Math.random().toString(36).substring(2, 7).toUpperCase();
  const rawId = (input.certificateId || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const certificateId = rawId.length >= 6 && rawId.length <= 64
    ? rawId
    : `GSAP-2026-${cleanCaId}-${randomCode}`;

  const origin =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'https://google-student-ambassador-2026.web.app';
  const verificationUrl = `${origin}/verify/${certificateId}`;
  const now = new Date().toISOString();
  const studentId = input.studentId || `rm_${Date.now()}_${randomCode.toLowerCase()}`;
  const rawIssuingOrg = (input.issuingOrganization || input.programName || DEFAULT_ISSUING_ORGANIZATION_URL).trim();
  const parsedOrg = parseIssuingOrganization(rawIssuingOrg);

  // Full certificate object for immediate preview, local cache, and direct email attachment
  const fullCertificate: Certificate = {
    certificateId,
    studentId,
    studentName: input.studentName.trim(),
    initiativeName: input.initiativeName.trim(),
    semester: (input.semester || 'N/A').trim(),
    college: (input.college || 'Independent / Campus').trim(),
    participationDate: input.participationDate,
    caUid: input.caUid,
    caName: input.caName.trim(),
    caId: input.caId,
    signatureUrl: '',
    programName: (input.programName || parsedOrg.displayName || 'Google Gemini').trim(),
    issuingOrganization: rawIssuingOrg,
    status: 'valid',
    verificationUrl,
    isReadymade: true,
    readymadeFileType: input.fileType,
    readymadeFileMime: input.fileMime,
    readymadeFileName: input.fileName,
    readymadeFileDataUrl: input.fileDataUrl,
    issuedAt: now
  };

  // Firestore document limit is 1 MiB (~1,048,576 bytes). Keep cloud payload safe if file data URL is very large.
  const canPersistFileInFirestore = input.fileDataUrl.length <= 920_000;
  const firestoreCertificate: Certificate = canPersistFileInFirestore
    ? fullCertificate
    : {
        ...fullCertificate,
        readymadeFileDataUrl: undefined
      };

  const cachedCerts = loadCache<Certificate[]>(KEY_CERTS, []);
  saveCache(KEY_CERTS, [fullCertificate, ...cachedCerts.filter(c => c.certificateId !== certificateId)]);

  await setDoc(doc(db, 'certificates', certificateId), stripUndefined(firestoreCertificate));

  // If linked to an existing registered student, update their certificate status
  if (input.studentId && !input.studentId.startsWith('rm_')) {
    try {
      await updateDoc(doc(db, 'students', input.studentId), {
        certificateStatus: 'issued',
        certificateId,
        updatedAt: now
      });
      const cachedStudents = loadCache<Student[]>(KEY_STUDENTS, []);
      saveCache(
        KEY_STUDENTS,
        cachedStudents.map(s =>
          s.id === input.studentId
            ? { ...s, certificateStatus: 'issued' as const, certificateId, updatedAt: now }
            : s
        )
      );
    } catch (err) {
      console.warn('Could not update linked student status for readymade certificate:', err);
    }
  }

  let emailResult: { success: boolean; queued?: boolean; error?: string } | undefined;
  if (input.sendEmailNow !== false && input.studentEmail.trim()) {
    const recipientStudent: Student = {
      id: studentId,
      caUid: input.caUid,
      caId: input.caId,
      fullName: input.studentName.trim(),
      email: input.studentEmail.trim(),
      college: (input.college || 'Independent / Campus').trim(),
      semester: (input.semester || 'N/A').trim(),
      initiativeName: input.initiativeName.trim(),
      participationDate: input.participationDate,
      certificateStatus: 'issued',
      certificateId,
      createdAt: now,
      updatedAt: now
    };
    emailResult = await dispatchCertificateEmail(fullCertificate, recipientStudent);
  }

  await logAuditEvent(
    input.actorUid,
    input.actorEmail,
    input.actorRole,
    'READYMADE_CERTIFICATE_ISSUED',
    `Issued readymade ${input.fileType.toUpperCase()} certificate ${certificateId} to ${input.studentName} (${input.studentEmail || 'no email'})`,
    certificateId
  );

  return {
    certificate: fullCertificate,
    emailResult,
    storedInCloudFile: canPersistFileInFirestore
  };
}

export interface UpdateCertificateDetailsInput {
  studentName: string;
  initiativeName: string;
  college: string;
  semester: string;
  participationDate: string;
  caName: string;
  programName: string;
  issuingOrganization?: string;
  status: 'valid' | 'revoked';
  customFields?: Record<string, string>;
  readymadeFileType?: 'pdf' | 'image';
  readymadeFileMime?: string;
  readymadeFileName?: string;
  readymadeFileDataUrl?: string;
}

export async function updateCertificateDetails(
  certificateId: string,
  updates: UpdateCertificateDetailsInput,
  actorUid: string,
  actorEmail: string,
  actorRole: 'admin' | 'ca',
  options?: {
    resendEmail?: boolean;
    recipientEmail?: string;
  }
): Promise<{
  certificate: Certificate;
  emailResult?: { success: boolean; queued?: boolean; error?: string };
}> {
  const cleanId = certificateId.trim();
  if (!cleanId) {
    throw new Error('Missing Certificate ID.');
  }

  let existingCert: Certificate | null = null;
  try {
    const snap = await getDoc(doc(db, 'certificates', cleanId));
    if (snap.exists()) {
      existingCert = snap.data() as Certificate;
    }
  } catch (err) {
    console.warn('Could not fetch certificate from primary DB before update:', err);
  }

  if (!existingCert) {
    const cached = loadCache<Certificate[]>(KEY_CERTS, []);
    existingCert = cached.find(c => c.certificateId === cleanId) || null;
  }

  if (!existingCert) {
    throw new Error(`Certificate ${cleanId} not found.`);
  }

  const now = new Date().toISOString();
  const origin =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'https://google-student-ambassador-2026.web.app';

  const cleanedCustomFields = updates.customFields
    ? Object.fromEntries(
        Object.entries(updates.customFields)
          .map(([k, v]) => [k.trim(), String(v ?? '').trim()])
          .filter(([k]) => k.length > 0)
      )
    : existingCert.customFields;

  const nextCertificate: Certificate = {
    ...existingCert,
    studentName: updates.studentName.trim(),
    initiativeName: updates.initiativeName.trim(),
    college: updates.college.trim() || 'Independent / Campus',
    semester: updates.semester.trim() || 'N/A',
    participationDate: updates.participationDate.trim(),
    caName: updates.caName.trim(),
    programName: updates.programName.trim() || 'Google Student Ambassador Program 2026',
    issuingOrganization:
      updates.issuingOrganization !== undefined
        ? updates.issuingOrganization.trim() || DEFAULT_ISSUING_ORGANIZATION_URL
        : existingCert.issuingOrganization || DEFAULT_ISSUING_ORGANIZATION_URL,
    status: updates.status,
    verificationUrl: existingCert.verificationUrl || `${origin}/verify/${cleanId}`,
    customFields: cleanedCustomFields,
    ...(updates.readymadeFileDataUrl
      ? {
          isReadymade: true,
          readymadeFileType: updates.readymadeFileType || existingCert.readymadeFileType || 'pdf',
          readymadeFileMime: updates.readymadeFileMime || existingCert.readymadeFileMime || 'application/pdf',
          readymadeFileName: updates.readymadeFileName || existingCert.readymadeFileName || `Certificate_${cleanId}`,
          readymadeFileDataUrl: updates.readymadeFileDataUrl
        }
      : {})
  };

  // Update local cache immediately
  const cachedCerts = loadCache<Certificate[]>(KEY_CERTS, []);
  saveCache(
    KEY_CERTS,
    [nextCertificate, ...cachedCerts.filter(c => c.certificateId !== cleanId)]
  );

  // Keep cloud payload safely under Firestore 1 MiB limit
  const canPersistFileInFirestore =
    !nextCertificate.readymadeFileDataUrl || nextCertificate.readymadeFileDataUrl.length <= 920_000;
  const firestorePayload: Certificate = canPersistFileInFirestore
    ? nextCertificate
    : {
        ...nextCertificate,
        readymadeFileDataUrl: undefined
      };

  await withTimeout(
    setDoc(doc(db, 'certificates', cleanId), stripUndefined(firestorePayload), { merge: true }),
    15000,
    'Saving certificate changes timed out. Please check your connection and try again.'
  );

  // Sync linked student record if present (non-synthetic studentId)
  let linkedStudentEmail = (options?.recipientEmail || '').trim();
  let linkedStudentRecord: Student | null = null;
  if (existingCert.studentId && !existingCert.studentId.startsWith('rm_')) {
    try {
      const stuRef = doc(db, 'students', existingCert.studentId);
      const stuSnap = await withTimeout(
        getDoc(stuRef),
        8000,
        'Fetching linked student record timed out.'
      );
      if (stuSnap.exists()) {
        const stuData = stuSnap.data() as Student;
        if (!linkedStudentEmail) {
          linkedStudentEmail = stuData.email;
        }
        const nextStuStatus: Student['certificateStatus'] =
          nextCertificate.status === 'revoked' ? 'revoked' : 'issued';
        const stuUpdates = {
          fullName: nextCertificate.studentName,
          initiativeName: nextCertificate.initiativeName,
          college: nextCertificate.college,
          semester: nextCertificate.semester,
          participationDate: nextCertificate.participationDate,
          certificateStatus: nextStuStatus,
          ...(cleanedCustomFields ? { customFields: cleanedCustomFields } : {}),
          updatedAt: now
        };
        await withTimeout(
          updateDoc(stuRef, stripUndefined(stuUpdates)),
          10000,
          'Updating linked student record timed out.'
        );
        linkedStudentRecord = { ...stuData, ...stuUpdates, id: stuSnap.id };

        const cachedStudents = loadCache<Student[]>(KEY_STUDENTS, []);
        saveCache(
          KEY_STUDENTS,
          cachedStudents.map(s => (s.id === stuSnap.id ? { ...s, ...stuUpdates } : s))
        );
      }
    } catch (err) {
      console.warn('Could not sync linked student record on certificate edit:', err);
    }
  }

  let emailResult: { success: boolean; queued?: boolean; error?: string } | undefined;
  if (options?.resendEmail && linkedStudentEmail) {
    const recipientStudent: Student = linkedStudentRecord || {
      id: existingCert.studentId || `rm_${cleanId}`,
      caUid: nextCertificate.caUid,
      caId: nextCertificate.caId,
      fullName: nextCertificate.studentName,
      email: linkedStudentEmail,
      college: nextCertificate.college,
      semester: nextCertificate.semester,
      initiativeName: nextCertificate.initiativeName,
      participationDate: nextCertificate.participationDate,
      certificateStatus: nextCertificate.status === 'revoked' ? 'revoked' : 'issued',
      certificateId: cleanId,
      customFields: nextCertificate.customFields,
      createdAt: existingCert.issuedAt || now,
      updatedAt: now
    };
    emailResult = await dispatchCertificateEmail(nextCertificate, recipientStudent);
  }

  void logAuditEvent(
    actorUid,
    actorEmail,
    actorRole,
    'CERTIFICATE_UPDATED',
    `Updated certificate ${cleanId} information for ${nextCertificate.studentName} (${nextCertificate.initiativeName})`,
    cleanId
  ).catch(() => {});

  return {
    certificate: nextCertificate,
    emailResult
  };
}
 
/**
 * Public Certificate Verification
 */
export async function getCertificateForVerification(certificateId: string): Promise<Certificate | null> {
  const cleanId = certificateId.trim();
  if (!cleanId) return null;
  const upperId = cleanId.toUpperCase();

  const cached = loadCache<Certificate[]>(KEY_CERTS, []);
  const foundInCache = cached.find(c => c.certificateId.trim().toUpperCase() === upperId);

  const idsToTry = cleanId === upperId ? [cleanId] : [cleanId, upperId];
  const dbsToTry = ACTIVE_FIRESTORE_DB_ID !== '(default)' ? [db, defaultDb] : [db];

  for (const targetDb of dbsToTry) {
    for (const candidateId of idsToTry) {
      try {
        const certRef = doc(targetDb, 'certificates', candidateId);
        const snap = await getDoc(certRef);
        if (snap.exists()) {
          const fromDb = snap.data() as Certificate;
          saveCache(KEY_CERTS, [fromDb, ...cached.filter(c => c.certificateId !== fromDb.certificateId)]);
          return fromDb;
        }
      } catch (error) {
        console.warn('Error fetching verification cert from db:', error);
      }
    }
  }

  return foundInCache || null;
}
 
function sanitizeDirectoryKey(raw: string): string {
  return raw.trim().replace(/\//g, '_');
}

async function writeCaDirectoryEntries(ca: CampusAmbassador): Promise<void> {
  const cleanCaId = ca.caId ? sanitizeDirectoryKey(ca.caId.toUpperCase()) : '';
  const cleanEmail = ca.email ? sanitizeDirectoryKey(ca.email.toLowerCase()) : '';
  const cleanGoogleEmail = ca.googleEmail ? sanitizeDirectoryKey(ca.googleEmail.toLowerCase()) : cleanEmail;

  const payload = {
    uid: ca.uid,
    caId: cleanCaId,
    email: cleanEmail,
    googleEmail: cleanGoogleEmail,
    updatedAt: new Date().toISOString()
  };

  const keys = Array.from(new Set([cleanCaId, cleanEmail, cleanGoogleEmail].filter(Boolean)));
  await Promise.all(
    keys.map(key =>
      setDoc(doc(db, 'caDirectory', key), payload, { merge: true }).catch(err => {
        console.warn(`Firestore caDirectory sync notice for ${key}:`, err);
      })
    )
  );
}

let lastCloudSyncAt = 0;

function normalizeCaRecord(ca: CampusAmbassador): { normalized: CampusAmbassador; changed: boolean } {
  const cleanEmail = (ca.email || '').toLowerCase().trim();
  const rawGoogle = (ca.googleEmail || '').toLowerCase().trim();
  // Repair truncated googleEmail caused by earlier input bug (e.g. single char without @)
  const cleanGoogleEmail = rawGoogle && rawGoogle.includes('@') ? rawGoogle : cleanEmail;
  const cleanCaId = (ca.caId || '').toUpperCase().trim();

  const changed =
    cleanEmail !== ca.email ||
    cleanGoogleEmail !== (ca.googleEmail || '') ||
    cleanCaId !== ca.caId;

  return {
    changed,
    normalized: {
      ...ca,
      email: cleanEmail,
      googleEmail: cleanGoogleEmail,
      caId: cleanCaId
    }
  };
}

async function syncCasToCloud(fromDb: CampusAmbassador[], cached: CampusAmbassador[]): Promise<{ syncedCount: number }> {
  const now = Date.now();
  if (now - lastCloudSyncAt < 3000) {
    return { syncedCount: 0 };
  }
  lastCloudSyncAt = now;

  const deletedUids = getDeletedCaUidSet();
  const dbUidSet = new Set(fromDb.map(c => c.uid));
  const localOnlyCas = cached.filter(c => !dbUidSet.has(c.uid) && !deletedUids.has(c.uid));

  const syncSingle = async (ca: CampusAmbassador, mustWriteDoc: boolean) => {
    const { normalized, changed } = normalizeCaRecord(ca);
    if (mustWriteDoc || changed) {
      await setDoc(doc(db, 'campusAmbassadors', normalized.uid), normalized, { merge: true }).catch(() => {});
    }
    await writeCaDirectoryEntries(normalized);
    await provisionCaFirebaseAuth(normalized.email, normalized.initialPassword || 'Ambassador@2026');
  };

  await Promise.all([
    ...fromDb.filter(ca => !deletedUids.has(ca.uid)).map(ca => syncSingle(ca, false)),
    ...localOnlyCas.map(localCa => syncSingle(localCa, true))
  ]);

  return { syncedCount: fromDb.length + localOnlyCas.length };
}

export async function syncAllCasToCloud(): Promise<{ syncedCount: number }> {
  if (!auth.currentUser || auth.currentUser.email?.toLowerCase().trim() !== 'ayushinfinity98@gmail.com') {
    throw new Error('Please connect your Super Admin Google session (ayushinfinity98@gmail.com) first so Firestore allows cloud sync.');
  }
  lastCloudSyncAt = 0;
  const deletedUids = getDeletedCaUidSet();
  const snap = await getDocs(collection(db, 'campusAmbassadors'));
  const fromDb = snap.docs
    .map(d => ({ ...d.data(), uid: d.id } as CampusAmbassador))
    .filter(c => !deletedUids.has(c.uid));

  // Also check (default) database in case earlier accounts were saved there
  let fromDefaultDb: CampusAmbassador[] = [];
  if (ACTIVE_FIRESTORE_DB_ID !== '(default)') {
    try {
      const defSnap = await getDocs(collection(defaultDb, 'campusAmbassadors'));
      fromDefaultDb = defSnap.docs
        .map(d => ({ ...d.data(), uid: d.id } as CampusAmbassador))
        .filter(c => !deletedUids.has(c.uid));
    } catch {
      // ignore if (default) doesn't exist or denies
    }
  }

  const cached = loadCache<CampusAmbassador[]>(KEY_CAS, INITIAL_CAS).filter(c => !deletedUids.has(c.uid));
  const combinedMap = new Map<string, CampusAmbassador>();
  cached.forEach(c => combinedMap.set(c.uid, c));
  fromDefaultDb.forEach(c => combinedMap.set(c.uid, c));
  fromDb.forEach(c => combinedMap.set(c.uid, c));

  return await syncCasToCloud(fromDb, Array.from(combinedMap.values()));
}

async function provisionCaFirebaseAuth(email: string, password: string): Promise<void> {
  const cleanEmail = email.toLowerCase().trim();
  const cleanPassword = password.trim();
  if (!cleanEmail || !cleanPassword || cleanPassword.length < 6) return;

  const secondaryAuth = getSecondaryAuth();
  try {
    await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, cleanPassword);
  } catch (err: any) {
    // Expected if the CA account already exists in Firebase Auth
    if (err?.code !== 'auth/email-already-in-use') {
      console.warn('Secondary Firebase Auth provisioning notice:', err?.code || err?.message);
    }
  } finally {
    try {
      await firebaseSignOut(secondaryAuth);
    } catch {
      // ignore
    }
  }
}

export async function lookupCaDirectoryByCaId(
  identifier: string
): Promise<{ uid: string; email: string; googleEmail?: string; caId?: string } | null> {
  const trimmed = identifier.trim();
  if (!trimmed) return null;

  const dirKey = sanitizeDirectoryKey(trimmed.includes('@') ? trimmed.toLowerCase() : trimmed.toUpperCase());
  const dbsToCheck = ACTIVE_FIRESTORE_DB_ID !== '(default)' ? [db, defaultDb] : [db];

  for (const targetDb of dbsToCheck) {
    try {
      const snap = await getDoc(doc(targetDb, 'caDirectory', dirKey));
      if (snap.exists()) {
        const data = snap.data() as { uid: string; email: string; googleEmail?: string; caId?: string };
        if (data?.uid && data?.email) {
          return data;
        }
      }
    } catch (error) {
      console.warn('Firestore lookupCaDirectoryByCaId notice:', error);
    }
  }

  // Fallback to local cache / seed CAs
  const deletedUids = getDeletedCaUidSet();
  const cached = loadCache<CampusAmbassador[]>(KEY_CAS, INITIAL_CAS).filter(c => !deletedUids.has(c.uid));
  const lower = trimmed.toLowerCase();
  const upper = trimmed.toUpperCase();
  const match = cached.find(
    c =>
      c.caId?.toUpperCase().trim() === upper ||
      c.email?.toLowerCase().trim() === lower ||
      (c.googleEmail && c.googleEmail.toLowerCase().trim() === lower)
  );
  if (match) {
    return {
      uid: match.uid,
      email: match.email.toLowerCase().trim(),
      googleEmail: (match.googleEmail || match.email).toLowerCase().trim(),
      caId: match.caId.toUpperCase().trim()
    };
  }

  return null;
}

/**
 * Super Admin Management: Campus Ambassadors
 */
export async function getAllCampusAmbassadors(): Promise<CampusAmbassador[]> {
  const deletedUids = getDeletedCaUidSet();

  try {
    const q = query(collection(db, 'campusAmbassadors'));
    const snap = await getDocs(q);
    const fromDb = snap.docs
      .map(d => ({ ...d.data(), uid: d.id } as CampusAmbassador))
      .filter(c => !deletedUids.has(c.uid));
    saveCache(KEY_CAS, fromDb);

    // If Super Admin is signed in, lazily keep caDirectory synced for existing CAs
    if (auth.currentUser?.email?.toLowerCase().trim() === 'ayushinfinity98@gmail.com') {
      void Promise.all(fromDb.map(ca => writeCaDirectoryEntries(ca))).catch(() => {});
    }

    return fromDb;
  } catch (error) {
    console.warn('Firestore getAllCampusAmbassadors fallback to cache:', error);
  }

  return loadCache<CampusAmbassador[]>(KEY_CAS, []).filter(c => !deletedUids.has(c.uid));
}

export type CaLookupResult =
  | { status: 'found'; ca: CampusAmbassador }
  | { status: 'not_registered'; reason: string }
  | { status: 'permission_denied'; errorCode: string; errorMessage: string }
  | { status: 'error'; errorCode: string; errorMessage: string };

async function queryCaInSingleDatabase(
  targetDb: typeof db,
  dbLabel: string,
  emailLower: string
): Promise<CaLookupResult> {
  let firstPermError: any = null;
  let firstOtherError: any = null;

  // 1. Precise query on googleEmail == emailLower
  try {
    const qGoogle = query(
      collection(targetDb, 'campusAmbassadors'),
      where('googleEmail', '==', emailLower),
      limit(1)
    );
    const snapGoogle = await getDocs(qGoogle);
    if (!snapGoogle.empty) {
      const d = snapGoogle.docs[0];
      return { status: 'found', ca: { ...d.data(), uid: d.id } as CampusAmbassador };
    }
  } catch (err: any) {
    const code = err?.code || 'unknown';
    console.error(`[Firestore] campusAmbassadors googleEmail query error (${dbLabel}):`, code, err?.message, err);
    if (code === 'permission-denied' || String(err?.message || '').toLowerCase().includes('permission')) {
      firstPermError = firstPermError || err;
    } else {
      firstOtherError = firstOtherError || err;
    }
  }

  // 2. Precise query on email == emailLower
  try {
    const qEmail = query(
      collection(targetDb, 'campusAmbassadors'),
      where('email', '==', emailLower),
      limit(1)
    );
    const snapEmail = await getDocs(qEmail);
    if (!snapEmail.empty) {
      const d = snapEmail.docs[0];
      return { status: 'found', ca: { ...d.data(), uid: d.id } as CampusAmbassador };
    }
  } catch (err: any) {
    const code = err?.code || 'unknown';
    console.error(`[Firestore] campusAmbassadors email query error (${dbLabel}):`, code, err?.message, err);
    if (code === 'permission-denied' || String(err?.message || '').toLowerCase().includes('permission')) {
      firstPermError = firstPermError || err;
    } else {
      firstOtherError = firstOtherError || err;
    }
  }

  // 3. Single-document direct lookup via caDirectory/{emailLower} -> campusAmbassadors/{uid}
  try {
    const dirKey = sanitizeDirectoryKey(emailLower);
    const dirSnap = await getDoc(doc(targetDb, 'caDirectory', dirKey));
    if (dirSnap.exists()) {
      const dirData = dirSnap.data() as { uid?: string };
      if (dirData?.uid) {
        const docSnap = await getDoc(doc(targetDb, 'campusAmbassadors', dirData.uid));
        if (docSnap.exists()) {
          return { status: 'found', ca: { ...docSnap.data(), uid: docSnap.id } as CampusAmbassador };
        }
      }
    }
  } catch (err: any) {
    const code = err?.code || 'unknown';
    console.error(`[Firestore] caDirectory getDoc error (${dbLabel}):`, code, err?.message, err);
    if (code === 'permission-denied' || String(err?.message || '').toLowerCase().includes('permission')) {
      firstPermError = firstPermError || err;
    } else {
      firstOtherError = firstOtherError || err;
    }
  }

  if (firstPermError) {
    return {
      status: 'permission_denied',
      errorCode: firstPermError?.code || 'permission-denied',
      errorMessage: firstPermError?.message || 'Missing or insufficient permissions.'
    };
  }

  if (firstOtherError) {
    return {
      status: 'error',
      errorCode: firstOtherError?.code || 'firestore-error',
      errorMessage: firstOtherError?.message || 'Firestore query failed.'
    };
  }

  return {
    status: 'not_registered',
    reason: `No matching Campus Ambassador document found for "${emailLower}" in database "${dbLabel}".`
  };
}

/**
 * Login-time lookup: finds ONLY the CA whose normalized Google email or primary email matches.
 * Uses precise, non-recursive limit(1) queries + direct getDoc, explicitly distinguishing
 * empty snapshots ('not_registered') from 'permission_denied'.
 */
export async function lookupCampusAmbassadorByEmail(email: string): Promise<CaLookupResult> {
  const emailLower = (email || '').toLowerCase().trim();
  if (!emailLower) {
    return { status: 'not_registered', reason: 'No email address was provided by Google Sign-In.' };
  }

  const primaryRes = await queryCaInSingleDatabase(db, ACTIVE_FIRESTORE_DB_ID, emailLower);
  if (primaryRes.status === 'found') {
    return primaryRes;
  }

  let fallbackRes: CaLookupResult | null = null;
  if (ACTIVE_FIRESTORE_DB_ID !== '(default)') {
    fallbackRes = await queryCaInSingleDatabase(defaultDb, '(default)', emailLower);
    if (fallbackRes.status === 'found') {
      return fallbackRes;
    }
  }

  if (primaryRes.status === 'permission_denied') {
    return primaryRes;
  }
  if (fallbackRes?.status === 'permission_denied') {
    return fallbackRes;
  }
  if (primaryRes.status === 'error') {
    return primaryRes;
  }
  if (fallbackRes?.status === 'error') {
    return fallbackRes;
  }

  console.warn('[Firestore] CA lookup returned empty snapshots (not registered):', {
    queriedEmail: emailLower,
    databaseId: ACTIVE_FIRESTORE_DB_ID
  });

  return {
    status: 'not_registered',
    reason: `No matching Campus Ambassador document found for "${emailLower}" in Firestore database "${ACTIVE_FIRESTORE_DB_ID}".`
  };
}

export async function getCampusAmbassadorByGoogleEmail(email: string): Promise<CampusAmbassador | null> {
  const res = await lookupCampusAmbassadorByEmail(email);
  if (res.status === 'found') {
    return res.ca;
  }
  if (res.status === 'permission_denied' || res.status === 'error') {
    const err: any = new Error(res.errorMessage);
    err.code = res.errorCode;
    throw err;
  }
  return null;
}

export async function createCampusAmbassadorAccount(
  caData: Omit<CampusAmbassador, 'createdAt' | 'updatedAt' | 'totalStudents' | 'totalCertificates'>,
  adminUid: string,
  adminEmail: string
): Promise<CampusAmbassador> {
  const uid = caData.uid || `ca_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const now = new Date().toISOString();

  const normalizedEmail = caData.email.toLowerCase().trim();
  const normalizedGoogleEmail = (caData.googleEmail || caData.email).toLowerCase().trim();
  const normalizedCaId = caData.caId.toUpperCase().trim();

  const defaultPermissions = caData.permissions || {
    canIssueCertificates: true,
    canImportCsv: true,
    canEditStudents: true,
    canSendEmails: true
  };

  const newCA: CampusAmbassador = {
    ...caData,
    uid,
    caId: normalizedCaId,
    email: normalizedEmail,
    status: caData.status || 'active',
    allowGoogleLogin: caData.allowGoogleLogin !== false,
    googleEmail: normalizedGoogleEmail,
    permissions: defaultPermissions,
    totalStudents: 0,
    totalCertificates: 0,
    createdAt: now,
    updatedAt: now
  };

  unmarkCaUidDeleted(uid);

  // Immediate cache save
  const cached = loadCache<CampusAmbassador[]>(KEY_CAS, INITIAL_CAS);
  saveCache(KEY_CAS, [newCA, ...cached.filter(c => c.uid !== uid)]);

  try {
    await setDoc(doc(db, 'campusAmbassadors', uid), stripUndefined(newCA));
    await writeCaDirectoryEntries(newCA);
  } catch (error) {
    console.warn('Firestore createCampusAmbassadorAccount notice:', error);
  }

  // Provision Firebase Auth email/password account without affecting current Admin session
  await provisionCaFirebaseAuth(normalizedEmail, newCA.initialPassword || 'Ambassador@2026');

  await logAuditEvent(
    adminUid,
    adminEmail,
    'admin',
    'CA_ACCOUNT_CREATED',
    `Created Campus Ambassador account ${newCA.name} (${newCA.caId}, ${newCA.email})`,
    uid
  );
  return newCA;
}

export async function updateCampusAmbassador(
  caUid: string,
  updates: Partial<CampusAmbassador>,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const now = new Date().toISOString();
  const normalizedUpdates: Partial<CampusAmbassador> = { ...updates };
  if (typeof normalizedUpdates.email === 'string') {
    normalizedUpdates.email = normalizedUpdates.email.toLowerCase().trim();
  }
  if (typeof normalizedUpdates.googleEmail === 'string') {
    normalizedUpdates.googleEmail = normalizedUpdates.googleEmail.toLowerCase().trim();
  }
  if (typeof normalizedUpdates.caId === 'string') {
    normalizedUpdates.caId = normalizedUpdates.caId.toUpperCase().trim();
  }

  const cached = loadCache<CampusAmbassador[]>(KEY_CAS, INITIAL_CAS);
  let mergedCA: CampusAmbassador | null = null;
  saveCache(
    KEY_CAS,
    cached.map(c => {
      if (c.uid === caUid) {
        mergedCA = { ...c, ...normalizedUpdates, updatedAt: now };
        return mergedCA;
      }
      return c;
    })
  );

  try {
    const ref = doc(db, 'campusAmbassadors', caUid);
    await updateDoc(ref, stripUndefined({
      ...normalizedUpdates,
      updatedAt: now
    }));

    if (!mergedCA) {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        mergedCA = { ...snap.data(), uid: snap.id } as CampusAmbassador;
      }
    }

    if (mergedCA) {
      await writeCaDirectoryEntries(mergedCA);
      if (normalizedUpdates.email || normalizedUpdates.initialPassword) {
        await provisionCaFirebaseAuth(mergedCA.email, mergedCA.initialPassword || 'Ambassador@2026');
      }
    }
  } catch (error) {
    console.warn('Firestore updateCampusAmbassador notice:', error);
  }

  await logAuditEvent(
    adminUid,
    adminEmail,
    'admin',
    'CA_ACCOUNT_UPDATED',
    `Updated CA ${caUid} details: ${Object.keys(normalizedUpdates).join(', ')}`,
    caUid
  );
}
 
export async function updateCampusAmbassadorSignature(
  caUid: string,
  signatureDataUrl: string,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const now = new Date().toISOString();
  const cached = loadCache<CampusAmbassador[]>(KEY_CAS, []);
  saveCache(
    KEY_CAS,
    cached.map(c => c.uid === caUid ? { ...c, signatureUrl: signatureDataUrl, signatureUpdatedAt: now, updatedAt: now } : c)
  );

  try {
    const ref = doc(db, 'campusAmbassadors', caUid);
    await updateDoc(ref, {
      signatureUrl: signatureDataUrl,
      signatureUpdatedAt: now,
      updatedAt: now
    });
  } catch (error) {
    console.warn('Firestore updateCampusAmbassadorSignature notice:', error);
  }

  await logAuditEvent(
    adminUid,
    adminEmail,
    'admin',
    'CA_SIGNATURE_UPDATED',
    `Updated e-signature image for Campus Ambassador ${caUid}`,
    caUid
  );
}

export async function checkCaUsageForDeletion(caUid: string): Promise<{ studentCount: number; certCount: number }> {
  const cachedStudents = loadCache<Student[]>(KEY_STUDENTS, []).filter(s => s.caUid === caUid);
  const cachedCerts = loadCache<Certificate[]>(KEY_CERTS, []).filter(c => c.caUid === caUid);

  let dbStudentCount = 0;
  let dbCertCount = 0;

  try {
    const [stuSnap, certSnap] = await Promise.all([
      getDocs(query(collection(db, 'students'), where('caUid', '==', caUid))),
      getDocs(query(collection(db, 'certificates'), where('caUid', '==', caUid)))
    ]);
    dbStudentCount = stuSnap.size;
    dbCertCount = certSnap.size;
  } catch (err) {
    console.warn('checkCaUsageForDeletion Firestore notice:', err);
  }

  return {
    studentCount: Math.max(dbStudentCount, cachedStudents.length),
    certCount: Math.max(dbCertCount, cachedCerts.length)
  };
}

export async function deleteCampusAmbassador(
  ca: CampusAmbassador,
  adminUid: string,
  adminEmail: string,
  options?: { deleteAssociatedRecords?: boolean }
): Promise<void> {
  if (!auth.currentUser || auth.currentUser.email?.toLowerCase().trim() !== 'ayushinfinity98@gmail.com') {
    throw new Error('Please connect your Super Admin Google session (ayushinfinity98@gmail.com) first so Firestore allows deleting CA accounts.');
  }

  const deleteAssociatedRecords = Boolean(options?.deleteAssociatedRecords);

  const cleanCaId = ca.caId ? sanitizeDirectoryKey(ca.caId.toUpperCase()) : '';
  const cleanEmail = ca.email ? sanitizeDirectoryKey(ca.email.toLowerCase()) : '';
  const cleanGoogleEmail = ca.googleEmail ? sanitizeDirectoryKey(ca.googleEmail.toLowerCase()) : '';
  const dirKeys = Array.from(new Set([cleanCaId, cleanEmail, cleanGoogleEmail].filter(Boolean)));

  if (deleteAssociatedRecords) {
    const [stuSnap, certSnap, logSnap] = await Promise.all([
      getDocs(query(collection(db, 'students'), where('caUid', '==', ca.uid))),
      getDocs(query(collection(db, 'certificates'), where('caUid', '==', ca.uid))),
      getDocs(query(collection(db, 'emailLogs'), where('caUid', '==', ca.uid)))
    ]);

    await Promise.all([
      ...stuSnap.docs.map(d => deleteDoc(d.ref)),
      ...certSnap.docs.map(d => deleteDoc(d.ref)),
      ...logSnap.docs.map(d => deleteDoc(d.ref))
    ]);

    saveCache(KEY_STUDENTS, loadCache<Student[]>(KEY_STUDENTS, []).filter(s => s.caUid !== ca.uid));
    saveCache(KEY_CERTS, loadCache<Certificate[]>(KEY_CERTS, []).filter(c => c.caUid !== ca.uid));
    saveCache(KEY_EMAIL_LOGS, loadCache<EmailLog[]>(KEY_EMAIL_LOGS, []).filter(l => l.caUid !== ca.uid));
  }

  await withTimeout(
    deleteDoc(doc(db, 'campusAmbassadors', ca.uid)),
    12000,
    'Deleting CA account timed out. Please check your connection and try again.'
  );
  await Promise.all(
    dirKeys.map(k => deleteDoc(doc(db, 'caDirectory', k)).catch(() => {}))
  );

  markCaUidDeleted(ca.uid);
  const cached = loadCache<CampusAmbassador[]>(KEY_CAS, []);
  saveCache(KEY_CAS, cached.filter(c => c.uid !== ca.uid));

  void logAuditEvent(
    adminUid,
    adminEmail,
    'admin',
    'CA_ACCOUNT_DELETED',
    `Deleted Campus Ambassador account ${ca.name} (${ca.caId}, ${ca.email})${deleteAssociatedRecords ? ' along with associated students, certificates, and email logs' : ''}`,
    ca.uid
  ).catch(() => {});
}
 
/**
 * Super Admin Metrics & Audit Logs
 */
export async function getAdminSystemMetrics() {
  try {
    const deletedUids = getDeletedCaUidSet();
    const [casSnap, studentsSnap, certsSnap, logsSnap] = await Promise.all([
      getDocs(collection(db, 'campusAmbassadors')),
      getDocs(collection(db, 'students')),
      getDocs(collection(db, 'certificates')),
      getDocs(collection(db, 'emailLogs'))
    ]);

    const dbCAs = casSnap.docs
      .map(d => ({ ...d.data(), uid: d.id } as CampusAmbassador))
      .filter(c => !deletedUids.has(c.uid));
    const activeCAs = dbCAs.filter(c => c.status === 'active').length;

    const emailLogs = logsSnap.docs.map(d => d.data() as EmailLog);
    const successfulEmails = emailLogs.filter(l => l.status === 'sent' || l.status === 'delivered').length;
    const failedEmails = emailLogs.filter(l => l.status === 'failed').length;

    return {
      totalCAs: dbCAs.length,
      activeCAs,
      totalStudents: studentsSnap.size,
      totalCertificates: certsSnap.size,
      successfulEmails,
      failedEmails
    };
  } catch (error) {
    console.warn('Using cache for metrics calculation:', error);
    const cas = loadCache<CampusAmbassador[]>(KEY_CAS, []);
    const students = loadCache<Student[]>(KEY_STUDENTS, []);
    const certs = loadCache<Certificate[]>(KEY_CERTS, []);
    const logs = loadCache<EmailLog[]>(KEY_EMAIL_LOGS, []);
    return {
      totalCAs: cas.length,
      activeCAs: cas.filter(c => c.status === 'active').length,
      totalStudents: students.length,
      totalCertificates: certs.length,
      successfulEmails: logs.filter(l => l.status === 'sent' || l.status === 'delivered').length,
      failedEmails: logs.filter(l => l.status === 'failed').length
    };
  }
}
 
export async function getAuditLogsList(maxCount = 200): Promise<AuditLog[]> {
  const cached = loadCache<AuditLog[]>(KEY_AUDIT, []);
 
  try {
    const q = query(collection(db, 'auditLogs'), limit(maxCount));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const fromDb = snap.docs.map(d => ({ ...d.data(), id: d.id } as AuditLog));
      const map = new Map<string, AuditLog>();
      cached.forEach(l => map.set(l.id, l));
      fromDb.forEach(l => map.set(l.id, l));
      const merged = Array.from(map.values()).sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );
      saveCache(KEY_AUDIT, merged);
      return merged.slice(0, maxCount);
    }
  } catch (error) {
    console.warn('Error fetching audit logs from firestore:', error);
  }
 
  return cached.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()).slice(0, maxCount);
}
 
export async function logCAStatusChange(
  caUid: string,
  caName: string,
  newStatus: 'active' | 'deactivated' | 'suspended',
  adminUid: string,
  adminEmail: string
): Promise<void> {
  await logAuditEvent(
    adminUid,
    adminEmail,
    'admin',
    'CA_STATUS_CHANGED',
    `Updated Campus Ambassador ${caName} status to "${newStatus.toUpperCase()}"`,
    caUid
  );
}
 
export async function logEmailTemplateChange(
  subject: string,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  await logAuditEvent(
    adminUid,
    adminEmail,
    'admin',
    'EMAIL_TEMPLATE_UPDATED',
    `Modified central certificate email template. Subject: "${subject.substring(0, 60)}"`,
    'default_certificate'
  );
}
 
export async function getEmailLogsForCA(caUid: string): Promise<EmailLog[]> {
  const cached = loadCache<EmailLog[]>(KEY_EMAIL_LOGS, []);
  let caLogs = cached.filter(l => l.caUid === caUid);
 
  try {
    const q = query(collection(db, 'emailLogs'), where('caUid', '==', caUid));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const fromDb = snap.docs.map(d => d.data() as EmailLog);
      return fromDb;
    }
  } catch (error) {
    console.warn('Error fetching CA email logs from db:', error);
  }
 
  return caLogs;
}
 
