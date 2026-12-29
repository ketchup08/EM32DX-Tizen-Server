import { describe, expect, it } from 'vitest'
import appJs from '../../panel-app/app.ts?script'
import { type Answer, PanelPage, type PanelPageOptions } from '../helpers/panel-page.js'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

const at = (hour: number, minute = 0) => new Date(2026, 11, 27, hour, minute).getTime()
const sleepUntil = (picture: string, wakeAt: number, { deep = false, redraw = false } = {}): Answer => ({
  action: 'sleep',
  picture,
  redraw,
  wakeAt,
  alarm: wakeAt,
  standby: !deep,
})
const stay = (picture: string, alarms: number[] = []): Answer => ({ action: 'stay', picture, alarms })

const onBattery = (answer: PanelPageOptions['answer']) => new PanelPage({ answer })
const onCharger = (answer: PanelPageOptions['answer']) => new PanelPage({ answer, charger: true })
const asks = (events: string[]) => events.filter((e) => e.startsWith('ask'))

describe('the script', () => {
  it('is one plain script, in strict mode', () => {
    expect(appJs).toMatch(/^\(function\(\) \{\s*"use strict";/)
    expect(appJs).not.toMatch(/^\s*(import|export)\b/m)
    // Nothing of the server's libraries (a value imported from a file that uses them).
    expect(appJs).not.toMatch(/zod/i)
  })

  it('says at the start what it runs and what the panel is like', () => {
    const panel = onCharger(() => stay('A'))
    expect(panel.hellos).toEqual([
      {
        reason: 'start',
        build: '2.0.0',
        code: 'code-1',
        screen: '2560x1440@1',
        orientation: 'LANDSCAPE',
        battery: 80,
        charging: true,
        shown: '',
        now: at(12),
      },
    ])
  })

  it('does not start twice (the copy in the package after the server’s)', () => {
    const panel = onCharger(() => stay('A'))
    panel.runAgain()
    expect(panel.events).toEqual(['ask start'])
  })
})

describe('on battery', () => {
  it('draws, lets the refresh finish, sets the alarm and sleeps', async () => {
    const panel = onBattery(() => sleepUntil('A', at(18)))
    await panel.untilAsleep()
    expect(panel.events).toEqual(['ask start', 'download A', 'draw A', 'shown A', 'displayed A', 'ask poll', 'sleep', 'goToSleep'])
    expect(panel.picture).toBe('A')
    // The plan's alarm, armed before the draw, and the spare for the change after the next.
    expect(panel.device.alarms).toEqual([at(18), at(18) + DAY])
    expect(panel.device.screenRefresh).toEqual({ hour: 18, minute: 0 })
    expect(panel.device.standby).toBe('ON')
  })

  it('does not sleep while the e-paper may still refresh, however late the picture came', async () => {
    const panel = new PanelPage({ answer: () => sleepUntil('A', at(18)), downloadMs: 4 * MIN })
    await panel.advance(4 * MIN + 85_000)
    expect(panel.events).toEqual(['ask start', 'download A', 'draw A', 'shown A'])
    await panel.untilAsleep()
    expect(panel.events).toContain('displayed A')
  })

  it('asks again instead of sleeping when the next wake is too close', async () => {
    const panel = onBattery(() => sleepUntil('A', at(12, 5)))
    await panel.advance(3 * MIN)
    expect(asks(panel.events)).toContain('ask late')
    expect(panel.events).not.toContain('goToSleep')
  })

  it('goes into deep sleep with a short auto sleep and an alarm that starts the app, and undoes both at the next start', async () => {
    const panel = onBattery(() => sleepUntil('A', at(18), { deep: true }))
    await panel.untilAsleep()
    expect(panel.device).toMatchObject({ standby: 'OFF', autoSleep: 5, alarms: [at(18), at(18) + DAY], launchAlarms: [at(18) + 30_000] })
    expect(panel.reports.find((r) => r.event === 'sleep')!.known).toMatchObject({ launch: { ok: true }, refreshFor: at(18) })
    await panel.boot('alarm')
    expect(panel.device).toMatchObject({ standby: 'ON', autoSleep: 20 })
  })

  it('sets the panel’s clock right before it sets the alarm', async () => {
    const panel = onBattery(() => sleepUntil('A', at(18)))
    panel.device.clockOff = -2 * 365 * 24 * HOUR
    await panel.untilAsleep()
    expect(panel.device).toMatchObject({ clockOff: 0, alarms: [at(18), at(18) + DAY] })
    expect(panel.reported('clock')).toMatchObject([{ ok: true, after_s: 0 }])
  })
})

describe('waking up', () => {
  const asleep = async () => {
    const panel = onBattery(() => sleepUntil('A', at(18)))
    await panel.untilAsleep()
    panel.answer = () => sleepUntil('A', at(23))
    await panel.advance(at(18) - panel.clock.now())
    expect(panel.hellos).toHaveLength(2)
    panel.take()
    return panel
  }

  it('by its alarm: says so, and how long it slept', async () => {
    const panel = await asleep()
    await panel.wake('alarm')
    expect(panel.take()).toEqual(['ask wake'])
    expect(panel.hellos.at(-1)!.gap).toBeGreaterThan(5.9 * 3600)
  })

  it('by the button', async () => {
    const panel = await asleep()
    await panel.wake('button')
    expect(panel.take()).toEqual(['ask resume'])
  })

  it('sets its alarm again after each wake, even for the same time', async () => {
    const panel = await asleep()
    panel.answer = () => sleepUntil('A', at(23))
    await panel.wake('button')
    await panel.untilAsleep()
    await panel.advance(HOUR)
    await panel.wake('button')
    await panel.untilAsleep()
    expect(panel.device.alarms).toEqual([at(23), at(23) + DAY])
  })

  it('asks when the panel stayed up although it was told to sleep', async () => {
    const panel = onBattery(() => sleepUntil('A', at(18)))
    panel.device.staysUp = true
    await panel.advance(8 * MIN)
    expect(asks(panel.events)).toEqual(['ask start', 'ask poll', 'ask up'])
  })
})

describe('the picture', () => {
  const again = async (change: (panel: PanelPage) => void) => {
    const panel = onBattery(() => sleepUntil('A', at(18)))
    await panel.untilAsleep()
    panel.take()
    change(panel)
    await panel.boot('alarm')
    await panel.advance(10_000)
    return panel.take()
  }

  it('is not drawn again when it is on the screen, also after a new start', async () => {
    expect(await again(() => {})).toEqual(['ask start'])
  })

  it('is drawn again when the server says so', async () => {
    expect(await again((p) => (p.answer = () => sleepUntil('A', at(18), { redraw: true })))).toEqual(['ask start', 'download A', 'draw A', 'shown A'])
  })

  it('is drawn again when the screen was turned', async () => {
    expect(await again((p) => (p.device.orientation = 'PORTRAIT'))).toEqual(['ask start', 'download A', 'draw A', 'shown A'])
  })

  it('is drawn again by a new package, whose install drew over it', async () => {
    expect(await again((p) => (p.build = '2.0.1'))).toEqual(['ask start', 'download A', 'draw A', 'shown A'])
  })
})

describe('on the charger', () => {
  it('stays up, asks every 10 s, and reports its download', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(HOUR)
    expect(panel.events).not.toContain('goToSleep')
    expect(asks(panel.events).length).toBeGreaterThan(300)
    expect(panel.events.filter((e) => e === 'download A')).toHaveLength(1)
    expect(panel.reported('progress')).toEqual([{ file_id: 'A', loaded: 500, total: 1000 }])
  })

  it('starts the countdown of the auto sleep again, long before it is over, and leaves the setting alone', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(20 * MIN)
    // Also without the server, when the app waits longest between its questions.
    panel.server = 'silent'
    await panel.advance(HOUR)
    const resets = [at(12), ...panel.device.autoSleepResets, panel.clock.now()]
    expect(Math.max(...resets.slice(1).map((t, i) => t - resets[i]!))).toBeLessThan(2 * MIN)
    expect(resets.length).toBeLessThan(90)
    expect(panel.device.autoSleep).toBe(20)
    expect(panel.reports.filter((r) => r.event === 'auto-sleep')).toHaveLength(1)
  })

  it('starts the countdown again at once at a start and a wake: the panel may be up for a while already', async () => {
    const panel = onCharger(() => stay('A'))
    expect(panel.device.autoSleepResets).toEqual([at(12)])
    panel.device.charger = false
    panel.answer = () => sleepUntil('A', at(18))
    await panel.untilAsleep()
    await panel.advance(HOUR)
    panel.device.charger = true
    panel.device.autoSleepResets = []
    await panel.wake('button')
    expect(panel.device.autoSleepResets).toEqual([panel.clock.now()])
  })

  it('lets the auto sleep run once it is unplugged or told to sleep', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(5 * MIN)
    panel.device.charger = false
    panel.device.autoSleepResets = []
    await panel.advance(5 * MIN)
    expect(panel.device.autoSleepResets).toEqual([])
    panel.device.charger = true
    panel.device.goingDownMs = 2 * MIN
    panel.answer = () => sleepUntil('A', at(18))
    while (!panel.events.includes('goToSleep')) await panel.advance(1_000)
    panel.device.autoSleepResets = []
    await panel.advance(MIN)
    expect(panel.device.autoSleepResets).toEqual([])
  })

  it('says once that the countdown cannot be started again', async () => {
    const panel = onCharger(() => stay('A'))
    panel.device.broken.add('resetAutoSleepTime')
    await panel.advance(HOUR)
    expect(panel.reports.filter((r) => r.event === 'auto-sleep').map((r) => r.data)).toMatchObject([{ reset: { ok: true } }, { reset: { ok: false } }])
    expect(panel.picture).toBe('A')
  })

  it('puts the auto sleep back to 20 minutes when the panel refuses its old value', async () => {
    const panel = onBattery(() => sleepUntil('A', at(18), { deep: true }))
    panel.device.autoSleep = 65
    await panel.untilAsleep()
    expect(panel.device.autoSleep).toBe(5)
    await panel.boot('alarm')
    expect(panel.device.autoSleep).toBe(20)
    expect(panel.reports.filter((r) => r.event === 'auto-sleep')).toHaveLength(1)
    await panel.untilAsleep()
    await panel.boot('alarm')
    expect(panel.device.autoSleep).toBe(20)
  })

  it('keeps spare alarms, each set once, with the spare for the change after the next', async () => {
    const panel = onCharger(() => stay('A', [at(12, 30), at(13)]))
    await panel.advance(10 * MIN)
    expect(panel.device.alarms).toEqual([at(12, 30), at(13), at(12, 30) + DAY])
  })

  it('asks soon after the “next” button', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(2 * MIN)
    panel.answer = () => stay('B')
    panel.take()
    await panel.press()
    await panel.advance(9_000)
    expect(panel.take()).toEqual(expect.arrayContaining(['key', 'ask poll', 'download B', 'shown B']))
  })
})

