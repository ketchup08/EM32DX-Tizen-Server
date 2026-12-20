<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  api,
  type Certificates,
  isPortrait,
  type LogEntry,
  LIFT_GONE,
  liftForLux,
  type PanelWithStatus,
  type Playlist,
  describeOptions,
  type RenderOptions,
  ROTATION_LABELS,
  SETTABLE_ROTATIONS,
  type SettableRotation,
  when,
} from '../api'
import PanelForm from '../components/PanelForm.vue'
import PanelActivityCard from '../components/PanelActivityCard.vue'
import PlaylistSection from '../components/PlaylistSection.vue'
import PreviewImage from '../components/PreviewImage.vue'
import RenderOptionsForm from '../components/RenderOptionsForm.vue'
import SchedulerForm from '../components/SchedulerForm.vue'
import { onLiveUpdate } from '../live'
import { usePanels } from '../panels'
import { canonical } from '../../../src/lib/canonical'
import { layered, showRaw, valueAt } from '../render-options'

const props = defineProps<{ id: string }>()
const router = useRouter()
const store = usePanels()

/** The panel with its status: from the store at the root, kept up to date live (panels.ts). */
const data = computed(() => store.panels.value.find((p) => p.panel.id === props.id) ?? null)
const certs = ref<Certificates | null>(null)
const events = ref<LogEntry[]>([])
/** The panel's playlists, oldest first: each with its entries, the next few pictures, and where its rotation is (null until loaded). */
const playlists = ref<Playlist[] | null>(null)
const error = ref('')
const notice = ref('')
const busy = ref(false)
const editing = ref(false)
const form = reactive({ name: '', host: '', pin: '' })
/** The rotation picked to set; null: the panel's own. */
const rotation = ref<SettableRotation | null>(null)
const portrait = computed(() => !!data.value && isPortrait(data.value))
/** The panel's render options being edited: its own until changed, and again once saved. */
const panelOptions = ref<RenderOptions>({})
const savedOptions = computed(() => canonical(data.value?.panel.options ?? {}))
watch(savedOptions, (saved) => (panelOptions.value = JSON.parse(saved) as RenderOptions), { immediate: true })
const optionsChanged = computed(() => canonical(panelOptions.value) !== savedOptions.value)
const liftNow = computed(() => liftForLux((valueAt(panelOptions.value, 'lift.roomLux') as number | null | undefined) ?? null))

/** How long the battery lasts (src/lib/panel-app/battery/model.ts). */
const battery = computed(() => data.value?.status.battery ?? null)
type BatteryLine = NonNullable<PanelWithStatus['status']['battery']>['day']['lines'][number]
const LINE_TITLES: Record<BatteryLine['kind'], string> = {
  standby: 'Asleep, Wi-Fi on',
  deep: 'Asleep, Wi-Fi off',
  changes: 'Picture changes',
  wakes: 'Wakes, no new picture',
  sends: 'Wakes for a changed scheduler',
}
const hourly = (line: BatteryLine) => line.kind === 'standby' || line.kind === 'deep'
const percent = (v: number) => `${v < 1 ? v.toFixed(2) : v.toFixed(1)} %`
/** Measured, partly, or still the assumption: how well the costs behind a line are known. */
function learnt(line: BatteryLine): string {
  const l = battery.value!.costs.learnt
  const v = line.kind === 'standby' ? l.standby : line.kind === 'deep' ? l.deep : line.kind === 'wakes' ? l.wake : Math.min(l.wake, l.change)
  return v >= 0.6 ? 'measured' : v >= 0.2 ? 'partly measured' : 'assumed'
}

function saveOptions() {
  const p = data.value!.panel
  return run(
    () => api.updatePanel(props.id, { name: p.name, host: p.host, options: panelOptions.value }),
    `Render options saved${liftNow.value > 0 ? `: dark tones lifted ${liftNow.value}` : ''}. The panel draws its picture again when it next asks.`,
  )
}

/** The picture on the screen with the panel's options as being edited: the request goes over the saved ones, the entry's over both. */
const showingOptions = computed(() => (data.value?.status.showing ? layered(panelOptions.value, data.value.status.showing.options) : {}))

function turn() {
  const to = rotation.value
  if (to === null) return
  return run(async () => {
    await api.setRotation(props.id, to)
    rotation.value = null
  }, `Screen set to ${ROTATION_LABELS[to].toLowerCase()}: the panel draws its picture again when it next asks.`)
}

/** The panel (into the store) and what only this page shows: certificates, the reports, the playlists. */
async function load() {
  try {
    await Promise.all([store.refresh(props.id), loadOwn()])
  } catch (err) {
    error.value = (err as Error).message
  }
}

