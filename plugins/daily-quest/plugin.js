// The map (index.html) only exists while it is open, and the plugin API reports changes of the running task but not
// which one is running right now. This remembers it in the background, so the map can ask when it opens.
let runningId = null;
PluginAPI.registerHook(PluginAPI.Hooks.CURRENT_TASK_CHANGE, ({ current }) => { runningId = current?.id ?? null; });
PluginAPI.onMessage(() => runningId);
