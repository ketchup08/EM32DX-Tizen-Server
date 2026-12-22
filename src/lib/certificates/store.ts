import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, createPrivateKey, createPublicKey, type KeyObject, X509Certificate } from 'node:crypto'
import { eq } from 'drizzle-orm'
import forge from 'node-forge'
import type { CertificateInfo, CertificatesView as CertificatesSchemaView } from '../api-schemas.js'
import type { Db } from '../db.js'
import { nowIso } from '../time.js'
import { certificates as certificatesTable } from '../schema.js'
import type { Identity } from '../panel-app/package/signing.js'

/*
 * One certificate set signs the app for every panel: an author certificate
 * and a distributor certificate whose subjectAltName lists each panel's DUID
 * (up to 50). The user makes them in Tizen Studio's Certificate Manager and
 * uploads the two .p12 files. The private keys stay in DATA_DIR/certs as
 * mode-600 PEM files; the database only keeps what the UI shows.
 */


export type Role = 'author' | 'distributor'
export const ROLES: Role[] = ['author', 'distributor']

export class CertificateError extends Error {}

/** A new author certificate with another key: panels would take the app signed with it for a different app. */
export class AuthorChangedError extends CertificateError {}


export type CertificatesView = CertificatesSchemaView

export interface NewCertificates {
  author: { keyPem: string; chain: X509Certificate[] }
  distributor: { keyPem: string; chain: X509Certificate[] }
  newAuthor?: boolean
}

type Row = typeof certificatesTable.$inferSelect

export class CertificateStore {
  readonly dir: string
  private readonly listeners: (() => void)[] = []

  constructor(
    private readonly db: Db,
    dataDir: string,
  ) {
    this.dir = join(dataDir, 'certs')
  }

  /** `fn` runs after every new certificate set stored. */
  onChange(fn: () => void): void {
    this.listeners.push(fn)
  }

  present(): boolean {
    return this.row() !== null && ROLES.every((role) => existsSync(this.keyPath(role)) && existsSync(this.chainPath(role)))
  }

  /** Changes whenever the certificates do: part of every package's source. */
  fingerprint(): string | null {
    return this.present() ? this.row()!.fingerprint : null
  }

  identity(role: Role): Identity {
    if (!this.present()) throw new CertificateError('no signing certificates yet: upload them first')
    return {
      key: createPrivateKey(readFileSync(this.keyPath(role), 'utf8')),
      certs: splitPem(readFileSync(this.chainPath(role), 'utf8')),
    }
  }

  view(): CertificatesView {
    const row = this.present() ? this.row() : null
    if (!row) return { present: false, certificates: [], duids: [], createdAt: null, expiresAt: null }
    const certificates: CertificateInfo[] = [
      { role: 'author', subject: row.authorSubject, expiresAt: row.authorExpires },
      { role: 'distributor', subject: row.distributorSubject, expiresAt: row.distributorExpires },
    ]
    return {
      present: true,
      certificates,
      duids: row.duids,
      createdAt: row.createdAt,
      expiresAt: certificates.map((c) => c.expiresAt).sort()[0]!,
    }
  }

  /**
   * Checks and keeps a new certificate set. Refuses expired certificates,
   * keys that do not belong to their certificate, and (unless `newAuthor`)
   * an author key other than the stored one.
   */
  save({ author, distributor, newAuthor = false }: NewCertificates): CertificatesView {
    const infos = { author: check('author', author.keyPem, author.chain), distributor: check('distributor', distributor.keyPem, distributor.chain) }
    const oldKey = this.present() ? publicKeyDer(createPrivateKey(readFileSync(this.keyPath('author'), 'utf8'))) : null
    if (!newAuthor && oldKey && !oldKey.equals(publicKeyDer(createPrivateKey(author.keyPem)))) {
      throw new AuthorChangedError(
        'this author certificate has a different key than the stored one: panels would take the app for a different one ' +
          'and may refuse to install it. Keep the old author certificate, or confirm a new author.',
      )
    }
    mkdirSync(this.dir, { recursive: true })
    chmodSync(this.dir, 0o700)
    for (const [role, set] of [
      ['author', author],
      ['distributor', distributor],
    ] as const) {
      writePrivate(this.keyPath(role), set.keyPem)
      writePrivate(this.chainPath(role), set.chain.map((c) => c.toString()).join(''))
    }
    const fingerprint = createHash('sha256').update(author.chain[0]!.raw).update(distributor.chain[0]!.raw).digest('hex').slice(0, 16)
    const row: Row = {
      id: 1,
      authorSubject: infos.author.subject,
      authorExpires: infos.author.expiresAt,
      distributorSubject: infos.distributor.subject,
      distributorExpires: infos.distributor.expiresAt,
      duids: deviceIds(distributor.chain[0]!),
      fingerprint,
      createdAt: nowIso(),
    }
    this.db.insert(certificatesTable).values(row).onConflictDoUpdate({ target: certificatesTable.id, set: row }).run()
    for (const fn of this.listeners) fn()
    return this.view()
  }

