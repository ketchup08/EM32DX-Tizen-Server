<script setup lang="ts">
import { computed, ref } from 'vue'
import IconSprite from '../components/brutalist/IconSprite.vue'
import Button from '../components/brutalist/Button.vue'
import Card from '../components/brutalist/Card.vue'
import Dot from '../components/brutalist/Dot.vue'
import Hint from '../components/brutalist/Hint.vue'
import ImageBox from '../components/brutalist/ImageBox.vue'
import Note from '../components/brutalist/Note.vue'
import PanelCard from '../components/brutalist/PanelCard.vue'
import Bar from '../components/brutalist/Bar.vue'
import Badge from '../components/brutalist/Badge.vue'
import Chip from '../components/brutalist/Chip.vue'
import Modal from '../components/brutalist/Modal.vue'
import Details from '../components/brutalist/Details.vue'
import Fieldset from '../components/brutalist/form/Fieldset.vue'
import InputField from '../components/brutalist/form/InputField.vue'
import NumberField from '../components/brutalist/form/NumberField.vue'
import SelectField from '../components/brutalist/form/SelectField.vue'
import Field from '../components/brutalist/form/Field.vue'
import Header from '../components/brutalist/Header.vue'
import PanelRow from '../components/brutalist/PanelRow.vue'
import ScheduleRow from '../components/brutalist/ScheduleRow.vue'
import Sidebar from '../components/brutalist/Sidebar.vue'
import BottomBar from '../components/brutalist/BottomBar.vue'
import Topbar from '../components/brutalist/Topbar.vue'
import type { NavItem } from '../components/brutalist/nav'
import { useTheme } from '../composables/useTheme'
import BatteryCard from '../components/brutalist/BatteryCard.vue'
import PlaylistCard from '../components/brutalist/PlaylistCard.vue'
import Icon from '../components/brutalist/Icon.vue'

// The app's navigation, as the mocks show it (the real links come with the views).
const navItems: NavItem[] = [
  { key: 'home', label: 'Home', icon: 'home', href: '#' },
  { key: 'certificates', label: 'Certificates', short: 'Cert', icon: 'shield', href: '#' },
  { key: 'api', label: 'API', icon: 'code', href: '#' },
]

// The theme is shared with the Topbar's switcher (useTheme).
const { theme, toggle: toggleTheme } = useTheme()
const themeLabel = computed(() => (theme.value === 'brutal' ? 'Theme: North' : 'Theme: Brutal'))

// Demo state only: the gallery is otherwise presentational.
const editOpen = ref(false)
const entryOpen = ref(false)

/** The editor's entries; the add/remove buttons edit this list. */
const editorRows = ref([
  { time: '—', timeSub: 'from the next wake until the next picture entry', chip: 'Now', thumb: '/assets/harbor-fog.svg', thumbAlt: 'Harbor fog' },
  { time: '06:30', timeSub: 'every day', chip: 'Picture', thumb: '/assets/morning-window.svg', thumbAlt: 'Morning window' },
  { time: '08:00', timeSub: 'weekdays', chip: 'Playlist' },
  { time: '12:00', timeSub: 'weekends', chip: 'Wake' },
])

function addEditorRow(kind: string) {
  if (kind === 'now') {
    editorRows.value.push({ time: '—', timeSub: 'from the next wake until the next picture entry', chip: 'Now' })
  } else if (kind === 'playlist') {
    editorRows.value.push({ time: '08:00', timeSub: 'weekdays', chip: 'Playlist' })
  } else if (kind === 'wake') {
    editorRows.value.push({ time: '12:00', timeSub: 'weekends', chip: 'Wake' })
  } else {
    editorRows.value.push({ time: '07:00', timeSub: 'every day', chip: kind === 'url' ? 'URL' : 'Picture' })
  }
}

const iconNames = [
  'home',
  'shield',
  'code',
  'bolt',
  'pencil',
  'upload',
  'sliders',
  'plus',
  'chevron',
  'image',
  'calendar',
  'battery',
  'playlist',
]

const batteryRows = [
  { label: 'Sleep', perDay: '8h', cost: '—', confidence: 'measured' as const },
  { label: 'Scenes', perDay: '42', cost: '12 kWh', confidence: 'partly' as const },
  { label: 'Unknown', perDay: '—', cost: '—', confidence: 'assumed' as const },
]
</script>

