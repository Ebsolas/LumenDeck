LumenDeck N4 Pro application profile switching (OpenDeck 2.14.3)

When Photoshop is the foreground app, OpenDeck switches the N4 Pro to
"LumenDeck Photoshop". When Lightroom Classic is foreground, it switches to
"LumenDeck Lightroom". Any other app uses the device default profile
(opendeck_default, usually "Default").

Install (no admin):

  powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-app-switching.ps1

Replace existing LumenDeck profile files (needed after a plugin update,
including the strip function-picker settings; reinstalling the .sdPlugin zip
does not refresh these JSON files):

  powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-app-switching.ps1 -Force

-Force copies each existing LumenDeck profile into
lumendeck-app-switching-backup-<timestamp> under the OpenDeck dir, then
overwrites the four LumenDeck JSON files. It does not merge key/knob edits
you made in OpenDeck. Default.json is never touched. Restart OpenDeck after.

Undo the applications.json mappings (profile files stay):

  powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-app-switching.ps1 -Remove

Then restart OpenDeck, or restart the VM. OpenDeck reads applications.json at
startup.

Photoshop's Windows app name is the exe FileDescription, which includes the
year (Adobe Photoshop 2027 on the current VM). The script reads
C:\Program Files\Adobe\Adobe Photoshop*\Photoshop.exe and uses that
description as the key, and also adds the stem "Photoshop". A future
Photoshop version may need the key updated; rerun this script after upgrading.

This folder also has optional "LumenDeck Photoshop Layers" and
"LumenDeck Lightroom Library" profiles. They are copied for manual switching
and are not part of auto-switching.

Default.json is never modified.
