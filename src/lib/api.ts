const RETRYABLE_STATUSES = new Set([500, 503]);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  let attempt = 0;
  for (;;) {
    const res = await fetch(input, {
      ...init,
      credentials: 'include',
    });

    if (res.status === 401 && window.location.pathname !== '/auth') {
      window.location.href = '/auth';
      return new Promise<Response>(() => {});
    }

    if (!RETRYABLE_STATUSES.has(res.status) || attempt >= 2) {
      return res;
    }

    attempt += 1;
    await sleep(400 * attempt);
  }
}

export interface ServerInfo {
  webName?: string;
  sidebarTitle?: string;
  sidebarLogoUrl?: string;
  tg_channel?: string;
  tgChannel?: string;
  tg_username?: string;
  tg_bot?: string;
  directLogin?: boolean;
  maintenanceMode?: boolean;
  sharedLogin?: boolean;
}

export interface BatchItem {
  _id?: string;
  batchId: string;
  batchName: string;
  name?: string;
  batchImage?: string;
  language?: string;
  template?: string;
  startDate?: string;
  endDate?: string;
  batchPrice?: number;
  byName?: string;
}

export interface StudyHistoryItem {
  _id?: string;
  type: 'lecture' | 'note' | 'dpp-pdf' | 'dpp-video';
  contentId: string;
  title: string;
  watchedAt: string;
  url?: string;
  teacherIds?: string[];
  meta?: {
    route?: string;
    duration?: number;
    batchId?: string;
    subjectId?: string;
    schedule?: Record<string, unknown>;
  };
}

export async function fetchServerInfo(): Promise<ServerInfo | null> {
  try {
    const res = await fetch('/api/auth/serverInfo', { cache: 'no-store' });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function fetchAllBatches(page = 1) {
  const res = await apiFetch(`/api/AllBatches?page=${encodeURIComponent(String(page))}`);
  if (!res.ok) throw new Error('Failed to fetch batches');
  return res.json();
}

export async function searchBatches(name: string, page = 1) {
  const res = await apiFetch(
    `/api/searchBatch?name=${encodeURIComponent(name)}&page=${encodeURIComponent(String(page))}`
  );
  if (!res.ok) throw new Error('Failed to search batches');
  return res.json();
}

export async function fetchBatchInfo(batchId: string, type: 'details' | 'announcement', page?: number) {
  let url = `/api/BatchInfo?BatchId=${encodeURIComponent(batchId)}&Type=${encodeURIComponent(type)}`;
  if (type === 'announcement' && page !== undefined) {
    url += `&page=${encodeURIComponent(String(page))}`;
  }
  const res = await apiFetch(url);
  if (!res.ok) throw new Error('Failed to fetch batch details');
  return res.json();
}

export async function fetchSubjectInfo(batchId: string, subjectId: string, page = 1) {
  const url = `/api/SubjectInfo?BatchId=${encodeURIComponent(batchId)}&SubjectId=${encodeURIComponent(subjectId)}&page=${encodeURIComponent(String(page))}`;
  const res = await apiFetch(url);
  if (!res.ok) throw new Error('Failed to load chapters');
  return res.json();
}

export async function fetchTopicInfo(
  batchId: string,
  subjectId: string,
  topicId: string,
  contentType: string,
  page = 1
) {
  const url = `/api/TopicInfo?BatchId=${encodeURIComponent(batchId)}&SubjectId=${encodeURIComponent(subjectId)}&TopicId=${encodeURIComponent(topicId)}&ContentType=${encodeURIComponent(contentType)}&page=${encodeURIComponent(String(page))}`;
  const res = await apiFetch(url);
  if (!res.ok) throw new Error('Failed to fetch topic content');
  return res.json();
}

export async function fetchPdfUrl(
  batchId: string,
  subjectId: string,
  pdfId: string,
  attachmentId?: string
) {
  const params = new URLSearchParams({
    BatchId: batchId,
    SubjectId: subjectId,
    PdfId: pdfId,
  });
  if (attachmentId) {
    params.set('AttachmentId', attachmentId);
  }
  const res = await apiFetch(`/api/GetPdf?${params.toString()}`);
  if (!res.ok) throw new Error('Failed to fetch PDF');
  return res.json();
}

export async function fetchScheduleDetails(batchId: string, subjectId: string, contentId: string) {
  const params = new URLSearchParams({
    BatchId: batchId,
    SubjectId: subjectId,
    ContentId: contentId,
  });
  const res = await apiFetch(`/api/Schedule?${params.toString()}`);
  if (!res.ok) throw new Error('Unable to load lecture attachments');
  return res.json();
}

function joinPdfBaseAndKey(baseUrl: unknown, key: unknown): string {
  const b = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  const k = typeof key === 'string' ? key.trim() : '';
  if (!b || !k) return '';
  if (b.endsWith('/') && k.startsWith('/')) return `${b}${k.slice(1)}`;
  if (b.endsWith('/') || k.startsWith('/')) return `${b}${k}`;
  return `${b}/${k}`;
}

export function extractPdfUrlFromPayload(payload: unknown, preferredAttachmentId = ''): string {
  if (!payload) return '';
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : '';
  }
  if (Array.isArray(payload)) {
    if (preferredAttachmentId) {
      const preferred = payload.find(
        (item) =>
          item &&
          typeof item === 'object' &&
          String((item as Record<string, unknown>)._id || '') === preferredAttachmentId
      );
      if (preferred) {
        const hit = extractPdfUrlFromPayload(preferred, preferredAttachmentId);
        if (hit) return hit;
      }
    }
    for (const item of payload) {
      const hit = extractPdfUrlFromPayload(item, preferredAttachmentId);
      if (hit) return hit;
    }
    return '';
  }
  if (typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const directKey of ['url', 'fileUrl', 'pdfUrl', 'link']) {
      const val = obj[directKey];
      if (typeof val === 'string' && /^https?:\/\//i.test(val.trim())) {
        return val.trim();
      }
    }
    const joined = joinPdfBaseAndKey(obj.baseUrl, obj.key);
    if (joined) return joined;

    for (const nestedKey of ['data', 'attachmentIds', 'homeworkIds', 'attachment']) {
      if (obj[nestedKey]) {
        const hit = extractPdfUrlFromPayload(obj[nestedKey], preferredAttachmentId);
        if (hit) return hit;
      }
    }
  }
  return '';
}

