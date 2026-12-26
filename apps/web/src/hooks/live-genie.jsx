import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { GenieContext } from "./genie-context";
import { request, readEvents, basket, orderView, profileBody, isApproximateCityCenter } from "../lib/api";

export function LiveGenieProvider({ children }) {
  const [session, setSession] = useState(null);
  const [checking, setChecking] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [authError, setAuthError] = useState("");
  const [busy, setBusy] = useState(false);
  const loginLock = useRef(false);
  const revision = useRef(0);
  const channel = useRef(null);

  async function verifySession({ hide = false, message = '' } = {}) {
    const current = ++revision.current;
    if (hide) setChecking(true);
    try {
      const result = await request("/auth/session");
      if (revision.current !== current) return false;
      setSession(result);
      setUnavailable(false);
      setAuthError("");
      setChecking(false);
      return true;
    } catch (e) {
      if (revision.current !== current) return false;
      setSession(null);
      setUnavailable(e.status !== 401);
      setAuthError(e.status === 401 ? message : "Could not check your session. Please retry.");
      setChecking(false);
      return false;
    }
  }

  useEffect(() => {
    verifySession({ hide: true });
    const sync = () => { if (!loginLock.current) verifySession({ hide: true }); };
    const focus = () => { if (!loginLock.current) verifySession(); };
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel('twiggy-auth');
      channel.current.onmessage = sync;
    }
    window.addEventListener('focus', focus);
    window.addEventListener('pageshow', focus);
    return () => {
      revision.current++;
      channel.current?.close();
      channel.current = null;
      window.removeEventListener('focus', focus);
      window.removeEventListener('pageshow', focus);
    };
  }, []);

  useEffect(() => {
    if (!session?.expiresAt) return;
    const delay = Math.max(1000, new Date(session.expiresAt).getTime() - Date.now());
    const timer = setTimeout(() => verifySession({ hide: true, message: "Session expired. Please sign in again." }), delay + 100);
    return () => clearTimeout(timer);
  }, [session?.expiresAt, session?.sessionId]);

  async function enter(path, credentials, preferences) {
    if (loginLock.current) return false;
    loginLock.current = true;
    revision.current++;
    setBusy(true);
    setAuthError("");
    try {
      await request("/auth/" + path, {
        body: { ...credentials, ...(preferences && { profile: profileBody(preferences) }) },
      });
      const valid = await verifySession({ message: "Sign-in could not be verified. Please try again." });
      channel.current?.postMessage('changed');
      return valid;
    } catch (e) {
      setAuthError(e.message);
      return false;
    } finally {
      loginLock.current = false;
      setBusy(false);
    }
  }

  function signedOut() {
    revision.current++;
    setSession(null);
    setUnavailable(false);
    setAuthError("");
    setChecking(false);
    channel.current?.postMessage('changed');
  }
  if (session && !checking)
    return (
      <SignedIn
        key={session.sessionId}
        session={session}
        end={signedOut}
        recheck={() => verifySession({ hide: true, message: "Session expired. Please sign in again." })}
      >
        {children}
      </SignedIn>
    );
  const actions = { login: (d) => enter("login", d), signup: (d, p) => enter("signup", d, p), retrySession: () => verifySession({ hide: true }) };
  return (
    <GenieContext.Provider value={{ auth: { status: checking ? "loading" : unavailable ? "unavailable" : "anonymous" }, actions, busy, authError }}>
      {children}
    </GenieContext.Provider>
  );
}

