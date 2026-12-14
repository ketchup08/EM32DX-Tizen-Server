import { generateKeyPairSync, X509Certificate } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import forge from 'node-forge'

export function keyPem(): string {
  return generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()
}

let serial = 1

/** A certificate for `publicKeyPem` (or the key's own), issued by `issuerKeyPem` (self-signed when left out). */
export function issue({
  subjectKeyPem,
  publicKey,
  cn,
  uris = [],
  issuerKeyPem,
  days = 365,
}: {
  subjectKeyPem?: string
  publicKey?: forge.pki.PublicKey
  cn: string
  uris?: string[]
  issuerKeyPem?: string
  days?: number
}): string {
  const cert = forge.pki.createCertificate()
  const subjectKey = subjectKeyPem ? forge.pki.privateKeyFromPem(subjectKeyPem) : null
  cert.publicKey = publicKey ?? forge.pki.setRsaPublicKey(subjectKey!.n, subjectKey!.e)
  cert.serialNumber = (serial++).toString(16).padStart(2, '0')
  cert.validity.notBefore = new Date(Date.now() - 60_000)
  cert.validity.notAfter = new Date(Date.now() + days * 86_400_000)
  cert.setSubject([{ name: 'commonName', value: cn }])
  cert.setIssuer([{ name: 'commonName', value: issuerKeyPem ? 'Test CA' : cn }])
  if (uris.length) cert.setExtensions([{ name: 'subjectAltName', altNames: uris.map((value) => ({ type: 6, value })) }])
  const signer = forge.pki.privateKeyFromPem(issuerKeyPem ?? subjectKeyPem!)
  cert.sign(signer, forge.md.sha256.create())
  return forge.pki.certificateToPem(cert)
}

/** A certificate set as CertificateStore.save() takes it. */
export function testCertificates(duids: string[], { authorKey = keyPem(), days = 365 } = {}) {
  const distributorKey = keyPem()
  return {
    author: { keyPem: authorKey, chain: [new X509Certificate(issue({ subjectKeyPem: authorKey, cn: 'Test Author', days }))] },
    distributor: {
      keyPem: distributorKey,
      chain: [
        new X509Certificate(
          issue({ subjectKeyPem: distributorKey, cn: 'TizenSDK', uris: ['URN:tizen:packageid=', ...duids.map((d) => `URN:tizen:deviceid=${d}`)], days }),
        ),
      ],
    },
  }
}

export function tempDir(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'em32dx-test-'))
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}
