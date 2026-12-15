// The text behind the panel's "Copy diagnostics" button: versions, the state
// of each controller, then the log.

import { describeDevice } from '../xusb.js';
import { logText } from './log.js';
import { allPads } from './devices.js';
import { settings, addedControllers } from './settings.js';

export async function diagnosticsText(pagePortCount) {
  const { name, version } = chrome.runtime.getManifest();
  const ua = await navigator.userAgentData.getHighEntropyValues(['platformVersion', 'fullVersionList']);
  const lines = [
    `${name} ${version}`,
    `Browser ${ua.fullVersionList.map((b) => `${b.brand} ${b.version}`).join(', ')}`,
    `Platform ${ua.platform} ${ua.platformVersion}`,
  ];
  for (const pad of allPads()) {
    const error = pad.error ? ` error="${pad.error}" ${pad.errorDetail}` : '';
    lines.push(`Pad ${describeDevice(pad.device)} status=${pad.status} slot=${pad.slot}${error}`);
  }
  lines.push(`Off ${settings.paused}, added controllers ${addedControllers().length}, page connections ${pagePortCount}`);
  return `${lines.join('\n')}\n\n${logText()}`;
}
