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

/** A picture as the card draws it: the file, the options over the panel's, its title. */
export interface ScreenPicture {
  fileId: string
  options: RenderOptions
  title?: string
}

/**
 * The picture on the panel's screen, and the one pending for it: what a
 * waiting scheduler change brings, else the picture it should show and does
 * not yet. Where the screen is not known (status.screen), the picture it
 * should show stands for it. `pending` is null when nothing is to change.
 */
export function screenPictures(p: PanelWithStatus): { current: ScreenPicture; pending: ScreenPicture | null } {
  const { panel, status } = p
  const showing: ScreenPicture = { fileId: status.showing.image.fileId, options: showingOptions(p), title: status.showing.image.title }
  const current = status.screen && !onScreen(p) ? { fileId: status.screen.fileId, options: layered(panel.options, status.screen.options) } : showing
  const next = status.pendingShowing
  const pending = next
    ? { fileId: next.image.fileId, options: layered(panel.options, next.options), title: next.image.title }
    : onScreen(p)
      ? null
      : showing
  return { current, pending }
}

/** The same picture drawn the same way. */
export const samePicture = (a: ScreenPicture, b: ScreenPicture) => a.fileId === b.fileId && JSON.stringify(a.options) === JSON.stringify(b.options)
