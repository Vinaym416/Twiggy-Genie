import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { getFoodRecommendation } from '@/lib/recommendations.functions';
import { useAccountApi } from './use-account-api';
const disconnected = { connected: false, auth: { status: 'anonymous', user: null }, profile: null, messages: [], tools: [], conversations: [], orders: [], cart: null, preview: null, order: null, status: 'ready', actions: {} };
export const GenieContext = createContext(disconnected);
// Supply live server snapshots/callbacks here or configure the external account API.
export function GenieProvider({ value = null, children }) {
 const recommend = useServerFn(getFoodRecommendation);
 const [sessionProfile, setSessionProfile] = useState(null);
 const [messages, setMessages] = useState([]);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const running = useRef(false); const sequence = useRef(0);
 const generation = useRef(0);
 const account = useAccountApi({enabled:!value?.auth,onSessionChange:() => {generation.current++;setSessionProfile(null);setMessages([]);setError('');}});
 const profile = value?.profile || account.profile || sessionProfile;
 const sendMessage = async text => {
  if (running.current) return;
  if (!profile?.city || !profile?.diet) { setError('Set your city and dietary preferences above before asking Genie.'); return false; }
  running.current = true; setBusy(true); setError('');
  const id = ++sequence.current;
  const sessionGeneration = generation.current;
  const currentMessages = value?.messages || messages;
  setMessages(prev => [...prev, {id:`request-${id}`,role:'user',text}]);
  try {
   const result = await recommend({data:{message:text, profile:{city:profile.city,diet:profile.diet,allergens:profile.allergens || [],budget:profile.budget || 500},history:currentMessages.slice(-8).map(m => ({role:m.role,text:m.text.slice(0,4000)}))}});
   if (sessionGeneration !== generation.current) return false;
   if (result.ok) { setMessages(prev => [...prev,{id:`answer-${id}`,role:'assistant',text:result.text}]); return true; }
   setError(result.error); return false;
  } catch { if(sessionGeneration === generation.current) setError('Could not reach AI recommendations. Your request is preserved; please try again.'); return false; }
  finally { running.current=false;setBusy(false); }
 };
 const applyRecommendationProfile = next => { if (running.current) return; setSessionProfile(next); setMessages([]);setError(''); };
 const model = {...disconnected, auth:account.auth, authError:account.error, profileError:account.error, signupNeedsProfile:account.needsProfile, ...value, profile, messages:value?.messages || messages, busy:busy || account.busy || value?.busy, recommendationError:error, recommendationEnabled:true, actions:{...account.actions,sendMessage,applyRecommendationProfile,newConversation:() => {if(!running.current){setMessages([]);setError('');}},...value?.actions}};
 return <GenieContext.Provider value={model}>{children}</GenieContext.Provider>;
}
export function useGenie() { return useContext(GenieContext); }
export function useConnectivity() { const [online, setOnline] = useState(true); useEffect(() => { const update = () => setOnline(navigator.onLine); update(); window.addEventListener('online', update); window.addEventListener('offline', update); return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); }; }, []); return online; }
export function usePreviewClock() { const [now, setNow] = useState(null); useEffect(() => { setNow(Date.now()); const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []); return now; }
