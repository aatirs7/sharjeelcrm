'use client'

import { createContext, useContext, useMemo } from 'react'
import { makeT, type Lang, type TFn } from './core'

const LangContext = createContext<Lang>('en')

export function LangProvider({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  return <LangContext.Provider value={lang}>{children}</LangContext.Provider>
}

export function useLang(): Lang {
  return useContext(LangContext)
}

/** Translate function for client components. */
export function useT(): TFn {
  const lang = useContext(LangContext)
  return useMemo(() => makeT(lang), [lang])
}
