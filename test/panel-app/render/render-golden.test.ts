import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { RenderOptions } from '../../../src/lib/panel-app/render/index.js'
import { FILL, matIn } from '../../helpers/panel-app.js'
import { renderWith } from '../../helpers/render.js'

/** A picture with colours, edges and dark and light parts, the same every time. */
async function source(width: number, height: number): Promise<Buffer> {
  const data = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 3
      data[p] = (x * 255) / width
      data[p + 1] = (y * 255) / height
      data[p + 2] = (x + y) % 32 < 16 ? 40 : 220
    }
  }
  return sharp(data, { raw: { width, height, channels: 3 } }).png().toBuffer()
}

const mat = matIn

const CASES: { name: string; options: RenderOptions; size: [number, number]; target: 'view' | 'panel'; lux: number | null }[] = [
  { name: 'fill, view', options: FILL, size: [640, 360], target: 'view', lux: null },
  { name: 'fill, panel', options: FILL, size: [640, 360], target: 'panel', lux: null },
  { name: 'fill, panel, dim room', options: FILL, size: [640, 360], target: 'panel', lux: 5 },
  { name: 'white mat, view', options: mat('white'), size: [640, 360], target: 'view', lux: null },
  { name: 'white mat, panel', options: mat('white'), size: [640, 360], target: 'panel', lux: null },
  { name: 'cream mat, panel', options: mat('cream', 10), size: [640, 360], target: 'panel', lux: null },
  { name: 'grey mat, panel, dim room', options: mat('grey', 30), size: [640, 360], target: 'panel', lux: 28 },
  { name: 'black mat, portrait, panel', options: mat('black'), size: [360, 640], target: 'panel', lux: null },
  { name: 'black mat, portrait, view', options: mat('black'), size: [360, 640], target: 'view', lux: null },
]

/** The renders' SHA-256, as the pipeline made them before it got declared options (proposal 14, step 2). */
const BEFORE: Record<string, string> = {
  // The fill entries below changed when fill switched to sharp's entropy crop (fit cover, position entropy).
  'fill, view': 'ce7301ee71b2789ba707a10252599fd5053c0b05c21abd4e8aa0c59e1eaa5d2a',
  'fill, panel': 'aa7e58bac20eb66e5ca0dbf7ca347b62c7d565ad2c103a591f8025ed02c68f28',
  'fill, panel, dim room': 'ddd243d1c7f09d73bf48bb3aab937d28a1b798d773000d820faefe59aa7967a5',
  'white mat, view': 'fd5d3f6da689e39b88324429b335eddcb96d2adca6926cb6409a7eaed74f56aa',
  'white mat, panel': '491fcd6620441bab373fb5f85e330a1a2299ef4032ffa4ae00ef684b9f14cf9b',
  'cream mat, panel': '37cc4e4e7d834a0a3ac4b530293d19d936b247f8f43de71da62dff567485cd95',
  'grey mat, panel, dim room': 'ee2a3f1109bfe3f5417181208738a280f24f8eb9843677b7c38f475ce17c744c',
  'black mat, portrait, panel': 'e546851f1182ef72e1f692acf3521272411c089e9e53a558c56c7d0e7e20ff9f',
  'black mat, portrait, view': '57d19172197945978fc1ab9890cdcf8c62535c8f97df1279038f285942114151',
}

describe('the render pipeline', () => {
  it('renders exactly as before', async () => {
    const picture = await source(300, 200)
    const got: Record<string, string> = {}
    for (const c of CASES) {
      const jpeg = await renderWith(picture, c.options, c.size[0], c.size[1], { target: c.target, roomLux: c.lux })
      got[c.name] = createHash('sha256').update(jpeg).digest('hex')
    }
    expect(got).toEqual(BEFORE)
  })
})