describe('without the server', () => {
  it('on battery: tries 4 times, then sleeps, longer each time', async () => {
    const panel = onBattery(() => sleepUntil('A', at(18)))
    panel.server = 'unreachable'
    await panel.boot()
    panel.take()
    const naps: number[] = []
    for (let i = 0; i < 3; i++) {
      const from = panel.clock.now()
      await panel.untilAsleep()
      naps.push(Math.round((panel.device.alarms[0]! - from) / MIN))
      await panel.advance(panel.device.alarms[0]! - panel.clock.now())
      await panel.wake('alarm')
    }
    expect(naps).toEqual([15, 30, 60])
    expect(asks(panel.events).filter((e) => e === 'ask start')).toHaveLength(3)
  })

  it('on the charger: stays up and tries again, also when requests time out', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(2 * MIN)
    panel.server = 'silent'
    await panel.advance(30 * MIN)
    expect(panel.events).not.toContain('goToSleep')
    panel.server = 'up'
    panel.answer = () => stay('B')
    await panel.advance(7 * MIN)
    expect(panel.picture).toBe('B')
  })
})

describe('new code on the server', () => {
  it('is loaded at once', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(2 * MIN)
    panel.serverCode = panel.pageCode = 'code-2'
    await panel.advance(HOUR)
    expect(panel.events.filter((e) => e === 'reload')).toHaveLength(1)
    expect(panel.hellos.at(-1)!.code).toBe('code-2')
    // The new page starts white.
    expect(panel.events.filter((e) => e === 'shown A')).toHaveLength(2)
  })

  it('is tried again only every 10 minutes when it does not load', async () => {
    const panel = onCharger(() => stay('A'))
    panel.serverCode = 'code-2'
    await panel.advance(9 * MIN)
    expect(panel.events.filter((e) => e === 'reload')).toHaveLength(1)
    await panel.advance(3 * MIN)
    expect(panel.events.filter((e) => e === 'reload')).toHaveLength(2)
  })
})

