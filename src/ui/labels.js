// The name each open controller goes by in the panel and the setup page. It is
// the extension's own count, not a game's player number. Games number every
// gamepad they see, including ones Chrome supports on its own.
export const controllerLabel = (slot) => `Controller ${slot + 1}`;
