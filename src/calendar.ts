type CalendarEvent = {
  id: string
  title: string
  description: string | null
  starts_at: string
  ends_at: string | null
  location: string | null
}

function calendarText(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/[,;]/g, '\\$&')
}

function calendarTime(date: Date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

function fold(line: string) {
  const encoder = new TextEncoder()
  const parts: string[] = []
  let part = ''
  let bytes = 0

  for (const char of line) {
    const size = encoder.encode(char).length
    if (bytes + size > 75) {
      parts.push(part)
      part = ' '
      bytes = 1
    }
    part += char
    bytes += size
  }

  return [...parts, part].join('\r\n')
}

export function eventCalendar(event: CalendarEvent, now = new Date()) {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//NUFHAS Alumni//Events//EN',
    'BEGIN:VEVENT',
    'UID:' + calendarText(event.id) + '@nufhas-alumni',
    'DTSTAMP:' + calendarTime(now),
    'DTSTART:' + calendarTime(new Date(event.starts_at)),
    ...(event.ends_at ? ['DTEND:' + calendarTime(new Date(event.ends_at))] : []),
    'SUMMARY:' + calendarText(event.title),
    ...(event.location ? ['LOCATION:' + calendarText(event.location)] : []),
    ...(event.description ? ['DESCRIPTION:' + calendarText(event.description)] : []),
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].map(fold).join('\r\n')
}
