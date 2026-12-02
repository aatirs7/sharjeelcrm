import { cookies } from 'next/headers'
import { LANG_COOKIE, makeT, parseLang, type Lang, type TFn } from './core'

/** The signed-in person's language, from their cookie. */
export async function getLang(): Promise<Lang> {
  const jar = await cookies()
  return parseLang(jar.get(LANG_COOKIE)?.value)
}

/** Translate function for server components and actions. */
export async function getT(): Promise<TFn> {
  return makeT(await getLang())
}
