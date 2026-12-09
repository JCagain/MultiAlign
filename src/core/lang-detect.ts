export const COMMON_LANG_OPTIONS: { code: string; label: string }[] = [
  { code: 'en', label: '英语 (en)' },
  { code: 'zh-Hans', label: '简体中文 (zh-Hans)' },
  { code: 'zh-Hant', label: '繁体中文 (zh-Hant)' },
  { code: 'ja', label: '日语 (ja)' },
  { code: 'ko', label: '韩语 (ko)' },
  { code: 'fr', label: '法语 (fr)' },
  { code: 'de', label: '德语 (de)' },
  { code: 'es', label: '西班牙语 (es)' },
  { code: 'ru', label: '俄语 (ru)' }
]

const LANG_CODE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/

export function isValidLangCode(code: string): boolean {
  return LANG_CODE_RE.test(code.trim())
}

/**
 * Spec 5.3 auto language detection (first 5000 non-whitespace characters):
 * - Kana > 5% -> 'ja'
 * - Hangul > 20% -> 'ko'
 * - Han > 20% -> '' (require user to choose zh-Hans or zh-Hant)
 * - Latin > 50% -> 'en'
 * - Else -> ''
 */
export function detectLanguage(text: string): string {
  const nonWs = text.replace(/\s+/g, '').slice(0, 5000)
  if (!nonWs) return ''

  let kana = 0
  let hangul = 0
  let han = 0
  let latin = 0
  let total = 0

  for (const ch of nonWs) {
    total++
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)) {
      kana++
    } else if (/[\p{Script=Hangul}]/u.test(ch)) {
      hangul++
    } else if (/[\p{Script=Han}]/u.test(ch)) {
      han++
    } else if (/[A-Za-z\u00C0-\u024F]/.test(ch)) {
      latin++
    }
  }

  if (total === 0) return ''
  if (kana / total > 0.05) return 'ja'
  if (hangul / total > 0.2) return 'ko'
  if (han / total > 0.2) return ''
  if (latin / total > 0.5) return 'en'
  return ''
}
