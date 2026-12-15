// Chrome shows its device list only for an extension page that is the active
// tab of a browser window (ShowDeviceChooserDialogForExtension in Chromium's
// chrome/browser/ui/views/permissions/chooser_bubble_ui.cc), never for the
// toolbar panel. So adding a controller happens in this one setup tab. An open
// setup tab is reused, so repeated clicks don't open more tabs.

const SETUP_PATH = 'src/setup/setup.html';

export async function openSetupTab() {
  const url = chrome.runtime.getURL(SETUP_PATH);
  const [existing] = await chrome.runtime.getContexts({ documentUrls: [url] });
  if (existing) {
    await chrome.tabs.update(existing.tabId, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}
