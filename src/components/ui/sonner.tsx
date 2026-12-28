import { Toaster as Sonner } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:rounded-xl group-[.toaster]:border-s-4 group-[.toaster]:border-s-primary group-[.toaster]:bg-card group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-[var(--shadow-pop)] motion-reduce:transition-none",
          description: "group-[.toast]:text-muted-foreground",
          actionButton:
            "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground transition duration-150 active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100",
          cancelButton:
            "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground transition duration-150 active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100",
          closeButton:
            "transition duration-150 active:scale-90 motion-reduce:transition-none motion-reduce:active:scale-100",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
