import sharp from 'sharp'
import type { MatColour, Presentation } from './presentation.js'

/*
 * Lays a picture out on the screen, as Frame does (imaging/layout.py,
 * imaging/mat.py): `fill` covers the screen and cuts off the overflow evenly;
 * `mat` puts all of it in a window cut into a passe-partout, with the window's
 * bevel (shaded on the top and left, lit on the bottom and right: the light
 * comes from the upper left) and the board's thin shadow on the picture.
 *
 * Not ported (yet): Frame's tone mapping to the panel's inks and its
 * dithering (the panel dithers the picture itself), the paper grain of the
 * cream and grey boards, the dotted crease, and the automatic crop of `fill`.
 */

/** The EM32DX's pixel pitch: the passe-partout is set in millimetres. */
export const PIXEL_PITCH_MM = 0.272
/** Bevel width and the shadow on the picture, as a share of the screen's short side. */
export const BEVEL = 0.006
export const SHADOW = 0.006
const JPEG = { quality: 92, chromaSubsampling: '4:4:4' } as const

type Rgb = [number, number, number]

const LINEAR = Float64Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})
const toLinear = (v: number) => LINEAR[v]!
function fromLinear(l: number): number {
  const c = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.max(l, 0) ** (1 / 2.4) - 0.055
  return Math.max(0, Math.min(255, Math.round(c * 255)))
}

const WHITE: Rgb = [1, 1, 1]
const BLACK: Rgb = [0, 0, 0]
/**
 * The boards, linear RGB. Grey is Frame's 42 % of the way from black to white;
 * cream is white with 30 % of the panel's yellow ink, as it looks beside the
 * panel's white (mat.py _cream with Frame's measured EM32DX inks).
 */
export const BOARDS: Record<MatColour, Rgb> = {
  white: WHITE,
  cream: [toLinear(255), toLinear(248), toLinear(218)],
  grey: [0.42, 0.42, 0.42],
  black: BLACK,
}
/** The black board's core, lit and shaded (how far toward white): its own black would hide the cut. */
const BLACK_CORE = { lit: 0.34, shaded: 0.22 }

/** Part of the way from `colour` to `target`, evenly to the eye (cube-root lightness). */
function toward(colour: Rgb, target: Rgb, amount: number): Rgb {
  return colour.map((c, i) => {
    const a = Math.cbrt(c)
    return (a + (Math.cbrt(target[i]!) - a) * amount) ** 3
  }) as Rgb
}

const srgb = (c: Rgb): Rgb => c.map(fromLinear) as Rgb

/** Where the window goes: as large as the margin allows, the picture's shape, centred. */
export function matWindow(
  picture: { width: number; height: number },
  screen: { width: number; height: number },
  marginMm: number,
): { x: number; y: number; w: number; h: number } {
  const pad = Math.min(Math.round(marginMm / PIXEL_PITCH_MM), Math.floor((Math.min(screen.width, screen.height) - 2) / 2))
  const availW = screen.width - 2 * pad
  const availH = screen.height - 2 * pad
  const aspect = picture.width / picture.height
  const [w, h] = availW / availH > aspect ? [Math.max(1, Math.round(availH * aspect)), availH] : [availW, Math.max(1, Math.round(availW / aspect))]
  return { x: Math.floor((screen.width - w) / 2), y: pad + Math.floor((availH - h) / 2), w, h }
}

/**
 * The picture laid out on a screen of `width` x `height`, upright, as a JPEG.
 * The app's page follows the screen's rotation, so it is shown as it is.
 */
