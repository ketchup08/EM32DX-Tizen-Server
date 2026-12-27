import type { PanelStatusKind } from './panel-status'

/**
 * One frame, in the one card every frame gets: its user-given name, the picture
 * it shows (the actual artwork, not a placeholder), the work's card (the
 * picture's title — the server keeps no author or year), its status/battery/
 * next update, and the Następne control. HomeView and the panel page's header
 * are built from this one model, so the main frame and every further frame are
 * indistinguishable in structure. No field identifies a frame by product or
 * hardware model: the name is the frame's identity, and every call uses it.
 */
export interface FrameCardModel {
  /** The frame's user-given name: its identity, and what every call addresses it by. */
  name: string
  /** The displayed work's picture, as a URL (the actual artwork). */
  image?: string
  imageAlt?: string
  /** The displayed work's title (title only: no author/year exists). */
  title?: string
  /** A picture waiting to be shown by the scheduler, when there is one. */
  pending?: string | null
  /** From panelStatus(): the light, the badge's word, the line under the name. */
  kind: PanelStatusKind
  label: string
  detail: string
  /** Percent for the bar; no bar while unknown. */
  battery?: number | null
  batteryText: string
  nextAt?: string
  nextWhat?: string
  /** The frame's address (not a model), shown beside its name. */
  ip?: string
  /** Where "Open panel" goes; omitted on the frame's own page. */
  href?: string
  /** The upload/install actions; false on the frame's own page (default true). */
  showActions?: boolean
  /** The panel's app was installed; if not, the button installs it instead of uploading. */
  installed?: boolean
  /** The upload or install is under way: the buttons wait. */
  busy?: boolean
  /** The screen stands upright: shown as a tall panel on the wall. */
  portrait?: boolean
  /** Optional caption at the image's foot (e.g. "On screen since 16:05"). */
  since?: string
}