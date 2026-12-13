import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "relative inline-flex max-w-full select-none items-center justify-center gap-2 rounded-full text-center text-sm leading-tight font-bold transition-[background-color,box-shadow,transform,color,border-color] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98] [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-primary-foreground hover:bg-[color-mix(in_oklch,var(--primary)_86%,black)]",
        secondary:
          "border border-border-strong bg-surface text-foreground hover:bg-surface-2",
        ghost: "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
        soft: "bg-primary-soft text-primary hover:bg-[color-mix(in_oklch,var(--primary)_16%,transparent)]",
        danger: "bg-danger text-gypsum shadow-sm hover:bg-[color-mix(in_oklch,var(--danger)_88%,black)]",
        link: "h-auto px-0 text-primary underline-offset-4 hover:underline",
      },
      size: {
        // a minimum height, not a fixed one: in a narrow card a long label wraps inside the pill instead of sticking out
        // on touch screens a small button still meets the 44 px finger target (Sara, Dec 2026)
        sm: "min-h-8 pointer-coarse:min-h-11 px-3 py-1 text-[13px]",
        md: "min-h-11 px-5 py-2",
        lg: "min-h-12 px-6 py-2 text-[15px]",
        xl: "min-h-14 px-7 py-2 text-base",
        // an icon-only button keeps its size in pixels: a larger phone font (owner, Dec 2026) grows the text, never the
        // icon buttons — else a row of them overflows onto its neighbour (the logo in the top bar)
        icon: "size-[40px] [&_svg]:size-[16px] pointer-coarse:size-[44px]",
        "icon-sm": "size-[32px] shrink-0 [&_svg]:size-[16px] pointer-coarse:size-[44px]",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, loading, disabled, children, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...props}
      >
        {asChild ? (
          children
        ) : (
          <>
            {loading && <Loader2 className="animate-spin" aria-hidden />}
            {children}
          </>
        )}
      </Comp>
    );
  },
);
Button.displayName = "Button";
