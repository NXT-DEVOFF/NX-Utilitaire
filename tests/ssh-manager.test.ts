import { beforeEach, describe, expect, it, vi } from 'vitest'

// ssh2 is replaced by a fake Client that invokes hostVerifier like a real server handshake.
const hoisted = vi.hoisted(() => ({ lastCfg: null as Record<string, unknown> | null, keyHex: 'ab'.repeat(32) }))

vi.mock('ssh2', async () => {
  const { EventEmitter } = await import('events')
  class FakeClient extends EventEmitter {
    connect(cfg: Record<string, unknown>): void {
      hoisted.lastCfg = cfg
      const verifier = cfg.hostVerifier as (key: Buffer) => boolean
      const ok = verifier(Buffer.from(hoisted.keyHex, 'hex'))
      queueMicrotask(() => {
        if (ok) this.emit('ready')
        else this.emit('error', new Error('Host verification failed'))
      })
    }
    end(): void {}
    destroy(): void {}
  }
  return { Client: FakeClient }
})

import { HostKeyMismatchError, formatFingerprint, mapConnectionError, openConnection } from '../src/main/ssh/sshManager'

const expectedFp = `SHA256:${Buffer.from(hoisted.keyHex, 'hex').toString('base64').replace(/=+$/, '')}`

describe('SSH — authentification et empreinte d’hôte', () => {
  beforeEach(() => {
    hoisted.lastCfg = null
  })

  it('authentification par mot de passe : le mot de passe est transmis, sans clé privée', async () => {
    const res = await openConnection({ host: '203.0.113.10', port: 22, username: 'root', password: 'S3cretPass!' }, 10)
    expect(hoisted.lastCfg?.password).toBe('S3cretPass!')
    expect(hoisted.lastCfg?.privateKey).toBeUndefined()
    expect(hoisted.lastCfg?.username).toBe('root')
    expect(res.fingerprint).toBe(expectedFp)
  })

  it('authentification par clé : clé privée et phrase secrète transmises, sans mot de passe', async () => {
    await openConnection(
      {
        host: '203.0.113.10',
        port: 2222,
        username: 'deploy',
        privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----\nfake\n-----END OPENSSH PRIVATE KEY-----',
        passphrase: 'phrase-secrete'
      },
      10
    )
    expect(hoisted.lastCfg?.privateKey).toContain('BEGIN OPENSSH PRIVATE KEY')
    expect(hoisted.lastCfg?.passphrase).toBe('phrase-secrete')
    expect(hoisted.lastCfg?.password).toBeUndefined()
    expect(hoisted.lastCfg?.port).toBe(2222)
  })

  it('première connexion : l’empreinte est acceptée et renvoyée (TOFU)', async () => {
    const res = await openConnection({ host: '203.0.113.10', port: 22, username: 'root', password: 'x' }, 10)
    expect(res.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]+$/)
  })

  it('empreinte connue identique : la connexion est acceptée', async () => {
    const res = await openConnection({ host: '203.0.113.10', port: 22, username: 'root', password: 'x', hostFingerprint: expectedFp }, 10)
    expect(res.fingerprint).toBe(expectedFp)
  })

  it('empreinte modifiée : la connexion est refusée avec HostKeyMismatchError', async () => {
    const wrong = 'SHA256:AAAAAAAABBBBCCCCDDDDEEEEFFFFGGGGHHHHIIIIJJJ'
    await expect(
      openConnection({ host: '203.0.113.10', port: 22, username: 'root', password: 'x', hostFingerprint: wrong }, 10)
    ).rejects.toBeInstanceOf(HostKeyMismatchError)
  })

  it('format d’empreinte : SHA256 en base64 sans padding', () => {
    expect(formatFingerprint(hoisted.keyHex)).toBe(expectedFp)
    expect(expectedFp.startsWith('SHA256:')).toBe(true)
    expect(formatFingerprint(hoisted.keyHex)).not.toContain('=')
  })

  it('traduit les erreurs de connexion en messages clairs', () => {
    expect(mapConnectionError({ message: 'getaddrinfo ENOTFOUND', code: 'ENOTFOUND' })).toContain('Hôte introuvable')
    expect(mapConnectionError({ message: 'connect ECONNREFUSED', code: 'ECONNREFUSED' })).toContain('Connexion refusée')
    expect(mapConnectionError(new Error('All configured authentication methods failed'))).toContain('Authentification refusée')
    expect(mapConnectionError(new Error('Encrypted private key detected, but no passphrase given'))).toContain('Clé privée invalide')
    expect(mapConnectionError({ message: 'Timed out while waiting for handshake' })).toContain('Délai de connexion dépassé')
  })
})
