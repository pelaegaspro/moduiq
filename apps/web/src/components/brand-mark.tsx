import { useId } from "react";
import { cn } from "@/lib/utils";

export function BrandMark({ className }: { className?: string }) {
  const uid = useId().replace(/:/g, "");
  const bgId = `miq-bg-${uid}`;
  const shineId = `miq-shine-${uid}`;

  return (
    <span
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-lg shadow-[0_2px_8px_rgba(132,112,255,0.45)]",
        className
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" className="size-full" fill="none">
        <defs>
          <linearGradient id={bgId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#8470ff" />
            <stop offset="55%" stopColor="#5b4bff" />
            <stop offset="100%" stopColor="#0ea5e9" />
          </linearGradient>
          <linearGradient id={shineId} x1="32" y1="0" x2="32" y2="28" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="16" fill={`url(#${bgId})`} />
        <rect
          x="1.5"
          y="1.5"
          width="61"
          height="61"
          rx="14.5"
          stroke="#ffffff"
          strokeOpacity="0.24"
          strokeWidth="1.5"
        />
        <path
          d="M16 45V21.5a2.5 2.5 0 0 1 4.2-1.8L32 30.8l11.8-11.1A2.5 2.5 0 0 1 48 21.5V45a2.5 2.5 0 0 1-5 0V29.8L33.7 38.5a2.5 2.5 0 0 1-3.4 0L21 29.8V45a2.5 2.5 0 0 1-5 0Z"
          fill="#ffffff"
        />
        <circle cx="32" cy="18.5" r="3.8" fill="#38bdf8" stroke="#ffffff" strokeWidth="1.8" />
        <rect width="64" height="28" rx="16" fill={`url(#${shineId})`} />
      </svg>
    </span>
  );
}