function SignedIn({ session, end, recheck, children }) {
  const navigate = useNavigate();
  const [profile, setProfile] = useState(session.profile);
  const [cart, setCart] = useState(null),
    [orders, setOrders] = useState([]);
  const [cartState, setCartState] = useState("loading"),
    [ordersState, setOrdersState] = useState("loading");
  const [messages, setMessages] = useState([]),
    [tools, setTools] = useState([]);
  const [preview, setPreview] = useState(null),
    [order, setOrder] = useState(null);
  const [conversations, setConversations] = useState([]),
    conversation = useRef(null);
  const [busy, setBusy] = useState(false),
    locked = useRef(false);
  const [error, setError] = useState(""),
    [reconnecting, setReconnecting] = useState(false);
  const lifetime = useRef(null);
  const call = async (path, options = {}) => {
    const signal = options.signal || lifetime.current?.signal;
    try {
      return await request(path, { sessionId: session.sessionId, ...options, signal });
    } catch (e) {
      if (e.status === 401 && !signal?.aborted) recheck();
      throw e;
    }
  };
  async function run(fn) {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
      return true;
    } catch (e) {
      if (e.name !== "AbortError") setError(e.message);
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  async function refreshCart() {
    setCartState("loading");
    try {
      setCart(basket(await call("/commerce/cart")));
      setCartState("ready");
    } catch (e) {
      setCartState("error");
      throw e;
    }
  }
  async function refreshOrders() {
    setOrdersState("loading");
    try {
      const rows = (await call("/commerce/orders")).orders.map(orderView);
      setOrders(rows);
      setOrdersState("ready");
      return rows;
    } catch (e) {
      setOrdersState("error");
      throw e;
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    refreshCart().catch(() => {});
    call("/chat/conversations").then((data) => {
      if (!controller.signal.aborted) setConversations(rows => {
        const known = new Set(rows.map(row => row.id));
        return [...rows, ...data.conversations.filter(row => !known.has(row.id))].slice(0, 20);
      });
    }).catch(() => {});
    refreshOrders()
      .then((rows) =>
        setOrder(rows.find((o) => !["DELIVERED", "CANCELLED"].includes(o.status)) || null),
      )
      .catch(() => {});
    return () => controller.abort();
  }, [session.sessionId]);
  useEffect(() => {
    if (!order?.id || ["CANCELLED", "DELIVERED"].includes(order.status)) return;
    const controller = new AbortController();
    let timer;
    async function listen() {
      try {
        const response = await call("/orders/" + order.id + "/events", {
          signal: controller.signal,
          stream: true,
        });
        await readEvents(response, "sse", (e) => {
          if (controller.signal.aborted || e.type === "heartbeat") return;
          if (e.type === "error") throw new Error(e.message);
          const snapshot = orderView(e);
          setOrder(snapshot);
          setOrders((rows) => rows.map((o) => (o.id === snapshot.id ? snapshot : o)));
          setReconnecting(false);
        });
      } catch (e) {
        if (e.status === 401) return;
      }
      if (!controller.signal.aborted) {
        setReconnecting(true);
        timer = setTimeout(listen, 1500);
      }
    }
    listen();
    return () => {
      controller.abort();
      clearTimeout(timer);
      setReconnecting(false);
    };
  }, [order?.id, order?.status]);
  function showPreview(dto) {
    setPreview({
      ...basket(dto),
      approvalId: dto.confirmation_id,
      expiresAt: dto.expires_at,
      stage: dto.approval_stage === "SECOND" ? "RECONFIRM_REQUIRED" : dto.approval_stage,
      address: profile.address,
    });
  }
  const addMessage = (m) =>
    setMessages((rows) => [
      ...rows,
      { id: crypto.randomUUID(), timestamp: new Date().toLocaleTimeString(), ...m },
    ]);
  async function chat(text, approvalId) {
    const previous = conversation.current;
    setPreview(null);
    addMessage({ role: "user", text });
    const response = await call("/chat", {
      body: { text, conversation_id: previous, ...(approvalId && { approval_id: approvalId }) },
      stream: true,
    });
    let placed,
      done = false;
    let candidates = new Map();
    let finalText = '';
    let noMatch = false;
    let clarification = false;
    let reviewed = false;
    let invalidatedPreview = '';
    await readEvents(response, "ndjson", (e) => {
      switch (e.type) {
        case "start":
          conversation.current = e.conversation_id;
          setConversations((rows) => {
            const existing = rows.find(row => row.id === e.conversation_id);
            return [existing || { id: e.conversation_id, title: text.slice(0, 100) },
              ...rows.filter(row => row.id !== e.conversation_id)].slice(0, 20);
          });
          break;
        case "tool_start":
          setTools((rows) => [
            ...rows,
            { id: crypto.randomUUID(), name: e.tool, status: "running" },
          ]);
          break;
        case "tool_end":
          setTools((rows) =>
            rows.map((r, i) =>
              i === rows.length - 1
                ? {
                    ...r,
                    status: e.ok ? "success" : "failed",
                    summary: Object.entries(e.summary || {})
                      .filter(([k, v]) => k !== "ok" && v != null)
                      .map(([k, v]) => k.replaceAll("_", " ") + ": " + v)
                      .join(" · "),
                    latencyMs: e.duration_ms,
                  }
                : r,
            ),
          );
          if (e.dishes?.length) {
            for (const dish of e.dishes) candidates.set(dish.id, dish);
          }
          if (e.summary?.reason === "NO_MATCHES") noMatch = true;
          break;
        case "clarify":
          finalText = e.question || '';
          clarification = true;
          break;
        case "warning":
          if (e.code === "PENDING_CONFIRMATION_INVALIDATED") {
            invalidatedPreview = e.message || "";
          } else if (e.code === "MODEL_FALLBACK") {
            addMessage({ role: "assistant", text: "Genie is having a little trouble right now, but I can still check the available dishes for you." });
          } else if (e.message && e.code !== "CONTROLLER_PREVIEW") {
            addMessage({ role: "assistant", text: e.message });
          }
          break;
        case "message_delta":
          finalText += e.text || e.message || '';
          break;
        case "preview":
          reviewed = true;
          showPreview(e.preview);
          break;
        case "cart":
          setCart(basket(e.cart));
          break;
        case "order":
          placed = e.order_id;
          setPreview(null);
          break;
        case "error":
          throw new Error(e.message);
        case "done":
          done = true;
          break;
      }
    });
    if (!done)
      throw new Error("The response was interrupted. Check your cart and orders before retrying.");
    const all = [...candidates.values()];
    const lower = finalText.toLowerCase();
    const referencedIds = new Set((finalText.match(/\bD\d{4}\b/gi) || []).map(id => id.toUpperCase()));
    const named = referencedIds.size
      ? all.filter(d => referencedIds.has(d.id.toUpperCase()))
      : all.filter(d => lower.includes(d.name.toLowerCase()));
    // On checkout, show the actual preview rather than unrelated search results.
    const dishes = placed || reviewed ? [] : (named.length ? named : all);
    if (invalidatedPreview && !reviewed) addMessage({ role: 'assistant', text: invalidatedPreview });
    if (finalText.trim() || dishes.length || noMatch || clarification)
      addMessage({ role: "assistant", text: finalText, dishes, ...(noMatch && !dishes.length && { noMatch: {} }) });
    if (placed) {
      setOrder(orderView(await call("/commerce/orders/" + placed)));
      await refreshOrders();
    }
    await refreshCart();
  }
  function mutate(operation, id, quantity) {
    return run(async () => {
      setPreview(null);
      await call("/commerce/cart/items", {
        body: {
          operation,
          dish_id: id,
          quantity,
          expected_cart_version: cart?.version,
          request_id: crypto.randomUUID(),
        },
      });
      await refreshCart();
    });
  }
  const sendMessage = (text) => run(() => chat(text, preview?.approvalId));
  const actions = {
    sendMessage,
    selectAlternative: sendMessage,
    requestPreview: () => sendMessage("Preview my order"),
    approvePreview: ({ approvalId, stage }) =>
      run(async () => {
        if (approvalId !== preview?.approvalId) throw new Error("Request a fresh review.");
        await chat(stage === "RECONFIRM_REQUIRED" ? "Confirm order" : "Approve order", approvalId);
      }),
    changePreview: () => {
      conversation.current = null;
      setPreview(null);
      document.getElementById("message")?.focus();
    },
    cancelPreview: () => {
      setPreview(null);
      conversation.current = null;
    },
    addDish: (id) => mutate("add", id, 1),
    changeQuantity: (id, q) => mutate("set", id, q),
    removeItem: (id) => mutate("remove", id),
    clearCart: () => mutate("clear"),
    refreshCart: () => run(refreshCart),
    refreshOrders: () => run(refreshOrders),
    cancelOrder: (id) =>
      run(async () => {
        await call("/commerce/orders/" + id + "/cancel", { body: {} });
        setOrder(orderView(await call("/commerce/orders/" + id)));
        await refreshOrders();
      }),
    repeatOrder: (id) =>
      run(async () => {
        await navigate({ to: "/genie" });
        await chat("Suggest a meal like my previous order " + id);
      }),
    newConversation: () => {
      if (!locked.current) {
        conversation.current = null;
        setMessages([]);
        setTools([]);
        setError("");
        setPreview(null);
      }
    },
    selectConversation: (id) =>
      run(async () => {
        const data = await call("/chat/conversations/" + id);
        conversation.current = id;
        setMessages(data.messages.map((m) => ({
          ...m,
          text: m.text ?? m.content,
          timestamp: m.created_at ? new Date(m.created_at).toLocaleString() : m.timestamp,
        })));
        setTools([]);
        setPreview(null);
      }),
    saveProfile: (p) =>
      run(async () => {
        const result = await call("/profile", { method: "PATCH", body: profileBody(p) });
        setProfile(result.profile);
        setPreview(null);
        await refreshCart();
      }),
    logout: () =>
      run(async () => {
        await call("/auth/logout", { method: "POST" });
        end("");
      }),
    createMcpToken: () => call("/auth/mcp-token", { method: "POST" }),
    mealSuggestions: () => call("/commerce/suggestions"),
    groupRestaurants: (max_total) => call("/commerce/search", {body:{limit:20,max_total}}),
    groupCreate: (data) => call("/commerce/groups", {body:data}),
    groupView: (token) => call("/commerce/groups/view", {body:{token}}),
    groupEdit: (data) => call("/commerce/groups/item", {body:data}),
    groupClose: (token) => call("/commerce/groups/close", {body:{token}}),
    groupImport: async (data) => {
      const result = await call("/commerce/groups/import", {body:data});
      setPreview(null);
      conversation.current=null;
      // Import never places an order. Always use the normal review/approval flow.
      await refreshCart().catch(()=>{});
      return result;
    },
  };
  return (
    <GenieContext.Provider
      value={{
        actions,
        profile: {
          ...profile,
          latitude: profile.lat,
          longitude: profile.lng,
          approximateCityCenter: isApproximateCityCenter(profile),
        },
        auth: { status: "authenticated", user: session.user },
        busy,
        connected: true,
        cart,
        cartState,
        orders,
        ordersState,
        conversations,
        messages,
        tools,
        preview,
        order,
        reconnecting,
        recommendationError: error,
        authError: error,
        profileError: error,
      }}
    >
      {children}
    </GenieContext.Provider>
  );
}
