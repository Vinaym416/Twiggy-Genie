import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { GenieContext } from "./genie-context";
import { request, readEvents, basket, orderView, profileBody } from "../lib/live-api";

export function LiveGenieProvider({ children }) {
  const [session, setSession] = useState(null);
  const [authError, setAuthError] = useState("");
  const [busy, setBusy] = useState(false);
  const loginLock = useRef(false);
  async function enter(path, credentials, preferences) {
    if (loginLock.current) return false;
    loginLock.current = true;
    setBusy(true);
    setAuthError("");
    try {
      const result = await request("/auth/" + path, {
        body: { ...credentials, ...(preferences && { profile: profileBody(preferences) }) },
      });
      setSession({ ...result, email: credentials.email });
      return true;
    } catch (e) {
      setAuthError(e.message);
      return false;
    } finally {
      loginLock.current = false;
      setBusy(false);
    }
  }
  if (session)
    return (
      <SignedIn
        session={session}
        end={(message) => {
          setSession(null);
          setAuthError(message);
        }}
      >
        {children}
      </SignedIn>
    );
  const actions = { login: (d) => enter("login", d), signup: (d, p) => enter("signup", d, p) };
  return (
    <GenieContext.Provider value={{ auth: { status: "anonymous" }, actions, busy, authError }}>
      {children}
    </GenieContext.Provider>
  );
}

function SignedIn({ session, end, children }) {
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
    const signal = options.signal || lifetime.current.signal;
    try {
      return await request(path, { token: session.token, ...options, signal });
    } catch (e) {
      if (e.status === 401 && !signal.aborted) end("Session expired. Please sign in again.");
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
    refreshOrders()
      .then((rows) =>
        setOrder(rows.find((o) => !["DELIVERED", "CANCELLED"].includes(o.status)) || null),
      )
      .catch(() => {});
    return () => controller.abort();
  }, [session.token]);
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
    await readEvents(response, "ndjson", (e) => {
      switch (e.type) {
        case "start":
          conversation.current = e.conversation_id;
          if (!previous)
            setConversations((rows) => [{ id: e.conversation_id, title: text }, ...rows]);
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
          if (e.dishes?.length) addMessage({ role: "assistant", dishes: e.dishes });
          if (e.summary?.reason === "NO_MATCHES") addMessage({ role: "assistant", noMatch: {} });
          break;
        case "clarify":
          addMessage({ role: "assistant", clarification: { question: e.question } });
          break;
        case "warning":
        case "message_delta":
          addMessage({ role: "assistant", text: e.text || e.message });
          break;
        case "preview":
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
        await chat(stage === "RECONFIRM_REQUIRED" ? "confirm order" : "approve order", approvalId);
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
        setMessages(data.messages.map((m) => ({ ...m, text: m.text ?? m.content })));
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
    copyToken: () => navigator.clipboard.writeText(session.token),
  };
  return (
    <GenieContext.Provider
      value={{
        actions,
        profile: {
          ...profile,
          latitude: profile.lat,
          longitude: profile.lng,
          approximateCityCenter: false,
        },
        auth: { status: "authenticated", user: { email: session.email } },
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
