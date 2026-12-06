# The setup on the Actions Windows runner: the setup window round the NSIS setup, as it ships.
#   check: the setup's --check loads its page, fonts and pictures, and finds the NSIS setup inside whole;
#     with -Art rumi or pip, it shows that mascot (a release passes -Art rumi, so it can't ship Pip)
#   fresh: /S with /D= on a profile that has never had the app: no window and no WebView2 at any point,
#     its Temp folder gone after, the app installed in that folder and nowhere else, not opened, and
#     Installed apps' uninstall line runs the uninstaller passively (/P). That line, run as Installed
#     apps runs it, removes the app and keeps every file in %APPDATA%
#   old: -OldSetup, the last release's own setup, installs at -OldVersion, and runs once as smoke runs it:
#     the installed exe finds the installed app folder, takes the test buddy (first-buddy.ps1), quits by
#     itself, leaves no process behind, and writes its settings and library
#   upgrade: as winget's UpgradeBehavior install does it, -Setup with /S straight over the old install,
#     with Start with Windows on. The Run value is as it was, and every data file is kept, by its hash
#   install: the exe is -Exe byte for byte, the app folder is -App file for file, the licence files are
#     there and nothing else, the Start menu entry points at the exe, and Installed apps has it at -Version
#   second: the upgraded install runs, on the data the first run left
#   window: the setup run as a person runs it, with no switches: its window shows, it installs (the
#     installed exe is written again after it starts), closes by itself with code 0 and opens the app,
#     and its Temp folder goes
#   asked: with Desktop Buddies open, the window asks first. Not now: code 1, nothing installed, the app
#     still running. Update: the app closes, the setup installs, and the app opens again
#   inner: the NSIS setup inside, taken out of -Setup and run on its own. Without /S or /P: 20, nothing
#     done. With the app open and /NOCLOSE: 22, the app still running and nothing written. Two at once:
#     the second exits with 21. With the lock held, the setup passes 21 on, and its window says another
#     setup is running. A registered uninstall line to a missing file: installed all the same, nothing
#     waiting. Installed apps' entry made read-only with a deny entry: 26, never 0. /P over the same
#     version: Start with Windows kept. A second install in another folder (/D=), then the first
#     folder's uninstaller: the second's Installed apps entry, Start with Windows and shortcuts stay.
#     /D= at a folder with someone else's LICENSE and uninstall.exe in it: 29, and both untouched
#   by hand: the uninstaller run from the program folder (it reruns itself from %TEMP%): its page has no
#     box at all, and every file in %APPDATA% is kept, by its hash
#   quoted: lines this setup doesn't take (/ARGS with a quoted /P in it, /UPDATE, junk, a lower-case
#     switch, /S with /P, a lone surrogate, and a tab after an unquoted program name, given to
#     CreateProcess as it is), over the last release: each exits with 14, with no window, no Temp
#     folder and nothing written
#   inner, by hand, quoted and fallback each report a failure of their own and let the next phase run
#   fallback: the last release again, then the setup with WebView2 made unusable to it: no window of its
#     own, the NSIS setup's progress window (/P) and no uninstaller of any version run, the app opened
#     after, the buddies kept, and Start with Windows kept, the same version or not
#   uninstall: QuietUninstallString, as winget runs it: the program folder, the shortcuts and the
#     Installed apps entry are gone, and every data file in %APPDATA% is kept, by its hash
# It installs into this user's real profile, so it refuses to run anywhere but the Actions runner, and
# only on one that has never had the app. Once past those checks, everything this run made is its own,
# and the cleanup takes it all away again, data included, so the runner is as it was.
#
# -CheckOnly runs the setup's --check and nothing else, for the release: it needs -Setup alone.
# -SetupOnly runs the checks and stops before the install: no window, no process, no mouse. Any error
# ends the run with "FAIL run.error <message> at line <n>" in -Out's installer-check.txt, written before
# the cleanup, which notes its own errors and never hides that one.
param(
  [Parameter(Mandatory)][string]$Setup,
  [string]$OldSetup,
  [string]$OldVersion,
  [string]$Exe,
  [string]$App,
  [string]$Version,
  [string]$Out = 'results',
  [int]$Seconds = 25,
  [ValidateSet('rumi', 'pip', 'either')][string]$Art = 'either',
  [switch]$CheckOnly,
  [switch]$SetupOnly
)
$ErrorActionPreference = 'Stop'

# PowerShell's names ignore case: a script variable named like a parameter is that parameter, and
# takes its type. So nothing below reuses a parameter's name in any case.
$results = [System.Collections.Generic.List[string]]::new()
$resultsFile = ''
function Expect($what, $ok, $detail = '') {
  $line = "$(if ($ok) { 'PASS' } else { 'FAIL' }) $what $detail"
  $results.Add($line); Write-Host $line
}
function Note($line) { $results.Add("INFO $line"); Write-Host "INFO $line" }
# Never throws: results go to the file once -Out is made, and to the console always.
function Save-Results {
  if (-not $script:resultsFile) { Write-Host 'no installer-check.txt: -Out was never made'; return }
  try { $results | Set-Content -LiteralPath $script:resultsFile -Encoding UTF8 } catch { Write-Host "could not write $($script:resultsFile): $($_.Exception.Message)" }
}
# An error's message and where it was thrown. -File drops the line from the console's own report.
function Error-Line($e) {
  $i = $e.InvocationInfo
  $where = if ($i -and $i.ScriptLineNumber) { " at line $($i.ScriptLineNumber)$(if ($i.ScriptName -and $i.ScriptName -ne $PSCommandPath) { ' of ' + [IO.Path]::GetFileName($i.ScriptName) })" } else { ' at an unknown line' }
  return "$($e.Exception.Message)$where"
}
# One cleanup step: its error is noted, and the next step still runs.
function Tidy($what, [scriptblock]$step) {
  try { . $step } catch { Expect "cleanup.$what" $false (Error-Line $_) }
}
# An error outside the try below stops the run: said with its line, and kept in installer-check.txt.
trap {
  $msg = "FAIL run.error $(Error-Line $_)"
  Write-Host $msg; Write-Host $_.ScriptStackTrace
  try { if ($null -ne $results) { $results.Add($msg); if ($Out -and (Test-Path -LiteralPath $Out -PathType Container)) { $results | Set-Content -LiteralPath (Join-Path $Out 'installer-check.txt') } } } catch { Write-Host "could not save: $($_.Exception.Message)" }
  break
}