describe('a reboot for a new package', () => {
  const rebooting = async (change: (panel: PanelPage) => void = () => {}) => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(2 * MIN)
    change(panel)
    panel.answer = () => ({ action: 'reboot', picture: 'A', version: '2.0.1', tries: 1 })
    await panel.advance(10_500)
    panel.answer = () => stay('A')
    return panel
  }

  it('is not followed by a question or a sleep while the panel goes down', async () => {
    const panel = await rebooting()
    expect(panel.take().slice(-2)).toEqual(['reboot', 'rebootDevice'])
    await panel.press()
    await panel.advance(4 * MIN)
    expect(panel.take()).toEqual(['key'])
  })

  it('that failed: asks again after a minute', async () => {
    const panel = await rebooting((p) => p.device.broken.add('rebootDevice'))
    panel.take()
    await panel.advance(MIN)
    expect(panel.take()).toContain('ask retry')
  })

  it('that did not happen: asks again after 5 minutes', async () => {
    const panel = await rebooting()
    panel.take()
    await panel.advance(HOUR)
    expect(panel.take()).toContain('ask retry')
  })
})

describe('one thing at a time', () => {
  it('drops a picture still downloading when another one is wanted', async () => {
    const panel = new PanelPage({ answer: () => stay('A'), charger: true, downloadMs: 20_000 })
    await panel.advance(10_000)
    panel.answer = () => stay('B')
    await panel.press()
    await panel.advance(MIN)
    expect(panel.events.filter((e) => /^(download|draw)/.test(e))).toEqual(['download A', 'download B', 'draw B'])
  })

  it('goes on with the download when the same picture is wanted again', async () => {
    const panel = new PanelPage({ answer: () => stay('A'), charger: true, downloadMs: 20_000 })
    await panel.advance(10_000)
    await panel.press()
    await panel.advance(11_000)
    expect(panel.events).toEqual(['ask start', 'download A', 'key', 'ask poll', 'draw A', 'shown A'])
    await panel.advance(10_000)
    expect(asks(panel.events)).toHaveLength(3)
  })

  it('never draws while the e-paper refreshes, and then the picture wanted by that time', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(10_000)
    panel.answer = () => stay('B')
    await panel.advance(20_000)
    panel.answer = () => stay('C')
    await panel.advance(4 * MIN)
    expect(panel.events.filter((e) => /^(draw|displayed)/.test(e))).toEqual(['draw A', 'displayed A', 'draw C', 'displayed C'])
  })

  it('stays up for the “next” button pressed as it goes to sleep', async () => {
    const panel = onBattery(() => sleepUntil('A', at(18), { deep: true }))
    panel.reportMs = 5_000
    for (let s = 0; s < 300 && !panel.events.includes('sleep'); s++) await panel.advance(1_000)
    expect(panel.device.standby).toBe('OFF')
    panel.take()
    panel.answer = () => sleepUntil('B', at(18), { deep: true })
    await panel.press()
    await panel.advance(6_000)
    expect(panel.device).toMatchObject({ standby: 'ON', autoSleep: 20 })
    await panel.untilAsleep()
    expect(panel.take()).toEqual(['key', 'ask poll', 'download B', 'draw B', 'shown B', 'displayed B', 'ask poll', 'sleep', 'goToSleep'])
    expect(panel.device).toMatchObject({ standby: 'OFF', alarms: [at(18), at(18) + DAY] })
  })

  it('asks once for several presses, and after a question already on its way', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(2 * MIN)
    panel.answer = () => ({ ...stay('A'), action: 'wait', waitS: 60, why: 'download' })
    await panel.advance(11_000)
    panel.take()
    await panel.press()
    await panel.advance(1_000)
    await panel.press()
    await panel.advance(10_000)
    expect(panel.take()).toEqual(['key', 'key', 'ask poll'])
  })
})

