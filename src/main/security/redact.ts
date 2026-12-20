// Log redaction: every secret value is replaced before a log line is stored or sent.

export class Redactor {
  private secrets: string[] = []

  constructor(secrets: Iterable<string> = []) {
    this.addAll(secrets)
  }

  add(secret: string | null | undefined): void {
    if (!secret) return
    const s = String(secret)
    if (s.length < 4) return
    if (!this.secrets.includes(s)) {
      this.secrets.push(s)
      // Longest first so partial secrets do not leak when one contains another.
      this.secrets.sort((a, b) => b.length - a.length)
    }
  }

  addAll(secrets: Iterable<string | null | undefined>): void {
    for (const s of secrets) this.add(s)
  }

  redact(text: string): string {
    let out = text
    for (const secret of this.secrets) {
      if (!secret) continue
      out = out.split(secret).join('••••••••')
      const escaped = secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(escaped, 'g')
      out = out.replace(re, '••••••••')
    }
    // Defense in depth: mask common secret-looking assignments in output.
    out = out.replace(
      /\b([A-Z_]*(?:PASSWORD|PASSWD|TOKEN|SECRET|PASSPHRASE|PRIVATE_KEY|API_KEY)[A-Z_]*)\s*[=:]\s*("[^"\n]*"|'[^'\n]*'|\S+)/gi,
      '$1=••••••••'
    )
    out = out.replace(
      /(--?(?:password|passwd|passphrase|token|secret|api-key|apikey))([=\s]+)("[^"\n]*"|'[^'\n]*'|\S+)/gi,
      '$1$2••••••••'
    )
    return out
  }
}

export function collectSecrets(params: Record<string, string>, secretKeys: string[]): string[] {
  const values: string[] = []
  for (const key of secretKeys) {
    const value = params[key]
    if (value && value.length >= 4) values.push(value)
  }
  return values
}
