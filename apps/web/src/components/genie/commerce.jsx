import { useState } from "react";
import {
  ShoppingBag,
  Plus,
  Minus,
  ArrowRight,
  Clock3,
  Star,
  ShieldCheck,
  Check,
  X,
  Leaf,
} from "lucide-react";
import { Button, StateNotice } from "./ui";
export const formatINR = (value) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(value);
export function DishCard({ dish, onAdd, onAsk, pending = false }) {
  return (
    <article className="dish-card">
      {dish.imageUrl && (
        <img
          src={dish.imageUrl}
          alt={dish.name}
          className="h-36 w-full object-cover"
          loading="lazy"
        />
      )}
      <div className="p-4">
        <p className="text-xs text-muted-foreground">{dish.restaurant}</p>
        <h3 className="font-semibold mt-1">{dish.name}</h3>
        <div className="flex flex-wrap gap-2 mt-2">
          {(dish.dietaryBadges || []).map((b) => (
            <span className="tag" key={b}>
              <Leaf size={11} />
              {b}
            </span>
          ))}
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground my-3">
          <span className="flex gap-1">
            <Clock3 size={13} />
            {dish.eta}
          </span>
          <span className="flex gap-1">
            <Star size={13} />
            {dish.rating}
          </span>
        </div>
        <p className="text-xs">{dish.cuisine} {dish.spice_level != null && ("• Spice " + dish.spice_level + "/5")}</p>
        {dish.allergens?.length > 0 && (
          <p className="text-xs mb-3">Allergens: {dish.allergens.join(", ")}</p>
        )}
        <div className="flex justify-between items-center">
          <strong>{formatINR(dish.price)}</strong>
          <Button
            variant="outline"
            disabled={!onAdd || pending}
            onClick={() => onAdd(dish.id)}
          >
            <Plus size={14} />
            Add
          </Button>
        </div>
        {onAsk && (
          <button
            className="text-xs underline mt-3"
            onClick={() => onAsk(dish.id)}
          >
            Ask Genie about this dish
          </button>
        )}
      </div>
    </article>
  );
}
export function ClarificationCard({
  question,
  suggestions = [],
  onAnswer,
  busy,
}) {
  return (
    <form
      className="surface p-5"
      onSubmit={(e) => {
        e.preventDefault();
        const value = new FormData(e.currentTarget).get("answer");
        if (value?.trim()) onAnswer?.(value.trim());
      }}
    >
      <h3 className="font-semibold mb-3">{question}</h3>
      <div className="flex flex-wrap gap-2 mb-3">
        {suggestions.map((s) => (
          <Button
            key={s}
            variant="outline"
            disabled={busy || !onAnswer}
            onClick={() => onAnswer(s)}
            type="button"
          >
            {s}
          </Button>
        ))}
      </div>
      <label className="sr-only" htmlFor="clarification">
        Your answer
      </label>
      <div className="flex gap-2">
        <input
          id="clarification"
          name="answer"
          required
          className="input flex-1 min-w-0"
          placeholder="Tell Genie your preference"
        />
        <Button disabled={busy || !onAnswer}>Send</Button>
      </div>
    </form>
  );
}
export function NoMatchState({
  message = "No dishes match all your preferences.",
  alternatives = [],
  onSelect,
}) {
  return (
    <div className="surface p-5">
      <ShieldCheck className="mb-3 text-foreground" />
      <h3 className="font-semibold">Let’s find a safer fit</h3>
      <p className="text-sm text-muted-foreground mt-2">
        {message} Your dietary restrictions won’t be relaxed automatically.
      </p>
      {alternatives.map((a) => (
        <Button
          className="mt-3 mr-2"
          variant="outline"
          key={a.id}
          disabled={!onSelect}
          onClick={() => onSelect(a.id)}
        >
          {a.label}
        </Button>
      ))}
    </div>
  );
}
export function LiveCart({
  cart,
  state,
  onQuantity,
  onRemove,
  onClear,
  onReview,
  onRetry,
  busy = false,
}) {
  const items = cart?.items || [];
  const [clearVersion,setClearVersion]=useState(null);
  const confirmingClear=clearVersion!==null && clearVersion===cart?.version;
  const canClear=Boolean(onClear && !busy && !["offline","loading","error"].includes(state));
  return (
    <div className="cart-content">
      <div className="flex justify-between items-center">
        <h2 className="font-semibold text-lg flex items-center gap-2">
          <ShoppingBag size={19} />
          Your cart
        </h2>
        <span className="count">{items.reduce((sum, item) => sum + item.quantity, 0)}</span>
      </div>
      <p className="text-xs text-muted-foreground mt-2">
        A little closer to something delicious.
      </p>
      <StateNotice state={state} onRetry={onRetry} />
      {items.length ? (
        <div className="space-y-5 mt-7">
          {items.map((item) => (
            <div key={item.id} className="border-b pb-5">
              <div className="flex justify-between gap-3">
                <div>
                  <p className="text-xs text-muted-foreground">
                    {item.restaurant}
                  </p>
                  <h3 className="text-sm font-medium mt-1">{item.name}</h3>{item.blocked && <span role="status">{item.block_message}</span>}
                </div>
                <strong className="text-sm">{formatINR(item.lineTotal)}</strong>
              </div>
              <div className="flex justify-between items-center mt-3">
                <div className="quantity">
                  <button
                    aria-label={`Decrease ${item.name}`}
                    disabled={!onQuantity || busy || item.quantity <= 1}
                    onClick={() => onQuantity(item.id, item.quantity - 1)}
                  >
                    <Minus size={13} />
                  </button>
                  <span>{item.quantity}</span>
                  <button
                    aria-label={`Increase ${item.name}`}
                    disabled={!onQuantity || busy}
                    onClick={() => onQuantity(item.id, item.quantity + 1)}
                  >
                    <Plus size={13} />
                  </button>
                </div>
                <button
                  aria-label={`Remove ${item.name}`}
                  className="text-xs underline text-muted-foreground"
                  disabled={!onRemove || busy}
                  onClick={() => onRemove(item.id)}
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="cart-empty">
          <span className="empty-bag">
            <ShoppingBag size={35} strokeWidth={1.2} />
          </span>
          <h3>Your next meal starts here</h3>
          <p>
            Tell Genie what you’re craving.
            <br />
            Your picks will appear here.
          </p>
        </div>
      )}
      <div className="mt-auto">
        <div className="cart-tip">
          <ShieldCheck size={17} className="shrink-0" />
          <p>
            You’re in control.
            <br />
            <span className="text-muted-foreground">
              Nothing is ordered without your approval.
            </span>
          </p>
        </div>
        {cart?.warnings?.map((w) => (
          <p key={w} className="notice">
            {w}
          </p>
        ))}
        {items.length > 0 && onClear && (
          <div className="mt-4">
            {confirmingClear ? <div className="text-xs space-y-2" role="group" aria-label="Confirm clearing cart">
              <p>Remove all dishes from your cart? This will not place an order.</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" disabled={!canClear} onClick={async()=>{if(await onClear()!==false)setClearVersion(null);}}>Confirm clear cart</Button>
                <Button type="button" variant="outline" onClick={()=>setClearVersion(null)}>Keep my cart</Button>
              </div>
            </div> : <button type="button" className="text-xs underline text-muted-foreground" disabled={!canClear} onClick={()=>setClearVersion(cart.version)}>Clear cart</button>}
          </div>
        )}
        {items.length > 0 && (
          <div className="text-sm space-y-2 mt-5">
            {cart.charges?.map((c) => (
              <div className="flex justify-between" key={c.label}>
                <span>{c.label}</span>
                <span>{formatINR(c.amount)}</span>
              </div>
            ))}
            <div className="flex justify-between text-base font-semibold">
              <span>Total</span>
              <span>{formatINR(cart.total)}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Estimated delivery · {cart.eta}
            </p>
          </div>
        )}
        <Button
          className="w-full mt-5"
          disabled={!items.length || cart?.checkout_eligible === false || !onReview || busy || state === "offline" || state === "loading" || state === "error"}
          onClick={onReview}
        >
          Review order
          <ArrowRight size={16} />
        </Button>
      </div>
    </div>
  );
}
export function CheckoutPreview({
  preview,
  onApprove,
  onChange,
  onCancel,
  onRefresh,
  busy = false,
  now = Date.now(),
}) {
  if (!preview) return null;
  const stale =
    preview.stale || !preview.expiresAt || now >= Date.parse(preview.expiresAt);
  const second = preview.stage === "RECONFIRM_REQUIRED";
  const needsSecond = preview.total > 2000;
  return (
    <section className="surface p-5" aria-label="Checkout preview">
      <div className="flex justify-between">
        <h3 className="font-semibold">
          {second ? "One more confirmation" : "Review your exact order"}
        </h3>
        <ShieldCheck size={20} />
      </div>
      <p className="text-xs">All orders are simulated.</p>
      {preview.over_budget && <p className="notice">Approving this order means accepting the displayed total above your budget.</p>}
      {preview.items.map((i) => (
        <div key={i.id} className="flex justify-between text-sm border-b py-3">
          <span>
            {i.quantity} × {i.name}
          </span>
          <span>{formatINR(i.lineTotal)}</span>
        </div>
      ))}
      {preview.charges?.map((c) => (
        <div className="flex justify-between text-sm py-1" key={c.label}>
          <span>{c.label}</span>
          <span>{formatINR(c.amount)}</span>
        </div>
      ))}
      <div className="flex justify-between font-semibold py-4">
        <span>Total</span>
        <span>{formatINR(preview.total)}</span>
      </div>
      <p className="text-sm">{preview.address}</p>
      <p className="text-xs text-muted-foreground mt-2">
        ETA {preview.eta} · Expires{" "}
        {new Date(preview.expiresAt).toLocaleTimeString("en-IN")}
      </p>
      {preview.warnings?.map((w) => (
        <p key={w} className="notice">
          {w}
        </p>
      ))}
      {needsSecond && (
        <p className="notice">
          {second
            ? "This order is above ₹2,000. Confirm again to authorize placement."
            : "This order is above ₹2,000. A separate second approval will be required."}
        </p>
      )}
      {stale ? (
        <StateNotice state="stale" onRetry={onRefresh} />
      ) : (
        <Button
          className="mt-4"
          disabled={busy || !onApprove || !preview.approvalId}
          onClick={() =>
            onApprove({
              approvalId: preview.approvalId,
              text: second ? "Confirm again" : "Approve order",
              stage: preview.stage,
            })
          }
        >
          {second ? "Confirm again" : "Approve order"}
        </Button>
      )}
      <div className="flex gap-4 mt-3">
        <button
          className="text-sm underline"
          disabled={!onChange || busy}
          onClick={onChange}
        >
          Change order
        </button>
        <button
          className="text-sm underline"
          disabled={!onCancel || busy}
          onClick={onCancel}
        >
          Cancel review
        </button>
      </div>
    </section>
  );
}
export const orderStatusLabel = status => ({
  PLACED: "Order received",
  ACCEPTED: "Restaurant accepted",
  PREPARING: "Preparing your food",
  OUT_FOR_DELIVERY: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
})[status] || "Awaiting update";

export function TrackingTimeline({ order, onCancel, reconnecting }) {
  if (!order?.id || !order.placedAt) return null;
  const steps = order.timeline?.length ? order.timeline : order.events || [];
  const cancelled = order.status === "CANCELLED";
  const completed = steps.filter(step => step.completed !== false).length;
  const progress = steps.length ? Math.round(100 * completed / steps.length) : 0;
  return (
    <section className="surface p-5 order-tracking" aria-label="Order progress">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <p className="text-xs text-muted-foreground">Your order</p>
          <h3 className="font-semibold text-lg">{order.title || "Order update"}</h3>
          <p className="text-sm mt-1">{orderStatusLabel(order.status)}</p>
        </div>
        {Number.isFinite(order.total) && <strong>{formatINR(order.total)}</strong>}
      </div>
      {!cancelled && steps.length > 0 && (
        <div className="order-progress" role="progressbar" aria-label="Order progress" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={completed} aria-valuetext={orderStatusLabel(order.status)}>
          <div className="order-progress-fill" style={{ width: progress + "%" }} />
        </div>
      )}
      {reconnecting && <p role="status" className="text-xs mt-2">Updating your order status…</p>}
      {cancelled && <p className="notice mt-3">This order was cancelled.</p>}
      <ol className="order-steps">
        {steps.map((step, index) => {
          const done = step.completed !== false;
          const current = order.status === step.status;
          return (
            <li className={done ? "order-step done" : "order-step pending"} key={step.status + '-' + index} aria-current={current ? "step" : undefined}>
              <span className="order-step-marker" aria-hidden="true">{done ? (step.status === "CANCELLED" ? <X size={13} /> : <Check size={13} />) : <span>{index + 1}</span>}</span>
              <div className="min-w-0">
                <p className="text-sm font-medium">{orderStatusLabel(step.status)}</p>
                <p className="text-xs text-muted-foreground">
                  {done ? (step.time || (step.at ? new Date(step.at).toLocaleTimeString("en-IN", { hour: 'numeric', minute: '2-digit' }) : "Completed")) : "Upcoming"}
                </p>
              </div>
              {current && <span className="order-current-label">Current</span>}
            </li>
          );
        })}
      </ol>
      <details className="text-xs text-muted-foreground mt-4">
        <summary>Order reference</summary>
        <p className="break-all mt-1">{order.id}</p>
      </details>
      {order.canCancel && (
        <Button variant="outline" className="mt-4" disabled={!onCancel} onClick={() => onCancel(order.id)}>Cancel order</Button>
      )}
    </section>
  );
}