describe('a run', () => {
  it('given up for a newer one leaves that alone when its picture arrives', async () => {
    const panel = new PanelPage({ answer: () => stay('A'), charger: true, downloadMs: 40_000 })
    await panel.advance(10_000)
    panel.server = 'unreachable'
    await panel.press()
    await panel.advance(35_000)
    expect(panel.picture).toBe('A')
    panel.take()
    // Without the server it asks again after a minute, not 10 s after the picture.
    await panel.advance(25_000)
    expect(asks(panel.take())).toEqual([])
    await panel.advance(30_000)
    expect(asks(panel.take())).toContain('ask retry')
  })

  it('given up does not go on with its question after a sleep in the middle of it', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(2 * MIN)
    panel.server = 'silent'
    await panel.advance(20_000)
    panel.asleep = true
    await panel.advance(HOUR)
    panel.server = 'unreachable'
    await panel.wake('button')
    panel.take()
    await panel.advance(12_000)
    expect(new Set(asks(panel.take()))).toEqual(new Set(['ask resume']))
  })

  it('is not given up while its question is on its way', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(2 * MIN)
    panel.server = 'silent'
    await panel.advance(11_000)
    panel.take()
    panel.asleep = true
    await panel.advance(70_000)
    panel.server = 'up'
    await panel.wake('button')
    await panel.advance(6_000)
    // The same question once more, no other one beside it.
    expect(asks(panel.take())).toEqual(['ask poll'])
  })

  it('asks again for a key pressed while a question was on its way', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(2 * MIN)
    panel.answer = () => ({ ...stay('A'), action: 'wait', waitS: 3_600, why: 'download' })
    panel.server = 'silent'
    await panel.advance(11_000)
    await panel.press()
    panel.server = 'up'
    panel.take()
    await panel.advance(30_000)
    expect(asks(panel.take())).toEqual(['ask poll', 'ask poll'])
  })

  it('does not even prepare a sleep for a key pressed just before', async () => {
    const panel = onBattery(() => sleepUntil('A', at(18), { deep: true }))
    await panel.untilAsleep()
    const sleptAfter = panel.reports.find((r) => r.event === 'sleep')!.data.at
    const again = onBattery(() => sleepUntil('A', at(18), { deep: true }))
    await again.advance(new Date(String(sleptAfter)).getTime() - at(12) - 2_000)
    again.take()
    await again.press()
    await again.advance(3_000)
    expect(again.take()).toEqual(['key'])
    // The plan's alarms were armed before the draw; the sleep itself was not
    // prepared.
    expect(again.device).toMatchObject({ standby: 'ON', alarms: [at(18), at(18) + DAY] })
  })

  it('on battery gives up waiting for a change that never comes', async () => {
    const panel = onBattery(() => ({ ...sleepUntil('A', at(18)), action: 'wait', waitS: 15, why: 'download' }) as Answer)
    await panel.untilAsleep(2 * HOUR)
    expect(panel.reported('sleep')[0]).toMatchObject({ why: 'offline: still waiting for a change' })
  })

  it('leaves nothing behind, however long the panel stays up', async () => {
    const panel = onCharger(() => stay('A'))
    // One run: nothing gives it up.
    await panel.advance(7 * HOUR)
    expect(asks(panel.events).length).toBeGreaterThan(2_000)
    expect(panel.abortListeners).toBeLessThanOrEqual(1)
  })
})

