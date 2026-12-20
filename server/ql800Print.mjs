/**
 * Logique pure de l'agent d'impression Brother QL-800 (testable sans
 * imprimante : aucune E/S, aucun processus enfant ici — cf. printAgent.mjs).
 */

/** Longueur max du préfixe d'une data URL PNG (marge sur le standard). */
const PNG_DATA_URL_PREFIX = 'data:image/png;base64,'

/**
 * Décode une data URL PNG (`data:image/png;base64,…`) en Buffer.
 * Retourne null si le format est invalide ou si l'image dépasse maxBytes.
 *
 * @param {unknown} payload
 * @param {number} maxBytes
 * @returns {Buffer | null}
 */
export function parsePngDataUrl(payload, maxBytes = 8_000_000) {
  if (typeof payload !== 'string' || !payload.startsWith(PNG_DATA_URL_PREFIX)) return null
  const b64 = payload.slice(PNG_DATA_URL_PREFIX.length)
  // Le base64 ajoute ~33 % : rejet rapide avant décodage
  if (b64.length > Math.ceil(maxBytes / 3) * 4) return null
  let buffer
  try {
    buffer = Buffer.from(b64, 'base64')
  } catch {
    return null
  }
  if (buffer.length === 0 || buffer.length > maxBytes) return null
  // Signature PNG : 8 octets fixes
  const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (buffer.length < PNG_MAGIC.length || !buffer.subarray(0, 8).equals(PNG_MAGIC)) return null
  return buffer
}

/**
 * Construit la ligne de commande brother_ql, ex. :
 *   brother_ql -b file -p file:///dev/usb/lp0 -m QL-800 print -l 62 badge.png
 * La QL-800 coupe automatiquement en fin d'étiquette.
 *
 * @param {{ model?: string, printer?: string, label?: string, imagePath: string }} opts
 * @returns {string[]}
 */
export function buildBrotherQlArgs({
  model = 'QL-800',
  printer = 'file:///dev/usb/lp0',
  label = '62',
  imagePath,
}) {
  if (!imagePath) throw new Error('imagePath requis')
  if (String(imagePath).startsWith('-')) throw new Error('imagePath invalide')
  return ['-b', 'file', '-p', String(printer), '-m', String(model), 'print', '-l', String(label), String(imagePath)]
}

/**
 * Rouleau à utiliser pour une impression : celui demandé par le client
 * (`label` du POST /print, ex. 62) ou, à défaut, celui de la config de
 * l'agent. Backend `windows` : rouleaux continus supportés uniquement
 * (12, 29, 38, 50, 54, 62) ; `brother_ql` : identifiant alphanumérique
 * (ex. 62red). Retourne null si la valeur demandée est invalide.
 *
 * @param {unknown} requested
 * @param {{ backend: string, label: string }} config
 * @param {readonly string[]} windowsLabels
 * @returns {string | null}
 */
export function resolveLabel(requested, config, windowsLabels) {
  if (requested === undefined || requested === null || requested === '') return String(config.label)
  const label = String(requested).trim()
  if (config.backend === 'windows') return windowsLabels.includes(label) ? label : null
  return /^[0-9a-z]{1,16}$/i.test(label) ? label : null
}

/** Backends d'impression : spouleur Windows (RAW) ou CLI Python brother_ql. */
export const BACKENDS = ['windows', 'brother_ql']

/** Nom de l'imprimante créé par le pilote Brother officiel sous Windows. */
export const DEFAULT_WINDOWS_PRINTER = 'Brother QL-800'
export const DEFAULT_BROTHER_QL_PRINTER = 'file:///dev/usb/lp0'

/**
 * Configuration de l'agent depuis l'environnement, avec valeurs par défaut.
 * Le backend par défaut dépend de l'OS : `windows` (spouleur, pilote Brother
 * officiel, aucun Python requis) sous Windows, `brother_ql` ailleurs.
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 * @param {string} [platform] process.platform
 */
export function agentConfigFromEnv(env, platform = process.platform) {
  const requested = String(env.QL800_BACKEND ?? '').trim().toLowerCase()
  const backend = BACKENDS.includes(requested)
    ? requested
    : platform === 'win32'
      ? 'windows'
      : 'brother_ql'
  const port = Number(env.QL800_PORT)
  return {
    backend,
    host: env.QL800_HOST || '127.0.0.1',
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 9100,
    model: env.QL800_MODEL || 'QL-800',
    printer:
      env.QL800_PRINTER ||
      (backend === 'windows' ? DEFAULT_WINDOWS_PRINTER : DEFAULT_BROTHER_QL_PRINTER),
    label: env.QL800_LABEL || '62',
  }
}

