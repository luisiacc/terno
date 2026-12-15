import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { t } from "@terno/i18n"
import { X } from "@terno/ui/icons"

// BoardUI's close button (plan 125): round, on the field wash, the glyph muted until hovered. The × is the iconset's,
// sized so its bars span what BoardUI's do, at a 1.5 px line whatever the size. The field is the ink at 7%: hovered it
// deepens to 12%, pressed to 16%, in every palette and both modes (plan 186: it answered the pointer with its glyph alone)
const closeButtonVariants = cva(
  "inline-flex shrink-0 items-center justify-center rounded-full bg-field text-muted-foreground transition-[background-color,color,scale,opacity] outline-none select-none hover:bg-foreground/12 hover:text-foreground press:scale-[0.96] press:bg-foreground/16 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:[--icon-line:1.5px]",
  {
    variants: {
      // plan 465: on the sidebar, the sidebar's field and inks (the page's own in every palette before plan 465)
      surface: {
        page: "",
        sidebar: "bg-sidebar-field text-sidebar-muted hover:bg-sidebar-accent-foreground/12 hover:text-sidebar-accent-foreground press:bg-sidebar-accent-foreground/16 focus-visible:ring-sidebar-ring",
      },
      size: {
        "2xs": "size-4 [&_svg]:size-2.5",
        xs: "size-5 [&_svg]:size-3",
        sm: "size-6 [&_svg]:size-3.5",
        md: "size-8 [&_svg]:size-5",
      },
    },
    defaultVariants: { size: "xs", surface: "page" },
  }
)

/** `label` names it for screen readers (there is no visible one): "Close" unless it closes something more specific. */
function CloseButton({
  className,
  size = "xs",
  surface = "page",
  label,
  ...props
}: Omit<ButtonPrimitive.Props, "children"> & VariantProps<typeof closeButtonVariants> & { label?: string }) {
  return (
    <ButtonPrimitive
      data-slot="close-button"
      data-ui-sound="button"
      aria-label={label ?? t("common.close")}
      className={cn(closeButtonVariants({ size, surface }), className)}
      {...props}
    >
      <X />
    </ButtonPrimitive>
  )
}

export { CloseButton, closeButtonVariants }
