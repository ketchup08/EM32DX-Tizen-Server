<template>
  <svg width="0" height="0" style="position:absolute" aria-hidden="true">
    <symbol id="icon-home" viewBox="0 0 24 24">
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5.5 9.5V21h13V9.5" />
    </symbol>
    <symbol id="icon-shield" viewBox="0 0 24 24">
      <path d="M12 3l7 3v5.5c0 4.6-3 7.8-7 9.5-4-1.7-7-4.9-7-9.5V6z" />
      <path d="M9 12l2 2 4-4" />
    </symbol>
    <symbol id="icon-code" viewBox="0 0 24 24">
      <path d="M8.5 7 4 12l4.5 5" />
      <path d="M15.5 7 20 12l-4.5 5" />
    </symbol>
    <symbol id="icon-bolt" viewBox="0 0 24 24">
      <path d="M13 2 4.5 14H11l-1 8 8.5-12H12z" />
    </symbol>
    <symbol id="icon-gear" viewBox="0 0 24 24">
      <path
        fill="currentColor"
        stroke="none"
        fill-rule="evenodd"
        d="M19.14,12.94c0.04-0.3,0.06-0.61,0.06-0.94c0-0.32-0.02-0.64-0.07-0.94l2.03-1.58c0.18-0.14,0.23-0.41,0.12-0.61 l-1.92-3.32c-0.12-0.22-0.37-0.29-0.59-0.22l-2.39,0.96c-0.5-0.38-1.03-0.7-1.62-0.94L14.4,2.81c-0.04-0.24-0.24-0.41-0.48-0.41 h-3.84c-0.24,0-0.43,0.17-0.47,0.41L9.25,5.35C8.66,5.59,8.12,5.92,7.63,6.29L5.24,5.33c-0.22-0.08-0.47,0-0.59,0.22L2.74,8.87 C2.62,9.08,2.66,9.34,2.86,9.48l2.03,1.58C4.84,11.36,4.8,11.69,4.8,12s0.02,0.64,0.07,0.94l-2.03,1.58 c-0.18,0.14-0.23,0.41-0.12,0.61l1.92,3.32c0.12,0.22,0.37,0.29,0.59,0.22l2.39-0.96c0.5,0.38,1.03,0.7,1.62,0.94l0.36,2.54 c0.05,0.24,0.24,0.41,0.48,0.41h3.84c0.24,0,0.44-0.17,0.47-0.41l0.36-2.54c0.59-0.24,1.13-0.56,1.62-0.94l2.39,0.96 c0.22,0.08,0.47,0,0.59-0.22l1.92-3.32c0.12-0.22,0.07-0.47-0.12-0.61L19.14,12.94z M12,15.6c-1.98,0-3.6-1.62-3.6-3.6 s1.62-3.6,3.6-3.6s3.6,1.62,3.6,3.6S13.98,15.6,12,15.6z"
      />
    </symbol>
    <symbol id="icon-pencil" viewBox="0 0 24 24">
      <path d="M4 20h4.5L19 9.5l-4.5-4.5L4 15.5z" />
      <path d="M14.5 6.5l4 4" />
    </symbol>
    <symbol id="icon-crop" viewBox="0 0 24 24">
      <path d="M6 2v16h16" />
      <path d="M2 6h16v16" />
    </symbol>
    <symbol id="icon-upload" viewBox="0 0 24 24">
      <path d="M12 15V3" />
      <path d="M7 8l5-5 5 5" />
      <path d="M4 15v6h16v-6" />
    </symbol>
    <symbol id="icon-sliders" viewBox="0 0 24 24">
      <path d="M4 7h16" />
      <path d="M4 12h16" />
      <path d="M4 17h16" />
      <circle cx="10" cy="7" r="2" fill="currentColor" stroke="none" />
      <circle cx="14" cy="12" r="2" fill="currentColor" stroke="none" />
      <circle cx="9" cy="17" r="2" fill="currentColor" stroke="none" />
    </symbol>
    <symbol id="icon-plus" viewBox="0 0 24 24">
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </symbol>
    <symbol id="icon-chevron" viewBox="0 0 24 24">
      <path d="M9 5l7 7-7 7" />
    </symbol>
    <symbol id="icon-x" viewBox="0 0 24 24">
      <path d="M6 6l12 12M18 6 6 18" />
    </symbol>
    <symbol id="icon-image" viewBox="0 0 24 24">
      <rect x="4" y="5" width="16" height="14" />
      <circle cx="9" cy="9" r="2" />
      <path d="M4 17l5-5 4 4 3-3 6 6" />
    </symbol>
    <symbol id="icon-calendar" viewBox="0 0 24 24">
      <rect x="4" y="5" width="16" height="16" />
      <path d="M4 10h16" />
      <path d="M8 3v4" />
      <path d="M16 3v4" />
    </symbol>
    <symbol id="icon-battery" viewBox="0 0 24 24">
      <rect x="3" y="7" width="17" height="10" />
      <path d="M20 10v4" />
      <path d="M6.5 10v4a2.5 2.5 0 0 0 5 0v-4" />
    </symbol>
    <symbol id="icon-playlist" viewBox="0 0 24 24">
      <path d="M4 6h16" />
      <path d="M4 12h16" />
      <path d="M4 18h10" />
    </symbol>
    <symbol id="icon-document" viewBox="0 0 24 24">
      <path d="M6 2h9l5 5v15H6z" />
      <path d="M15 2v5h5" />
    </symbol>
    <symbol id="icon-github" viewBox="0 0 24 24">
      <path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </symbol>
    <symbol id="icon-clock" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 3" />
    </symbol>
  </svg>
</template>