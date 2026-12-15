# Contributing

## Set up the project

You need [Node.js](https://nodejs.org/) 24 or later and [pnpm](https://pnpm.io/). Install the development package once:

```sh
pnpm install
```

The only development package is `usb`, for the probe. It doesn't ship in the extension.

To run your working copy in Chrome, load the repository folder as described in [Install the extension](README.md#install-the-extension). After you reload the extension, open tabs reconnect by themselves, because the worker adds the page scripts to them again. Refresh a tab only to pick up changes to `src/page/shim.js`. Its old copy keeps running until then.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm test` | Runs the tests with Node's built-in test runner |
| `pnpm package` | Builds `dist/logitech-gamepad-fix-<version>.zip` with the `zip` command that macOS and Linux include |
| `pnpm preview` | Serves the repository and prints links to `dev/preview.html`. That page shows the toolbar panel and the setup page with the fake data in `dev/states.js`, so you can work on the UI without a controller. `pnpm preview 9000` uses port 9000. |
| `pnpm screenshots` | Renders every state in `dev/states.js` in light and dark mode into `dist/screenshots/`. It uses Chrome at its usual macOS path. To use another Chrome, set `CHROME` to its path. |
| `pnpm probe` | Talks to a controller directly, outside Chrome, with the same WebUSB calls and protocol code as the extension. Turn the extension off first. |

`pnpm probe` takes these options:

| Option | What it does |
| --- | --- |
| `--list` | Lists the Xbox 360-style controllers it finds, without opening them |
| `--id 046d:c21f` | Uses the controller with this vendor and product ID |
| `--seconds 30` | Reads input for 30 seconds. The default is 15. |

## How the extension works

### Background worker

The service worker in `src/worker/` opens and reads the controllers. An open USB connection keeps the worker running, so no window has to stay open.

| File | What it does |
| --- | --- |
| `main.js` | The entry point. Passes USB events, settings changes, and new connections to the other modules. |
| `devices.js` | Finds, opens, reads, closes, and removes controllers. Device work runs one task at a time, so a check can never reopen a controller that is being removed. |
| `ports.js` | Handles connections from web pages and from the extension's own pages. It sends input only to pages that are on screen. |
| `settings.js` | Keeps the on/off switch and the list of added controllers |
| `page-scripts.js` | Registers the page scripts while at least one controller is added and the extension is on. Also adds them to tabs that are already open. |
| `status.js` | Builds the status for the panel and the setup page, the toolbar badge, and the list of connected controllers that the page scripts read |
| `diagnostics.js` | Builds the text behind **Copy diagnostics** |
| `errors.js` | Turns a failure to start a controller into advice for the user |
| `rumble.js` | Writes rumble to the controllers |
| `log.js` | Keeps the diagnostics log |

### Page scripts

While at least one controller is added and the extension is on, the two scripts in `src/page/` run in every web page.

`shim.js` runs in the page's own JavaScript world:

- It adds the controllers to `navigator.getGamepads()` with the standard mapping, fires `gamepadconnected` and `gamepaddisconnected`, and implements `vibrationActuator.playEffect('dual-rumble')`.
- It replaces only `getGamepads()` and the setters of `ongamepadconnected` and `ongamepaddisconnected`. So it doesn't appear in the stack traces of the page's other warnings and errors.
- It reads Chrome's own gamepad list only for pages that use the Gamepad API.

`relay.js` runs in the extension's isolated world, between `shim.js` and the worker:

- **Before the page uses the Gamepad API,** the page has no connection to the worker. While a controller is connected and the page is visible, `relay.js` tells `shim.js` to fire `gamepadconnected`, because many pages wait for that event.
- **After the page uses the Gamepad API,** the page connects to the worker and gets input while it is visible.
- **When no controller is open,** Chrome stops the worker, and the connection closes. The page reconnects when a controller connects or when the user comes back to the page. It doesn't reconnect right away, because that would start the worker again every time it stops.

Neither script does anything on a page whose permissions policy blocks gamepads.

### Pages and shared code

- `src/xusb.js` handles the Xbox 360 USB protocol: the 20-byte input report, the rumble packet, and the start request that Linux's xpad driver sends.
- `src/panel/` is the toolbar panel.
- `src/setup/` is the setup page, where controllers are added.
- `src/ui/` has the code that both pages share: the live controller drawing, the colored message boxes, the worker connection, and small helpers.
- `icons/icon.svg` is the source of the icon. If you change it, export it again as the four PNG sizes in `icons/`.

### Decisions to keep

- Don't change `key` in `manifest.json`. This public key gives the extension the same ID in every folder. Chrome saves the settings and the USB permissions for that ID, so with another key, everyone has to add their controllers again.
- Removing a controller doesn't call `USBDevice.forget()`. Because of [Chromium issue 443361683](https://issues.chromium.org/issues/443361683), a controller that is forgotten and then added again fails to open until it is replugged. The comment on `removeController` in `src/worker/devices.js` has the details.
- The extension sends no Xbox 360 LED packet. The packet only sets the player-number lights, and the Logitech controllers have none.
- Controllers are added in a setup tab, not in the toolbar panel. Chrome shows its device list only for an extension page in a tab.

## Test a controller that isn't supported yet

If a controller uses the Xbox 360 protocol, it most likely works already. Such a controller has a USB interface with class FF, subclass 5D, and protocol 01. If your controller doesn't work:

1. Turn the extension off with the switch in its toolbar panel.
2. Run `pnpm probe`, and press a few buttons while it reads.
3. Open an issue, and paste the output.
