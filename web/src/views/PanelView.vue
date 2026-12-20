<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { describeOptions, isPortrait, when } from '../api'
import BatteryCard from '../components/brutalist/BatteryCard.vue'
import Button from '../components/brutalist/Button.vue'
import Card from '../components/brutalist/Card.vue'
import Header from '../components/brutalist/Header.vue'
import Hint from '../components/brutalist/Hint.vue'
import Modal from '../components/brutalist/Modal.vue'
import Note from '../components/brutalist/Note.vue'
import PanelScreen from '../components/brutalist/PanelScreen.vue'
import StatusLed from '../components/brutalist/StatusLed.vue'
import InputField from '../components/brutalist/form/InputField.vue'
import PreviewImage from '../components/PreviewImage.vue'
import { usePanelActions } from '../composables/usePanelActions'
import { batteryFigures } from '../panel-battery'
import { onScreen, roomLuxIn, SHOWN_FROM, showingOptions } from '../panel-showing'
import { panelStatus } from '../panel-status'
import { showRaw } from '../render-options'

/*
 * A panel's page, in the brutalist design: the current image and the battery.
 * What is not redone yet (settings, app, playlists, scheduler, reports) is on
 * the old page, OldPanelView.vue (#/panels/:id/old). The logic lives in
 * usePanelActions (what the page does), panel-showing, panel-battery and
 * panel-status (what it shows); here it is only wired to the template.
 */

const props = defineProps<{ id: string }>()
const { data, busy, error, notice, load, wake, showNow, editing, form, edit, save } = usePanelActions(() => props.id)

const portrait = computed(() => !!data.value && isPortrait(data.value))
const status = computed(() => (data.value ? panelStatus(data.value) : null))
const options = computed(() => (data.value ? showingOptions(data.value) : {}))
const roomLux = computed(() => roomLuxIn(options.value))
const battery = computed(() => data.value?.status.battery ?? null)
const figures = computed(() => (battery.value && data.value ? batteryFigures(battery.value, data.value.status.state.battery) : null))

/** The hidden file input behind "Upload image". */
const uploadInput = ref<HTMLInputElement | null>(null)

async function upload(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) await showNow(file)
}

onMounted(load)
</script>

<template>
  <div v-if="error && !editing" class="callout callout--bad" role="alert">{{ error }}</div>
  <div v-if="notice" class="callout" role="status">{{ notice }}</div>

  <template v-if="data">
    <Header class="page-head" :title="data.panel.name" :subheader="data.panel.host" />

    <div class="detail-grid">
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

        <PanelScreen class="current__screen" :portrait="portrait">
          <PreviewImage :panel-id="props.id" :image="data.status.showing.image.fileId" :options="options" :width="portrait ? 576 : 1024" />
        </PanelScreen>

        <div v-if="status" class="current__status">
          <StatusLed :kind="status.kind" /> {{ status.detail }}
          <span class="current__seen">Last seen {{ when(data.status.state.seenAt) }}</span>
        </div>

        <div class="current__info">
          <div>
            <div class="k">Picture</div>
            <div class="v">{{ data.status.showing.image.title || 'Picture' }}</div>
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
          <Button variant="primary" icon="upload" :disabled="busy" @click="uploadInput?.click()">Upload image</Button>
          <label class="toggle" title="Graded for the panel's inks, with the room's lift: as the panel gets it, for checking">
            <input v-model="showRaw" type="checkbox" /> Show raw
          </label>
          <input ref="uploadInput" class="sr-only" type="file" accept="image/png,image/jpeg" tabindex="-1" aria-hidden="true" @change="upload" />
        </div>
        <Note v-if="roomLux === null" class="current__lux">
          The light at the panel is not set, so a dim room's dark tones are not lifted. Measure it where the panel hangs (a phone's lux meter
          app will do) and set it in the panel's rendering options; "Show raw" then shows the lift.
        </Note>
        <Note>
          An upload becomes the scheduler's now entry: shown from the panel's next wake (at once in Wi-Fi sleep) until the next picture
          entry, fill or in a passe-partout as the picture asks.
        </Note>
      </Card>

      <BatteryCard v-if="battery && figures" :value="figures.value" :days="figures.days" :rows="figures.rows" :note="figures.note">
        <Note v-if="battery.level !== null">
          Asleep, the panel reads nothing: about {{ battery.level }} % now, from what it did since it read {{ battery.readLevel }} % ({{ when(battery.readAt) }}).
        </Note>
        <Note v-if="battery.check">
          The last {{ battery.check.hours }} h on battery used {{ battery.check.used }} %; the costs learnt make it {{ battery.check.expected }} %.
        </Note>
        <Note v-else>After a day on battery, what it used is checked against the estimate here.</Note>
        <Note>
          Costs learnt from {{ battery.readings }} readings over {{ battery.hoursMeasured }} h on battery, starting from another EM32DX's. Ranges are
          the likely 80 %.
        </Note>
      </BatteryCard>
    </div>

    <Modal v-if="editing" title="Edit panel" @close="editing = false">
      <form id="edit-panel-form" class="edit-form" @submit.prevent="save">
        <InputField v-model="form.name" label="Name" required footer="Shown wherever the panel is listed." />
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
        <p v-if="error" class="callout callout--bad" role="alert">{{ error }}</p>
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

.card-title {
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
