const TELEGRAM_CHANNEL_URL = 'https://t.me/GBFreestudy';

export function PoweredByFooter({
  className = '',
  href = TELEGRAM_CHANNEL_URL,
}: {
  className?: string;
  href?: string;
}) {
  return (
    <div className={`mt-5 flex justify-center text-center ${className}`}>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="group inline-flex items-baseline justify-center gap-1.5 select-none rounded-md px-2 py-1 transition-opacity hover:opacity-85"
      >
        <span className="text-xs sm:text-sm font-normal lowercase text-muted-foreground">
          powered by
        </span>
        <span className="text-sm sm:text-base font-bold uppercase tracking-wide text-red-600 dark:text-red-500 group-hover:underline">
          GB STUDY
        </span>
      </a>
    </div>
  );
}
