/** One link of the app's navigation (Sidebar, BottomBar): `key` is what `active` names. */
export interface NavItem {
  key: string
  label: string
  /** The shorter label of the mobile bar; `label` when left out. */
  short?: string
  icon: string
  href: string
}
