<script setup lang="ts">
import { computed, ref } from 'vue'
import { describeOptions, isPortrait, LIFT_GONE, ROTATION_LABELS, SETTABLE_ROTATIONS, type SettableRotation, when } from '../api'
import BatteryCard from '../components/brutalist/BatteryCard.vue'
import Button from '../components/brutalist/Button.vue'
import UploadButton from '../components/brutalist/UploadButton.vue'
import Card from '../components/brutalist/Card.vue'
import Header from '../components/brutalist/Header.vue'
import Hint from '../components/brutalist/Hint.vue'
import Modal from '../components/brutalist/Modal.vue'
import Note from '../components/brutalist/Note.vue'
import PanelScreen from '../components/brutalist/PanelScreen.vue'
import StatusLed from '../components/brutalist/StatusLed.vue'
import PendingBox from '../components/brutalist/PendingBox.vue'
import EntryModal from '../components/brutalist/EntryModal.vue'
import PlaylistModal from '../components/brutalist/PlaylistModal.vue'
import PlaylistsCard from '../components/brutalist/PlaylistsCard.vue'
import ScheduleRow from '../components/brutalist/ScheduleRow.vue'
import Fieldset from '../components/brutalist/form/Fieldset.vue'
import InputField from '../components/brutalist/form/InputField.vue'
import RenderOptionsFieldset from '../components/brutalist/form/RenderOptionsFieldset.vue'
import SelectField from '../components/brutalist/form/SelectField.vue'
import PreviewImage from '../components/PreviewImage.vue'
import { usePageTitle } from '../composables/usePageTitle'
import { usePanelActions } from '../composables/usePanelActions'
import { usePanelDialogs } from '../composables/usePanelDialogs'
import { usePlaylistEditor } from '../composables/usePlaylistEditor'
import { usePlaylists } from '../composables/usePlaylists'
import { useStatusFavicon } from '../composables/useStatusFavicon'
import { useScheduleEditor } from '../composables/useScheduleEditor'
import { batteryFigures } from '../panel-battery'
import { onScreen, roomLuxIn, screenPictures, SHOWN_FROM, showingOptions } from '../panel-showing'
import { panelStatus } from '../panel-status'
import { TYPE_CHIPS, whenOf } from '../scheduler-entries'
import { showRaw } from '../render-options'

/*
 * A panel's page, in the brutalist design: the current image, the scheduler
 * (edited right in its list), and the battery. Its dialogs are on routes of
 * their own (usePanelDialogs). The logic lives in
 * usePanelActions (what the page does), panel-showing, panel-battery and
 * panel-status (what it shows); here it is only wired to the template.
 */

const props = defineProps<{ id: string }>()
const { data, missing, busy, error, notice, run, wake, editing, form, formLift, edit, save, certsPresent, install } = usePanelActions(() => props.id)
const { playlists } = usePlaylists(() => props.id)
const schedule = useScheduleEditor(() => props.id, data, run, playlists)
const lists = usePlaylistEditor(() => props.id, data, playlists, run)
usePanelDialogs(() => props.id, data, playlists, { editing, form, edit }, schedule, lists)
usePageTitle(() => data.value?.panel.name)

const portrait = computed(() => !!data.value && isPortrait(data.value))
const status = computed(() => (data.value ? panelStatus(data.value) : null))
useStatusFavicon(() => status.value?.kind)
const options = computed(() => (data.value ? showingOptions(data.value) : {}))
/** The picture on the screen, and the one pending for it (a scheduler change's, or one the panel does not have yet). */
const pictures = computed(() => (data.value ? screenPictures(data.value) : null))
const roomLux = computed(() => roomLuxIn(options.value))
const battery = computed(() => data.value?.status.battery ?? null)
const standby = computed({
  get: () => data.value?.status.scheduler.standby ?? 'wifi',
  set: (v: string) => schedule.setStandby(v as 'wifi' | 'deep'),
})
const STANDBY = [
  { value: 'wifi', label: 'Wi-Fi sleep' },
  { value: 'deep', label: 'Deep sleep' },
]
const figures = computed(() => (battery.value && data.value ? batteryFigures(battery.value, data.value.status.state.battery) : null))

