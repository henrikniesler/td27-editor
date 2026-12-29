# TD-27 Editor for Windows

An independent desktop editor for the Roland TD-27 running firmware 2.x. English is the default. Use **EN** in the top bar to switch to German. The app remembers your choice.

[Download the Windows x64 preview](https://github.com/henrikniesler/td27-editor/releases/tag/v0.36.0) · [Join the project / Mitmachen](https://github.com/henrikniesler/td27-editor/issues/new?template=contribute.yml) · [Deutsche Anleitung](#deutsch)

![Kit view with five toms, five cymbals and a separate hi-hat](docs/kit.png)

**Hardware validation is pending.** Start offline or read-only. Before enabling writes, save a complete SD backup with user samples and use a spare kit slot. Live edits can change stored module settings immediately. The Windows preview is unsigned.

## Tools for rehearsal and the stage

Open **Tools** next to **Library**. On a small screen, use the orange two-row icon. The three set-list actions are also available directly under **Set Lists**.

- **Copy a sound** transfers the main and sub instruments, layers, tuning, decay and transients to one zone in several offline kits. Add pad EQ, levels, sends or the input compressor as needed. A split input keeps the two mono pads separate. Its compressor still affects both. An empty destination begins with demo data. WAV references use U numbers.
- **Compare kits** shows differences side by side. Tick the settings you want to transfer. Dependent parameters move together when the instrument or effect changes. Both tools can read the connected kit as a source. Destinations stay offline and retain their names and MIDI assignments.
- **Kit versions** saves named snapshots and up to 30 automatic ones per slot in this PC's editor profile. Nearby edits are grouped. Use **Restore** to save the current state and load an earlier version offline. Download a version as a `.td27kit` for another PC. Back up set lists, WAVs and plug-in presets separately.
- **Groove recorder** takes MIDI from the connected module or the host's selected input. Start recording, play the first hit and stop on the next downbeat. Minimize to play screen pads or edit while looping. Adjust length and speed. Save and reopen `.td27groove` files or export `.mid`. A take holds up to 10 minutes or 100,000 events. Offline playback uses detected zones on the selected kit and skips ambiguous hits. A running VSTi receives the original MIDI notes, velocities, pressure and CC 4, 16 and 17. Loop playback sends no notes to the module.
- **Trigger analysis** shows velocity by pad, including split zones. Play one pad at a time. Repeats within 25 ms and much weaker hits on a second pad within 12 ms are clues. Intentional flams and simultaneous hits can look similar.

### Run a rehearsal test

Open **Tools → Rehearsal test**. For a first visit, complete sections 1–3 and 7. Make a full SD backup including samples before any live edits. Choose a spare kit. Leave write protection on for the checks.

1. Connect the TD-27 and select its active kit. **Quick check** runs nine checks. The module checks read the active slot, common kit settings, MIDI map and trigger bank twice. When offline or unable to read safely, the editor marks unavailable checks and still inspects local data. The WAV count uses the last library index.
2. **Pad test** follows the current layout. Play three separated hits per pad, soft, medium and hard. Voice guidance is optional. Three quick kicks skip a target. Use three snare hits when testing the kick. A split needs unique MIDI assignments for both sides. Trace the cables to verify the physical sockets.
3. **Open** takes you to the matching tool. Return with **Test** in the status bar. After recording the snare, use **Check WAVs silently** in step 3.8 to decode up to eight matching snare-head WAVs and check their peaks. Listen separately to confirm the sound.
4. Mark physical and listening checks yourself. A measured result stays separate from a manual decision. Select a result again to clear your decision. **Report → Save TXT** exports the preview, including timestamps, machine and app versions, measurements, the checklist and the latest 250 events. You can exclude your notes and pad names. There is no automatic upload.

Closing the panel keeps the local log active. **End log** or exiting the editor stops collection. Reopening resumes the saved checklist on this PC. Earlier measurements are labelled. Save the report before **New run** replaces local results. The checks never arm editing, send a kit change or start recording. Normal recording, transfer and calibration tools still have their usual effects when you operate them.

![Rehearsal checklist and a simulated TD-27 quick check](docs/rehearsal.png)

### Follow the checklist from the drum throne

**Tools → Rehearsal test → Voice guide** reads every step aloud, including the instructions. Choose English or German independently of the interface. The guide uses the selected local Windows voice and remembers your step on this PC.

Connect and read the TD-27, then leave the guide in focus. Play **three separate hits on the same pad within two seconds**, about 300 ms apart, then wait for the next prompt. Snare confirms, kick skips, hi-hat bow repeats and Tom 1 flags an issue. Use the menus under each action to change the pads or switch a command off. Check the assignments after switching layouts.

- Rolls, a fourth hit during the 550 ms quiet period, mixed hits, ambiguous assignments and the hi-hat pedal do not count as commands. During normal playing, pause the guide or turn off pad control. Three deliberate hits on a command pad can mark an item.
- After step 2.5 a connected module can go straight into the pad test. Follow the individual playing prompts. The checklist controls are suspended during measurement. Three quick kicks skip a pad, or use three snare hits when testing the kick. The next checklist section resumes automatically.
- If MIDI is disconnected, use the on-screen buttons. **Open tool** suspends the guide. Click **Test** in the status bar to return. Pad commands only mark the checklist or repeat a cue. Confirm hardware writes and transfers separately at the computer. The TXT report identifies decisions made by pad.

![Voice guide with four assignable pad commands](docs/checklist-guide.png)

### Wiring plan for the current layout (0.36.0)

Choose **Kit layout → Wiring plan** or use the cable icon next to **Kit layout**. Select **Layouts** in the plan to try another setup. The drawing follows the pad positions, sizes and handedness of the draft. The main sounds and MIDI notes come from the kit currently displayed in the editor. Selecting a different layout does not select a different kit.

- Click a pad or a row to highlight its connection. With the module connected and the active kit read, an unambiguous MIDI hit highlights that pad. The plan does not send any edits.
- Set unknown cable types in **Rear panel**. Assign split pads under **Inputs · 2× Mono**. A is the tip, B the ring. A branch can stay free. Check digital assignments, cable ends and simultaneous hits on the hardware.
- **Print** or **Save PDF** produces an A4 snapshot of the draft. **Apply layout** keeps it as your working layout. Save a named copy under **Layouts** if you want to recall it later. Re-export a PDF after a change.

[Artstar II wiring example (German PDF)](docs/artstar-ii-kit-100-wiring-de.pdf) shows the rear sockets and a split AUX 2 for a floor tom and splash. The example uses a custom kit in slot 100.

### Find a pad on the TD-27

1. Open **Kit layout → Rear panel**. Click a pad or a trigger jack. A uniquely mapped incoming hit highlights the corresponding input in this layout. A focused cable selector pauses hit following. Click a pad to resume.
2. The diagram faces the rear of the unit. **AUX 3, AUX 2, AUX 1, CRASH 2** take separate cables. The **DB-25** harness plugs into the underside. Match the labels on the harness. A three-zone analog ride uses RD and RDB. An analog hi-hat can use HH and HHC. See the [Roland rear panel diagram](https://static.roland.com/assets/media/pdf/TD-27_Reference_eng02_W.pdf#page=10).
3. Record the connection at each input. **Mono · TS** and **Stereo · TRS** describe plugs. Playable zones depend on the pad and cable. **Unspecified** leaves the cable type open. **2× Mono** shows A (tip, head/bow) and B (ring, rim/edge). Use a compatible trigger splitter. Assign the two pads separately under **Inputs**. The extended template puts Tom 5 and Cymbal 5 on AUX 2 as an example.
4. For a digital pad, select its physical **Digital 1–3** socket. A crossed-out analog connection should stay unused. Set the corresponding assignment on the TD-27. The editor cannot sense the cable or change the hardware routing. Select **Apply layout**. Update the named layout or save it in Studio Files for the other PC. Use version 0.33 or later on both PCs for cable types.

![Example rear panel with a split AUX 2 input](docs/rear.png)

### Watch the active kit while editing

Click **Live display** on the status bar. Drag the title or focus it and use the arrow keys. Expand for a larger readout. Pin to reopen it on startup. The panel follows the connected module's active kit even while you browse another slot. It shows the last received kit name, kit tempo or Global, kit level, pad, zone, MIDI note, channel and velocity. An ambiguous note stays unassigned. The meter shows MIDI velocity.

Enable **Program Change TX** and **Transmit Edit Data** on the TD-27 for feedback on kit changes and edits. The panel listens passively. Values can stay at the last reading if the module sends no update. Roland's [MIDI implementation](https://static.roland.com/assets/media/pdf/TD-27_MIDI_Imple_eng04_W.pdf#page=11) does not document LCD images, menus or cursor positions.

![Expanded live display with simulated incoming MIDI](docs/live-display.png)

### Calibrate sensitivity with voice guidance

1. Open **Tools → Trigger analysis → Auto setup**. Select the pads and check **Voice**, language and volume. **Listen** tests the local Windows voice. Offline, use **Start practice** and tap **Space** to simulate hits. Practice never changes module or project settings.
2. Connect via MIDI and check pad assignments first. For digital pads, confirm the registration number in the module's recognition order. It may differ from the physical USB socket. If unsure, deselect the pad. Roland recommends editing digital triggers at the module. See [TrigDigital](https://static.roland.com/assets/media/pdf/TD-27_MIDI_Imple_eng04_W.pdf#page=12).
3. A connected run starts in measurement mode. To write, make a complete SD backup, select **Adjust automatically** and confirm before playing. This changes sensitivity for **all kits using the active trigger bank**. Threshold, curve and rim gain stay unchanged.
4. Wait for the pad name, then play five strong, evenly spaced single strokes. Use your normal hard accent. Follow the next cue. Three quick kicks skip a different input. Pausing keeps the current take. After a change, play another five hits for verification. Both sides of a splitter are checked together. The editor adjusts a shared input only when both sides agree.
5. The editor retries very weak or uneven takes once. Two hits at 127 suggest lowering sensitivity. A median below 110 with a second-highest hit below 119 suggests raising it. Corrections are capped at two 0.5 steps per input, each with a readback. Review flagged inputs and test quiet strokes afterward.
6. **Stop** keeps changes already sent. Use **Restore last run** on the same PC, module, kit and bank to restore the most recent run that attempted a change. Check the original assignments. After a lost connection, interrupted write or unexpected value, check the module before continuing. Hardware verification is pending.

![Control take on a simulated digital snare](docs/calibration.png)

### Adjust a pad while playing

1. Connect the TD-27 via MIDI and open **Tools → Trigger analysis → Sensitivity**. Choose **Select by hit** and strike the zone once, or start a MIDI test and use the slider icon on its row. Only a uniquely mapped incoming MIDI note can select a zone. Screen hits and groove playback are excluded.
2. Check the active bank and input. For digital pads, choose the correct **Digital** registration number on the module's list. The note alone cannot identify it. The editor remembers this assignment while the window is open. An analog splitter uses the same trigger settings for both pads. Measure each zone separately.
3. Play six strong, even strokes. The meter shows the latest velocity, mean, maximum and number of hits at 127 over the last 12 strokes. Two or more hits at 127 suggest trying one step lower. If the maximum stays below 110 on strong hits, try one step higher. These are starting points. Test soft hits and accents as well.
4. Use **+ / −** on the screen or keyboard for 0.5 steps, or drag the slider. Expand **Rim gain, threshold and curve** for more control. The time and velocity limits in the analysis table only change the diagnostic flags. Adjust them to recheck the same take.
5. After an SD backup, enable live editing, choose **Apply to TD-27** and check the values in the confirmation. Trigger settings affect **every kit using that bank**. The editor rechecks the bank and input, writes only changed parameters and reads back the result. Compare your next strokes with the previous average and peak. **Original values** recalls the first reading per input while the window is open. Apply again to send it. Use **Lock editing** when done. If interrupted, read again before continuing. Some changes may already be on the module.

**Offline** saves trigger edits in the local project. Missing inputs start with example settings. Connecting reads the hardware values. Kit versions contain kit data only. See the [Roland MIDI specification](https://static.roland.com/assets/media/pdf/TD-27_MIDI_Imple_eng04_W.pdf) for trigger banks, analog and digital inputs. Hardware tests are pending.

![Sensitivity and velocity measurements with a simulated split input](docs/sensitivity.png)

### Recover a sound or isolate a groove

- In **Kit versions**, search by version, kit name or date. Use **Named only** to hide automatic snapshots. Offline, choose **Compare** on a local or shared version to bring back just the snare tuning. Use **Copy sound** to send that pad to several offline kits. The selected version stays read-only. Cancel to return to the filtered list.
- During groove playback, use **M** or **S** to mute or solo kick, snare, hi-hat, toms, cymbals and other hits. The mix applies to this take's playback. Groove and MIDI exports keep all events.

### Share kit history between home and rehearsal

1. Open **Tools → Kit versions** on your home PC. If your Studio folder is already in OneDrive, choose **Sync history**. Otherwise use **Choose folder…**, select your synced Studio folder and confirm **Use folder and sync**. This changes the folder for kits, layouts, set lists and VSTi presets as well. You can copy missing Studio files. A folder change elsewhere pauses history sync.
2. The first sync includes existing named and automatic snapshots for **all** kit numbers on this PC. New checkpoints are saved locally and then published in the background. Every version gets a separate file in `KitVersions`. Versions with the same name can coexist. Only the kit settings and version details travel with the file.
3. Wait for OneDrive and repeat setup on the laptop, choosing the same synced folder. For offline use, select **Always keep on this device** for `KitVersions` in Explorer. Open the same kit number and **Kit versions**. **Refresh** picks up new files and retries pending uploads. “Local + folder” confirms the local folder copy. Check OneDrive for transfer status.
4. **Restore** backs up the current kit and restores the selected version offline. With a module connected you can browse and export a `.td27kit` file. Disconnect to restore. A sync never changes the active kit or writes to the module.

The shared folder keeps its copies when local history rolls over or you remove a local version. The 30-snapshot limit applies to automatic local versions. Pending uploads survive that limit and retry on restart. The folder archive can grow over time.

![Kit versions from this PC and the shared folder](docs/versions.png)

### Prepare a set

Use **Tap tempo** in a song to enter BPM, then apply and save the list. In **Sync → Compare**, review changes to the order, kit numbers, names, notes and BPM before loading. In **Soundcheck**, expand missing velocities by pad, filter **Problems only** or save the **Full report (.txt)** with every song. On stage press **J** to jump to a song, **↑ / ↓** to browse, **Enter** to switch or **Esc** to cancel. The pedal pauses while the picker is open.

1. Edit each row with the pencil under **Set Lists**. Song titles, BPM and stage notes follow the row through drag, move and undo, including consecutive songs with the same kit.
2. **Sync** saves or opens a named `SetLists/*.td27set` in the Studio Files folder. Choose your synced folder on both PCs and wait for OneDrive. Save the kit files and VSTi links separately. The file holds the list name, kit numbers and cues. Open it offline before transferring the list to the TD-27. If the name and order already match the connected list, load just the cues locally.
3. **Soundcheck** inspects each unique kit once and reports each song. It checks primary pad assignments, local user-sample slot references and linked preset files without launching plug-ins or switching kits. **Read kits** queries the module when connected. Check the boxes to require VSTi on every song or inspect all eight preview velocities. Audition the actual TD-27 samples, plug-in libraries and audio outputs separately.
4. Save any VSTi edits. Open **Stage** and press **Start** to select the first step and recall its linked preset when automatic recall is enabled. **Space**, **→** or **Page Down** advances. **←** or **Page Up** goes back. **Esc** cancels learning or exits full screen. BPM is a cue. Read-only mode changes the PC selection only. With live editing enabled, selecting a row sends a Program Change.
5. Under **Learn MIDI**, strike a dedicated note or press a MIDI footswitch on the active input. The switch is local to this PC. Use a momentary CC that crosses 64 and returns below 64. CC 4, 16, 17 and 120–127 are excluded. The learned switch is reserved for Next in the editor's VSTi path during Stage. The learning hit and the module's own sound can still be audible.

![Stage mode with two songs using the same kit](docs/stage.png)

## Play and edit offline

1. Run `TD27-Editor-win-x64.exe` on Windows 10 or 11 x64. The .NET runtime is bundled. The app uses the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
2. Click a drum or press **Space**. Use **Esc** to stop long sample previews. In the inspector choose Main or Sub, open the sound name, then search by name, group or sample number. Enable the sub instrument to hear a second layer. Change velocity to test fades and switching.
3. Drag a dial horizontally. Click the value below a dial or next to a slider to enter a number. The A/B button stores A on the first click and lets you edit B. Click again to swap versions. Switching kits clears A/B and undo history.
4. Save a single kit with **Ctrl+S** or select **Library → Save workspace**. Local edits also persist on this PC. Back up files separately before clearing the app profile. For a shared copy, choose **Library → Kits & layouts**.

Factory names and instrument IDs are lookup data. Offline demo kits have illustrative settings. The editor ships without Roland audio. It can play stereo recordings you make from your module. Where no matching take exists, the normal synth or local user sample preview applies.

## Monitor the TD-27 through another interface

1. Install the [Roland USB driver](https://www.roland.com/global/support/by_product/td-27/updates_drivers/). Set **SYSTEM → USB AUDIO → VENDOR** on the TD-27 and power-cycle after a change. Plug the headphones into your other interface.
2. Unload the VSTi. Open **USB Audio → Monitor** in the status bar. Choose the TD-27 recording endpoint exposed by Windows. Use the stereo MASTER return, normally 1/2. Pairs are relative to the selected Windows endpoint. If the driver exposes a separate stereo MASTER device, select 1/2 there.
3. Choose a separate ASIO interface, for example Focusrite USB ASIO, and the stereo pair feeding your headphones. A Windows WASAPI playback device is also supported. Start quietly and click **Start monitoring**. The meter shows the input before listen gain. Closing this panel keeps monitoring active. **Stop monitoring** releases both devices.
4. Use **Connect MIDI** to read the active kit. With USB monitoring on, clicking a pad sends a note even in read-only mode. Parameter edits still require live write permission. The module synthesizes the sound and its analog output routing stays unchanged. Keep speaker volume low and avoid returning the monitor mix to the input.

Monitoring uses a shared Windows capture endpoint, a stereo buffer and sample-rate conversion for independent clocks. It is designed for auditioning. If the TD-27 input is missing, check Windows recording devices, access for desktop apps and the Roland driver. If ASIO is busy, close the other client or choose a separate WASAPI output. For USB routing see the [TD-27 Reference Manual, p. 59](https://static.roland.com/assets/media/pdf/TD-27_Reference_eng02_W.pdf).

## Record missing hits across several kits

1. Connect the TD-27 via MIDI and USB audio. On the module, enable **SYSTEM → MIDI → BASIC → Program Change Rx** and match the global MIDI channel in the editor. See the [Roland MIDI Implementation, p. 4](https://static.roland.com/assets/media/pdf/TD-27_MIDI_Imple_eng04_W.pdf). Live write permission can stay off.
2. Open **USB Audio → Batch capture**. Choose the module's MASTER return. Click **Read names** to fetch the 100 kit names without switching kits. Search by name or number, check individual slots or use **Select shown**. Filtering keeps earlier selections. Check the full list of numbers before starting.
3. Click **Calculate**. The editor reads the selected kits without switching kits, striking notes or starting a recorder. A large selection can take several minutes to read. **Cancel** leaves the selection intact.
4. Review the totals and expand **Estimate by kit**. A sound is a zone needing at least one new velocity. Five identical snare heads can need only one sound and eight hits in total. With three velocities missing, that same sound needs three hits. The editor checks the existing library and simulates reuse between the selected kits in order.
5. Stop music, MIDI thru and click. Turn down the listening level. Confirm **Record missing hits** or **Reuse recordings**. If everything is already present, the editor shows zero work and leaves Start disabled. Leave the pads and module controls alone during the run.
6. The editor visits the checked slots in numerical order using MIDI Program Change. It verifies the active kit and reads its settings before planning. It checks all playable primary zones for missing velocities and includes matching recordings from earlier in this run. A complete kit needs no new hits. Batch capture never forces a replacement. **Time left for all kits** counts down once a second during capture. It includes the remaining slots, library updates and the return to the original kit. The smaller timer is for the current kit. Both estimates adjust to the actual time needed to verify and save hits. A retry can increase the estimate.
7. **Stop after take** keeps completed WAVs. Recalculate and start the same selection again to fill gaps. Expand the result summary for each kit's new, reused and missing hits. A rejected switch or an unexpected kit change interrupts the run. The editor attempts to return to the starting kit when the connection and active slot are still verified. Check the final status before playing.

### What the estimates include

- The run time starts after confirmation. It includes the recording windows, observed MIDI read speed, kit switches, verification and the return to the original kit. Device response times, disk activity and retries for silent hits can change the total.
- Extra space covers 16-bit stereo WAVs, headers and new kit snapshots. The selected Windows input supplies the sample rate. When unavailable the estimate explicitly assumes 48 kHz. Existing WAVs use their measured file sizes. For the default folder on local NTFS the editor expects hard links and shows the extra space for fallback copies. Custom folders always budget for independent copies. Actual size varies with the trimmed onset and file system allocation.
- The storage check includes a 128 MiB reserve and per-kit recording headroom. It blocks a start with insufficient space. Changing the selection or audio input requires a new calculation. The editor checks each kit again before capture and stops if the kit changed or different velocities would have to be recorded.

## Record only the active kit

- From **USB Audio → Auto capture**, choose the module's MASTER return. Keep intended effects on. Stop music, the metronome and MIDI thru. Check the level first with **One zone**. Select **Whole kit · fill missing takes** to complete the current kit. Recording starts only on confirmation. You can capture with monitoring off.
- The editor reads the active kit again and triggers its assigned notes at velocities 16, 32, 48, 64, 80, 96, 112 and 127. Up to 24 primary zones include separate split rims. Disabled, ambiguous and muted assignments or intentionally silent layers are skipped. Alternate articulations such as closed hi-hat and cross-stick are outside the primary zone set. Each take contains the stereo mix with both layers and active processing. Single-kit capture sends no parameter writes or kit changes.
- Leave the kit idle. A kit change, an incoming strike, clipping or a failed read interrupts the run. Silent takes are retried once. **Stop after take** keeps completed files. A new run can fill gaps. Use the explicit re-record options when replacing takes, for example after changing USB gain or the audio in a user sample slot.
- **Offline library** plays individual velocities through the Windows default output. Disconnect MIDI and use **Open kit offline** to load the recorded settings in their original local slot. Confirm before replacing an existing offline kit. Pad hits use the nearest recorded velocity with matching zone settings. Editing a zone leaves compatible recordings available on the other pads.
- **From rehearsal to home and back.** Record on the laptop, then use **Open kit offline** at home. Save your edited kit in **Library → Kits & layouts**. The steps below cover transferring it straight to the selected module slot.
- By default, stereo 16-bit WAVs and recorded kit settings live in `%LOCALAPPDATA%\TD27-KitStudio\KitPreviews\v1`. File exports and the 500 user-sample slots are separate. The editor compares stored kit settings. It cannot detect changes to external routing or the audio inside a user sample slot. Long tails can be cut at the 3.7 or 7.8 second capture window. These are isolated hits, without real-time modelling of interacting pads.

### Use the same offline recordings on two PCs

1. On the laptop, open **USB Audio → Offline library → Choose folder…**. Select a dedicated local folder, for example `OneDrive\TD-27\Offline Sounds`. You can create it in the Windows picker. The selected folder itself is the library root.
2. To bring previous recordings along, tick **Copy missing recordings** before confirming **Use folder**. Files already at the destination are skipped. The original library remains intact. If a copy stops early, repeat it to fill the gaps. **Use default** returns to the original location.
3. On the home PC, choose the same synced folder and confirm. Each PC remembers its own path. In Explorer, right-click the folder on both PCs and choose **Always keep on this device**. Wait for sync before switching computers. Record on only one PC at a time.
4. The editor scans on startup. If already open, use the refresh arrow at the top right of **Offline library**, then choose **Open kit offline**. If the drive is disconnected or takes are online-only, reconnect or download them and refresh. A failed folder switch leaves your previous selection active.

The folder includes recorded settings and WAVs. The recording folder and the library of edited kits and layouts have separate settings. They can point to the same folder. A sync service such as OneDrive handles the transfer. Choose a folder you trust and check who has access. Custom folders store independent WAV files for portability. The space estimate covers the local drive. Check your cloud quota separately.

### Save edited kits and layouts for rehearsal

1. On each PC open **Library → Kits & layouts → Choose folder…** and choose the same local OneDrive folder. Each computer remembers its path. You can reuse the recording folder. The default is `%LOCALAPPDATA%\TD27-KitStudio\StudioFiles`. When switching, you can copy missing readable files from both tabs. Originals and existing destination files stay intact.
2. On the home PC, edit the kit, give the file a name and click **Save as new** on the **Kits** tab. To update an existing copy, select it and confirm **Overwrite**. Your working edits still save locally. Saving to the folder is explicit. **Copy local kits** adds all complete slots from your offline workspace, including any demo kits you opened. Existing names are skipped. Existing editor exports can also be placed in the `Kits` subfolder.
3. On **Layouts**, save the current layout or copy your saved local layouts. To share one specific preset, select it under **Layouts** and click **Kits & layouts** there. Each `Layouts/*.td27layout` stores pad positions, sizes, names, colours, handedness, input zones and splits. Choose **Load layout** on the laptop. Layouts apply to the editor on that computer. You can attach a VST3 preset. Audio and MIDI device settings stay local.
4. Let OneDrive finish syncing before changing computers. Mark the folder **Always keep on this device** on both PCs. Reopen the dialog or refresh it using the arrow. A file changed since the list was read must be refreshed before opening or replacing it. Avoid editing the same file on two unsynced computers. **Open offline** loads a `.td27kit` into the selected local slot after confirmation.
5. To write to the module, first make a full SD backup including user samples. Connect via USB MIDI, read a spare target kit and enable live editing. In **Library → Kits & layouts**, select the file and choose **Transfer to this slot**. Check both confirmations. The editor saves a recovery copy and verifies the result by reading the slot back. Only the kit settings and sample references are transferred. Load any required WAVs separately in the matching user slots.

### Update only the changed sounds

**USB Audio → Auto capture** starts in automatic mode. With no previous version, start or resume the current kit. After an edit, **Automatic · changes only** compares the active kit against earlier recordings from the same slot. Check the listed zones, reasons, number of strikes and estimated duration. Click **Record changes** and confirm. The editor will not trigger notes while you turn a knob.

- A new snare head voice or tuning normally takes eight hits. A change to the shared pad compressor includes the rim. Split inputs keep independent voice settings. A shared master EQ, compressor, room or overhead change can affect all playable zones.
- Names, subtitles, kit colour and edits to a disabled sub layer do not require new strikes. **Reuse recordings** can save a matching version silently. Equivalent takes from older versions, including 0.17.0, are matched by zone and velocity. The default folder can use hard links on supported drives. Re-recording in the editor replaces a file atomically and leaves older versions intact. Avoid editing cached WAVs in place.
- **Whole kit · fill missing takes** includes unrelated gaps in partial kits. **One zone · record again** and **Whole kit · record again** force a fresh capture. Use these after external routing or gain changes, or after replacing a sample in the same slot. The comparison covers settings visible in kit data and cannot hear a changed audio source.

### Reuse recordings across kits

If five kits use the same snare head with the same sound settings, record its eight velocities once. The rim is checked separately. For each velocity, **Auto capture** prefers the current recording, then earlier versions of this slot, then the newest compatible recording from another kit. A partial set of hits can come from several sources.

- Expand **From other kits** to see each zone, source kit and number of hits. If all requested hits are available, **Reuse recordings** verifies the active kit over MIDI and saves the selection without starting an audio recording. Offline pad playback can already use these hits before saving.
- The same zone must resolve unambiguously in both kits. The comparison covers the internal instrument, active layers, tuning, mix, pad settings and effects including the master chain. Different kit names, unrelated pads and inactive controls such as a bypassed pad EQ can differ.
- The editor skips cross-kit reuse for user-sample voices and for tempo-synced effects without a matching fixed kit tempo. Keep the module and recording path consistent. Choose **Record again** if the input level, routing or module has changed.

## Play a live VST3 instrument

1. Click **VSTi** at the top. Select an installed Windows x64 VST3 instrument or use **Browse**. The list shows module files and bundles. Some contain only effects and cannot be played. Loading runs native code in a separate process with your Windows account's permissions. Only load trusted plug-ins.
2. To play without hardware, keep the default input and click pads on screen. For an electronic kit, choose its **MIDI input** here. This input opens without an output or a TD-27 handshake. If you already use **Connect MIDI**, the instrument shares that port, including in read-only mode. Connecting through the editor replaces a separate performance input.
3. Choose a stereo output. Start with **WASAPI · Windows default** at low volume. You can also select an installed ASIO driver. The ASIO driver controls its buffer. The WASAPI buffer target is a request, not a latency measurement.
4. Click **Load instrument**, then **Test snare**. Use **Open plug-in** to pick sounds and set the drum map in the instrument's own window. Close the setup dialog to play the drum graphic. Closing the plug-in window leaves audio running. Choose **Panic** to silence playback until the next host note. **Unload** releases the instrument so you can change devices.

Hardware notes, velocity, controller input including CC4, pitch bend and pressure reach the host without a round trip through the web view. Controller response and cymbal chokes depend on plug-in support and mapping. Screen hits use the current kit's MIDI notes and channels. While an instrument is active they trigger it exclusively. The plug-in has its own sound controls and sample library. The TD-27 inspector and mixer still edit TD-27 kit data. Live hosting supports one instrument at a time and uses the first stereo pair. VST2 DLLs are unsupported.

![Setting up a live instrument](docs/live.png)

### Compare NAudio and Universal Host

The Windows download includes **NAudio**, the default host. The optional **Universal Host (C++)** is distributed separately for private testing. If you have it, place `VST3-Host.exe` next to the editor. Open **VSTi** and refresh the list. Only use a trusted build. Each host runs in its own process with one active VST3 instrument.

1. Pick a host and load an instrument. Open **Host latency · A/B**. Play a pattern and wait for the **Hits** count to update.
2. Select **Unload**, switch hosts and load the same plug-in and preset. Keep the same MIDI and audio devices. Check the actual sample rate and frames per block. Identical buffer targets can produce different block sizes.
3. Compare the **Mean** and **Max** in milliseconds. Each reading covers positive note-ons from the editor's MIDI bridge to their scheduled sample in the audio block. Trigger detection, USB transport, plug-in processing, driver buffering and speaker output are outside this interval. Reported plug-in and output delays appear separately in samples. A dash means unavailable.

Both runs remain visible in this editor session. Loading a new instrument resets the selected host's run. A local layout saved with **Save VSTi settings** also remembers the host. Layouts without a host field use NAudio. Layouts saved with the previous Lab Player now request Universal Host using the original VST3 preset. If the companion is missing, the current instrument keeps playing.

## Save and recall layouts

Open **Layouts** above the drum graphic, type a name such as **Rehearsal** and click **Save**. Move or remove a few pads, then save a second copy called **Live**. Highlight a layout to preview it. **Load layout** activates it. **Previous layout** lets you return to your last setup. **Original** has three toms and three cymbals. **Extended** has five of each. Both include a separate hi-hat, kick and snare.

Copies include pad counts, names, positions, sizes, mirror setting, cymbal finish and input zones. Edits affect your working copy. You can rename, overwrite or delete your own snapshots. The built-in presets are protected. When opened from **Arrange** or **Kit layout**, loading replaces the draft until you choose **Apply layout**. A named copy saved there stays in the library even if you cancel the draft.

### Recall an instrument with a layout

1. Open **VSTi**, select your installed instrument and choose **Load instrument**. To start from an existing trusted `.vstpreset` file, select its instrument first, then choose **Load preset**. The host checks the plug-in class.
2. Choose a kit in the plug-in, wait for the samples to load and close its window. Leave the instrument running. Open **Layouts**, check **Save VSTi settings** and save **Live**. For an existing layout choose **Overwrite**. The editor saves the current pad layout and the state the plug-in supplies, including its kit selection when supported.
3. Choose **Live → Load layout** to recall it, even if the pads are already in the right positions. Inside **Arrange** or **Kit layout**, recall waits for **Apply layout**. A preview, an app restart or loading a layout without a VSTi leaves the instrument alone. Save current changes before switching. Loading a linked layout restarts the instrument and can take time. Save between songs, as capture can briefly interrupt the audio.

The working layout applies across TD-27 kits on this PC. Use **Kits & layouts** for portable copies. Local VST3 snapshots and device choices live in `%LOCALAPPDATA%\TD27-KitStudio\Instruments`. They stay separate from the editor's kit files and module settings. Keep the plug-in and its sample libraries installed. The saved audio output must be available. A connected TD-27 takes priority over a separate MIDI input. Missing or ambiguous MIDI inputs fall back to screen pads. A muted active host remains muted on recall.

### Switch Superior Drummer 3 presets by kit number

1. Select an editor kit, for example **001**. Open **VSTi**, start Superior Drummer 3, open the plug-in and choose the sound. Wait for the samples to load. Leave the instrument running and choose **Kit presets → Link current preset**. Repeat for **002** and other kit numbers. The green keyboard icon marks linked slots.
2. Leave **Load preset on kit change** on. Choosing another kit in the list, with the arrows or from a set list recalls its preset. The pad layout, inputs and splits stay in place. A kit without a link keeps the current sound. Selecting the same number again leaves edits alone. **Load** explicitly restores the saved version. **Update preset** saves changes and the trash icon unlinks that number only.
3. Before switching, save any plug-in edits you want to keep. From 0.27 the built-in NAudio host and Universal Host 0.2.0 load linked kit presets into the same running instrument. Its editor, audio device, MIDI input, level and timing counters stay open or retain their values. The first launch, a different plug-in or an older host still requires a start. During a change the output can briefly go silent and hits can be missed while the plug-in accepts its state. Allow extra time for new samples. You can turn off automatic recall on this PC. Startup, browsing files and USB recording do not launch the instrument. Loading a layout with its own VSTi still recalls that preset. The next linked kit change takes over.
4. On both PCs use version 0.26 or newer, the same kit numbers and the same **Library → Kits & layouts** folder. Sync **KitPresets** and **Instruments** and keep them available offline. Confirm the trusted local plug-in and folder on first use. Both PCs need compatible plug-ins, licences and libraries. Audio and MIDI devices remain local.

The link belongs to slot 001–100. Renaming a kit or replacing its contents keeps that slot’s link. Copying a kit to another number leaves the destination link as it was. A single `.td27kit` file contains no VSTi data. No preset is sent to the module.

**Before a live set**, let the first kit load, confirm the local plug-in and try your actual transitions. Check **VSTi → Kit presets** for the host's switching mode. Keep the OneDrive files available offline. The editor checks only the selected slot on a switch. It verifies the preset and plug-in class before handing off the state. If several kits are selected quickly, the latest queued selection wins after any in-progress state change. SD3 keeps processing silent blocks while accepting the new preset. The loading indicator ends when the plug-in accepts the preset. It cannot measure background sample loading.

### Preload the next set-list preset

1. Link the presets as described above and leave **Load preset on kit change** enabled. Use NAudio or Universal Host 0.4.0 or later for natural cymbal tails. Open one linked kit to approve the trusted folder on each PC.
2. Choose **Set Lists → Preload VSTi**. Press **Start** or ▶ on any row. This first selection recalls the linked preset even if that kit is already selected. Save edits first. The switch defaults to off and is remembered on this PC.
3. The current row is orange. **Kit 003 · Preset ready** means the second instance has accepted that preset. Use **Next**, **Space** or ▶. MIDI Program Change can also advance to the next matching entry. Choose the row explicitly to distinguish repeated kit numbers. Consecutive repeats keep playing the same kit.
4. Switch when **Preset ready** is green. New hits immediately go to the prepared instance. Under **Previous kit ringing out**, the previous stereo mix continues, including cymbals and room sound. When it finishes, the editor prepares the next different kit. At the end of the list or with preloading turned off, it releases the spare instance after the tail.

The host listens to the outgoing instrument alone. New hits and the master volume do not affect detection. The slot is free after 400 ms continuously below −72 dBFS. To prevent a continuous noise floor from blocking the set, a 30-second limit includes a 300 ms fade at the end. **Esc** in the set list silences both kits.

If you switch again during a tail, the next kit has not yet been prepared. Ordinary recall can briefly interrupt the current kit. A pending preload finishes before an early selection takes effect. If a link changed or preparation failed, the usual recall applies. Unlinked steps keep the current sound. Universal Host 0.3.0 still preloads with a hard cut.

Allow RAM and CPU for two instruments during the overlap. Test your own transitions on the target device before performing. The audio device stays open. Reopen the plug-in window under **VSTi** if it closes. SD3 may still stream samples after accepting a preset. The indicator cannot verify every sample or guarantee gapless playback. A confirmed MIDI change can activate standby before the editor finishes fetching TD-27 parameters. Live writes still require the regular module confirmation.

### Recall a VSTi kit from OneDrive with a layout

Use version 0.25 or newer on both PCs. A shared layout can start the installed drum instrument with the captured kit, including a Superior Drummer 3 kit.

1. On the home PC, load the plug-in under **VSTi**, pick the kit in the plug-in and wait for it to finish loading. Leave it running. Open **Library → Kits & layouts → Layouts**. Choose **Active** in **VSTi preset to save**, name the layout and click **Save as new**. To replace a shared version select it and confirm **Overwrite**.
2. To export an existing local layout with its saved instrument, select the local layout, open **Kits & layouts** there and choose **Local layout**. For several layouts use **Copy my local layouts → Include linked VSTi presets**. Bulk copy skips existing names and unavailable linked presets. For a name already in the folder, use **Overwrite**. **Keep saved VSTi** preserves the selected file’s preset when updating pad positions. **Pads only** omits the link.
3. On the laptop, install the same compatible VST3 and required sound libraries. Set up the desired host, audio output and MIDI input for that instrument under **VSTi** and load it once. These choices, latency and volume belong to this computer. Without a local profile, a unique installed match offers NAudio and the Windows default output. For live playing connect MIDI or select the correct MIDI input. Stop USB monitoring before recalling a VSTi.
4. Choose the same synced folder and keep it available locally. Wait for sync. In **Library → Kits & layouts → Layouts**, refresh and select the saved layout. Leave **Load VSTi preset** checked and click **Load layout**. Confirm the local plug-in and trusted folder on first use. A successful recall remembers this pairing on this PC. Later loads restore the preset automatically. Save unsaved plug-in changes before switching and allow time for samples to load. Uncheck the box to load just the pads.
5. The shared folder holds a `Layouts/*.td27layout` reference and a verified `Instruments/*.vstpreset` file. Keep both subfolders together. The editor checks the preset contents and plug-in class before handing a local copy to the host. Identical preset files share storage. Replacing a link keeps older preset files because other layouts can still reference them. Preset size is limited to 128 MiB. Only use trusted files. Each plug-in decides which settings and sample references it stores. Its installer, licence and external sound libraries are separate. No preset is sent to the TD-27.

![Preview of a saved rehearsal layout](docs/layouts.png)

## Match the pads to your kit

Drag any pad directly on **Drum Kit**. The editor saves its position when you release it. Press **Esc** during a drag to cancel. A short click still plays a preview.

Open **Arrange** under the drum graphic for a larger view from the drummer's seat.

- Use **+ Tom** or **+ Cymbal** to add a pad. Select a pad and use **Remove pad** or **Delete** to take it out of the picture and layout mixer. Its sound data stays intact. The editor supports 0–6 of each type plus kick, snare and hi-hat. You can move and resize those three as well.
- Drag a pad or select it in the list if it is behind another pad. Use the arrow keys to fine-tune its position. Hold **Shift** for larger steps. **Pad size** changes the graphic only. Choose graphite or bronze cymbals.
- **Undo** or **Ctrl+Z** reverses changes in the dialog and can undo the last direct drag. **Reset positions** restores the suggested positions and sizes while retaining names and routing. Choose **Apply layout** to save or **Cancel** to discard changes made in the dialog.

![Arranging a five-tom kit and resizing Tom 5](docs/arrange.png)

Use **Kit layout** to rename pads, change their physical inputs and zones, or mirror the kit for a left-handed player. Picking an occupied zone swaps assignments. Check the suggested input of each newly added pad. The **3 + 3** and **5 + 5** presets replace both positions and assignments when applied.

Open **Kit layout → Inputs · 2× Mono** to map a cable. Choose **1 pad** to use all zones of one pad or **2× Mono** for a compatible analog splitter. Set A (Head/Bow) and B (Rim/Edge) independently. Choose a pad on a free input to move it. When both sides are occupied, move one pad before switching back. Apply the layout or save it by name to keep even a partly assigned split. The kick, snare and hi-hat stay fixed. The ride input keeps its three zones. The map describes wiring and never configures the module's trigger type or rewrites kit sounds.

![Choosing an input and assigning two mono pads](docs/inputs.png)

The 5 + 5 preset illustrates two mono pads sharing one stereo input. Its assignments are examples. Verify your actual wiring.

| Playing surface | Initial input |
| --- | --- |
| Tom 1, 2, 3 | Tom 1, 2, 3 Head |
| Tom 4 | AUX 1 Head |
| Tom 5 | AUX 2 Head |
| Crash 1 and 2, Ride | Crash 1 and 2, Ride Bow |
| Crash 3 | AUX 3 Head |
| Cymbal 5 | AUX 2 Rim |

![Pad mapping with a split input](docs/layout.png)

### Learn all pads in one pass

Connect both TD-27 MIDI ports and read the active kit. Choose **MIDI Learn → Learn all pads**. Play the orange pad once, then follow the next prompt. Start with kick and snare, then the toms, hi-hat and cymbals in your layout. Completed pads turn green. Allow about half a second between strikes so a rebound cannot advance the sequence.

**Voice prompts** are on by default for the guided run. The editor speaks one pad name at a time, including custom labels. If you miss a cue, it repeats once after eight seconds. When you reach the review, the voice asks you to check the inputs. You still decide when to apply them.

Choose **Auto** to follow the interface language or select **Deutsch** or **English** independently. Adjust the voice volume and press **Listen** to hear the selected pad, even offline. The editor remembers these settings on this PC. Speech uses an installed Windows desktop voice and the default Windows speech output. If your headphones are connected to the module, make sure you can hear Windows audio there. Muting or exiting the run stops prompts. You can continue visually if a voice is unavailable.

![Guided MIDI Learn with Tom 5 highlighted and hi-hat next, simulated input](docs/sequence.png)

- **Skip without touching the computer.** Once the kick has been identified, play three distinct kick strokes within 1.9 seconds. **Skip** and **Back** are also available on screen. Ambiguous notes and repeated inputs leave the prompt on the same pad.
- **Review once.** Check all changes, including any skipped pad moved by a swap. Choose a cable type for a new rim or edge if prompted. Use the circular arrow to repeat a single step.
- **Apply inputs** checks the active kit and captured notes again before updating the working layout. **Discard run** leaves it unchanged. If you started from **Kit layout**, apply that draft too. Save the named layout again to retain your changes. MIDI Learn never writes to the module.

### Identify a pad by striking it

1. Use **Connect MIDI** with the TD-27 input and output and the correct global channel. Stay in read-only mode and select the active module kit. A standalone performance input cannot read the kit map.
2. Click **MIDI Learn** below the drums, select a pad in the picture and strike that pad on the real kit. The screen pad is silent in this window. For overlapping pads, use the list. The result shows the detected input, zone, channel, note and velocity.
3. For a split, test each pad separately. A is Head/Bow and B is Rim/Edge. A rim note can mean either a normal rim or a second mono pad. If the split is new, choose the matching cable arrangement. An occupied input shows the proposed swap.
4. Choose **Use input** to update the working layout, then click another pad. If you started from **Kit layout → Learn**, finish with **Apply layout**. Save or overwrite a named layout to keep the mapping with it.

![MIDI Learn showing the two assignments in a proposed swap with simulated MIDI input](docs/learn.png)

A [TD-27 Note On](https://static.roland.com/assets/media/pdf/TD-27_MIDI_Imple_eng04_W.pdf#page=6) carries a channel, note and velocity. The editor reads the active kit's MIDI table and checks the match again before applying a change. If multiple zones share a note on the same channel, the editor lists them and leaves the assignment unchanged. If a strike sends no note, check MIDI transmit, the pad's note setting and your splitter, or map the input by hand. Keep other MIDI sources quiet while learning.

A layout change affects the view only. It cannot change wiring, split a trigger electrically, or create an independent third zone. Split pads have separate sound and volume controls. Input compression and trigger settings are shared.

## Use the editor

| Page | Controls |
| --- | --- |
| Drum Kit | 100 slots, favorites, 24 zones, Main/Sub, V-Edit, transients, sends, kit tempo, naming and copying to the offline workspace |
| Mixer | Layout or physical zones, pan, level, room, overhead and MFX sends. Mute and solo affect offline audition only. |
| Effects | Pad EQ and compression, three MFX slots with 30 types, room, overhead, master EQ and compression. The EQ curve is a visual approximation. |
| Set Lists | 32 lists of up to 32 kit numbers. Drag to reorder, rename or copy lists between the module and offline workspace. A list transfers references only. |
| Samples | Local WAV library, waveforms, trimming, normalization, mono conversion, slot notes, preview, ZIP and SD export |
| System | Eight trigger banks, analog and digital pads, kit MIDI notes, gate times and channels, outputs, click, USB and mix input levels |

![Mixer with separate channels for split zones](docs/mixer.png)

## First connection

1. On the TD-27 make an SD backup using **SYSTEM → SD CARD → SAVE** with **With User Sample** enabled. Verify your firmware is 2.x. Do not update or reset the module for a test.
2. Connect USB COMPUTER or use MIDI IN and OUT through a bidirectional interface. Close other software holding the ports. See [Roland drivers](https://www.roland.com/global/support/by_product/td-27/updates_drivers/) for VENDOR USB mode.
3. Under **SYSTEM → MIDI → BASIC**, enable MIDI Tx/Rx and Receive Exclusive. Enable Transmit Edit Data for parameter feedback and Program Change Tx/Rx for kit selection. Keep the existing device ID.
4. In **Connect MIDI**, select the correct input, output and global channel. The editor requests identity, current kit number and kit blocks. A port name alone never enables writes.
5. Stay read-only. Compare the kit name, notes and pad assignments. Check feedback with **MIDI Monitor**. If the editor misses a change, reread the page. A different kit selected in read-only mode is inspected without changing the active kit on the module.
6. Only after verifying the mapping, enable live editing on a spare active kit. Start with one change. Move a control, release it and verify on the module. Parameter changes at the hardware rely on the module sending edit data. Full coverage and timing need on-device verification.

Choose a digital pad model manually according to its registration order. Check the module before touching trigger or routing controls. These settings can affect other kits.

### Files and recovery

- `.td27kit` holds one editor kit. Connect and load the destination slot, enable live editing and open **Library → Transfer kit to this slot**. A whole-kit transfer requires a revision-2 identity, confirmation and a fresh read of the target. It keeps one local recovery copy, writes changed parameters and reads back the result. Interrupting a transfer may leave partial changes. Use **Library → Save last recovery copy** to keep the previous state. Individual live adjustments do not create this backup.
- `.td27` holds the loaded workspace. **Read complete module** requests all documented blocks. This can take several minutes. Audio, sample memory and device-specific settings outside the MIDI map require a Roland SD backup. There is no one-click full-module overwrite.
- Import compatible TD-27 v2 `.vdrum` and `.vkit` files from [V-Drum Explorer](https://jskeet.github.io/DemoCode/Drums/) into the offline workspace. Only complete supported files up to 1 MiB with an explicit revision are accepted. Missing Fade End fields in the older format are set to 159 after confirmation. The editor does not write those formats or Roland `.TD0` files.
- Keep WAV originals. Export 44.1 kHz, 16-bit PCM from **Samples** to the card's `IMPORT` folder. Extract a ZIP onto the card first. Use **USER SAMPLE → IMPORT** on the TD-27. Record the assigned U number in the library and choose the matching User Sample on your pad. For filenames such as `U401_Kick.wav`, the editor offers to fill free local slots on import. Existing or ambiguous mappings are skipped. Verify the actual U numbers on the module. MIDI does not carry the WAV files.

## Deutsch

[Windows-Vorabversion](https://github.com/henrikniesler/td27-editor/releases/tag/v0.36.0) herunterladen und die EXE starten. Oben rechts **EN** anklicken. Zum Testen brauchst du kein Modul. Die App speichert die Sprache, deine Aufbauten und deine lokalen Änderungen auf diesem PC.

**Versionshistorie zwischen Zuhause und Proberaum abgleichen**

1. Am Heim-PC **Werkzeuge → Kit-Versionen** öffnen. Liegt der Studio-Ordner schon in OneDrive, **Verlauf abgleichen** wählen. Sonst über **Ordner wählen…** den OneDrive-Ordner auswählen und **Ordner nutzen und abgleichen** bestätigen. Der Ordner gilt auch für Kits, Aufbauten, Setlisten und VSTi-Presets. Fehlende Studio-Dateien kannst du mitkopieren. Bei einem Ordnerwechsel an anderer Stelle pausiert der Verlaufsabgleich.
2. Beim ersten Mal übernimmt der Editor die noch vorhandenen benannten und automatischen Stände **aller Kitnummern** von diesem PC. Neue Sicherungen landen zuerst lokal und dann automatisch als einzelne Dateien im Unterordner `KitVersions`. Gleichnamige Stände bleiben getrennt. WAVs und VSTi-Presets separat sichern.
3. OneDrive fertig synchronisieren lassen. Am Laptop denselben synchronisierten Ordner auswählen und den Abgleich ebenfalls einschalten. Für den Proberaum im Explorer bei `KitVersions` **Immer auf diesem Gerät behalten** wählen. Dieselbe Kitnummer und **Kit-Versionen** öffnen. **Aktualisieren** liest neue Dateien ein und holt ausstehende Sicherungen nach. „Lokal + Ordner“ bestätigt die Kopie auf diesem Rechner. Den Übertragungsstatus zeigt OneDrive.
4. **Wiederherstellen** sichert das aktuelle Kit und lädt den gewählten Stand offline. Bei angeschlossenem Modul kannst du die Versionen ansehen und als `.td27kit` exportieren. Zum Wiederherstellen die Verbindung trennen. Der Abgleich wechselt kein Kit und schreibt nichts ins Modul.

Wenn du eine lokale Kopie löschst oder die Grenze von 30 automatischen Ständen erreichst, bleiben die Ordnerkopien erhalten. Noch ausstehende Sicherungen bleiben bis zum Abgleich lokal erhalten und werden beim Neustart erneut versucht. Das Archiv im Ordner kann daher wachsen.

**Werkzeuge** findest du neben der Bibliothek. Auf kleinen Bildschirmen ist es das orange Symbol mit den zwei übereinanderliegenden Balken.

- **Sound kopieren** überträgt Haupt- und Zweitinstrument, Stimmung, Ausklang, Transienten und Layer in mehrere Offline-Kits. Pegel, Panorama, Pad-EQ, Sends und Kompressor sind optional. Bei 2× Mono bleibt die andere Zone erhalten. Der Eingangskompressor wirkt auf beide Pads. Neue Plätze beginnen mit Demodaten.
- **Kits vergleichen** zeigt die Unterschiede nebeneinander. Wähle die Werte, die du übernehmen möchtest. Abhängige Werte wechseln gemeinsam. Beide Werkzeuge können das eingelesene TD-27 als Quelle nutzen. Die Ergebnisse bleiben lokal, Kitnamen und MIDI-Zuordnungen bleiben erhalten.
- **Kit-Versionen** bewahrt auf diesem PC benannte Stände und bis zu 30 automatische Sicherungen pro Kit auf. Zeitlich nahe Änderungen werden gruppiert. Vor dem Wiederherstellen sichert der Editor den aktuellen Stand. Eine Version lässt sich als `.td27kit` exportieren. WAVs, Setlisten und Plug-in-Presets separat sichern.
- **Groove-Recorder** nimmt am verbundenen Modul oder VSTi-Eingang auf. Aufnahme starten, spielen und auf der nächsten Eins stoppen. Zum Bearbeiten oder Anklicken der Pads minimieren. Länge und Tempo sind einstellbar. Als `.td27groove` speichern und wieder öffnen oder als `.mid` exportieren. Maximal zehn Minuten oder 100.000 Ereignisse. Offline nutzt der Loop die erkannten Zonen des gewählten Kits. Unklare Schläge werden ausgelassen. Ein laufendes VSTi erhält die ursprünglichen Noten, Anschlagstärken, Aftertouch und CC 4, 16 und 17. Die Wiedergabe sendet keine Noten ans Modul.
- **Trigger-Analyse** zeigt die Anschlagstärke je Pad, auch bei geteilten Eingängen. Spiele die Pads einzeln. Wiederholungen innerhalb von 25 ms und deutlich schwächere Treffer auf einem zweiten Pad innerhalb von 12 ms sind Hinweise. Auch Flams und gleichzeitige Schläge können so aussehen.

**Test am Schlagzeug**

Öffne **Werkzeuge → Proberaumtest**. Für den ersten Besuch reichen die Abschnitte 1–3 und 7. Sichere das Modul mit allen Samples auf SD, bevor du live etwas änderst. Wähle ein entbehrliches Testkit. Lass den Schreibschutz für die Prüfungen eingeschaltet.

1. Verbinde das TD-27 und wähle sein aktives Kit. **Schnelltest** prüft neun Punkte. Der Editor liest Kitnummer, allgemeine Kit-Einstellungen, MIDI-Zuordnung und Trigger-Bank zweimal. Ohne sichere Verbindung markiert er die fehlenden Messungen und prüft die lokalen Daten. Die WAV-Anzahl stammt aus dem letzten Bibliotheksindex.
2. **Pad-Test** folgt deinem Aufbau. Spiele jedes Pad mit Abstand leise, mittel und kräftig. Die Sprachführung ist optional. Drei schnelle Kicks überspringen ein Pad. Bei der Kick nimmst du dafür die Snare. Bei einem Split müssen beide Seiten eindeutige MIDI-Zuordnungen haben. Prüfe die Buchsen am Kabel.
3. **Öffnen** führt dich zum jeweiligen Werkzeug. Mit **Test** in der Statusleiste kommst du zurück. Nach der Snare-Aufnahme kannst du in Schritt 3.8 mit **WAVs lautlos prüfen** bis zu acht passende Snare-Fell-Aufnahmen lesen und deren Spitzenpegel prüfen lassen. Den Klang prüfst du selbst.
4. Markiere Sicht- und Hörprüfungen selbst. Die Messung bleibt neben deiner Bewertung erhalten. Ein zweiter Klick hebt deine Bewertung auf. **Protokoll → TXT speichern** exportiert die Vorschau mit Zeiten, System- und App-Versionen, Messungen, Checkliste und den letzten 250 Ereignissen. Notizen und Pad-Namen kannst du ausblenden. Es gibt keinen automatischen Upload.

Das Schließen des Fensters lässt die lokale Protokollierung weiterlaufen. **Test beenden** oder das Beenden des Editors stoppt sie. Beim nächsten Öffnen setzt du die gespeicherte Checkliste auf diesem PC fort. Frühere Messungen sind gekennzeichnet. Speichere das Protokoll, bevor **Neuer Test** die lokalen Ergebnisse ersetzt. Die Prüfungen schalten keine Schreibzugriffe frei und starten weder Kitwechsel noch Aufnahmen. Aufnahme, Übertragung und Kalibrierung bedienst du wie gewohnt selbst.

**Die Checkliste am Schlagzeug bedienen**

**Werkzeuge → Proberaumtest → Sprachführung** liest jeden Schritt mit Anleitung vor. Wähle die deutsche oder englische Windows-Stimme unabhängig von der Sprache der Oberfläche. Der Editor merkt sich den aktuellen Schritt auf diesem PC.

Verbinde das TD-27, lies das aktive Kit und lass die Sprachführung im Vordergrund. Spiele **drei einzelne Schläge auf demselben Pad innerhalb von zwei Sekunden**, etwa 300 ms auseinander. Warte dann auf die nächste Ansage. Snare bestätigt, Kick überspringt, die Hi-Hat-Fläche wiederholt und Tom 1 markiert einen Fehler. In den Menüs unter den Aktionen kannst du die Pads ändern oder Befehle abschalten. Prüfe die Zuordnung nach einem Wechsel des Aufbaus.

- Wirbel, ein vierter Schlag in der Ruhezeit von 550 ms, gemischte Schläge, mehrdeutige Zuordnungen und das Hi-Hat-Pedal zählen nicht als Befehle. Zum freien Spielen die Sprachführung pausieren oder die Pad-Steuerung ausschalten. Drei einzelne Schläge auf ein Steuerpad können eine Bewertung auslösen.
- Nach Schritt 2.5 beginnt bei aktiver MIDI-Verbindung die noch ausstehende Pad-Messung. Folge den einzelnen Spielansagen. Die Checklistenbefehle pausieren während der Messung. Drei schnelle Kicks überspringen ein Pad. Beim Kick-Test nimm dafür die Snare. Danach geht es automatisch im nächsten Abschnitt weiter.
- Ohne MIDI stehen dir die Schaltflächen zur Verfügung. **Werkzeug öffnen** unterbricht die Sprachführung. Mit **Test** in der Statusleiste kommst du zurück. Pad-Befehle bewerten nur die Checkliste oder wiederholen eine Ansage. Schreibzugriffe und Übertragungen bestätigst du gesondert am Rechner. Im TXT-Protokoll erkennst du, welche Bewertungen per Pad erfolgt sind.

**Belegungsplan für den aktuellen Aufbau (0.36.0)**

Öffne **Kit-Aufbau → Belegungsplan** oder klicke auf das Kabelsymbol neben **Kit-Aufbau**. Über **Aufbauten** kannst du direkt im Plan andere Aufbauten ausprobieren. Die Zeichnung folgt den Padpositionen, Größen und der Spielrichtung des Entwurfs. Hauptklänge und MIDI-Noten stammen aus dem angezeigten Kit. Der Wechsel des Aufbaus wählt kein anderes Kit.

- Klicke auf ein Pad oder eine Zeile, um die Verbindung zu markieren. Bei verbundenem Modul und eingelesenem aktiven Kit markiert auch ein eindeutiger MIDI-Schlag das passende Pad. Der Plan sendet keine Änderungen ans Modul.
- Trage offene Kabeltypen unter **Rückseite** ein. Geteilte Eingänge belegst du unter **Eingänge · 2× Mono**. A ist die Spitze (Tip), B der Ring. Ein Zweig darf frei bleiben. Digitale Zuweisungen, Kabelenden und gleichzeitige Treffer am Set prüfen.
- **Drucken** und **PDF speichern** geben den aktuellen Entwurf auf A4 aus. **Aufbau übernehmen** aktiviert ihn im Editor. Unter **Aufbauten** kannst du ihn für später mit eigenem Namen sichern. Eine bereits gespeicherte PDF bleibt eine Momentaufnahme.

Der [Steckplan für Artstar II (PDF)](docs/artstar-ii-kit-100-wiring-de.pdf) zeigt die Buchsen von hinten. In diesem Beispiel teilen sich Standtom und Splash den Eingang AUX 2. Die Belegung gilt für ein eigenes Kit auf Platz 100.

**Ein Pad am TD-27 finden**

1. **Kit-Aufbau → Rückseite** öffnen. Pad oder Triggerbuchse anklicken. Ein eindeutiger MIDI-Schlag markiert den Eingang im Aufbau. Solange du eine Anschlussart auswählst, bleibt die Markierung stehen. Mit einem Klick aufs Pad folgt sie wieder deinen Schlägen.
2. Von hinten gesehen liegen **AUX 3, AUX 2, AUX 1 und CRASH 2** nebeneinander. Der **DB-25-Kabelbaum** sitzt unten. Die Kürzel entsprechen den Kabelschildern. Ein analoges Drei-Zonen-Ride nutzt RD und RDB, eine analoge Hi-Hat je nach Modell HH und HHC. Siehe [Rolands Anschlussplan](https://static.roland.com/assets/media/pdf/TD-27_Reference_eng02_W.pdf#page=10).
3. Die Anschlussart pro Eingang eintragen. **Mono · TS** und **Stereo · TRS** beschreiben die Stecker. Wie viele Zonen spielbar sind, hängt vom Pad ab. Bei unbekannter Verkabelung **Offen** belassen. **2× Mono** zeigt A (Spitze, Head/Bow) und B (Ring, Rim/Edge). Passenden Trigger-Splitter verwenden und die Pads unter **Eingänge** zuweisen. Im erweiterten Beispielaufbau liegen Tom 5 und Becken 5 auf AUX 2.
4. Für digitale Pads die verwendete Buchse **Digital 1–3** wählen. Den durchgestrichenen analogen Anschluss frei lassen. Die Zuordnung auch am TD-27 einstellen. Der Editor kann den Stecker nicht erkennen. **Aufbau übernehmen** und den benannten Aufbau aktualisieren oder als Studio-Datei speichern. Für die Anschlussarten auf beiden PCs mindestens Version 0.33 nutzen.

**Aktives Kit beim Bearbeiten im Blick behalten**

In der Statusleiste **Live-Anzeige** anklicken. Am Titel verschieben, bei Bedarf vergrößern und fürs nächste Öffnen anheften. Auch beim Blättern im Editor siehst du die zuletzt empfangenen Daten des aktiven Modul-Kits. Dazu gehören Kitname, Kit-Tempo oder Global, Kitpegel, Pad, Zone, MIDI-Note, Kanal und Anschlagstärke. Bei mehrdeutigen Noten bleibt das Pad offen. Der Balken zeigt die MIDI-Anschlagstärke.

Für Kitwechsel und Parameteränderungen am TD-27 **Program Change TX** und **Transmit Edit Data** einschalten. Ohne Rückmeldung bleiben die zuletzt gelesenen Werte stehen. Rolands [MIDI-Dokumentation](https://static.roland.com/assets/media/pdf/TD-27_MIDI_Imple_eng04_W.pdf#page=11) enthält keine Übertragung von LCD-Bild, Menüs oder Cursorposition.

**Empfindlichkeit mit Sprachführung einmessen**

1. **Werkzeuge → Trigger-Analyse → Automatisch einmessen** öffnen. Pads auswählen, **Ansagen**, Sprache und Lautstärke prüfen. **Anhören** testet die lokale Windows-Stimme. Offline mit **Probelauf starten** und der **Leertaste** üben. Dabei bleiben Modul und Projekt unverändert.
2. Über MIDI verbinden und die Pad-Zuordnung prüfen. Für digitale Pads die Registriernummer in der Erkennungsreihenfolge am Modul prüfen. Sie kann von der USB-Buchsennummer abweichen. Bei Unsicherheit das Pad abwählen. Roland empfiehlt die Einstellung digitaler Trigger direkt am Modul. Siehe [TrigDigital](https://static.roland.com/assets/media/pdf/TD-27_MIDI_Imple_eng04_W.pdf#page=12).
3. Mit verbundenem TD-27 wird zunächst nur gemessen. Zum Schreiben zuerst ein vollständiges SD-Backup anlegen, **Automatisch einstellen** aktivieren und vor dem Spielen bestätigen. Die Empfindlichkeit gilt für **alle Kits der aktiven Trigger-Bank**. Schwelle, Kurve und Rim Gain bleiben unverändert.
4. Den Padnamen abwarten, dann fünf kräftige, gleichmäßige Einzelschläge spielen. Nimm die Stärke deiner üblichen Akzente. Dreimal schnell die Kick überspringt einen anderen Eingang. Nach jeder Korrektur folgen fünf Kontrollschläge. Am Splitter misst der Editor beide Pads und ändert den gemeinsamen Wert nur, wenn beide dieselbe Korrektur brauchen.
5. Bei sehr schwachen oder ungleichmäßigen Schlägen fordert der Editor eine Wiederholung an. Ab zwei Treffern mit 127 empfiehlt er weniger Empfindlichkeit. Liegt der Median unter 110 und der zweithöchste Wert unter 119, empfiehlt er mehr. Pro Eingang gibt es höchstens zwei Schritte um jeweils 0,5 mit Rücklesen. Markierte Eingänge und leise Schläge anschließend prüfen.
6. **Stopp** lässt bereits gesendete Änderungen bestehen. **Ausgangswerte zurückholen** stellt auf diesem PC am selben Modul, Kit und derselben Bank die Ausgangswerte des letzten Schreibversuchs wieder her. Ursprüngliche Zuordnung prüfen. Nach einem Verbindungsabbruch oder unerwarteten Werten zuerst das Modul kontrollieren. Der Test am echten TD-27 steht noch aus.

**Empfindlichkeit beim Spielen einstellen**

1. TD-27 per MIDI verbinden und **Werkzeuge → Trigger-Analyse → Empfindlichkeit** öffnen. **Per Schlag wählen** anklicken und die Zone einmal anschlagen. Alternativ den MIDI-Test starten und am gewünschten Pad das Reglersymbol wählen. Der Editor benötigt eine eindeutig zugeordnete MIDI-Note. Bildschirm-Pads und laufende Grooves zählen nicht mit.
2. Aktive Bank und Eingang prüfen. Bei digitalen Pads die **Digital**-Nummer nach der Registrierfolge am Modul auswählen. Die MIDI-Note verrät diese Nummer nicht. Die Auswahl bleibt im offenen Fenster erhalten. Zwei Mono-Pads am selben Eingang teilen sich die Trigger-Einstellungen. Beide Zonen einzeln testen.
3. Sechs kräftige, gleichmäßige Schläge spielen. Die Anzeige zeigt den letzten Anschlag, Durchschnitt, Maximum und Treffer bei 127 für die letzten zwölf Schläge. Bei mindestens zwei Treffern mit 127 eine Stufe weniger ausprobieren. Bleibt das Maximum trotz kräftiger Schläge unter 110, eine Stufe mehr testen. Das sind Anhaltspunkte. Leise Schläge und Akzente ebenfalls prüfen.
4. Mit **+ / −** am Bildschirm oder auf der Tastatur in 0,5er-Schritten justieren oder den Regler ziehen. Bei Bedarf **Rim Gain, Schwelle und Kurve** aufklappen. Die Zeit- und Prozentgrenzen in der Trigger-Analyse verändern nur die Auswertung. Du kannst dieselben Anschläge mit anderen Grenzen prüfen.
5. Nach einem SD-Backup die Live-Bearbeitung freigeben, **Am TD-27 übernehmen** wählen und die Änderung bestätigen. Trigger-Werte wirken auf **alle Kits dieser Bank**. Der Editor prüft Bank und Eingang erneut, sendet nur geänderte Parameter und liest das Ergebnis zurück. Vergleiche die nächsten Schläge mit dem bisherigen Durchschnitt und Maximum. **Ausgangswerte** holt je Eingang die erste Messung im offenen Fenster zurück. Zum Senden erneut übernehmen. Danach **Schreibschutz aktivieren**. Nach einem Abbruch zuerst erneut lesen, da einzelne Werte schon geändert sein können.

**Offline** speichert der Editor Trigger-Einstellungen im lokalen Projekt. Fehlen Werte, startet er mit Beispieldaten. Beim Verbinden liest er die Modulwerte ein. Die Kit-Versionen enthalten nur Kitdaten. Der Test am echten TD-27 steht noch aus.

**Einzelne Sounds zurückholen und im Groove hören**

- In **Kit-Versionen** nach Versionsname, Kitname oder Datum suchen und bei Bedarf auf **Nur benannte** filtern. Offline bei einer lokalen oder synchronisierten Version **Vergleichen** wählen und etwa nur die Snare-Stimmung übernehmen. Über **Sound kopieren** lässt sich das Pad in mehrere Offline-Kits übertragen. Die Version bleibt schreibgeschützt. Abbrechen führt zur gefilterten Liste zurück.
- Im Groove mit **M** oder **S** Kick, Snare, Hi-Hat, Toms, Becken und sonstige Schläge stummschalten oder solo hören. Die Auswahl gilt für die Wiedergabe dieser Aufnahme. Groove- und MIDI-Export enthalten alle Ereignisse.

**Für die Bühne**

Im Song mit **Tempo tippen** die BPM bestimmen, dann übernehmen und die Liste speichern. Unter **Abgleich → Vergleichen** vor dem Laden Reihenfolge, Kits, Namen, Notizen und BPM vergleichen. Im **Soundcheck** fehlende Anschlagstärken pro Pad aufklappen, **Nur Probleme** anzeigen oder den **Gesamtbericht (.txt)** mit allen Songs speichern. Auf der Bühne mit **J** die Songwahl öffnen, mit **↑ / ↓** blättern und mit **Enter** wechseln oder mit **Esc** abbrechen. Der Fußschalter pausiert während der Auswahl.

1. Unter **Setlisten** am Stift jeder Zeile Songtitel, BPM und Notizen hinterlegen. Die Angaben bleiben beim Verschieben und Rückgängigmachen am Song, auch wenn zwei Songs dasselbe Kit verwenden.
2. Unter **Abgleich** eine benannte `.td27set` im gemeinsamen Studio-Ordner speichern und am zweiten Rechner nach dem OneDrive-Abgleich öffnen. Die Datei enthält Listenname, Kitnummern und Songangaben. Kits und VSTi-Presets separat sichern. Zum Übertragen die Liste offline öffnen. Stimmen Name und Reihenfolge bereits mit dem TD-27 überein, kannst du im verbundenen Zustand nur die Songangaben lokal übernehmen.
3. **Soundcheck** prüft jedes Kit einmal und meldet Probleme pro Song. Er prüft die Hauptzonen deines Aufbaus, lokale WAV-Zuordnungen und verknüpfte Preset-Dateien. Bei angeschlossenem Modul mit **Kits lesen** die aktuellen Werte abrufen. Optional VSTi für jeden Schritt verlangen oder alle acht Anschlagstärken der Offline-Vorschau prüfen. Die echten Modulsamples, Plug-in-Libraries und die Audioausgabe bitte probehören.
4. VSTi-Änderungen sichern. Unter **Bühne** mit **Start** das erste Kit und bei aktiver Automatik sein Preset laden. Leertaste, → oder Bild ab schalten weiter, ← oder Bild auf zurück. Esc beendet das Anlernen oder das Vollbild. BPM dient als Anzeige. Im Lesemodus wechselt die Auswahl nur am PC. Bei freigegebener Live-Bearbeitung sendet der Editor einen Programmwechsel.
5. Unter **MIDI lernen** eine freie Note oder einen Fußtaster am aktiven MIDI-Eingang anlernen. Der Editor merkt sich den Schalter auf diesem PC. Für CC-Taster gilt ab 64 gedrückt, darunter losgelassen. CC 4, 16, 17 und 120–127 sind ausgenommen. Im Bühnenmodus ist der Schalter für „Weiter“ reserviert. Der Lernschlag und der eigene Klang des Moduls können hörbar bleiben.

**Hosts vergleichen.** NAudio bleibt Standard. Der optionale **Universal Host (C++)** ist separat im privaten Test verfügbar. Falls vorhanden, `VST3-Host.exe` neben die Editor-EXE legen. Unter **VSTi** die Liste aktualisieren, Host und Instrument wählen und spielen. Öffne **Host-Latenz · A/B** und warte, bis die Schlagzahl aktualisiert ist. Wähle **Entladen**, wechsle den Host und lade dasselbe Preset. Vergleiche bei gleicher Abtastrate, Blockgröße und denselben Geräten. Mittelwert und Maximum erfassen die Zeit von der MIDI-Brücke bis zum geplanten Sample im Audioblock. Die hörbare Verzögerung am Kopfhörer hängt zusätzlich von Modul, USB, Plug-in und Audiogerät ab. Mit den VSTi-Einstellungen speicherst du auch den Host im Aufbau. Aufbauten ohne Host-Angabe verwenden NAudio. Aufbauten mit dem früheren Lab Player öffnen ihr vorhandenes Preset im Universal Host.

**Kopfhörer am zweiten Interface lassen.** Am TD-27 **SYSTEM → USB AUDIO → VENDOR** einstellen, nach einer Änderung neu starten und den Roland-Treiber verwenden. VSTi entladen. Unten **USB Audio → Abhören** öffnen. Den Windows-Aufnahmeeingang des TD-27 mit dem MASTER-Mix wählen, üblicherweise 1/2. Als Ausgang beispielsweise **Focusrite USB ASIO** mit dem Kopfhörer-Kanalpaar auswählen. Leise starten. Das Fenster darfst du schließen. Mit **MIDI verbinden** das aktive Kit lesen und ein Pad anklicken. Zum Vorhören reicht bei aktivem Monitoring der Lesemodus. Der Abhörpegel verändert die Aufnahme nicht. Die analogen Modulausgänge bleiben wie eingestellt. Keine Schleife zurück in den Eingang legen.

**Mehrere Kits in einem Durchlauf.** Am TD-27 unter **SYSTEM → MIDI → BASIC** die Option **Program Change Rx** einschalten. Der globale MIDI-Kanal muss mit dem Editor übereinstimmen. Der Lesemodus genügt. Unter **USB Audio → Mehrere Kits** den MASTER-Rückkanal wählen und **Namen lesen** anklicken. Nach Nummer oder Name suchen, Kits anhaken und die Auswahl prüfen. Beim Filtern bleiben auch ausgeblendete Kits ausgewählt. **Vorab berechnen** liest die gewählten Kits aus, ohne das Kit zu wechseln oder einen Ton zu spielen. Das kann bei vielen Kits mehrere Minuten dauern.

**Schätzung je Kit** zeigt neue Sounds, benötigte Anschläge, Übernahmen, nicht spielbare Zonen, Dauer und zusätzlichen Speicher. Ein Sound entspricht einer Zone, für die noch mindestens eine Anschlagstärke fehlt. Gleiche Sounds werden schon innerhalb der Auswahl berücksichtigt. Die Dauer ab Start enthält Kitwechsel, Kontrollabfragen und die Rückkehr zum Ausgangskit. Wiederholungen und die tatsächliche Gerätegeschwindigkeit können sie verändern.

Für Stereo-WAVs rechnet der Editor mit der Abtastrate des gewählten Eingangs. Bei unbekannter Rate kennzeichnet er die Annahme von 48 kHz. Für den Standardordner auf einem lokalen NTFS-Laufwerk kalkuliert er mit Hardlinks und nennt zusätzlich den Platzbedarf bei Dateikopien. Bei frei gewählten Ordnern rechnet er immer mit eigenständigen Kopien. Die Prüfung umfasst 128 MiB Reserve und den benötigten Platz für die nächste Aufnahmesitzung. Bei Platzmangel ist der Start gesperrt. Zum Start Musik, Click und MIDI Thru ausschalten. Leise abhören und **Fehlendes aufnehmen** oder **Aufnahmen übernehmen** bestätigen.

Der Editor prüft die gewählten Kits in aufsteigender Reihenfolge. Er liest nach jedem Wechsel das aktive Kit zurück und ergänzt nur fehlende Anschlagstärken. Passende Aufnahmen aus demselben Durchlauf zählen sofort mit. **Nach Aufnahme stoppen** erhält fertige WAVs. Zum Fortsetzen dieselbe Auswahl neu berechnen und starten. Die Zusammenfassung zeigt die Ergebnisse je Kit. Bei einem unerwarteten Wechsel bricht die Serie ab. Nach Abschluss oder Stopp kehrt der Editor nach Möglichkeit zum Ausgangskit zurück. Vor dem Spielen die Rückmeldung prüfen.

**Restzeit für alle Kits** zeigt während der Aufnahme die verbleibende Zeit für den gesamten Durchlauf. Die kleinere Anzeige gilt für das aktuelle Kit. Beide Werte aktualisieren sich jede Sekunde. Die Schätzung berücksichtigt die übrigen Kits, das Aktualisieren der Bibliothek und die Rückkehr zum Ausgangskit. Langsames Speichern oder Wiederholungen können die Restzeit erhöhen.

**Nur das aktuelle Kit aufnehmen.** Unter **USB Audio → Serienaufnahme** zunächst **Eine Zone** testen. Dann **Ganzes Kit · Fehlendes ergänzen** wählen und die Aufnahme bestätigen. Das Modul spielt bis zu 24 eindeutige Zonen selbst an, einschließlich getrennter Rim-Zonen. Jede Zone erhält acht Anschlagstärken von 16 bis 127, soweit die Layer hörbar sind. Main, Sub und Effekte landen gemeinsam im Stereo-Mix. Die Aufnahme benötigt keine Schreibfreigabe. Click, Musik und MIDI Thru ausschalten und währenddessen das Kit nicht spielen. Ein Stopp erhält vollständige Aufnahmen. Stumme, ausgeschaltete oder mehrdeutige Noten können fehlen. Zusätzliche Spieltechniken wie Hi-Hat-Pedal und Cross-Stick werden nicht separat erfasst.

**Nur Änderungen aufnehmen.** Unter **USB Audio → Serienaufnahme** ist die Automatik voreingestellt. Ab der zweiten Version zeigt **Automatisch · nur Änderungen** die betroffenen Zonen, die Gründe und die Zahl der nötigen Anschläge. Nach einer Änderung am Snare-Fell genügen normalerweise acht Anschläge. Der gemeinsame Pad-Kompressor betrifft auch den Rim. Master-EQ, Master-Kompressor, Raum und Overhead können das ganze Kit betreffen. Erst **Änderungen aufnehmen** und die Bestätigung starten die Wiedergabe. Bei reinen Namens- und Farbänderungen kannst du die Aufnahmen ohne Anschläge übernehmen.

**Aufnahmen aus anderen Kits nutzen.** Fünf Kits mit derselben Snare und denselben Klangeinstellungen benötigen zusammen nur acht Anschläge fürs Fell. Den Rim prüft der Editor separat. Unter **USB Audio → Serienaufnahme → Aus anderen Kits** siehst du die Herkunft und Anzahl der Treffer. Fehlen einzelne Anschlagstärken, ergänzt der Editor nur diese. Ist die Auswahl vollständig, speichert **Aufnahmen übernehmen** sie nach einer MIDI-Prüfung ohne neue Anschläge. Beim Offline-Spielen sind passende Treffer schon vor dem Speichern hörbar.

Die Zuordnung berücksichtigt Instrument, aktive Layer, Stimmung, Pegel, Pad-Einstellungen und Effekte bis zum Master. Für Zonen mit User-Samples und für temposynchrone Effekte ohne übereinstimmendes festes Kit-Tempo bleibt die Übernahme aus anderen Kits aus. Nach einem Wechsel des Moduls oder des Aufnahmewegs bitte **Neu aufnehmen** wählen.

**Offline hören.** In **USB Audio → Offline-Bibliothek** kannst du jede Aufnahme über den Windows-Standardausgang anhören. Nach dem Trennen der MIDI-Verbindung öffnest du den passenden Stand mit **Kit offline öffnen**. Vor dem Ersetzen eines vorhandenen lokalen Kits erscheint eine Rückfrage. Standardmäßig liegen die Aufnahmen unter `%LOCALAPPDATA%\TD27-KitStudio\KitPreviews\v1`. Der Editor sucht passende Aufnahmen zuerst im aktuellen Kit und seinen früheren Versionen, dann in den übrigen Kits. Das funktioniert auch mit Aufnahmen aus 0.17.0. Nur für geänderte Zonen ohne passende Aufnahme hörst du die normale Vorschau. Im Standardordner können die WAVs über Hardlinks verbunden sein. Neuaufnahmen im Editor erhalten ältere Versionen. WAVs im Aufnahmeordner bitte nicht direkt bearbeiten. Externe Pegeländerungen und ausgetauschte WAVs im gleichen User-Sample-Slot erfordern eine manuelle Neuaufnahme.

**Mit dem Laptop aufnehmen und am Heim-PC hören**

1. Am Laptop **USB Audio → Offline-Bibliothek → Ordner wählen…** öffnen und einen eigenen Ordner anlegen oder auswählen, etwa `OneDrive\TD-27\Offline Sounds`.
2. Falls du alte Aufnahmen übernehmen möchtest, **Fehlende Aufnahmen aus dem bisherigen Ordner kopieren** anhaken und **Ordner verwenden** wählen. Bestehende Zieldateien und die Originale bleiben erhalten. Nach einer Unterbrechung kannst du den Kopiervorgang wiederholen. **Standard verwenden** führt zum ursprünglichen Speicherort zurück.
3. Am Heim-PC denselben synchronisierten Ordner auswählen. Der Editor merkt sich den Pfad je Rechner. Im Explorer auf beiden Geräten per Rechtsklick **Immer auf diesem Gerät behalten** wählen. Nur an einem PC gleichzeitig aufnehmen und vor dem Wechsel warten, bis OneDrive die Synchronisierung abgeschlossen hat.
4. Der Editor liest die Bibliothek beim Start ein. Läuft er schon, in der **Offline-Bibliothek** oben rechts aktualisieren und **Kit offline öffnen** wählen. Bei fehlendem Laufwerk oder reinen Online-Dateien den Ordner wieder lokal verfügbar machen und aktualisieren. Schlägt ein Ordnerwechsel fehl, bleibt der bisherige Ordner aktiv.

OneDrive synchronisiert die aufgenommenen Kit-Einstellungen und WAVs. Den Ordner für bearbeitete Kits und Aufbauten kannst du unabhängig auswählen. Beide dürfen auf denselben Pfad zeigen. Prüfe, wer Zugriff auf den Ordner hat. In selbst gewählten Ordnern legt der Editor eigenständige WAV-Dateien an. Die Speicherprognose bezieht sich auf das lokale Laufwerk. Das verfügbare OneDrive-Kontingent bitte separat prüfen.

**Bearbeitete Kits und Aufbauten im Proberaum nutzen**

1. Auf beiden Rechnern **Bibliothek → Kits & Aufbauten → Ordner wählen…** öffnen und denselben OneDrive-Ordner auswählen. Standardmäßig liegt die Bibliothek in `%LOCALAPPDATA%\TD27-KitStudio\StudioFiles`. Beim Ordnerwechsel kannst du fehlende, lesbare Dateien beider Register kopieren. Originale und vorhandene Zieldateien bleiben erhalten.
2. Am Heim-PC das Kit bearbeiten, unter **Kits** einen Dateinamen eingeben und **Als neue Datei speichern** wählen. Bestehende Datei zum Ändern auswählen und **Überschreiben** bestätigen. Der Editor speichert den Arbeitsstand weiterhin lokal. Erst beim bewussten Speichern landet eine Kopie im Ordner. **Lokale Kits kopieren** übernimmt alle vollständigen Offline-Plätze, auch geöffnete Demokits. Vorhandene Namen werden übersprungen. Vorhandene `.td27kit`-Dateien kannst du auch im Unterordner `Kits` ablegen.
3. Unter **Aufbauten** den aktuellen Aufbau speichern oder gespeicherte lokale Aufbauten kopieren. Für einen einzelnen gespeicherten Aufbau unter **Aufbauten** den Eintrag auswählen und dort auf **Kits & Aufbauten** klicken. In `Layouts` liegen die `.td27layout`-Dateien mit Padnamen, Positionen, Größen, Spiegelung, Beckenfarbe, Eingängen und Splits. Auf dem Laptop **Aufbau laden** wählen. Das ändert die Ansicht und Zuordnung im Editor. VSTi-Presets lassen sich mit dem Aufbau speichern. Die Geräteauswahl bleibt lokal.
4. Die Synchronisierung abwarten, dann am Laptop das Fenster neu öffnen oder oben rechts aktualisieren. Hat sich eine Datei seit dem Einlesen geändert, fordert der Editor zum Aktualisieren auf. Vermeide paralleles Bearbeiten derselben Datei auf zwei Rechnern. **Offline öffnen** lädt das gewählte Kit nach Bestätigung auf den aktuellen lokalen Platz.
5. Am TD-27 ein vollständiges SD-Backup mit User-Samples anlegen. Über USB-MIDI verbinden, einen entbehrlichen Zielplatz einlesen und Live-Bearbeitung freigeben. In **Bibliothek → Kits & Aufbauten** das Kit auswählen und **Auf diesen Platz übertragen** anklicken. Beide Rückfragen prüfen. Der Editor sichert den bisherigen Stand und liest das Ergebnis zur Kontrolle erneut ein. Die Übertragung umfasst Kit-Einstellungen und Sample-Verweise. Benötigte WAVs separat in die passenden User-Sample-Plätze laden.

**VST-Instrument spielen.** Klicke oben auf **VSTi** und wähle ein installiertes VST3-Instrument für Windows x64. Lade nur vertrauenswürdige Plug-ins. Ohne Modul kannst du die Bildschirm-Pads nutzen. Zum Spielen mit Hardware wählst du den MIDI-Eingang des Moduls oder verwendest die bestehende Verbindung im Lesemodus. Stelle einen Audioausgang und eine niedrige Lautstärke ein. Wähle **Instrument laden → Snare testen**. Über **Plug-in öffnen** erreichst du die Klänge und die Notenzuordnung. Schließe den Einstellungsdialog und klicke auf die Pads. **Panik** schaltet die Wiedergabe bis zur nächsten Note stumm. Mit **Entladen** gibst du das Audiogerät frei.

Der Editor unterstützt jeweils ein Instrument und das erste Stereo-Ausgangspaar. Neben WASAPI stehen installierte ASIO-Treiber zur Auswahl. Das Pufferziel ist keine Messung der tatsächlichen Verzögerung. Hi-Hat-Steuerung und Beckenstopps hängen von Plug-in und MIDI-Zuordnung ab. Die Regler im TD-27-Editor bearbeiten weiterhin die Daten des Moduls.

**VSTi im Aufbau speichern.** Wähle unter **VSTi** ein installiertes Instrument. **Preset laden** öffnet eine passende, vertrauenswürdige `.vstpreset`-Datei. Alternativ über **Instrument laden → Plug-in öffnen** einen Sound auswählen. Warte, bis die Samples geladen sind. Lass das Instrument laufen. Wähle **Aufbauten → VSTi-Einstellungen speichern** und speichere den aktuellen Aufbau als „Live“. Bei einem bestehenden Eintrag **Überschreiben** wählen. **Live → Aufbau laden** startet das Plug-in mit dem gespeicherten Zustand neu. Im Entwurf passiert das erst bei **Aufbau übernehmen**. Aufbauten ohne VSTi lassen das aktuelle Instrument weiterspielen.

Bei lokalen Aufbauten speichert der Editor den Zustand, den das Plug-in bereitstellt, mit der Auswahl von Audiogerät und MIDI-Eingang lokal auf dem PC. Plug-in, Bibliotheken und Audioausgang müssen verfügbar bleiben. Bei fehlendem MIDI-Eingang kannst du die Bildschirm-Pads nutzen. Speichere Änderungen vor dem Wechsel. Beim Speichern kann die Wiedergabe kurz aussetzen, beim Laden größerer Kits auch länger.

**Superior Drummer 3 mit der Kitnummer wechseln**

1. Kit **001** im Editor wählen. Unter **VSTi** Superior Drummer 3 starten, das Plug-in öffnen, den Sound auswählen und die Samples fertig laden lassen. Das Instrument laufen lassen und **Kit-Presets → Aktuelles Preset verknüpfen** anklicken. Für weitere Kitnummern wiederholen. Ein grünes Tastensymbol markiert die Verknüpfungen.
2. **Preset beim Kitwechsel laden** aktiviert lassen. Beim Wechsel über die Liste, Pfeile oder Setliste lädt das zugehörige Preset. Aufbau, Eingänge und Splits bleiben gleich. Ohne Verknüpfung bleibt der aktuelle Klang aktiv. **Laden** ruft das Preset manuell ab. **Preset aktualisieren** speichert Änderungen. Der Papierkorb löst nur diese Verknüpfung.
3. Vor dem Wechsel Änderungen im Plug-in sichern. Ab Version 0.27 laden NAudio und Universal Host 0.2.0 das verknüpfte Preset im laufenden Instrument. Plug-in-Fenster, Audio- und MIDI-Verbindung, Pegel und Latenzstatistik bleiben erhalten. Beim ersten Laden, bei einem anderen Plug-in oder mit einem älteren Host wird das Instrument gestartet. Während der Übernahme kann der Ton kurz aussetzen und ein Schlag verloren gehen. Neue Samples können weitere Ladezeit benötigen. Die Automatik lässt sich pro PC abschalten. Beim Programmstart, beim Durchsehen der Bibliothek und während der USB-Aufnahme startet das Plug-in nicht automatisch. Ein ausdrücklich geladener Aufbau mit VSTi ruft weiter sein eigenes Preset ab. Der nächste Wechsel zu einem verknüpften Kit lädt dessen Preset.
4. Auf beiden Rechnern ab Version 0.26 dieselben Kitnummern und denselben Ordner unter **Bibliothek → Kits & Aufbauten** verwenden. **KitPresets** und **Instruments** synchronisieren und lokal verfügbar halten. Beim ersten Laden Ordner und Plug-in prüfen und bestätigen. Plug-in, Lizenz und Sounds auf beiden PCs einrichten. Geräte bleiben lokal.

Die Zuordnung gehört zum Platz 001–100 und bleibt beim Umbenennen oder Ersetzen des Inhalts erhalten. Eine Kopie auf einen anderen Platz übernimmt dessen Zuordnung. Einzelne `.td27kit`-Dateien enthalten keine VSTi-Daten. Die Presets bleiben am Rechner.

**Vor dem Auftritt** das erste Kit vollständig laden, die Zuordnung zum lokalen Plug-in bestätigen und die echten Übergänge ausprobieren. Unter **VSTi → Kit-Presets** steht, ob der Host direkt wechseln kann. Die OneDrive-Dateien offline verfügbar halten. Bei schneller Auswahl zählt nach einem laufenden Wechsel die letzte Auswahl. SD3 verarbeitet beim Wechsel stumme Audioblöcke. Die Anzeige endet, wenn das Plug-in das Preset angenommen hat. Samples können danach noch nachladen.

**Nächstes VSTi-Preset der Setliste vorladen**

1. Die Kitnummern mit ihren Presets verknüpfen und **Preset beim Kitwechsel laden** aktiviert lassen. Zum Ausklingen NAudio oder Universal Host ab 0.4.0 verwenden. Den Ordner auf diesem PC beim ersten Laden eines verknüpften Kits bestätigen.
2. Unter **Setlisten** die Option **VSTi vorladen** einschalten. **Start** oder ▶ am gewünschten Schritt drücken. Beim Start wird das verknüpfte Preset auch dann geladen, wenn die Kitnummer schon ausgewählt ist. Änderungen vorher sichern. Der Schalter ist anfangs aus und wird pro PC gespeichert.
3. Orange markiert den aktuellen Schritt. **Kit 003 · Preset bereit** bedeutet, dass die zweite Instanz das Preset angenommen hat. Mit **Weiter**, **Leertaste** oder ▶ wechseln. Ein eingehender MIDI-Programmwechsel wählt den nächsten passenden Schritt. Bei mehrfach verwendeten Nummern kannst du die Zeile direkt wählen. Direkt aufeinanderfolgende gleiche Kitnummern spielen ohne Wechsel weiter.
4. Bei der grünen Anzeige **Preset bereit** wechseln. Neue Schläge spielen sofort das vorbereitete Kit. Bei **Vorheriges Kit klingt aus** läuft der alte Stereomix mit Becken und Raumklang weiter. Erst danach lädt der Editor das nächste abweichende Kit vor. Am Listenende oder nach dem Ausschalten der Option wird die zweite Instanz nach dem Ausklang freigegeben.

Der Host misst nur den alten Klang. Neue Schläge und die Ausgangslautstärke beeinflussen die Erkennung nicht. Sobald das alte Signal 400 ms durchgehend unter −72 dBFS liegt, ist der Platz frei. Damit Dauergeräusche die Setliste nicht blockieren, blendet der Host nach spätestens 30 Sekunden aus. Die letzten 300 ms sind die Ausblendzeit. **Esc** in der Setliste schaltet beide Kits sofort stumm.

Bei einem weiteren Wechsel während des Ausklangs ist das nächste Kit noch nicht vorbereitet. Das normale Laden kann den aktuellen Klang kurz unterbrechen. Hat das Vorladen schon begonnen, wartet ein früher Wechsel auf den laufenden Ladevorgang. Bei geänderten Zuordnungen oder fehlgeschlagener Vorbereitung greift das normale Laden. Ohne Verknüpfung bleibt der aktuelle Klang. Universal Host 0.3.0 lädt vor und schneidet den alten Klang beim Wechsel ab.

Während der Überlappung RAM und Rechenleistung für zwei Instanzen einplanen und die Übergänge vor dem Auftritt testen. Das Audiogerät bleibt offen. Das Plug-in-Fenster bei Bedarf unter **VSTi** erneut öffnen. SD3 kann trotz grüner Anzeige noch Samples nachladen. Eine lückenlose Wiedergabe ist daher nicht garantiert. Nach einem bestätigten MIDI-Programmwechsel kann das vorbereitete Preset schon während des Einlesens der TD-27-Parameter spielen. Für Schreibzugriffe am Modul gilt weiterhin die normale Freigabe.

**Superior Drummer 3 oder ein anderes VSTi über OneDrive mit dem Aufbau laden**

1. Auf beiden Rechnern mindestens Version 0.25 verwenden. Am Heim-PC das gewünschte Kit im Plug-in laden. Das Instrument laufen lassen und in **Bibliothek → Kits & Aufbauten → Aufbauten** unter **VSTi-Preset zum Speichern** die Option **Aktiv** wählen. Namen eingeben und **Als neue Datei speichern** oder eine vorhandene Datei auswählen und **Überschreiben** bestätigen.
2. Für einen bereits lokal gespeicherten Aufbau unter **Aufbauten** den Eintrag auswählen, dort **Kits & Aufbauten** öffnen und **Lokaler Aufbau** wählen. Mehrere Einträge mit **Lokale Aufbauten kopieren → Verknüpfte VSTi-Presets mitkopieren** übernehmen. Belegte Namen und fehlende Presets werden übersprungen. Für schon vorhandene Dateien **Überschreiben** wählen. Bei Änderungen der Padpositionen behält **VSTi beibehalten** das bisherige Preset. **Nur Pads** speichert ohne Verknüpfung.
3. Am Laptop dasselbe kompatible VST3 mit den benötigten Soundbibliotheken installieren. Unter **VSTi** einmal mit dem gewünschten Host, Audioausgang und MIDI-Eingang starten. Der Editor merkt sich diese Einstellungen, die Lautstärke und die Puffergröße lokal. Ohne lokales Profil bietet er bei eindeutigem Treffer NAudio und den Windows-Standardausgang an. USB-Abhören vor dem Laden stoppen.
4. Beide Rechner auf denselben synchronisierten Ordner einstellen und die Dateien lokal verfügbar halten. Nach der Synchronisierung die Liste aktualisieren, den Aufbau auswählen und **VSTi-Preset laden** angehakt lassen. **Aufbau laden** startet das Instrument mit dem gespeicherten Kit. Beim ersten Mal den vertrauenswürdigen Ordner und das lokale Plug-in bestätigen. Nach erfolgreichem Laden merkt sich der Editor die Zuordnung. Vorher ungesicherte Änderungen im Instrument speichern. Ohne Haken werden nur die Pads geladen.
5. Die Unterordner `Layouts` und `Instruments` gehören zusammen. Das Programm prüft die VST3-Kennung und den Inhalt der Preset-Datei vor der Übergabe an den Host. Identische Presets teilen sich eine Datei. Ältere Dateien bleiben erhalten, da andere Aufbauten darauf verweisen können. Pro Preset sind maximal 128 MiB möglich. Nur vertrauenswürdige Presets laden. Welche Einstellungen und Sample-Verweise ein Preset enthält, bestimmt das Plug-in. Installation, Lizenz und externe Soundbibliotheken sind separat erforderlich. Das TD-27 erhält keine Plug-in-Daten.

**Aufbauten speichern.** Öffne über der Grafik **Aufbauten**, gib „Proberaum“ ein und klicke auf **Speichern**. Ändere das Set und speichere eine weitere Kopie als „Live“. Wähle einen Eintrag zur Vorschau und klicke auf **Aufbau laden**. Unter **Original** findest du 3 + 3, unter **Erweitert** 5 + 5. Die Hi-Hat zählt jeweils separat. Gespeichert werden auch Größen, Namen, Positionen, Eingänge, Zonen, Spiegelung und Beckenfarbe. Eigene Kopien kannst du umbenennen, überschreiben und löschen. Die Vorlagen bleiben erhalten.

**Pads verschieben.** Ziehe ein Pad direkt in der Drumkit-Ansicht. Beim Loslassen speichert der Editor die Position für alle Kits auf diesem PC. Mit Esc brichst du das Ziehen ab. Ein kurzer Klick spielt den Klang ab.

**Pads hinzufügen oder entfernen.** Öffne **Anordnen** unter der Grafik. Klicke auf **+ Tom** oder **+ Becken**. Du kannst bis zu sechs Toms und sechs Becken anzeigen. Wähle zum Entfernen ein Pad in der Grafik oder in der Liste aus und klicke auf **Pad entfernen**. Die Sounds bleiben erhalten. Kick, Snare und Hi-Hat bleiben im Aufbau. Verschieben und vergrößern kannst du jedes Pad. Die Pfeiltasten helfen bei der Feineinstellung, mit Umschalt bewegst du das Pad in größeren Schritten.

**Aufbau übernehmen** speichert deine Änderungen. **Abbrechen** verwirft die Änderungen im Dialog. **Rückgängig** oder Strg+Z nimmt den letzten Schritt zurück. **Positionen zurücksetzen** stellt Positionen und Größen wieder her und behält Namen und Eingänge bei. Die Vorlagen **3 + 3** und **5 + 5** im Kit-Aufbau ersetzen auch die Zuordnung der Eingänge.

**Aufbau einstellen.** Unter dem Schlagzeug **Kit-Aufbau** öffnen. Toms und Becken werden getrennt von Kick, Snare und Hi-Hat gezählt. Öffne **Eingänge · 2× Mono**. Wähle je Eingang ein Pad oder zwei Mono-Pads mit einem passenden analogen Splitter. Weise A und B einzeln zu. Sind beide belegt, verschiebe zuerst eines davon auf einen freien Platz, um auf ein Pad zurückzuschalten. Der Aufbau merkt sich auch teilweise belegte Splitter. Kick, Snare und Hi-Hat sind fest zugeordnet. Der Ride-Eingang behält seine drei Zonen. Im Beispiel teilen sich Tom 5 und Becken 5 den Eingang AUX 2. Die beiden Mono-Signale liegen auf Head und Rim. Wähle die passenden Zonen für deine Verkabelung. Bei bereits belegten Zonen tauscht der Editor die Zuordnung. **Lernen** nutzt die MIDI-Note des angeschlagenen Pads im aktiven Kit. Die Ansicht ändert keine Trigger-Einstellungen. Klang und Lautstärke lassen sich pro Zone einstellen, Trigger und Kompressor gelten für den gemeinsamen Eingang.

**Sprachausgabe.** Öffne **Pad anlernen** und wähle oben **Auto**, **Deutsch** oder **English**. Bei **Auto** folgt die Stimme der Oberfläche. Lautstärke und Sprache lassen sich separat einstellen und bleiben auf diesem PC gespeichert. Mit **Anhören** testest du die Ansage des ausgewählten Pads auch ohne Modul.

Im geführten Durchlauf ist die Sprachausgabe zunächst eingeschaltet. Du hörst den Namen des nächsten Pads, auch bei eigenen Bezeichnungen. Bleibt der Anschlag aus, wiederholt die Stimme die Ansage nach acht Sekunden einmal. Am Ende fordert sie dich auf, die Eingänge zu prüfen. Beim Ausschalten oder Abbrechen verstummt sie. Die Ansagen laufen lokal über eine installierte Windows-Stimme und die Windows-Standardausgabe für Sprache. Wenn du Kopfhörer am TD-27 verwendest, muss dort auch der Ton von Windows ankommen.

**Alle Pads nacheinander anlernen.** Verbinde beide MIDI-Ports des TD-27 und lies das aktive Kit ein. Öffne **Pad anlernen → Alle Pads anlernen**. Spiele das orange markierte Pad einmal und folge der Anzeige. Nach Kick und Snare kommen deine Toms, die Hi-Hat und deine Becken. Bereits erkannte Pads sind grün. Lass etwa eine halbe Sekunde zwischen den Schlägen. Bei mehrdeutigen Noten oder doppelten Treffern wartet der Editor auf einen neuen Anschlag.

Sobald die Kick erkannt wurde, überspringst du ein Pad mit drei deutlichen Kick-Schlägen innerhalb von 1,9 Sekunden. In der Übersicht am Ende kannst du mit dem Kreispfeil einzelne Pads wiederholen. Prüfe vertauschte Eingänge, auch bei übersprungenen Pads, und wähle bei neuen Randtreffern den Kabeltyp. **Eingänge übernehmen** prüft die Noten erneut und übernimmt alle Zuordnungen zusammen. **Durchlauf verwerfen** lässt den Aufbau unverändert. Speichere einen benannten Aufbau anschließend erneut.

**Pad anlernen.** Verbinde das TD-27 über **MIDI verbinden** mit Ein- und Ausgang und wähle den richtigen globalen MIDI-Kanal. Bleib im Lesemodus beim aktiven Kit. Ein reiner VSTi-Eingang kann die Notentabelle nicht auslesen. Klicke unter dem Schlagzeug auf **Pad anlernen**, dann auf das Pad in der Grafik. Schlage das echte Pad einmal an. Der Editor zeigt Eingang, Zone, Kanal, Note und Anschlagstärke. Mit **Eingang übernehmen** änderst du die Arbeitskopie. Beim Start über **Kit-Aufbau → Lernen** am Ende zusätzlich **Aufbau übernehmen** wählen. Einen benannten Aufbau anschließend speichern oder überschreiben.

Bei einem Split beide Pads einzeln testen. A entspricht Head oder Bow, B entspricht Rim oder Edge. Für einen neuen Split wählst du bei einem Randtreffer zwischen **2× Mono** und einem einzelnen Pad mit zwei Zonen. Ein belegter Eingang zeigt den vorgeschlagenen Tausch. Mehrdeutige Noten bleiben ohne Zuordnung. Wenn keine Note ankommt, MIDI-Versand, Noteneinstellung und Splitter prüfen. Andere MIDI-Quellen während des Anlernens pausieren.

**Klänge bearbeiten.** Pad anklicken und rechts das Instrument wählen. Über Main und Sub kannst du zwei Sounds kombinieren. Die Werksnamen dienen der Orientierung, die Demowerte sind Beispiele. Zum Prüfen deiner Live-Änderungen hörst du das Modul über USB Audio ab. Ziehe einen Drehregler waagerecht oder klicke auf die Zahl. Mit Strg+S sicherst du das Kit. Unter **Bibliothek** kannst du das Projekt sichern oder kompatible Dateien importieren.

**Samples vorbereiten.** WAVs per Drag-and-drop in Samples einfügen, zuschneiden und als WAV oder ZIP exportieren. Den Ordner `IMPORT` auf der SD-Karte nutzen. ZIP vorher entpacken. Am Modul über **USER SAMPLE → IMPORT** laden. Bei Dateinamen wie `U401_Kick.wav` kannst du freie Plätze in der lokalen Bibliothek beim Import zuordnen. Vergleiche die U-Nummern am Modul und weise sie dem Pad zu. Kitdateien enthalten nur Verweise auf die Sample-Plätze.

**Erster Hardwaretest.** Die App wurde mit simuliertem MIDI und Beispieldaten geprüft. Der Test an einem echten TD-27 steht noch aus. Sichere alle Daten inklusive User Samples auf SD. Verbinde USB COMPUTER oder beide MIDI-Richtungen. Aktiviere unter **SYSTEM → MIDI → BASIC** MIDI Tx/Rx, Receive Exclusive, Transmit Edit Data und Program Change Tx/Rx. Wähle in **MIDI verbinden** beide Ports und den globalen Kanal. Vergleiche zunächst im Lesemodus Kitnamen, Anschläge und Zonen.

**Schreibzugriffe.** Erst nach der Prüfung mit einem entbehrlichen Kit testen. Einzelne Live-Änderungen werden beim Loslassen direkt übertragen. Die automatische Notfallkopie schützt nur den letzten vollständigen Kit-Transfer. Ein abgebrochener Transfer kann unvollständige Änderungen hinterlassen. Die Editor-Dateien ersetzen kein SD-Backup. Die EXE ist nicht digital signiert.

## Development

Use Windows x64 with the .NET 10 SDK. Node.js is needed only for the offline tests.

```powershell
dotnet build TD27.csproj
node tests/protocol.cjs
node tests/groove.cjs
node tests/sensitivity.cjs
node tests/calibration-plan.cjs
node tests/calibration-midi.cjs
node tests/rehearsal-steps.cjs
node tests/rehearsal-checks.cjs
node tests/rehearsal-pads.cjs
node tests/rehearsal-wav.cjs
node tests/rehearsal-log.cjs
node tests/checklist-gestures.cjs
node tests/checklist-guide.cjs
dotnet run --project tests/voice/Voice.csproj
node tests/module-display.cjs
node tests/soundcheck.cjs
node tests/kit-tools.cjs
node tests/songs.cjs
node tests/stage.cjs
node tests/version-sync.cjs
node tests/transfer.cjs
node tests/studio-files.cjs
node tests/kit-instruments.cjs
node tests/layout.cjs
node tests/routing.cjs
node tests/wiring-plan.cjs
node tests/hits.cjs
node tests/learn.cjs
node tests/voice.cjs
node tests/presets.cjs
node tests/capture-midi.cjs
node tests/kit-previews.cjs
node tests/batch-midi.cjs
node tests/batch-previews.cjs
dotnet run --project tests/input/Input.csproj
dotnet run --project tests/monitor/Monitor.csproj
dotnet run --project tests/Audio/Audio.csproj
dotnet publish TD27.csproj -c Release -r win-x64 --self-contained true
```

[Offer to help](https://github.com/henrikniesler/td27-editor/issues/new?template=contribute.yml) · [Contribution guide](CONTRIBUTING.md) · [Report a bug](https://github.com/henrikniesler/td27-editor/issues/new?template=bug.yml)

The editor uses WinMM and a local WebView2 interface. It runs without a server or cloud account. The tests exercise MIDI addressing, checksums, block handling, write protection, transfer failure recovery and kit layouts. See the [Roland MIDI specification](https://static.roland.com/assets/media/pdf/TD-27_MIDI_Imple_eng04_W.pdf), [Data List](https://static.roland.com/assets/media/pdf/TD-27_Data_List_eng04_W.pdf) and [Reference Manual](https://static.roland.com/assets/media/pdf/TD-27_Reference_eng02_W.pdf). Third-party notices are in [third-party](third-party/).

The audio test checks the event buffer without a plug-in. Pass a trusted local drum instrument path after `--` to test rendering, preset save and reload, panic and mute without playing audio through a device. This optional test expects an instrument that plays notes 36 or 38 on channel 10 by default. Audio hosting uses [NAudio.Vst3](https://www.nuget.org/packages/NAudio.Vst3/3.4.0), WASAPI and ASIO. The x64 VST3 event adapter depends on the pinned version of NAudio. Repeat the native instrument tests before changing it.

Independent project. Roland and V-Drums are trademarks of their respective owner. VST is a registered trademark of Steinberg Media Technologies GmbH. No affiliation or endorsement.