describe('goes on', () => {
  it('a minute after anything in the cycle failed', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(2 * MIN)
    panel.sizeBroken = true
    await panel.advance(11_000)
    expect(panel.reported('error')).toEqual([{ message: 'the cycle failed: Error: no size' }])
    panel.sizeBroken = false
    panel.take()
    await panel.advance(MIN)
    expect(asks(panel.take())[0]).toBe('ask retry')
    // By itself, not because the heartbeat found nothing going on.
    expect(panel.reported('error')).toHaveLength(1)
  })

  it('when putting the picture on the page fails', async () => {
    const panel = onCharger(() => stay('A'))
    panel.pageBroken = true
    await panel.advance(MIN)
    expect(panel.reported('error')[0]).toMatchObject({ message: 'image was not drawn: Error: the page is broken' })
    panel.pageBroken = false
    await panel.advance(MIN)
    expect(panel.picture).toBe('A')
  })

  it('and still sleeps on battery then', async () => {
    const panel = onBattery(() => sleepUntil('A', at(18)))
    panel.pageBroken = true
    await panel.untilAsleep()
    expect(panel.device.alarms).toEqual([at(18), at(18) + DAY])
  })

  it('when a request never ends', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(2 * MIN)
    panel.requestsHang = true
    await panel.advance(MIN)
    panel.requestsHang = false
    panel.take()
    await panel.advance(3 * MIN)
    expect(panel.take().slice(0, 3)).toEqual(['error a question never ended', 'ask retry', 'ask poll'])
  })

  it('when a download never ends', async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(2 * MIN)
    panel.answer = () => stay('B')
    panel.downloadMs = 24 * HOUR
    await panel.advance(MIN)
    panel.downloadMs = 5_000
    await panel.advance(7 * MIN)
    expect(panel.events).toContain('error a picture was never drawn')
    expect(panel.picture).toBe('B')
  })

  it('without calling a quiet but working app stuck', async () => {
    for (const panel of [onCharger(() => stay('A')), onBattery(() => sleepUntil('A', at(23))), new PanelPage({ answer: () => sleepUntil('A', at(23)), apis: false })]) {
      await panel.advance(HOUR)
      expect(panel.reported('error')).toEqual([])
    }
  })
})

