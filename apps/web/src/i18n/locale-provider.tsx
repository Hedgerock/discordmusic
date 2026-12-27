"use client";

import { createContext, useContext, useLayoutEffect, useState } from "react";
import type { ReactNode } from "react";

import { localeKey, resolveLocale } from "@discordmusic/web/i18n/locale";
import type { Locale } from "@discordmusic/web/i18n/locale";
import { shellMessages } from "@discordmusic/web/i18n/shell-messages";

interface LocaleContextValue {
    readonly locale: Locale;
    readonly ready: boolean;
    readonly selectLocale: (locale: Locale) => void;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

function browserLocale(): Locale {
    let preference: string | null = null;

    try {
        preference = window.localStorage.getItem(localeKey);
    } catch {
        // Storage may be disabled in this browser.
    }

    return resolveLocale(
        preference,
        navigator.languages.length ? navigator.languages : [navigator.language],
    );
}

export function LocaleProvider({ children }: { readonly children: ReactNode }) {
    const [selected, setSelected] = useState<Locale | null>(null);

    useLayoutEffect(() => {
        setSelected(browserLocale());
    }, []);

    useLayoutEffect(() => {
        if (selected) {
            document.documentElement.lang = selected;
        }
    }, [selected]);

    function selectLocale(locale: Locale) {
        setSelected(locale);

        try {
            window.localStorage.setItem(localeKey, locale);
        } catch {
            // Keep the selection for this page even without persistence.
        }
    }

    return (
        <LocaleContext.Provider
            value={{
                locale: selected ?? "ru",
                ready: selected !== null,
                selectLocale,
            }}
        >
            {children}
        </LocaleContext.Provider>
    );
}

export function useLocale() {
    const context = useContext(LocaleContext);

    if (!context) {
        throw new Error("LocaleProvider is missing.");
    }

    return { ...context, messages: shellMessages[context.locale] };
}
