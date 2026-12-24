import { createContext, useContext, useEffect, useState } from 'react';
const ThemeContext = createContext({ theme: 'light', setTheme: () => {}, ready: false });
export function ThemeProvider({ children, forceLight = false }) {
  const [theme, setTheme] = useState('light');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try { const saved = localStorage.getItem('twiggy-appearance'); if (['light', 'dark'].includes(saved)) setTheme(saved); } catch { /* Appearance storage is optional. */ }
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    const activeTheme = forceLight ? 'light' : theme;
    const dark = activeTheme === 'dark';
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    if (!forceLight) {
      try { localStorage.setItem('twiggy-appearance', theme); } catch { /* Keep selection usable without storage. */ }
    }
  }, [theme, ready, forceLight]);
  return <ThemeContext.Provider value={{ theme: forceLight ? 'light' : theme, setTheme, ready }}>{children}</ThemeContext.Provider>;
}
export function useTheme() { return useContext(ThemeContext); }