export async function renderPicture(source: Uint8Array, presentation: Presentation, width: number, height: number): Promise<Buffer> {
  const encode = (raw: Buffer) => sharp(raw, { raw: { width, height, channels: 3 } }).jpeg(JPEG).toBuffer()
  // Turned upright by its EXIF orientation, on white where it is transparent, resized in linear light.
  const picture = () => sharp(source).rotate().flatten({ background: '#ffffff' }).toColourspace('srgb').gamma()
  if (presentation.presentationType === 'fill') {
    return encode(await picture().resize(width, height, { fit: 'cover', position: 'centre' }).removeAlpha().raw().toBuffer())
  }

  const meta = await sharp(source).metadata()
  const upright = meta.autoOrient ?? { width: meta.width, height: meta.height }
  const win = matWindow({ width: upright.width, height: upright.height }, { width, height }, presentation.presentationConfig.margin)
  const pixels = await picture().resize(win.w, win.h, { fit: 'fill' }).removeAlpha().raw().toBuffer()

  const canvas = Buffer.alloc(width * height * 3)
  const board = BOARDS[presentation.presentationConfig.colour]
  const [r, g, b] = srgb(board)
  for (let i = 0; i < canvas.length; i += 3) {
    canvas[i] = r
    canvas[i + 1] = g
    canvas[i + 2] = b
  }
  for (let row = 0; row < win.h; row++) {
    pixels.copy(canvas, ((win.y + row) * width + win.x) * 3, row * win.w * 3, (row + 1) * win.w * 3)
  }

  paintBevel(canvas, width, height, win, presentation.presentationConfig.colour)
  shadePicture(canvas, width, height, win)
  return encode(canvas)
}

/** The window's bevel, all round it on the board: left and top in shade, right and bottom lit, mitred corners. */
function paintBevel(canvas: Buffer, cw: number, ch: number, win: { x: number; y: number; w: number; h: number }, colour: MatColour): void {
  const bevel = Math.max(3, Math.round(Math.min(cw, ch) * BEVEL))
  const board = BOARDS[colour]
  const [lit, shaded] =
    colour === 'black'
      ? [toward(board, WHITE, BLACK_CORE.lit), toward(board, WHITE, BLACK_CORE.shaded)]
      : [toward(board, WHITE, 0.2), toward(board, BLACK, 0.15)]
  // In Frame's order of the sides: left, top, right, bottom.
  const colours = [srgb(shaded), srgb(shaded), srgb(lit), srgb(lit)]
  const open = [win.x > 0, win.y > 0, win.x + win.w < cw, win.y + win.h < ch]
  const x0 = Math.max(win.x - bevel, 0)
  const y0 = Math.max(win.y - bevel, 0)
  const x1 = Math.min(win.x + win.w + bevel, cw)
  const y1 = Math.min(win.y + win.h + bevel, ch)
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const out = [win.x - xx, win.y - yy, xx - (win.x + win.w - 1), yy - (win.y + win.h - 1)]
      let side = 0
      for (let i = 1; i < 4; i++) if (out[i]! > out[side]!) side = i
      const dist = out[side]!
      if (dist <= 0 || dist > bevel || !open[side]) continue
      const at = (yy * cw + xx) * 3
      const c = colours[side]!
      canvas[at] = c[0]
      canvas[at + 1] = c[1]
      canvas[at + 2] = c[2]
    }
  }
}

/** The board's shadow on the picture, under the window's top and left edges (in linear light). */
function shadePicture(canvas: Buffer, cw: number, ch: number, win: { x: number; y: number; w: number; h: number }): void {
  const shadow = Math.max(3, Math.round(Math.min(cw, ch) * SHADOW))
  const ramp = (i: number) => 0.78 + (0.22 * i) / Math.max(1, shadow - 1)
  const darken = (x: number, y: number, f: number) => {
    const at = (y * cw + x) * 3
    for (let c = 0; c < 3; c++) canvas[at + c] = fromLinear(toLinear(canvas[at + c]!) * f)
  }
  if (win.y > 0) {
    for (let i = 0; i < Math.min(shadow, win.h); i++) for (let x = win.x; x < win.x + win.w; x++) darken(x, win.y + i, ramp(i))
  }
  if (win.x > 0) {
    for (let y = win.y; y < win.y + win.h; y++) for (let i = 0; i < Math.min(shadow, win.w); i++) darken(win.x + i, y, ramp(i))
  }
}
