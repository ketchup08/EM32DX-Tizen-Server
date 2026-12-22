<script setup lang="ts">
import { computed, ref } from 'vue'
import { ApiError, api, when } from '../api'
import { useStore } from '../store'

// The certificates come from the store at the root, kept up to date live (store.ts).
const store = useStore()
const certs = store.certificates
const ownError = ref('')
const error = computed(() => ownError.value || store.error.value)
const notice = ref('')
const busy = ref(false)
const authorChanged = ref(false)
const p12 = ref<{ author: File | null; distributor: File | null; password: string }>({ author: null, distributor: null, password: '' })

async function upload(newAuthor = false) {
  const { author, distributor, password } = p12.value
  if (!author || !distributor) return
  busy.value = true
  ownError.value = ''
  notice.value = ''
  try {
    await api.uploadP12(author, distributor, password, newAuthor)
    notice.value = 'Certificates stored. Every panel’s app is rebuilt and reinstalled at its next check.'
    authorChanged.value = false
  } catch (err) {
    ownError.value = (err as Error).message
    authorChanged.value = err instanceof ApiError && err.status === 409
  } finally {
    busy.value = false
  }
}

function file(role: 'author' | 'distributor', e: Event) {
  p12.value[role] = (e.target as HTMLInputElement).files?.[0] ?? null
}
</script>

<template>
  <h1>Signing certificates</h1>
  <p>
    The panel only installs an app signed with Samsung certificates: an <em>author</em> certificate, and a <em>distributor</em>
    certificate (privilege level Partner) that lists the DUID of every panel it may run on, up to 50. One set signs the
    app for all panels.
  </p>
  <p v-if="error" class="error">{{ error }}</p>
  <p v-if="notice" class="notice">{{ notice }}</p>

  <section v-if="certs" class="card">
    <h2>Current</h2>
    <template v-if="certs.present">
      <dl>
        <template v-for="c in certs.certificates" :key="c.role">
          <dt>{{ c.role }}</dt>
          <dd>{{ c.subject }}, valid until {{ when(c.expiresAt) }}</dd>
        </template>
        <dt>DUIDs</dt>
        <dd>{{ certs.duids.join(', ') || '—' }}</dd>
      </dl>
    </template>
    <p v-else>None yet.</p>
  </section>

  <section class="card">
    <h2>Make them in Tizen Studio</h2>
    <ol class="steps">
      <li>Install Tizen Studio with the <em>Samsung Certificate Extension</em> (Package Manager → Extension SDK).</li>
      <li>
        Open <strong>Tools → Certificate Manager</strong>, add a profile (<strong>+</strong>), choose <strong>Samsung</strong> and
        device type <strong>TV</strong>.
      </li>
      <li>Create a new author certificate (or reuse your existing one: panels treat an app with a different author as another app).</li>
      <li>
        For the distributor certificate choose privilege level <strong>Partner</strong> and add the DUID of every panel. Read it
        with <code>sdb connect &lt;panel address&gt;</code> and <code>sdb shell 0 getduid</code>, with developer mode on in Samsung's
        E-Paper app (your computer's address as host, then restart the panel).
      </li>
      <li>
        Upload <code>author.p12</code> and <code>distributor.p12</code> from the profile folder (usually
        <code>~/SamsungCertificate/&lt;profile&gt;/</code>) with the profile’s password.
      </li>
    </ol>
  </section>

  <section class="card">
    <h2>Upload</h2>
    <form class="upload" @submit.prevent="upload()">
      <label>author.p12 <input type="file" accept=".p12" required @change="file('author', $event)" /></label>
      <label>distributor.p12 <input type="file" accept=".p12" required @change="file('distributor', $event)" /></label>
      <label>Password <input v-model="p12.password" type="password" autocomplete="off" /></label>
      <button type="submit" :disabled="busy">{{ busy ? 'Uploading…' : 'Upload' }}</button>
    </form>
    <p v-if="authorChanged" class="warning">
      This author certificate has a different key than the stored one: panels take an app with another author for a different app and
      may refuse it. Only continue if the old one is lost.
      <button class="danger" :disabled="busy" @click="upload(true)">Use a new author anyway</button>
    </p>
  </section>
</template>

<style scoped>
/* The old look, until this page is redesigned (once App.vue's global .legacy styles). */
.card {
  border: 1px solid #ddd;
  border-radius: 6px;
  padding: 0 1rem 1rem;
  margin: 1rem 0;
}
button {
  margin: 0.25rem 0.5rem 0.25rem 0;
}
button.danger {
  color: #a00;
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
dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 0.25rem 1rem;
}

dt {
  font-weight: 600;
  text-transform: capitalize;
}

dd {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
}

code {
  max-width: 100%;
  overflow-wrap: anywhere;
}

.steps li {
  margin-bottom: 0.5rem;
}

.upload {
  display: grid;
  gap: 0.75rem;
  max-width: 40rem;
}

/* The upload form's file inputs have an intrinsic width that is wider than a
   phone; let the grid and the inputs shrink instead of widening the page. */
.upload,
.upload > *,
.upload label {
  min-width: 0;
  max-width: 100%;
}

.upload > label {
  width: 100%;
}

.upload input {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
}

label {
  display: grid;
  gap: 0.25rem;
}
</style>