async function loadOwn() {
  const [certificates, logEntries, playlistViews] = await Promise.all([api.certificates(), api.events(props.id), api.playlists(props.id)])
  certs.value = certificates
  events.value = logEntries
  playlists.value = playlistViews
}

async function run(what: () => Promise<unknown>, done?: string) {
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    await what()
    if (done) notice.value = done
    await load()
  } catch (err) {
    error.value = (err as Error).message
  } finally {
    busy.value = false
  }
}

function edit() {
  const p = data.value!.panel
  Object.assign(form, { name: p.name, host: p.host, pin: '' })
  editing.value = true
}

function save() {
  return run(async () => {
    await api.updatePanel(props.id, { name: form.name, host: form.host, pin: form.pin === '' ? undefined : form.pin })
    editing.value = false
  }, 'Saved.')
}

/** A picture shown from the next wake until the next picture entry: the scheduler's now entry, added on its own. */
function showNow(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  return run(async () => {
    await api.addEntry(props.id, { type: 'now' }, file)
    input.value = ''
  }, 'Picture set: the panel shows it from its next wake until the next picture entry.')
}

function remove() {
  if (!confirm(`Remove ${data.value!.panel.name}? The app stays on the panel until another source is chosen.`)) return
  return run(async () => {
    await api.deletePanel(props.id)
    store.remove(props.id)
    await router.push('/panels')
  })
}

// The panel itself comes up to date in the store. What happens on it reloads this page's own data
// (several events can come at once: one reload, once they settle); a (re)connection does too, in case
// events went by while it was down. Activity changes touch only the panel's status: nothing to reload here.
let reloadTimer: ReturnType<typeof setTimeout> | undefined
const stopLive = onLiveUpdate((u) => {
  if (u !== 'hello' && (u.panelId !== props.id || u.type === 'activityChanged')) return
  clearTimeout(reloadTimer)
  reloadTimer = setTimeout(() => loadOwn().catch((err: Error) => (error.value = err.message)), 300)
})

onMounted(load)
onUnmounted(() => {
  stopLive()
  clearTimeout(reloadTimer)
})
</script>

