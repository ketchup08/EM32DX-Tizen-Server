<script setup lang="ts">
import { connected } from './live'
import { providePanels } from './panels'

providePanels()
</script>

<template>
  <nav>
    <RouterLink to="/">Home</RouterLink>
    <RouterLink to="/panels">Panels</RouterLink>
    <RouterLink to="/certificates">Certificates</RouterLink>
    <RouterLink to="/about">About</RouterLink>
    <a href="/docs">API docs</a>
    <span
      class="live"
      :class="connected ? 'live-on' : 'live-off'"
      :title="connected ? 'Connected: updates come in live' : 'Reconnecting…'"
      >{{ connected ? 'live' : 'reconnecting…' }}</span
    >
  </nav>
  <main>
    <RouterView />
  </main>
</template>

<style>
body {
  font-family: system-ui, sans-serif;
  margin: 0;
}
nav {
  display: flex;
  gap: 1rem;
  padding: 1rem;
  border-bottom: 1px solid #ddd;
}
nav a.router-link-active {
  font-weight: bold;
}
nav .live {
  margin-left: auto;
  align-self: center;
  font-size: 0.85em;
}
nav .live::before {
  content: '';
  display: inline-block;
  width: 0.55em;
  height: 0.55em;
  border-radius: 50%;
  margin-right: 0.4em;
  vertical-align: baseline;
}
nav .live-on::before {
  background: #0a0;
}
nav .live-off::before {
  background: #a00;
}
nav a[href='#/'].router-link-active:not(.router-link-exact-active) {
  font-weight: normal;
}
main {
  padding: 1rem;
  max-width: 60rem;
}
.card {
  border: 1px solid #ddd;
  border-radius: 6px;
  padding: 0 1rem 1rem;
  margin: 1rem 0;
}
button {
  margin: 0.25rem 0.5rem 0.25rem 0;
}
button.secondary {
  background: none;
}
button.danger {
  color: #a00;
}
table {
  border-collapse: collapse;
  margin-bottom: 1rem;
}
th,
td {
  text-align: left;
  padding: 0.25rem 1rem 0.25rem 0;
}
.error {
  color: #a00;
}
.warning {
  color: #8a5a00;
}
.notice {
  color: #070;
}
.hint {
  color: #666;
  font-size: 0.9em;
}
</style>
