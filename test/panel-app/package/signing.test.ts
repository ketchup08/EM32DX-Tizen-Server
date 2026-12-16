import { createHash, createPrivateKey, verify, X509Certificate } from 'node:crypto'
import { unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { nextVersion, signPackage } from '../../../src/lib/panel-app/package/signing.js'
import { issue, keyPem } from '../../helpers/certs.js'

function identity(cn: string) {
  const key = keyPem()
  return { key: createPrivateKey(key), certs: [new X509Certificate(issue({ subjectKeyPem: key, cn }))] }
}

const DS = 'http://www.w3.org/2000/09/xmldsig#'

/** Checks a signature the way a verifier does: the references' digests and the RSA value over SignedInfo. */
function check(xml: string, files: Record<string, Uint8Array>, cert: X509Certificate) {
  const signedInfo = /<SignedInfo>([\s\S]*?)<\/SignedInfo>/.exec(xml)![1]!
  const value = Buffer.from(/<SignatureValue>\n([^\n]+)\n<\/SignatureValue>/.exec(xml)![1]!, 'base64')
  expect(verify('sha256', Buffer.from(`<SignedInfo xmlns="${DS}">${signedInfo}</SignedInfo>`), cert.publicKey, value)).toBe(true)
  const refs = [...signedInfo.matchAll(/<Reference URI="([^"]+)">[\s\S]*?<DigestValue>([^<]+)<\/DigestValue>/g)]
  const byUri = Object.fromEntries(refs.map((m) => [m[1]!, m[2]!]))
  for (const [path, data] of Object.entries(files)) {
    expect(byUri[path], path).toBe(createHash('sha256').update(data).digest('base64'))
  }
  expect(byUri['#prop']).toBeDefined()
  expect(xml).toContain(Buffer.from(cert.raw).toString('base64'))
}

describe('signPackage', () => {
  it('zips the files with an author signature and a distributor signature over it', () => {
    const author = identity('Author')
    const distributor = identity('Distributor')
    const files = {
      'index.html': Buffer.from('<html></html>'),
      'config.xml': Buffer.from('<widget/>'),
      'app.js': Buffer.from('void 0'),
    }
    const zip = unzipSync(signPackage(files, author, distributor))
    expect(Object.keys(zip).sort()).toEqual(['app.js', 'author-signature.xml', 'config.xml', 'index.html', 'signature1.xml'])
    const authorXml = Buffer.from(zip['author-signature.xml']!).toString()
    expect(authorXml).toContain('role-author')
    check(authorXml, files, author.certs[0]!)
    const distributorXml = Buffer.from(zip['signature1.xml']!).toString()
    expect(distributorXml).toContain('role-distributor')
    check(distributorXml, { ...files, 'author-signature.xml': zip['author-signature.xml']! }, distributor.certs[0]!)
  })
})

describe('nextVersion', () => {
  it('starts at 2.0.0 and counts the last part up', () => {
    expect(nextVersion(null)).toBe('2.0.0')
    expect(nextVersion('1.9.9')).toBe('2.0.0')
    expect(nextVersion('nonsense')).toBe('2.0.0')
    expect(nextVersion('2.0.0')).toBe('2.0.1')
    expect(nextVersion('2.3.9')).toBe('2.3.10')
  })
})
