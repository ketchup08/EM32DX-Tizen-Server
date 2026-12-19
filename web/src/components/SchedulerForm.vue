<script setup lang="ts">
import { reactive, watch } from 'vue'
import type { ImageInfo, Playlist, RenderOptions, SchedulerInput, SchedulerView, UrlPicture } from '../api'
import { type Picture, pictureOf } from '../picture'
import { layered, showRaw } from '../render-options'
import PictureEditor from './PictureEditor.vue'
import PreviewImage from './PreviewImage.vue'
import RenderOptionsForm from './RenderOptionsForm.vue'

/*
 * A panel's scheduler, saved as a whole. Picture and wake entries come at
 * times stored as cron expressions; the form shows the usual ones ("at 07:00
 * on these days") as a time and weekdays and writes them back as cron, and
 * any other one as its cron text. A url entry downloads its picture anew
 * each time it comes. A playlist entry shows the pictures of the playlist it
 * picks (the panel's first when none), a new one when it comes around
 * (while it is current). A now entry (at most one) has
 * no time: its picture shows from the panel's next wake until the next
 * picture entry.
 */
const props = defineProps<{
  panelId: string
  scheduler: SchedulerView
  /** The panel's playlists, oldest first: what a playlist entry picks from. */
  playlists: Playlist[]
  images: ImageInfo[]
  urlPictures: UrlPicture[]
  busy: boolean
  portrait: boolean
  /** The panel's render options (as being edited), under each entry's. */
  panelOptions: RenderOptions
}>()
/** The scheduler, and the new pictures its entries show (by `upload`, their index). */
const emit = defineEmits<{ save: [SchedulerInput, File[]] }>()

type EntryType = SchedulerInput['entries'][number]['type']
interface Row {
  type: EntryType
  cron: string
  /** An image or now entry's picture; how a url entry's is shown. */
  picture: Picture
  /** A url entry's URL. */
  url: string
  /** The playlist a playlist entry picks (its id); null: the panel's first. */
  playlist: number | null
  /** Shown as a time and weekdays (false: as cron text). */
  simple: boolean
  time: string
  days: number[]
}

const DAYS = [
  { n: 1, label: 'Mo' },
  { n: 2, label: 'Tu' },
  { n: 3, label: 'We' },
  { n: 4, label: 'Th' },
  { n: 5, label: 'Fr' },
  { n: 6, label: 'Sa' },
  { n: 0, label: 'Su' },
]
const ALL_DAYS = DAYS.map((d) => d.n)

type Shown = { image?: string | null; url?: string | null; options?: RenderOptions }


/** "M H * * D" with single numbers for M and H: a time on some weekdays. A now entry gets 07:00 should it become a timed one. */
function toRow(entry: Shown & { type: EntryType; cron?: string | null; playlist?: number | null }): Row {
  const cron = entry.cron ?? '0 7 * * *'
  const base = { type: entry.type, cron, picture: pictureOf(entry), url: entry.url ?? '', playlist: entry.playlist ?? null }
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-7](?:,[0-7])*)$/.exec(cron)
  if (!m || Number(m[1]) > 59 || Number(m[2]) > 23) return { ...base, simple: false, time: '07:00', days: ALL_DAYS }
  const days = m[3] === '*' ? ALL_DAYS : [...new Set(m[3]!.split(',').map((d) => Number(d) % 7))]
  return { ...base, simple: true, time: `${m[2]!.padStart(2, '0')}:${m[1]!.padStart(2, '0')}`, days }
}

function cronOf(row: Row): string {
  if (!row.simple) return row.cron.trim()
  const [h, m] = row.time.split(':').map(Number)
  const days = row.days.length === 7 ? '*' : [...row.days].sort().join(',')
  return `${m} ${h} * * ${days}`
}

const fromProps = () => ({ standby: props.scheduler.standby, rows: props.scheduler.entries.map(toRow) })
const form = reactive(fromProps())

// The page reloads every few seconds: only a scheduler that really changed (saved) replaces what is being edited.
watch(
  () => JSON.stringify(props.scheduler),
  () => Object.assign(form, fromProps()),
)

const stored = (fileId: string | null) => !!fileId && props.images.some((i) => i.fileId === fileId)
const hasPicture = (p: Picture) => !!p.file || stored(p.image)
const shows = (row: Row) => row.type === 'image' || row.type === 'now'
/** A picture or now entry needs a picture: a stored one or a new one; a url entry its URL. */
const missing = (row: Row) => (shows(row) && !hasPicture(row.picture)) || (row.type === 'url' && !row.url.trim())
/** The picture last downloaded for a url entry's URL, as it is shown. */
const downloaded = (row: Row) => props.urlPictures.find((p) => p.url === row.url.trim()) ?? null
const thumbWidth = () => (props.portrait ? 72 : 160)
const time = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
/** Another row is the now entry already. */
const otherNow = (row: Row) => form.rows.some((r) => r !== row && r.type === 'now')

function toggle(row: Row, day: number) {
  row.days = row.days.includes(day) ? row.days.filter((d) => d !== day) : [...row.days, day]
}

function advanced(row: Row) {
  row.cron = cronOf(row)
  row.simple = false
}

function save() {
  const files: File[] = []
  const send = (picture: Picture) => {
    const { image, file, options } = picture
    if (!file) return { image, options }
    files.push(file)
    return { upload: files.length - 1, options }
  }
  const entries = form.rows.map((r) => {
    if (r.type === 'now') return { type: r.type, ...send(r.picture) }
    const entry = { type: r.type, cron: cronOf(r) }
    if (r.type === 'url') return { ...entry, url: r.url.trim(), options: r.picture.options }
    if (r.type === 'playlist') return { ...entry, image: null, playlist: r.playlist, options: r.picture.options }
    return r.type === 'image' ? { ...entry, ...send(r.picture) } : { ...entry, image: null }
  })
  emit('save', { standby: form.standby, entries }, files)
}
</script>

