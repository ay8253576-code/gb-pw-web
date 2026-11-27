import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronLeft,
  Clock3,
  Eye,
  Grid3x3,
  Languages,
  MinusCircle,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react';
import { fetchBatchTestQuestions, fetchDppTestQuestions } from '../lib/api';
import { MathHtmlContent } from '../components/MathHtmlContent';
import { PoweredByFooter } from '../components/PoweredByFooter';
import { toast } from '../components/Toast';

interface PracticeRunnerPageProps {
  mode: 'dpp' | 'test';
}

function isNumericQuestion(q: Record<string, any> | undefined): boolean {
  return String(q?.type || '').toLowerCase() === 'numeric';
}

function isAnswerCorrect(q: Record<string, any> | undefined, answer: string): boolean {
  if (!q || !String(answer || '').trim()) return false;
  if (!isNumericQuestion(q)) {
    const solutions = Array.isArray(q.solutions) ? q.solutions.map(String) : [];
    return solutions.includes(String(answer));
  }
  const expectedStr = String(q?.solutionText || '').trim();
  const actualStr = String(answer).trim();
  if (!expectedStr) return false;
  const expectedNum = Number(expectedStr);
  const actualNum = Number(actualStr);
  if (Number.isFinite(expectedNum) && Number.isFinite(actualNum)) {
    const decimals = Number.isInteger(q?.numericDecimalLimit)
      ? Math.max(0, Number(q.numericDecimalLimit))
      : 6;
    return Math.abs(actualNum - expectedNum) <= Math.pow(10, -decimals) / 2;
  }
  return actualStr === expectedStr;
}

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return [hrs, mins, rem].map((v) => String(v).padStart(2, '0')).join(':');
}

