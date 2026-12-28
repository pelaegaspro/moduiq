import * as React from "react"
import { cn } from "cn"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-card px-3 py-2 text-base shadow-[0_1px_2px_rgba(10,13,18,0.06)] transition-all duration-150 outline-none placeholder:text-muted-foreground/80 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:bg-muted/60 disabled:opacity-60 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/25 md:text-sm dark:border-white/14 dark:bg-slate-900/70 dark:disabled:bg-input/80 dark:focus-visible:border-primary dark:focus-visible:ring-ring/40",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