<template>
  <IconSprite />
  <div class="gallery">
    <Header
      title="EM32DX — component gallery"
      subheader="Presentational components only — display, no logic."
    >
      <template #aside>
        <button class="theme-toggle" type="button" @click="toggleTheme">{{ themeLabel }}</button>
      </template>
    </Header>

    <section class="block">
      <h2>Buttons</h2>
      <div class="stage">
        <Button>Default</Button>
        <Button variant="primary">Primary</Button>
        <Button variant="add" icon="plus">Add panel</Button>
        <Button size="sm">Small</Button>
        <Button icon="home">With icon</Button>
        <Button disabled>Disabled</Button>
      </div>
    </section>

    <section class="block">
      <h2>Atoms</h2>
      <div class="stage">
        <Dot />
        <Dot tone="warn" />
        <Dot tone="bad" />
        <Dot :size="8" />
        <ImageBox src="/assets/paper-boats.svg" alt="Paper boats" width="90px" height="60px" />
        <Chip>scheduled</Chip>
        <Chip bg="var(--accent)" ink="var(--accent-ink)">next</Chip>
        <Chip thin dashed>assumed</Chip>
        <Bar :value="62" style="width: 120px" />
        <Hint>dot · chip · bar · hint · note · image</Hint>
        <Note>A note: uploading sets this picture until the next scheduler entry.</Note>
      </div>
    </section>

    <section class="block">
      <h2>Form</h2>
      <Card>
        <template #header>
          <h2 class="card-title">Panel settings</h2>
          <span class="spacer"></span>
          <Hint>form elements</Hint>
        </template>
        <form class="edit-form" @submit.prevent>
          <InputField label="Name" value="Living room" footer="Shown wherever the panel is listed." />
          <InputField label="Address" value="192.168.178.189" />
          <InputField label="MDC PIN" type="password" placeholder="unchanged" footer="Leave empty to keep the stored one." />
          <InputField label="MAC" value="28:07:08:EF:18:C5" disabled footer="Read at install." />
          <SelectField
            label="Screen"
            :options="['Landscape', 'Portrait', 'Landscape, upside down']"
            value="Portrait"
            footer="Set over MDC: the panel has to be awake, or have its MAC known to be woken."
          />
          <Fieldset legend="Rendering">
            <NumberField label="Light at the panel" unit="lux" :value="30" footer="dark tones lifted 1.024" />
            <Details summary="Advanced">
              <div class="edit-form__options">
                <NumberField label="Fill crop" unit="%" :value="80" />
                <NumberField label="Mat window" unit="%" :value="40" />
                <NumberField label="Sharpening" raw :value="0.6" />
              </div>
            </Details>
          </Fieldset>
          <div class="edit-form__actions">
            <Button variant="primary" type="submit">Save</Button>
            <Button>Cancel</Button>
          </div>
        </form>
      </Card>
    </section>

    <section class="block">
      <h2>Card</h2>
      <Card>
        <template #header>
          <h2 class="card-title">Card title</h2>
          <span class="spacer"></span>
          <Hint>header slot</Hint>
        </template>
        <div class="card-body">
          <p class="card-text">Card body content goes here, with slots for header and default.</p>
          <Button variant="primary" size="sm">Action</Button>
        </div>
      </Card>
    </section>

    <section class="block">
      <h2>Headers</h2>
      <div class="stack">
        <Header title="Dashboard" subheader="Overview of your panels and their current state.">
          <template #aside>
            <Button variant="primary" size="sm">Action</Button>
          </template>
        </Header>
        <Header title="Simple header" />
      </div>
    </section>

    <section class="block">
      <h2>Panel rows</h2>
      <div class="stage--dark">
        <PanelRow name="Living room" status="awake" battery="84%" next="06:30" />
        <PanelRow name="Bedroom" status="asleep" battery="62%" />
        <PanelRow name="Kitchen" status="late" battery="48%" active />
      </div>
    </section>

    <section class="block">
      <h2>Sidebar</h2>
      <div class="stage--dark">
        <Sidebar :items="navItems" active="home">
          <template #panels>
            <PanelRow name="Living room" status="awake" battery="72%" next="18:40" />
            <PanelRow name="Kitchen" status="asleep" battery="41%" />
            <PanelRow name="Hallway" status="late" battery="58%" />
          </template>
          <template #footer>
            <a class="sidebar__gh" href="#" aria-label="GitHub"><Icon name="github" :size="18" /></a>
          </template>
        </Sidebar>
      </div>
    </section>

    <section class="block">
      <h2>Sidebar — mobile</h2>
      <div class="phone">
        <BottomBar
          :items="navItems"
          active="home"
          :panels="[
            { name: 'Living room', status: 'awake' },
            { name: 'Kitchen', status: 'asleep' },
          ]"
        />
      </div>
    </section>

    <section class="block">
      <h2>Schedule rows</h2>
      <Card flush>
                <template #header>
                  <h2 class="card-title">Today</h2>
                  <span class="spacer"></span>
                  <Hint>3 events</Hint>
                </template>
                <ScheduleRow
                  time="06:30"
                  time-sub="wake"
                  chip="next"
                  thumb="/assets/harbor-fog.svg"
                  thumb-alt="Morning fog"
                />
                <ScheduleRow
                  time="08:00"
                  time-sub="breakfast"
                  chip="scheduled"
                  thumb="/assets/paper-boats.svg"
                  thumb-alt="Paper boats"
                />
                <ScheduleRow time="12:00" time-sub="lunch" chip="daily" />
              </Card>
    </section>

    <section class="block">
      <h2>Battery prediction</h2>
      <BatteryCard
        :value="62"
        days="≈ 4 days at this usage"
        :rows="batteryRows"
        note="Estimate from the last 7 days; refresh after a full cycle."
      />
    </section>

    <section class="block">
      <h2>Playlist</h2>
      <PlaylistCard
        title="Morning mix"
        meta="8 tracks · 32 min"
        image="/assets/paper-boats.svg"
        image-alt="Paper boats"
        note="Next at wake. Preview plays the first track."
        count="07 / 24"
        :dots="5"
        :active-index="2"
      />
    </section>

    <section class="block">
      <h2>Detail page — current image</h2>
      <Topbar crumb="Home / Living room" live />
      <Card>
        <template #header>
          <h2 class="card-title">Current image</h2>
          <span class="spacer"></span>
          <Button size="sm" icon="bolt" title="Wake" />
          <Button size="sm" icon="gear" title="Edit panel" @click="editOpen = true" />
        </template>
        <div class="detail-body">
          <ImageBox src="/assets/harbor-fog.svg" alt="Current image: Harbor fog" />
          <div class="detail-status">
            <Dot /> Awake · app connected
            <span class="right">Last seen 17:04</span>
          </div>
          <div class="detail-info">
            <div><div class="k">Picture</div><div class="v">Harbor fog</div></div>
            <div><div class="k">State</div><div class="v">Awake · connected</div></div>
            <div><div class="k">Rotation / fit</div><div class="v">0° / cover</div></div>
            <div><div class="k">Battery</div><div class="v">72% · 3.4 days</div></div>
          </div>
          <div class="detail-actions">
            <Button variant="primary">Upload image</Button>
          </div>
          <Note>Uploading sets this picture from the panel's next wake until the next scheduler entry.</Note>
        </div>
      </Card>
    </section>

    <section class="block">
      <h2>Icons</h2>
      <div class="icon-grid">
        <div v-for="name in iconNames" :key="name" class="icon-cell">
          <Icon :name="name" :size="24" />
          <span>{{ name }}</span>
        </div>
      </div>
    </section>

    <section class="block">
      <h2>Full page (components)</h2>
      <div class="page-preview">
        <aside class="page-preview__rail">
          <div class="page-preview__brand"><Icon name="home" :size="16" /> EM32DX</div>
          <PanelRow name="Living room" status="awake" battery="84%" next="06:30" />
          <PanelRow name="Bedroom" status="asleep" battery="62%" />
          <PanelRow name="Kitchen" status="late" battery="48%" active />
        </aside>
        <div class="page-preview__main">
          <div class="page-preview__head">
            <span class="crumb">Dashboard</span>
            <Chip class="live" thin bg="var(--live-bg)" ink="var(--live-ink)"><Dot :size="8" />Live</Chip>
          </div>
          <div class="page-preview__grid">
            <div>
              <Card flush>
                              <template #header>
                                <h2 class="card-title">Schedule</h2>
                                <span class="spacer"></span>
                                <Hint>Today</Hint>
                              </template>
                              <ScheduleRow
                                time="06:30"
                                time-sub="wake"
                                chip="next"
                                thumb="/assets/harbor-fog.svg"
                                thumb-alt="Morning fog"
                              />
                              <ScheduleRow
                                time="08:00"
                                time-sub="breakfast"
                                chip="scheduled"
                                thumb="/assets/paper-boats.svg"
                                thumb-alt="Paper boats"
                              />
                            </Card>
            </div>
            <div class="page-preview__col">
              <BatteryCard
                :value="62"
                days="≈ 4 days"
                :rows="batteryRows"
                note="Estimate from the last 7 days."
              />
              <PlaylistCard
                title="Morning mix"
                meta="8 tracks"
                image="/assets/quiet-sea.svg"
                image-alt="Quiet sea"
                note="Next at wake."
                count="07 / 24"
                :dots="3"
                :active-index="0"
              />
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="block">
      <h2>Home — your panels</h2>
      <div class="home-grid">
        <PanelCard
          name="Living room"
          ip="192.168.1.21"
          status="awake"
          state="Awake · app connected"
          image="/assets/harbor-fog.svg"
          image-alt="Current image: Harbor fog"
          since="On screen since 16:05 · Harbor fog"
          :battery="72"
          battery-text="72% · 3.4 days"
          next-at="18:40"
          next-what="Snow on the pier"
        />
        <PanelCard
          name="Kitchen"
          ip="192.168.1.22"
          status="asleep"
          state="Asleep until 06:30"
          image="/assets/morning-window.svg"
          image-alt="Current image: Morning window"
          since="Wakes 06:30 · last picture Morning window"
          :battery="41"
          battery-text="41% · 1.8 days"
          next-at="07:15"
          next-what="Morning window"
        />
        <PanelCard
          name="Hallway"
          ip="192.168.1.23"
          status="late"
          state="Check-in late · 4 min"
          image="/assets/blue-hour.svg"
          image-alt="Current image: Blue hour"
          since="Last seen 17:01 · retrying"
          :battery="58"
          battery-text="58% · 2.6 days"
          next-at="21:10"
          next-what="Blue hour"
        />
      </div>
    </section>

    <!-- The scheduler editor as its own view: one ruled list per concept
         (entries, then the playlist), full-bleed rows, a joined day strip. -->
    <section class="block">
      <h2>Scheduler editor — its own view</h2>
      <Header title="Scheduler" :subheader="`Living room · ${editorRows.length} ${editorRows.length === 1 ? 'entry' : 'entries'} · next at 06:30`">
        <template #aside>
          <Button>Cancel</Button>
          <Button variant="primary">Save scheduler</Button>
        </template>
      </Header>

      <div class="stack">
        <Card flush>
          <template #header>
            <h2 class="card-title">Entries</h2>
            <span class="spacer"></span>
            <Hint>what shows when</Hint>
          </template>

          <div class="edit-strip">
            <SelectField
              label="Sleep"
              :options="['Deep sleep', 'Wi-Fi sleep']"
              value="Wi-Fi sleep"
              footer="Wi-Fi sleep: a new picture or scheduler wakes it at once. Deep sleep: least battery, changes reach it at its next wake."
            />
          </div>

          <ScheduleRow
            v-for="(row, i) in editorRows"
            :key="i"
            v-bind="row"
            editable
            @edit="entryOpen = true"
            @remove="editorRows.splice(i, 1)"
          />

          <div class="add-row">
            <Button size="sm" icon="plus" @click="addEditorRow('image')">Picture</Button>
            <Button size="sm" icon="plus" @click="addEditorRow('url')">Picture from URL</Button>
            <Button size="sm" icon="plus" @click="addEditorRow('playlist')">Playlist</Button>
            <Button size="sm" icon="plus" @click="addEditorRow('wake')">Wake</Button>
            <Button size="sm" icon="plus" @click="addEditorRow('now')">Now</Button>
          </div>
        </Card>

        <Card flush>
          <template #header>
            <h2 class="card-title">Playlist</h2>
            <span class="spacer"></span>
            <Hint>a new one when its entry comes around</Hint>
          </template>

          <div class="edit-row edit-row--playlist">
            <ImageBox src="/assets/quiet-sea.svg" alt="Quiet sea" width="90px" height="60px" />
            <span class="pl-fields">
              <input class="pl-name" value="Quiet sea" />
              <span class="edit-row__sub">Entry 1 of 3 · taken at a fresh wake</span>
            </span>
            <span class="pl-moves">
              <Button size="sm" title="Move up">↑</Button>
              <Button size="sm" title="Move down">↓</Button>
              <Button size="sm" icon="x" title="Remove" />
            </span>
          </div>

          <div class="edit-row edit-row--playlist">
            <ImageBox src="/assets/paper-boats.svg" alt="Paper boats" width="90px" height="60px" />
            <span class="pl-fields">
              <input class="pl-name" value="Paper boats" />
              <span class="edit-row__sub">Entry 2 of 3 · after Quiet sea</span>
            </span>
            <span class="pl-moves">
              <Button size="sm" title="Move up">↑</Button>
              <Button size="sm" title="Move down">↓</Button>
              <Button size="sm" icon="x" title="Remove" />
            </span>
          </div>

          <div class="edit-row edit-row--playlist">
            <ImageBox src="/assets/long-expose.svg" alt="Long expose" width="90px" height="60px" />
            <span class="pl-fields">
              <input class="pl-name" value="Long expose" />
              <span class="edit-row__sub">Entry 3 of 3 · then it starts over</span>
            </span>
            <span class="pl-moves">
              <Button size="sm" title="Move up">↑</Button>
              <Button size="sm" title="Move down">↓</Button>
              <Button size="sm" icon="x" title="Remove" />
            </span>
          </div>

          <div class="add-row">
            <Button size="sm" icon="plus">Picture</Button>
            <Button size="sm" icon="plus">Picture from URL</Button>
          </div>
        </Card>
      </div>

      <Note>The panel takes playlist pictures one by one as the playlist entry comes around, starting over at the end. New pictures are stored with the scheduler when it is saved.</Note>
    </section>

    <!-- Edit panel modal: opens from the detail card's Edit panel button. -->
    <Modal v-if="editOpen" title="Edit panel" @close="editOpen = false">
      <form id="edit-panel-form" class="edit-form" @submit.prevent="editOpen = false">
        <InputField label="Name" value="Living room" />
        <InputField label="Address" value="192.168.178.189" />
        <InputField label="MDC PIN" type="password" placeholder="unchanged" />
        <InputField label="MAC" value="28:07:08:EF:18:C5" disabled />
        <SelectField
          label="Screen"
          :options="['Landscape', 'Portrait', 'Landscape, upside down']"
          value="Portrait"
        />
        <Fieldset legend="Rendering">
          <NumberField label="Light at the panel" unit="lux" :value="30" footer="dark tones lifted 1.024" />
          <Details summary="Advanced" open>
            <div class="edit-form__options">
              <NumberField label="Fill crop" unit="%" :value="80" />
              <NumberField label="Mat window" unit="%" :value="40" />
              <NumberField label="Sharpening" raw :value="0.6" />
              <NumberField label="Contrast" raw :value="1.05" />
              <NumberField label="Saturation" raw :value="1.05" />
            </div>
          </Details>
        </Fieldset>
        <Note>Leave the PIN empty to keep the stored one. Setting the screen goes over MDC: the panel has to be awake, or have its MAC known to be woken.</Note>
      </form>
      <template #footer>
        <Button variant="primary" type="submit" form="edit-panel-form">Save</Button>
        <Button @click="editOpen = false">Cancel</Button>
      </template>
    </Modal>

    <!-- One entry's edit is modal-scale: opens from a row's pencil button. -->
    <Modal v-if="entryOpen" title="Edit entry" @close="entryOpen = false">
      <form id="entry-form" class="edit-form" @submit.prevent="entryOpen = false">
        <Field label="Picture">
          <span class="edit-row__what">
            <ImageBox src="/assets/morning-window.svg" alt="Morning window" width="120px" height="80px" />
            <span class="edit-row__name">Morning window</span>
          </span>
        </Field>
        <SelectField
          label="Type"
          :options="['Picture', 'Picture from URL', 'Playlist', 'Wake', 'Now']"
          value="Picture"
        />
        <Field label="When">
          <span class="when-edit">
            <input class="time-input" type="time" value="06:30" />
            <span class="day-strip">
              <Chip bg="var(--accent)" ink="var(--accent-ink)">Mo</Chip>
              <Chip bg="var(--accent)" ink="var(--accent-ink)">Tu</Chip>
              <Chip bg="var(--accent)" ink="var(--accent-ink)">We</Chip>
              <Chip bg="var(--accent)" ink="var(--accent-ink)">Th</Chip>
              <Chip bg="var(--accent)" ink="var(--accent-ink)">Fr</Chip>
              <Chip bg="var(--accent)" ink="var(--accent-ink)">Sa</Chip>
              <Chip bg="var(--accent)" ink="var(--accent-ink)">Su</Chip>
            </span>
            <a class="cron-link" href="#">cron</a>
          </span>
        </Field>
        <Details summary="Advanced" open>
          <div class="edit-form__options">
            <NumberField label="Fill crop" unit="%" :value="80" />
            <NumberField label="Mat window" unit="%" :value="40" />
            <NumberField label="Sharpening" raw :value="0.6" />
          </div>
        </Details>
      </form>
      <template #footer>
        <Button variant="primary" type="submit" form="entry-form">Save entry</Button>
        <Button @click="entryOpen = false">Cancel</Button>
      </template>
    </Modal>
  </div>
