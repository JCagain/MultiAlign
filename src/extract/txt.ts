import { splitParagraphs } from '../core/paragraphs'

export function decodeTxtBuffer(buffer: ArrayBuffer): string {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    text = new TextDecoder('gbk').decode(buffer)
  }
  return text.replace(/^\uFEFF/, '')
}

export function extractTxt(buffer: ArrayBuffer): string[] {
  const raw = decodeTxtBuffer(buffer)
  return splitParagraphs(raw)
}

export function extractPastedText(text: string): string[] {
  return splitParagraphs(text.replace(/^\uFEFF/, ''))
}
