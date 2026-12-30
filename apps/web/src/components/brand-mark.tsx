import { cn } from "@/lib/utils";

/**
 * Minimalist geometric ModuIQ mark — solid monochrome squircle with
 * interlocking modular pillars and a single signature node.
 * Adapts cleanly to Light and Dark themes with zero glow or shine gradients.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-slate-950 text-white ring-1 ring-black/10 dark:bg-white dark:text-slate-950 dark:ring-white/15",
        className
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" className="size-[62%]" fill="none">
        {/* Three crisp modular pillars forming a geometric "M" */}
        <rect x="2.5" y="4.5" width="4.25" height="15" rx="1.4" fill="currentColor" />
        <rect x="17.25" y="4.5" width="4.25" height="15" rx="1.4" fill="currentColor" />
        <path
          d="M6.75 7.5L12 13.2L17.25 7.5"
          stroke="currentColor"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Signature live intelligence node */}
        <circle cx="12" cy="6.25" r="2.1" fill="#6366f1" />
      </svg>
    </span>
  );
}
