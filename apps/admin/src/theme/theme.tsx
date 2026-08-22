import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

export type Mode = 'light' | 'dark' | 'system';

const STORAGE_KEY = 'visnyk.mode';

interface ThemeValue {
  mode: Mode;
  setMode: (mode: Mode) => void;
}

const ThemeContext = createContext<ThemeValue | null>(null);

const read = (): Mode => {
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored === 'light' || stored === 'dark' ? stored : 'system';
};

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<Mode>(read);

  useEffect(() => {
    const root = document.documentElement;
    // "system" leaves the attribute off, so the prefers-color-scheme rules take over.
    if (mode === 'system') root.removeAttribute('data-mode');
    else root.setAttribute('data-mode', mode);
  }, [mode]);

  const setMode = useCallback((next: Mode) => {
    setModeState(next);
    if (next === 'system') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, next);
  }, []);

  return <ThemeContext.Provider value={{ mode, setMode }}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme used outside ThemeProvider');
  return value;
}
