// Vite (dev server, build and Vitest) imports any file as a string with `?raw`.
declare module '*?raw' {
  const content: string
  export default content
}

// The panel's app, built to one script (panel-app/vite-plugin.ts).
declare module '*?script' {
  const content: string
  export default content
}

// ...and as a base64 data: URL with `?inline`, for binary files.
declare module '*?inline' {
  const content: string
  export default content
}
