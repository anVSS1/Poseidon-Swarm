/** Interface languages. The English text is the key, so a missing translation still reads. */
import ar from './ar.json'
import fr from './fr.json'

export const LANGS = { en: 'English', fr: 'Français', ar: 'العربية' }
const WORDS = { en: {}, fr, ar }
const LOCALES = { en: 'en-GB', fr: 'fr-FR', ar: 'ar-MA' }

let lang = 'en'

export function savedLang() {
  const wish = localStorage.lang ?? navigator.language.slice(0, 2)
  return LANGS[wish] ? wish : 'en'
}

export function setLang(code) {
  lang = code
  localStorage.lang = code
  document.documentElement.lang = code
  document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr'
}

const word = key => {
  const found = WORDS[lang][key]
  if (import.meta.env.DEV && lang !== 'en' && found == null && /[a-z]{3}/.test(key)) console.warn(`[${lang}] ${key}`)
  return found ?? key
}

/** Values such as vehicle names are translated too. In Arabic each value keeps its own direction. */
export function t(key, values) {
  const text = word(key)
  if (!values) return text
  return text.replace(/{(\w+)}/g, (_, k) => {
    const v = typeof values[k] === 'string' && WORDS[lang][values[k]] ? word(values[k]) : String(values[k])
    return lang === 'ar' ? `⁨${v}⁩` : v
  })
}

export const when = (date, options) => new Date(date).toLocaleString(LOCALES[lang], options)