<template>
  <p><RouterLink to="/panels">← Panels</RouterLink></p>
  <p v-if="error" class="error">{{ error }}</p>
  <p v-if="notice" class="notice">{{ notice }}</p>

  <template v-if="data">
    <h1>{{ data.panel.name }}</h1>

    <section class="card">
      <h2>Panel</h2>
      <template v-if="!editing">
        <dl>
          <dt>Address</dt>
          <dd>{{ data.panel.host }}</dd>
          <dt>MDC PIN</dt>
          <dd>{{ data.panel.pinSet ? 'set' : 'not set' }}</dd>
          <dt>MAC</dt>
          <dd>{{ data.panel.mac ?? 'read at install' }}</dd>
          <dt>Screen</dt>
          <dd class="row">
            <select
              :value="rotation ?? data.panel.rotation ?? ''"
              :disabled="busy || !data.panel.pinSet"
              @change="rotation = Number(($event.target as HTMLSelectElement).value) as SettableRotation"
            >
              <option v-if="data.panel.rotation === null" value="" disabled>not read yet</option>
              <!-- Set from elsewhere to a rotation the server cannot set: shown, not offered. -->
              <option v-if="data.panel.rotation === 90 || data.panel.rotation === 180" :value="data.panel.rotation" disabled>
                {{ ROTATION_LABELS[data.panel.rotation] }}
              </option>
              <option v-for="r in SETTABLE_ROTATIONS" :key="r" :value="r">{{ ROTATION_LABELS[r] }}</option>
            </select>
            <button :disabled="busy || rotation === null || rotation === data.panel.rotation" @click="turn">Set</button>
          </dd>
          <dt>Rendering</dt>
          <dd class="row options">
            <RenderOptionsForm v-model="panelOptions" level="panel" labels :disabled="busy" />
            <button :disabled="busy || !optionsChanged" @click="saveOptions">Save</button>
            <span class="hint">{{ liftNow > 0 ? `dark tones lifted ${liftNow}` : 'no lift' }}</span>
          </dd>
        </dl>
        <p class="hint">
          The app reports the screen's rotation whenever it asks, and turns portrait pictures onto the screen itself. Setting it
          goes over MDC: the panel has to be awake, or have its MAC known to be woken.
        </p>
        <p class="hint">
          Light at the frame: the light where the panel hangs, measured with a lux meter (a phone app will do). In a dim room the
          e-paper shows its darkest steps as one black, so the panel's pictures get their dark tones lifted, the more the dimmer
          the room: by how dark each part of the picture is, so a light picture stays as it is. Empty, or {{ LIFT_GONE }} lux and
          more: no lift. Only the panel's copy: tick "Show raw" to see it in the previews. The picture on the screen below shows
          these options as they are typed, before they are saved; the entries' own options go over them.
        </p>
        <button @click="edit">Edit</button>
        <button class="danger" @click="remove">Remove</button>
      </template>
      <template v-else>
        <PanelForm v-model="form" editing :pin-set="data.panel.pinSet" submit-label="Save" @submit="save" />
        <button class="secondary" @click="editing = false">Cancel</button>
      </template>
    </section>

    <section class="card">
      <h2>App</h2>
      <dl>
        <dt>Package</dt>
        <dd>
          <template v-if="data.status.package">
            {{ data.status.package.version }} ({{ Math.round(data.status.package.size / 1024) }} KB, built {{ when(data.status.package.builtAt) }})
          </template>
          <template v-else>not built yet</template>
          <span v-if="data.status.packageOutdated"> — a new one is built at the next install or wake</span>
        </dd>
        <dt>Launcher URL</dt>
        <dd>
          <code>{{ data.status.appUrl ?? 'set the public URL first' }}</code>
        </dd>
        <dt>Running</dt>
        <dd>
          <template v-if="data.status.state.active">
            build {{ data.status.state.build ?? '?' }}, code {{ data.status.state.code ?? '?' }}
            <span v-if="data.status.state.code && data.status.state.code !== data.status.code">(server has {{ data.status.code }})</span>
          </template>
          <template v-else>not heard from</template>
        </dd>
        <dt>Last seen</dt>
        <dd>{{ when(data.status.state.seenAt) }}</dd>
        <dt>State</dt>
        <dd>
          <template v-if="data.status.state.asleep">
            asleep until {{ when(data.status.state.wakeAt) }}, Wi-Fi {{ data.status.state.standby ? 'on' : 'off' }}
          </template>
          <template v-else-if="data.status.state.active">awake</template>
          <template v-else>—</template>
        </dd>
        <dt>Battery</dt>
        <dd>
          <template v-if="data.status.state.battery !== null">{{ data.status.state.battery }} %</template>
          <template v-else>—</template>
          <template v-if="data.status.state.charging"> on the charger</template>
        </dd>
        <dt>Installed</dt>
        <dd>{{ when(data.status.state.installedAt) }}</dd>
      </dl>
      <p class="row">
        <button :disabled="busy || !data.panel.mac" @click="run(() => api.wake(props.id), 'Waking the panel: magic packets go out until its app asks.')">
          Wake
        </button>
        <span class="hint">
          {{ data.panel.mac ? 'Wake-on-LAN: reaches a panel asleep with its Wi-Fi on, not one in deep sleep.' : 'The MAC is read at install.' }}
        </span>
      </p>
      <button :disabled="busy || !certs?.present" @click="run(() => api.install(props.id), 'The panel was pointed at the app and started it.')">
        Install &amp; start app
      </button>
      <p v-if="!certs?.present" class="hint">Generate the signing certificates on the <RouterLink to="/certificates">Certificates</RouterLink> page first.</p>
      <p class="hint">
        Installing connects over MDC, points the panel’s launcher at this panel’s app and selects the Custom source: the panel downloads,
        installs and starts it. A panel asleep on battery does not answer; wake it with its button first.
      </p>
    </section>

    <section class="card">
      <PanelActivityCard :activity="data.status.activity":state="data.status.state" />
    </section>

    <section v-if="battery" class="card">
      <h2>Battery</h2>
      <p>
        <template v-if="battery.days !== null">
          About <strong>{{ battery.days }} days</strong> left ({{ battery.daysLow }}–{{ battery.daysHigh }})
        </template>
        <template v-else>
          On the charger. A full battery lasts about <strong>{{ battery.fullDays }} days</strong> ({{ battery.fullDaysLow }}–{{ battery.fullDaysHigh }})
        </template>
        at the scheduler set: {{ percent(battery.perDay) }} a day.
      </p>
      <p v-if="battery.level !== null" class="hint">
        Asleep, the panel reads nothing: about {{ battery.level }} % now, by what it did since it read {{ battery.readLevel }} % ({{ when(battery.readAt) }}).
      </p>
      <table class="battery">
        <tr>
          <th></th>
          <th>A day</th>
          <th>Each</th>
          <th>Costs a day</th>
          <th>Cost</th>
        </tr>
        <tr v-for="line in battery.day.lines" :key="line.kind">
          <td>{{ LINE_TITLES[line.kind] }}</td>
          <td>{{ hourly(line) ? `${line.count} h` : `${line.count}×` }}</td>
          <td>{{ percent(line.each) }}{{ hourly(line) ? '/h' : '' }}</td>
          <td>{{ percent(line.cost) }}</td>
          <td class="hint">{{ learnt(line) }}</td>
        </tr>
      </table>
      <p v-if="battery.check">
        The last {{ battery.check.hours }} h on battery used {{ battery.check.used }} %; the costs learnt make it {{ battery.check.expected }} %.
      </p>
      <p v-else class="hint">After a day on battery, what it used is checked against the estimate here.</p>
      <p class="hint">
        What each thing costs is learnt from the panel's readings on battery ({{ battery.readings }} over {{ battery.hoursMeasured }} h so far),
        starting from the costs measured on another EM32DX. The ranges are the likely 80 %; they narrow as readings come in.
      </p>
    </section>

    <section v-if="data.status.showing" class="card">
      <h2>On the screen</h2>
      <p>
        <strong>{{ data.status.showing.image.title || 'Picture' }}</strong>,
        {{ describeOptions(data.status.showing.options) }}
        —
        {{
          { now: 'the now picture, until the next picture entry', entry: 'by the latest picture entry', default: 'no picture yet' }[
            data.status.showing.from
          ]
        }}{{ data.status.state.shown === data.status.showing.file ? '; on the screen.' : '; not on the screen yet.' }}
      </p>
      <span :class="['preview', { portrait }]">
        <PreviewImage :panel-id="props.id" :image="data.status.showing.image.fileId" :options="showingOptions" :width="portrait ? 576 : 1024" />
      </span>
      <label class="row" title="Graded for the panel's inks, with the room's lift: as the panel gets it, for checking">
        <input v-model="showRaw" type="checkbox" /> Show raw
      </label>
      <label class="row">
        Show now
        <input type="file" accept="image/png,image/jpeg" :disabled="busy" @change="showNow" />
      </label>
      <p class="hint">
        As the panel gets it. A picture shown now becomes the scheduler's now entry, shown as its picture asks — fill or in a
        passe-partout (change it in the scheduler below): from the panel's next wake (at once in Wi-Fi sleep) until the next
        picture entry.
      </p>
    </section>

    <PlaylistSection
      :panel-id="props.id"
      :playlists="playlists"
      :images="data.status.schedulerImages"
      :url-pictures="data.status.urlPictures"
      :portrait="portrait"
      :panel-options="panelOptions"
      :busy="busy"
      @create="(name) => run(() => api.createPlaylist(props.id, name), `Playlist ${name} added: add its pictures, then pick it in a playlist entry of the scheduler.`)"
      @save="(playlistId, p, pictures) => run(() => api.setPlaylist(props.id, playlistId, p, pictures), `Playlist ${p.name} saved: the playlist entries in the scheduler that pick it show it, taking its next picture when they come around.`)"
      @remove="(playlistId, name) => run(() => api.removePlaylist(props.id, playlistId), `Playlist ${name} removed: the scheduler entries that showed it show the first playlist now.`)"
    />

    <section class="card">
      <p v-if="data.status.schedulerPending" class="notice">
        Saved while the panel sleeps: it follows the older scheduler until it wakes ({{ when(data.status.state.wakeAt) }}).
      </p>
      <p>Next picture: {{ when(data.status.nextImageAt) }}</p>
      <SchedulerForm
        :panel-id="props.id"
        :scheduler="data.status.scheduler"
        :playlists="playlists ?? []"
        :images="data.status.schedulerImages"
        :url-pictures="data.status.urlPictures"
        :portrait="portrait"
        :panel-options="panelOptions"
        :busy="busy"
        @save="(s, pictures) => run(() => api.setScheduler(props.id, s, pictures), 'Scheduler saved.')"
      />
      <p class="hint">
        On the charger the panel stays awake. On battery it sleeps until its next entry. Times are the server's local time.
      </p>
    </section>

    <section class="card">
      <h2>Reports</h2>
      <table v-if="events.length" class="events">
        <tr v-for="(e, i) in events" :key="i">
          <td>{{ when(e.at) }}</td>
          <td>{{ e.event }}</td>
          <td>
            <code>{{ JSON.stringify(e.data).slice(0, 300) }}</code>
          </td>
        </tr>
      </table>
      <p v-else>Nothing reported yet.</p>
    </section>
  </template>
</template>

<style scoped>
dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 0.25rem 1rem;
}
dt {
  font-weight: 600;
}
dd {
  margin: 0;
}
.preview {
  max-width: 32rem;
  width: 100%;
  aspect-ratio: 16 / 9;
  border: 1px solid #ddd;
  display: block;
  margin-bottom: 0.5rem;
}
.preview.portrait {
  max-width: 18rem;
  aspect-ratio: 9 / 16;
}
.row {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
  align-items: center;
}
.options {
  flex-wrap: wrap;
}
.battery th,
.battery td {
  text-align: left;
  padding-right: 1rem;
}
.events td {
  vertical-align: top;
  padding-right: 0.75rem;
  font-size: 0.9em;
}
</style>
