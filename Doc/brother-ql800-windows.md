# Brother QL-800 on Windows — installation and badge printing

This guide sets up a **Brother QL-800** label printer on the Windows PC at the
reception desk so that the dashboard can print badges **directly, without a
print dialog**.

```
Dashboard (browser) ──PNG──▶ print agent (this PC, 127.0.0.1:9100)
                               │ raster commands, RAW
                               ▼
                        Windows spooler ──USB──▶ Brother QL-800
```

The browser cannot talk to a USB printer by itself, so a small **print agent**
(`server/printAgent.mjs`, Node.js, no other dependency) runs on the PC the
printer is plugged into. It uses the printer installed by the **official
Brother driver**. Python, `brother_ql`, Zadig or a driver swap are **not**
needed.

## Requirements

| Item | Notes |
|---|---|
| Windows 10 or 11 (64-bit) | with administrator rights for the driver installation |
| Brother QL-800 + USB cable | the cable supplied with the printer |
| Continuous label roll | **DK-22205** (62 mm, white paper) recommended for badges |
| Node.js 26 LTS | <https://nodejs.org/> or `nvm-windows` (`nvm install 26` then `nvm use 26`) |
| This repository | cloned or copied on the PC (only the `server/` folder and `package.json` are needed for the agent) |

## 1. Install the Brother driver

1. Open the official download page:
   **<https://www.brother.de/support/ql800/downloads>**
2. Select your operating system (e.g. *Windows 11 (64-bit)*), then download
   the **Druckertreiber** (printer driver) — or the *Komplettpaket* (full
   software package), which includes the driver and P-touch Editor.
3. Run the installer **before plugging in the printer** and follow the
   wizard. Choose the **USB** connection and connect the printer when the
   installer asks for it.
4. Restart the PC if the installer asks you to.

> The printer must appear in Windows under the exact name
> **`Brother QL-800`** (the default name set by the driver). If you rename it,
> start the agent with `QL800_PRINTER="<new name>"`.

## 2. Prepare the printer

1. Load the **DK-22205** roll (62 mm), close the cover.
2. Switch the printer on.
3. Make sure the **Editor Lite LED is off.** In Editor Lite mode the QL-800
   appears as a USB drive instead of a printer and cannot print from
   Windows. To turn it off, hold the **Editor Lite** button until the green
   LED goes out.