/** The screen's rotations: those it can be set to, and one set from elsewhere it cannot (shown, not offered). */
const rotations = computed(() => {
  const now = data.value?.panel.rotation
  const settable = SETTABLE_ROTATIONS.map((r) => ({ value: String(r), label: ROTATION_LABELS[r] }))
  return now === 90 || now === 180 ? [{ value: String(now), label: ROTATION_LABELS[now], disabled: true }, ...settable] : settable
})
const rotation = computed({
  get: () => (form.rotation !== null ? String(form.rotation) : data.value?.panel.rotation != null ? String(data.value.panel.rotation) : ''),
  set: (v: string) => (form.rotation = Number(v) as SettableRotation),
})
const liftFooters = computed(() => ({
  'lift.roomLux': formLift.value > 0 ? `Dark tones lifted ${formLift.value}` : `No lift (empty, or ${LIFT_GONE} lux and more)`,
}))

/** The hidden file input behind "Upload image". */
const uploadInput = ref<HTMLInputElement | null>(null)

/** The picture picked opens in the entry dialog as a now entry, to set how it is shown before it is sent. */
function upload(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) schedule.add('now', file)
}
</script>

<template>
  <div v-if="error && !editing && !schedule.open.value && !lists.open.value" class="callout callout--bad" role="alert">{{ error }}</div>
  <div v-if="notice" class="callout" role="status">{{ notice }}</div>
  <div v-if="missing" class="callout callout--bad" role="alert">No such panel: it was removed, or the link is wrong.</div>

  <template v-if="data">
    <Header class="page-head" :title="data.panel.name" :subheader="data.panel.host" />

    <div class="detail-grid">
      <div class="detail-main">
        <Card v-if="data.status.showing" class="current">
          <template #header>
            <h2 class="card-title">Current image</h2>
            <Hint :title="roomLux === null ? 'The light at the panel is not set: no dim-room lift' : 'The light at the panel the picture is drawn for'">
              {{ roomLux === null ? 'lux not set' : `${roomLux} lux` }}
            </Hint>
            <span class="spacer" />
            <Button
              size="sm"
              icon="bolt"
              title="Wake"
              :aria-label="data.panel.mac ? 'Wake' : 'Wake: the MAC is read at install'"
              :disabled="busy || !data.panel.mac"
              @click="wake"
            />
            <Button size="sm" icon="gear" title="Edit panel" aria-label="Edit panel" :disabled="busy" @click="edit" />
          </template>

          <PanelScreen v-if="pictures" class="current__screen" :portrait="portrait">
            <PreviewImage :key="props.id" :panel-id="props.id" :image="pictures.current.fileId" :options="pictures.current.options" :width="portrait ? 576 : 1024" />
            <template v-if="pictures.pending" #overlay>
              <PendingBox :portrait="portrait" :bare="pictures.bare" :title="`${pictures.pending.title || 'The new picture'}: shown from the panel's next wake`">
                <PreviewImage
                  v-if="!pictures.bare"
                  :key="`${props.id}-pending`"
                  :panel-id="props.id"
                  :image="pictures.pending.fileId"
                  :options="pictures.pending.options"
                  :width="portrait ? 160 : 320"
                />
              </PendingBox>
            </template>
          </PanelScreen>

          <div v-if="status" class="current__status">
            <StatusLed :kind="status.kind" /> {{ status.detail }}
            <span class="current__seen">Last seen {{ when(data.status.state.seenAt) }}</span>
          </div>

          <div class="current__info">
            <div>
              <div class="k">Picture</div>
              <div class="v">
                {{ data.status.showing.image.title || 'Picture' }}
              </div>
            </div>
            <div>
              <div class="k">On the screen</div>
              <div class="v">{{ onScreen(data) ? 'Yes' : 'Not yet' }}</div>
            </div>
            <div>
              <div class="k">From</div>
              <div class="v">{{ SHOWN_FROM[data.status.showing.from] }}</div>
            </div>
            <div>
              <div class="k">Layout</div>
              <div class="v">{{ describeOptions(data.status.showing.options) }}</div>
            </div>
          </div>

          <div class="current__actions">
            <UploadButton :installed="!!data.status.state.installedAt" :disabled="busy" @upload="uploadInput?.click()" @install="install" />
            <label class="toggle" title="Graded for the panel's inks, with the room's lift: as the panel gets it, for checking">
              <input v-model="showRaw" type="checkbox" /> Show raw
            </label>
            <input ref="uploadInput" class="sr-only" type="file" accept="image/png,image/jpeg" tabindex="-1" aria-hidden="true" @change="upload" />
          </div>
          <Note v-if="roomLux === null" class="current__lux">
            No room brightness is set, so in a dim room the dark parts of a picture can look like one flat black. Measure the light where the panel hangs with a
            phone's light meter app and enter it under Edit panel. "Show raw" shows the result in the preview.
          </Note>
        </Card>

        <Card flush class="scheduled">
          <template #header>
            <h2 class="card-title">Schedule</h2>
          </template>

          <div class="scheduled__strip">
            <SelectField
              v-model="standby"
              label="Sleep"
              :options="STANDBY"
              :disabled="busy"
              footer="Wi-Fi sleep: a new picture or scheduler wakes it at once. Deep sleep: least battery, changes reach it at its next wake."
            />
          </div>

          <ScheduleRow
            v-for="entry in schedule.rows.value"
            :key="entry.id"
            :time="whenOf(entry).time"
            :time-sub="whenOf(entry).sub"
            :chip="TYPE_CHIPS[entry.type]"
            :next="entry.id === schedule.nextId.value"
            :portrait="portrait"
            :disabled="busy"
            editable
            @edit="schedule.edit(entry)"
            @remove="schedule.remove(entry)"
          >
            <PreviewImage
              v-if="schedule.thumbOf(entry)"
              :key="props.id"
              :panel-id="props.id"
              :image="schedule.thumbOf(entry)!.fileId"
              :options="schedule.thumbOf(entry)!.options"
              :width="portrait ? 76 : 240"
            />
          </ScheduleRow>
          <p v-if="!data.status.scheduler.entries.length" class="scheduled__empty">
            Nothing scheduled: the panel sleeps up to a week, or until its button.
          </p>

          <div class="scheduled__add">
            <Button size="sm" icon="plus" :disabled="busy" @click="schedule.add('image')">Picture</Button>
            <Button size="sm" icon="plus" :disabled="busy" @click="schedule.add('url')">Picture from URL</Button>
            <Button size="sm" icon="plus" :disabled="busy" @click="schedule.add('playlist')">Playlist</Button>
            <Button size="sm" icon="plus" :disabled="busy" @click="schedule.add('wake')">Wake</Button>
            <Button size="sm" icon="plus" :disabled="busy || data.status.scheduler.entries.some((e) => e.type === 'now')" @click="schedule.add('now')">
              Now
            </Button>
          </div>
        </Card>

        <EntryModal
          v-if="schedule.open.value"
          v-model="schedule.open.value.draft"
          :is-new="schedule.open.value.id === null"
          :panel-id="props.id"
          :images="data.status.schedulerImages"
          :url-pictures="data.status.urlPictures"
          :playlists="playlists"
          :panel-options="data.panel.options"
          :portrait="portrait"
          :other-now="schedule.otherNow.value"
          :replaces-now="schedule.replacesNow.value"
          :problem="schedule.problem.value"
          :error="error"
          :busy="busy"
          @save="schedule.save"
          @close="schedule.open.value = null"
        />

        <PlaylistsCard
          v-model:new-name="lists.newName.value"
          :panel-id="props.id"
          :playlists="playlists"
          :url-pictures="data.status.urlPictures"
          :panel-options="data.panel.options"
          :portrait="portrait"
          :busy="busy"
          :shown-by="lists.shownBy"
          @edit="lists.edit"
          @remove="lists.remove"
          @create="lists.create"
          @step="lists.step"
        />

        <PlaylistModal
          v-if="lists.open.value"
          v-model="lists.open.value"
          :panel-id="props.id"
          :url-pictures="data.status.urlPictures"
          :panel-options="data.panel.options"
          :portrait="portrait"
          :problem="lists.problem.value"
          :error="error"
          :busy="busy"
          @save="lists.save"
          @close="lists.open.value = null"
          @add-picture="lists.addPicture"
          @add-url="lists.addUrl"
          @edit-picture="lists.editPicture"
          @move="lists.move"
          @shuffle="lists.shuffle"
          @drop="lists.drop"
          @set-active="lists.setActive"
        />

        <EntryModal
          v-if="lists.open.value && lists.picture.value"
          v-model="lists.picture.value.draft"
          for-playlist
          :is-new="lists.picture.value.index === null"
          :panel-id="props.id"
          :images="[]"
          :url-pictures="data.status.urlPictures"
          :playlists="[]"
          :panel-options="data.panel.options"
          :portrait="portrait"
          :other-now="false"
          :problem="lists.pictureProblem.value"
          error=""
          :busy="false"
          @save="lists.applyPicture"
          @close="lists.picture.value = null"
        />
      </div>

      <BatteryCard v-if="battery && figures" :value="figures.value" :days="figures.days" :rows="figures.rows" :note="figures.note">
        <Note v-if="battery.level !== null">
          Asleep, the panel reads nothing: about {{ battery.level }} % now, from what it did since it read {{ battery.readLevel }} % ({{ when(battery.readAt) }}).
        </Note>
        <Note v-if="battery.check">
          The last {{ battery.check.hours }} h on battery used {{ battery.check.used }} %; the costs learnt make it {{ battery.check.expected }} %.
        </Note>
        <Note v-else>After a day on battery, what it used is checked against the estimate here.</Note>
        <Note>
          Costs learnt from {{ battery.readings }} readings over {{ battery.hoursMeasured }} h on battery, starting from another EM32DX's. Ranges are the likely
          80 %.
        </Note>
      </BatteryCard>
    </div>

    <Modal v-if="editing" title="Edit panel" @close="editing = false">
      <form id="edit-panel-form" class="edit-form" @submit.prevent="save">
        <InputField v-model="form.name" label="Name" required />
        <InputField v-model="form.host" label="Address" required />
        <InputField
          v-model="form.pin"
          label="MDC PIN"
          type="password"
          autocomplete="off"
          :placeholder="data.panel.pinSet ? 'unchanged' : '0000'"
          :footer="data.panel.pinSet ? 'Leave empty to keep the stored one.' : 'For installing the app and setting the screen.'"
        />
        <InputField label="MAC" :value="data.panel.mac ?? 'read at install'" disabled />
        <SelectField
          v-model="rotation"
          label="Screen"
          :options="rotations"
          placeholder="not read yet"
          :disabled="busy || !data.panel.pinSet"
          :footer="data.panel.pinSet ? 'Set over MDC: the panel has to be awake, or have its MAC known to be woken.' : 'Set over MDC: needs the PIN.'"
        />
        <Fieldset legend="App">
          <p class="app-line">
            <template v-if="data.status.state.active">Running build {{ data.status.state.build ?? '?' }}</template>
            <template v-else>Not heard from yet</template>
            <template v-if="data.status.package"> · package {{ data.status.package.version }}</template>
          </p>
          <span>
            <Button icon="upload" :disabled="busy || !certsPresent || !data.panel.pinSet" @click="install">Install &amp; start app</Button>
          </span>
          <Note v-if="certsPresent === false">Generate the signing certificates on the <RouterLink to="/certificates">Certificates</RouterLink> page first.</Note>
          <Note v-else-if="!data.panel.pinSet">Installing goes over MDC: set the PIN and save first.</Note>
          <Note>
            Points the panel's launcher at its app and starts it, with the saved address and PIN. A panel asleep on battery does not answer: wake it with its
            button first.
          </Note>
        </Fieldset>
        <RenderOptionsFieldset v-model="form.options" level="panel" :footers="liftFooters" :disabled="busy" />
        <Note>
          Light at the panel: how bright the room is where the panel hangs, in lux. Hold your phone next to the panel and read it off a light meter app. E-paper
          has no backlight, so in a dim room all its dark tones look like the same black, without any detail. This setting pulls the dark tones apart for more
          contrast, the more the darker the room. Light pictures stay as they are.
        </Note>
        <Note>Fields marked raw only change the picture sent to the panel. Turn on "Show raw" to see them in the previews.</Note>
        <p v-if="error" class="callout callout--bad" role="alert">
          {{ error }}
        </p>
        <p v-else-if="notice" class="callout" role="status">{{ notice }}</p>
      </form>
      <template #footer>
        <Button variant="primary" type="submit" form="edit-panel-form" :disabled="busy">Save</Button>
        <Button @click="editing = false">Cancel</Button>
      </template>
    </Modal>
  </template>
