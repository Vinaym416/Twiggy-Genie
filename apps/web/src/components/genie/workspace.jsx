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
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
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
import { useGenie, useConnectivity, usePreviewClock } from "@/hooks/use-genie";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CITIES, DIETS, ALLERGENS } from "./account";
import food from "@/assets/twiggy-food.asset.json";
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
  profile,
  onNew,
  onSelect,
  current = "genie",
  auth,
  onLogout,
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
      <div className="mt-9">
        <h2 className="eyebrow">RECENT CONVERSATIONS</h2>
        {conversations.length ? (
          conversations.map((c) => (
            <button
              key={c.id}
              className="nav-link w-full text-left"
              disabled={!onSelect}
              onClick={() => onSelect(c.id)}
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
        <div className="border-t mt-4 pt-5 flex gap-3 items-center">
          <span className="profile-avatar">
            {profile?.name?.charAt(0) || "G"}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold truncate">
              {profile?.name || "Hello, food lover"}
            </p>
            <Link
              to={auth?.status === "authenticated" ? "/settings" : "/login"}
              className="text-[11px] text-muted-foreground"
            >
              {auth?.status === "authenticated"
                ? "Manage your account"
                : "Sign in to make it yours"}
            </Link>
            {auth?.status === "authenticated" && onLogout && (
              <button
                className="block text-xs underline mt-2"
                onClick={onLogout}
              >
                Sign out
              </button>
            )}
          </div>
          <ChevronDown size={14} />
        </div>
      </div>
    </aside>
  );
}
export function AppFrame({ children, current, data }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="app-frame">
      <div className="desktop-nav">
        <Sidebar
          current={current}
          {...data}
          onLogout={data?.onLogout || data?.actions?.logout}
        />
      </div>
      <div className="page-main">
        <header className="desktop-utilities">
          <span>Your personal food assistant</span>
          <ThemeSelection />
        </header>
        <div className="mobile-top">
          <button aria-label="Open navigation" onClick={() => setOpen(true)}>
            <Menu size={22} />
          </button>
          <Brand />
          <div className="flex items-center gap-3">
            <Link
              to={
                data?.auth?.status === "authenticated" ? "/settings" : "/login"
              }
              className="text-xs"
            >
              {data?.auth?.status === "authenticated" ? "Account" : "Sign in"}
            </Link>
            <ThemeSelection />
          </div>
        </div>
        {data?.authError && (
          <p className="notice mx-5 mt-3" role="alert">
            {data.authError}
          </p>
        )}
        {children}
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="p-0 w-[270px]">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SheetDescription className="sr-only">
            Your conversations and account
          </SheetDescription>
          <Sidebar
            current={current}
            {...data}
            onLogout={data?.onLogout || data?.actions?.logout}
            onNavigate={() => setOpen(false)}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}
export function ToolTrace({ events = [] }) {
  return (
    <details
      className="tool-trace"
      open={events.some((e) => e.status === "running")}
    >
      <summary className="flex items-center gap-2 cursor-pointer text-xs">
        <span className="status-dot" />
        <span>Genie’s activity</span>
        <span className="text-muted-foreground ml-auto">
          {events.length ? `${events.length} actions` : "No actions yet"}
        </span>
        <ChevronDown size={13} />
      </summary>
      <ol className="mt-4 space-y-3">
        {events.length ? (
          events.map((e) => (
            <li key={e.id} className="flex gap-2 text-xs">
              {e.status === "success" ? (
                <CheckCircle2 size={14} />
              ) : (
                <Circle size={14} />
              )}
              <div>
                <strong>{e.name}</strong>
                <p className="text-muted-foreground mt-1">
                  {e.summary} {e.latencyMs != null && `· ${e.latencyMs} ms`}
                </p>
                <p className="mt-1">{e.status}</p>
              </div>
            </li>
          ))
        ) : (
          <li className="text-xs text-muted-foreground">
            Real actions will appear here when Genie works on your request.
          </li>
        )}
      </ol>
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
    const r = new Speech();
    recognition.current = r;
    r.lang = "en-IN";
    r.onresult = (e) => {
      onChange(`${value}${value ? " " : ""}${e.results[0][0].transcript}`);
    };
    r.onerror = () =>
      setVoiceError("Microphone unavailable. Please type your request.");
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
        if (value.trim() && !busy && !offline) onSubmit(value.trim());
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
              disabled={!value.trim() || busy || offline}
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
export function ConversationFeed({
  messages = [],
  onAdd,
  onAnswer,
  onAlternative,
  busy,
}) {
  const end = useRef(null);
  useEffect(() => {
    if (messages.length) end.current?.scrollIntoView({ block: "nearest" });
  }, [messages.length]);
  return (
    <div
      role="log"
      aria-label="Conversation"
      aria-live="polite"
      className="conversation space-y-6"
    >
      {messages.map((m) => (
        <div
          key={m.id}
          className={m.role === "user" ? "user-message" : "assistant-message"}
        >
          {m.role !== "user" && <GenieAvatar />}
          <div className="min-w-0 flex-1">
            <p className="whitespace-pre-wrap text-sm leading-7">{m.text}</p>
            {m.timestamp && (
              <time className="text-[10px] text-muted-foreground">
                {m.timestamp}
              </time>
            )}
            {m.dishes?.length > 0 && (
              <div className="grid sm:grid-cols-2 gap-3 mt-4">
                {m.dishes.map((d) => (
                  <DishCard key={d.id} dish={d} onAdd={onAdd} pending={busy} />
                ))}
              </div>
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
  const [notice, setNotice] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const online = useConnectivity();
  const now = usePreviewClock();
  const submit = async (text) => {
    if ((!connected && !model.recommendationEnabled) || !actions.sendMessage) {
      setNotice(
        "This is a frontend preview. Connect your Node service to send messages and get real recommendations.",
      );
      return;
    }
    const sent = await actions.sendMessage(text);
    if (sent !== false) setDraft("");
  };
  const cartProps = {
    cart,
    state: online ? model.cartState : "offline",
    onQuantity: actions.changeQuantity,
    onRemove: actions.removeItem,
    onReview: actions.requestPreview,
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
            <Link to="/settings" className="location">
              <MapPin size={14} />
              {profile?.city || "Choose your city"}
              <ChevronDown size={13} />
            </Link>
          </header>
          <div className="chat-scroll">
            <div className="chat-inner">
              <div className="preview-label">
                <span className="status-dot" />
                {connected
                  ? "Connected to your service"
                  : model.recommendationEnabled
                    ? "AI FOOD IDEAS · COMMERCE NOT CONNECTED"
                    : "FRONTEND PREVIEW"}
                <span className="text-muted-foreground">
                  · All orders are simulated
                </span>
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
                        src={food.url}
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
          <div className="composer-area">
            {notice && (
              <p role="status" className="notice">
                {notice}
              </p>
            )}
            <Composer
              value={draft}
              onChange={setDraft}
              onSubmit={submit}
              busy={busy}
              offline={!online}
              onStop={actions.stop}
            />
            <p className="composer-footer">
              Made for your tastes. Always reviewed by you.
              <span>No real payments. No real deliveries.</span>
            </p>
          </div>
        </main>
        <aside className="desktop-cart">
          <LiveCart {...cartProps} />
        </aside>
      </div>
      <button className="mobile-cart-button" onClick={() => setCartOpen(true)}>
        <ShoppingBag size={18} />
        <span>Your cart · {cart?.items?.length || 0} items</span>
        <span className="ml-auto">
          {cart ? formatINR(cart.total) : "View cart"}
        </span>
      </button>
      <Sheet open={cartOpen} onOpenChange={setCartOpen}>
        <SheetContent
          side="bottom"
          className="rounded-t-3xl max-h-[85dvh] overflow-y-auto"
        >
          <SheetTitle className="sr-only">Your cart</SheetTitle>
          <SheetDescription className="sr-only">
            Review your picks before approving an order
          </SheetDescription>
          <LiveCart {...cartProps} />
        </SheetContent>
      </Sheet>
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
      <Link to="/settings">
        {profile ? "Edit preferences" : "Set your diet, allergies & budget"}
        <ArrowUpRight size={12} />
      </Link>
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
          allergens, budget and recent chat messages are sent to AI Gateway for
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
