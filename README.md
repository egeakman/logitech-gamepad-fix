# Logitech Gamepad Fix for Mac

Use a Logitech F310, F510 or F710 controller in Chrome on a Mac. It works in cloud gaming such as Amazon Luna, in browser games, and on any site that supports controllers.

**Do you need this?** Chrome on Mac already supports these controllers in D mode. But in D mode, each trigger is only on or off. With this extension you can use X mode, which gives you analog triggers, for example to control the throttle in a racing game. You also get rumble if your controller has it.

## Why Chrome on Mac doesn't see these controllers in X mode

In X mode, these controllers use the Xbox 360 USB protocol. On a Mac, nothing reads them:

- macOS has no driver for them. Apple's Xbox driver matches only Microsoft's own controllers.
- Chrome has its own Xbox driver on Mac, but it knows only a fixed list of controllers, and Logitech's controllers aren't on it.

As a result, the controller's light keeps blinking, and websites never see the controller. This extension reads the controller directly over USB with WebUSB. Web pages then see it as a standard gamepad with rumble.

You don't need the extension on Windows or Linux. There, the system driver handles these controllers, and Chrome already sees them.

## Supported controllers

| Controller | Status |
| --- | --- |
| Logitech F710, X mode | Tested |
| Logitech F310 and F510, X mode | Should work (same protocol), not tested yet |
| Other wired Xbox 360-style controllers that Chrome on Mac doesn't support | Should work, not tested yet |
| Xbox 360 Wireless Receiver, Xbox One and Series controllers | Not supported |

You can use up to eight controllers at once, the same limit that Chrome has for its own controllers. Many games read only the first four. Use X mode. The extension doesn't handle D mode.

Controllers that Chrome supports on its own, such as Xbox and PlayStation controllers, keep working next to the extension's controllers. A page sees all of them in one list, and the extension's controllers fill the free positions.

If you try a controller from a "not tested yet" row, open an issue and say whether it worked.

## Install the extension

The extension isn't on the Chrome Web Store. To install it:

1. Download the zip from the [latest release](https://github.com/egeakman/logitech-gamepad-fix/releases/latest), and unzip it into a folder you'll keep.
2. Open `chrome://extensions`, and turn on **Developer mode**.
3. Click **Load unpacked**, and select the folder.

A setup page opens. To add your controller, follow [Add a controller](#add-a-controller).

The extension needs Chrome 121 or later. Other Chromium browsers may work, but nobody has tested them.

Chrome runs the extension from the folder you selected. If you move it, click **Load unpacked** again, and select it in its new place. To update, do the same with the new version's folder. Your controllers and settings stay.

## Add a controller

1. Slide the switch on the controller to **X**.
2. Plug the controller's receiver or cable into your Mac. Press any button on the controller to wake it.
3. If the setup page isn't open, click the extension's toolbar button, and then click **Add controller**.
4. On the setup page, click **Choose controller**, and pick the controller in Chrome's list. The list opens under the extension's toolbar button.
5. Press a few buttons. The drawing on the setup page shows what the controller sends.
6. To add another controller, click **Add another controller**. When you finish, click **Done**.

You add each controller once. After that, it connects on its own, even after you unplug it or restart Chrome.

## Play

Open a game. The page sees a standard Xbox 360 controller, so games show Xbox button prompts.

The toolbar button shows how many controllers are connected, or `!` when a controller needs attention. Click it to open a panel with these parts:

- a live drawing of each controller, to check every button and stick
- a **Test rumble** button for each controller
- a switch that turns the extension off for the current site
- a switch that turns the extension off everywhere and frees the controller for other apps

## Fix common problems

- **The controller isn't in Chrome's list.** Press any button on the controller to wake it. Check that its switch is on X and that its receiver is plugged in.
- **The panel says "Another app, such as Steam, is using this controller."** Quit apps that use controllers. Then unplug the receiver, and plug it back in.
- **A game doesn't react.** Reload the game's page. In the panel, check that the site's switch is on and that the panel says "This page is using your controller."
- **The controller's light keeps blinking.** No program has started the controller. Open the panel. If the controller isn't listed, add it.
- **The problem continues.** In the panel, open **Something not working?**, and click **Copy diagnostics**. Paste the result into a new issue.

## Privacy

The extension makes no network requests and collects no data. Everything stays on your Mac.

The extension uses the following access:

- **Read and change your data on all websites.** With this access, the controller works on any site, including games embedded from another domain.
  - The extension adds a script to web pages only after you add a controller. The script adds the controller to the browser's Gamepad API. It never reads page content.
  - While a controller is connected, the script tells the page on your screen that a controller is there. It sends nothing else until the page asks for a gamepad.
  - You can turn the extension off for one site or everywhere.
- **USB.** The extension can use only the controllers that you pick in Chrome's list.
- **Storage.** The extension saves your settings and the list of added controllers.
- **Scripting.** The extension uses this to add the page script after you add a controller, and to stop adding it when you turn the extension off.

## The lasting fix

The lasting fix is to add these controllers to Chrome's own Xbox driver on Mac, in `device/gamepad/xbox_data_fetcher_mac.cc` in Chromium. After a Chrome release includes that change, Chrome opens these controllers itself, and the extension can no longer open them. You can then remove the extension.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) explains the development setup, how the extension works, and how to test a controller that isn't supported yet.

## Credits

- Linux's [xpad driver](https://github.com/torvalds/linux/blob/master/drivers/input/joystick/xpad.c), for the report format and the start request
- [Xenon360](https://github.com/Vesanerie/Xenon360) and x360pad, for cross-checking the protocol
- [xbox360-mac-usb](https://github.com/BenitoPedro13/xbox360-mac-usb), for its research on Xbox 360 controllers on macOS

## License

[MIT](LICENSE)

This project is not affiliated with or endorsed by Logitech or Microsoft. Logitech is a trademark of Logitech, and Xbox is a trademark of Microsoft.
