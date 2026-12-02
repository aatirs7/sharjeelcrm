'use server'

import { cookies } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { LANG_COOKIE, parseLang } from '../i18n/core'

/** Switch the CRM language for this browser (a year-long cookie). */
export async function setLanguage(lang: string): Promise<void> {
  const jar = await cookies()
  jar.set(LANG_COOKIE, parseLang(lang), { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', httpOnly: false })
  revalidatePath('/', 'layout')
}
