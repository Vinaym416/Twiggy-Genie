import {
  LoaderCircle,
  AlertCircle,
  Sparkles,
  Leaf,
  Sun,
  Moon,
  Monitor,
} from "lucide-react";
import { useTheme } from "@/hooks/use-theme";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
export function Brand({ compact = false }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="brand-mark">
        <Leaf size={22} />
      </span>
      {!compact && (
        <span className="wordmark">
          twiggy<span className="font-normal"> genie</span>
          <span className="block text-[9px] font-medium tracking-[.22em] uppercase text-muted-foreground">
            Good food. Just ask.
          </span>
        </span>
      )}
    </div>
  );
}
export function Button({
  children,
  variant = "primary",
  className = "",
  ...props
}) {
  return (
    <button className={`btn btn-${variant} ${className}`} {...props}>
      {children}
    </button>
  );
}
export function StateNotice({ state, message, onRetry }) {
  if (!state || state === "ready") return null;
  const copy = {
    loading: "Getting everything ready…",
    offline: "You’re offline. Reconnect before sending a request.",
    expired: "Your session expired. Sign in to continue.",
    error: "Could not connect. Please try again.",
    stale: "This preview is no longer current. Request a new review.",
    waking: "The service is waking up. Please try again shortly.",
  };
  return (
    <div className="notice" role={state === "loading" ? "status" : "alert"}>
      {state === "loading" ? (
        <LoaderCircle className="animate-spin shrink-0" size={16} />
      ) : (
        <AlertCircle className="shrink-0" size={16} />
      )}
      <span>{message || copy[state]}</span>
      {onRetry && (
        <button className="underline ml-auto shrink-0" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
export function GenieAvatar() {
  return (
    <span className="genie-avatar">
      <Sparkles size={20} />
    </span>
  );
}
export function Field({ label, children, hint }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && (
        <small className="text-muted-foreground font-normal">{hint}</small>
      )}
    </label>
  );
}

export function ThemeSelection() {
  const { theme, setTheme, ready } = useTheme();
  const Icon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          className="theme-trigger"
          type="button"
          aria-label="Choose appearance"
          title="Choose appearance"
          disabled={!ready}
        >
          <Icon size={18} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="w-44 rounded-xl p-2"
      >
        <DropdownMenuLabel>Appearance</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
          {[
            ["light", Sun, "Light"],
            ["dark", Moon, "Dark"],
            ["system", Monitor, "System"],
          ].map(([value, OptionIcon, label]) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              className="rounded-lg py-2.5"
            >
              <OptionIcon size={16} />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