export async function resolvePdfDocumentUrl(params: {
  batchId: string;
  subjectId: string;
  pdfId?: string;
  attachmentId?: string;
  attachment?: Record<string, any>;
}): Promise<string> {
  const attId = params.attachmentId || (params.attachment?._id ? String(params.attachment._id) : '');
  const direct = extractPdfUrlFromPayload(params.attachment, attId);
  if (direct) return direct;

  const pdfId = params.pdfId || attId;
  if (params.batchId && params.subjectId && pdfId) {
    try {
      const res = await fetchPdfUrl(params.batchId, params.subjectId, pdfId, attId || undefined);
      const url = extractPdfUrlFromPayload(res, attId);
      if (url) return url;
    } catch {
      // Retry without AttachmentId in case schedule/attachment schema omits AttachmentId
    }

    if (attId) {
      try {
        const resNoAtt = await fetchPdfUrl(params.batchId, params.subjectId, pdfId);
        const url = extractPdfUrlFromPayload(resNoAtt, attId);
        if (url) return url;
      } catch {
        // Continue to Schedule fallback
      }
    }

    try {
      const schedRes = await fetchScheduleDetails(params.batchId, params.subjectId, pdfId);
      const url = extractPdfUrlFromPayload(schedRes?.data, attId);
      if (url) return url;
    } catch {
      // Exhausted fallbacks
    }
  }

  throw new Error('PDF file not found');
}

const TRUSTED_PDF_PROXY_SUFFIXES = [
  'pw.live',
  'physicswallah.live',
  'penpencil.co',
  'cloudfront.net',
  'amazonaws.com',
];

export function isTrustedPdfProxyUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return TRUSTED_PDF_PROXY_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

export function buildPdfViewerUrl(rawUrl: string, title = 'Document', download = false): string {
  if (!rawUrl) return '';
  if (!isTrustedPdfProxyUrl(rawUrl)) return rawUrl;
  const qs = new URLSearchParams({
    url: rawUrl,
    name: title || 'Document',
  });
  if (download) qs.set('download', '1');
  return `/api/pdf-proxy?${qs.toString()}`;
}