<template>
  <form @submit.prevent="save">
    <label>
      Sleep
      <select v-model="form.standby">
        <option value="deep">Deep sleep: Wi-Fi off, least battery; changes reach it at its next wake</option>
        <option value="wifi">Wi-Fi sleep: a new picture or scheduler wakes it at once</option>
      </select>
    </label>
    <label class="raw" title="The thumbnails graded for the panel's inks, with the room's lift: as the panel gets them, for checking">
      <input v-model="showRaw" type="checkbox" /> Show raw
    </label>

    <table class="entries">
      <tr v-for="(row, i) in form.rows" :key="i">
        <td>
          <select v-model="row.type">
            <option value="image">Picture</option>
            <option value="url">Picture from URL</option>
            <option value="playlist">Playlist</option>
            <option value="wake">Wake</option>
            <option value="now" :disabled="otherNow(row)">Now</option>
          </select>
        </td>
        <td v-if="row.type === 'now'" class="when hint">from the next wake until the next picture entry</td>
        <td v-else-if="row.simple" class="when">
          at <input v-model="row.time" type="time" required />
          <span class="days">
            <button
              v-for="d in DAYS"
              :key="d.n"
              type="button"
              :class="row.days.includes(d.n) ? 'day on' : 'day'"
              @click="toggle(row, d.n)"
            >
              {{ d.label }}
            </button>
          </span>
          <a href="#" class="hint" @click.prevent="advanced(row)">cron</a>
        </td>
        <td v-else class="when">
          <input v-model="row.cron" required placeholder="minute hour day month weekday" />
          <span class="hint">cron</span>
        </td>
        <td>
          <PictureEditor v-if="shows(row)" v-model="row.picture" :panel-id="panelId" :images="images" :portrait="portrait" :panel-options="panelOptions" />
          <div v-else-if="row.type === 'url'" class="url">
            <span v-if="downloaded(row)" class="thumb" :style="{ width: `${thumbWidth()}px` }" :class="{ portrait }">
              <PreviewImage
                :panel-id="panelId"
                :image="downloaded(row)!.fileId"
                :options="layered(panelOptions, row.picture.options)"
                :width="thumbWidth() * 2"
                :title="`Last downloaded ${time(downloaded(row)!.fetchedAt)}`"
              />
            </span>
            <input v-model="row.url" type="url" required placeholder="https://… (downloaded anew each time)" />
            <RenderOptionsForm v-model="row.picture.options" level="entry" :below="[panelOptions]" />
          </div>
          <div v-else-if="row.type === 'playlist'" class="url">
            <select v-model="row.playlist" title="The playlist this entry shows">
              <option :value="null">{{ playlists[0] ? `The first (${playlists[0].name})` : 'The first playlist (none yet)' }}</option>
              <option v-for="p in playlists" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
            <span class="hint">Shows the playlist's pictures (a new one when this entry comes around).</span>
            <RenderOptionsForm v-model="row.picture.options" level="entry" :below="[panelOptions]" />
          </div>
        </td>
        <td>
          <button type="button" class="secondary" title="Remove" @click="form.rows.splice(i, 1)">×</button>
        </td>
      </tr>
    </table>
    <p class="hint">
      A picture entry shows its picture from its time on (PNG or JPEG, ideally {{ portrait ? '1440×2560' : '2560×1440' }}); a
      picture from URL entry downloads its picture each time it comes, so it can be a different one every time; a playlist entry
      shows the playlist's pictures, a new one when it comes around (while it is current; edit the playlist above); a
      wake entry only wakes the panel, to take a new scheduler or picture; a now entry shows its picture from the next wake
      until the next picture entry, and then goes. Each picture fills the screen or sits in a passe-partout, as its thumbnail shows. New
      pictures are stored with the scheduler when it is saved.
    </p>
    <p v-if="!form.rows.length" class="hint">Nothing wakes the panel: it sleeps up to a week, or until its button.</p>
    <button type="button" class="secondary" @click="form.rows.push(toRow({ type: 'image', cron: '0 7 * * *' }))">+ Entry</button>
    <button v-if="!form.rows.some((r) => r.type === 'now')" type="button" class="secondary" @click="form.rows.unshift(toRow({ type: 'now' }))">
      + Show a picture now
    </button>
    <button type="submit" :disabled="busy || form.rows.some((r) => (r.type !== 'now' && r.simple && !r.days.length) || missing(r))">Save scheduler</button>
    <span v-if="form.rows.some(missing)" class="hint"> Every picture entry needs a picture, every picture from URL entry its URL.</span>
  </form>
</template>

<style scoped>
label {
  display: block;
  margin: 0.5rem 0;
}
label.raw {
  font-size: 0.9em;
}
.entries td {
  padding: 0.2rem 0.5rem 0.2rem 0;
  vertical-align: middle;
}
.when {
  display: flex;
  gap: 0.4rem;
  align-items: center;
  flex-wrap: wrap;
}
.days {
  display: inline-flex;
  gap: 0.15rem;
}
.day {
  padding: 0.15rem 0.35rem;
  background: #eee;
  color: #333;
  border: 1px solid #ccc;
}
.url {
  display: flex;
  gap: 0.3rem;
  align-items: center;
  flex-wrap: wrap;
}
.url input[type='url'] {
  width: 18rem;
}
.thumb {
  display: inline-block;
  aspect-ratio: 16 / 9;
  background: #f3f3f3;
  border: 1px solid #ddd;
}
.thumb.portrait {
  aspect-ratio: 9 / 16;
}
.day.on {
  background: #333;
  color: #fff;
}
</style>
