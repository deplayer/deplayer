import { describe, it, expect } from 'vitest'
import locales from './index'

const flatKeys = (obj: Record<string, unknown>, prefix = ''): string[] =>
  Object.entries(obj).flatMap(([key, value]) =>
    value !== null && typeof value === 'object'
      ? flatKeys(value as Record<string, unknown>, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  )

describe('locale key parity', () => {
  const reference = flatKeys(locales.en).sort()

  it.each(['ca', 'es'] as const)('%s has every key defined in en', (lang) => {
    const keys = new Set(flatKeys(locales[lang]))
    expect(reference.filter((key) => !keys.has(key))).toEqual([])
  })
})