export function triggerPdfDownload(rawUrl: string, title: string): void {
  const downloadUrl = buildPdfViewerUrl(rawUrl, title, true);
  const safeName = `${(title || 'document').replace(/[\\/:*?"<>|]/g, ' ').trim() || 'document'}.pdf`;
  const a = document.createElement('a');
  a.href = downloadUrl;
  a.download = safeName;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function getIstDateKey(offsetDays = 0): string {
  const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000 + offsetDays * 86400000);
  return istNow.toISOString().slice(0, 10);
}

export async function fetchTodaysSchedule(batchId: string) {
  const res = await apiFetch('/api/todays-schedule', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ batchId }),
  });
  if (!res.ok) throw new Error("Failed to load today's classes");
  return res.json();
}

export async function fetchWeeklySchedules(
  batchId: string,
  startDate: string,
  endDate: string,
  page = 1
) {
  const params = new URLSearchParams({
    batchId,
    startDate,
    endDate,
    page: String(page),
  });
  const res = await apiFetch(`/api/weekly-schedules?${params.toString()}`);
  if (!res.ok) throw new Error('Failed to load weekly schedule');
  return res.json();
}

export async function fetchBatchTests(batchId: string) {
  const params = new URLSearchParams({ batchId });
  const res = await apiFetch(`/api/batch-tests?${params.toString()}`);
  if (!res.ok) throw new Error('Failed to load batch tests');
  return res.json();
}

export async function fetchTestInstructions(testId: string, batchId: string) {
  const params = new URLSearchParams({ testId, batchId });
  const res = await apiFetch(`/api/test-instructions?${params.toString()}`);
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.success === false) {
    throw new Error(data?.message || 'Unable to load test instructions');
  }
  return data;
}

export async function fetchBatchTestQuestions(params: {
  testId: string;
  batchId: string;
  type?: string;
}) {
  const qs = new URLSearchParams({
    testId: params.testId,
    batchId: params.batchId,
    type: params.type || 'Start',
    testSource: 'BATCH_TEST_SERIES',
  });
  const res = await apiFetch(`/api/batch-tests?${qs.toString()}`);
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.success === false) {
    throw new Error(data?.message || 'Unable to load test questions');
  }
  return data;
}

export async function fetchDppList(params: {
  batchId: string;
  subjectId: string;
  batchSubjectId: string;
  chapterId: string;
  page?: number;
  limit?: number;
}) {
  const qs = new URLSearchParams({
    batchId: params.batchId,
    subjectId: params.subjectId,
    batchSubjectId: params.batchSubjectId,
    chapterId: params.chapterId,
    page: String(params.page ?? 1),
    limit: String(params.limit ?? 20),
  });
  const res = await apiFetch(`/api/dpp-list?${qs.toString()}`);
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.success === false) {
    throw new Error(data?.message || 'Unable to load DPP quizzes');
  }
  return data;
}

export async function fetchDppTestQuestions(params: {
  testId: string;
  batchId: string;
  batchScheduleId?: string;
  subjectId?: string;
  exerciseId?: string;
  type?: string;
}) {
  const qs = new URLSearchParams({
    testId: params.testId,
    batchId: params.batchId,
    type: params.type || 'Start',
    batchScheduleId: params.batchScheduleId || '',
    subjectId: params.subjectId || '',
    exerciseId: params.exerciseId || params.testId,
    testSource: 'BATCH_QUIZ',
  });
  const res = await apiFetch(`/api/dpp-tests?${qs.toString()}`);
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.success === false) {
    throw new Error(data?.message || 'Unable to start DPP quiz');
  }
  return data;
}

export async function fetchTeacherDetails(ids: string[]) {
  if (ids.length === 0) return { data: [] };
  const res = await apiFetch('/api/get-user-details-list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idsParam: ids.join(',') }),
  });
  if (!res.ok) throw new Error('Failed to get teacher details');
  return res.json();
}

