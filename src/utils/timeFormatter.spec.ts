import { describe, it, expect } from 'vitest'
import { getDurationStr, getDurationStrFromSeconds, getCompactDurationStr } from './timeFormatter'

describe('getDurationStr', () => {
  it.each([
    [undefined, '0:00'],
    [0, '0:00'],
    [44_000, '0:44'],
    [224_867, '3:44'],
    [3_599_000, '59:59'],
    [3_600_000, '1:00:00'],
    [4_320_000, '1:12:00'],
    [36_065_000, '10:01:05'],
  ])('formats %s ms as %s', (ms, expected) => {
    expect(getDurationStr(ms)).toBe(expected)
  })
})

describe('getDurationStrFromSeconds', () => {
  it.each([
    [undefined, '0:00'],
    [0, '0:00'],
    [44, '0:44'],
    [224, '3:44'],
    [3_600, '1:00:00'],
    [36_065, '10:01:05'],
    [-5, '0:00'],
  ])('formats %s s as %s', (seconds, expected) => {
    expect(getDurationStrFromSeconds(seconds)).toBe(expected)
  })
})

describe('getCompactDurationStr', () => {
  it.each([
    [undefined, '0m'],
    [0, '0m'],
    [300, '5m'],
    [3_900, '1h 5m'],
    [36_065, '10h 1m'],
    [-5, '0m'],
  ])('formats %s s as %s', (seconds, expected) => {
    expect(getCompactDurationStr(seconds)).toBe(expected)
  })
})