describe('the probes', () => {
  /** Which probes ran since the last call. */
  const probes = (panel: PanelPage) => [...new Set(panel.reports.splice(0).filter((r) => r.event === 'probe').map((r) => (r.data.part === 'players' ? 'players' : 'panel')))].sort()

  const probed = async () => {
    const panel = onCharger(() => stay('A'))
    await panel.advance(HOUR)
    expect(probes(panel)).toEqual(['panel', 'players'])
    return panel
  }

  it('run once, not again for a new version of the app or its package', async () => {
    const panel = await probed()
    panel.serverCode = panel.pageCode = 'code-2'
    panel.build = '2.0.1'
    await panel.boot()
    await panel.advance(HOUR)
    expect(panel.hellos.at(-1)).toMatchObject({ code: 'code-2', build: '2.0.1' })
    expect(probes(panel)).toEqual([])
  })

  it('run again on a new firmware, but not when it cannot be read', async () => {
    const panel = await probed()
    panel.device.broken.add('getFirmware')
    await panel.boot()
    await panel.advance(HOUR)
    expect(probes(panel)).toEqual([])
    panel.device.broken.clear()
    panel.device.firmware = '1140.0'
    await panel.boot()
    await panel.advance(HOUR)
    expect(probes(panel)).toEqual(['panel', 'players'])
  })

  it('run once in a page whose storage fails', async () => {
    const panel = onCharger(() => stay('A'))
    panel.storage.set = () => {
      throw new Error('QuotaExceededError')
    }
    await panel.advance(HOUR)
    expect(panel.reported('probe').filter((r) => r.part === 'epaper')).toHaveLength(1)
  })

  it('leave the panel’s alarms alone', async () => {
    const panel = await probed()
    expect(panel.device.alarmsSet).toBe(0)
  })

  it('of the panel’s APIs wait for the charger', async () => {
    const panel = onBattery(() => sleepUntil('A', at(23)))
    await panel.advance(HOUR)
    expect(probes(panel)).toEqual(['players'])
  })
})

describe('without the panel’s APIs', () => {
  it('leaves the battery out of the question when it reads as nonsense, and rounds it', () => {
    const asking = (battery: unknown) => {
      const panel = new PanelPage({ answer: () => stay('A'), battery })
      return panel.hellos[0]!.battery
    }
    expect([asking('unknown'), asking(79.6), asking('80')]).toEqual([undefined, 80, 80])
  })

  it('draws all the same', async () => {
    const panel = new PanelPage({ answer: () => stay('A'), apis: false })
    await panel.advance(MIN)
    expect(panel.picture).toBe('A')
    expect(panel.hellos[0]).not.toHaveProperty('battery')
  })

  it('sleeps as well as it can when one of them fails', async () => {
    const panel = onBattery(() => sleepUntil('A', at(18), { deep: true }))
    for (const name of ['setNetworkStandby', 'setAutoSleepTime', 'setScreenRefreshTime', 'getCurrentTime']) panel.device.broken.add(name)
    await panel.untilAsleep()
    expect(panel.device.alarms).toEqual([at(18), at(18) + DAY])
  })
})

