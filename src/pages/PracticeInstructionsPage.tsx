import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, FileQuestion, Languages } from 'lucide-react';
import { fetchTestInstructions } from '../lib/api';
import { sanitizeHtmlFragment } from '../components/MathHtmlContent';
import { PoweredByFooter } from '../components/PoweredByFooter';
import { toast } from '../components/Toast';

export function PracticeInstructionsPage() {
  const { testId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const batchId = searchParams.get('batchId') || '';

  const [data, setData] = useState<Record<string, any> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lang, setLang] = useState('en');

  useEffect(() => {
    if (!testId) return;
    if (!batchId) {
      setError('Batch information is missing for this test.');
      setLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchTestInstructions(testId, batchId);
        if (cancelled) return;
        const info = res?.data || res;
        setData(info);
        const langs: string[] = Array.isArray(info?.languages)
          ? info.languages
          : Array.isArray(info?.languageCodes)
            ? info.languageCodes.map((l: any) => String(l?.code || l))
            : [];
        if (langs.length > 0 && langs[0]) {
          setLang(String(langs[0]));
        }
      } catch (err: any) {
        if (!cancelled) {
          const msg = err?.message || 'Unable to load instructions';
          setError(msg);
          toast.error(msg);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [testId, batchId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f5f4ff] dark:bg-background">
        <div className="h-[62px] border-b bg-background" />
        <div className="mx-auto max-w-5xl p-5">
          <div className="skeleton-shimmer h-24 rounded-xl" />
          <div className="skeleton-shimmer mt-4 h-[420px] rounded-xl" />
        </div>
      </div>
    );
  }

  const rawLangs: any[] = Array.isArray(data?.languages)
    ? data.languages
    : Array.isArray(data?.languageCodes)
      ? data.languageCodes
      : [];
  const languages = rawLangs
    .map((item) => (typeof item === 'string' ? item : String(item?.code || '')))
    .filter(Boolean);

  const totalQuestions = Number(data?.totalQuestions || 0);
  const totalMarks = Number(data?.totalMarks || 0);
  const maxDuration = Number(data?.maxDuration || 0);

  const generalHtml = sanitizeHtmlFragment(
    String(
      data?.multiGeneralInstructions?.[lang] ||
        data?.multiGeneralInstructions?.en ||
        '<p>Read each question carefully before selecting your answer.</p>'
    )
  );
  const rawTestInst = String(
    data?.multiTestInstructions?.[lang] || data?.multiTestInstructions?.en || ''
  );
  const testInstHtml = rawTestInst.replace(/<[^>]*>/g, '').trim()
    ? sanitizeHtmlFragment(rawTestInst)
    : '';

  const handleStartTest = () => {
    if (error) return;
    const nextQs = new URLSearchParams({
      type: searchParams.get('type') || 'Start',
      source: searchParams.get('source') || 'BATCH_TEST_SERIES',
      testSource: searchParams.get('testSource') || 'BATCH_TEST_SERIES',
      mode: searchParams.get('mode') || 'Online',
      startTime: searchParams.get('startTime') || '0',
      lang: lang || 'en',
    });
    if (batchId) nextQs.set('batchId', batchId);
    for (const key of ['batchScheduleId', 'scheduleId', 'subjectId', 'exerciseId']) {
      const val = searchParams.get(key);
      if (val) nextQs.set(key, val);
    }
    navigate(`/practice-v2/test/${encodeURIComponent(testId)}?${nextQs.toString()}`);
  };

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else if (batchId) {
      navigate(`/study/batches/${encodeURIComponent(batchId)}?tab=tests`);
    } else {
      navigate('/study/batches');
    }
  };

  return (
    <div className="min-h-screen bg-[#f5f4ff] pb-24 text-foreground dark:bg-background">
      <header className="sticky top-0 z-20 flex h-[62px] items-center justify-between border-b bg-background px-5">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-2 text-sm font-medium hover:text-[#5a4bda] whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back</span>
        </button>
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Test Instructions
        </span>
      </header>

      <main className="mx-auto max-w-5xl p-3 sm:p-5">
        <section className="rounded-t-xl bg-[#efedff] px-4 py-5 dark:bg-[#7567ee]/10 sm:px-6">
          <h1 className="text-base font-semibold sm:text-lg">
            {String(data?.name || 'Test Instructions')}
          </h1>

          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs tabular-nums text-muted-foreground">
            <FileQuestion className="h-4 w-4" />
            {totalQuestions > 0 && <span>{totalQuestions} Questions</span>}
            {totalQuestions > 0 && totalMarks > 0 && <span aria-hidden="true">|</span>}
            {totalMarks > 0 && <span>{totalMarks} Marks</span>}
            {(totalQuestions > 0 || totalMarks > 0) && maxDuration > 0 && (
              <span aria-hidden="true">|</span>
            )}
            {maxDuration > 0 && <span>{maxDuration} min</span>}
          </div>

          {languages.length > 1 && (
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <Languages className="h-4 w-4 text-muted-foreground" />
              {languages.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLang(code)}
                  className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                    lang === code
                      ? 'border-[#7567ee] bg-[#7567ee] text-white'
                      : 'bg-background hover:border-[#7567ee]/60'
                  }`}
                >
                  {code === 'hi' ? 'हिंदी' : code === 'en' ? 'English' : code.toUpperCase()}
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-b-xl border bg-background px-5 py-6 sm:px-7">
          {error ? (
            <div className="py-16 text-center">
              <p className="text-lg font-semibold">Test unavailable</p>
              <p className="mt-2 text-sm text-muted-foreground">{error}</p>
            </div>
          ) : (
            <>
              <p className="mb-4 text-sm font-semibold">General Instructions</p>
              <div
                className="prose prose-sm max-w-none text-foreground dark:prose-invert"
                dangerouslySetInnerHTML={{ __html: generalHtml }}
              />

              {testInstHtml && (
                <div className="mt-8 border-t pt-6">
                  <p className="mb-4 text-sm font-semibold">Specific Test Instructions</p>
                  <div
                    className="prose prose-sm max-w-none text-foreground dark:prose-invert"
                    dangerouslySetInnerHTML={{ __html: testInstHtml }}
                  />
                </div>
              )}

              <PoweredByFooter className="mt-8" />
            </>
          )}
        </section>
      </main>

      {!error && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-background px-4 py-3">
          <div className="mx-auto flex max-w-5xl justify-end">
            <button
              type="button"
              onClick={handleStartTest}
              className="rounded-md bg-[#5a4bda] px-7 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90 whitespace-nowrap shrink-0"
            >
              Start Test
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
