# MiniKnobsV

Turn your phone into a hardware-style synth panel for your plugins: 14 knobs and pitch and mod wheels, styled after the Sequential Prophet-10 panel.

The phone page sends moves to a small program on your computer, which turns them into MIDI messages and sends them to a MIDI port your plugins and DAW can listen to. MIDI coming back from the DAW moves the phone's controls too.

## Controller interface

The phone still has **14 parameter controls plus pitch and mod wheels** in a 2–4–4–4 panel. Performance view is on by default to leave more room for playing. Pages and connection status stay visible; **Page menu** contains the setup tools.

- Hold a knob still for 350 ms, then drag for fine adjustment. Shift-drag works on a computer. Double-tap a control to send its saved default.
- Tap a control name to choose continuous, bipolar (centre detent), stepped (2–16 positions), or on/off behavior. MIDI remains 7-bit CC (0–127). Stepped selectors distribute values evenly; optional position labels are display names, not automatic plugin mappings.
- Page menu → **Panel sections** names the Filter (2), ADSR (4), and two four-knob sections. All fourteen controls live on the main panel.
- Page menu → **Snapshots** saves up to eight sets of values per page. **Load** changes only the phone; **Send to instrument** explicitly sends matching values and modulation. Changed mappings are skipped, and pitch bend is never recalled. These are controller snapshots, not complete plugin presets.
- Soft takeover waits until a knob crosses the latest known instrument value. Arrows indicate which direction to move. It requires MIDI feedback to know an external value; without one, controls send normally. Switches, double-tap resets, and explicit snapshot sends bypass pickup intentionally.
- Page menu offers travel sensitivity, a compact Performance view, and per-page pickup settings. A control can follow the page channel or use its own override.
- Keyboard: arrow keys adjust; Shift uses small steps; Home/End reach limits; Backspace resets a knob. Pitch springs back after releasing an arrow key.

The browser adapts to portrait and landscape. The Android wrapper remains landscape. Layouts from earlier versions remain supported.

To preview without MIDI hardware: `node server.js --test-mode`. Use `npm start` for normal MIDI output.

## Default mapping

| Control | MIDI |
|---|---|
| First twelve knobs (for MIDI learn) | CC 20-31 |
| Last two knobs in Section 4 | CC 16-17 |
| Mod wheel | CC 1 |
| Pitch wheel | Pitch bend |

Pitch bend and the mod wheel are standard MIDI and work in almost every plugin. The first six controls are labelled Cutoff, Resonance, Attack, Decay, Sustain, and Release. These are labels, not automatic plugin mappings: MIDI-learn each control to your plugin.

## Phone app: full screen, no address bar, finds your computer by itself

**Android:** install the APK (see "Android app" below). Open it and it looks for the MiniKnobsV program on your Wi-Fi, remembers it, and finds it again if your computer's address changes. No QR code and no typing. If it can't find it, make sure the program is running and both are on the same Wi-Fi, then tap Search again (or type the address).

**iPhone:** open `http://miniknobsv.local:3000` in Safari once, tap Share, then Add to Home Screen. From then on the icon opens it full screen with no address bar. The `.local` name keeps working when the IP address changes.

**Mac:** download the artifact for your processor, extract both ZIP files, and drag `MiniKnobsV.app` to Applications. Open it once from Finder. This build has a valid local code signature but is not Apple notarized; if macOS blocks it, go to **System Settings → Privacy & Security → Open Anyway** after the first attempt. Node.js is bundled. No `npm start` needed.

## Using two plugins at once

Every page has its own MIDI channel (shown on the tab, e.g. CH 2). Pitch, mod and all knobs on a page are sent on that page's channel. Make one page per plugin, give each a different channel (new pages pick the next free one), and set each plugin or track in your DAW to listen on its own channel. Switching pages then switches which plugin you control. The phone can't see which plugin has focus; the channel is what keeps them apart. Each page also remembers its own mod wheel position. Tap a knob's name (or its dial in Edit mode) to rename it or change its CC; Page Settings has "Reset Knob Mapping".

## One-time setup

1. Install Node.js (the LTS version) from nodejs.org.
2. Open a terminal in this folder and run: `npm install`
3. **Windows only:** install loopMIDI (free, from Tobias Erichsen) and create a port with "+". Leave loopMIDI running whenever you play. For feedback from your DAW (see below) create a second port.
   **Mac:** nothing to install. The program creates a port called "MiniKnobsV" by itself.

## Every time you play

1. In the terminal, run: `npm start`
2. It prints an address like `http://192.168.1.20:3000` and a QR code. Open that on your phone. Phone and computer must be on the same Wi-Fi. It also prints a `miniknobsv.local` name; that works on many phones but not all, so the IP address is the one to rely on.
3. On Windows, the first run asks if Node.js may use the network. Allow it for private networks.
4. Tip: use "Add to Home Screen" in your phone browser to get it full screen.

## Android app (instead of the browser)

`android-app/` is a small native app: full screen, always landscape, screen stays on, and it remembers your computer's address. It just shows the page from your computer, so MIDI still goes through the program as before.

**Get the APK (no Android Studio needed):**
1. Put this folder in a GitHub repository (private is fine) and push it to the `main` branch.
2. On GitHub open the **Actions** tab, then **Build Android APK**. It runs by itself on every push, or press **Run workflow**. It takes a few minutes.
3. Open the finished run, download the **miniknobsv-apk** file at the bottom, and unzip it to get `app-debug.apk`.
4. Copy it to your phone and open it. Android asks once to allow installing from this source: allow it.