describe('the alarms of the plan (the alarm-scheduling port)', () => {
  /** The alarms the app has recorded in its own storage (panel/alarms.ts). */
  const recorded = (panel: PanelPage) => JSON.parse(panel.storage.get('frame.alarms') ?? 'null') ?? []

  it('arms a sleep plan before the draw, with a read-back per alarm and the next-day spare', async () => {
    const panel = onBattery(() => sleepUntil('A', at(18)))
    await panel.advance(110)  // the answer handled, the picture still downloading
    // The wake and the spare for the change after the next were set before the
    // picture was drawn (45ddec): the panel has them should it go down first.
    expect(panel.device.alarms).toEqual([at(18), at(18) + DAY])
    expect(panel.events).toEqual(['ask start', 'download A'])
    // The read-back is recorded per alarm in the app's tracking, and the
    // alarm report carries it.
    expect(recorded(panel)).toEqual([
      { ms: at(18), set_ms: at(18), id: 1, again: false },
      { ms: at(18) + DAY, set_ms: at(18) + DAY, id: 2, again: false },
    ])
    expect(panel.reported('alarm')).toEqual([
      {
        spare: ['18:00', '18:00'],
        // `held` and `id` the report only knows from a re-set: a set the panel
        // kept says so by nothing, and the id lives in the app's tracking.
        readback: [
          { ms: at(18), set_ms: at(18), id: null, again: false, held: false },
          { ms: at(18) + DAY, set_ms: at(18) + DAY, id: null, again: false, held: false },
        ],
      },
    ])
  })

  it('sets an alarm once more when the panel does not know it, and records the second id', async () => {
    const panel = onBattery(() => sleepUntil('A', at(18)))
    panel.device.unknownAlarms.add(1)  // the first id the panel is given, it does not remember (a lost set)
    await panel.advance(110)
    // The alarm was set once more; the second one the panel keeps.
    expect(panel.device.alarms).toEqual([at(18), at(18), at(18) + DAY])
    expect(recorded(panel)[0]).toMatchObject({ ms: at(18), id: 2, again: true, set_ms: at(18) })
    // The read-back report says the second set held.
    expect(panel.reported('alarm')[0]).toMatchObject({
      readback: [
        expect.objectContaining({ ms: at(18), set_ms: at(18), again: true, held: true }),
        expect.objectContaining({ ms: at(18) + DAY, again: false, held: false }),
      ],
    })
  })

  it('parks the panel’s own refresh on a hold, and the plan’s alarms with it', async () => {
    const park = at(12) + 12 * HOUR
    const panel = onCharger(() => ({ action: 'stay', picture: 'A', alarms: [at(13)], parkMs: park }))
    await panel.advance(110)
    // The refresh was moved to the park, not left at 03:00, and the app says so.
    expect(panel.device.screenRefresh).toEqual({ hour: 0, minute: 0 })
    expect(panel.reported('parked')).toEqual([{ until: new Date(park).toString(), refresh: { ok: true, value: null }, tizen: { ok: true } }])  // the park also cancels Tizen's alarms (c9d6101)
    // The plan’s alarms were set, including the spare, and it stayed up.
    expect(panel.device.alarms).toEqual([at(13), at(13) + DAY])
    expect(panel.events).not.toContain('goToSleep')
  })

  it('reads an alarm back on the panel clock and records the page time', async () => {
    const panel = onBattery(() => sleepUntil('A', at(18)))
    panel.device.clockOff = 5 * MIN  // the panel’s clock is five minutes ahead
    panel.device.broken.add('setCurrentTime')  // and it cannot be set right
    await panel.advance(110)
    // The panel was told the time by its own clock (which knows no fractions
    // of a second), and the tracking records the page’s time, not the panel’s.
    expect(panel.device.alarms).toHaveLength(2)
    expect(Math.abs(panel.device.alarms[0]! - (at(18) + 5 * MIN))).toBeLessThanOrEqual(1000)
    expect(Math.abs(panel.device.alarms[1]! - (at(18) + DAY + 5 * MIN))).toBeLessThanOrEqual(1000)
    const [wake, spare] = recorded(panel)
    expect(wake.ms).toBe(at(18))
    expect(Math.abs(wake.set_ms! - at(18))).toBeLessThanOrEqual(1000)
    expect(spare.ms).toBe(at(18) + DAY)
  })

  it('uses the server’s backup_ms for the change after the next when it sends one', async () => {
    // The server’s exact change beats the app’s next-day fallback (which a
    // Tizen server never sends: it has no economy mode).
    const wire: PanelPageOptions['wire'] = () => ({
      action: 'sleep', file_id: 'A', image: '/images/A.jpg', title: 'A', wait_s: 0,
      wake_ms: at(18), wakes_ms: [], park_ms: null, refresh_ms: at(18),
      standby: 'ON', code: 'code-1', redraw: false, backup_ms: at(18) + 2 * HOUR,
    })
    const panel = new PanelPage({ wire })
    await panel.advance(110)
    expect(panel.device.alarms).toEqual([at(18), at(18) + 2 * HOUR])
    expect(panel.device.alarms).not.toContain(at(18) + DAY)
  })
})
