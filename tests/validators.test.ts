import { describe, expect, it } from 'vitest'
import {
  envKey,
  shellSingleQuote,
  validateAppPassword,
  validateComposeSecret,
  validateDomain,
  validateEmail,
  validateField,
  validateHost,
  validateIpList,
  validateLabel,
  validateParams,
  validatePath,
  validatePort,
  validateSqlIdentifier,
  validateSqlPassword,
  validateUnixUser,
  validateUrl
} from '../src/shared/validators'
import type { ParamField } from '../src/shared/types'

describe('validateurs', () => {
  it('valide les domaines', () => {
    expect(validateDomain('panel.example.com')).toBeNull()
    expect(validateDomain('sub.domain.co.uk')).toBeNull()
    expect(validateDomain('localhost')).not.toBeNull()
    expect(validateDomain('bad domain.com')).not.toBeNull()
    expect(validateDomain('https://panel.example.com')).not.toBeNull()
    expect(validateDomain('-bad.example.com')).not.toBeNull()
  })

  it('valide les adresses IP / hôtes et ports', () => {
    expect(validateHost('203.0.113.10')).toBeNull()
    expect(validateHost('vps.example.com')).toBeNull()
    expect(validateHost('999.1.1.1')).not.toBeNull()
    expect(validateHost('bad host')).not.toBeNull()
    expect(validatePort(22)).toBeNull()
    expect(validatePort(65536)).not.toBeNull()
    expect(validatePort('0')).not.toBeNull()
    expect(validatePort('abc')).not.toBeNull()
  })

  it('valide les e-mails', () => {
    expect(validateEmail('admin@example.com')).toBeNull()
    expect(validateEmail('a.b+tag@sub.example.fr')).toBeNull()
    expect(validateEmail('admin@localhost')).not.toBeNull()
    expect(validateEmail('bad"quote@example.com')).not.toBeNull()
    expect(validateEmail('')).not.toBeNull()
  })

  it('valide les identifiants et mots de passe SQL (sans caractères shell dangereux)', () => {
    expect(validateSqlIdentifier('app_db_1')).toBeNull()
    expect(validateSqlIdentifier('_app')).toBeNull()
    expect(validateSqlIdentifier('app-db')).not.toBeNull()
    expect(validateSqlIdentifier('db;drop')).not.toBeNull()
    // PostgreSQL/MySQL fold unquoted identifiers to lowercase and refuse a leading digit.
    expect(validateSqlIdentifier('App_DB')).not.toBeNull()
    expect(validateSqlIdentifier('1db')).not.toBeNull()
    expect(validateSqlIdentifier('a'.repeat(33))).not.toBeNull()
    expect(validateSqlPassword('DbPass_2026')).toBeNull()
    expect(validateSqlPassword('short')).not.toBeNull()
    expect(validateSqlPassword("pass' OR 1=1 --")).not.toBeNull()
    expect(validateSqlPassword('pass$word123')).not.toBeNull()
    expect(validateSqlPassword('pass word 123')).not.toBeNull()
    expect(validateComposeSecret('Grafana_Pass-2026')).toBeNull()
    expect(validateComposeSecret('pass$word123')).not.toBeNull()
  })

  it('valide les mots de passe applicatifs', () => {
    expect(validateAppPassword('Str0ngPass!2026')).toBeNull()
    expect(validateAppPassword('court')).not.toBeNull()
    expect(validateAppPassword('avec espace 123')).not.toBeNull()
    expect(validateAppPassword('a'.repeat(80))).not.toBeNull()
  })

  it('valide utilisateurs, chemins, listes IP, labels, URLs', () => {
    expect(validateUnixUser('pmaadmin')).toBeNull()
    expect(validateUnixUser('root')).not.toBeNull()
    expect(validateUnixUser('Bad User')).not.toBeNull()
    expect(validatePath('/opt/nginx-proxy-manager')).toBeNull()
    expect(validatePath('/opt/../etc')).not.toBeNull()
    expect(validatePath('relative/path')).not.toBeNull()
    expect(validatePath('/')).not.toBeNull()
    expect(validateIpList('203.0.113.10, 10.0.0.0/24')).toBeNull()
    expect(validateIpList('999.0.0.1')).not.toBeNull()
    expect(validateLabel('VPS Paris 1')).toBeNull()
    expect(validateLabel('x')).not.toBeNull()
    expect(validateLabel('bad;label')).not.toBeNull()
    expect(validateUrl('https://panel.example.com')).toBeNull()
    expect(validateUrl('javascript:alert(1)')).not.toBeNull()
  })

  it('échappe les valeurs pour le shell et normalise les clés d’environnement', () => {
    expect(shellSingleQuote("abc'def")).toBe("'abc'\\''def'")
    expect(shellSingleQuote('$(rm -rf /)')).toBe("'$(rm -rf /)'")
    expect(envKey('admin_password')).toBe('NX_ADMIN_PASSWORD')
    expect(envKey('db-name')).toBe('NX_DB_NAME')
  })

  it('valide les champs selon leur type', () => {
    const f = (over: Partial<ParamField>): ParamField => ({ key: 'x', label: 'Champ', type: 'text', ...over })
    expect(validateField(f({ type: 'domain' }), 'panel.example.com')).toBeNull()
    expect(validateField(f({ type: 'domain' }), 'nope')).not.toBeNull()
    expect(validateField(f({ type: 'text', required: true }), '')).not.toBeNull()
    expect(validateField(f({ type: 'number', min: 1, max: 65535 }), '70000')).not.toBeNull()
    expect(validateField(f({ type: 'checkbox', required: true }), 'false')).toBeNull()
    expect(validateField(f({ validate: 'sql_password' }), 'good_Pass-2026')).toBeNull()
    expect(validateField(f({ validate: 'path' }), '/opt/test')).toBeNull()
    expect(validateField(f({ type: 'textarea' }), 'multi\nligne')).toBeNull()
    expect(validateField(f({ type: 'text' }), 'a\nb')).not.toBeNull()
  })

  it('agrège les erreurs de paramètres', () => {
    const fields: ParamField[] = [
      { key: 'domain', label: 'Domaine', type: 'domain', required: true },
      { key: 'email', label: 'E-mail', type: 'email', required: true }
    ]
    expect(validateParams(fields, { domain: 'panel.example.com', email: 'admin@example.com' })).toEqual([])
    const errs = validateParams(fields, { domain: 'bad', email: '' })
    expect(errs.length).toBe(2)
  })
})
