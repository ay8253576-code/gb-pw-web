import { memo, useEffect, useMemo, useRef } from 'react';

interface ImageMeta {
  baseUrl?: string;
  key?: string;
}

interface MathHtmlContentProps {
  texts?: Record<string, string | undefined> | null;
  imageIds?: Record<string, ImageMeta | undefined> | null;
  language?: string;
  className?: string;
}

let mathJaxPromise: Promise<void> | null = null;

function ensureMathJax(): Promise<void> {
  const win = window as any;
  if (win.MathJax?.typesetPromise) {
    return Promise.resolve();
  }
  if (mathJaxPromise) return mathJaxPromise;

  mathJaxPromise = new Promise<void>((resolve, reject) => {
    win.MathJax = {
      tex: {
        inlineMath: [
          ['\\(', '\\)'],
          ['$', '$'],
        ],
        displayMath: [
          ['\\[', '\\]'],
          ['$$', '$$'],
        ],
        processEscapes: true,
      },
      options: {
        skipHtmlTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
      },
    };

    const existing = document.getElementById('gb-mathjax-script');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Math renderer failed')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.id = 'gb-mathjax-script';
    script.async = true;
    script.src = 'https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-mml-chtml.js';
    script.onload = () => {
      const p = win.MathJax?.startup?.promise;
      if (p?.then) {
        p.then(() => resolve()).catch(reject);
      } else {
        resolve();
      }
    };
    script.onerror = () => reject(new Error('Math renderer failed to load'));
    document.head.appendChild(script);
  });

  return mathJaxPromise;
}

function pickLocalized<T>(record: Record<string, T | undefined> | null | undefined, lang: string): T | null {
  if (!record) return null;
  return record[lang] ?? record.en ?? record.hi ?? null;
}

export function sanitizeHtmlFragment(rawHtml: string): string {
  if (!rawHtml) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    doc.querySelectorAll('script, iframe, object, embed').forEach((el) => el.remove());
    doc.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.toLowerCase().trim();
        if (name.startsWith('on') || val.startsWith('javascript:')) {
          el.removeAttribute(attr.name);
        }
      }
    });
    return doc.body.innerHTML;
  } catch {
    return rawHtml.replace(/<script[\s\S]*?<\/script>/gi, '');
  }
}

export const MathHtmlContent = memo(function MathHtmlContent({
  texts,
  imageIds,
  language = 'en',
  className = '',
}: MathHtmlContentProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const rawText = useMemo(() => String(pickLocalized(texts, language) || ''), [texts, language]);
  const cleanHtml = useMemo(() => sanitizeHtmlFragment(rawText), [rawText]);

  const imgUrl = useMemo(() => {
    const img = pickLocalized(imageIds, language);
    if (!img?.key) return '';
    return /^https?:\/\//i.test(img.key) ? img.key : `${img.baseUrl || ''}${img.key}`;
  }, [imageIds, language]);

  useEffect(() => {
    if (!containerRef.current || !cleanHtml || !/[\\$]/.test(cleanHtml)) return;
    let cancelled = false;
    ensureMathJax()
      .then(() => {
        if (cancelled || !containerRef.current) return;
        const mj = (window as any).MathJax;
        mj?.typesetClear?.([containerRef.current]);
        return mj?.typesetPromise?.([containerRef.current]);
      })
      .catch(() => {
        // Ignore math render issues gracefully
      });
    return () => {
      cancelled = true;
    };
  }, [cleanHtml, language]);

  if (!cleanHtml && !imgUrl) return null;

  return (
    <div className={className}>
      {cleanHtml && (
        <div
          ref={containerRef}
          className="min-w-0 overflow-x-auto [&_math]:max-w-full [&_mjx-container]:max-w-full [&_mjx-container]:overflow-x-auto [&_img]:max-w-full"
          dangerouslySetInnerHTML={{ __html: cleanHtml }}
        />
      )}
      {imgUrl && (
        <img
          src={imgUrl}
          alt="Question content"
          referrerPolicy="no-referrer"
          loading="lazy"
          className="mt-3 h-auto max-h-[520px] max-w-full rounded-md bg-white object-contain p-1"
        />
      )}
    </div>
  );
});
