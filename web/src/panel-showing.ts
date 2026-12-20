/*
 * The picture on a panel's screen as the current-image card shows it: the
 * options it is drawn with, the light it is drawn for, where it comes from,
 * and whether it is on the screen yet.
 */
import type { PanelWithStatus, RenderOptions } from './api'
import { layered, valueAt } from './render-options'

export const SHOWN_FROM: Record<PanelWithStatus['status']['showing']['from'], string> = {
  now: 'The now picture, until the next picture entry',
  entry: 'The latest picture entry',
  default: 'No picture yet',
}

/** The options the picture is drawn with: the entry's over the panel's. */
export function showingOptions({ panel, status }: PanelWithStatus): RenderOptions {
  return layered(panel.options, status.showing.options)
}

/** The light at the panel (lux) a picture with these options is drawn for; null: not set, so no dim-room lift. */
export function roomLuxIn(options: RenderOptions): number | null {
  return (valueAt(options, 'lift.roomLux') as number | null | undefined) ?? null
}

/** The panel reports this picture as shown. */
export function onScreen({ status }: PanelWithStatus): boolean {
  return status.state.shown === status.showing.file
}
