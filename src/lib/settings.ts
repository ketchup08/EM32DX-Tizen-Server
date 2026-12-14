export class Settings {
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    void this.publicUrl
  }

  get publicUrl(): string | null {
    return cleanPublicUrl(this.env.PUBLIC_URL ?? '')
  }

  requirePublicUrl(): string {
    const url = this.publicUrl
    if (!url) throw new SettingsError('Set PUBLIC_URL to the address panels reach this server at, e.g. http://192.168.1.10:37291.')
    return url
  }
}

export class SettingsError extends Error {}

/** "http://10.0.0.2:37291/" → "http://10.0.0.2:37291"; empty → null. Throws on anything else. */
export function cleanPublicUrl(value: string): string | null {
  const raw = value.trim()
  if (!raw) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new SettingsError(`PUBLIC_URL is not a URL: ${JSON.stringify(value)}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SettingsError('PUBLIC_URL must start with http:// or https://')
  if (url.search || url.hash) throw new SettingsError('PUBLIC_URL must not have a query or fragment')
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}
