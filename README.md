# EM32DX Tizen Server

A self-hosted server for Samsung's EM32DX e-paper display.

Out of the box, the EM32DX can't wake itself up on a schedule. The only way to change its picture from outside is
to keep it in Wi-Fi sleep, and that drains the battery in about two days. A Tizen app running on the EM32DX can set
its own alarms, though, so that's what this project does: it installs an app that sleeps deeply, wakes when the next
picture is due, fetches it from this server and goes back to sleep.

The server also processes every picture before it goes to the EM32DX. The goal is that pictures always look good on
e-paper with little or no fiddling, so you can set it up once and forget about it. That works best when you enter
how bright the room is where the EM32DX hangs (the "Light at the panel" setting, in lux). With that set, dark tones
are lifted to match the room, and you rarely need to touch anything else.

Everything you can do in the web UI is also available over an API, so the server is easy to integrate into other
systems.

This project is based on the phenomenal work of [Frame](https://github.com/artRybka/Frame) by artRybka.

![A panel's page in the web UI: the current picture, its scheduler and the battery prediction](doku/images/Screenshot-01.png)

## What it can do

- Show your own photos, or a picture from a URL that gets downloaded again each time it's due. Pictures are cropped,
  sharpened and colour-adjusted for the e-paper inks, and the preview in the browser shows what you'll actually get.
- Run a scheduler for each EM32DX: this picture from Monday 8:00, that one in the evening, or "show this next time
  you wake up".
- Rotate through playlists. If something else is scheduled in between, the playlist waits and then carries on where
  it stopped.
- Put a passe-partout around the picture, with a bevel, in a colour you choose or made from the picture itself,
  blurred. There's also a bit of paper grain, and a setting for how bright the room is.
- Add a small caption in a corner of the picture, like the copyright notice on a print.
- Let the EM32DXs sleep as much as possible to save battery, and estimate how many days the battery has left.
- Wake an EM32DX right away over Wake-on-LAN when you change something, if it's in Wi-Fi sleep (handy while it's on
  the charger).
- Turn an EM32DX between landscape and portrait.
- Notice when the app on an EM32DX stops responding, and restart or reinstall it.
- Control everything over a REST API as well, so it's easy to hook into other systems like home automation or your
  own scripts. The API docs are at http://localhost:37291/docs once the server is running.

<!-- TODO screenshot: docs/screenshots/panel.png -->

## How it works

The EM32DX runs Tizen. The server builds a small app for each EM32DX, signs it with your Samsung certificates and
tells the EM32DX over MDC (Samsung's control protocol for displays) to install and start it. After that the app does
the work: when it wakes up it asks the server what to show and when to wake next, draws the picture and sleeps
again.

## Installation

You'll need a machine on the same network as the EM32DXs that stays on. A home server, NAS or Raspberry Pi is fine.

> [!WARNING]
> There is no login or any other access control yet. Anyone who can reach the server can change the pictures, the
> EM32DXs' settings and your certificates over the web UI and the API. Keep it inside your home network and don't
> expose it to the internet. If you need access from outside, put it behind something that handles that for you,
> like a VPN or a reverse proxy with authentication.
>
> The EM32DXs can't log in, though: they fetch their pictures and schedules from `PUBLIC_URL` without any
> credentials. If you put a login in front of the server, leave the EM32DXs a way in without one, for example by
> keeping `PUBLIC_URL` pointed at the server's direct address in your home network.

### With Docker Compose

The image is published to the GitHub Container Registry for amd64 and arm64. Save this as `docker-compose.yml`:

```yaml
services:
  em32dx:
    image: ghcr.io/lolamtisch/em32dx-tizen-server:latest
    container_name: em32dx-tizen-server
    restart: unless-stopped
    ports:
      - "37291:37291"
    environment:
      DATA_DIR: /data
      # The address the EM32DXs use to reach the server: this machine's IP address, not localhost.
      PUBLIC_URL: http://<server-ip>:37291
      # Time zone the schedulers use (UTC when unset).
      # TZ: Europe/Berlin
    volumes:
      - em32dx-data:/data

volumes:
  em32dx-data:
```

Then start it:

```bash
docker compose up -d
```

and open http://localhost:37291.  

To update, run `docker compose pull` and `docker compose up -d` again.

A few things to know:

- Everything the server keeps (database, pictures, app packages and your certificates) is in the `em32dx-data`
  volume. Back it up.
- To use another port, set `PORT` and change both sides of the `ports:` mapping to it.

### With Node

You'll need Node.js 22 or newer.

```bash
git clone https://github.com/lolamtisch/EM32DX-Tizen-Server.git
cd EM32DX-Tizen-Server
npm install
cp example.env .env
npm run build
npm start
```

Then open http://localhost:37291.

In `.env` (or under `environment:` in Docker Compose) you can set:

| Variable     | Default          | |
|--------------|------------------|---|
| `PUBLIC_URL` | (none)           | The address the EM32DXs use to reach the server, e.g. `http://192.168.1.10:37291`. This one is required. It ends up inside the EM32DX's app, so `localhost` won't work. |
| `PORT`       | `37291`          | Port for the web UI, the API and the EM32DX's app. |
| `DATA_DIR`   | `./data`         | Database, pictures, app packages and your certificates. Worth backing up. |
| `TZ`         | system time zone | Time zone the schedulers use, e.g. `Europe/Berlin`. |

## Setting up an EM32DX

This is the annoying part, and there's no way around it: an EM32DX only installs apps that were signed for that exact
device. The certificates are only valid for one year. The Certificates page shows when they expire, and before that
date you need to make new ones and upload them again.

I only did this with the Tizen extension for VS Code, so that's what the steps below use. Tizen Studio probably
works too, but I haven't tried it.

### 1. Connect the EM32DX in VS Code

1. Install [VS Code](https://code.visualstudio.com/) and the
   [Tizen extension](https://marketplace.visualstudio.com/items?itemName=tizen.vscode-tizen-csharp).
2. Turn on developer mode. It's a bit hidden in Samsung's E-Paper app:
   1. Switch the EM32DX's "content source" to custom.
   2. Enter any URL. It doesn't matter which, the server replaces it later anyway.
   3. Now the option to turn on developer mode appears. Turn it on and enter your computer's IP address.
   4. Restart the EM32DX.
3. In the Tizen extension's sidebar, open the "Device Manager" and click "Connect to Remote Device". Add a device
   and enter the EM32DX's IP address.

Do this for each EM32DX, so they're all connected when you create the certificate. You don't need a certificate per
device: one certificate covers all your EM32DXs (up to 50).

### 2. Make the certificates

1. In the Tizen extension, open the "Certificate Manager" and add a new certificate. Give the profile a name.
2. Click "Create Samsung Certificate" and fill in the author details.
3. Under the distributor details, choose privilege level Partner and tick the DUIDs of all your EM32DXs (up to 50).
   Connected EM32DXs show up in the list.
4. Click "Create" and log in with your Samsung developer account when asked.
5. In the details under "Distribution Key file1" you can find the path where the Certificates are saved.
6. Now open the web UI of this project, go to Certificates and upload `author.p12` and `distributor.p12` with the profile's password.

### 3. Add the EM32DX

On the home page, click "Add panel" and fill in a name, the EM32DX's IP address and its PIN from the app. I'd give the EM32DX a fixed address in your router so it doesn't move around.

### 4. Install the app

Open the EM32DX's page, click the gear button on the current image to open "Edit panel", and click "Install & start
app" in the App section. The EM32DX has to be awake for this, so press its button first if it's asleep on battery.
The button is greyed out until the certificates are uploaded and the MDC PIN is saved.

The EM32DX downloads the app, installs and starts it, and shortly after it will show an installed picture. This could take a while.

## Sending a picture from another page

Another page, for example a userscript, can hand a picture to a panel:

1. Open `http://<server>/#/send?panel=<panel id or name>` without `noopener`, or in an iframe.
2. Once loaded, that page posts `{ type: 'em32dx:ready' }` to its opener or parent.
3. Answer with `{ type: 'em32dx:picture', data: <Blob>, name: 'picture.jpg' }`.

The picture then opens in the panel's picture dialog, where you can set how it's shown before you send it. Without `panel`, and with more than one panel, the page asks which panel to use. Pictures that aren't PNG or JPEG are converted to PNG in the browser.

A minimal userscript, which adds a button that sends the page's first picture:

```js
// ==UserScript==
// @name   Send to display
// @match  https://example.com/*
// @grant  none
// ==/UserScript==

const SERVER = 'http://localhost:37291'

const button = document.createElement('button')
button.textContent = 'Send to display'
button.style = 'position: fixed; right: 1em; bottom: 1em; z-index: 99999'
button.onclick = () => {
  // Open the tab right in the click, or the popup blocker stops it.
  const w = window.open(`${SERVER}/#/send`)
  const picture = fetch(document.querySelector('img').currentSrc).then((r) => r.blob())
  addEventListener('message', async (e) => {
    if (e.source === w && e.data?.type === 'em32dx:ready')
      w.postMessage({ type: 'em32dx:picture', data: await picture, name: 'picture.jpg' }, SERVER)
  })
}
document.body.append(button)
```

## When things go wrong

- *"PUBLIC_URL is not set"*: set it in `.env` (or in `docker-compose.yml` under `environment:`) and restart.
- *Install says there are no signing certificates*: upload them on the Certificates page first.
- *The EM32DX doesn't answer over MDC*: check the address and the PIN, and wake the EM32DX by pressing its button.
- *The app installs but doesn't start*: the EM32DX's DUID is probably not in your distributor certificate. The Certificates page lists the DUIDs it contains.
- *Changes take hours to arrive*: the EM32DX is in deep sleep and waits for its next wake. Press the button to wake it and download the newest scheduler config.

## Development

```bash
npm run dev         # server and web UI with hot reload
npm test
npm run typecheck
```