</template>

<style lang="scss" scoped>
@use '../styles/brutalist/_variables' as *;

.gallery {
  min-height: 100vh;
  background: var(--paper);
  color: var(--ink);
  background-image: radial-gradient(rgb(111 111 111) 1px, transparent 1px);
  background-size: 16px 16px;
  font-family: $font-sans;
  padding: $space-6 $space-4 $space-7;
}

.theme-toggle {
  font: inherit;
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  padding: $space-3 $space-4;
  border: $border solid var(--ink);
  background: var(--accent);
  color: var(--accent-ink);
  cursor: pointer;
  box-shadow: $button-shadow $button-shadow 0 var(--ink);

  &:active {
    transform: translate(3px, 3px);
  }
}

.block {
  max-width: 1180px;
  margin: $space-6 auto 0;
}

.block > h2 {
  margin: 0 0 $space-3;
  font-size: $fs-body;
  font-weight: 900;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--muted);
}

.stack {
  display: flex;
  flex-direction: column;
  gap: $space-4;
}

.spacer {
  flex: 1;
}

.add-row {
  display: flex;
  flex-wrap: wrap;
  gap: $space-2;
  padding: $space-2 $space-4;
}

.edit-strip {
  padding: $space-3 $space-4;
  background: var(--head-bg);
  border-bottom: $border solid var(--ink);
}

