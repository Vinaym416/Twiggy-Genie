import { createContext, useContext, useEffect, useState } from "react";
const disconnected = {
  connected: false,
  auth: { status: "anonymous", user: null },
  profile: null,
  messages: [],
  tools: [],
  conversations: [],
  orders: [],
  cart: null,
  preview: null,
  order: null,
  status: "ready",
  actions: {},
};
export const GenieContext = createContext(disconnected);
export function useGenie() {
  return useContext(GenieContext);
}
export function useConnectivity() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}
export function usePreviewClock() {
  const [now, setNow] = useState(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}