/**
 * Worker PowerShell persistant pour le backend `windows` : charge une seule
 * fois le code d'accès au spouleur (winspool.drv), puis traite une commande
 * JSON par ligne sur stdin et répond une ligne JSON sur stdout :
 *
 *   {"op":"check","printer":"Brother QL-800"}
 *   {"op":"print","printer":"Brother QL-800","file":"C:\\…\\job.bin"}
 *   → {"ok":true,"detail":"…"} | {"ok":false,"detail":"message d'erreur"}
 *
 * `print` envoie le fichier tel quel en type de données RAW : le pilote
 * Brother laisse passer le flux raster généré par ql800Raster.mjs. Les
 * valeurs arrivent en JSON (aucune interpolation dans le script, donc aucune
 * injection possible). Démarrer PowerShell + Add-Type coûte plusieurs
 * secondes : d'où un processus unique réutilisé entre les impressions.
 */
export const WINDOWS_SPOOLER_WORKER_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class EtpRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr handle);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern int StartDocPrinter(IntPtr handle, int level, [In] DOCINFO info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool WritePrinter(IntPtr handle, byte[] data, int count, out int written);
  static Exception Fail(string step) {
    return new Win32Exception(Marshal.GetLastWin32Error(), step);
  }
  public static void Send(string printer, byte[] data) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw Fail("OpenPrinter '" + printer + "'");
    try {
      DOCINFO info = new DOCINFO { pDocName = "Badge (Event Ticket Dashboard)", pDataType = "RAW" };
      if (StartDocPrinter(h, 1, info) == 0) throw Fail("StartDocPrinter");
      try {
        if (!StartPagePrinter(h)) throw Fail("StartPagePrinter");
        int written;
        if (!WritePrinter(h, data, data.Length, out written)) throw Fail("WritePrinter");
        if (written != data.Length) throw new Exception("WritePrinter : écriture incomplète");
        EndPagePrinter(h);
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
'@
function Reply($ok, $detail, $code) {
  if (-not $code) { $code = $(if ($ok) { 'ready' } else { 'error' }) }
  [Console]::Out.WriteLine((@{ ok = [bool]$ok; code = [string]$code; detail = [string]$detail } | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}
# DetectedErrorState (Win32_Printer) -> code de statut
$errorStates = @{ 4 = 'no_media'; 7 = 'cover_open'; 8 = 'jammed'; 9 = 'offline' }
Reply $true 'ready'
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $cmd = $line | ConvertFrom-Json
    if ($cmd.op -eq 'check') {
      $name = [string]$cmd.printer
      $p = Get-CimInstance -ClassName Win32_Printer | Where-Object { $_.Name -eq $name } | Select-Object -First 1
      if (-not $p) {
        Reply $false ("imprimante « " + $name + " » introuvable dans Windows (pilote installé ?)") 'not_found'
      } else {
        $port = [string]$p.PortName
        # USB : l'imprimante existe même débranchée ; on vérifie que le
        # périphérique USBPRINT de son port (…&USB001) est présent.
        $connected = $true
        if ($port -like 'USB*') {
          $devices = @(Get-CimInstance -ClassName Win32_PnPEntity -Filter "PNPDeviceID LIKE 'USBPRINT%'" |
            Where-Object { $_.PNPDeviceID -like ('*&' + $port) })
          $connected = $devices.Count -gt 0
        }
        $state = $errorStates[[int]$p.DetectedErrorState]
        if (-not $connected) {
          Reply $false ("« " + $name + " » non connectée (" + $port + ") : câble USB, alimentation, LED Editor Lite éteinte ?") 'disconnected'
        } elseif ($p.WorkOffline -or $p.PrinterStatus -eq 7) {
          Reply $false ("« " + $name + " » hors ligne") 'offline'
        } elseif ($state) {
          Reply $false ("« " + $name + " » : " + $state) $state
        } else {
          Reply $true ("prête (" + $port + ")") 'ready'
        }
      }
    } elseif ($cmd.op -eq 'print') {
      [EtpRawPrinter]::Send([string]$cmd.printer, [IO.File]::ReadAllBytes([string]$cmd.file))
      Reply $true 'envoyé'
    } else {
      Reply $false ("commande inconnue : " + $cmd.op)
    }
  } catch {
    Reply $false $_.Exception.Message
  }
}
`
