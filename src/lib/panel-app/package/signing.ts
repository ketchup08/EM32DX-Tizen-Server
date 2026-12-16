import { createHash, type KeyObject, sign, type X509Certificate } from 'node:crypto'
import { zipSync } from 'fflate'

/*
 * The W3C widget digital signature the panel's launcher checks: the author
 * signs every file (author-signature.xml), then the distributor signs every
 * file plus the author signature (signature1.xml). SignedInfo and the #prop
 * object are written already in canonical form, so no XML library is needed.
 * Ported from Frame (server/src/frame_server/panel_package.py), whose packages
 * built this way were installed and run by the EM32DX launcher.
 */

const DS = 'http://www.w3.org/2000/09/xmldsig#'
export const SIGNATURES = ['author-signature.xml', 'signature1.xml'] as const

/** A signing key and its chain: leaf first, intermediates after, no self-signed root. */
export interface Identity {
  key: KeyObject
  certs: X509Certificate[]
}

const b64 = (data: Uint8Array | string) => Buffer.from(data).toString('base64')
const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest()

/** The signature XML over `files` (path -> bytes). */
export function signature(files: Map<string, Uint8Array>, sigId: string, role: 'author' | 'distributor', who: Identity): Buffer {
  const props =
    '<SignatureProperties xmlns:dsp="http://www.w3.org/2009/xmldsig-properties">' +
    `<SignatureProperty Id="profile" Target="#${sigId}">` +
    '<dsp:Profile URI="http://www.w3.org/ns/widgets-digsig#profile"></dsp:Profile>' +
    '</SignatureProperty>' +
    `<SignatureProperty Id="role" Target="#${sigId}">` +
    `<dsp:Role URI="http://www.w3.org/ns/widgets-digsig#role-${role}"></dsp:Role>` +
    '</SignatureProperty>' +
    `<SignatureProperty Id="identifier" Target="#${sigId}">` +
    '<dsp:Identifier></dsp:Identifier></SignatureProperty>' +
    '</SignatureProperties>'
  const propC14n = `<Object xmlns="${DS}" Id="prop">${props}</Object>`
  const digestMethod = '<DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></DigestMethod>\n'
  let refs = ''
  for (const [path, data] of files) {
    refs += `<Reference URI="${path}">\n${digestMethod}<DigestValue>${b64(sha256(data))}</DigestValue>\n</Reference>\n`
  }
  refs +=
    '<Reference URI="#prop">\n<Transforms>\n' +
    '<Transform Algorithm="http://www.w3.org/2006/12/xml-c14n11"></Transform>\n' +
    `</Transforms>\n${digestMethod}` +
    `<DigestValue>${b64(sha256(propC14n))}</DigestValue>\n` +
    '</Reference>\n'
  const signed =
    '\n<CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></CanonicalizationMethod>\n' +
    '<SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></SignatureMethod>\n' +
    refs
  const value = sign('sha256', Buffer.from(`<SignedInfo xmlns="${DS}">${signed}</SignedInfo>`), who.key)
  const certs = who.certs.map((c) => `<X509Certificate>\n${b64(c.raw)}\n</X509Certificate>\n`).join('')
  return Buffer.from(
    `<Signature xmlns="${DS}" Id="${sigId}">\n<SignedInfo>${signed}</SignedInfo>\n` +
      `<SignatureValue>\n${b64(value)}\n</SignatureValue>\n` +
      `<KeyInfo>\n<X509Data>\n${certs}</X509Data>\n</KeyInfo>\n` +
      `<Object Id="prop">${props}</Object>\n</Signature>`,
  )
}

/** The .wgt (zip) of `files`, signed by the author and then by the distributor. */
export function signPackage(files: Record<string, Uint8Array>, author: Identity, distributor: Identity): Buffer {
  const sorted = new Map(
    Object.keys(files)
      .filter((path) => !(SIGNATURES as readonly string[]).includes(path))
      .sort()
      .map((path) => [path, files[path]!]),
  )
  const authorSig = signature(sorted, 'AuthorSignature', 'author', author)
  const distributorSig = signature(new Map([[SIGNATURES[0], authorSig], ...sorted]), 'DistributorSignature', 'distributor', distributor)
  const entries: Record<string, Uint8Array> = {}
  for (const [path, data] of sorted) entries[path] = data
  entries[SIGNATURES[0]] = authorSig
  entries[SIGNATURES[1]] = distributorSig
  return Buffer.from(zipSync(entries, { level: 6 }))
}

/** The next server-built version: x.y.z with z one up, from 2.0.0. */
export function nextVersion(previous: string | null | undefined): string {
  const parts = (previous ?? '').split('.').map(Number)
  const first = [2, 0, 0]
  const valid = parts.length === 3 && parts.every((p) => Number.isInteger(p) && p >= 0)
  if (!valid || compare(parts, first) < 0) return first.join('.')
  return `${parts[0]}.${parts[1]}.${parts[2]! + 1}`
}

function compare(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d) return d
  }
  return 0
}