4. The status LED must be **steady green**. A blinking red LED usually means
   the cover is open, the roll is empty, or the loaded roll does not match the
   width configured in the dashboard (see [Label size](#5-label-size)).

## 3. Check the printer in Windows

*Settings → Bluetooth & devices → Printers & scanners* must list
**Brother QL-800**. Or in PowerShell:

```powershell
Get-Printer -Name 'Brother QL-800' | Select-Object Name, PortName, PrinterStatus
# Name           PortName PrinterStatus
# Brother QL-800 USB001   Normal
```

The port must be `USB001` (or another `USB…` port).

Optional: print a Windows test page (*Printer properties → Print test page*)
to confirm the driver works.

## 4. Start the print agent

In the repository folder:

```powershell
npm run print-agent
```

Expected output:

```
[ql-800] agent prêt sur http://127.0.0.1:9100 (backend windows, imprimante « Brother QL-800 », étiquette 62 mm)
[ql-800] imprimante OK — prête (USB001)
```

The agent must stay running while badges are printed. Quick check from a
second terminal:

```powershell
curl.exe http://127.0.0.1:9100/healthz
# {"ok":true,"ready":true,"code":"ready","detail":"prête (USB001)",...}
```

### Start the agent automatically at logon

Create `start-print-agent.cmd` (adapt the path):

```bat
@echo off
cd /d D:\Projekts\VueJs\EVent-Ticket-Dashboard
node server\printAgent.mjs
```

Press <kbd>Win</kbd>+<kbd>R</kbd>, type `shell:startup` and put a shortcut to
this file in the folder that opens. The agent then starts at every logon.

### Agent options (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `QL800_PRINTER` | `Brother QL-800` | Windows printer name |
| `QL800_LABEL` | `62` | roll width used when the dashboard sends none |
| `QL800_PORT` | `9100` | HTTP port of the agent |
| `QL800_HOST` | `127.0.0.1` | listen address (keep local) |
| `QL800_BACKEND` | `windows` | `brother_ql` only for Linux setups |

Example: `set QL800_PORT=9200 && npm run print-agent`

## 5. Label size

The badge size is set in the dashboard under **Impression → Format de
l'étiquette**. It is shared by all users (saved on the server with the badge
settings).

| Setting | Default | Range |
|---|---|---|
| Roll width | **62 mm** (DK-22205) | 62, 54, 50, 38, 29, 12 mm, i.e. reduce only, 62 mm is the QL-800 maximum |
| Badge length | **60 mm** | 25 – 200 mm, reduce or increase |

| Roll width | Brother roll (example) | Printable width |
|---|---|---|
| 62 mm | DK-22205 | 696 px (≈ 58.9 mm) |
| 54 mm | DK-N55224 | 590 px |
| 50 mm | DK-22223 | 554 px |
| 38 mm | DK-22225 | 413 px |
| 29 mm | DK-22210 | 306 px |
| 12 mm | DK-22214 | 106 px |

- The **roll width must match the roll physically loaded** in the printer.
  Otherwise the QL-800 refuses the job (red LED blinking).
- The **length** is free: the printer cuts the continuous roll after each
  badge. The content is scaled down to fit and centred; it is never enlarged.
- The printer adds a feed of about 3 mm before and after the printed area;
  this is already deducted, so a 60 mm setting gives a cut label of
  **≈ 60 mm**. Measure the test label after changing the size.
- The classic print window (fallback) uses the same size (`@page`), so the
  Brother driver dialog prints the same format.

### Test label (60 mm)

In **Impression → Format de l'étiquette**, keep **62 mm / 60 mm** and click
**Imprimer une étiquette de test**. A badge for the fictitious attendee
*Max Mustermann* (group 1) is printed with the current, even unsaved,
settings, and a toast confirms the size, e.g. *“Étiquette de test 62 × 60 mm
envoyée à la QL-800”*. The cut label should measure 62 × ≈ 60 mm.

## 6. Configure the dashboard on this PC

1. Open the dashboard in Chrome or Edge on the **same PC** as the printer.
2. **Impression → Imprimante Brother QL-800**: agent URL
   `http://127.0.0.1:9100` (default) → **Tester la connexion**.
   This URL is stored per browser and per PC (`localStorage`), never shared.
3. The header shows the **printer status** badge (checked on load, every 30 s
   and with **Vérifier**):

| Badge | Meaning / fix |
|---|---|
| 🟢 Disponible | ready to print |
| 🟠 Non connectée | USB device absent: cable, power, **Editor Lite LED on** |
| 🟠 Hors ligne | Windows marks the printer offline: switch it off and on, check the cable |
| 🟠 Non installée sur ce PC | driver missing or printer renamed (`QL800_PRINTER`) |
| 🟠 Plus d'étiquettes / Capot ouvert / Bourrage papier | load a roll, close the cover, clear the jam |
| 🔴 Agent d'impression injoignable | the agent is not running (`npm run print-agent`) or wrong URL |

4. In the attendee table, the **QL-800** button prints a badge instantly
   (attendee checked in and assigned to a group). If direct printing fails,
   the toast shows the reason and the classic print window opens instead.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `le port 9100 est déjà utilisé` | an agent is already running. Close it, or use `QL800_PORT` |
| Printer listed but status *Non connectée* | Editor Lite mode is on, or the USB cable is unplugged |
| Red LED blinks after printing | roll width in the dashboard ≠ loaded roll, or empty roll |
| Label printed but cut too short/long | adjust the length in **Format de l'étiquette** and reprint the test label |
| Dashboard on an `https://` address cannot reach the agent | allow Chrome/Edge to access devices on the local network when it asks; the agent already sends the required `Access-Control-Allow-Private-Network` header |
| `OpenPrinter 'Brother QL-800'` error | printer name differs: check `Get-Printer` and set `QL800_PRINTER` |

Linux setups use the `brother_ql` backend instead: see *Brother QL-800 direct
printing* in the [README](../README.md).