export async function fetchAboutMe() {
  const res = await apiFetch('/api/AboutMe', { method: 'GET' });
  if (!res.ok) throw new Error('Failed to fetch enrolled batches');
  const data = await res.json();
  if (!Array.isArray(data?.enrolledBatches)) {
    return { ...data, enrolledBatches: [] };
  }
  return data;
}

export async function enrollBatchApi(batchId: string, name: string) {
  const res = await apiFetch('/api/enrollBatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ batchId, name }),
  });
  if (!res.ok) throw new Error('Failed to enroll batch');
  return res.json();
}

export async function unenrollBatchApi(batchId: string, name: string) {
  const res = await apiFetch('/api/UnenrollBatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ batchId, name }),
  });
  if (!res.ok) throw new Error('Failed to unenroll batch');
  return res.json();
}

export async function logoutApi() {
  try {
    await fetch('/api/logout', { method: 'POST', credentials: 'include' });
  } catch {
    // Ignore
  }
  try {
    localStorage.removeItem('USER_DATA');
  } catch {
    // Ignore
  }
}

export function getLocalEnrolledBatches(): BatchItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem('enrolledBatches') || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function setLocalEnrolledBatches(batches: BatchItem[]) {
  try {
    localStorage.setItem('enrolledBatches', JSON.stringify(batches));
    window.dispatchEvent(new Event('batchesUpdated'));
  } catch {
    // Ignore
  }
}

export function recordStudyHistory(item: StudyHistoryItem) {
  try {
    const raw = JSON.parse(localStorage.getItem('studyHistory') || '[]');
    const list: StudyHistoryItem[] = Array.isArray(raw) ? raw : [];
    const filtered = list.filter(
      (entry) => !(entry.type === item.type && entry.contentId === item.contentId)
    );
    const updated = [item, ...filtered].slice(0, 120);
    localStorage.setItem('studyHistory', JSON.stringify(updated));
    window.dispatchEvent(new Event('studyHistoryUpdated'));
  } catch {
    // Ignore
  }
}

export function getStudyHistory(): StudyHistoryItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem('studyHistory') || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function clearStudyHistory() {
  try {
    localStorage.removeItem('studyHistory');
    window.dispatchEvent(new Event('studyHistoryUpdated'));
  } catch {
    // Ignore
  }
}

export function formatDisplayDate(input?: string): string {
  if (!input) return '—';
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return input;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function getScheduleTimingState(schedule: Record<string, any>) {
  const status = String(schedule?.status || '').toUpperCase();
  const isCancelled = status === 'CANCELLED' || status === 'CANCELED';
  const isCompleted = status === 'COMPLETED' || status === 'ENDED';
  const now = Date.now();
  const start = schedule?.startTime ? new Date(schedule.startTime).getTime() : NaN;
  const end = schedule?.endTime ? new Date(schedule.endTime).getTime() : NaN;
  const isLive =
    !isCancelled &&
    !isCompleted &&
    (status === 'LIVE' ||
      (Number.isFinite(start) && Number.isFinite(end) && now >= start && now <= end));
  const isUpcoming =
    !isCancelled && !isCompleted && !isLive && Number.isFinite(start) && start > now;
  return { isCancelled, isLive, isUpcoming };
}

export function openWatchPlayer(params: {
  batchId: string;
  subjectId: string;
  childId: string;
  type?: string;
  videoUrl?: string;
  isLocked?: boolean;
  topicId?: string;
  isLive?: boolean;
}) {
  const videoType = params.type || 'penpencilvdo';
  const useLivePlayer = Boolean(params.isLive) && videoType.toLowerCase() !== 'youtube';

  const qs = new URLSearchParams({
    batchId: params.batchId,
    SubjectId: params.subjectId || 'subject',
    ChildId: params.childId,
  });

  if (useLivePlayer) {
    if (params.topicId) qs.set('topicId', params.topicId);
    window.location.assign(`/live?${qs.toString()}`);
    return;
  }

  qs.set('Type', videoType);
  if (params.videoUrl) qs.set('VideoUrl', params.videoUrl);
  if (params.isLocked !== undefined) qs.set('isLocked', String(params.isLocked));
  if (params.topicId) qs.set('topicId', params.topicId);
  window.location.assign(`/watch?${qs.toString()}`);
}
