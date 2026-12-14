import { linearOf, type Rgb } from './colour.js'

/*
 * The EM32DX's inks (Frame's palette.py). The panel dithers a picture to
 * them itself; pixels already in a pure ink it keeps 1:1 (Frame E5, E14).
 */

export interface Ink {
  name: 'black' | 'white' | 'yellow' | 'red' | 'blue' | 'green'
  /** What goes into the file so the panel's firmware picks that ink. */
  device: Rgb
  /** What it looks like on the panel. */
  perceived: Rgb
}

/**
 * The EM32DX, measured by Frame from a photo of its palette chart under a
 * daylight lamp (E5, firmware S-RSEDWWC-1130.7).
 */
export const EM32DX: readonly Ink[] = [
  { name: 'black', device: [0, 0, 0], perceived: [18, 14, 30] },
  { name: 'white', device: [255, 255, 255], perceived: [190, 190, 190] },
  { name: 'yellow', device: [255, 255, 0], perceived: [199, 172, 0] },
  { name: 'red', device: [255, 0, 0], perceived: [135, 0, 3] },
  { name: 'blue', device: [0, 0, 255], perceived: [25, 91, 174] },
  { name: 'green', device: [0, 255, 0], perceived: [49, 103, 75] },
]

export const inkNamed = (name: Ink['name']): Ink => EM32DX.find((i) => i.name === name)!
/** How an ink looks on the panel, linear. */
export const perceivedLinear = (name: Ink['name']): Rgb => linearOf(inkNamed(name).perceived)
/** The value that selects an ink, linear (0 or 1 a channel, exact in a file). */
export const deviceLinear = (name: Ink['name']): Rgb => linearOf(inkNamed(name).device)
