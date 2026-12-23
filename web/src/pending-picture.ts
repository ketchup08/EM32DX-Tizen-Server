/*
 * A picture on its way to a panel's entry dialog: picked on another page (a
 * panel card's "Upload image", the send page) and handed over through the
 * route, which cannot carry a file. Taking it clears it, so a reload or a
 * later visit to the same route opens an empty dialog.
 */
let pending: File | null = null

export function stashPicture(file: File) {
  pending = file
}

export function takePicture(): File | null {
  const file = pending
  pending = null
  return file
}
