export class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function field(data, key, max, required = true) {
  const value = typeof data[key] === 'string' ? data[key].trim() : ''
  if (value.length > max || (required && !value)) throw new RequestError(400, 'Check the ' + key + ' field.')
  return value || null
}

export function date(data, key, required = true) {
  const value = field(data, key, 35, required)
  if (value && (!/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value)))) {
    throw new RequestError(400, 'Enter a valid date and time.')
  }
  return value && new Date(value).toISOString()
}

export async function json(req, limit = 32_768) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new RequestError(415, 'Expected JSON.')
  }
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > limit) {
      req.resume()
      throw new RequestError(413, 'Request is too large.')
    }
    chunks.push(chunk)
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString())
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error()
    return data
  } catch {
    throw new RequestError(400, 'Invalid request.')
  }
}

export const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
export const isId = new RegExp('^' + uuid + '$')
export const success = { ok: true }

export function bigintId(value) {
  return typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n
}
