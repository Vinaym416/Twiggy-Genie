import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Sparkles,
  Plus,
  MessageSquare,
  History,
  Settings2,
  ArrowUpRight,
  MapPin,
  ChevronDown,
  ArrowUp,
  ShoppingBag,
  Menu,
  Leaf,
  Utensils,
  Wallet,
  Clock3,
  CheckCircle2,
  Circle,
  X,
  Mic,
  Sun,
  LogOut,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetTrigger,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Brand, Button, GenieAvatar, StateNotice, ThemeSelection } from "./ui";
import {
  LiveCart,
  DishCard,
  ClarificationCard,
  NoMatchState,
  CheckoutPreview,
  TrackingTimeline,
  formatINR,
} from "./commerce";
import { useGenie, useConnectivity, usePreviewClock } from "@/hooks/genie-context";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CITIES, DIETS, ALLERGENS } from "./account";
import foodImage from "@/assets/twiggy-food.png";
import { GroupOrderPanel, MealSuggestions, useSpeechOutput, SpeakReply } from "./bonus";
const prompts = [
  {
    icon: Utensils,
    title: "Something comforting",
    text: "Find me a comforting dinner under ₹500",
    detail: "A good meal after a long day",
  },
  {
    icon: Leaf,
    title: "Keep it light & green",
    text: "Help me find a light vegetarian lunch",
    detail: "Fresh, vegetarian favourites",
  },
  {
    icon: Wallet,
    title: "Big flavour. Small budget.",
    text: "What can I eat for under ₹300?",
    detail: "Good food without the splurge",
  },
  {
    icon: Clock3,
    title: "Dinner for the whole crew",
    text: "Help me plan dinner for four people",
    detail: "Something everyone will love",
  },
];
export function Sidebar({
  conversations = [],
  onNew,
  onSelect,
  current = "genie",
  onNavigate,
}) {
  return (
    <aside className="sidebar">
      <Link to="/" aria-label="Twiggy Genie home" onClick={onNavigate}>
        <Brand />
      </Link>
      <Button
        variant="outline"
        className="new-chat"
        onClick={() => {
          onNew?.();
          onNavigate?.();
        }}
      >
        <Plus size={17} />
        New conversation
      </Button>
      <nav className="space-y-1">
        <Link
          to="/genie"
          className={`nav-link ${current === "genie" ? "active" : ""}`}
          onClick={onNavigate}
        >
          <Sparkles size={18} />
          Ask Genie<span className="small-pill ml-auto">AI</span>
        </Link>
        <Link
          to="/orders"
          className={`nav-link ${current === "orders" ? "active" : ""}`}
          onClick={onNavigate}
        >
          <History size={18} />
          Your orders
        </Link>
      </nav>
      <div className="sidebar-history">
        <h2 className="eyebrow">RECENT CONVERSATIONS</h2>
        <div className="sidebar-history-list">
        {conversations.length ? (
          conversations.map((c) => (
            <button
              key={c.id}
              className="nav-link w-full text-left"
              disabled={!onSelect}
              onClick={async () => { if (await onSelect(c.id) !== false) onNavigate?.(); }}
            >
              <MessageSquare size={15} />
              <span className="truncate">{c.title}</span>
            </button>
          ))
        ) : (
          <p className="text-xs text-muted-foreground leading-5 mt-4">
            A fresh start.
            <br />
            Your conversations will live here.
          </p>
        )}
        </div>
      </div>
      <div className="sidebar-bottom">
        <div className="genie-note">
          <span className="text-lg">A little help. A lovely meal.</span>
          <p>Find your next favourite, one conversation at a time.</p>
          <Sparkles size={20} />
        </div>
        <Link to="/connect" className="nav-link text-xs" onClick={onNavigate}>
          <ArrowUpRight size={16} />
          Connect your AI assistant
        </Link>
        <Link
          to="/settings"
          className={`nav-link ${current === "settings" ? "active" : ""}`}
          onClick={onNavigate}
        >
          <Settings2 size={17} />
          Preferences
        </Link>
        <div className="nav-link justify-between" aria-label="Appearance settings">
          <span className="flex items-center gap-2">
            <Sun size={17} />
            Appearance
          </span>
          <ThemeSelection />
        </div>
      </div>
    </aside>
  );
}
export function AccountMenu({ auth, onLogout, busy, compact = false }) {
  const signedIn = auth?.status === "authenticated";
  const accountEmail = auth?.user?.email;
  if (!signedIn) {
    return <Link to="/login" className={compact ? "text-xs" : "desktop-utility-account"}>Sign in</Link>;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label="Account menu" className={compact ? "mobile-account-trigger" : "desktop-utility-account"}>
          <span className="desktop-utility-avatar" aria-hidden="true">{(accountEmail?.charAt(0) || "G").toUpperCase()}</span>
          {!compact && (
            <span className="desktop-utility-account-copy">
              <span>My account</span>
              {accountEmail && <small title={accountEmail}>{accountEmail}</small>}
            </span>
          )}
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-52 rounded-xl p-1.5">
        <DropdownMenuItem disabled={!onLogout || busy} onSelect={() => onLogout?.()} className="cursor-pointer text-destructive focus:text-destructive">
          <LogOut size={16} /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
export function AppFrame({ children, current = "genie", data }) {
  const [open, setOpen] = useState(false);
  const logout = data?.onLogout || data?.actions?.logout;
  const section = {
    genie: { label: "Ask Genie", icon: Sparkles, subtitle: "Your personal food assistant" },
    orders: { label: "Your orders", icon: ShoppingBag, subtitle: "Your food journey" },
    settings: { label: "Preferences", icon: Settings2, subtitle: "Make Genie yours" },
    connect: { label: "Connect", icon: ArrowUpRight, subtitle: "Genie, wherever you are" },
  }[current] || { label: "Workspace", icon: Sparkles, subtitle: "Your personal food assistant" };
  const SectionIcon = section.icon;
  return (
    <div className={`app-frame${current === "genie" ? " workspace-frame" : ""}`}>
      <div className="desktop-nav">
        <Sidebar
          current={current}
          {...data}
        />
      </div>
      <div className="page-main">
        <header className="desktop-utilities">
          <div className="desktop-utility-context">
            <span className="desktop-utility-icon"><SectionIcon size={19} strokeWidth={1.8} aria-hidden="true" /></span>
            <div className="min-w-0">
              <span className="desktop-utility-title">{section.label}</span>
              <span className="desktop-utility-label">{section.subtitle}</span>
            </div>
          </div>
          <AccountMenu auth={data?.auth} onLogout={logout} busy={data?.busy} />
        </header>
        <div className="mobile-top">
          <button aria-label="Open navigation" onClick={() => setOpen(true)}>
            <Menu size={22} />
          </button>
          <Brand />
          <AccountMenu auth={data?.auth} onLogout={logout} busy={data?.busy} compact />
        </div>
        {data?.authError && (
          <p className="notice mx-5 mt-3" role="alert">
            {data.authError}
          </p>
        )}
        {children}
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="p-0 w-[270px] h-dvh max-h-dvh overflow-hidden [&>button]:z-10">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SheetDescription className="sr-only">
            Your conversations and account
          </SheetDescription>
          <Sidebar
            current={current}
            {...data}
              onNavigate={() => setOpen(false)}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}
const toolLabels = {
  search_restaurants: "Finding restaurants and dishes",
  get_menu: "Checking the menu",
  add_to_cart: "Updating your cart",
  view_cart: "Checking your cart",
  preview_order: "Preparing your order for review",
  place_order: "Placing your confirmed order",
  track_order: "Checking delivery progress",
  cancel_order: "Cancelling your order",
};
export function ToolTrace({ events = [] }) {
  if (!events.length) return null;
  return (
    <details className="tool-trace" open={events.some(e => e.status === "running")}>
      <summary className="flex items-center gap-2 cursor-pointer text-xs">
        <span className="status-dot" />
        <span>What Genie is doing</span>
        <span className="text-muted-foreground ml-auto">{events.some(e => e.status === "running") ? "Working on it…" : "Activity complete"}</span>
        <ChevronDown size={13} />
      </summary>
      <ol className="mt-4 space-y-3">
        {events.map(e => (
          <li key={e.id} className="flex gap-2 text-xs">
            {e.status === "success" ? <CheckCircle2 size={14} /> : <Circle size={14} />}
            <div>
              <strong>{toolLabels[e.name] || "Checking your request"}</strong>
              <p className="text-muted-foreground mt-1">{e.status === "success" ? "Done" : e.status === "running" ? "In progress" : "Couldn’t complete"}</p>
            </div>
          </li>
        ))}
      </ol>
      <details className="mt-3 text-xs text-muted-foreground">
        <summary>Technical details</summary>
        <ol className="mt-2 space-y-2">{events.map(e => <li key={e.id}><code>{e.name}</code> · {e.status}{e.latencyMs != null && ` · ${e.latencyMs} ms`}<p>{e.summary}</p></li>)}</ol>
      </details>
    </details>
  );
}
export function SuggestedPrompts({ onSelect }) {
  return (
    <div className="prompt-grid">
      {prompts.map(({ icon: Icon, title, text, detail }) => (
        <button
          key={title}
          className="prompt-card"
          onClick={() => onSelect(text)}
        >
          <span className="prompt-icon">
            <Icon size={18} />
          </span>
          <h3>
            {title}
            <ArrowUpRight size={15} />
          </h3>
          <p>{detail}</p>
        </button>
      ))}
    </div>
  );
}
export function Composer({
  value,
  onChange,
  onSubmit,
  busy = false,
  offline = false,
  onStop,
}) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const recognition = useRef(null);
  const latestDraft = useRef(value);
  latestDraft.current = value;
  useEffect(() => {
    setSupported(
      !!(window.SpeechRecognition || window.webkitSpeechRecognition),
    );
    return () => recognition.current?.abort();
  }, []);
  const voice = () => {
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Speech) return;
    window.speechSynthesis?.cancel();
    const r = new Speech();
    recognition.current = r;
    r.lang = "en-IN";
    r.interimResults = false;
    r.continuous = false;
    r.onresult = (e) => {
      const transcript = Array.from(e.results).filter(result=>result.isFinal!==false).map(result=>result[0].transcript).join(" ").trim();
      if(transcript)onChange([latestDraft.current,transcript].filter(Boolean).join(" "));
    };
    r.onerror = () => { setListening(false); setVoiceError("Microphone unavailable. Please type your request."); };
    r.onend = () => setListening(false);
    try {
      r.start();
      setListening(true);
      setVoiceError("");
    } catch {
      setVoiceError("Microphone unavailable. Please type your request.");
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim() && !busy && !offline && !listening) onSubmit(value.trim());
      }}
      className="composer"
    >
      <label className="sr-only" htmlFor="message">
        Message Genie
      </label>
      <textarea
        id="message"
        placeholder="Tell me what you’re craving…"
        rows={2}
        maxLength={2000}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={busy}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            e.currentTarget.form.requestSubmit();
          }
        }}
      />
      <div className="flex justify-between items-center">
        <span className="flex gap-2 items-center text-[11px] text-muted-foreground">
          <Sparkles size={13} />
          Your cravings, your preferences, your call.
        </span>
        <div className="flex gap-2">
          {supported && (
            <button
              className="icon-button"
              type="button"
              aria-label={listening ? "Stop microphone" : "Dictate message"}
              onClick={voice}
              disabled={busy || offline}
            >
              <Mic size={17} />
            </button>
          )}
          {busy && onStop ? (
            <Button type="button" variant="outline" onClick={onStop}>
              Stop
            </Button>
          ) : (
            <button
              aria-label="Send message"
              className="send-button"
              disabled={!value.trim() || busy || offline || listening}
            >
              <ArrowUp size={18} />
            </button>
          )}
        </div>
      </div>
      {listening && (
        <p className="text-xs" role="status">
          Listening… Edit the transcript, then send it yourself.
        </p>
      )}
      {voiceError && (
        <p className="text-xs" role="alert">
          {voiceError}
        </p>
      )}
    </form>
  );
}
// Render the small Markdown subset used by food recommendations as React nodes.
function MessageText({ text }) {
  // Older saved order responses used an implementation-style arrow timeline.
  const cleanText = text.replace(/\s*Timeline:\s*(?:PLACED|ACCEPTED|PREPARING|OUT_FOR_DELIVERY|DELIVERED|CANCELLED)(?:\s*\(upcoming\))?(?:\s*→\s*(?:PLACED|ACCEPTED|PREPARING|OUT_FOR_DELIVERY|DELIVERED|CANCELLED)(?:\s*\(upcoming\))?)*\.?/g, ' See Your orders for delivery progress.');
  const lines = cleanText.split('\n');
  const inline = value => value.split(/(\*\*[^*]+\*\*|\x60[^\x60]+\x60)/g).map((part, i) =>
    part.startsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> :
    part.startsWith('\x60') ? <code key={i}>{part.slice(1, -1)}</code> : part);
  const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('|') && /^\s*\|?\s*:?-{3,}/.test(lines[i+1] || '')) {
      const start = i;
      const head = cells(lines[i]); const rows = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|')) rows.push(cells(lines[i++]));
      i--;
      blocks.push(<div key={start} className="overflow-x-auto"><table className="text-left w-full text-xs border-collapse">
        <thead><tr>{head.map((c,j) => <th key={j} className="border p-2">{inline(c)}</th>)}</tr></thead>
        <tbody>{rows.map((row,j) => <tr key={j}>{row.map((c,k) => <td key={k} className="border p-2">{inline(c)}</td>)}</tr>)}</tbody>
      </table></div>);
    } else if (lines[i].trim()) {
      blocks.push(<p key={i}>{inline(lines[i].replace(/^\s*[-*]\s+/, '• '))}</p>);
    }
  }
  return <div className="whitespace-pre-wrap text-sm leading-7 space-y-1">{blocks}</div>;
}
function RecommendationCards({ dishes, onAdd, busy }) {
  const [limit, setLimit] = useState(5);
  return <>
    <div className="grid sm:grid-cols-2 gap-3 mt-4">
      {dishes.slice(0, limit).map(d => <DishCard key={d.id} dish={d} onAdd={onAdd} pending={busy} />)}
    </div>
    {dishes.length > limit && <Button variant="outline" className="mt-3" onClick={() => setLimit(n => n + 5)}>Show more dishes</Button>}
  </>;
}
export function ConversationFeed({
  messages = [],
  onAdd,
  onAnswer,
  onAlternative,
  busy,
}) {
  const end = useRef(null);
  const speech = useSpeechOutput();
  useEffect(() => {
    if (messages.length) end.current?.scrollIntoView?.({ block: "nearest" });
  }, [messages.length]);
  return (
    <div
      role="log"
      aria-label="Conversation"
      aria-live="polite"
      className="conversation space-y-6"
    >
      {messages.filter(m => m.text?.trim() || m.dishes?.length || m.clarification || m.noMatch).map((m) => (
        <div
          key={m.id}
          className={m.role === "user" ? "user-message" : "assistant-message"}
        >
          {m.role !== "user" && <GenieAvatar />}
          <div className="min-w-0 flex-1">
            {m.text?.trim() && (m.role === "user" ? <p className="whitespace-pre-wrap text-sm leading-7">{m.text}</p> : <MessageText text={m.text} />)}
            {m.timestamp && (
              <time className="text-[10px] text-muted-foreground">
                {m.timestamp}
              </time>
            )}
            {m.role === "assistant" && <SpeakReply voice={speech} message={m} />}
            {m.dishes?.length > 0 && (
              <RecommendationCards dishes={m.dishes} onAdd={onAdd} busy={busy} />
            )}
            {m.clarification && (
              <ClarificationCard
                {...m.clarification}
                onAnswer={onAnswer}
                busy={busy}
              />
            )}
            {m.noMatch && (
              <NoMatchState {...m.noMatch} onSelect={onAlternative} />
            )}
          </div>
        </div>
      ))}
      {speech.speechError && <p role="alert" className="text-xs">{speech.speechError}</p>}
      <div ref={end} />
    </div>
  );
}
export function WorkspaceShell({ data = null }) {
  const context = useGenie();
  const model = data || context;
  const {
    profile,
    messages = [],
    tools = [],
    cart,
    actions = {},
    connected,
    status,
    preview,
    order,
    busy,
  } = model;
  const [draft, setDraft] = useState("");
  const sending = useRef(false);
  const [notice, setNotice] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const online = useConnectivity();
  const now = usePreviewClock();
  const submit = async (text, fromComposer = false) => {
    if (busy || sending.current) return;
    if ((!connected && !model.recommendationEnabled) || !actions.sendMessage) {
      setNotice(
        "Genie is temporarily unavailable. Please try again shortly.",
      );
      return;
    }
    if (text.length > 2000) {
      setNotice("Please keep your message within 2,000 characters.");
      return;
    }
    sending.current = true;
    setNotice("");
    if (fromComposer) setDraft("");
    try {
      const sent = await actions.sendMessage(text);
      if (sent === false && fromComposer) setDraft(current => current || text);
    } catch {
      if (fromComposer) setDraft(current => current || text);
      setNotice("Your message could not be sent. Please try again.");
    } finally {
      sending.current = false;
    }
  };
  const cartQuantity = (cart?.items || []).reduce((sum, item) => sum + item.quantity, 0);
  const cartProps = {
    cart,
    state: online ? model.cartState : "offline",
    onQuantity: actions.changeQuantity,
    onRemove: actions.removeItem,
    onClear: actions.clearCart,
    onReview: () => {setCartOpen(false);actions.requestPreview?.();},
    onRetry: actions.refreshCart,
    busy,
  };
  return (
    <AppFrame
      current="genie"
      data={{
        conversations: model.conversations,
        profile,
        auth: model.auth,
        authError: model.authError,
        busy,
        onLogout: actions.logout,
        onNew: () => {
          setDraft("");
          setNotice("");
          actions.newConversation?.();
        },
        onSelect: actions.selectConversation,
      }}
    >
      <div className="workspace">
        <main className="chat-main">
          <header className="chat-header">
            <div>
              <h1 className="font-semibold flex items-center gap-2">
                Your food, figured out.<span className="small-pill">GENIE</span>
              </h1>
              <p className="text-xs text-muted-foreground mt-1.5">
                A good meal is just a conversation away.
              </p>
            </div>
            <span className="location">
              <MapPin size={14} aria-hidden="true" />
              {profile?.city || "City not set"}
            </span>
          </header>
          <div className={`chat-body${cartQuantity > 0 || model.cartState === "error" ? " has-mobile-cart" : ""}`}>
          <div className="chat-scroll">
            <div className="chat-inner">
              <div className="preview-label">
                <span className="status-dot" />
                {connected ? "Ready to help you order" : model.recommendationEnabled ? "Ready to find food ideas" : "Genie is getting ready"}
              </div>
              <StateNotice
                state={online ? status : "offline"}
                onRetry={actions.retry}
              />
              {model.recommendationEnabled && (
                <RecommendationPreferences
                  key={`${profile?.city}-${profile?.diet}-${profile?.allergens?.join(",")}`}
                  profile={profile}
                  onApply={actions.applyRecommendationProfile}
                  busy={busy}
                />
              )}
              {model.recommendationError && (
                <p className="notice" role="alert">
                  {model.recommendationError}
                </p>
              )}
              {busy && (
                <StateNotice
                  state="loading"
                  message="Genie is preparing ideas for your city and dietary preferences…"
                />
              )}
              <GroupOrderPanel actions={actions} profile={profile} cart={cart} busy={busy} />
              {!messages.length && (
                <>
                  <section className="welcome">
                    <span className="welcome-kicker">
                      <Sparkles size={15} />A LITTLE FOOD MAGIC
                    </span>
                    <h2>
                      What sounds
                      <br />
                      <em>good today?</em>
                    </h2>
                    <p>
                      Tell me your mood, your budget, or just
                      <br className="hidden sm:block" /> what you’re craving.
                      I’ll take it from there.
                    </p>
                    <div className="food-visual">
                      <img
                        src={foodImage}
                        alt="An editorial spread of Indian food, for inspiration only"
                        fetchPriority="high"
                      />
                      <span>GOOD FOOD. YOUR WAY.</span>
                    </div>
                  </section>
                  <div className="flex items-center justify-between mt-8 mb-4">
                    <h3 className="text-sm font-medium">
                      Not sure? Start with a little inspiration.
                    </h3>
                    <span className="text-[10px] text-muted-foreground hidden sm:block">
                      JUST ASK GENIE
                    </span>
                  </div>
                  <SuggestedPrompts
                    onSelect={(text) => {
                      setDraft(text);
                      setNotice("");
                      document.getElementById("message")?.focus();
                    }}
                  />
                  {actions.mealSuggestions && <MealSuggestions actions={actions} profile={profile} busy={busy} />}
                  <div className="preferences-strip">
                    <ShieldPreferences profile={profile} />
                  </div>
                </>
              )}
              <ConversationFeed
                messages={messages}
                onAdd={actions.addDish}
                onAnswer={submit}
                onAlternative={actions.selectAlternative}
                busy={busy}
              />
              {preview && (
                <CheckoutPreview
                  preview={preview}
                  now={now || 0}
                  onApprove={actions.approvePreview}
                  onChange={actions.changePreview}
                  onCancel={actions.cancelPreview}
                  onRefresh={actions.requestPreview}
                  busy={busy}
                />
              )}
              <TrackingTimeline
                order={order}
                onCancel={actions.cancelOrder}
                reconnecting={model.reconnecting}
              />
              <ToolTrace events={tools} />
            </div>
          </div>
            <Sheet open={cartOpen} onOpenChange={setCartOpen}>
              {(cartQuantity > 0 || model.cartState === "error") && (
                <SheetTrigger asChild>
                  <button type="button" className="mobile-cart-button" aria-label={`Open cart, ${cartQuantity} ${cartQuantity === 1 ? "item" : "items"}`}>
                    <ShoppingBag size={19} aria-hidden="true" />
                    <span>{cartQuantity > 0 ? formatINR(cart.total) : "Cart"}</span>
                    <span className="mobile-cart-count">{cartQuantity}</span>
                  </button>
                </SheetTrigger>
              )}
              <SheetContent side="bottom" className="mobile-cart-sheet rounded-t-3xl max-h-[85dvh] overflow-y-auto pt-10">
                <SheetTitle className="sr-only">Your cart</SheetTitle>
                <SheetDescription className="sr-only">Review your picks before approving an order</SheetDescription>
                <LiveCart {...cartProps} />
              </SheetContent>
            </Sheet>
          </div>
          <div className="composer-area">
            {notice && (
              <p role="status" className="notice">
                {notice}
              </p>
            )}
            <Composer
              value={draft}
              onChange={setDraft}
              onSubmit={text => submit(text, true)}
              busy={busy}
              offline={!online}
              onStop={actions.stop}
            />
            <p className="composer-footer">
              Made for your tastes. Always reviewed by you.
              {/* <span>No real payments. No real deliveries.</span> */}
            </p>
          </div>
        </main>
        <aside className="desktop-cart">
          <LiveCart {...cartProps} />
        </aside>
      </div>
    </AppFrame>
  );
}
function ShieldPreferences({ profile }) {
  return (
    <>
      <Leaf size={15} />
      <span>
        {profile
          ? `${profile.diet} · ${formatINR(profile.budget)} budget`
          : "Your preferences matter."}
      </span>

    </>
  );
}