**First start:** start MiniKnobsV on your computer, then open the Android app. It searches the Wi-Fi automatically. If needed, enter the printed address (for example `192.168.1.20:3000`) and press Connect. After that the app goes straight to the knobs. If your computer's address changes (new Wi-Fi), press back twice quickly to get the address screen again.

If you have Android Studio you can instead open the `android-app` folder and press Run.

## Mac app (double-click to start)

**Download:** open GitHub Actions → **Test and build Mac apps**, choose the successful run for your commit, and download **MiniKnobsV-Mac-arm64** (Apple Silicon) or **MiniKnobsV-Mac-x64** (Intel). Extract the artifact, then extract `MiniKnobsV-Mac.zip` inside it. Drag `MiniKnobsV.app` to Applications. The archive bundles Node.js; no separate runtime installation is needed.

**Build locally:** with Node.js installed, run `./make-mac-app.sh`. It creates `dist/MiniKnobsV.app` and `dist/MiniKnobsV-Mac.zip`, without modifying your installed app. Quit the old app before replacing it in Applications.

Quit the previous app, remove its old copy from Applications, then install the new one so Finder refreshes its icon. Open MiniKnobsV to start the bridge. In your DAW, enable the MiniKnobsV MIDI input. The native connection window shows live MIDI/phone status, a QR code, Copy address, and Open controller. **Minimize** (or closing the window) keeps the bridge running; reopen it from the Dock. **Quit** stops the server launched by this app. If another bridge was already running, Quit leaves that existing bridge alone.

Your pages and knobs are saved in `~/Library/Application Support/MiniKnobsV/layouts.v2.json`. Keep each knob's CC number and channel the same and the links you made in your DAW or plugin keep working. If you used an earlier version, your old layout was copied to a `layouts.v*-backup.json` file in the same folder.

## Two-way sync (plugin/DAW to phone)

The phone's knobs, wheels follow incoming MIDI in real time. Your DAW has to send the values out: enable the **MiniKnobsV** MIDI output in your DAW (Mac), or your second loopMIDI port (Windows; the server listens to the second loopMIDI port automatically, or pick it with `--in=name`). A plugin's preset change only reaches the phone if the plugin or DAW sends those CCs out; many plugins don't, so test with yours. The status text on the phone shows `I/O:` when the feedback port is open and `OUT:` when it isn't.

## Connect a knob to a plugin

1. In your plugin (or DAW), enable the MIDI port as an input: "MiniKnobsV" on Mac, your loopMIDI port on Windows.
2. Right-click the plugin knob you want and choose MIDI learn.
3. Move the matching knob on the phone, or tap the knob's name, then **Send MIDI Learn Sweep**.

Use one page per plugin (+ New Synth Page).

## Plugins without MIDI learn

Some plugins have no MIDI learn inside the plugin. Use the MIDI mapping in your DAW (Ableton, Reaper, FL Studio and others) and learn the plugin's parameter there. The phone side works the same.

## Safety on shared Wi-Fi

Anyone on the same network who knows the address can open the page and send MIDI to your computer. That is fine at home or on a phone hotspot, but on a campus or public network prefer your phone's hotspot. The server refuses connections from other websites (it checks the browser's Origin header) and it ignores saved layouts that don't have the expected shape.

## If something doesn't work

- **The phone can't open the page.** Some campus and public Wi-Fi networks stop devices from seeing each other. Use your phone's hotspot instead.
- **The phone says "TEST MODE".** Windows: loopMIDI isn't running or has no port. To pick a port by name: `node server.js --port=name`.
- **The plugin never hears the knob.** Check that the MIDI port is enabled as an input and the channel matches.
- **Change the web port.** Mac: `PORT=4000 npm start`. Windows: `set PORT=4000 && npm start`.
- **"Port 3000 is already in use".** MiniKnobsV is probably already running (or another program uses the port). Close it, or use another port as above.

## Files

- `server.js`: the program on your computer (web server, MIDI out and feedback in)
- `public/`: the phone page (`index.html`, `app.js`, `sheets.js`, `sw.js`, `manifest.json`, `fonts/`)
- `mac/`: files used to build the Mac app
- `android-app/`: the Android app project; `.github/workflows/build-apk.yml` builds it on GitHub
- `layouts.v2.json`: your saved layouts (created on first use)
- `test.js`: a quick self-check, run with `npm test`
# MiniKnobsV

## Development checks

`npm run test:unit` checks control behavior, pickup crossing, snapshots, and layout validation without MIDI or networking. `npm test` also runs the HTTP/WebSocket smoke test in preview mode. GitHub Actions runs these checks before packaging the Mac apps.

## Silver hardware edition (1.3)

The phone uses silver faceplates, black ridged knobs, printed scales and a shared MK maker’s badge. Edit is in the toolbar; the separate auxiliary column is gone. Existing pages migrate to Filter / ADSR / Section 3 / Section 4 without changing CC numbers, channels, IDs, saved values, or snapshot routing. First-six control labels migrate once; you can rename them afterward.

For a keyboard whose notes use a different channel, choose **Page menu → Pitch wheel channel**. Match the receiving instrument’s channel and enable a nonzero bend range in the plugin. The controller now retains gesture ownership with multiple touches, keeps bend active while held, returns to centre on interruption, and retries a pending centre message after reconnecting. Real DAW/keyboard routing still needs to be checked with the instrument.