function Hash-Of($path) { return (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash }
# Paths below a folder, relative to it, sorted.
function Files-In($dir) {
  if (-not (Test-Path -LiteralPath $dir -PathType Container)) { return @() }
  return @(Get-ChildItem -LiteralPath $dir -Recurse -File -Force | ForEach-Object { $_.FullName.Substring($dir.Length + 1) } | Sort-Object)
}
# Every file below a folder by its relative path and hash, one per line, sorted: equal only if all are.
function Snapshot($dir) { if (-not (Test-Path -LiteralPath $dir -PathType Container)) { return '' }; return (@(Get-ChildItem -LiteralPath $dir -Recurse -File -Force | ForEach-Object { "$($_.FullName.Substring($dir.Length + 1)) $(Hash-Of $_.FullName)" } | Sort-Object) -join "`n") }
# A path inside a folder, by whole folder names: C:\a\Desktop Buddies2 isn't inside C:\a\Desktop Buddies.
# Start with Windows: the value under Run named for the product, or $null.
function Run-Value { return (Get-ItemProperty -LiteralPath $runKey -Name $product -ErrorAction SilentlyContinue).$product }
function Under($path, $dir) { return [bool]$path -and $path.StartsWith($dir.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) }

# What the cleanup reads. Each stays empty until the step that makes it. Nothing is this run's to clean
# up until $owned, set once the profile is known to have had none of it.
$owned = $false; $appProc = $null; $setupProc = $null; $installed = $false; $installDir = ''; $uninstaller = ''; $work = ''; $log = ''; $exeName = ''
$customInstalled = $false; $customDir = ''; $customUninstaller = ''
$userData = ''; $webData = ''; $productKey = ''; $makerKey = ''; $makerKeyWas = $true; $runKey = ''; $product = ''; $seededRun = $false; $runKeyMade = $false
$denied = $false; $twoDir = ''; $twoInstalled = $false

try {
  # ---------- the parameters, and nothing started yet
  if ($env:GITHUB_ACTIONS -ne 'true') { throw 'this installs into the real user profile, so it runs on the Actions runner only' }
  if (-not (Test-Path -LiteralPath $Setup -PathType Leaf)) { throw "-Setup '$Setup' is not a file" }
  if ($CheckOnly -and $SetupOnly) { throw '-CheckOnly and -SetupOnly are two different runs' }
  if (-not $CheckOnly) {
    if (-not $OldSetup -or -not (Test-Path -LiteralPath $OldSetup -PathType Leaf)) { throw "-OldSetup '$OldSetup' is not a file" }
    if (-not $Exe -or -not (Test-Path -LiteralPath $Exe -PathType Leaf)) { throw "-Exe '$Exe' is not a file" }
    if (-not $App -or -not (Test-Path -LiteralPath $App -PathType Container)) { throw "-App '$App' is not a folder" }
    if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "-Version '$Version' isn't a version like 1.2.3" }
    if ($OldVersion -notmatch '^\d+\.\d+\.\d+$') { throw "-OldVersion '$OldVersion' isn't a version like 1.2.3" }
    # the last release, so as long as this one hasn't moved on yet, the same version: then the setup reinstalls
    if ([version]$OldVersion -gt [version]$Version) { throw "-OldVersion $OldVersion is above -Version $Version" }
    if ($Seconds -lt 10) { throw "-Seconds $Seconds is below 10" }
    $OldSetup = (Resolve-Path -LiteralPath $OldSetup).Path
    $Exe = (Resolve-Path -LiteralPath $Exe).Path
    $App = (Resolve-Path -LiteralPath $App).Path
  }
  $Setup = (Resolve-Path -LiteralPath $Setup).Path
  New-Item -ItemType Directory -Force $Out | Out-Null
  $Out = (Resolve-Path -LiteralPath $Out).Path
  $resultsFile = Join-Path $Out 'installer-check.txt'
  Note "mode $(if ($CheckOnly) { "check only, art $Art" } elseif ($SetupOnly) { 'setup only: stops before the install' } else { 'full run' })"

  # An installer or uninstaller with its switches, waited for. Its exit code comes back.
  function Run-Waited($path, $flags, $what) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $path; $psi.Arguments = $flags; $psi.UseShellExecute = $false
    $p = [System.Diagnostics.Process]::Start($psi)
    if (-not $p.WaitForExit(180000)) { $p.Kill(); throw "$what did not finish in 3 minutes" }
    return $p.ExitCode
  }
  # The NSIS setup inside a setup, written to $to: after the window's own bytes, "DBSETUP1" and its
  # length, little-endian, and then the setup, to the end of the file (a build with no signature after).
  function Inner-Of($path, $to) {
    $b = [IO.File]::ReadAllBytes($path)
    $magic = [Text.Encoding]::ASCII.GetBytes('DBSETUP1')
    $at = [Array]::IndexOf($b, $magic[0])
    while ($at -ge 0 -and $at + 16 -le $b.Length) {
      $same = $true
      for ($i = 1; $i -lt 8; $i++) { if ($b[$at + $i] -ne $magic[$i]) { $same = $false; break } }
      if ($same -and [uint64]$at + 16 + [BitConverter]::ToUInt64($b, $at + 8) -eq [uint64]$b.Length) {
        $bytes = New-Object byte[] ($b.Length - $at - 16)
        [Array]::Copy($b, $at + 16, $bytes, 0, $bytes.Length)
        [IO.File]::WriteAllBytes($to, $bytes)
        return $true
      }
      $at = [Array]::IndexOf($b, $magic[0], $at + 1)
    }
    return $false
  }
  # The setup's page, as its --check finds it: loaded, with its fonts and pictures, the NSIS setup inside
  # whole, and the mascot -Art asks for.
  function Check-Page {
    $report = Join-Path $Out 'setup-check.json'
    $code = Run-Waited $Setup "--check `"$report`"" 'the setup check'
    $checked = if (Test-Path -LiteralPath $report) { Get-Content -Raw -LiteralPath $report | ConvertFrom-Json } else { $null }
    Expect 'check.exit' ($code -eq 0) "code $code"
    $page = if ($checked) { $checked.page } else { $null }
    Expect 'check.page' ($page -and $page.ok -and $page.fonts.DynaPuff -and $page.fonts.Lexend -and $page.pictures -gt 0) "art $($page.art), $($page.pictures) pictures, fonts $(if ($page) { ($page.fonts.PSObject.Properties | ForEach-Object { "$($_.Name) $($_.Value)" }) -join ', ' })"
    Expect 'check.art' ($page -and ($Art -eq 'either' -or $page.art -eq $Art)) "shows $(if ($page) { $page.art } else { 'nothing' }), wanted $Art"
    Expect 'check.payload' ($checked -and $checked.payload -eq 'ok') "the NSIS setup inside: $(if ($checked) { $checked.payload } else { 'no report' })"
    Note "WebView2 $(if ($checked) { $checked.webview } else { 'unknown' })"
    $code = Run-Waited $Setup "--check `"$report`" /S" 'the setup check with /S'
    Expect 'check.alone' ($code -eq 14) "--check with anything else is refused: code $code"
    $code = Run-Waited $Setup "--check`t`"$report`" /S" 'the setup check after a tab, with /S'
    Expect 'check.tab' ($code -eq 14) "a tab is a space to --check: refused, code $code"
    $code = Run-Waited $Setup '--check setup-check.json' 'the setup check with a relative file'
    Expect 'check.absolute' ($code -eq 14) "--check takes a full path only: code $code"
  }
  if ($CheckOnly) {
    Check-Page
  } else {
  . (Join-Path $PSScriptRoot 'first-buddy.ps1')

  # Where Tauri's per-user NSIS installer puts things, by the product name.
  $exeName = Split-Path -Leaf $Exe
  $product = 'Desktop Buddies'
  $installDir = Join-Path $env:LOCALAPPDATA $product
  $installedExe = Join-Path $installDir $exeName
  $installedApp = Join-Path $installDir 'app'
  $uninstaller = Join-Path $installDir 'uninstall.exe'
  $arpSub = "Software\Microsoft\Windows\CurrentVersion\Uninstall\$product"
  $arpKey = "HKCU:\$arpSub"
  # the NSIS setup's lock: one install or uninstall at a time, for this user
  $lockName = 'Local\dev.exvanitas.desktop-buddies.setup'
  # where the installer keeps its install folder, which its uninstaller leaves
  $makerKey = 'HKCU:\Software\exvanitas'
  $productKey = "$makerKey\$product"
  $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  $menuLink = Join-Path ([Environment]::GetFolderPath('Programs')) "$product.lnk"
  $deskLink = Join-Path ([Environment]::GetFolderPath('Desktop')) "$product.lnk"
  # The app's own folders: the library and settings, and WebView2's.
  $userData = Join-Path $env:APPDATA 'dev.exvanitas.desktop-buddies'
  $webData = Join-Path $env:LOCALAPPDATA 'dev.exvanitas.desktop-buddies'
  $log = Join-Path $userData 'logs\app.log'
  $root = Join-Path $PSScriptRoot '..\..\..'
  $licences = @('LICENSE', 'NOTICE', 'TRADEMARKS.md')
  foreach ($name in $licences) { if (-not (Test-Path -LiteralPath (Join-Path $root $name) -PathType Leaf)) { throw "there's no $name at the root" } }
  foreach ($place in $installDir, $menuLink, $deskLink, $arpKey, $productKey, $userData, $webData) {
    if (Test-Path -LiteralPath $place) { throw "$place is there already: this needs a runner that has never had the app" }
  }
  if ($null -ne (Get-ItemProperty -LiteralPath $runKey -Name $product -ErrorAction SilentlyContinue)) { throw "Start with Windows is on already: this needs a runner that has never had the app" }
  $makerKeyWas = Test-Path -LiteralPath $makerKey
  $wantApp = Files-In $App
  if ($wantApp.Count -eq 0) { throw "-App '$App' is empty" }
  Expect 'setup.checks' $true "setup $Setup, old $OldSetup, app $App ($($wantApp.Count) files), version $Version, out $Out"

  if ($SetupOnly) {
    Note 'setup_only stopped before the install: no window opened, no process started, no mouse moved'
  } else {
    if (Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($exeName)) -ErrorAction SilentlyContinue) { throw 'Desktop Buddies is running already' }
    function Wait-For($what, [scriptblock]$test, $limit = 60) {
      $t = [Diagnostics.Stopwatch]::StartNew()
      do { if (& $test) { return $true }; Start-Sleep -Milliseconds 250 } while ($t.Elapsed.TotalSeconds -lt $limit)
      Write-Host "gave up waiting for $what"
      return $false
    }
    function Uninstall-Done($from = $uninstaller) { return -not (Test-Path -LiteralPath $from) -and -not (Test-Path -LiteralPath $arpKey) }
    # An uninstall line as Installed apps keeps it, run as Windows runs it: the quoted exe, then its switches.
    function Run-Line($line, $what) {
      if ("$line" -notmatch '^"([^"]+)" (/\w+)$') { throw "$what isn't a quoted exe and one switch: '$line'" }
      return Run-Waited $Matches[1] $Matches[2] $what
    }
    # The setup's own Temp folders, by name.
    $tempRoot = [IO.Path]::GetTempPath()
    function Setup-Temps { return @(Get-ChildItem -LiteralPath $tempRoot -Directory -Force -Filter 'desktop-buddies-setup-*' -ErrorAction SilentlyContinue | ForEach-Object Name | Sort-Object) }
    function New-Temps($before) { return @(Setup-Temps | Where-Object { $before -notcontains $_ }) }
    # Every top-level window on screen, by the PID of the process it belongs to.
    Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class OnScreen {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static uint[] Owners() {
    var seen = new HashSet<uint>();
    EnumProc each = (h, l) => { if (IsWindowVisible(h)) { uint p; GetWindowThreadProcessId(h, out p); seen.Add(p); } return true; };
    EnumWindows(each, IntPtr.Zero);
    GC.KeepAlive(each);
    var all = new uint[seen.Count]; seen.CopyTo(all); return all;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, System.Text.StringBuilder s, int n);
  public static string[] Titles() {
    var seen = new List<string>();
    EnumProc each = (h, l) => { if (IsWindowVisible(h)) { var b = new System.Text.StringBuilder(256); GetWindowTextW(h, b, 256); if (b.Length > 0) seen.Add(b.ToString()); } return true; };
    EnumWindows(each, IntPtr.Zero);
    GC.KeepAlive(each);
    return seen.ToArray();
  }
}
// When a file was last changed in any way, as NTFS keeps it: a file the installer writes again changes
// then, though NSIS gives it the build's own modified time.
public static class FileTimes {
  [StructLayout(LayoutKind.Sequential)] struct Basic { public long Creation, LastAccess, LastWrite, Change; public uint Attributes; }
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sa, uint d, uint f, IntPtr t);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetFileInformationByHandleEx(IntPtr h, int c, out Basic b, uint n);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  public static DateTime Changed(string path) {
    IntPtr h = CreateFileW(path, 0x80, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero);
    if (h == new IntPtr(-1)) throw new System.ComponentModel.Win32Exception();
    try {
      Basic b;
      if (!GetFileInformationByHandleEx(h, 0, out b, (uint)Marshal.SizeOf(typeof(Basic)))) throw new System.ComponentModel.Win32Exception();
      return DateTime.FromFileTimeUtc(b.Change);
    } finally { CloseHandle(h); }
  }
}
// A classic dialog of another process, by plain Win32 messages, which Windows passes between
// processes: its windows by title, their controls, a box's text and tick, and a button pressed as its
// dialog hears a click (WM_COMMAND with the button's id), which needs no focus.
public static class Dialogs {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h, int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, System.Text.StringBuilder l, uint f, uint t, out IntPtr r);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);
  [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h, int id);
  public static string Text(IntPtr h) { var b = new System.Text.StringBuilder(512); IntPtr r; SendMessageTimeoutW(h, 0x000D, (IntPtr)512, b, 2, 2000, out r); return b.ToString(); }
  public static string ClassOf(IntPtr h) { var b = new System.Text.StringBuilder(256); GetClassNameW(h, b, 256); return b.ToString(); }
  public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  public static bool Enabled(IntPtr h) { return IsWindowEnabled(h) && IsWindowVisible(h); }
  public static int Id(IntPtr h) { return GetDlgCtrlID(h); }
  // the wizard's own Next, Uninstall or Close: id 1 on the outer dialog, not on a page inside it
  public static IntPtr Next(IntPtr top) { return GetDlgItem(top, 1); }
  public static IntPtr[] Tops(string cls) {
    var all = new List<IntPtr>();
    EnumProc each = (h, l) => { if (IsWindowVisible(h) && ClassOf(h) == cls) all.Add(h); return true; };
    EnumWindows(each, IntPtr.Zero); GC.KeepAlive(each);
    return all.ToArray();
  }
  public static IntPtr[] Kids(IntPtr top) {
    var all = new List<IntPtr>();
    EnumProc each = (h, l) => { all.Add(h); return true; };
    EnumChildWindows(top, each, IntPtr.Zero); GC.KeepAlive(each);
    return all.ToArray();
  }
  // a check box: the Button class with BS_CHECKBOX or BS_AUTOCHECKBOX
  public static bool IsBox(IntPtr h) { int t = GetWindowLongW(h, -16) & 0xF; return ClassOf(h) == "Button" && (t == 2 || t == 3) && IsWindowVisible(h); }
  public static void Tick(IntPtr h) { IntPtr r; SendMessageTimeoutW(h, 0x00F1, (IntPtr)1, IntPtr.Zero, 2, 2000, out r); }
  public static bool Ticked(IntPtr h) { IntPtr r; SendMessageTimeoutW(h, 0x00F0, IntPtr.Zero, IntPtr.Zero, 2, 2000, out r); return r == (IntPtr)1; }
  public static bool Command(IntPtr top, IntPtr button) { return PostMessageW(top, 0x0111, (IntPtr)GetDlgCtrlID(button), button); }
}
// A program started by its full path with its command line exactly as given, as a launcher can start
// it (.NET quotes the program's name itself): its exit code, or -1 if it hadn't ended in time, when
// it's stopped.
public static class Raw {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct StartupInfo { public int cb; public string reserved, desktop, title; public int x, y, w, h, cx, cy, fill, flags; public short show, reserved2; public IntPtr reserved3, stdin, stdout, stderr; }
  [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr process, thread; public int pid, tid; }
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessW(string app, System.Text.StringBuilder line, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string dir, ref StartupInfo si, out ProcessInfo pi);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr h, uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  public static long Run(string app, string line, uint ms) {
    var si = new StartupInfo(); si.cb = Marshal.SizeOf(typeof(StartupInfo)); ProcessInfo pi;
    if (!CreateProcessW(app, new System.Text.StringBuilder(line), IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, null, ref si, out pi)) throw new System.ComponentModel.Win32Exception();
    try {
      if (WaitForSingleObject(pi.process, ms) != 0) { TerminateProcess(pi.process, 1); return -1; }
      uint code; GetExitCodeProcess(pi.process, out code); return code;
    } finally { CloseHandle(pi.process); CloseHandle(pi.thread); }
  }
}
"@
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $uia = [System.Windows.Automation.AutomationElement]
    $scope = [System.Windows.Automation.TreeScope]
    # A control in a top-level window, found by UI Automation: by its name (with any & taken out) and
    # type, in a window of one of $owners' processes, or, with no owners, a window whose title is $title.
    # Waited for up to $limit seconds; $null if it never shows.
    function Find-Control($owners, $title, $name, $type, $limit = 30) {
      $t = [Diagnostics.Stopwatch]::StartNew()
      $isType = New-Object System.Windows.Automation.PropertyCondition($uia::ControlTypeProperty, $type)
      do {
        foreach ($top in $uia::RootElement.FindAll($scope::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
          try {
            $mine = if ($owners) { $owners -contains $top.Current.ProcessId } else { $top.Current.Name -eq $title }
            if (-not $mine) { continue }
            foreach ($c in $top.FindAll($scope::Descendants, $isType)) {
              if ($null -eq $name -or ($c.Current.Name -replace '&', '') -eq $name) { return $c }
            }
          } catch { }
        }
        Start-Sleep -Milliseconds 250
      } while ($t.Elapsed.TotalSeconds -lt $limit)
      return $null
    }
    # A button's own press, through UI Automation. False if it can't be pressed.
    function Press($button) {
      $invoke = $null
      if (-not $button -or -not $button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) { return $false }
      $invoke.Invoke()
      return $true
    }
    $button = [System.Windows.Automation.ControlType]::Button
    # The setup with no switches, not waited for: its window is pressed through UI Automation.
    function Start-Setup([hashtable]$envs = @{}) {
      $psi = New-Object System.Diagnostics.ProcessStartInfo
      $psi.FileName = $Setup; $psi.Arguments = ''; $psi.UseShellExecute = $false
      foreach ($k in $envs.Keys) { $psi.EnvironmentVariables[$k] = $envs[$k] }
      $script:setupProc = [System.Diagnostics.Process]::Start($psi)
      return $script:setupProc
    }
    # The buddies, by hash: every file under library\ in a snapshot.
    function Buddies($snap) { return (@($snap -split "`n" | Where-Object { $_ -like 'library\*' }) -join "`n") }
    # A process and every process it started, by PID, from one look at the process table.
    function Tree($procs, $root) {
      $ids = [System.Collections.Generic.HashSet[uint32]]::new(); [void]$ids.Add([uint32]$root)
      do { $grew = $false; foreach ($p in $procs) { if ($ids.Contains([uint32]$p.ParentProcessId) -and $ids.Add([uint32]$p.ProcessId)) { $grew = $true } } } while ($grew)
      return ,$ids
    }
    # A process and every process it started, stopped by their PIDs.
    function Stop-Tree($root) {
      $procs = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name)
      foreach ($id in (Tree $procs $root)) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
    }
    # A dialog of one of these processes waiting for a click: its wizard's button (id 1: Next, Install,
    # OK) enabled. A passive or silent setup's progress page keeps it greyed out until it closes.
    function Waiting-Dialog($tree) {
      foreach ($top in @([Dialogs]::Tops('#32770') | Where-Object { $tree.Contains([uint32][Dialogs]::Pid($_)) })) {
        $next = [Dialogs]::Next($top)
        if ($next -ne [IntPtr]::Zero -and [Dialogs]::Enabled($next)) { return "'$([Dialogs]::Text($top))', its '$([Dialogs]::Text($next) -replace '&', '')' button ready" }
      }
      return $null
    }
    # The setup with its switches, watched every 100 ms until it ends: how often any process of it had
    # a window on screen, or a WebView2 running, and any dialog of it left waiting for a click for 5 s,
    # which is stopped there, by its PIDs, and said. Its exit code comes back with what was seen.
    function Run-Watched($flags, $what, $limit = 180, [hashtable]$envs = @{}) {
      $psi = New-Object System.Diagnostics.ProcessStartInfo
      $psi.FileName = $Setup; $psi.Arguments = $flags; $psi.UseShellExecute = $false
      foreach ($k in $envs.Keys) { $psi.EnvironmentVariables[$k] = $envs[$k] }
      $t = [Diagnostics.Stopwatch]::StartNew()
      $script:setupProc = [System.Diagnostics.Process]::Start($psi)
      $windows = 0; $webviews = 0; $looks = 0; $since = $null; $uninstallerSeen = $false; $wizard = $null; $waiting = $null
      while (-not $script:setupProc.WaitForExit(100)) {
        if ($t.Elapsed.TotalSeconds -gt $limit) { throw "$what did not finish in $limit seconds" }
        $procs = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name)
        $tree = Tree $procs $script:setupProc.Id
        $windows += @([OnScreen]::Owners() | Where-Object { $tree.Contains([uint32]$_) }).Count
        $webviews += @($procs | Where-Object { $_.Name -eq 'msedgewebview2.exe' -and $tree.Contains([uint32]$_.ProcessId) }).Count
        $looks++
        $dialog = Waiting-Dialog $tree
        if (-not $dialog) { $waiting = $null }
        elseif (-not $waiting) { $waiting = [Diagnostics.Stopwatch]::StartNew() }
        elseif ($waiting.Elapsed.TotalSeconds -gt 5) { $wizard = $dialog; Stop-Tree $script:setupProc.Id; break }
        # An uninstaller's window: a passive one shows its progress for a moment and closes by itself; one
        # still there after 20 s is a page waiting for a click that never comes. Said now, not at the limit.
        $asked = @([OnScreen]::Titles() | Where-Object { $_ -like "$product*Uninstall*" })
        if ($asked.Count) {
          $uninstallerSeen = $true
          if (-not $since) { $since = [Diagnostics.Stopwatch]::StartNew() }
          elseif ($since.Elapsed.TotalSeconds -gt 20) { throw "$what left an uninstaller's window open for 20 s, waiting for a click: $($asked -join ', ')" }
        } else { $since = $null }
      }
      $script:setupProc.WaitForExit()
      $code = $script:setupProc.ExitCode
      return @{ code = $code; windows = $windows; webviews = $webviews; looks = $looks; uninstaller = $uninstallerSeen; wizard = $wizard
        said = "code $code after $($t.ElapsedMilliseconds) ms"; seen = "windows in $windows and WebView2 in $webviews of $looks looks" }
    }
    # The installed app folder's files that aren't -App's, byte for byte, and any it has besides.
    function App-Differs($appDir) {
      $got = Files-In $appDir
      $differ = @($wantApp | Where-Object { -not (Test-Path -LiteralPath (Join-Path $appDir $_)) -or (Hash-Of (Join-Path $appDir $_)) -ne (Hash-Of (Join-Path $App $_)) })
      return @($differ + @($got | Where-Object { $wantApp -notcontains $_ }))
    }
    # The exe from the install folder, and WebView2's helpers on the app's own WebView2 folder.
    function Ours {
      return @(Get-CimInstance Win32_Process | Where-Object {
        (Under $_.ExecutablePath $installDir) -or
        ($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -and $_.CommandLine.IndexOf($webData, [StringComparison]::OrdinalIgnoreCase) -ge 0)
      })
    }
    # The installed exe, once, as smoke runs it, on the data folder a user gets. Waited for.
    function Launch([string]$argline) {
      $t = [Diagnostics.Stopwatch]::StartNew()
      $psi = New-Object System.Diagnostics.ProcessStartInfo
      $psi.FileName = $installedExe; $psi.UseShellExecute = $false; $psi.Arguments = $argline
      $script:appProc = [System.Diagnostics.Process]::Start($psi)
      $done = $script:appProc.WaitForExit(($Seconds + 30) * 1000)
      $code = if ($done) { $script:appProc.ExitCode } else { 'none, still running' }
      return @{ ok = ($done -and $script:appProc.ExitCode -eq 0); said = "code $code after $($t.ElapsedMilliseconds) ms" }
    }
    function Read-Log { if (Test-Path -LiteralPath $log) { return [IO.File]::ReadAllText($log) }; return '' }
    function Errors-In($text) { return @($text -split "`r?`n" | Where-Object { $_ -match '\b(error|rejected|hub error|failed)\b' }) }
    $shell = New-Object -ComObject WScript.Shell
    function Link-Target($lnk) { if (Test-Path -LiteralPath $lnk) { return $shell.CreateShortcut($lnk).TargetPath }; return '' }
    function Plain($names) { return @($names | ForEach-Object { if ($_ -eq $exeName) { 'the exe' } else { $_ } }) -join ', ' }
    $appLine = 'app ' + [regex]::Escape($installedApp) + ' data '

    # From here, what's in those places is this run's, and the cleanup takes it away.
    $owned = $true
    $work = Join-Path ([IO.Path]::GetTempPath()) ('installer-check-' + [guid]::NewGuid().ToString('n').Substring(0, 8))
    New-Item -ItemType Directory -Force $work | Out-Null

    # ---------- the setup's page, as its --check finds it
    Check-Page

    # ---------- fresh and silent, with /D=, on a profile that has never had the app
    $customDir = Join-Path $env:LOCALAPPDATA ('Desktop Buddies elsewhere ' + [guid]::NewGuid().ToString('n').Substring(0, 8))
    $customExe = Join-Path $customDir $exeName
    $customUninstaller = Join-Path $customDir 'uninstall.exe'
    $temps = Setup-Temps
    $customInstalled = $true
    $ran = Run-Watched "/S /D=$customDir" 'the fresh install'
    Expect 'fresh.exit' ($ran.code -eq 0) $ran.said
    Expect 'fresh.silent' ($ran.looks -gt 0 -and $ran.windows -eq 0 -and $ran.webviews -eq 0) $ran.seen
    Expect 'fresh.temp_gone' (Wait-For 'its Temp folder to go' { (New-Temps $temps).Count -eq 0 } 15) "left: $((New-Temps $temps) -join ', ')"
    Expect 'fresh.in_its_folder' ((Test-Path -LiteralPath $customExe) -and (Hash-Of $customExe) -eq (Hash-Of $Exe) -and (App-Differs (Join-Path $customDir 'app')).Count -eq 0) "/D=$customDir"
    Expect 'fresh.nowhere_else' (-not (Test-Path -LiteralPath $installDir)) 'nothing in the default folder'
    Expect 'fresh.not_opened' (@(Get-CimInstance Win32_Process | Where-Object { Under $_.ExecutablePath $customDir }).Count -eq 0) 'a silent install never opens the app'
    Expect 'fresh.start_menu' ((Link-Target $menuLink) -eq $customExe) "$product in the Start menu, to the exe in that folder"
    Expect 'fresh.desktop' ((Link-Target $deskLink) -eq $customExe) 'a desktop shortcut, to the exe in that folder, as /S has always made'
    $arp = Get-ItemProperty -LiteralPath $arpKey -ErrorAction SilentlyContinue
    Expect 'fresh.arp' ($arp -and $arp.DisplayVersion -eq $Version -and $arp.UninstallString -eq ('"' + $customUninstaller + '" /P') -and $arp.QuietUninstallString -eq ('"' + $customUninstaller + '" /S')) "uninstall '$($arp.UninstallString)', quiet '$($arp.QuietUninstallString)'"
    # a buddy's worth of data, for the uninstall to keep
    New-Item -ItemType Directory -Force (Join-Path $userData 'library\kept') | Out-Null
    [IO.File]::WriteAllText((Join-Path $userData 'library\kept\buddy.json'), '{"kept":"through the uninstall"}')
    $kept = Snapshot $userData
    $t = [Diagnostics.Stopwatch]::StartNew()
    $code = Run-Line $arp.UninstallString 'the uninstall line Installed apps runs'
    Expect 'fresh.uninstall_exit' ($code -eq 0) "code $code"
    Expect 'fresh.uninstalled' (Wait-For 'the uninstall' { Uninstall-Done $customUninstaller }) "after $($t.ElapsedMilliseconds) ms"
    $customInstalled = -not (Wait-For 'its folder to go' { -not (Test-Path -LiteralPath $customDir) } 15)
    Expect 'fresh.files_gone' (-not $customInstalled) "left: $(Plain (Files-In $customDir))"
    Expect 'fresh.data_kept' ((Snapshot $userData) -eq $kept) 'every file in %APPDATA%, by its hash'
    # The rest starts as a new user does: no data, and no folder remembered from that install.
    Remove-Item -LiteralPath $userData -Recurse -Force
    if (Test-Path -LiteralPath $productKey) { Remove-Item -LiteralPath $productKey -Recurse -Force }

    # ---------- the last release, as it shipped
    $installed = $true
    $code = Run-Waited $OldSetup '/S' 'the old install'
    Expect 'old.exit' ($code -eq 0) "code $code"
    $oldArp = Get-ItemProperty -LiteralPath $arpKey -ErrorAction SilentlyContinue
    Expect 'old.arp_version' ($oldArp -and $oldArp.DisplayVersion -eq $OldVersion) "Installed apps says '$($oldArp.DisplayVersion)'"

    # ---------- run once on it, on a fresh data folder
    $ran = Launch ((@('--seconds', $Seconds, '--no-manager') + (First-Buddy $installedApp $userData $work)) -join ' ')
    Expect 'run.exit' $ran.ok $ran.said
    $t = [Diagnostics.Stopwatch]::StartNew()
    Expect 'run.no_strays' (Wait-For 'its processes to go' { (Ours).Count -eq 0 } 15) "$((Ours).Count) left after $($t.ElapsedMilliseconds) ms"
    $text = Read-Log
    $bad = Errors-In $text
    Expect 'run.log_no_errors' ($text.Length -gt 0 -and $bad.Count -eq 0) "$($text.Length) characters; $(($bad | Select-Object -First 5) -join ' | ')"
    Expect 'run.log_app_folder' ($text -match $appLine) 'the installed exe found the installed app folder'
    Expect 'run.log_hub_up' ($text -match 'hub up: \d+ monitors, 1 in the library, 1 out') ([regex]::Match($text, 'hub up: [^\r\n]*').Value)
    Expect 'run.log_clean_quit' ($text -match 'quit: time limit reached')
    $buddy = Get-ChildItem -LiteralPath (Join-Path $userData 'library') -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike '.*' -and (Test-Path -LiteralPath (Join-Path $_.FullName 'buddy.json')) } | Select-Object -First 1
    Expect 'run.buddy_saved' ([bool]$buddy) "in the library: $(if ($buddy) { $buddy.Name } else { 'nobody' })"
    $beforeUpgrade = Snapshot $userData
    Expect 'run.data_written' ($beforeUpgrade -match '(?m)^settings\.json ' -and $beforeUpgrade -match '(?m)^library\\[^\r\n]*\\buddy\.json ') "$(@($beforeUpgrade -split "`n").Count) files in %APPDATA%"

    # ---------- upgrade, as winget's UpgradeBehavior install does it: the new setup straight over the
    # old install, with nothing uninstalled first. Start with Windows is on, as a user may have it.
    $runValue = '"' + $installedExe + '"'
    # A fresh profile may not have the Run key at all: make it, and take it away again at the end.
    if (-not (Test-Path -LiteralPath $runKey)) { New-Item -Path $runKey -Force | Out-Null; $runKeyMade = $true }
    New-ItemProperty -LiteralPath $runKey -Name $product -Value $runValue -PropertyType String | Out-Null
    $seededRun = $true
    # Until this version moves past the last release, the upgrade is a reinstall at the same version.
    $upgradeKind = if ([version]$OldVersion -eq [version]$Version) { "a reinstall over $OldVersion, the same version" } else { "an upgrade from $OldVersion to $Version" }
    Note "upgrade: $upgradeKind"
    $temps = Setup-Temps
    $ran = Run-Watched '/S' 'the upgrade'
    Expect 'install.exit' ($ran.code -eq 0) "$($ran.said), $upgradeKind"
    Expect 'upgrade.silent' ($ran.looks -gt 0 -and $ran.windows -eq 0 -and $ran.webviews -eq 0) $ran.seen
    Expect 'upgrade.temp_gone' (Wait-For 'its Temp folder to go' { (New-Temps $temps).Count -eq 0 } 15) "left: $((New-Temps $temps) -join ', ')"
    Expect 'upgrade.run_value_kept' ((Run-Value) -eq $runValue) "Start with Windows: $(if ($null -eq (Run-Value)) { 'gone' } else { 'as it was' })"
    Expect 'upgrade.data_kept' ((Snapshot $userData) -eq $beforeUpgrade) 'every file in %APPDATA%, by its hash'

    # ---------- this build, installed
    Expect 'install.exe_same' ((Test-Path -LiteralPath $installedExe) -and (Hash-Of $installedExe) -eq (Hash-Of $Exe)) 'the installed exe is the one given, byte for byte'
    $differ = App-Differs $installedApp
    Expect 'install.app_same' ($differ.Count -eq 0) "$((Files-In $installedApp).Count) of $($wantApp.Count) files; missing, changed or extra: $(($differ | Select-Object -First 5) -join ', ')"
    $top = @(Get-ChildItem -LiteralPath $installDir -Force -ErrorAction SilentlyContinue | ForEach-Object Name | Sort-Object)
    $wantTop = @(@('app', $exeName, 'THIRD-PARTY-NOTICES.txt', 'uninstall.exe') + $licences | Sort-Object)
    Expect 'install.top_files' (($top -join '|') -eq ($wantTop -join '|')) "holds $(Plain $top)"
    $sameLicences = @($licences | Where-Object { (Test-Path -LiteralPath (Join-Path $installDir $_)) -and (Hash-Of (Join-Path $installDir $_)) -eq (Hash-Of (Join-Path $root $_)) })
    Expect 'install.licences' ($sameLicences.Count -eq $licences.Count) "$($sameLicences -join ', ') as in the repo"
    Expect 'install.start_menu' ((Link-Target $menuLink) -eq $installedExe) "$product in the Start menu, to the installed exe"
    Note "desktop shortcut: $(if ((Link-Target $deskLink) -eq $installedExe) { 'made, to the installed exe' } else { 'none' })"
    $arp = Get-ItemProperty -LiteralPath $arpKey -ErrorAction SilentlyContinue
    $arpOk = $arp -and $arp.DisplayName -eq $product -and $arp.DisplayVersion -eq $Version -and $arp.Publisher -eq 'exvanitas' -and $arp.UninstallString -eq ('"' + $uninstaller + '" /P') -and $arp.QuietUninstallString -eq ('"' + $uninstaller + '" /S')
    Expect 'install.arp' $arpOk "Installed apps: '$($arp.DisplayName)' '$($arp.DisplayVersion)' by '$($arp.Publisher)', uninstall '$($arp.UninstallString)', quiet '$($arp.QuietUninstallString)'"

    # ---------- run the upgraded install, on what the first run left
    $before = (Read-Log).Length
    $ran = Launch ((@('--seconds', $Seconds, '--no-manager') + (First-Buddy $installedApp $userData $work)) -join ' ')
    Expect 'second.exit' $ran.ok $ran.said
    $t = [Diagnostics.Stopwatch]::StartNew()
    Expect 'second.no_strays' (Wait-For 'its processes to go' { (Ours).Count -eq 0 } 15) "$((Ours).Count) left after $($t.ElapsedMilliseconds) ms"
    $text = Read-Log
    $text2 = if ($text.Length -gt $before) { $text.Substring($before) } else { '' }
    $bad = Errors-In $text2
    Expect 'second.log_no_errors' ($text2.Length -gt 0 -and $bad.Count -eq 0) "$($text2.Length) characters; $(($bad | Select-Object -First 5) -join ' | ')"
    Expect 'second.log_app_folder' ($text2 -match $appLine) 'the upgraded exe found the installed app folder'

    # ---------- the setup as a person runs it, with no switches: its window, the install, then the app
    $temps = Setup-Temps
    $started = [DateTime]::UtcNow
    $ran = Run-Watched '' 'the setup window'
    Expect 'window.exit' ($ran.code -eq 0) $ran.said
    $changed = [FileTimes]::Changed($installedExe)
    Expect 'window.installed' ($changed -gt $started) "the installed exe was written again $([int]($changed - $started).TotalMilliseconds) ms after the setup started"
    Expect 'window.shown' ($ran.windows -gt 0 -and $ran.webviews -gt 0) $ran.seen
    Expect 'window.app_opened' (Wait-For 'the app to open' { @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $installedExe }).Count -gt 0 } 30) 'the installed exe, opened as the setup closed'
    Expect 'window.temp_gone' (Wait-For 'its Temp folder to go' { (New-Temps $temps).Count -eq 0 } 20) "left: $((New-Temps $temps) -join ', ')"
    Expect 'window.exe_same' ((Hash-Of $installedExe) -eq (Hash-Of $Exe)) 'the installed exe is still the one given'
    # the app it opened, stopped by its PID, and its WebView2 let go before the data is read again
    foreach ($p in @(Get-CimInstance Win32_Process | Where-Object { Under $_.ExecutablePath $installDir })) { Stop-Process -Id $p.ProcessId -Force; Note 'the app the setup opened was stopped by its PID' }
    Expect 'window.app_stopped' (Wait-For 'its processes to go' { (Ours).Count -eq 0 } 15) "$((Ours).Count) left"
    Expect 'window.run_value_kept' ((Run-Value) -eq $runValue) "Start with Windows: $(if ($null -eq (Run-Value)) { 'gone' } else { 'as it was' })"

    # ---------- with Desktop Buddies open, the window asks first: Not now, then Update
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $installedExe; $psi.UseShellExecute = $false; $psi.Arguments = "--seconds 120 --no-manager"
    $script:appProc = [System.Diagnostics.Process]::Start($psi)
    $first = $script:appProc.Id
    Expect 'asked.app_open' (Wait-For 'the app to open' { -not $script:appProc.HasExited } 10) "PID $first"
    $exeChanged = [FileTimes]::Changed($installedExe)
    $p = Start-Setup
    $notNow = Find-Control @($p.Id) $null 'Not now' $button 30
    Expect 'asked.not_now_shown' ([bool]$notNow) 'the window asks before it closes the app'
    if (-not (Press $notNow)) { throw 'Not now could not be pressed' }
    if (-not $p.WaitForExit(30000)) { throw 'the setup did not close after Not now' }
    Expect 'asked.not_now_exit' ($p.ExitCode -eq 1) "code $($p.ExitCode)"
    Expect 'asked.not_now_kept' (-not $script:appProc.HasExited -and [FileTimes]::Changed($installedExe) -eq $exeChanged) 'the app still running, the installed exe untouched'
    $started = [DateTime]::UtcNow
    $p = Start-Setup
    $update = Find-Control @($p.Id) $null 'Update' $button 30
    Expect 'asked.update_shown' ([bool]$update)
    if (-not (Press $update)) { throw 'Update could not be pressed' }
    if (-not $p.WaitForExit(180000)) { throw 'the setup did not finish after Update' }
    Expect 'asked.update_exit' ($p.ExitCode -eq 0) "code $($p.ExitCode)"
    Expect 'asked.update_closed' ($script:appProc.HasExited) "the app it found open, PID $first, closed"
    Expect 'asked.update_installed' ([FileTimes]::Changed($installedExe) -gt $started) 'the installed exe was written again'
    Expect 'asked.update_opened' (Wait-For 'the app to open again' { @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $installedExe -and $_.ProcessId -ne $first }).Count -gt 0 } 30) 'the installed exe, opened again'
    foreach ($q in @(Get-CimInstance Win32_Process | Where-Object { Under $_.ExecutablePath $installDir })) { Stop-Process -Id $q.ProcessId -Force; Note 'the app the setup opened again was stopped by its PID' }
    Expect 'asked.app_stopped' (Wait-For 'its processes to go' { (Ours).Count -eq 0 } 15) "$((Ours).Count) left"
    Expect 'asked.run_value_kept' ((Run-Value) -eq $runValue) "Start with Windows: $(if ($null -eq (Run-Value)) { 'gone' } else { 'as it was' })"

    # ---------- the NSIS setup inside, on its own: what only it decides. In its own try, as by hand is.
    $mine = $null
    try {
      $inner = Join-Path $work 'inner\setup-inside.exe'
      New-Item -ItemType Directory -Force (Split-Path -Parent $inner) | Out-Null
      Expect 'inner.found' (Inner-Of $Setup $inner) "the NSIS setup inside -Setup: $(if (Test-Path -LiteralPath $inner) { (Get-Item -LiteralPath $inner).Length } else { 0 }) bytes"
      $exeChanged = [FileTimes]::Changed($installedExe)
      # without /S or /P: its own code, and nothing done
      $code = Run-Waited $inner '' 'the NSIS setup with no switches'
      Expect 'inner.needs_quiet' ($code -eq 20 -and [FileTimes]::Changed($installedExe) -eq $exeChanged) "code $code, the installed exe $(if ([FileTimes]::Changed($installedExe) -eq $exeChanged) { 'untouched' } else { 'written' })"
      # with the app open and /NOCLOSE: its own code, before it changes anything, and the app left open
      $psi = New-Object System.Diagnostics.ProcessStartInfo
      $psi.FileName = $installedExe; $psi.UseShellExecute = $false; $psi.Arguments = "--seconds 120 --no-manager"
      $script:appProc = [System.Diagnostics.Process]::Start($psi)
      [void](Wait-For 'the app to open' { -not $script:appProc.HasExited } 10)
      $code = Run-Waited $inner '/S /NOCLOSE' 'the NSIS setup with the app open'
      Expect 'inner.app_open' ($code -eq 22 -and -not $script:appProc.HasExited -and [FileTimes]::Changed($installedExe) -eq $exeChanged) "code $code, the app $(if ($script:appProc.HasExited) { 'closed' } else { 'still open' })"
      Stop-Process -Id $script:appProc.Id -Force; [void]$script:appProc.WaitForExit(10000)
      Expect 'inner.app_stopped' (Wait-For 'its processes to go' { (Ours).Count -eq 0 } 15) "$((Ours).Count) left"
      # two at once: the second finds the first's lock and exits with its own code at once
      function Lock-Held { $m = $null; if ([System.Threading.Mutex]::TryOpenExisting($lockName, [ref]$m)) { $m.Dispose(); return $true }; return $false }
      $psi = New-Object System.Diagnostics.ProcessStartInfo
      $psi.FileName = $inner; $psi.Arguments = '/S'; $psi.UseShellExecute = $false
      $script:setupProc = [System.Diagnostics.Process]::Start($psi)
      $held = Wait-For 'the first to take its lock' { Lock-Held } 30
      $code = Run-Waited $inner '/S' 'a second NSIS setup at once'
      $firstThen = if ($script:setupProc.HasExited) { 'done by then' } else { 'still running' }
      if (-not $script:setupProc.WaitForExit(180000)) { throw 'the first NSIS setup did not finish in 3 minutes' }
      Expect 'inner.busy' ($held -and $code -eq 21) "the second: code $code; the first $firstThen"
      Expect 'inner.busy_first' ($script:setupProc.ExitCode -eq 0) "the first: code $($script:setupProc.ExitCode)"
      # the lock held here: the setup passes the code on, and its window says so
      $exeChanged = [FileTimes]::Changed($installedExe)
      $mine = [System.Threading.Mutex]::new($false, $lockName)
      $code = Run-Waited $Setup '/S' 'the setup with the lock held'
      Expect 'busy.silent_exit' ($code -eq 21 -and [FileTimes]::Changed($installedExe) -eq $exeChanged) "code $code"
      $p = Start-Setup
      $busyWords = Find-Control @($p.Id) $null 'Another setup is running' ([System.Windows.Automation.ControlType]::Text) 60
      Expect 'busy.window_says' ([bool]$busyWords) 'Another setup is running'
      $closeButton = Find-Control @($p.Id) $null 'Close' $button 10
      if (-not (Press $closeButton)) { throw 'Close could not be pressed' }
      if (-not $p.WaitForExit(30000)) { throw 'the setup did not close after Close' }
      Expect 'busy.window_exit' ($p.ExitCode -eq 21 -and [FileTimes]::Changed($installedExe) -eq $exeChanged) "code $($p.ExitCode)"
      $mine.Dispose(); $mine = $null
      # a registered uninstall line to a file that isn't there: never read or run, so nothing waits
      $missing = Join-Path $work 'missing\uninstall.exe'
      Set-ItemProperty -LiteralPath $arpKey -Name UninstallString -Value ('"' + $missing + '" /P')
      Set-ItemProperty -LiteralPath $arpKey -Name QuietUninstallString -Value ('"' + $missing + '" /S')
      $ran = Run-Watched '/S' 'the setup over a missing uninstaller' 90
      Expect 'missing_uninstaller.exit' ($ran.code -eq 0 -and -not $ran.wizard) "$($ran.said); $($ran.seen)"
      $arp = Get-ItemProperty -LiteralPath $arpKey -ErrorAction SilentlyContinue
      Expect 'missing_uninstaller.arp' ($arp -and $arp.UninstallString -eq ('"' + $uninstaller + '" /P') -and $arp.QuietUninstallString -eq ('"' + $uninstaller + '" /S')) "uninstall '$($arp.UninstallString)'"
      # Installed apps' entry made read-only to this user: the NSIS setup says so with its own code
      $deny = New-Object System.Security.AccessControl.RegistryAccessRule([Security.Principal.WindowsIdentity]::GetCurrent().User, [System.Security.AccessControl.RegistryRights]::SetValue, [System.Security.AccessControl.AccessControlType]::Deny)
      function Set-Deny($on) {
        $k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($arpSub, [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, [System.Security.AccessControl.RegistryRights]'ReadPermissions, ChangePermissions')
        if ($null -eq $k) { throw "no $arpSub to set the entry on" }
        try { $acl = $k.GetAccessControl(); if ($on) { $acl.AddAccessRule($deny) } else { [void]$acl.RemoveAccessRule($deny) }; $k.SetAccessControl($acl) } finally { $k.Close() }
        $script:denied = $on
      }
      Set-Deny $true
      $code = Run-Waited $Setup '/S' 'the setup with Installed apps'' entry read-only'
      Set-Deny $false
      Expect 'registry_denied.exit' ($code -eq 26) "code $($code), never 0"
      $code = Run-Waited $Setup '/S' 'the setup with the entry writable again'
      Expect 'registry_denied.after' ($code -eq 0 -and (Get-ItemProperty -LiteralPath $arpKey).DisplayVersion -eq $Version) "code $code"
      # /P over the same version, this build over itself: Start with Windows as it was
      $ran = Run-Watched '/P' 'the setup with /P over itself' 180
      Expect 'same.exit' ($ran.code -eq 0 -and -not $ran.wizard -and -not $ran.uninstaller) "$($ran.said), $Version over $Version; $($ran.seen)"
      Expect 'same.run_value_kept' ((Run-Value) -eq $runValue) "Start with Windows: $(if ($null -eq (Run-Value)) { 'gone' } else { 'as it was' })"
      Expect 'same.not_opened' (-not (Wait-For 'the app to open (it shouldn''t)' { @(Get-CimInstance Win32_Process | Where-Object { Under $_.ExecutablePath $installDir }).Count -gt 0 } 5)) 'no /R given: the app stays closed'
      # /D= at a folder with someone else's files: refused with its own code, and nothing written there
      $foreign = Join-Path $work 'someone else''s project'
      New-Item -ItemType Directory -Force $foreign | Out-Null
      [IO.File]::WriteAllText((Join-Path $foreign 'LICENSE'), 'Their own licence, not ours')
      # an uninstall.exe of their own proves nothing: plenty of apps have one
      [IO.File]::WriteAllText((Join-Path $foreign 'uninstall.exe'), 'Their own uninstaller, not ours')
      $theirs = Snapshot $foreign
      $code = Run-Waited $Setup "/S /D=$foreign" 'the setup into a folder with someone else''s files'
      Expect 'folder.refused' ($code -eq 29 -and (Snapshot $foreign) -eq $theirs) "code $code; the folder holds $(Plain (Files-In $foreign))"
      # a second install in another folder, then the first folder's uninstaller: the second keeps its
      # Installed apps entry, its Start with Windows and its shortcuts
      $twoDir = Join-Path $env:LOCALAPPDATA ('Desktop Buddies second ' + [guid]::NewGuid().ToString('n').Substring(0, 8))
      $twoExe = Join-Path $twoDir $exeName
      $twoInstalled = $true
      $code = Run-Waited $Setup "/S /D=$twoDir" 'the setup into a second folder'
      Expect 'two.installed' ($code -eq 0 -and (Test-Path -LiteralPath $twoExe)) "code $code"
      $twoRun = '"' + $twoExe + '"'
      Set-ItemProperty -LiteralPath $runKey -Name $product -Value $twoRun
      $code = Run-Waited $uninstaller '/S' 'the first folder''s uninstaller'
      Expect 'two.first_gone' ($code -eq 0 -and (Wait-For 'the first folder to go' { -not (Test-Path -LiteralPath $installedExe) } 60)) "code $code"
      $arp = Get-ItemProperty -LiteralPath $arpKey -ErrorAction SilentlyContinue
      Expect 'two.arp_kept' ($arp -and $arp.InstallLocation -eq ('"' + $twoDir + '"') -and $arp.UninstallString -eq ('"' + (Join-Path $twoDir 'uninstall.exe') + '" /P')) "Installed apps: '$($arp.InstallLocation)'"
      Expect 'two.run_value_kept' ((Run-Value) -eq $twoRun) "Start with Windows: $(if ($null -eq (Run-Value)) { 'gone' } else { (Run-Value) })"
      Expect 'two.shortcuts_kept' ((Link-Target $menuLink) -eq $twoExe -and (Link-Target $deskLink) -eq $twoExe) "Start menu to '$(Link-Target $menuLink)', desktop to '$(Link-Target $deskLink)'"
      # and the second's own uninstaller takes all of them away
      $code = Run-Waited (Join-Path $twoDir 'uninstall.exe') '/S' 'the second folder''s uninstaller'
      $twoInstalled = -not (Wait-For 'the second folder to go' { -not (Test-Path -LiteralPath $twoExe) -and -not (Test-Path -LiteralPath $arpKey) } 60)
      Expect 'two.second_gone' ($code -eq 0 -and -not $twoInstalled -and $null -eq (Run-Value) -and -not (Test-Path -LiteralPath $menuLink)) "code $code"
      # back as the phases after expect it: this build in the default folder, Start with Windows on
      $code = Run-Waited $Setup '/S' 'the install after the two folders'
      Expect 'two.reinstalled' ($code -eq 0 -and (Test-Path -LiteralPath $installedExe)) "code $code"
      New-ItemProperty -LiteralPath $runKey -Name $product -Value $runValue -PropertyType String -Force | Out-Null
    } catch {
      Expect 'inner.error' $false (Error-Line $_)
    } finally {
      try {
        if ($mine) { $mine.Dispose() }
        if ($denied) { Set-Deny $false; Note 'the deny entry was taken off again' }
        if ($script:setupProc -and -not $script:setupProc.HasExited) { Stop-Tree $script:setupProc.Id; Note 'the setup was stopped by its PIDs' }
        foreach ($q in @(Get-CimInstance Win32_Process | Where-Object { Under $_.ExecutablePath $installDir })) { Stop-Process -Id $q.ProcessId -Force; Note 'a process in the program folder was stopped by its PID' }
        if (-not (Test-Path -LiteralPath $uninstaller)) { $code = Run-Waited $Setup "/S /D=$installDir" 'the install after the inner phase'; Note "the inner phase left no uninstaller: installed again, code $code" }
        if ((Run-Value) -ne $runValue) { New-ItemProperty -LiteralPath $runKey -Name $product -Value $runValue -PropertyType String -Force | Out-Null }
      } catch { Expect 'inner.reset' $false (Error-Line $_) }
      $installed = Test-Path -LiteralPath $installDir
    }

    # ---------- by hand: the uninstaller from the program folder. Its page has no box at all, and the
    # buddies are kept. It copies itself into %TEMP% and runs the copy, so its window is another
    # process's: found by its title, and worked by Win32 messages. A failure here is said, and the
    # phases after still run.
    try {
      $unBefore = @(Get-Process | ForEach-Object Id)
      $beforeHand = Snapshot $userData
      [void](Run-Waited $uninstaller '' 'the uninstaller as it starts')
      # a dialog window of a process this phase started (the copy in %TEMP% included), titled as an uninstaller
      $unTop = $null
      [void](Wait-For 'the uninstaller''s window' { $script:unTop = @([Dialogs]::Tops('#32770') | Where-Object { $unBefore -notcontains [Dialogs]::Pid($_) -and [Dialogs]::Text($_) -like "*$product*Uninstall*" }) | Select-Object -First 1; $null -ne $script:unTop } 30)
      if ($null -eq $unTop) { throw "no uninstaller window; on screen: $(@([OnScreen]::Titles()) -join ' | ')" }
      $unPid = [Dialogs]::Pid($unTop)
      $title = [Dialogs]::Text($unTop)
      Note "the uninstaller's window: '$title', PID $unPid ($((Get-Process -Id $unPid -ErrorAction SilentlyContinue).Path))"
      # its page, once its Uninstall button is there: then every control it has is
      $next = [Dialogs]::Next($unTop)
      [void](Wait-For 'its Uninstall button' { $next -ne [IntPtr]::Zero -and [Dialogs]::Enabled($next) -and ([Dialogs]::Text($next) -replace '&', '') -eq 'Uninstall' } 15)
      $seen = @([Dialogs]::Kids($unTop) | ForEach-Object { "$([Dialogs]::ClassOf($_))#$([Dialogs]::Id($_))='$([Dialogs]::Text($_))'" }) -join ', '
      $boxes = @([Dialogs]::Kids($unTop) | Where-Object { [Dialogs]::IsBox($_) })
      Expect 'by_hand.no_box' ($boxes.Count -eq 0) "$($boxes.Count) box(es); its controls: $seen"
      if ($next -eq [IntPtr]::Zero -or ([Dialogs]::Text($next) -replace '&', '') -ne 'Uninstall') { throw "no Uninstall button; its controls: $seen" }
      if (-not [Dialogs]::Command($unTop, $next)) { throw 'Uninstall could not be pressed' }
      $t = [Diagnostics.Stopwatch]::StartNew()
      Expect 'by_hand.uninstalled' (Wait-For 'the uninstall' { Uninstall-Done } 60) "after $($t.ElapsedMilliseconds) ms"
      # its last page: Close, once it's enabled
      if (Wait-For 'its Close button' { [Dialogs]::Enabled($next) -and ([Dialogs]::Text($next) -replace '&', '') -eq 'Close' } 30) { [void][Dialogs]::Command($unTop, $next) }
      [void](Wait-For 'the uninstaller to close' { -not (Get-Process -Id $unPid -ErrorAction SilentlyContinue) } 15)
      $installed = -not (Wait-For 'the program folder to go' { -not (Test-Path -LiteralPath $installDir) } 15)
      Expect 'by_hand.files_gone' (-not $installed) "left: $(Plain (Files-In $installDir))"
      Expect 'by_hand.data_kept' ((Snapshot $userData) -eq $beforeHand -and $beforeHand) "every file in %APPDATA%, by its hash"
    } catch {
      Expect 'by_hand.error' $false (Error-Line $_)
    } finally {
      # its window, if it's still up, by its PID; then, if the app is still there, the quiet uninstall,
      # so the fallback starts where it would have
      foreach ($q in @(Get-Process | Where-Object { $unBefore -notcontains $_.Id -and $_.MainWindowTitle -like "*$product*Uninstall*" })) { Stop-Process -Id $q.Id -Force; Note 'the uninstaller was stopped by its PID' }
      try {
        if (Test-Path -LiteralPath $uninstaller) { [void](Run-Waited $uninstaller '/S' 'the uninstall after the by-hand phase'); [void](Wait-For 'that uninstall' { Uninstall-Done }); Note 'the by-hand phase left it installed: uninstalled with /S' }
      } catch { Expect 'by_hand.reset' $false (Error-Line $_) }
      $installed = Test-Path -LiteralPath $installDir
    }

    # ---------- quoted: lines this setup doesn't take, a /P inside a quoted argument among them, which
    # an older setup passed on. Each is refused with 14 before anything runs: no window, no wizard, no
    # Temp folder, and the last release left as it was. In its own try, as by hand is.
    try {
      $code = Run-Waited $OldSetup '/S' 'the old install, for the quoted lines'
      Expect 'quoted.old_exit' ($code -eq 0) "code $code"
      $oldChanged = [FileTimes]::Changed($installedExe)
      $temps = Setup-Temps
      $lines = @(@{ name = 'args'; line = '/ARGS "C:/Pictures"' }, @{ name = 'args_p'; line = '/ARGS "example /P"' }, @{ name = 'update'; line = '/UPDATE' },
        @{ name = 'silent_update'; line = '/S /UPDATE' }, @{ name = 'junk'; line = 'junk /S' }, @{ name = 'lower_case'; line = '/s' }, @{ name = 'both'; line = '/S /P' },
        @{ name = 'nocrc'; line = '/S /NCRC' }, @{ name = 'not_utf16'; line = "/S $([char]0xD800)" })
      foreach ($case in $lines) {
        $ran = Run-Watched $case.line "the setup with the $($case.name) line" 60
        Expect "quoted.$($case.name)_refused" ($ran.code -eq 14 -and $ran.windows -eq 0 -and -not $ran.wizard) "$($ran.said); $($ran.seen)"
      }
      $tabbed = [Raw]::Run($Setup, "setup.exe`t/S", 60000)
      Expect 'quoted.tab_after_name_refused' ($tabbed -eq 14) "setup.exe<TAB>/S, as CreateProcess gets it: code $tabbed"
      Expect 'quoted.nothing_ran' ([FileTimes]::Changed($installedExe) -eq $oldChanged -and (New-Temps $temps).Count -eq 0 -and (Get-ItemProperty -LiteralPath $arpKey).DisplayVersion -eq $OldVersion) 'the last release as it was, and no Temp folder made'
    } catch {
      Expect 'quoted.error' $false (Error-Line $_)
    } finally {
      try {
        if ($script:setupProc -and -not $script:setupProc.HasExited) { Stop-Tree $script:setupProc.Id; Note 'the setup was stopped by its PIDs' }
        foreach ($q in @(Get-CimInstance Win32_Process | Where-Object { Under $_.ExecutablePath $installDir })) { Stop-Process -Id $q.ProcessId -Force; Note 'a process in the program folder was stopped by its PID' }
        if (Test-Path -LiteralPath $uninstaller) { [void](Run-Waited $uninstaller '/S' 'the uninstall after the quoted lines'); [void](Wait-For 'that uninstall' { Uninstall-Done }) }
      } catch { Expect 'quoted.reset' $false (Error-Line $_) }
      $installed = Test-Path -LiteralPath $installDir
    }

    # ---------- the fallback: the last release again, then the setup with WebView2 made unusable to it.
    # In its own try, as by hand is.
    try {
      $installed = $true
      $code = Run-Waited $OldSetup '/S' 'the old install, again'
      Expect 'fallback.old_exit' ($code -eq 0) "code $code"
      if ($null -eq (Run-Value)) { New-ItemProperty -LiteralPath $runKey -Name $product -Value $runValue -PropertyType String | Out-Null }
      $beforeFallback = Snapshot $userData
      $noWebView = Join-Path $work 'no-webview2'
      New-Item -ItemType Directory -Force $noWebView | Out-Null
      $temps = Setup-Temps
      $started = [DateTime]::UtcNow
      $ran = Run-Watched '' 'the setup without WebView2' 180 @{ WEBVIEW2_BROWSER_EXECUTABLE_FOLDER = $noWebView }
      Expect 'fallback.exit' ($ran.code -eq 0) "$($ran.said), $upgradeKind"
      Expect 'fallback.no_webview' ($ran.webviews -eq 0 -and $ran.windows -gt 0) "$($ran.seen): the NSIS setup's own progress window, no WebView2"
      Expect 'fallback.no_uninstaller' (-not $ran.uninstaller) 'no uninstaller of any version run, the installed one included'
      Expect 'fallback.installed' ((Test-Path -LiteralPath $installedExe) -and (Hash-Of $installedExe) -eq (Hash-Of $Exe) -and [FileTimes]::Changed($installedExe) -gt $started -and (App-Differs $installedApp).Count -eq 0) 'this build, written by this run'
      $arp = Get-ItemProperty -LiteralPath $arpKey -ErrorAction SilentlyContinue
      Expect 'fallback.arp' ($arp -and $arp.DisplayVersion -eq $Version -and $arp.UninstallString -eq ('"' + $uninstaller + '" /P')) "Installed apps: '$($arp.DisplayVersion)', uninstall '$($arp.UninstallString)'"
      Expect 'fallback.app_opened' (Wait-For 'the app to open' { @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $installedExe }).Count -gt 0 } 30) '/R: the installed exe, opened after'
      Expect 'fallback.temp_gone' (Wait-For 'its Temp folder to go' { (New-Temps $temps).Count -eq 0 } 20) "left: $((New-Temps $temps) -join ', ')"
      foreach ($q in @(Get-CimInstance Win32_Process | Where-Object { Under $_.ExecutablePath $installDir })) { Stop-Process -Id $q.ProcessId -Force; Note 'the app the fallback opened was stopped by its PID' }
      Expect 'fallback.app_stopped' (Wait-For 'its processes to go' { (Ours).Count -eq 0 } 15) "$((Ours).Count) left"
      Expect 'fallback.buddies_kept' ((Buddies (Snapshot $userData)) -eq (Buddies $beforeFallback) -and (Buddies $beforeFallback)) 'every file in %APPDATA%\library, by its hash'
      Expect 'fallback.run_value_kept' ((Run-Value) -eq $runValue) "Start with Windows: $(if ($null -eq (Run-Value)) { 'gone' } else { 'as it was' }), $upgradeKind"
    } catch {
      Expect 'fallback.error' $false (Error-Line $_)
      foreach ($q in @(Get-CimInstance Win32_Process | Where-Object { Under $_.ExecutablePath $installDir })) { Stop-Process -Id $q.ProcessId -Force; Note 'a process in the program folder was stopped by its PID' }
      if ($script:setupProc -and -not $script:setupProc.HasExited) { Stop-Process -Id $script:setupProc.Id -Force; Note 'the setup was stopped by its PID' }
    }
    if (-not (Test-Path -LiteralPath $arpKey)) { throw 'nothing installed for the quiet uninstall to remove: see the phase before' }
    $beforeUninstall = Snapshot $userData

    # ---------- uninstall, as winget's silent uninstall runs it
    $t = [Diagnostics.Stopwatch]::StartNew()
    $code = Run-Line (Get-ItemProperty -LiteralPath $arpKey).QuietUninstallString 'the quiet uninstall line'
    Expect 'uninstall.exit' ($code -eq 0) "code $code"
    Expect 'uninstall.done' (Wait-For 'the uninstall' { Uninstall-Done }) "after $($t.ElapsedMilliseconds) ms"
    $gone = Wait-For 'the program folder to go' { -not (Test-Path -LiteralPath $installDir) } 15
    $installed = -not $gone
    Expect 'uninstall.files_gone' $gone "left: $(Plain (Files-In $installDir))"
    Expect 'uninstall.start_menu_gone' (-not (Test-Path -LiteralPath $menuLink))
    Expect 'uninstall.desktop_gone' (-not (Test-Path -LiteralPath $deskLink))
    Expect 'uninstall.arp_gone' (-not (Test-Path -LiteralPath $arpKey))
    Expect 'uninstall.data_kept' ((Snapshot $userData) -eq $beforeUninstall) "every file in %APPDATA%, by its hash: $(@($beforeUninstall -split "`n").Count) files"
    Note "WebView2 folder: $(if (Test-Path -LiteralPath $webData) { 'kept' } else { 'gone' })"
  }
  }
} catch {
  # written before any cleanup, so a cleanup that goes wrong can't lose it
  Expect 'run.error' $false (Error-Line $_)
  Write-Host $_.ScriptStackTrace
  Save-Results
} finally {
  # Only what this run made. A run that stopped at its checks owns nothing, and touches nothing.
  Tidy 'second-folder' { if ($owned -and $twoInstalled -and $twoDir -and (Test-Path -LiteralPath $twoDir)) { if (Test-Path -LiteralPath (Join-Path $twoDir 'uninstall.exe')) { [void](Run-Waited (Join-Path $twoDir 'uninstall.exe') '/S' 'the cleanup uninstall'); [void](Wait-For 'the cleanup uninstall' { -not (Test-Path -LiteralPath (Join-Path $twoDir $exeName)) }) }; if (Test-Path -LiteralPath $twoDir) { Remove-Item -LiteralPath $twoDir -Recurse -Force }; Note 'the second folder was taken away in the cleanup' } }
  Tidy 'registry-deny' { if ($owned -and $denied) { Set-Deny $false; Note 'the deny entry was taken off in the cleanup' } }
  Tidy 'setup' { if ($owned -and $setupProc -and -not $setupProc.HasExited) { Stop-Process -Id $setupProc.Id -Force; [void]$setupProc.WaitForExit(10000); Note 'the setup was stopped by its PID' } }
  Tidy 'exe' { if ($owned -and $appProc -and -not $appProc.HasExited) { Stop-Process -Id $appProc.Id -Force; [void]$appProc.WaitForExit(10000); Note 'the app was stopped by its PID' } }
  Tidy 'strays' { if ($owned -and $installDir) { foreach ($s in @(Get-CimInstance Win32_Process | Where-Object { (Under $_.ExecutablePath $installDir) -or ($customDir -and (Under $_.ExecutablePath $customDir)) })) { Stop-Process -Id $s.ProcessId -Force; Note 'a process left in the program folder was stopped by its PID' } } }
  Tidy 'uninstall' { if ($owned -and $installed -and (Test-Path -LiteralPath $uninstaller)) { [void](Run-Waited $uninstaller '/S' 'the cleanup uninstall'); [void](Wait-For 'the cleanup uninstall' { Uninstall-Done }); Note 'uninstalled in the cleanup' } }
  Tidy 'custom' { if ($owned -and $customInstalled -and (Test-Path -LiteralPath $customDir)) { if (Test-Path -LiteralPath $customUninstaller) { [void](Run-Waited $customUninstaller '/S' 'the cleanup uninstall'); [void](Wait-For 'the cleanup uninstall' { Uninstall-Done $customUninstaller }) }; if (Test-Path -LiteralPath $customDir) { Remove-Item -LiteralPath $customDir -Recurse -Force }; Note 'the fresh install was taken away in the cleanup' } }
  Tidy 'log' { if ($owned -and $resultsFile -and (Test-Path -LiteralPath $log)) { Copy-Item -LiteralPath $log -Destination (Join-Path $Out 'installer-check.log') } }
  Tidy 'work' { if ($owned -and $work -and (Test-Path -LiteralPath $work)) { Remove-Item -LiteralPath $work -Recurse -Force } }
  # what a passing run kept, on purpose, for the checks above: gone now, so the runner is as it was
  Tidy 'webview-wait' { if ($owned -and $webData) { [void](Wait-For 'WebView2 to let go' { @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($webData, [StringComparison]::OrdinalIgnoreCase) -ge 0 }).Count -eq 0 } 15) } }
  Tidy 'data' { if ($owned -and (Test-Path -LiteralPath $userData)) { Remove-Item -LiteralPath $userData -Recurse -Force } }
  Tidy 'webview-data' { if ($owned -and (Test-Path -LiteralPath $webData)) { Remove-Item -LiteralPath $webData -Recurse -Force } }
  Tidy 'registry' { if ($owned -and (Test-Path -LiteralPath $productKey)) { Remove-Item -LiteralPath $productKey -Recurse -Force } }
  Tidy 'run-value' { if ($owned -and $seededRun -and $null -ne (Run-Value)) { Remove-ItemProperty -LiteralPath $runKey -Name $product -Force } }
  Tidy 'run-key' { if ($owned -and $runKeyMade -and (Test-Path -LiteralPath $runKey) -and -not (Get-Item -LiteralPath $runKey).Property -and -not (Get-ChildItem -LiteralPath $runKey)) { Remove-Item -LiteralPath $runKey -Force } }
  Tidy 'registry-maker' { if ($owned -and -not $makerKeyWas -and (Test-Path -LiteralPath $makerKey) -and -not (Get-ChildItem -LiteralPath $makerKey) -and -not (Get-Item -LiteralPath $makerKey).Property) { Remove-Item -LiteralPath $makerKey -Force } }
  Tidy 'links' { if ($owned -and -not $installed) { foreach ($lnk in $menuLink, $deskLink) { if (Test-Path -LiteralPath $lnk) { Remove-Item -LiteralPath $lnk -Force; Note "a shortcut the uninstall left was removed" } } } }
  Save-Results
}
$fails = @($results | Where-Object { $_ -like 'FAIL *' })
$passes = @($results | Where-Object { $_ -like 'PASS *' }).Count
$summary = @('### Installer', "$passes passed, $($fails.Count) failed", '') + ($fails | ForEach-Object { "- $_" })
$summary -join "`n" | Write-Host
if ($env:GITHUB_STEP_SUMMARY) { $summary -join "`n" | Add-Content $env:GITHUB_STEP_SUMMARY }
if ($fails.Count -or $passes -eq 0) { exit 1 }
exit 0