export function PracticeRunnerPage({ mode }: PracticeRunnerPageProps) {
  const { testId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const batchId = searchParams.get('batchId') || '';
  const subjectId = searchParams.get('subjectId') || '';
  const batchScheduleId =
    searchParams.get('batchScheduleId') || searchParams.get('scheduleId') || '';
  const exerciseId = searchParams.get('exerciseId') || testId;
  const startType = searchParams.get('type') || 'Start';
  const testSource =
    searchParams.get('testSource') ||
    searchParams.get('source') ||
    (mode === 'test' ? 'BATCH_TEST_SERIES' : 'BATCH_QUIZ');

  const [payload, setPayload] = useState<Record<string, any> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [language, setLanguage] = useState<'en' | 'hi'>(
    searchParams.get('lang') === 'hi' ? 'hi' : 'en'
  );
  const [remainingSecs, setRemainingSecs] = useState(0);
  const [initialDurationSecs, setInitialDurationSecs] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [mobileGridOpen, setMobileGridOpen] = useState(false);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);

  const isBatchTest = mode === 'test' || testSource === 'BATCH_TEST_SERIES';

  useEffect(() => {
    if (!testId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError('');
      try {
        const res = isBatchTest
          ? await fetchBatchTestQuestions({
              testId,
              batchId,
              type: startType,
            })
          : await fetchDppTestQuestions({
              testId,
              batchId,
              batchScheduleId,
              subjectId,
              exerciseId,
              type: startType,
            });

        if (cancelled) return;
        const data = res?.data || res;
        const secs = Math.max(0, Number(data?.remainingDuration || 0));
        setPayload(data);
        setRemainingSecs(secs);
        setInitialDurationSecs(secs);
        setCurrentIdx(0);
        setAnswers({});
        setSubmitted(false);
      } catch (err: any) {
        if (!cancelled) {
          const msg =
            err?.message || (isBatchTest ? 'Unable to load test' : 'Unable to start DPP Quiz');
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
  }, [testId, batchId, batchScheduleId, subjectId, exerciseId, startType, isBatchTest]);

  const questions: Record<string, any>[] = useMemo(() => {
    const sections = Array.isArray(payload?.sections) ? payload.sections : [];
    return sections.flatMap((sec: any) =>
      (Array.isArray(sec?.questions) ? sec.questions : []).map((q: any) => ({
        ...q,
        sectionName: String(sec?.name || ''),
      }))
    );
  }, [payload]);

  useEffect(() => {
    if (loading || submitted || remainingSecs <= 0) return;
    const timer = window.setInterval(() => {
      setRemainingSecs((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loading, submitted, remainingSecs]);

  useEffect(() => {
    if (!loading && questions.length > 0 && initialDurationSecs > 0 && remainingSecs === 0 && !submitted) {
      setSubmitted(true);
      toast.info('Time is over. Your result is ready.');
    }
  }, [loading, questions.length, initialDurationSecs, remainingSecs, submitted]);

  const summary = useMemo(() => {
    return questions.reduce(
      (acc, q) => {
        const ans = answers[q._id];
        if (!ans) {
          acc.unanswered += 1;
        } else if (isAnswerCorrect(q, ans)) {
          acc.correct += 1;
          acc.marks += Number(q?.positiveMarks || 0);
        } else {
          acc.incorrect += 1;
          acc.marks -= Number(q?.negativeMarks || 0);
        }
        return acc;
      },
      { correct: 0, incorrect: 0, unanswered: 0, marks: 0 }
    );
  }, [answers, questions]);

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else if (batchId) {
      navigate(`/study/batches/${encodeURIComponent(batchId)}`);
    } else {
      navigate('/study/batches');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background" aria-busy="true" aria-label="Loading Practice">
        <header className="grid h-[70px] grid-cols-[1fr_auto_1fr] items-center border-b px-4 lg:h-[84px] lg:px-8">
          <div className="skeleton-shimmer h-8 w-8 rounded-md" />
          <div className="skeleton-shimmer h-5 w-24 rounded" />
          <div className="skeleton-shimmer h-10 w-28 justify-self-end rounded-lg" />
        </header>
        <div className="lg:grid lg:h-[calc(100vh-84px)] lg:grid-cols-[minmax(0,1fr)_365px]">
          <main className="relative flex min-h-[calc(100vh-70px)] min-w-0 flex-col lg:min-h-0 lg:border-r">
            <section className="flex-1 px-4 py-5 pb-24 sm:px-7 lg:px-8 lg:py-7">
              <div className="mt-4 max-w-4xl space-y-3">
                <div className="skeleton-shimmer h-5 w-full rounded" />
                <div className="skeleton-shimmer h-5 w-11/12 rounded" />
                <div className="skeleton-shimmer h-5 w-3/5 rounded" />
              </div>
              <div className="mt-7 max-w-5xl space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="skeleton-shimmer h-[72px] w-full rounded-lg" />
                ))}
              </div>
            </section>
          </main>
          <aside className="hidden bg-muted/20 p-4 lg:block">
            <div className="skeleton-shimmer h-20 rounded-xl" />
            <div className="mt-6 grid grid-cols-6 gap-3">
              {Array.from({ length: 18 }).map((_, i) => (
                <div key={i} className="skeleton-shimmer h-11 rounded-md" />
              ))}
            </div>
          </aside>
        </div>
      </div>
    );
  }

  if (error || questions.length === 0) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center">
        <h1 className="text-xl font-bold">
          {isBatchTest ? 'Test is unavailable' : 'DPP Quiz is unavailable'}
        </h1>
        <p className="mt-2 max-w-md text-sm text-muted-foreground">
          {error || 'No questions were returned for this practice set.'}
        </p>
        <button
          type="button"
          onClick={handleBack}
          className="mt-5 rounded-md bg-[#7567ee] px-5 py-2.5 text-sm font-semibold text-white"
        >
          Go back
        </button>
      </div>
    );
  }

  const currentQuestion = questions[currentIdx];
  const hasHindiOption = Boolean(currentQuestion?.texts?.hi || currentQuestion?.imageIds?.hi);
  const answeredCount = Object.keys(answers).length;
  const unansweredCount = Math.max(0, questions.length - answeredCount);
  const mobileSliceStart = Math.min(Math.max(0, currentIdx - 2), Math.max(0, questions.length - 6));
  const mobileSlice = questions.slice(mobileSliceStart, mobileSliceStart + 6);

  const diffNum = Number(currentQuestion?.difficultyLevel || 2);
  const difficultyLabel = diffNum === 1 ? 'EASY' : diffNum === 2 ? 'MEDIUM' : 'HARD';

  // Submitted Score & Full Solutions Breakdown
  if (submitted) {
    const accuracy =
      questions.length > 0 ? Math.round((summary.correct / questions.length) * 100) : 0;

    return (
      <div className="min-h-screen bg-muted/20 pb-12 text-foreground">
        <header className="sticky top-0 z-30 flex h-[70px] items-center justify-between border-b bg-background px-4 sm:px-8">
          <button
            type="button"
            onClick={handleBack}
            className="inline-flex items-center gap-2 text-sm font-medium hover:text-[#5a4bda] whitespace-nowrap shrink-0"
          >
            <ChevronLeft className="h-5 w-5" />
            <span>Back to Chapter</span>
          </button>
          <span className="truncate px-3 text-sm font-bold sm:text-base">
            {String(payload?.name || (isBatchTest ? 'Test Result' : 'DPP Quiz Result'))}
          </span>
          <button
            type="button"
            onClick={() => {
              setAnswers({});
              setCurrentIdx(0);
              setRemainingSecs(initialDurationSecs);
              setSubmitted(false);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold hover:bg-muted whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Retake</span>
          </button>
        </header>

        <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
          {/* Score Cards */}
          <section className="rounded-2xl border bg-background p-5 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h1 className="text-xl font-bold sm:text-2xl">Result Summary</h1>
              <span className="text-sm font-semibold tabular-nums text-[#5a4bda] dark:text-[#29ff94]">
                Accuracy: {accuracy}%
              </span>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border bg-green-50/70 p-4 dark:bg-green-950/20">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-green-700 dark:text-green-400">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Correct</span>
                </div>
                <p className="mt-2 text-2xl font-bold tabular-nums">{summary.correct}</p>
              </div>
              <div className="rounded-xl border bg-red-50/70 p-4 dark:bg-red-950/20">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-red-700 dark:text-red-400">
                  <XCircle className="h-4 w-4" />
                  <span>Incorrect</span>
                </div>
                <p className="mt-2 text-2xl font-bold tabular-nums">{summary.incorrect}</p>
              </div>
              <div className="rounded-xl border bg-muted/40 p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <MinusCircle className="h-4 w-4" />
                  <span>Unanswered</span>
                </div>
                <p className="mt-2 text-2xl font-bold tabular-nums">{summary.unanswered}</p>
              </div>
              <div className="rounded-xl border bg-[#efedff] p-4 dark:bg-[#7567ee]/15">
                <p className="text-xs font-semibold text-[#5a4bda] dark:text-[#29ff94]">
                  Total Score
                </p>
                <p className="mt-2 text-2xl font-bold tabular-nums">
                  {Number(summary.marks.toFixed(2))}
                </p>
              </div>
            </div>
          </section>

          {/* Detailed Solutions */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold sm:text-xl">Solutions</h2>
              {hasHindiOption && (
                <button
                  type="button"
                  onClick={() => setLanguage((l) => (l === 'en' ? 'hi' : 'en'))}
                  className="inline-flex items-center gap-1.5 rounded-md border bg-background px-3 py-1.5 text-xs font-semibold"
                >
                  <Languages className="h-4 w-4" />
                  <span>{language === 'en' ? 'Switch to हिंदी' : 'Switch to English'}</span>
                </button>
              )}
            </div>

            {questions.map((q, qIdx) => {
              const userAns = answers[q._id];
              const correctIds: string[] = Array.isArray(q?.solutions)
                ? q.solutions.map(String)
                : [];
              const solDesc = Array.isArray(q?.solutionDescription)
                ? q.solutionDescription[0]
                : null;
              const hasExplanation = Boolean(
                solDesc?.texts?.[language] ||
                  solDesc?.texts?.en ||
                  solDesc?.texts?.hi ||
                  solDesc?.imageIds?.[language] ||
                  solDesc?.imageIds?.en ||
                  solDesc?.imageIds?.hi
              );

              return (
                <article
                  key={String(q._id || qIdx)}
                  className="rounded-2xl border bg-background p-4 shadow-sm sm:p-6"
                >
                  <div className="flex items-start gap-3">
                    <span className="flex h-8 min-w-8 shrink-0 items-center justify-center rounded bg-muted-foreground px-2 text-sm font-semibold tabular-nums text-background">
                      {qIdx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <MathHtmlContent
                        texts={q?.texts}
                        imageIds={q?.imageIds}
                        language={language}
                        className="min-w-0 text-sm leading-6 sm:text-base [&_p]:m-0"
                      />
                    </div>
                  </div>

                  {!isNumericQuestion(q) && Array.isArray(q?.options) && q.options.length > 0 && (
                    <div className="mt-5 space-y-2.5">
                      {q.options.map((opt: any, oIdx: number) => {
                        const optId = String(opt?._id || oIdx);
                        const isRight = correctIds.includes(optId);
                        const isPicked = userAns === optId;
                        return (
                          <div
                            key={optId}
                            className={`grid grid-cols-[40px_minmax(0,1fr)] gap-3 rounded-lg border p-3 text-sm ${
                              isRight
                                ? 'border-green-500 bg-green-50 text-green-900 dark:bg-green-950/30 dark:text-green-200'
                                : isPicked
                                  ? 'border-red-400 bg-red-50 text-red-900 dark:bg-red-950/30 dark:text-red-200'
                                  : ''
                            }`}
                          >
                            <span className="font-semibold tabular-nums">{oIdx + 1}</span>
                            <div>
                              <MathHtmlContent
                                texts={opt?.texts}
                                imageIds={opt?.imageIds}
                                language={language}
                                className="[&_p]:m-0"
                              />
                              {isRight && (
                                <span className="mt-1 block text-xs font-semibold">
                                  Correct answer
                                </span>
                              )}
                              {isPicked && !isRight && (
                                <span className="mt-1 block text-xs font-semibold">
                                  Your answer
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {isNumericQuestion(q) && (
                    <div className="mt-5 grid gap-2 rounded-xl border p-4 text-sm sm:grid-cols-2">
                      <p>
                        Your answer: <strong>{userAns || 'Not answered'}</strong>
                      </p>
                      <p>
                        Correct answer: <strong>{String(q?.solutionText || 'Unavailable')}</strong>
                      </p>
                    </div>
                  )}

                  {hasExplanation && (
                    <div className="mt-5 rounded-xl bg-muted/60 p-4">
                      <h3 className="mb-2 text-sm font-semibold">Explanation</h3>
                      <MathHtmlContent
                        texts={solDesc?.texts}
                        imageIds={solDesc?.imageIds}
                        language={language}
                        className="text-sm leading-6 [&_li]:ml-5 [&_li]:list-disc [&_p]:mb-2"
                      />
                    </div>
                  )}
                </article>
              );
            })}
          </section>

          <PoweredByFooter />
        </main>
      </div>
    );
  }

  // Mobile Question Palette Drawer Screen
  if (mobileGridOpen) {
    return (
      <div className="min-h-screen bg-background lg:hidden">
        <header className="flex h-[60px] items-center gap-3 border-b px-5">
          <button
            type="button"
            onClick={() => setMobileGridOpen(false)}
            aria-label="Back to question"
            className="rounded-md p-1"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <h1 className="text-base font-semibold">Question Palette</h1>
        </header>

        <main className="p-5">
          <div className="grid grid-cols-2 rounded-xl bg-muted/60 p-4 text-sm">
            <div className="flex items-center gap-2">
              <span className="rounded bg-[#7567ee] px-2 py-0.5 font-semibold tabular-nums text-white">
                {answeredCount}
              </span>
              <span>Answered</span>
            </div>
            <div className="flex items-center justify-end gap-2">
              <span className="rounded bg-muted-foreground px-2 py-0.5 font-semibold tabular-nums text-background">
                {unansweredCount}
              </span>
              <span>Not Answered</span>
            </div>
          </div>

          <div className="mt-7 grid grid-cols-4 gap-4 px-2">
            {questions.map((q, idx) => {
              const isCurrent = currentIdx === idx;
              const isAnswered = Boolean(answers[q._id]);
              return (
                <button
                  key={String(q._id || idx)}
                  type="button"
                  onClick={() => {
                    setCurrentIdx(idx);
                    setMobileGridOpen(false);
                  }}
                  className={`h-11 rounded-md border text-sm font-medium tabular-nums transition ${
                    isCurrent ? 'border-[#7567ee] ring-2 ring-[#7567ee]/30' : ''
                  } ${isAnswered ? 'bg-[#7567ee] text-white' : 'bg-background'}`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Runner Header */}
      <header className="sticky top-0 z-30 grid h-[70px] grid-cols-[1fr_auto_1fr] items-center border-b bg-background px-4 lg:h-[84px] lg:px-8">
        <button
          type="button"
          onClick={handleBack}
          className="flex w-fit items-center gap-2 text-sm font-medium whitespace-nowrap shrink-0"
        >
          <ChevronLeft className="h-6 w-6 lg:h-5 lg:w-5" />
          <span className="hidden lg:inline">Back</span>
        </button>

        <div className="flex items-center gap-2 whitespace-nowrap font-semibold tabular-nums">
          <Clock3 className="h-5 w-5 text-muted-foreground" />
          <span>{formatTimer(remainingSecs)}</span>
        </div>

        <button
          type="button"
          onClick={() => setSubmitModalOpen(true)}
          className="justify-self-end rounded-lg border border-[#7567ee] px-4 py-2 text-sm font-semibold text-[#7567ee] transition hover:bg-[#7567ee] hover:text-white lg:px-6 lg:py-2.5 whitespace-nowrap shrink-0"
        >
          {isBatchTest ? 'Submit Test' : 'Submit DPP'}
        </button>
      </header>

      <div className="lg:grid lg:h-[calc(100vh-84px)] lg:grid-cols-[minmax(0,1fr)_365px]">
        {/* Interactive Question Stage */}
        <main className="relative flex min-h-[calc(100vh-70px)] min-w-0 flex-col lg:min-h-0 lg:border-r">
          {/* Mobile Question Quick Bar */}
          <div className="flex items-center gap-2 overflow-x-auto border-b px-4 py-3 lg:hidden">
            {mobileSlice.map((q, sIdx) => {
              const idx = mobileSliceStart + sIdx;
              const isCurrent = currentIdx === idx;
              const isAnswered = Boolean(answers[q._id]);
              return (
                <button
                  key={String(q._id || idx)}
                  type="button"
                  onClick={() => setCurrentIdx(idx)}
                  className={`h-10 min-w-10 rounded-md border text-sm font-medium tabular-nums ${
                    isCurrent ? 'border-[#7567ee] ring-2 ring-[#7567ee]/25' : ''
                  } ${isAnswered ? 'bg-[#7567ee] text-white' : 'bg-background'}`}
                >
                  {idx + 1}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMobileGridOpen(true)}
              className="ml-auto flex h-10 min-w-10 items-center justify-center border-l pl-2"
              aria-label="Open question grid"
            >
              <Grid3x3 className="h-6 w-6" />
            </button>
          </div>

          <section className="flex-1 overflow-y-auto px-4 py-5 pb-24 sm:px-7 lg:px-8 lg:py-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <span className="flex h-8 min-w-8 items-center justify-center rounded bg-muted-foreground px-2 text-sm font-semibold tabular-nums text-background">
                  {currentIdx + 1}
                </span>
                <span className="text-xs font-semibold text-muted-foreground">
                  {currentQuestion?.sectionName || difficultyLabel}
                </span>
                {(currentQuestion?.positiveMarks !== undefined ||
                  currentQuestion?.negativeMarks !== undefined) && (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    +{Number(currentQuestion?.positiveMarks || 4)} / -
                    {Number(currentQuestion?.negativeMarks || 0)}
                  </span>
                )}
              </div>

              {hasHindiOption && (
                <button
                  type="button"
                  onClick={() => setLanguage((l) => (l === 'en' ? 'hi' : 'en'))}
                  className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-muted"
                  aria-label="Switch question language"
                >
                  <Languages className="h-4 w-4" />
                  <span>{language === 'en' ? 'HI' : 'EN'}</span>
                </button>
              )}
            </div>

            <MathHtmlContent
              texts={currentQuestion?.texts}
              imageIds={currentQuestion?.imageIds}
              language={language}
              className="mt-5 text-sm leading-6 sm:text-base lg:max-w-5xl lg:text-lg lg:leading-7 [&_p]:m-0"
            />

            <div className="mt-6 space-y-3 lg:max-w-5xl">
              {!isNumericQuestion(currentQuestion) &&
                (Array.isArray(currentQuestion?.options) ? currentQuestion.options : []).map(
                  (opt: any, oIdx: number) => {
                    const optId = String(opt?._id || oIdx);
                    const selected = answers[currentQuestion._id] === optId;
                    return (
                      <button
                        key={optId}
                        type="button"
                        onClick={() =>
                          setAnswers((prev) => ({ ...prev, [currentQuestion._id]: optId }))
                        }
                        className={`grid w-full grid-cols-[54px_1px_minmax(0,1fr)_28px] items-center gap-3 rounded-lg border px-3 py-4 text-left transition sm:grid-cols-[64px_1px_minmax(0,1fr)_32px] ${
                          selected
                            ? 'border-[#7567ee] bg-[#7567ee]/10'
                            : 'hover:border-[#7567ee]/50'
                        }`}
                      >
                        <span className="text-center text-base font-medium tabular-nums sm:text-lg">
                          {oIdx + 1}
                        </span>
                        <span className="h-full min-h-8 w-px bg-border" />
                        <MathHtmlContent
                          texts={opt?.texts}
                          imageIds={opt?.imageIds}
                          language={language}
                          className="min-w-0 text-sm leading-6 sm:text-base [&_p]:m-0"
                        />
                        <span
                          className={`h-5 w-5 justify-self-end rounded-full border ${
                            selected
                              ? 'border-[6px] border-[#7567ee]'
                              : 'border-muted-foreground/30'
                          }`}
                        />
                      </button>
                    );
                  }
                )}

              {isNumericQuestion(currentQuestion) && (
                <label className="block rounded-lg border p-4">
                  <span className="mb-3 block text-sm font-semibold">Enter your answer</span>
                  <input
                    type="number"
                    inputMode={
                      Number(currentQuestion?.numericDecimalLimit) === 0 ? 'numeric' : 'decimal'
                    }
                    step={Number(currentQuestion?.numericDecimalLimit) === 0 ? '1' : 'any'}
                    value={answers[currentQuestion._id] || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAnswers((prev) => {
                        if (!val) {
                          const copy = { ...prev };
                          delete copy[currentQuestion._id];
                          return copy;
                        }
                        return { ...prev, [currentQuestion._id]: val };
                      });
                    }}
                    placeholder="Type numeric answer"
                    className="w-full rounded-lg border bg-background px-4 py-3 text-base outline-none focus:border-[#7567ee] focus:ring-2 focus:ring-[#7567ee]/20"
                  />
                </label>
              )}
            </div>
          </section>

          <footer className="fixed inset-x-0 bottom-0 z-20 flex h-[64px] items-center justify-between gap-2 border-t bg-background px-4 sm:px-7 lg:absolute">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentIdx === 0}
                onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                className="rounded-lg border px-4 py-2 text-xs font-semibold hover:bg-muted disabled:opacity-40 sm:text-sm whitespace-nowrap shrink-0"
              >
                Previous
              </button>
              {answers[currentQuestion._id] && (
                <button
                  type="button"
                  onClick={() =>
                    setAnswers((prev) => {
                      const copy = { ...prev };
                      delete copy[currentQuestion._id];
                      return copy;
                    })
                  }
                  className="rounded-lg border px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-muted sm:text-sm whitespace-nowrap shrink-0"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setCurrentIdx((i) => (i < questions.length - 1 ? i + 1 : 0))
                }
                className="rounded-lg border border-[#7567ee] px-4 py-2 text-xs font-semibold text-[#7567ee] sm:px-6 sm:text-sm whitespace-nowrap shrink-0"
              >
                Skip
              </button>
              <button
                type="button"
                onClick={() => {
                  if (currentIdx < questions.length - 1) {
                    setCurrentIdx((i) => i + 1);
                  } else {
                    setSubmitModalOpen(true);
                  }
                }}
                className="rounded-lg bg-[#7567ee] px-5 py-2 text-xs font-semibold text-white sm:px-7 sm:text-sm whitespace-nowrap shrink-0"
              >
                {currentIdx < questions.length - 1 ? 'Save & Next' : 'Finish'}
              </button>
            </div>
          </footer>
        </main>

        {/* Desktop Question Palette Sidebar */}
        <aside className="hidden overflow-y-auto bg-muted/20 p-4 lg:block">
          <div className="grid grid-cols-2 rounded-xl bg-muted/60 p-4 text-sm">
            <div>
              Answered: <strong className="tabular-nums">{answeredCount}</strong>
            </div>
            <div className="text-right">
              Remaining: <strong className="tabular-nums">{unansweredCount}</strong>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-6 gap-2.5">
            {questions.map((q, idx) => {
              const isCurrent = currentIdx === idx;
              const isAnswered = Boolean(answers[q._id]);
              return (
                <button
                  key={String(q._id || idx)}
                  type="button"
                  onClick={() => setCurrentIdx(idx)}
                  className={`h-11 rounded-md border text-sm font-medium tabular-nums transition ${
                    isCurrent ? 'border-[#7567ee] ring-2 ring-[#7567ee]/30' : ''
                  } ${isAnswered ? 'bg-[#7567ee] text-white' : 'bg-background hover:bg-muted/60'}`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setSubmitModalOpen(true)}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-lg border py-2.5 text-sm font-semibold hover:bg-muted"
          >
            <Eye className="h-4 w-4" />
            <span>Submit &amp; View Result</span>
          </button>
        </aside>
      </div>

      {/* Submit Confirmation Modal */}
      {submitModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setSubmitModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-lg rounded-xl bg-background p-5 shadow-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative text-center">
              <h2 className="text-xl font-bold">
                {isBatchTest ? 'Submit Test' : 'Submit DPP'}
              </h2>
              <button
                type="button"
                onClick={() => setSubmitModalOpen(false)}
                className="absolute right-0 top-0 rounded-md p-1 hover:bg-muted"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
              <p className="mt-3 text-sm text-muted-foreground">
                {isBatchTest
                  ? 'Are you sure you want to submit the test?'
                  : 'Are you sure you want to submit the DPP quiz?'}
              </p>
            </div>

            <div className="mt-6 space-y-4 rounded-xl bg-muted/50 p-5 text-sm">
              <div className="flex justify-between">
                <span>Total Questions</span>
                <strong className="tabular-nums">{questions.length}</strong>
              </div>
              <div className="flex justify-between">
                <span>Answered</span>
                <strong className="tabular-nums">{answeredCount}</strong>
              </div>
              <div className="flex justify-between">
                <span>Not Answered</span>
                <strong className="tabular-nums">{unansweredCount}</strong>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => setSubmitModalOpen(false)}
                className="rounded-lg border px-4 py-3 text-sm font-semibold hover:bg-muted"
              >
                Resume
              </button>
              <button
                type="button"
                onClick={() => {
                  setSubmitModalOpen(false);
                  setSubmitted(true);
                }}
                className="rounded-lg bg-[#7567ee] px-4 py-3 text-sm font-semibold text-white hover:opacity-90"
              >
                Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
