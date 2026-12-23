import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"

import { cn } from "@/lib/utils"
import type { PluginButtonColors as ButtonColors } from "@/src/core"

/* Material 3 (UI overhaul, 2026-12-22). The variant and size names are public plugin API and stay; `lh-press` carries
   the press motion, and the keyboard ring comes from globals.css (html[data-nav="keyboard"]). */
const buttonVariants = cva(
  "lh-press inline-flex shrink-0 items-center justify-center gap-2 rounded-pill font-ui text-sm font-semibold whitespace-nowrap active:rounded-xl disabled:pointer-events-none disabled:opacity-45 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[18px]",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive: "bg-error-container text-on-error-container hover:bg-error-container/80",
        outline: "border border-border bg-transparent text-foreground hover:bg-accent",
        secondary: "bg-container-high text-foreground hover:bg-container-highest",
        ghost: "text-foreground hover:bg-accent",
        link: "text-primary underline-offset-4 hover:underline",
        custom: "border border-transparent bg-primary text-primary-foreground",
      },
      size: {
        default: "h-10 px-5 has-[>svg]:pl-4 has-[>[data-slot=button-icon]]:pl-4",
        xs: "h-7 touch:h-10 gap-1 px-2.5 text-xs active:rounded-lg [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-8 touch:h-10 gap-1.5 px-3.5 active:rounded-lg has-[>svg]:px-3 has-[>[data-slot=button-icon]]:px-3 [&_svg:not([class*='size-'])]:size-4",
        lg: "h-12 rounded-[24px] px-6 text-base",
        icon: "size-10",
        "icon-xs": "size-7 touch:size-11 active:rounded-lg [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-8 touch:size-11 active:rounded-lg [&_svg:not([class*='size-'])]:size-4",
        "icon-lg": "size-12 rounded-[24px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function customButtonColors(colors?: ButtonColors) {
  const style: React.CSSProperties & Record<`--button-custom-${string}`, string> = {}
  const classes: string[] = []
  const add = (value: string | undefined, variable: `--button-custom-${string}`, className: string) => {
    if (value === undefined) return
    style[variable] = value
    classes.push(className)
  }
  // Keep complete utility names static for Tailwind discovery. Missing slots
  // add no state utility, so each property retains its applicable lower color.
  add(colors?.background, "--button-custom-background", "bg-[color:var(--button-custom-background)]")
  add(colors?.text, "--button-custom-text", "text-[color:var(--button-custom-text)]")
  add(colors?.border, "--button-custom-border", "border-[color:var(--button-custom-border)]")
  add(colors?.hover?.background, "--button-custom-hover-background", "hover:bg-[color:var(--button-custom-hover-background)]")
  add(colors?.hover?.text, "--button-custom-hover-text", "hover:text-[color:var(--button-custom-hover-text)]")
  add(colors?.hover?.border, "--button-custom-hover-border", "hover:border-[color:var(--button-custom-hover-border)]")
  add(colors?.active?.background, "--button-custom-active-background", "active:bg-[color:var(--button-custom-active-background)]")
  add(colors?.active?.text, "--button-custom-active-text", "active:text-[color:var(--button-custom-active-text)]")
  add(colors?.active?.border, "--button-custom-active-border", "active:border-[color:var(--button-custom-active-border)]")
  add(colors?.focusVisible?.background, "--button-custom-focus-visible-background", "focus-visible:bg-[color:var(--button-custom-focus-visible-background)]")
  add(colors?.focusVisible?.text, "--button-custom-focus-visible-text", "focus-visible:text-[color:var(--button-custom-focus-visible-text)]")
  add(colors?.focusVisible?.border, "--button-custom-focus-visible-border", "focus-visible:border-[color:var(--button-custom-focus-visible-border)]")
  add(colors?.focusVisible?.ring, "--button-custom-focus-visible-ring", "focus-visible:ring-[color:var(--button-custom-focus-visible-ring)]")
  add(colors?.disabled?.background, "--button-custom-disabled-background", "disabled:bg-[color:var(--button-custom-disabled-background)]")
  add(colors?.disabled?.text, "--button-custom-disabled-text", "disabled:text-[color:var(--button-custom-disabled-text)]")
  add(colors?.disabled?.border, "--button-custom-disabled-border", "disabled:border-[color:var(--button-custom-disabled-border)]")
  return { style, classes }
}

function Button({
  className,
  colors,
  style,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    colors?: ButtonColors
  }) {
  const Comp = asChild ? Slot.Root : "button"
  const customColors = variant === "custom" ? customButtonColors(colors) : undefined

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size }), customColors?.classes, className)}
      style={customColors ? { ...customColors.style, ...style } : style}
      {...props}
    />
  )
}

export { Button, buttonVariants }