export function RecommendationPreferences({ profile, onApply, busy }) {
  const [city, setCity] = useState(profile?.city || "");
  const [diet, setDiet] = useState(profile?.diet || "veg");
  const [error, setError] = useState("");
  return (
    <details className="surface p-4 my-4" open={!profile}>
      <summary className="cursor-pointer font-medium text-sm">
        {profile
          ? `AI preferences · ${profile.city} · ${profile.diet}`
          : "Set your city & diet for AI recommendations"}
      </summary>
      <form
        className="space-y-4 mt-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!city) {
            setError("Choose your city to continue.");
            return;
          }
          const f = new FormData(e.currentTarget);
          onApply({
            city,
            diet,
            allergens: f.getAll("allergens"),
            budget: Number(f.get("budget")),
          });
          setError("");
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="field-label" id="ai-city-label">
              Recommendation city
            </label>
            <Select value={city} onValueChange={setCity}>
              <SelectTrigger
                aria-labelledby="ai-city-label"
                className="w-full mt-2"
              >
                <SelectValue placeholder="Choose city" />
              </SelectTrigger>
              <SelectContent>
                {CITIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="field-label" id="ai-diet-label">
              Dietary preference
            </label>
            <Select value={diet} onValueChange={setDiet}>
              <SelectTrigger
                aria-labelledby="ai-diet-label"
                className="w-full mt-2"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DIETS.map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <fieldset>
          <legend className="field-label">
            Allergens to avoid for recommendations
          </legend>
          <div className="flex flex-wrap gap-2">
            {ALLERGENS.map((a) => (
              <label key={a} className="allergen-choice">
                <input
                  type="checkbox"
                  name="allergens"
                  value={a}
                  defaultChecked={profile?.allergens?.includes(a)}
                />
                {a.replaceAll("_", " ")}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="field">
          Meal budget (INR)
          <input
            className="input"
            name="budget"
            type="number"
            min="1"
            max="100000"
            step="1"
            required
            defaultValue={profile?.budget || 500}
          />
        </label>
        <p className="text-xs text-muted-foreground leading-5">
          These preferences apply to this chat session only. City, diet,
          allergens, budget and recent chat messages are sent to the AI service for
          suggestions. No address, email or password is sent. Ideas are not
          verified allergy-safe menu items.
        </p>
        {error && (
          <p className="notice" role="alert">
            {error}
          </p>
        )}
        <Button disabled={busy} type="submit">
          Apply AI preferences
        </Button>
      </form>
    </details>
  );
}
