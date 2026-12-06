# The local API and the MCP server end to end, against the real exe, on the Actions Windows runner.
# Its own copy of the built app folder beside the exe, with api-probe.js added to the Manager and
# the overlays, a fresh data folder, and the test buddy handed over at launch (first-buddy.ps1).
# Requests are real second launches, desktop-buddies.exe --api "<json>", and replies are read from
# api/replies/NN.json. The Manager's answers are its own buttons, clicked by the probe when this
# writes a task for it; what she shows is read from the overlay's bubble and images by the probe.
#   cold: a request with nothing running starts the app, which says not-running and quits
#   off: the setting is off on a fresh install, so every request is answered off, and no Manager opens
#   consent: a new app waits, the Manager asks, Allow is clicked, and settings.json keeps the answer
#   allowed: list has her, wave shows her waving, say shows the line byte for byte with its badge
#   refused: a link, an over-long line, bad JSON, a key too many; and nothing wedged after
#   paused, hidden, Not now until Remove, the MCP server over stdio, then off again, then a flood of
#   requests to fill every reply slot twice
#   quiet: Buddies talk off, then her own Talks off: an app's line still shows with its badge each
#   time. names: Show names off hides her name tag in the overlay, and on shows it. Both back to the
#   defaults, which write nothing to settings.json
#   v2: version 2 beside it: hello, a bind asked for and answered by the Manager's own select and
#   Bind button, list with her poses and where she is, a hold seen in list and ended by its lease, the
#   events file read back in order, release, another app refused, a talk switch, and Unbind
#   files: Open .buddy files turned on in Settings writes this user's .buddy keys, a shell open of a
#   fresh .buddy imports her into the running app, and off removes both keys. Left alone if this
#   user already has .buddy keys, so a PC's own are never touched.
# Desktop Buddies must not be running: a request would reach it. Processes end only by their own PID.
#
# -SetupOnly runs the checks and stops before the first launch: no window, no process, no mouse. Any
# error ends the run with "FAIL run.error <message> at line <n>" in -Out's api-e2e.txt, written before
# the cleanup, which notes its own errors and never hides that one.
param(
  [Parameter(Mandatory)][string]$Exe,
  [Parameter(Mandatory)][string]$App,
  [string]$Out = 'results',
  [string]$Node = 'node',
  [int]$TimeoutMs = 8000,
  [string]$Temp = [IO.Path]::GetTempPath(),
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
  if (-not $script:resultsFile) { Write-Host 'no api-e2e.txt: -Out was never made'; return }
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
# An error outside the try below stops the run: said with its line, and kept in api-e2e.txt.
trap {
  $msg = "FAIL run.error $(Error-Line $_)"
  Write-Host $msg; Write-Host $_.ScriptStackTrace
  try { if ($null -ne $results) { $results.Add($msg); if ($Out -and (Test-Path -LiteralPath $Out -PathType Container)) { $results | Set-Content -LiteralPath (Join-Path $Out 'api-e2e.txt') } } } catch { Write-Host "could not save: $($_.Exception.Message)" }
  break
}

# The reply slot for an id, as api-replies.ts computes it: FNV-1a over its characters, mod 64.
function Slot-Of([string]$id) {
  [uint64]$h = 2166136261
  foreach ($c in $id.ToCharArray()) { $h = (([uint64]($h -bxor [uint64][int]$c)) * [uint64]16777619) -band [uint64]4294967295 }
  return ('{0:D2}' -f ($h % 64))
}
# One argument for a Windows command line, by the rules the exe parses with.
function Quote-Arg([string]$s) {
  $o = '"'; $slashes = 0
  foreach ($c in $s.ToCharArray()) {
    if ($c -eq '\') { $slashes++; continue }
    if ($c -eq '"') { $o += ('\' * ($slashes * 2 + 1)) + '"' } else { $o += ('\' * $slashes) + $c }
    $slashes = 0
  }
  return $o + ('\' * ($slashes * 2)) + '"'
}
# A JSON string built by hand, so the bytes sent are exactly these. No control characters go in.
function J([string]$s) { return '"' + $s.Replace('\', '\\').Replace('"', '\"') + '"' }
# UTF-8 bytes as hex, as the probe logs what the bubble shows.
function Hex([string]$s) { return (@([Text.Encoding]::UTF8.GetBytes($s) | ForEach-Object { $_.ToString('x2') }) -join '') }
function New-Id { return 'e2e-' + [guid]::NewGuid().ToString('n') }
function Req($id, $who, $what, $extra = '') { return '{"v":1,"id":' + (J $id) + ',"app":' + (J $who) + ',"do":' + (J $what) + $extra + '}' }
function Err($r) { if ($null -eq $r) { return 'no reply' } elseif ($r.ok) { return 'ok' } else { return $r.error } }
function Keys($o) { return (@($o.PSObject.Properties.Name) | Sort-Object) -join ',' }

# What the cleanup reads. Each stays empty until the step that makes it.
$appProc = $null; $tmp = ''; $runId = ''; $log = ''; $coldLog = ''
# This user's .buddy keys, as the exe writes them. $assocTouched once the run may have written them,
# which it does only where neither was there before.
$extKey = 'HKCU:\Software\Classes\.buddy'
$progId = 'dev.exvanitas.desktop-buddies.buddy'
$progKey = "HKCU:\Software\Classes\$progId"
$openKey = "$progKey\shell\open\command"
$assocTouched = $false

try {
  # ---------- the parameters, and nothing started yet
  if (-not (Test-Path -LiteralPath $Exe -PathType Leaf)) { throw "-Exe '$Exe' is not a file" }
  if (-not (Test-Path -LiteralPath $App -PathType Container)) { throw "-App '$App' is not a folder" }
  if ($TimeoutMs -lt 1000) { throw "-TimeoutMs $TimeoutMs is below 1000" }
  $Exe = (Resolve-Path -LiteralPath $Exe).Path
  $App = (Resolve-Path -LiteralPath $App).Path
  New-Item -ItemType Directory -Force $Out | Out-Null
  $Out = (Resolve-Path -LiteralPath $Out).Path
  $resultsFile = Join-Path $Out 'api-e2e.txt'
  Note "mode $(if ($SetupOnly) { 'setup only: stops before the first launch' } else { 'full run' })"
  $probe = Join-Path (Split-Path $App) 'api-probe\api-probe.js'
  $drive = Join-Path $PSScriptRoot '..\..\..\tools\mcp\tests\drive.mjs'
  foreach ($need in $probe, $drive, (Join-Path $PSScriptRoot '..\..\..\tools\mcp\server.mjs')) {
    if (-not (Test-Path -LiteralPath $need -PathType Leaf)) { throw "$need is missing: build the app first" }
  }
  $drive = (Resolve-Path -LiteralPath $drive).Path
  $pages = @{ 'manager.html' = '<script src="manager.js"></script>'; 'overlay.html' = '<script src="overlay.js"></script>' }
  foreach ($page in $pages.Keys) {
    if (-not ([IO.File]::ReadAllText((Join-Path $App $page))).Contains($pages[$page])) { throw "$page has no $($pages[$page]) to add the probe after" }
  }
  $exeName = [IO.Path]::GetFileNameWithoutExtension($Exe)
  . (Join-Path $PSScriptRoot 'win32.ps1')
  . (Join-Path $PSScriptRoot 'first-buddy.ps1')
  $asker = 'E2E Check'
  # Quotes, a backslash, accents, an emoji and a pipe, with a backslash last, before the closing quote
  # on the command line. tests/api-e2e-lines.test.ts runs these through the app's own cleaning.
  $tricky = 'Quote "x" and \ back, caf' + [char]0xE9 + ' ni' + [char]0xF1 + 'o ' + [char]::ConvertFromUtf32(0x1F44B) + ' a | b end\'
  $linked = 'see example.com now'
  $long = 'x' * 121
  $mcpLine = 'Hello from the MCP check'
  Expect 'setup.slot_hash' ((Slot-Of 'abcdefgh') -eq '13' -and (Slot-Of '6f1c2e4a-0d1b-4c55-9a1e-3f0b7c2d9e10') -eq '29') "$(Slot-Of 'abcdefgh') $(Slot-Of '6f1c2e4a-0d1b-4c55-9a1e-3f0b7c2d9e10')"
  Expect 'setup.hex' ((Hex ([string][char]0xE9 + [char]::ConvertFromUtf32(0x1F44B))) -eq 'c3a9f09f918b') ''
  Expect 'setup.quoting' ((Quote-Arg 'a "b" c\') -eq '"a \"b\" c\\"') (Quote-Arg 'a "b" c\')
  Expect 'setup.checks' $true "exe $Exe, app $App, out $Out, node $Node"

  if ($SetupOnly) {
    Note 'setup_only stopped before the first launch: no window opened, no process started, no mouse moved'
  } else {
    if (Get-Process -Name $exeName -ErrorAction SilentlyContinue) { throw 'Desktop Buddies is running: a request would reach it' }
    # Processes are known by this name in their paths: the temp folder can be named in its short form
    # here and in its long one in a process's command line.
    $runId = 'api-e2e-' + [guid]::NewGuid().ToString('n').Substring(0, 8)
    $tmp = Join-Path $Temp $runId
    $bin = Join-Path $tmp 'bin'
    $data = Join-Path $tmp 'data'
    $cold = Join-Path $tmp 'cold-data'
    $log = Join-Path $tmp 'app.log'
    $coldLog = Join-Path $tmp 'cold.log'
    $replies = Join-Path $data 'api\replies'
    New-Item -ItemType Directory -Force $bin, $data, $cold | Out-Null
    Copy-Item -LiteralPath $Exe -Destination $bin
    Copy-Item -LiteralPath $App -Destination (Join-Path $bin 'app') -Recurse
    Copy-Item -LiteralPath $probe -Destination (Join-Path $bin 'app')
    foreach ($page in $pages.Keys) {
      $f = Join-Path $bin "app\$page"
      $role = [IO.Path]::GetFileNameWithoutExtension($page)
      $html = [IO.File]::ReadAllText($f).Replace($pages[$page], "$($pages[$page])<script src=`"api-probe.js`" data-role=`"$role`"></script>")
      [IO.File]::WriteAllText($f, $html, (New-Object Text.UTF8Encoding $false))
    }
    $runExe = Join-Path $bin (Split-Path $Exe -Leaf)
    $own = '--app-dir ' + (Quote-Arg (Join-Path $bin 'app'))

    function Read-Log($path) {
      if (-not $path -or -not (Test-Path -LiteralPath $path)) { return '' }
      $s = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite,Delete')
      try { return [IO.StreamReader]::new($s, [Text.Encoding]::UTF8).ReadToEnd() } finally { $s.Close() }
    }
    function Count-In($path, $pattern) { return ([regex]::Matches((Read-Log $path), $pattern)).Count }
    function Wait-For($what, [scriptblock]$test, $seconds = 20) {
      $t = [Diagnostics.Stopwatch]::StartNew()
      do { if (& $test) { return $true }; Start-Sleep -Milliseconds 100 } while ($t.Elapsed.TotalSeconds -lt $seconds)
      Write-Host "gave up waiting for $what"
      return $false
    }
    function Start-Exe([string]$line) {
      $psi = New-Object System.Diagnostics.ProcessStartInfo
      $psi.FileName = $runExe; $psi.Arguments = $line; $psi.UseShellExecute = $false
      $p = [System.Diagnostics.Process]::Start($psi)
      [void]$p.Handle # or ExitCode comes back empty
      return $p
    }
    function Webviews { return @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($runId) }) }
    function Ours { return @(Get-CimInstance Win32_Process -Filter "Name='$exeName.exe'" | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.Contains($runId) }) }

    # The app's limit for everyone is 60 requests a minute. Until the flood, this keeps under it.
    $sentAt = [System.Collections.Generic.List[double]]::new()
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $flooding = $false
    function Pace($n = 1) {
      if ($script:flooding) { return }
      while (@($sentAt | Where-Object { $clock.Elapsed.TotalSeconds - $_ -lt 61 }).Count + $n -gt 45) { Start-Sleep -Milliseconds 500 }
      for ($i = 0; $i -lt $n; $i++) { $sentAt.Add($clock.Elapsed.TotalSeconds) }
    }
    # One real second launch with the request as its one argument. The running app takes it, and
    # this launch exits.
    function Ask([string]$raw) {
      if ($script:appProc.HasExited) { throw "the app quit, code $($script:appProc.ExitCode)" }
      Pace
      $p = Start-Exe ('--api ' + (Quote-Arg $raw))
      if (-not $p.WaitForExit(15000)) { $p.Kill(); throw 'a second launch did not exit in 15 s' }
      Exited-Clean $p "request $($script:sentCount + 1)"
    }
    # A second launch hands its arguments over and exits 0. Any other code is a FAIL, with the code.
    $sentCount = 0
    $badExits = [System.Collections.Generic.List[string]]::new()
    function Exited-Clean($p, $what) {
      $script:sentCount++
      if ($p.ExitCode -ne 0) { $badExits.Add("$what exited $($p.ExitCode)"); Expect 'launch.exit_code' $false "$what exited $($p.ExitCode)" }
    }
    $badFields = [System.Collections.Generic.List[string]]::new()
    # Every reply read is checked against what a reply may hold, docs/local-api.md, Reply.
    # Version 2's keys, anywhere in a reply: REPLY_KEYS in src/api2/schema.ts.
    $replyKeys2 = @('v', 'id', 'ok', 'error', 'message', 'api', 'phase', 'can', 'bindings', 'events', 'poses', 'buddies', 'bound', 'asked', 'lease', 'cleared', 'name', 'out', 'copies', 'label', 'buddy', 'where', 'copy', 'doing', 'monitor', 'x', 'y', 'w', 'h')
    function Keys-Outside($o, $allowed) {
      $bad = @()
      if ($o -is [System.Management.Automation.PSCustomObject]) {
        foreach ($p in $o.PSObject.Properties) { if ($allowed -notcontains $p.Name) { $bad += $p.Name }; $bad += Keys-Outside $p.Value $allowed }
      } elseif ($o -is [System.Collections.IEnumerable] -and $o -isnot [string]) { foreach ($x in $o) { $bad += Keys-Outside $x $allowed } }
      return $bad
    }
    function Fields($r) {
      if ($r.v -eq 2) { $bad = @(Keys-Outside $r $replyKeys2); if ($bad.Count) { $badFields.Add("v2 $($bad -join ',') in $($r.id)") }; return }
      $k = Keys $r
      $fine = ($k -eq 'id,ok,v') -or ($k -eq 'buddies,id,ok,v') -or ($k -eq 'error,id,message,ok,v')
      if ($k -eq 'buddies,id,ok,v') { foreach ($b in @($r.buddies)) { if ((Keys $b) -ne 'can,copies,id,name,out') { $fine = $false } } }
      if (-not $fine) { $badFields.Add("$k in $($r.id)") }
    }
    function Reply-For($id, $ms = $TimeoutMs, $folder = $replies) {
      $f = Join-Path $folder "$(Slot-Of $id).json"
      $t = [Diagnostics.Stopwatch]::StartNew()
      while ($t.ElapsedMilliseconds -lt $ms) {
        if (Test-Path -LiteralPath $f) {
          $r = $null
          try { $r = [IO.File]::ReadAllText($f, [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { $r = $null }
          if ($r -and $r.id -ceq $id) { Fields $r; return $r }
        }
        Start-Sleep -Milliseconds 100
      }
      return $null
    }
    # A request from `who` with a fresh id, and its reply, or $null.
    function Send($who, $what, $extra = '') { $id = New-Id; Ask (Req $id $who $what $extra); return Reply-For $id }
    function Settings {
      $f = Join-Path $data 'settings.json'
      if (-not (Test-Path -LiteralPath $f)) { return $null }
      try { return [IO.File]::ReadAllText($f, [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { return $null }
    }
    function Answer-Of($who) { $s = Settings; if (-not $s) { return 'none' }; $a = @($s.apiApps | Where-Object { $_.name -eq $who }); if (-not $a.Count) { return 'none' }; if ($a[0].allow) { return 'allow' }; return 'deny' }
    function Manager-Up { return [W]::FindTitled(@([uint32]$script:appProc.Id), 'Desktop Buddies Manager') -ne 0 }

    # A thing the Manager's probe does with the real view's buttons: written as e2e/task-<n>.json,
    # whole, and answered in the log as PROBE DID <n> PASS|FAIL <detail>.
    $taskN = 0
    function Task($label, $what) {
      $script:taskN++
      $n = $script:taskN
      $what.n = $n
      $dir = Join-Path $data 'e2e'
      New-Item -ItemType Directory -Force $dir | Out-Null
      $part = Join-Path $dir ".~task-$n"
      [IO.File]::WriteAllText($part, ($what | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
      Move-Item -LiteralPath $part -Destination (Join-Path $dir "task-$n.json")
      $script:did = $null
      [void](Wait-For "task $n" { $m = [regex]::Match((Read-Log $log), "PROBE DID $n (PASS|FAIL) ([^\r\n]*)"); if ($m.Success) { $script:did = $m }; $m.Success } 30)
      if (-not $script:did) { Expect "manager.$label" $false "the probe never did task $n"; return $false }
      $ok = $script:did.Groups[1].Value -eq 'PASS'
      $detail = $script:did.Groups[2].Value
      Expect "manager.$label" $ok $(if ($detail.Length -gt 400) { $detail.Substring(0, 400) } else { $detail })
      return $ok
    }
    # What the probe saw in her bubble, by its hex.
    # Each whole PROBE SAID record: the badge's name and the words, as hex, to the end of its line.
    $saidRecord = '(?m)PROBE SAID ([0-9a-f]+) ([0-9a-f]*)\r?$'
    # Whether her bubble showed exactly this line from this app: each field compared whole.
    function Has-Said($who, $line) {
      foreach ($m in [regex]::Matches((Read-Log $log), $saidRecord)) {
        if ($m.Groups[1].Value -ceq (Hex $who) -and $m.Groups[2].Value -ceq (Hex $line)) { return $true }
      }
      return $false
    }
    # What became of an app's line, from the probe's PROBE LINE UP and GONE records, for a FAIL: when
    # it came into her bubble, the pose her image was from and what the bubble held before, and what
    # took its place if it went before it was told. Names and texts are UTF-8 hex.
    function From-Hex([string]$h) {
      if (-not $h) { return '' }
      $b = [byte[]]::new($h.Length / 2)
      for ($i = 0; $i -lt $b.Length; $i++) { $b[$i] = [Convert]::ToByte($h.Substring(2 * $i, 2), 16) }
      return [Text.Encoding]::UTF8.GetString($b)
    }
    function Held-Of([string]$h) {
      if ($h -eq 'hidden') { return 'nothing shown' }
      $m = [regex]::Match($h, '^own:([0-9a-f]*)$')
      if ($m.Success) { return "her own line '$(From-Hex $m.Groups[1].Value)'" }
      $m = [regex]::Match($h, '^app:([0-9a-f]+):([0-9a-f]*)$')
      if ($m.Success) { return "$(From-Hex $m.Groups[1].Value)'s line '$(From-Hex $m.Groups[2].Value)'" }
      return $h
    }
    $lineRecord = '(?m)^\s*([0-9.]+) PROBE LINE (UP|GONE) ([0-9a-f]+) ([0-9a-f]*) (\S+) (\S+)(?: (\S+))?\r?$'
    function Line-Story($who, $line) {
      $story = @()
      foreach ($m in [regex]::Matches((Read-Log $log), $lineRecord)) {
        if ($m.Groups[3].Value -cne (Hex $who) -or $m.Groups[4].Value -cne (Hex $line)) { continue }
        $at = $m.Groups[1].Value; $a = $m.Groups[5].Value; $b = $m.Groups[6].Value; $c = $m.Groups[7].Value
        if ($m.Groups[2].Value -eq 'UP') { $story += "in her bubble at $at, her image from pose $($a -replace '^pose=', ''), the bubble before: $(Held-Of ($b -replace '^was=', ''))" }
        else { $story += "gone untold at $at, $($a -replace '^after=', '') ms after, for $(Held-Of ($b -replace '^by=', '')), her image from pose $($c -replace '^pose=', '')" }
      }
      if (-not $story.Count) { return 'it never came into her bubble' }
      return $story -join '; '
    }
    function Waves { return Count-In $log 'PROBE WAVED \d+' }
    # The overlay's PROBE TAGS <seen> <of> records written after `from` characters of the log.
    function Tags-Since($from) {
      $text = Read-Log $log
      if ($from -gt $text.Length) { return @() }
      return @([regex]::Matches($text.Substring($from), '(?m)PROBE TAGS (\d+) (\d+)\r?$') | ForEach-Object { [pscustomobject]@{ seen = [int]$_.Groups[1].Value; of = [int]$_.Groups[2].Value } })
    }
    function Tags-Said($records) { return (@($records | ForEach-Object { "$($_.seen)/$($_.of)" }) -join ' ') }
    function Done-Count($what) { return Count-In $log "api ${what}: done" }

    # ---------- cold: nothing running, so the launch starts the app, which answers and quits
    $id = New-Id
    $t = [Diagnostics.Stopwatch]::StartNew()
    $c = Start-Exe ("--data-dir $(Quote-Arg $cold) $own --log $(Quote-Arg $coldLog) --api " + (Quote-Arg (Req $id $asker 'list')))
    $sawManager = $false
    while (-not $c.HasExited -and $t.Elapsed.TotalSeconds -lt 15) {
      if ([W]::FindTitled(@([uint32]$c.Id), 'Desktop Buddies Manager') -ne 0) { $sawManager = $true }
      Start-Sleep -Milliseconds 100
    }
    $exited = $c.HasExited
    if (-not $exited) { $c.Kill(); [void]$c.WaitForExit(5000) }
    Expect 'cold.exits' ($exited -and $c.ExitCode -eq 0) "after $([Math]::Round($t.Elapsed.TotalSeconds, 1)) s, code $(if ($exited) { $c.ExitCode } else { 'none: killed' })"
    $r = Reply-For $id 3000 (Join-Path $cold 'api\replies')
    Expect 'cold.not_running' ((Err $r) -eq 'not-running') (Err $r)
    Expect 'cold.no_manager' (-not $sawManager)
    Expect 'cold.hub_said_so' ((Read-Log $coldLog) -match 'api: started by a request, so not running') ''
    [void](Wait-For 'the cold start to be gone' { (Ours).Count -eq 0 -and (Webviews).Count -eq 0 } 15)
    Expect 'cold.nothing_left' ((Ours).Count -eq 0 -and (Webviews).Count -eq 0) "$((Ours).Count) exe, $((Webviews).Count) webview"

    # ---------- the app, on a fresh data folder: the setting is off
    $first = @(First-Buddy $App $data $tmp)
    $script:appProc = Start-Exe ("--data-dir $(Quote-Arg $data) $own --log $(Quote-Arg $log) --seconds 900 --no-manager " + ($first -join ' '))
    $up = Wait-For 'the hub' { (Read-Log $log) -match 'hub up: \d+ monitors, \d+ in the library, [1-9]\d* out' } 60
    Expect 'app.hub_up' $up (([regex]::Match((Read-Log $log), 'hub up: [^\r\n]*')).Value)
    if (-not $up) { throw 'the app never came up with a buddy out' }
    $api = [int]('0' + [regex]::Match((Read-Log $log), 'exe api (\d+)').Groups[1].Value)
    Note "exe api $api"
    Expect 'app.overlay_probe' (Wait-For 'the overlay probe' { (Read-Log $log) -match 'PROBE overlay up' } 20)
    Start-Sleep -Seconds 2
    $off = @((Send $asker 'list'), (Send $asker 'act' ',"buddy":"anyone","action":"wave"'), (Send $asker 'say' ',"buddy":"anyone","text":"hi"'), (Send 'E2E Other' 'list'))
    Expect 'off.everything_off' (@($off | Where-Object { (Err $_) -ne 'off' }).Count -eq 0) (@($off | ForEach-Object { Err $_ }) -join ' ')
    Start-Sleep -Milliseconds 800
    Expect 'off.no_manager' (-not (Manager-Up)) 'no request opened the Manager'
    Expect 'off.setting_off_on_disk' ($null -eq (Settings) -or -not (Settings).api) ''

    # ---------- the Manager, opened as the person opens it: a launch with nothing in it
    $p = Start-Exe ''
    if (-not $p.WaitForExit(15000)) { $p.Kill(); throw 'the plain second launch did not exit' }
    Expect 'manager.plain_launch_exit' ($p.ExitCode -eq 0) "code $($p.ExitCode)"
    Expect 'manager.opens' (Wait-For 'the Manager' { Manager-Up } 20)
    $probeUp = Wait-For 'the Manager probe' { (Read-Log $log) -match 'PROBE manager up' } 20
    Expect 'manager.probe_up' $probeUp
    if (-not $probeUp) { throw 'the Manager probe never came up, so nothing can be answered' }
    [void](Task 'setting_on' @{ 'do' = 'on'; on = $true })
    Expect 'consent.setting_saved' (Wait-For 'settings.json' { $s = Settings; $s -and $s.api -eq $true } 10)

    # ---------- consent: a new app waits until the person answers
    $w1 = Send $asker 'list'
    $w2 = Send $asker 'act' ',"buddy":"anyone","action":"wave"'
    Expect 'consent.waiting' ((Err $w1) -eq 'waiting' -and (Err $w2) -eq 'waiting') "$(Err $w1) $(Err $w2)"
    [void](Task 'asks' @{ 'do' = 'look'; app = $asker })
    [void](Task 'allow' @{ 'do' = 'answer'; app = $asker; allow = $true })
    Expect 'consent.stored' (Wait-For 'the answer on disk' { (Answer-Of $asker) -eq 'allow' } 10) (Answer-Of $asker)

    # ---------- allowed: list, wave, say
    $r = Send $asker 'list'
    $her = $null
    if ($r -and $r.ok) { $her = @($r.buddies | Where-Object { $_.out -and @($_.can) -contains 'wave' })[0] }
    Expect 'allowed.list' ($null -ne $her) "$(Err $r): $(@($r.buddies | ForEach-Object { "$($_.id) out=$($_.out) copies=$($_.copies) can=$(@($_.can) -join '+')" }) -join '; ')"
    if (-not $her) { throw 'no buddy out who can wave' }
    $bj = ',"buddy":' + (J $her.id)
    $before = Waves
    $acts = Done-Count 'act'
    $r = Send $asker 'act' ($bj + ',"action":"wave"')
    Expect 'allowed.wave' ((Err $r) -eq 'ok') (Err $r)
    Expect 'allowed.wave_logged' (Wait-For 'the hub' { (Done-Count 'act') -gt $acts } 5)
    Expect 'allowed.wave_shown' (Wait-For 'her wave' { (Waves) -gt $before } 6) "waves seen $before before, $(Waves) after"
    $r = Send $asker 'say' ($bj + ',"text":' + (J $tricky))
    Expect 'allowed.say' ((Err $r) -eq 'ok') (Err $r)
    $shown = Wait-For 'her bubble' { Has-Said $asker $tricky } 6
    $seen = @([regex]::Matches((Read-Log $log), $saidRecord) | ForEach-Object { $_.Value.Trim() })
    Expect 'allowed.say_byte_for_byte' $shown "want PROBE SAID $(Hex $asker) $(Hex $tricky); the bubble showed: $(if ($seen.Count) { $seen[-1] } else { 'nothing' })$(if ((Read-Log $log) -match 'PROBE CANNOT ([^\r\n]*)') { '; the probe cannot judge: ' + $Matches[1] })$(if (-not $shown) { '; ' + (Line-Story $asker $tricky) })"

    # ---------- quiet: muted, all of them or her alone, an app's line still shows with its badge
    if (Task 'talk_off' @{ 'do' = 'talk'; on = $false }) {
      Expect 'quiet.talk_saved' (Wait-For 'settings.json' { $s = Settings; $s -and $s.talk -eq $false } 10)
      $line = 'Still said with Buddies talk off'
      $r = Send $asker 'say' ($bj + ',"text":' + (J $line))
      Expect 'quiet.talk_off_say' ((Err $r) -eq 'ok') (Err $r)
      $shown = Wait-For 'her bubble' { Has-Said $asker $line } 6
      Expect 'quiet.talk_off_line_shown' $shown "PROBE SAID $(Hex $asker) $(Hex $line)$(if (-not $shown) { '; ' + (Line-Story $asker $line) })"
      [void](Task 'talk_on' @{ 'do' = 'talk'; on = $true })
    }
    if (Task 'talks_off' @{ 'do' = 'talks'; buddy = $her.id; on = $false }) {
      Expect 'quiet.talks_saved' (Wait-For 'settings.json' { $s = Settings; $s -and @($s.quiet) -contains $her.id } 10)
      $line = 'Still said with her Talks off'
      $r = Send $asker 'say' ($bj + ',"text":' + (J $line))
      Expect 'quiet.talks_off_say' ((Err $r) -eq 'ok') (Err $r)
      $shown = Wait-For 'her bubble' { Has-Said $asker $line } 6
      Expect 'quiet.talks_off_line_shown' $shown "PROBE SAID $(Hex $asker) $(Hex $line)$(if (-not $shown) { '; ' + (Line-Story $asker $line) })"
      [void](Task 'talks_on' @{ 'do' = 'talks'; buddy = $her.id; on = $true })
    }
    Expect 'quiet.back_to_defaults' (Wait-For 'settings.json' { $s = Settings; $s -and -not ($s.PSObject.Properties.Name -contains 'talk') -and -not ($s.PSObject.Properties.Name -contains 'quiet') } 10) "$(if (Settings) { (Settings) | ConvertTo-Json -Compress -Depth 4 })"

    # ---------- names: Show names off hides her name tag in the overlay, and on shows it again
    Expect 'names.shown_at_first' (Wait-For 'a name tag seen' { @(Tags-Since 0 | Where-Object { $_.seen -gt 0 }).Count -gt 0 } 10) (Tags-Said (Tags-Since 0))
    $mark = (Read-Log $log).Length
    if (Task 'names_off' @{ 'do' = 'names'; on = $false }) {
      Expect 'names.off_saved' (Wait-For 'settings.json' { $s = Settings; $s -and $s.names -eq $false } 10)
      Expect 'names.off_hides_tags' (Wait-For 'the tags hidden' { @(Tags-Since $mark | Where-Object { $_.seen -eq 0 -and $_.of -gt 0 }).Count -gt 0 } 10) (Tags-Said (Tags-Since $mark))
      $mark = (Read-Log $log).Length
      if (Task 'names_on' @{ 'do' = 'names'; on = $true }) {
        Expect 'names.on_shows_tags' (Wait-For 'the tags shown' { @(Tags-Since $mark | Where-Object { $_.seen -gt 0 }).Count -gt 0 } 10) (Tags-Said (Tags-Since $mark))
        Expect 'names.back_to_defaults' (Wait-For 'settings.json' { $s = Settings; $s -and -not ($s.PSObject.Properties.Name -contains 'names') } 10)
      }
    }

    # ---------- refused, and nothing wedged after
    $r = Send $asker 'say' ($bj + ',"text":' + (J $linked))
    Expect 'refused.link' ((Err $r) -eq 'link') (Err $r)
    $r = Send $asker 'say' ($bj + ',"text":' + (J $long))
    Expect 'refused.too_long' ((Err $r) -eq 'too-long') (Err $r)
    $r = Send $asker 'list' ',"extra":1'
    Expect 'refused.key_too_many' ((Err $r) -eq 'bad-request') (Err $r)
    $noReply = Count-In $log 'api: refused bad-request, no reply'
    $id = New-Id
    Ask (([string][char]123) + '"v":1,"id":' + (J $id) + ',"app":')
    Expect 'refused.bad_json' ($null -eq (Reply-For $id 2000)) 'cut short: no usable id, so no reply'
    Ask 'not json'
    $id = 'E2E-' + [guid]::NewGuid().ToString('n').ToUpper()
    Ask (Req $id $asker 'list')
    Expect 'refused.upper_case_id' ($null -eq (Reply-For $id 2000)) 'no reply'
    Expect 'refused.logged' (Wait-For 'the hub' { (Count-In $log 'api: refused bad-request, no reply') -ge $noReply + 3 } 5) "$((Count-In $log 'api: refused bad-request, no reply') - $noReply) of 3"
    $r = Send $asker 'list'
    Expect 'refused.nothing_wedged' ((Err $r) -eq 'ok') (Err $r)

    # ---------- v2: version 2 beside version 1, on the same road
    $driver = 'E2E Driver'
    function Req2($id, $who, $what, $extra = '') { return '{"v":2,"id":' + (J $id) + ',"app":' + (J $who) + ',"do":' + (J $what) + $extra + '}' }
    function Send2($who, $what, $extra = '') { $id = New-Id; Ask (Req2 $id $who $what $extra); return Reply-For $id }
    # The app's events file, as hello names it, or $null.
    function Events-Of($path) {
      $f = Join-Path $data ($path -replace '/', '\')
      if (-not (Test-Path -LiteralPath $f)) { return $null }
      try { return [IO.File]::ReadAllText($f, [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { return $null }
    }
    function Said-Events($path) { $e = Events-Of $path; if (-not $e) { return @() }; return @($e.events | ForEach-Object { "$($_.e)$(if ($_.why) { ':' + $_.why })" }) }
    function Mine($r, $id) { if (-not $r -or -not $r.ok) { return $null }; return @($r.buddies | Where-Object { $_.id -eq $id })[0] }
    $r = Send2 $driver 'hello'
    Expect 'v2.new_app_waits' ((Err $r) -eq 'waiting' -and $r.v -eq 2) "$(Err $r) v$($r.v)"
    if (Task 'v2_allow' @{ 'do' = 'answer'; app = $driver; allow = $true }) {
      $h = Send2 $driver 'hello'
      $evPath = "$($h.events)"
      Expect 'v2.hello' ((Err $h) -eq 'ok' -and $h.api -eq 2 -and $h.phase -eq 'a' -and @($h.can) -contains 'hold' -and $evPath -match '^api/events/[0-9a-f]+\.json$') "$(Err $h) api $($h.api) phase $($h.phase) events $evPath can $(@($h.can) -join '+')"
      $r = Send2 $driver 'hold' ($bj + ',"pose":"wave"')
      Expect 'v2.unbound_refused' ((Err $r) -eq 'not-bound') (Err $r)
      $r = Send2 $driver 'bind' (',"label":"Antares","buddy":' + (J $her.id))
      Expect 'v2.bind_asks' ((Err $r) -eq 'ok' -and $r.asked) (Err $r)
      Expect 'v2.manager_up_to_ask' (Wait-For 'the Manager' { Manager-Up } 10)
      if (Task 'v2_bind' @{ 'do' = 'bind'; app = $driver; label = 'Antares'; buddy = $her.id }) {
        Expect 'v2.bound_saved' (Wait-For 'settings.json' { $s = Settings; $s -and @($s.apiBound | Where-Object { $_.buddy -eq $her.id -and $_.label -eq 'Antares' }).Count -eq 1 } 10)
        Expect 'v2.bound_event' (Wait-For 'the events file' { (Said-Events $evPath) -contains 'bound' } 5) ((Said-Events $evPath) -join ' ')
        $l = Send2 $driver 'list'
        $mine = Mine $l $her.id
        $poses = @(if ($mine) { $mine.poses })
        Expect 'v2.list_bound' ($mine -and $mine.bound -and $mine.label -eq 'Antares' -and @($mine.where).Count -ge 1 -and $null -ne $mine.where[0].w) "$(Err $l): $(if ($mine) { $mine | ConvertTo-Json -Compress -Depth 4 })"
        $other = Mine (Send $asker 'list') $her.id
        Expect 'v2.v1_list_unchanged' ($other -and (Keys $other) -eq 'can,copies,id,name,out') "$(if ($other) { Keys $other })"
        $pose = @($poses | Where-Object { $_ -ne 'wave' })[0]
        if (-not $pose) { $pose = @($poses)[0] }
        if (-not $pose) {
          Note "v2 hold skipped: she has no art of her own for any pose an app may ask for"
        } else {
          $mark = (Read-Log $log).Length
          $r = Send2 $driver 'hold' ($bj + ',"pose":' + (J $pose) + ',"lease":5')
          Expect 'v2.hold' ((Err $r) -eq 'ok' -and $r.lease -eq 5) "$(Err $r) $pose"
          Expect 'v2.holding_in_list' (Wait-For 'her hold' { $m = Mine (Send2 $driver 'list') $her.id; $m -and @($m.where | Where-Object { $_.doing -eq 'holding' }).Count -gt 0 } 6) $pose
          # What the overlay draws: her decoded image, seen, from the pose she's held in.
          $shownRecord = 'PROBE SHOWN "' + $pose + '"'
          Expect 'v2.hold_drawn' (Wait-For 'the held pose drawn' { $t = Read-Log $log; $t.Length -gt $mark -and $t.Substring($mark).Contains($shownRecord) } 6) "want $shownRecord$(if ((Read-Log $log).Substring($mark) -match 'PROBE SHOWN [^\r\n]*') { '; last: ' + $Matches[0] })"
          Expect 'v2.lease_ends_it' (Wait-For 'the lease' { (Said-Events $evPath) -contains 'hold-ended:lease' } 15) ((Said-Events $evPath) -join ' ')
          # And what's drawn says so too: after the hub logged that the lease ran out (it logs that before
          # the world hears), the overlay draws her in another pose. Only a draw logged after that line
          # counts, so one from before the expiry, or the held pose staying up, can't pass.
          $endedRecord = 'api 2: a hold ended: lease'
          $afterExpiry = {
            $t = (Read-Log $log).Substring($mark)
            $at = $t.IndexOf($endedRecord)
            if ($at -lt 0) { return $false }
            $later = [regex]::Matches($t.Substring($at + $endedRecord.Length), 'PROBE SHOWN "([^"]*)"')
            return @($later | Where-Object { $_.Groups[1].Value -ne $pose }).Count -gt 0
          }
          $story = 'PROBE SHOWN "[^"]*"|api 2: a hold ended: [a-z]+'
          Expect 'v2.lease_ends_drawn' (Wait-For 'her own pose drawn after the expiry' $afterExpiry 10) "held $pose; since the hold:$(([regex]::Matches((Read-Log $log).Substring($mark), $story) | ForEach-Object { ' ' + $_.Value }) -join '')"

          $r = Send $asker 'act' ($bj + ',"action":"wave"')
          Expect 'v2.v1_wave_still_works' ((Err $r) -eq 'ok') (Err $r)
          $r = Send2 $asker 'hold' ($bj + ',"pose":' + (J $pose))
          Expect 'v2.other_app_refused' ((Err $r) -eq 'bound-elsewhere' -and -not ("$($r | ConvertTo-Json -Compress)" -match 'Driver')) (Err $r)
          $r = Send2 $driver 'hold' ($bj + ',"pose":' + (J $pose))
          $r2 = Send2 $driver 'release' $bj
          Expect 'v2.release' ((Err $r) -eq 'ok' -and (Err $r2) -eq 'ok' -and (Wait-For 'the events file' { (Said-Events $evPath) -contains 'hold-ended:released' } 5)) "$(Err $r) $(Err $r2): $((Said-Events $evPath) -join ' ')"
        }
        $line = 'From version 2'
        $r = Send2 $driver 'say' ($bj + ',"text":' + (J $line) + ',"bubble":"status","seconds":6')
        $shown = Wait-For 'her bubble' { Has-Said $driver $line } 6
        Expect 'v2.say_shown' ((Err $r) -eq 'ok' -and $shown) "$(Err $r)$(if (-not $shown) { '; ' + (Line-Story $driver $line) })"
        $ev = Events-Of $evPath
        $ns = @($ev.events | ForEach-Object { [int]$_.n })
        Expect 'v2.events_numbered' ($ev -and $ev.v -eq 2 -and $ev.run -and $ns.Count -ge 2 -and $ev.first -eq $ns[0] -and $ev.last -eq $ns[-1] -and (@(for ($i = 1; $i -lt $ns.Count; $i++) { if ($ns[$i] -ne $ns[$i - 1] + 1) { 1 } }).Count -eq 0)) "$($ns -join ',')"
        Expect 'v2.events_no_other_app' (-not ([IO.File]::ReadAllText((Join-Path $data ($evPath -replace '/', '\')), [Text.Encoding]::UTF8) -match 'E2E Check|library\\|\.png')) ''
        # Each event goes where it belongs: every one about a buddy in the driver's file is about hers,
        # and the other app, which asked in version 2 too, so has a file this run, hears nothing of her.
        $foreign = @($ev.events | Where-Object { $null -ne $_.buddy -and $_.buddy -ne $her.id })
        $askerPath = 'api/events/' + (Hex $asker.ToLowerInvariant()) + '.json'
        $askerEv = Events-Of $askerPath
        $leaked = @(if ($askerEv) { $askerEv.events | Where-Object { $null -ne $_.buddy } })
        Expect 'v2.events_routed' ($foreign.Count -eq 0 -and $askerEv -and $leaked.Count -eq 0) "driver's about others: $($foreign.Count); other app's file: $(if ($askerEv) { 'there' } else { 'missing' }), about a buddy: $(@($leaked | ForEach-Object { $_.e }) -join ' ')"
        # Readable by this user alone: every grant is to this user, SYSTEM or Administrators, by SID,
        # whatever the names are in this Windows' language.
        $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        $okSids = @($me, 'S-1-5-18', 'S-1-5-32-544')
        $acl = Get-Acl -LiteralPath (Join-Path $data ($evPath -replace '/', '\'))
        $grants = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | Where-Object { $_.AccessControlType -eq 'Allow' })
        $wide = @($grants | Where-Object { $okSids -notcontains $_.IdentityReference.Value })
        Expect 'v2.events_user_only' ($grants.Count -gt 0 -and $wide.Count -eq 0) (@($wide | ForEach-Object { "$($_.IdentityReference.Value) $($_.FileSystemRights)" }) -join '; ')
        if (Task 'v2_talk_off' @{ 'do' = 'scope'; app = $driver; scope = 'talk'; on = $false }) {
          $r = Send2 $driver 'say' ($bj + ',"text":"quiet?"')
          Expect 'v2.talk_off' ((Err $r) -eq 'talk-off') (Err $r)
          [void](Task 'v2_talk_on' @{ 'do' = 'scope'; app = $driver; scope = 'talk'; on = $true })
        }
        if (Task 'v2_unbind' @{ 'do' = 'unbind'; buddy = $her.id }) {
          Expect 'v2.unbound_event' (Wait-For 'the events file' { (Said-Events $evPath) -contains 'unbound' } 5) ((Said-Events $evPath) -join ' ')
          $r = Send2 $driver 'hold' ($bj + ',"pose":"wave"')
          Expect 'v2.unbound_after' ((Err $r) -eq 'not-bound') (Err $r)
        }
      }
      if (Task 'v2_remove' @{ 'do' = 'forget'; app = $driver }) {
        Expect 'v2.remove_deletes_events' (Wait-For 'the events file gone' { -not (Test-Path -LiteralPath (Join-Path $data ($evPath -replace '/', '\'))) } 10) ''
      }
    }

    # ---------- paused: everything refused, a new app too, and nobody asked about
    if (Task 'pause' @{ 'do' = 'pause'; on = $true }) {
      $got = @((Send $asker 'list'), (Send $asker 'act' ($bj + ',"action":"wave"')), (Send $asker 'say' ($bj + ',"text":"paused?"')), (Send 'E2E Paused' 'list'))
      Expect 'paused.everything' (@($got | Where-Object { (Err $_) -ne 'paused' }).Count -eq 0) (@($got | ForEach-Object { Err $_ }) -join ' ')
      [void](Task 'paused_nobody_asked' @{ 'do' = 'state' })
      Expect 'paused.nobody_asked' ($script:did -and $script:did.Groups[2].Value -notmatch 'E2E Paused') ''
      [void](Task 'unpause' @{ 'do' = 'pause'; on = $false })
    }

    # ---------- hidden: list works, wave and say don't
    if (Task 'hide' @{ 'do' = 'hide'; on = $true }) {
      $l = Send $asker 'list'
      $a = Send $asker 'act' ($bj + ',"action":"wave"')
      $s = Send $asker 'say' ($bj + ',"text":"hidden?"')
      Expect 'hidden.list_works' ((Err $l) -eq 'ok') (Err $l)
      Expect 'hidden.wave_and_say_refused' ((Err $a) -eq 'hidden' -and (Err $s) -eq 'hidden') "$(Err $a) $(Err $s)"
      [void](Task 'unhide' @{ 'do' = 'hide'; on = $false })
    }

    # ---------- Not now: refused, and still refused, until Remove asks again
    $denied = 'E2E Denied'
    $r = Send $denied 'list'
    Expect 'denied.waits_first' ((Err $r) -eq 'waiting') (Err $r)
    if (Task 'not_now' @{ 'do' = 'answer'; app = $denied; allow = $false }) {
      Expect 'denied.stored' (Wait-For 'the answer on disk' { (Answer-Of $denied) -eq 'deny' } 10) (Answer-Of $denied)
      $got = @((Send $denied 'list'), (Send $denied 'act' ($bj + ',"action":"wave"')))
      Start-Sleep -Seconds 3
      $got += Send $denied 'say' ($bj + ',"text":"still no?"')
      Expect 'denied.stays_refused' (@($got | Where-Object { (Err $_) -ne 'not-allowed' }).Count -eq 0) (@($got | ForEach-Object { Err $_ }) -join ' ')
      [void](Task 'not_asked_again' @{ 'do' = 'state' })
      Expect 'denied.not_asked_again' ($script:did -and $script:did.Groups[2].Value -notmatch '"asking":\[[^\]]*E2E Denied') ''
      if (Task 'remove' @{ 'do' = 'forget'; app = $denied }) {
        Expect 'denied.removed_on_disk' (Wait-For 'the answer gone' { (Answer-Of $denied) -eq 'none' } 10) (Answer-Of $denied)
        $r = Send $denied 'list'
        Expect 'denied.asked_again' ((Err $r) -eq 'waiting') (Err $r)
      }
    }

    # ---------- MCP: the server on stdio, pointed at the real exe, its replies from the real app
    $mcpApp = 'E2E MCP'
    function Drive($phase) {
      Pace 4
      $lines = @(& $Node $drive --exe $runExe --data $data --app $mcpApp --phase $phase --text $mcpLine --timeout $TimeoutMs | ForEach-Object { "$_" })
      $code = $LASTEXITCODE
      foreach ($l in $lines) {
        if ($l -match '^(PASS|FAIL) (\S+) ?(.*)$') { Expect "$($Matches[2]).$phase" ($Matches[1] -eq 'PASS') $Matches[3] }
        elseif ($l -match '^INFO (.*)$') { Note $Matches[1] }
        elseif ($l.Trim()) { Note "mcp said: $l" }
      }
      Expect "mcp.driver_exit.$phase" ($code -eq 0 -and $lines.Count -gt 0) "code $code, $($lines.Count) lines"
    }
    Drive 'waiting'
    [void](Task 'mcp_asks' @{ 'do' = 'look'; app = $mcpApp })
    if (Task 'mcp_allow' @{ 'do' = 'answer'; app = $mcpApp; allow = $true }) {
      $counts = @((Done-Count 'list'), (Done-Count 'act'), (Done-Count 'say'))
      $before = Waves
      Drive 'run'
      [void](Wait-For 'the hub' { (Done-Count 'say') -gt $counts[2] } 5)
      $now = @((Done-Count 'list'), (Done-Count 'act'), (Done-Count 'say'))
      Expect 'mcp.app_saw_each' ($now[0] -eq $counts[0] + 1 -and $now[1] -eq $counts[1] + 1 -and $now[2] -eq $counts[2] + 1) "list, act, say done: $($counts -join ',') before, $($now -join ',') after"
      Expect 'mcp.wave_shown' (Wait-For 'her wave' { (Waves) -gt $before } 6) "waves seen $before before, $(Waves) after"
      $shown = Wait-For 'her bubble' { Has-Said $mcpApp $mcpLine } 6
      Expect 'mcp.say_shown' $shown "PROBE SAID $(Hex $mcpApp) $(Hex $mcpLine)$(if (-not $shown) { '; ' + (Line-Story $mcpApp $mcpLine) })"
    }

    # ---------- off again: every request is off, and nobody waits
    if (Task 'setting_off' @{ 'do' = 'on'; on = $false }) {
      $got = @((Send $asker 'list'), (Send $asker 'act' ($bj + ',"action":"wave"')), (Send $asker 'say' ($bj + ',"text":"off?"')), (Send 'E2E Late' 'list'))
      Expect 'off_again.everything_off' (@($got | Where-Object { (Err $_) -ne 'off' }).Count -eq 0) (@($got | ForEach-Object { Err $_ }) -join ' ')
      [void](Task 'off_forgets_waiting' @{ 'do' = 'state' })
      Expect 'off_again.nobody_waiting' ($script:did -and $script:did.Groups[2].Value -match '"asking":\[\]') ''
      Expect 'off_again.saved' (Wait-For 'settings.json' { $s = Settings; $s -and -not $s.api } 10)
    }

    # ---------- the reply slots: two requests for every slot, as fast as launches go
    $round = @(@{}, @{})
    while ($round[1].Count -lt 64) {
      $id = New-Id; $slot = Slot-Of $id
      if (-not $round[0].ContainsKey($slot)) { $round[0][$slot] = $id } elseif (-not $round[1].ContainsKey($slot)) { $round[1][$slot] = $id }
    }
    $script:flooding = $true
    $t = [Diagnostics.Stopwatch]::StartNew()
    foreach ($k in 0, 1) { foreach ($slot in @($round[$k].Keys | Sort-Object)) { Ask (Req $round[$k][$slot] $asker 'list') } }
    Note "flood: 128 requests in $([Math]::Round($t.Elapsed.TotalSeconds, 1)) s"
    function Last-Wins { return @($round[1].Keys | Where-Object { $r = Reply-For $round[1][$_] 1; $null -eq $r }).Count -eq 0 }
    Expect 'slots.newest_reply_in_each' (Wait-For 'every slot''s newest reply' { Last-Wins } 30) ''
    $all = @(Get-ChildItem -Force -LiteralPath $replies)
    $odd = @($all | Where-Object { $_.Name -notmatch '^\d\d\.json$' })
    Expect 'slots.at_most_64' ($all.Count -le 64 -and $odd.Count -eq 0) "$($all.Count) files, others: $(@($odd | ForEach-Object Name) -join ', ')"
    Expect 'slots.no_temp' (@($all | Where-Object { $_.Name.StartsWith('.~') }).Count -eq 0) ''
    $errs = @($round[1].Values | ForEach-Object { Err (Reply-For $_ 1) } | Group-Object | ForEach-Object { "$($_.Name) $($_.Count)" })
    Note "flood: the newest replies say $($errs -join ', ')"
    $script:flooding = $false

    # ---------- .buddy files: the switch in Settings, a double-click, and off again
    function Assoc {
      return @{
        ext = (Get-ItemProperty -LiteralPath $extKey -ErrorAction SilentlyContinue).'(default)'
        cmd = (Get-ItemProperty -LiteralPath $openKey -ErrorAction SilentlyContinue).'(default)'
        there = @((Test-Path -LiteralPath $extKey), (Test-Path -LiteralPath $progKey))
      }
    }
    # "<this run's exe>" "%1". The exe names itself as Windows started it, which can be the temp
    # folder's short form, so the long form or this run's own folder and the exe's name will do.
    function Our-Command($c) {
      if ("$c" -ceq ('"' + $runExe + '" "%1"')) { return $true }
      $m = [regex]::Match("$c", '^"([^"]+)" "%1"$')
      return $m.Success -and $m.Groups[1].Value.EndsWith("\$runId\bin\$(Split-Path $runExe -Leaf)", [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $m.Groups[1].Value -PathType Leaf)
    }
    $was = Assoc
    if ($was.there[0] -or $was.there[1]) {
      Expect 'files.none_before' $false "this user already has .buddy keys, left alone: $($was.ext) $($was.cmd)"
    } else {
      Expect 'files.none_before' $true ''
      [void](Task 'files_off_at_first' @{ 'do' = 'state' })
      Expect 'files.off_at_first' ($script:did -and $script:did.Groups[2].Value -match '"files":false') ''
      $script:assocTouched = $true
      if (Task 'files_on' @{ 'do' = 'files'; on = $true }) {
        $a = Assoc
        Expect 'files.ext_names_ours' ($a.ext -ceq $progId) "$($a.ext)"
        Expect 'files.open_command' (Our-Command $a.cmd) "$($a.cmd)"
        # A buddy the library doesn't have: the sample with a new character id and name, so she's
        # new and nobody is asked about.
        $freshName = 'Clicked Open'
        $json = [IO.File]::ReadAllText($script:SampleBuddy, [Text.Encoding]::UTF8)
        foreach ($piece in '"name":"Olive"', '"character":"colive0seed"') { if (-not $json.Contains($piece)) { throw "the sample buddy has no $piece to change" } }
        $json = $json.Replace('"name":"Olive"', '"name":"' + $freshName + '"').Replace('"character":"colive0seed"', '"character":"e2e' + [guid]::NewGuid().ToString('n').Substring(0, 12) + '"')
        $fresh = Join-Path $tmp 'double-click.buddy'
        [IO.File]::WriteAllText($fresh, $json, (New-Object Text.UTF8Encoding $false))
        $imports = Count-In $log 'launch: a file, imported'
        # As driver.ps1's shell-open: Windows finds the app by the keys, as a double-click does.
        Start-Process -FilePath $fresh
        Expect 'files.shell_open_imported' (Wait-For 'the import' { (Count-In $log 'launch: a file, imported') -gt $imports } 20) "$imports imports before, $(Count-In $log 'launch: a file, imported') after"
        [void](Task 'files_she_came_in' @{ 'do' = 'state' })
        Expect 'files.in_the_library' ($script:did -and $script:did.Groups[2].Value -match ('"names":\[[^\]]*"' + $freshName + '"')) ''
      }
      if (Task 'files_off' @{ 'do' = 'files'; on = $false }) {
        $a = Assoc
        Expect 'files.keys_gone' (-not $a.there[0] -and -not $a.there[1]) ".buddy $($a.there[0]), ProgID $($a.there[1])"
      }
    }

    # ---------- what every reply held, and what the log says
    Expect 'launches.all_exited_0' ($badExits.Count -eq 0) "$($script:sentCount) requests, $($badExits.Count) with another code$(if ($badExits.Count) { ': ' + (($badExits | Select-Object -First 5) -join '; ') })"
    Expect 'replies.only_allowed_fields' ($badFields.Count -eq 0) (($badFields | Select-Object -First 5) -join '; ')
    Expect 'app.still_up' (-not $script:appProc.HasExited) ''
    $text = Read-Log $log
    $plain = @($text -split "`r?`n" | Where-Object { $_ -notmatch 'PROBE ' })
    $named = @($plain | Where-Object { $_ -cmatch 'E2E (Check|Other|Paused|Denied|MCP|Late|Driver)|Hello from the MCP|From version 2|Antares|Quote "x"' })
    if ($api -ge 2) { Expect 'log.no_apps_or_words' ($named.Count -eq 0) (($named | Select-Object -First 3) -join ' | ') }
    else { Note 'log.no_apps_or_words skipped: an API 1 exe logs every second launch''s arguments' }
    $bad = @($plain | Where-Object { $_ -match '\b(error|rejected|hub error|failed)\b' })
    Expect 'log.no_errors' ($bad.Count -eq 0) (($bad | Select-Object -First 5) -join ' | ')
    $probeBad = @($text -split "`r?`n" | Where-Object { $_ -match 'PROBE (threw|no role|manager never ready|CANNOT)' })
    Expect 'probe.no_errors' ($probeBad.Count -eq 0) (($probeBad | Select-Object -First 3) -join ' | ')
  }
} catch {
  # written before any cleanup, so a cleanup that goes wrong can't lose it
  Expect 'run.error' $false (Error-Line $_)
  Write-Host $_.ScriptStackTrace
  Save-Results
} finally {
  Tidy 'exe' { if ($appProc -and -not $appProc.HasExited) { Stop-Process -Id $appProc.Id -Force; [void]$appProc.WaitForExit(10000); Note 'the app was stopped by its PID' } }
  Tidy 'strays' {
    if ($runId) {
      $t = [Diagnostics.Stopwatch]::StartNew()
      do {
        $left = @(Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'msedgewebview2.exe' -or $_.Name -eq "$exeName.exe") -and $_.CommandLine -and $_.CommandLine.Contains($runId) })
        if ($left.Count) { Start-Sleep -Milliseconds 500 }
      } while ($left.Count -and $t.Elapsed.TotalSeconds -lt 15)
      foreach ($s in $left) { Stop-Process -Id $s.ProcessId -Force -ErrorAction SilentlyContinue }
      Expect 'end.no_strays' ($left.Count -eq 0) "$($left.Count) left after $($t.ElapsedMilliseconds) ms$(if ($left.Count) { ', stopped by PID' })"
    }
  }
  # The run turned it on only where neither key was there before, so any left are this run's own.
  Tidy 'association' {
    if ($assocTouched -and ((Test-Path -LiteralPath $extKey) -or (Test-Path -LiteralPath $progKey))) {
      foreach ($k in $extKey, $progKey) { if (Test-Path -LiteralPath $k) { Remove-Item -LiteralPath $k -Recurse -Force } }
      Expect 'end.association_left' $false 'the run left .buddy keys behind, removed here'
    }
  }
  Tidy 'logs' {
    foreach ($pair in @(@($log, 'api-e2e.log'), @($coldLog, 'api-e2e-cold.log'))) {
      if ($pair[0] -and $resultsFile -and (Test-Path -LiteralPath $pair[0])) { Copy-Item -LiteralPath $pair[0] -Destination (Join-Path $Out $pair[1]) }
    }
  }
  Save-Results
}
$fails = @($results | Where-Object { $_ -like 'FAIL *' })
$passes = @($results | Where-Object { $_ -like 'PASS *' }).Count
$summary = @('### Local API end to end', "$passes passed, $($fails.Count) failed", '') + ($fails | ForEach-Object { "- $_" })
$summary -join "`n" | Write-Host
if ($env:GITHUB_STEP_SUMMARY) { $summary -join "`n" | Add-Content $env:GITHUB_STEP_SUMMARY }
if ($fails.Count -or $passes -eq 0) { exit 1 }
exit 0