.edit-row {
  display: grid;
  grid-template-columns: auto 96px minmax(0, 1fr) auto;
  gap: $space-3;
  align-items: center;
  padding: $space-2 $space-4;
  border-bottom: $border solid var(--line);

  &:last-child {
    border-bottom: 0;
  }
}

.when-edit {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $space-2;
}


.edit-row__what {
  display: flex;
  align-items: center;
  gap: $space-3;
  min-width: 0;
}

.edit-row__name {
  font-size: $fs-emphasis;
  font-weight: 900;
  text-transform: uppercase;
}

.edit-row__sub {
  font-size: $fs-micro;
  font-weight: 700;
  color: var(--muted);
}

.time-input,
.pl-name {
  font: inherit;
  font-size: $fs-body;
  font-weight: 700;
  padding: $space-1 $space-2;
  border: $border-thin solid var(--ink);
  background: var(--card);
  color: var(--ink);
}

.day-strip {
  display: flex;

  .chip + .chip {
    margin-left: -3px;
  }
}

.edit-row--playlist {
  grid-template-columns: auto minmax(0, 1fr) auto;
}

.pl-fields {
  display: grid;
  gap: $space-1;
}

.pl-moves {
  display: flex;
  gap: $space-1;
}

.stage {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: $space-3;
  padding: $space-4;
  background: var(--card);
  border: $border solid var(--ink);
  box-shadow: $button-shadow $button-shadow 0 var(--ink);
}

