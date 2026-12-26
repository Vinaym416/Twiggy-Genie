import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { z } from "zod";
import {
  Eye,
  EyeOff,
  ArrowRight,
  ShieldCheck,
  MapPin,
  History,
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Brand, Button, Field, StateNotice } from "./ui";
import { AppFrame } from "./workspace";
import { useGenie } from "@/hooks/genie-context";
import { groupHash } from "@/lib/api";
import { formatINR, TrackingTimeline, orderStatusLabel } from "./commerce";
export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
];
export const DIETS = ["veg", "jain", "eggetarian", "nonveg"];
export const ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "egg",
  "gluten",
  "shellfish",
  "soy",
];
function useFormReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return ready;
}
const readable = (s) => s.replaceAll("_", " ");
export function ProfileSetup({
  profile,
  onSubmit,
  busy,
  error,
  submitLabel = "Save preferences",
  onEdit,
}) {
  const ready = useFormReady();
  const [city, setCity] = useState(profile?.city || "");
  const [approximate, setApproximate] = useState(
    profile?.approximateCityCenter ?? true,
  );
  const [diet, setDiet] = useState(profile?.diet || "veg");
  const [notice, setNotice] = useState("");
  return (
    <form
      method="post"
      className="space-y-6"
      onChange={onEdit}
      onSubmit={(e) => {
        e.preventDefault();
        if (!city) {
          setNotice("Please choose one of the six cities.");
          return;
        }
        const f = new FormData(e.currentTarget);
        const budget = Number(f.get("budget"));
        if (!Number.isInteger(budget) || budget < 1 || budget > 1000000) {
          setNotice("Enter a whole-number budget between ₹1 and ₹10,00,000.");
          return;
        }
        if (!String(f.get("address") || "").trim()) {
          setNotice("Please enter your delivery address.");
          return;
        }
        const value = {
          name: f.get("name"),
          city,
          diet,
          allergens: f.getAll("allergens"),
          budget,
          address: f.get("address").trim(),
          approximateCityCenter: approximate,
          ...(approximate
            ? {}
            : {
                latitude: Number(f.get("latitude")),
                longitude: Number(f.get("longitude")),
              }),
        };
        if (!onSubmit) {
          setNotice(
            "We couldn’t save your preferences right now. Please try again.",
          );
          return;
        }
        setNotice("");
        onSubmit(value);
      }}
    >
      <Field label="Your city">
        <Select value={city} onValueChange={setCity}>
          <SelectTrigger className="w-full input" aria-label="Your city">
            <SelectValue placeholder="Choose your city" />
          </SelectTrigger>
          <SelectContent>
            {CITIES.map((c) => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <fieldset>
        <legend className="field-label">How do you like to eat?</legend>
        <div className="choice-grid">
          {DIETS.map((d) => (
            <label className={`choice ${diet === d ? "selected" : ""}`} key={d}>
              <input
                type="radio"
                name="diet"
                value={d}
                checked={diet === d}
                onChange={() => setDiet(d)}
              />
              {d === "nonveg"
                ? "Non-vegetarian"
                : d === "veg"
                  ? "Vegetarian"
                  : d === "jain"
                    ? "Jain"
                    : "Eggetarian"}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="field-label">Allergens to avoid</legend>
        <p className="text-xs text-muted-foreground mb-3">
          Select all that apply. The server verifies dish suitability.
        </p>
        <div className="flex flex-wrap gap-2">
          {ALLERGENS.map((a) => (
            <label className="allergen-choice" key={a}>
              <input
                type="checkbox"
                name="allergens"
                value={a}
                defaultChecked={profile?.allergens?.includes(a)}
              />
              <span className="capitalize">{readable(a)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <Field
        label="Default meal budget (INR)"
        hint="Enter your meal budget in whole rupees, then save your preferences."
      >
        <input
          name="budget"
          className="input"
          type="number"
          min="1"
          max="1000000"
          step="1"
          inputMode="numeric"
          required
          onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
          defaultValue={profile?.budget ?? 500}
        />
      </Field>
      <Field label="Delivery address">
        <textarea
          className="input"
          name="address"
          rows={3}
          autoComplete="street-address"
          maxLength={500}
          required
          placeholder="House, street and neighbourhood"
          defaultValue={profile?.address || ""}
        />
      </Field>
      <fieldset>
        <legend className="field-label">Delivery location</legend>
        <label className="flex gap-2 text-sm items-start">
          <input
            type="checkbox"
            checked={approximate}
            onChange={(e) => setApproximate(e.target.checked)}
          />
          <span>
            Use approximate city center
            <p className="text-xs text-muted-foreground mt-1">
              This is an approximate location, not your exact delivery
              coordinates.
            </p>
          </span>
        </label>
        {!approximate && (
          <div className="grid grid-cols-2 gap-3 mt-4">
            <Field label="Latitude">
              <input
                className="input"
                name="latitude"
                type="number"
                min="-90"
                max="90"
                step="any"
                required
                defaultValue={profile?.latitude}
              />
            </Field>
            <Field label="Longitude">
              <input
                className="input"
                name="longitude"
                type="number"
                min="-180"
                max="180"
                step="any"
                required
                defaultValue={profile?.longitude}
              />
            </Field>
          </div>
        )}
      </fieldset>
      {(error || notice) && (
        <p className="notice" role="alert">
          {error || notice}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={busy || !ready}>
        {busy ? "Saving…" : submitLabel}
        <ArrowRight size={16} />
      </Button>
    </form>
  );
}
export function LoginForm({ onSubmit, busy, error, signup = false }) {
  const ready = useFormReady();
  const [visible, setVisible] = useState(false);
  const [notice, setNotice] = useState("");
  return (
    <form
      method="post"
      className="space-y-5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const email = String(form.get("email") || "").trim().toLowerCase();
        const password = String(form.get("password") || "");
        if (email.length > 254 || !z.email().safeParse(email).success) {
          setNotice("Enter a valid email address, such as name@example.com.");
          e.currentTarget.elements.email.focus();
          return;
        }
        if (password.length < (signup ? 8 : 1) || password.length > 200) {
          setNotice(signup ? "Use a password between 8 and 200 characters." : "Enter your password.");
          e.currentTarget.elements.password.focus();
          return;
        }
        if (!onSubmit) {
          setNotice(
            "We couldn’t open your account right now. Please try again.",
          );
          return;
        }
        setNotice("");
        onSubmit({ email, password });
      }}
    >
      <Field label="Email address">
        <input
          className="input"
          name="email"
          type="email"
          autoComplete="email"
          maxLength={254}
          onChange={() => setNotice("")}
          placeholder="you@example.com"
          required
        />
      </Field>
      <Field
        label="Password"
        hint={
          signup
            ? "Use at least 8 characters for your password."
            : undefined
        }
      >
        <div className="relative">
          <input
            className="input w-full pr-12"
            name="password"
            aria-label="Password"
            type={visible ? "text" : "password"}
            autoComplete={signup ? "new-password" : "current-password"}
            minLength={signup ? 8 : 1}
            maxLength={200}
            onChange={() => setNotice("")}
            required
            placeholder={signup ? "Create a password" : "Enter your password"}
          />
          <button
            className="absolute right-3 top-3"
            type="button"
            aria-label={visible ? "Hide password" : "Show password"}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </div>
      </Field>
      {(notice || error) && (
        <p className="notice" role="alert">
          {notice || error}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={busy || !ready}>
        {busy ? "Please wait…" : signup ? "Create account" : "Sign in"}
        <ArrowRight size={16} />
      </Button>
    </form>
  );
}
export function AuthPage({ signup = false }) {
  const { actions, busy, authError } = useGenie();
  const [credentials,setCredentials] = useState(null);
  const signupNeedsProfile = signup && credentials;
  return (
    <div className="auth-layout">
      <section className="auth-story">
        <Link to="/">
          <Brand />
        </Link>
        <div>
          <span className="eyebrow">YOUR PERSONAL FOOD GENIE</span>
          <h1>
            Good taste.
            <br />
            Better company.
          </h1>
          <p>
            A little less deciding.
            <br />A lot more enjoying.
          </p>
          <div className="mt-10 flex gap-2 text-sm">
            <ShieldCheck size={18} />
            Your preferences. Your approval. Every step is yours.
          </div>
        </div>
        <p className="text-xs">
          Made for six cities. And your very own tastes.
        </p>
      </section>
      <div className="auth-panel">
        <header className="account-header">
          <Link to="/" className="text-xs text-muted-foreground">
            ← Back to home
          </Link>
        </header>
        <main className="auth-form">
          <h2 className="text-3xl font-semibold tracking-tight">
            {signupNeedsProfile
              ? "Make Genie yours"
              : signup
                ? "A seat at your table."
                : "Welcome back."}
          </h2>
          <p className="text-sm text-muted-foreground mt-3 mb-8">
            {signup
              ? "Create your account, then tell us your food preferences."
              : "Sign in for food that fits your mood."}
          </p>
          {signupNeedsProfile ? (
            <ProfileSetup
              onSubmit={profile => actions.signup(credentials, profile)}
              busy={busy}
              error={authError}
            />
          ) : (
            <LoginForm
              signup={signup}
              onSubmit={signup ? setCredentials : actions.login}
              busy={busy}
              error={authError}
            />
          )}
          <p className="text-xs text-center mt-6">
            {signup ? "Already have an account?" : "New around here?"}{" "}
            <Link
              to={signup ? "/login" : "/signup"} hash={groupHash()}
              className="font-semibold underline"
            >
              {signup ? "Sign in" : "Create an account"}
            </Link>
          </p>
        </main>
      </div>
    </div>
  );
}
export function ProfileEditor({ profile, onSave, onLogout, busy, error }) {
  const [saved, setSaved] = useState(false);
  return (
    <div className="surface p-6 sm:p-8">
      <div className="notice mb-7">
        <ShieldCheck size={18} />
        <span>
          If you change your preferences, we’ll ask you to review your cart again before ordering.
        </span>
      </div>
      <ProfileSetup
        profile={profile}
        onSubmit={async (next) => {
          setSaved(false);
          if (await onSave(next) === true) setSaved(true);
        }}
        onEdit={() => setSaved(false)}
        busy={busy}
        error={error}
      />
      {saved && <p className="notice mt-4" role="status"><ShieldCheck size={16} /> Preferences saved.</p>}
      {onLogout && (
        <Button variant="outline" className="mt-5 w-full" onClick={onLogout}>
          Sign out
        </Button>
      )}
    </div>
  );
}
export function SettingsPage() {
  const data = useGenie();
  return (
    <AppFrame current="settings" data={{ ...data, authError: undefined }}>
      <main className="standard-page">
        <span className="eyebrow">MADE FOR YOU</span>
        <h1>Your preferences</h1>
        <p className="page-subtitle">
          A few details to help Genie find your kind of food.
        </p>
        {data.auth?.user?.email && (
          <div className="surface flex items-center gap-3 p-4 mb-5">
            <span className="profile-avatar shrink-0" aria-hidden="true">{data.auth.user.email.charAt(0).toUpperCase()}</span>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Signed in as</p>
              <p className="text-sm font-medium break-all">{data.auth.user.email}</p>
            </div>
          </div>
        )}
        <ProfileEditor
          profile={data.profile}
          onSave={data.actions.saveProfile}
          onLogout={data.actions.logout}
          busy={data.busy}
          error={data.profileError}
        />
      </main>
    </AppFrame>
  );
}
export function OrderHistory({
  orders = [],
  onRepeat,
  onCancel,
  state,
  onRetry,
}) {
  const [selected, setSelected] = useState(null);
  return (
    <>
      <StateNotice state={state} onRetry={onRetry} />
      {orders.length ? (
        <div className="space-y-4">
          {orders.map((o) => (
            <article className="surface p-5" key={o.id}>
              <div className="flex justify-between gap-4">
                <h2 className="font-semibold">{o.title}</h2>
                <strong>{formatINR(o.total)}</strong>
              </div>
              <p className="text-xs text-muted-foreground mt-2">
                {o.date} · {orderStatusLabel(o.status)}
              </p>
              <p className="text-sm mt-4">{o.summary}</p>
              <div className="flex gap-3 mt-5">
                <Button
                  variant="outline"
                  onClick={() => setSelected(selected?.id === o.id ? null : o)}
                >
                  View details
                </Button>
                <Button
                  variant="outline"
                  disabled={!onRepeat}
                  onClick={() => onRepeat(o.id)}
                >
                  Ask for this again
                </Button>
              </div>
              {selected?.id === o.id && (
                <TrackingTimeline order={o} onCancel={onCancel} />
              )}
            </article>
          ))}
        </div>
      ) : (
        <div className="surface empty-page">
          <span className="empty-bag">
            <History size={32} />
          </span>
          <h2 className="text-lg font-semibold">Your food story starts here</h2>
          <p className="text-sm text-muted-foreground mt-3 max-w-xs">
            Your order history will appear here after your first order.
          </p>
          <Link to="/genie" className="btn btn-primary mt-6">
            Ask Genie
            <ArrowRight size={16} />
          </Link>
        </div>
      )}
    </>
  );
}
export function OrdersPage() {
  const data = useGenie();
  return (
    <AppFrame current="orders" data={data}>
      <main className="standard-page">
        <span className="eyebrow">YOUR TABLE, YOUR HISTORY</span>
        <h1>Your orders</h1>
        <p className="page-subtitle">
          Your past orders, all in one place.
        </p>
        {data.authError && <p role="alert">{data.authError}</p>}
        <OrderHistory
          orders={data.orders}
          state={data.ordersState}
          onRetry={data.actions.refreshOrders}
          onRepeat={data.actions.repeatOrder}
          onCancel={data.actions.cancelOrder}
        />
      </main>
    </AppFrame>
  );
}
