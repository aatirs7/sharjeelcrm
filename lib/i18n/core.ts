/**
 * Two languages: English (the source text) and Russian. Text is written in
 * English in the code and looked up in the Russian dictionary when the
 * person has switched to Russian; anything not translated yet stays English.
 * Placeholders like {count} are filled from the values passed in.
 */
import { RU as RU_BASE } from './ru'
import { RU_PARTNERS } from './ru-partners'

const RU: Record<string, string> = { ...RU_BASE, ...RU_PARTNERS }

export type Lang = 'en' | 'ru'
export const LANG_COOKIE = 'crm_lang'
export type TFn = (text: string, values?: Record<string, string | number>) => string

export function makeT(lang: Lang): TFn {
  return (text, values) => {
    const base = lang === 'ru' ? RU[text] ?? text : text
    if (!values) return base
    return base.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m))
  }
}

export function parseLang(v: string | undefined | null): Lang {
  return v === 'ru' ? 'ru' : 'en'
}