</template>

<style lang="scss" scoped>
@use '../styles/brutalist/_variables' as *;

.page-head {
  margin-bottom: $space-5;
}

// As in the detail mock: the current image wide, the battery beside it.
.detail-main {
  display: grid;
  // minmax(0, …): an implicit auto column would grow to its widest card's content.
  grid-template-columns: minmax(0, 1fr);
  gap: $space-5;
  min-width: 0;
}

.scheduled__strip {
  padding: $space-3 $space-4;
  background: var(--head-bg);
  border-bottom: $border solid var(--ink);
}

.scheduled__add {
  display: flex;
  flex-wrap: wrap;
  gap: $space-2;
  padding: $space-3 $space-4;
  border-top: $border solid var(--line);
}

.scheduled__empty {
  margin: 0;
  padding: $space-4 $space-5;
  font-size: $fs-body;
  font-weight: 700;
  color: var(--muted);
}

.detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: $space-5;
  align-items: start;
}

@media (max-width: 1080px) {
  .detail-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.callout {
  margin: 0 0 $space-4;
  padding: $space-3 $space-4;
  background: var(--card);
  border: $border solid var(--ink);
  font-size: $fs-body;
  font-weight: 700;

  &--bad {
    border-color: #c62828;
    color: #c62828;
  }
}

.card-title, :deep(.card-title) {
  margin: 0;
  font-size: $fs-body;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.current__screen {
  border: $border solid var(--ink);
}

.current__status {
  display: flex;
  align-items: center;
  gap: $space-2;
  margin-top: $space-3;
  font-size: $fs-emphasis;
  font-weight: 800;
}

.current__seen {
  margin-left: auto;
  font-size: $fs-micro;
  font-weight: 800;
  color: var(--muted);
}

.current__info {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: $space-4;
  margin-top: $space-4;

  .k {
    font-size: $fs-micro;
    font-weight: 900;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }

  .v {
    margin-top: 3px;
    font-size: $fs-emphasis;
    font-weight: 900;
  }
}

.current__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $space-3;
  margin-top: $space-4;
  padding-top: $space-4;
  border-top: $border solid var(--ink);
}

// Show raw: a plain checkbox in the brutalist type.
.toggle {
  display: inline-flex;
  align-items: center;
  gap: $space-2;
  margin-left: auto;
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  cursor: pointer;

  input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--ink);
  }
}

// The missing lux reads as a notice, not small print (over Note's muted).
.current .current__lux {
  color: var(--ink);
}

.app-line {
  margin: 0;
  font-size: $fs-body;
  font-weight: 800;
}

.edit-form {
  display: grid;
  gap: $space-4;

  .callout {
    margin: 0;
  }
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
