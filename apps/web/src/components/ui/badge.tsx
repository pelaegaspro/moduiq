import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const badgeVariants = cva(
  "group/badge inline-flex h-5.5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ring-1 ring-inset transition-colors focus-visible:ring-2 focus-visible:ring-ring/40 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default:
          "bg-primary/15 text-primary ring-primary/30 [a]:hover:bg-primary/25 dark:text-[#c4baff] dark:ring-primary/40",
        secondary:
          "bg-secondary text-secondary-foreground ring-border/80 [a]:hover:bg-secondary/80 dark:ring-white/12",
        destructive:
          "bg-destructive/12 text-destructive ring-destructive/30 [a]:hover:bg-destructive/20",
        outline:
          "bg-card/60 text-foreground ring-border [a]:hover:bg-muted dark:ring-white/16",
        ghost:
          "ring-transparent hover:bg-muted hover:text-foreground",
        link: "ring-transparent text-primary underline-offset-4 hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  render,
  ...props
}: useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        className: cn(badgeVariants({ variant }), className),
      },
      props
    ),
    render,
    state: {
      slot: "badge",
      variant,
    },
  })
}

export { Badge, badgeVariants }
