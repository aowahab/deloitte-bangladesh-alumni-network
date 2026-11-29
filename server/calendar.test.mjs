import assert from 'node:assert/strict'
import { test } from 'node:test'
import { eventCalendar } from '../src/calendar.ts'

test('event calendar uses UTC, escapes text, and folds UTF-8 lines', () => {
  const output = eventCalendar({
    id: 'example',
    title: 'Alumni, Dhaka; 2026',
    starts_at: '2026-12-05T18:00:00+06:00',
    ends_at: null,
    location: 'Dhaka',
    description: 'ঢাকা '.repeat(25) + '\nNew line',
  }, new Date('2026-11-29T10:00:00Z'))
  assert.match(output, /DTSTART:20261205T120000Z\r\n/)
  assert.ok(output.includes('SUMMARY:Alumni\\, Dhaka\\; 2026'))
  assert.ok(output.includes('\\nNew line'))
  assert.ok(output.split('\r\n').every(line => Buffer.byteLength(line) <= 75))
  assert.ok(output.includes('\r\n '))
  assert.ok(!output.includes('DTEND:'))
})