.stage .note {
  margin: 0;
}

.home-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: $space-4;
  align-items: start;
}

.edit-form {
  display: grid;
  gap: $space-4;
}

.edit-form__options {
  display: flex;
  flex-wrap: wrap;
  gap: $space-3 $space-4;

  > * {
    flex: 1 1 120px;
  }
}

.edit-form__actions {
  display: flex;
  align-items: center;
  gap: $space-3;
}

.stage--dark {
  display: flex;
  flex-direction: column;
  gap: $space-1;
  padding: $space-2;
  background: var(--side-bg);
  border: $border solid var(--ink);
  box-shadow: $shadow $shadow 0 var(--ink);
}

.card-title {
  margin: 0;
  font-size: $fs-body;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  display: inline-flex;
  align-items: center;
  gap: $space-2;
}


.card-body {
  display: flex;
  flex-direction: column;
  gap: $space-4;
}

.card-text {
  margin: 0;
  font-size: $fs-emphasis;
  line-height: 1.5;
}

.icon-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
  gap: $space-3;
  padding: $space-4;
  background: var(--card);
  border: $border solid var(--ink);
  box-shadow: $button-shadow $button-shadow 0 var(--ink);
}

.icon-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: $space-1;
  font-size: $fs-micro;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}

.page-preview {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  background: var(--card);
  border: $border solid var(--ink);
  box-shadow: $shadow $shadow 0 var(--ink);
}

