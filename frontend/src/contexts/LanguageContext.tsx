"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  hydrateDynamicTranslations,
  needsDynamicTranslation,
  setDynamicTranslations,
} from "@/lib/hospitalTranslations";

export type AppLanguage = "th" | "en";

export const LANGUAGE_STORAGE_KEY = "hospital-nav-language";

export interface LanguageContextValue {
  lang: AppLanguage;
  isEn: boolean;
  setLang: (next: AppLanguage) => void;
  toggleLang: () => void;
  /** Inline bilingual helper: t("ข้อความไทย", "English text") */
  t: (th: string, en: string) => string;
  /** BCP-47 speech / locale tag for the active language */
  speechLang: "th-TH" | "en-US";
  /** Increments whenever new dynamic TH <-> EN DB translations arrive */
  translationVersion: number;
  /** Queues untranslated DB strings for background translation via /api/translate */
  requestTranslations: (
    texts: (string | null | undefined)[],
    targetLang?: AppLanguage
  ) => void;
}

function makeValue(
  lang: AppLanguage,
  setLang: (next: AppLanguage) => void,
  translationVersion: number,
  requestTranslations: (
    texts: (string | null | undefined)[],
    targetLang?: AppLanguage
  ) => void
): LanguageContextValue {
  return {
    lang,
    isEn: lang === "en",
    setLang,
    toggleLang: () => setLang(lang === "th" ? "en" : "th"),
    t: (th: string, en: string) => (lang === "en" ? en : th),
    speechLang: lang === "en" ? "en-US" : "th-TH",
    translationVersion,
    requestTranslations,
  };
}

// Fallback (outside the provider, e.g. any shared component rendered under /admin) is always Thai
const DEFAULT_VALUE: LanguageContextValue = makeValue(
  "th",
  () => {
    /* no-op outside LanguageProvider */
  },
  0,
  () => {
    /* no-op */
  }
);

const LanguageContext = createContext<LanguageContextValue>(DEFAULT_VALUE);

function readStoredLanguage(): AppLanguage | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return raw === "en" || raw === "th" ? raw : null;
  } catch {
    return null;
  }
}

export function LanguageProvider({
  children,
  defaultLanguage = "th",
}: {
  children: ReactNode;
  defaultLanguage?: AppLanguage;
}) {
  // Start with the default on first render (SSR-safe), then hydrate from localStorage
  const [lang, setLangState] = useState<AppLanguage>(defaultLanguage);
  const [translationVersion, setTranslationVersion] = useState(0);

  const langRef = useRef<AppLanguage>(lang);
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  // Separate queues and dedup sets per target language ("en" for TH->EN, "th" for EN->TH)
  const pendingQueuesRef = useRef<Record<AppLanguage, Set<string>>>({
    en: new Set(),
    th: new Set(),
  });
  const requestedSetsRef = useRef<Record<AppLanguage, Set<string>>>({
    en: new Set(),
    th: new Set(),
  });
  const flushTimersRef = useRef<
    Record<AppLanguage, ReturnType<typeof setTimeout> | null>
  >({
    en: null,
    th: null,
  });

  useEffect(() => {
    const stored = readStoredLanguage();
    if (stored && stored !== lang) {
      setLangState(stored);
    }
    if (hydrateDynamicTranslations()) {
      setTranslationVersion((v) => v + 1);
    }
    // Only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reflect the active language on <html lang> while the public page is mounted
  useEffect(() => {
    if (typeof document === "undefined") return;
    const prev = document.documentElement.lang;
    document.documentElement.lang = lang;
    return () => {
      document.documentElement.lang = prev || "th";
    };
  }, [lang]);

  useEffect(() => {
    const timers = flushTimersRef.current;
    return () => {
      if (timers.en) clearTimeout(timers.en);
      if (timers.th) clearTimeout(timers.th);
    };
  }, []);

  const flushQueue = useCallback(async (targetLang: AppLanguage) => {
    flushTimersRef.current[targetLang] = null;
    const batch = Array.from(pendingQueuesRef.current[targetLang]);
    pendingQueuesRef.current[targetLang].clear();
    if (batch.length === 0) return;

    const fromLang: AppLanguage = targetLang === "en" ? "th" : "en";

    const requested = requestedSetsRef.current[targetLang];
    const releaseChunkForRetry = (keys: string[]) => {
      for (const key of keys) {
        requested.delete(key);
      }
    };

    // Send in chunks of 25 to stay safely within /api/translate MAX_BATCH (30)
    for (let i = 0; i < batch.length; i += 25) {
      const chunk = batch.slice(i, i + 25);
      try {
        const res = await fetch("/api/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ texts: chunk, from: fromLang, to: targetLang }),
        });
        if (!res.ok) {
          releaseChunkForRetry(chunk);
          continue;
        }
        const data = (await res.json()) as {
          translations?: Record<string, string>;
        };
        if (data?.translations && typeof data.translations === "object") {
          const added = setDynamicTranslations(data.translations, targetLang);
          if (added > 0) {
            setTranslationVersion((v) => v + 1);
          }
        } else {
          releaseChunkForRetry(chunk);
        }
      } catch {
        // Release failed keys so they can be retried later when connectivity recovers
        releaseChunkForRetry(chunk);
      }
    }
  }, []);

  const requestTranslations = useCallback(
    (texts: (string | null | undefined)[], targetLang?: AppLanguage) => {
      const target = targetLang ?? langRef.current;
      const requested = requestedSetsRef.current[target];
      const pending = pendingQueuesRef.current[target];
      let queued = false;

      for (const raw of texts) {
        const trimmed = (raw || "").trim();
        if (!trimmed) continue;
        if (requested.has(trimmed)) continue;
        if (!needsDynamicTranslation(trimmed, target)) continue;
        requested.add(trimmed);
        pending.add(trimmed);
        queued = true;
      }

      if (queued && !flushTimersRef.current[target]) {
        flushTimersRef.current[target] = setTimeout(() => {
          void flushQueue(target);
        }, 80);
      }
    },
    [flushQueue]
  );

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors (private mode / quota)
    }
  }, []);

  const value = useMemo(
    () => makeValue(lang, setLang, translationVersion, requestTranslations),
    [lang, setLang, translationVersion, requestTranslations]
  );

  return (
    <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
