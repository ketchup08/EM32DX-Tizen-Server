import { X509Certificate } from 'node:crypto'
import forge from 'node-forge'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AuthorChangedError, CertificateStore, deviceIds } from '../../src/lib/certificates/store.js'
import { openDb } from '../../src/lib/db.js'
import { issue, keyPem, tempDir, testCertificates } from '../helpers/certs.js'

/** The subjectAltName URIs Tizen Studio puts in a distributor certificate. */
const distributorUris = (duids: string[]) => ['URN:tizen:packageid=', ...duids.map((d) => `URN:tizen:deviceid=${d}`)]

let store: CertificateStore
let cleanup: () => void
beforeEach(() => {
  const tmp = tempDir()
  cleanup = tmp.cleanup
  store = new CertificateStore(openDb(':memory:'), tmp.dir)
})
afterEach(() => cleanup())

describe('CertificateStore', () => {
  it('refuses another author key unless asked, and expired certificates', () => {
    store.save(testCertificates(['ABCDEFGHIJ12']))
    expect(() => store.save(testCertificates(['ABCDEFGHIJ12']))).toThrow(AuthorChangedError)
    expect(store.save({ ...testCertificates(['ABCDEFGHIJ12']), newAuthor: true }).present).toBe(true)
    expect(() => store.save({ ...testCertificates(['ABCDEFGHIJ12'], { days: -1 }), newAuthor: true })).toThrow('expired')
  })

  it('refuses a key that does not belong to its certificate', () => {
    const set = testCertificates(['ABCDEFGHIJ12'])
    expect(() => store.save({ ...set, author: { ...set.author, keyPem: keyPem() } })).toThrow('does not belong')
  })

  it('imports a Tizen Studio profile (.p12), dropping self-signed roots', () => {
    const p12 = (key: string, certs: string[]) =>
      Buffer.from(
        forge.asn1
          .toDer(forge.pkcs12.toPkcs12Asn1(forge.pki.privateKeyFromPem(key), certs.map((c) => forge.pki.certificateFromPem(c)), 'secret', { algorithm: '3des' }))
          .getBytes(),
        'binary',
      )
    const caKey = keyPem()
    const root = issue({ subjectKeyPem: caKey, cn: 'Test CA' })
    const authorKey = keyPem()
    const distributorKey = keyPem()
    const author = issue({ subjectKeyPem: authorKey, cn: 'Ada', issuerKeyPem: caKey })
    const distributor = issue({ subjectKeyPem: distributorKey, cn: 'TizenSDK', uris: distributorUris(['ABCDEFGHIJ12']), issuerKeyPem: caKey })
    const view = store.importP12(p12(authorKey, [author, root]), p12(distributorKey, [distributor, root]), 'secret\n')
    expect(view.duids).toEqual(['ABCDEFGHIJ12'])
    expect(store.identity('author').certs).toHaveLength(1)
    expect(() => store.importP12(p12(authorKey, [author]), p12(distributorKey, [distributor]), 'wrong')).toThrow('password')
  })

  it('reads DUIDs from a distributor certificate', () => {
    const cert = new X509Certificate(issue({ subjectKeyPem: keyPem(), cn: 'TizenSDK', uris: distributorUris(['AAAAAAAAAA', 'BBBBBBBBBB']) }))
    expect(deviceIds(cert)).toEqual(['AAAAAAAAAA', 'BBBBBBBBBB'])
  })
})