.page-preview__rail {
  display: flex;
  flex-direction: column;
  gap: $space-1;
  padding: $space-3;
  background: var(--side-bg);
  color: var(--side-ink);
}

.page-preview__brand {
  display: inline-flex;
  align-items: center;
  gap: $space-2;
  margin-bottom: $space-2;
  font-size: $fs-body;
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--side-ink);
}

.page-preview__main {
  min-width: 0;
  padding: $space-4;
}

.page-preview__head {
  display: flex;
  align-items: center;
  gap: $space-3;
  margin-bottom: $space-4;
}

.crumb {
  font-size: $fs-emphasis;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.live {
  margin-left: auto;
}

.page-preview__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: $space-4;
  align-items: start;
}

.page-preview__col {
  display: flex;
  flex-direction: column;
  gap: $space-4;
  min-width: 0;
}

// Mirrors the detail-page mockup's "Current image" card: a 16:9 cover-cropped
// preview, status line, info grid and actions. The Gallery is static, so this
// uses a plain <img> (the live PreviewImage needs a backend panel and file id).
.detail-body {
  display: flex;
  flex-direction: column;
}


.detail-status {
  display: flex;
  align-items: center;
  gap: $space-2;
  margin-top: $space-3;
  font-size: $fs-emphasis;
  font-weight: 800;

  .right {
    margin-left: auto;
    font-size: $fs-micro;
    color: var(--muted);
    font-weight: 800;
  }
}