  /** Imports author.p12 and distributor.p12 from a Tizen Studio certificate profile. */
  importP12(author: Uint8Array, distributor: Uint8Array, password: string, newAuthor = false): CertificatesView {
    return this.save({ author: readP12(author, password, 'author'), distributor: readP12(distributor, password, 'distributor'), newAuthor })
  }

  private row(): Row | null {
    return this.db.select().from(certificatesTable).where(eq(certificatesTable.id, 1)).get() ?? null
  }

  private keyPath(role: Role) {
    return join(this.dir, `${role}.key.pem`)
  }

  private chainPath(role: Role) {
    return join(this.dir, `${role}.chain.pem`)
  }
}

/** The DUIDs in a distributor certificate's subjectAltName (URI:URN:tizen:deviceid=...). */
export function deviceIds(cert: X509Certificate): string[] {
  const san = cert.subjectAltName ?? ''
  return [...san.matchAll(/URN:tizen:deviceid=([A-Za-z0-9]+)/gi)].map((m) => m[1]!)
}

export function splitPem(pem: string): X509Certificate[] {
  return (pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []).map((block) => new X509Certificate(block))
}

export function subjectLine(cert: X509Certificate): string {
  return cert.subject.split('\n').reverse().join(', ')
}

function check(role: Role, keyPem: string, chain: X509Certificate[]): CertificateInfo {
  const leaf = chain[0]
  if (!leaf) throw new CertificateError(`the ${role} certificate is missing`)
  let key: KeyObject
  try {
    key = createPrivateKey(keyPem)
  } catch {
    throw new CertificateError(`the ${role} private key cannot be read`)
  }
  if (!leaf.checkPrivateKey(key)) throw new CertificateError(`the ${role} private key does not belong to its certificate`)
  const expiresAt = new Date(Math.min(...chain.map((c) => Date.parse(c.validTo))))
  if (expiresAt.getTime() <= Date.now()) {
    throw new CertificateError(`the ${role} certificate expired on ${expiresAt.toISOString().slice(0, 10)}`)
  }
  return { role, subject: subjectLine(leaf), expiresAt: expiresAt.toISOString().replace(/\.\d{3}Z$/, 'Z') }
}

function publicKeyDer(key: KeyObject): Buffer {
  return createPublicKey(key).export({ type: 'spki', format: 'der' })
}

function writePrivate(path: string, data: string): void {
  const tmp = `${path}.part`
  writeFileSync(tmp, data, { mode: 0o600 })
  renameSync(tmp, path)
  chmodSync(path, 0o600)
}

/** Key and chain (leaf first, no self-signed root) from a .p12. */
function readP12(data: Uint8Array, password: string, role: Role): { keyPem: string; chain: X509Certificate[] } {
  let p12: forge.pkcs12.Pkcs12Pfx
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(data).toString('binary')))
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password.trim())
  } catch {
    throw new CertificateError(`the password does not open ${role}.p12, or it is not a .p12 file`)
  }
  const keyBags = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag!] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag!] ?? []),
  ]
  const forgeKey = keyBags.find((bag) => bag.key)?.key
  if (!forgeKey) throw new CertificateError(`${role}.p12 has no private key`)
  const keyPem = forge.pki.privateKeyToPem(forgeKey)
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag!] ?? [])
    .filter((bag) => bag.cert)
    .map((bag) => new X509Certificate(forge.pki.certificateToPem(bag.cert!)))
    .filter((cert) => cert.subject !== cert.issuer)
  const key = createPrivateKey(keyPem)
  const leaf = certs.find((cert) => cert.checkPrivateKey(key))
  if (!leaf) throw new CertificateError(`${role}.p12 has no certificate for its key`)
  return { keyPem, chain: [leaf, ...certs.filter((cert) => cert !== leaf)] }
}
