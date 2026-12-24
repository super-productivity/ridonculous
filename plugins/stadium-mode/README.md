# Stadium Mode

What if your task list had a stadium crowd, and a booming PA announcer? Start a task and the referee blows, the announcer calls "Ladies and gentlemen... now taking the field... *your task*!", and the organ plays "Charge!". Finish it and the crowd erupts: "GOAL! *Your task*! The crowd goes wild!" Put it off and the whole stadium goes "ooooh". A big screen over the app shows every moment, and at the end of the day the scoreboard lists your scorers.

## Try it

Stadium Mode is in Super Productivity's own plugin list: **Settings → Plugins → Community → Stadium Mode**. To build it yourself, pack the ZIP from this directory (no build step, no dependencies):

```sh
python3 -m zipfile -c stadium-mode.zip manifest.json plugin.js icon.svg
```

Then choose **Install from file** on the same page (before 20.4.0: **Choose Plugin File** in **Settings → Plugins**), select `stadium-mode.zip`, confirm, and switch the plugin on. It needs Super Productivity 20.0.0 or newer.

On first start, a dialog asks for the volume and the voice of the announcer:

- **Michael (neural)** is a proper stadium announcer: [Kokoro](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX), run on your device by [kokoro-js](https://github.com/hexgrad/kokoro/tree/main/kokoro.js) and played through a synthesized stadium PA with horn speakers, echoes off the stands and reverb. He downloads about 110 MB once.
- **System voice** uses the speech engine of your device, slow and deep. It picks an English voice, one that works offline if there is one. The echo is faked by repeating the last word.
- **Mute** turns off sound and big screen.

The megaphone in the header and the gear next to the plugin in the settings open the same dialog again.

## What happens when

| You do this | You hear | You see |
| --- | --- | --- |
| Start a task | Whistle, murmuring crowd, "now taking the field... *task*!", then "Charge!" on the organ | A ball rolls across the pitch and uncovers the title |
| Switch to another task | "Substitution... Coming off... *A*!... Coming on... *B*!" | The substitution board |
| Stop the timer | "Ladies and gentlemen... it is half time." | "Half time" with the minutes played |
| Start the same task again | "And we are back... for the second half... *task*!" | "Second half" |
| Complete a task | The crowd erupts, "GOAL! *task*!" | "GOAL!" with confetti, the title and its minutes |
| Complete several within 90 seconds | Plus an air horn and "HAT TRICK!" | Plus a stamp: "Double!", "Hat trick!", "5 in a row!" |
| Finish well under or far over the estimate | "And well ahead of schedule!" or "Deep into extra time, but it counts!" | |
| Reopen a finished task | Boos, "VAR check. The goal is disallowed!" | The VAR screen |
| Move a planned task to a later day | "Ooooh!", "Rescheduled! The fans are not happy." | "Added time: +3 days" |
| Move a task to another project | "Shock transfer! *task*! Off to a new club!" | Breaking news |
| Delete tasks | Boos, "Red card! *task*! Sent off!" | The red card |
| Finish the day | Final whistle, "that is full time! 4 goals today!", cheers | The score and its scorers |

- **Minutes** are the time tracked on a task, as on a scoreboard: 125 minutes are 90+35'.
- **Only real delays count.** Planning a task for the first time, moving it closer, another time on the same day, or bringing an overdue task back to today stay quiet.
- **The final score** comes from the app's data: everything completed that day, on any device and in the archive too, without tasks closed as "won't do". It follows the app's "start of next day" setting, and also works when you finish an earlier day. New installs of Super Productivity have **Finish day** switched off (Settings → General → App Features); without it there is no final whistle.
- New commentary cuts off the old, so a burst of clicks doesn't build up a backlog. Only a kick off right after a goal waits for its turn.
- With "reduce motion" in your system settings, the big screen shows still pictures.

## Sound

There are no audio files. The crowd is 40 synthesized people who shout with their own voice, mouth and breath, plus 280 pairs of clapping hands. Whistle, organ and air horn are modelled as well. Each crowd is recorded in the background shortly after the start, because it is far too much work for the moment of the goal, and again after every use, so no two cheers are the same.

## Data and privacy

- **Reads** your tasks (title, tracked time, estimate, due day, project, completion), and the archive when you finish the day. It never changes them and sends nothing itself.
- **System voice:** titles go to the speech engine of your device. Some voices, for example those named "Google" in Chrome, work online. Stadium Mode only uses one if there is no other English voice. Mute it around sensitive titles.
- **Michael** is the only thing that uses the network, and only after you pick him: `kokoro-js@1.2.1` and the ONNX runtime from `cdn.jsdelivr.net`, the model and the voice from `huggingface.co`. Titles stay on your device. The code is pinned to these versions but runs inside the app, so like any plugin it could access your data. Your choice in the dialog is your consent.
- **Stored on this device only:** mode and volume in `localStorage`, Michael's standard phrases (without titles) in Cache Storage under `ridonculous-stadium-mode-clips`.

## Validation

Tested with **Super Productivity 20.4.0, 20.0.0 and the development version of 24 December 2026** (web builds in headless Chromium).

```sh
npm test                                        # Node.js 22+, nothing to install
npm run test:live -- /path/to/super-productivity  # needs Playwright and a built checkout, see the root README
```

- The unit tests run `plugin.js` the way the app does, with fake audio and speech. They cover every event with its line, crowd and scene, what counts as a delay, the final score, combos, the volume, muting, the choice of voice, recording the crowds, Michael's queue and cache, and unloading.
- The live test installs the ZIP and plays a match with the app's own controls and the browser's real audio engine: kick off, half time, second half, substitution, a double, a delay, a red card and the final score. It measures that each of them can be heard, and checks muting across a reload, the gear button and removal.
- Nobody has *listened* to the sounds in this version yet. They were tuned with two audio recognition models and compared with recordings of real crowds. Both models hear a referee's whistle, one of them also a stadium organ, an air horn and crowds. That says little about how it feels, so give it a listen.
- Michael was last tried in a real app with 19.3.1. The code that loads him hasn't changed since; the PA was rebuilt with the same settings and is covered by the unit tests only.
- Not tested: the desktop app, phones and tablets, and real system voices.

## Rough edges

- English only. Titles in other languages are read by an English voice.
- **Linux:** Chromium and the desktop app only offer speech voices when started with `--enable-speech-dispatcher` and with `speech-dispatcher` installed. Without a voice you get the crowd and the big screen, and a message that says so once.
- Michael needs about three times as long to generate a phrase as to say it. His standard phrases are prepared in the background once, which takes a few minutes. New task titles come a few seconds late.
- Cutting off a line stops all speech in the app, also that of the Voice Reminder plugin.
- The big screen isn't part of the plugin API. The plugin adds its own element to the app's page, which a future version could hide or break. It never takes clicks.
- "Move completed tasks to archive" and completions on other devices make no sound.

Video: not recorded yet.