.detail-info {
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

.detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: $space-3;
  margin-top: $space-4;
  padding-top: $space-4;
  border-top: $border solid var(--ink);

  :deep(.btn--primary) {
    margin-right: auto;
  }
}


@media (max-width: 900px) {
  .page-preview {
    grid-template-columns: 1fr;
  }

  .page-preview__rail {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: $space-3;
  }

  .page-preview__brand {
    margin: 0 $space-3 0 0;
  }
}

/* Phone frame for the mobile sidebar mock. */
.phone {
  width: 340px;
  max-width: 100%;
  display: flex;
  flex-direction: column;
  background: #182129;
  border: $border solid var(--ink);
}

.phone__screen {
  flex: 1;
  min-height: 380px;
  padding: $space-4;
  display: grid;
  gap: $space-3;
  align-content: start;
}

.phone__head {
  display: flex;
  align-items: center;
  gap: $space-3;
  min-height: 44px;
  padding: 0 $space-3;
  box-sizing: border-box;
  background: #182129;
  color: #e4e9ec;
  border-bottom: 3px solid rgba(255, 255, 255, 0.14);
}

.phone__head .crumb {
  font-size: 11.5px;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  opacity: 0.75;
}

.phone__head .live {
  margin-left: auto;
}

.phone__body {
  display: grid;
  gap: $space-2;
}
</style>

<style>
body {
  margin: 0;
}
</style>