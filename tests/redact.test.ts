import { describe, expect, it } from 'vitest'
import { Redactor, collectSecrets } from '../src/main/security/redact'

describe('Redactor', () => {
  it('masque les secrets connus, y compris les plus longs d’abord', () => {
    const r = new Redactor(['SuperSecret123', 'SuperSecret123Extended'])
    const out = r.redact('token=SuperSecret123Extended et ancien=SuperSecret123')
    expect(out).not.toContain('SuperSecret123')
    expect(out).not.toContain('SuperSecret123Extended')
    expect(out).toContain('••••••••')
  })

  it('masque les affectations de type mot de passe même sans liste', () => {
    const r = new Redactor()
    expect(r.redact('DB_PASSWORD=abcdef123456')).toBe('DB_PASSWORD=••••••••')
    expect(r.redact('--password "my secret value"')).toContain('••••••••')
    expect(r.redact('une sortie normale')).toBe('une sortie normale')
  })

  it('ignore les secrets trop courts et collecte depuis les clés secrètes', () => {
    const r = new Redactor(['abc'])
    expect(r.redact('abc')).toBe('abc')
    const secrets = collectSecrets({ admin_password: 'VerySecret_2026', domain: 'example.com', token: 'tok' }, ['admin_password', 'token'])
    expect(secrets).toEqual(['VerySecret_2026'])
  })
})
