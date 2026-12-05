/* The Windows check scripts, read as text: there's no PowerShell here to run them. Each rule is a way
   one of them failed on a real PC with no line to say where. */
import assert from 'node:assert';
import fs from 'node:fs';
import { test } from 'vitest';

const SCRIPTS = ['taskbar-check.ps1', 'menu-check.ps1', 'api-e2e.ps1', 'store-package.ps1', 'installer-check.ps1', 'soak.ps1'] as const;
const DIR = new URL('../shell-check/', import.meta.url);
const ALL = fs.readdirSync(DIR).filter(f => f.endsWith('.ps1')).sort();
const read = (name: string) => fs.readFileSync(new URL(name, DIR), 'utf8');

/* The code without comments and here-strings, line for line. */
const code = (ps: string) => ps
  .replace(/@"\r?\n[\s\S]*?\r?\n"@/g, m => m.replace(/[^\n]/g, ' '))
  .split('\n').map(l => l.replace(/^\s*#.*$/, '')).join('\n');

/* Where the script's param block starts and ends, inside its brackets. -1 -1 if it has none. */
const paramSpan = (ps: string) => {
  const at = ps.search(/^param\(/m);
  if (at < 0) return [-1, -1] as const;
  let depth = 0;
  for (let i = at + 5; i < ps.length; i++) {
    depth += ps[i] === '(' ? 1 : ps[i] === ')' ? -1 : 0;
    if (depth === 0) return [at + 6, i] as const;
  }
  throw new Error('param( never closes');
};
/* Its parameters, with their types in lower case, '' when untyped. */
const typed = (ps: string) => {
  const [from, to] = paramSpan(ps);
  if (from < 0) return [];
  return [...ps.slice(from, to).matchAll(/((?:\[[^\]$]*\])*)\$([A-Za-z]\w*)/g)]
    .map(m => ({ name: m[2]!, type: (m[1]!.match(/\[(\w+)\]$/)?.[1] ?? '').toLowerCase() }));
};
const params = (ps: string) => typed(ps).map(p => p.name);
/* The code after the param block. */
const body = (ps: string) => code(ps.slice(Math.max(0, paramSpan(ps)[1])));
/* The script and every helper it dot-sources from this folder, as code. */
const withHelpers = (name: string) => {
  const ps = read(name);
  const helpers = [...ps.matchAll(/^\s*\. \(Join-Path \$(?:PSScriptRoot|here) '([\w-]+\.ps1)'\)/gm)].map(m => m[1]!);
  return [ps, ...helpers.map(read)].map(code).join('\n');
};

/* Every spelling of each variable, by its lower-case name. */
const spellings = (src: string) => {
  const seen = new Map<string, Set<string>>();
  for (const m of src.matchAll(/\$(?:script:)?([A-Za-z_]\w*)/g)) {
    const k = m[1]!.toLowerCase();
    if (!seen.has(k)) seen.set(k, new Set());
    seen.get(k)!.add(m[1]!);
  }
  return seen;
};
const lineAt = (ps: string, i: number) => ps.slice(ps.lastIndexOf('\n', i) + 1, ps.indexOf('\n', i));
/* The one line that is the -SetupOnly gate, not a mention of it in a message. */
const setupGate = (ps: string) => {
  const gates = [...ps.matchAll(/^\s*if \(\$SetupOnly\) \{$/gm)];
  assert.strictEqual(gates.length, 1, 'one gate');
  return gates[0]!.index!;
};

/* The local occlusion check is kept out of the public copy, so it's read only where it is. */
const LOCAL = ALL.includes('chromium-occlusion-local.ps1');

test('every check script is read here', () => {
  assert.ok(ALL.length >= 10 && ALL.includes('smoke.ps1') && ALL.includes('first-buddy.ps1'), ALL.join(','));
});

/* "$v: text" in a string reads as a scope or drive named v, and the script doesn't parse at all
   (store-release.ps1 on its first run). "${v}:" is the way. */
test('no variable is followed by a colon that starts no name', () => {
  for (const name of ALL) {
    const bad = [...code(read(name)).matchAll(/\$[A-Za-z_]\w*:(?![\w{:])/g)].map(m => lineAt(code(read(name)), m.index!).trim());
    assert.deepStrictEqual(bad, [], name);
  }
});

for (const name of ALL) {
  test(`${name}: one spelling per variable, its helpers' too, as PowerShell's names ignore case`, () => {
    /* $exe = $null emptied the [string] -Exe; $warm = @() hit the [int] -Warm; $work = a rect hid -Work */
    const own = new Map(params(read(name)).map(p => [p.toLowerCase(), p]));
    const mixed = [...spellings(withHelpers(name))].filter(([, s]) => s.size > 1)
      .map(([k, s]) => `${[...s].join('/')}${own.has(k) ? ` (the parameter -${own.get(k)})` : ''}`);
    assert.deepStrictEqual(mixed, []);
  });

  test(`${name}: a parameter that isn't a string is never given a new value`, () => {
    const src = body(read(name));
    const fixed = typed(read(name)).filter(p => p.type && p.type !== 'string');
    const bad = fixed.flatMap(p => [...src.matchAll(new RegExp(String.raw`\$${p.name}\s*(=(?!=)|\+=|-=|\+\+|--)|foreach \(\$${p.name} in`, 'gi'))].map(m => `${p.type} ${m[0]}`));
    assert.deepStrictEqual(bad, []);
  });
}

for (const name of ['smoke.ps1', 'api-e2e.ps1', 'store-package.ps1', 'soak.ps1', 'held-paint.ps1', ...LOCAL ? ['chromium-occlusion-local.ps1'] : []]) {
  test(`${name}: an error anywhere says FAIL run.error with its line and keeps the results`, () => {
    const ps = read(name);
    assert.match(ps, /function Error-Line\(\$e\) \{[\s\S]*?" at line \$\(\$i\.ScriptLineNumber\)/);
    const trap = ps.match(/^trap \{\n([\s\S]*?)\n\}/m);
    assert.ok(trap, 'a trap at the top');
    assert.match(trap[1]!, /\$msg = "FAIL run\.error \$\(Error-Line \$_\)"/);
    assert.match(trap[1]!, /Set-Content -LiteralPath \(Join-Path \$Out '(smoke|occlusion|api-e2e|store-package|soak|held-paint)\.txt'\)/);
    assert.match(trap[1]!, /\n  break$/);
    /* defined before anything that can throw */
    const helpers = ps.indexOf('. (Join-Path');
    assert.ok(helpers < 0 || ps.indexOf('function Error-Line') < helpers, 'Error-Line comes first');
  });
}

test.skipIf(!LOCAL)("chromium-occlusion-local.ps1: the run's catch keeps its line before the cleanup, and each cleanup step is on its own", () => {
  const ps = read('chromium-occlusion-local.ps1');
  assert.match(ps, /\} catch \{\n(?:\s*#[^\n]*\n)?\s*Say "FAIL run\.error \$\(Error-Line \$_\)"\n\s*Write-Host \$_\.ScriptStackTrace\n\s*try \{ \$lines \| Set-Content/);
  const f = ps.lastIndexOf('} finally {');
  const fin = ps.slice(f, ps.indexOf('\n}\n', f));
  assert.deepStrictEqual(fin.split('\n').slice(1).filter(l => /^  (?!Tidy |\})\S/.test(l)), [], 'every cleanup step is in a Tidy');
  assert.match(fin, /Tidy 'cursor' \{ if \(\$back\)/);
  /* the stray hunt reads -Work itself */
  assert.ok(fin.includes('$_.CommandLine.Contains($Work)'));
});

for (const name of SCRIPTS) {
  test(`${name}: a parameter is only ever given its resolved path`, () => {
    const src = body(read(name));
    const ps = params(read(name));
    assert.ok(ps.length >= 3, ps.join(','));
    const re = new RegExp(`\\$(${ps.join('|')})\\s*=(?!=)\\s*(.*)$|foreach \\(\\$(${ps.join('|')}) in`, 'gim');
    const bad = [...src.matchAll(re)].filter(m => !/^\(Resolve-Path -LiteralPath \$\w+\)\.Path$/.test((m[2] ?? '').trim())).map(m => m[0]);
    assert.deepStrictEqual(bad, []);
  });

  test(`${name}: an error writes FAIL run.error with its line before any cleanup`, () => {
    const ps = read(name);
    const save = name === 'taskbar-check.ps1' ? 'Done' : 'Save-Results';
    assert.match(ps, /function Error-Line\(\$e\) \{[\s\S]*?" at line \$\(\$i\.ScriptLineNumber\)/);
    /* the catch saves the results, and the finally comes after */
    const catches = [...ps.matchAll(new RegExp(String.raw`catch \{\n(?:\s*#[^\n]*\n)?\s*Expect 'run\.error' \$false \(Error-Line \$_\)\n\s*Write-Host \$_\.ScriptStackTrace\n\s*${save}\n`, 'g'))];
    assert.ok(catches.length >= 1, 'a catch that records run.error and saves');
    const last = catches.at(-1)!.index!;
    assert.ok(ps.indexOf('} finally {', last) > last, 'the cleanup runs after the catch has saved');
    /* each cleanup step on its own, so its error is noted and never hides the run's */
    const fin = ps.slice(ps.indexOf('} finally {', last));
    assert.ok(!/^\s*(Stop-Process|Copy-Item|Remove-Item|\[void\]\[W\]::MoveCursor)/m.test(fin), 'every cleanup step is in a Tidy');
    assert.match(ps, /function Tidy\(\$what, \[scriptblock\]\$step\) \{\n\s*try \{ \. \$step \} catch \{ Expect "cleanup\.\$what" \$false \(Error-Line \$_\) \}/);
  });

  test(`${name}: nothing that can throw runs outside a try`, () => {
    const lines = code(read(name)).split('\n');
    const start = lines.findIndex(l => /^\$ErrorActionPreference = 'Stop'/.test(l));
    let depth = 0;
    const outside: string[] = [];
    lines.forEach((l, i) => {
      if (i > start && depth === 0 && /\b(Join-Path|Resolve-Path|New-Item|Copy-Item|Remove-Item|Test-Path|Start-Process|Add-Type|Get-Process|Set-Content)\b|^\s*\. /.test(l) && !/^\s*function /.test(l)) outside.push(`${i + 1}: ${l.trim()}`);
      for (const ch of l) depth += ch === '{' ? 1 : ch === '}' ? -1 : 0;
    });
    assert.strictEqual(depth, 0, 'braces balance');
    assert.deepStrictEqual(outside, []);
  });

  test(`${name}: -SetupOnly stops before any window, process or mouse`, () => {
    const ps = read(name);
    assert.match(ps, /\[switch\]\$SetupOnly/);
    const gate = setupGate(ps);
    const fin = ps.lastIndexOf('} finally {');
    for (const act of ['Start-Process', '[W]::Click(', '[W]::MoveCursor(', '[W]::CursorAt()', '[W]::Foreground(', '[K]::Tap(']) {
      for (let i = ps.indexOf(act); i >= 0; i = ps.indexOf(act, i + 1)) {
        const line = lineAt(ps, i);
        if (/^\s*#/.test(line) || /^\s*\[DllImport/.test(line)) continue;
        if (i > fin) {
          /* the cleanup moves the cursor back only when the run took it */
          assert.match(line, act === '[W]::MoveCursor(' ? /if \(\$(p -and \$cursor|cursorWas)\)/ : /if \(\$(p|form|holder) -and -not/, line);
        } else assert.ok(i > gate, `${act} before the -SetupOnly gate: ${line.trim()}`);
      }
    }
    assert.match(ps, /setup_only.*no window opened, no process started, no mouse moved/);
  });
}

test('taskbar-check.ps1: -SetupOnly reads and saves no screen pixels', () => {
  const ps = read('taskbar-check.ps1');
  const gate = setupGate(ps);
  /* the screen is read only in Look, and Look runs before the gate only when it isn't setup only */
  const grabs = [...new Set([...ps.matchAll(/\[Tb\]::Grab\(/g)].map(m => lineAt(ps, m.index!)))];
  assert.strictEqual(grabs.length, 1, grabs.join('\n'));
  assert.match(grabs[0]!, /^\s*\$s = \[Tb\]::Grab\(\$strip[^\n]*\$b = \[Tb\]::Grab\(\$band/);
  assert.ok(ps.lastIndexOf('function Look(', ps.indexOf(grabs[0]!)) > ps.lastIndexOf('\n}', ps.indexOf(grabs[0]!)), 'inside Look');
  const looks = [...ps.matchAll(/Look '/g)].filter(m => m.index! < gate).map(m => lineAt(ps, m.index!));
  assert.ok(looks.length >= 1);
  for (const l of looks) assert.match(l, /-not \$SetupOnly/, l);
  for (const other of ['[Px]::Shot(', '[Px]::Window(', 'CopyFromScreen']) assert.ok(!ps.includes(other), other);
  assert.match(ps, /setup_only.*no screen read/);
});

test("taskbar-check.ps1: always on top is the taskbar's own WS_EX_TOPMOST, logged with its hwnd and exstyle", () => {
  const ps = read('taskbar-check.ps1');
  /* ABM_GETSTATE never sets its always-on-top bit since Windows 7: it read False on a topmost taskbar */
  assert.ok(!/always_on_top \$\(\[bool\]\(\$a\[0\] -band 2\)\)/.test(ps));
  assert.match(ps, /\$ex = if \(\$tb\) \{ \[Tb\]::ExStyle\(\$tb\) \}/);
  assert.match(ps, /public static long ExStyle\(long h\) \{ return GetLong\(new IntPtr\(h\), -20\)\.ToInt64\(\); \}/);
  assert.match(ps, /hwnd 0x\{0:x\}[^\n]*exstyle 0x\{1:x\} always_on_top \$\(\[bool\]\(\$ex -band 8\)\)/);
  for (const when of ['before', 'up', 'after_taskbar_click', 'after_window_click', 'end']) assert.ok(ps.includes(`Facts '${when}'`), when);
  assert.match(ps, /Note "\$when\.full_screen_windows"/);
  assert.match(ps, /Note "\$when\.foreground" "class /);
});

test('taskbar-check.ps1: the stray hunt never matches every WebView2 when there is no folder', () => {
  const ps = read('taskbar-check.ps1');
  assert.match(ps, /\(\$tmp -and \$_\.Name -eq 'msedgewebview2\.exe' -and \$_\.CommandLine -like "\*\$tmp\*"\)/);
  assert.ok(!/-like "\*\$tmp\*"/.test(ps.replace(/\$tmp -and \$_\.Name -eq 'msedgewebview2\.exe' -and \$_\.CommandLine -like "\*\$tmp\*"/g, '')));
});

/* Coverage in taskbar-check.ps1, the same rule in TypeScript, checked against its text. */
const covers = (r: number[], w: number, h: number) => {
  const d = [r[0]!, r[1]!, w - r[2]!, h - r[3]!];
  const short = [0, 1, 2, 3].filter(i => d[i] !== 0);
  if (!short.length) return 'whole';
  if (short.length === 1 && d[short[0]!] === 1) return `1 px short on the ${['left', 'top', 'right', 'bottom'][short[0]!]}`;
  return null;
};

test('taskbar-check.ps1: an overlay covers the monitor whole, or but for a 1 px line on one edge', () => {
  const ps = read('taskbar-check.ps1');
  assert.ok(ps.includes("$d = @($r[0], $r[1], ($primary[0] - $r[2]), ($primary[1] - $r[3]))"));
  assert.ok(ps.includes("if ($short.Count -eq 1 -and $d[$short[0]] -eq 1)"));
  assert.ok(ps.includes("$how = Coverage $r; if ($how)"));
  assert.match(ps, /'overlay 0x\{0:x\} rect ' -f \$overlay\) \+ \(\$overlayRect -join ','\)/);
  assert.strictEqual(covers([0, 0, 3440, 1440], 3440, 1440), 'whole');
  assert.strictEqual(covers([0, 0, 3440, 1439], 3440, 1440), '1 px short on the bottom');
  assert.strictEqual(covers([1, 0, 3440, 1440], 3440, 1440), '1 px short on the left');
  assert.strictEqual(covers([0, 0, 3439, 1439], 3440, 1440), null);
  assert.strictEqual(covers([0, 0, 3440, 1438], 3440, 1440), null);
  assert.strictEqual(covers([0, 0, 3441, 1440], 3440, 1440), null);
});

test('driver.ps1: with a folder, the whole path goes in the name box and Save is pressed, both through UI Automation', () => {
  const ps = read('driver.ps1');
  assert.match(ps, /\$typed = Fill-Name \$h \(Join-Path \(Folder \$a\.where\) \$a\.file\)/);
  assert.match(ps, /\$cancelled = \$a\.action -eq 'cancel' -or \(\$a\.where -and -not \$typed\)/);
  assert.match(ps, /elseif \(\$a\.where\) \{ if \(-not \(Press-Save \$h\)\) \{ \[W\]::Press\(\$h, 1\) \} \}/);
  const fill = ps.slice(ps.indexOf('function Fill-Name('), ps.indexOf('function Press-Save('));
  assert.match(fill, /AutomationIdProperty, '1001'/);
  assert.match(fill, /\[System\.Windows\.Automation\.ValuePattern\]::Pattern/);
  assert.match(fill, /\$value\.SetValue\(\$full\)/);
  assert.match(fill, /return \$value\.Current\.Value -eq \$full/);
  const save = ps.slice(ps.indexOf('function Press-Save('), ps.indexOf('function Wait-Until('));
  assert.match(save, /AutomationIdProperty, '1'/);
  assert.ok(save.indexOf('$button.SetFocus()') < save.indexOf('$invoke.Invoke()'), 'focus moves to Save before the click, so the name box commits');
  assert.ok(!/SaveName|Dialog-Folder|navigation/.test(ps.slice(ps.indexOf("'dialog' {"), ps.indexOf("'find' {"))), 'no window-message typing, no folder reading');
  const hub = fs.readFileSync(new URL('hub.ts', DIR), 'utf8');
  assert.ok(!/navigation\?:/.test(hub), 'the hub goes by the file, not a reading of the dialog');
  /* Skipped only where the dialog took no name; wherever a name goes in, every outcome counts. */
  const over = hub.slice(hub.indexOf("check('api2.save_as_owner'"), hub.indexOf("check('open_data_folder'"));
  assert.match(over, /if \(!r\.typed\) \{[\s\S]*?skip\(`the dialog took no typed name here/);
  assert.ok(over.indexOf('if (!r.typed)') < over.indexOf("same(f.content, 'owned'"), 'the outcome checks come after');
});

test('pacing.ps1: its own result line is never read as an error', () => {
  const ps = body(read('pacing.ps1'));
  assert.ok(ps.includes("$scan = ($text -split \"`n\" | Where-Object { $_ -notmatch 'PACING result' }) -join \"`n\""), 'the result line is left out of the scan');
  assert.match(ps, /Expect 'pacing\.no_errors' \(\$scan -notmatch /);
});

test('pacing.ps1: each run reads only its own log, from a file it emptied first, and its own last result', () => {
  const ps = body(read('pacing.ps1'));
  const launch = ps.indexOf('Start-Process $runExe');
  assert.ok(launch > 0);
  assert.match(ps.slice(0, launch), /Remove-Item -LiteralPath \$log -ErrorAction SilentlyContinue/, 'the log goes before the launch');
  assert.ok(ps.includes("$found = [regex]::Matches($text, 'PACING result (\\{[^\\r\\n]*\\})') | Select-Object -Last 1"), 'the last result, not the first');
  assert.ok(!ps.includes("[regex]::Match($text, 'PACING result"));
});

test('pacing.ps1: its own processes, and only those, are stopped in a finally, whatever happened after the launch', () => {
  const c = code(read('pacing.ps1'));
  const at = c.indexOf('$run = Start-Process'), tryAt = c.lastIndexOf('try {', at), fin = c.indexOf('} finally {', at);
  assert.ok(tryAt > 0 && fin > at, 'the launch is inside a try with a finally');
  assert.match(c.slice(fin, c.indexOf('\n}\n', fin) + 2), /Stop-Own/, 'the finally stops them');
  /* what's "its own": the exe it started, and processes run on its own folder */
  assert.ok(c.includes('$_.ProcessId -eq $run.Id -or ($_.CommandLine -and $_.CommandLine.Contains($tmp))'));
  assert.ok(!c.includes("$_.Name -eq 'desktop-buddies.exe'"), 'never every copy of the exe on the machine');
  assert.ok(c.includes('Stop-Process -Id $_.ProcessId'), 'stopped by their own ids');
});

/* The held-buddy paint check: a page in Edge under her, with a plain window over it first as the control. */
test('held-paint.ps1: the held case is judged only when the control saw a covered page and she was really held', () => {
  const c = body(read('held-paint.ps1'));
  /* the order on the runner: nothing over it, the plain window, then the hold */
  const at = (s: string) => { const i = c.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at("Pump 'baseline'") < at("Pump 'control'") && at("Pump 'control'") < at("Pump 'recover'") && at("Pump 'recover'") < at("Pump 'hold'"));
  /* the control is a plain, opaque window over the whole page, raised over every always-on-top one */
  assert.match(c, /'edge-window\.ps1'\)`"", 'held-paint-cover', \(\$box\.x - 20\), \(\$box\.y - 20\), \(\$box\.w \+ 40\), \(\$box\.h \+ 40\), '#808080'/);
  assert.ok(at('[W]::OnTop($coverHwnd)') < at("Pump 'control'"));
  /* a real press, held through the whole phase, then let go */
  assert.ok(at('[W]::Mouse(2); $down = $true') < at("Pump 'hold'") && at("Pump 'hold'") < at('[W]::Mouse(4); $down = $false'));
  assert.ok(c.includes('$seen = $baseOk -and $ctl -and ($ctl.hidden -gt 0 -or $ctl.went_hidden -gt 0 -or $ctl.fps -lt 0.3 * $base.fps)'));
  assert.ok(c.includes('$tookMouse = $held -and $held.captured -gt 0 -and $held.taking -gt 0'));
  /* the one PASS for the held case sits behind both, and a control that saw nothing is a FAIL */
  const verdicts = [...c.matchAll(/(Expect|Report) 'held_paint\.painted_while_held'/g)].map(m => lineAt(c, m.index!).trim());
  assert.strictEqual(verdicts.length, 3, verdicts.join('\n'));
  assert.match(verdicts[0]!, /^if \(-not \$seen\) \{ Report /);
  assert.match(verdicts[1]!, /^elseif \(-not \$tookMouse\) \{ Report /);
  assert.match(verdicts[2]!, /^else \{ Expect 'held_paint\.painted_while_held' \(\$held\.hidden -eq 0 -and \$held\.went_hidden -eq 0 -and \$held\.fps -ge 0\.7 \* \$base\.fps\)/);
  assert.match(c, /Expect 'held_paint\.control_seen' \$seen /);
  /* WS_EX_TRANSPARENT is 0x20 and WS_EX_TOOLWINDOW 0x80 */
  assert.ok(c.includes('-band 0x20') && c.includes('-band 0x80'));
});

test('held-paint.ps1: Edge runs on a throwaway profile in the run\'s own folder, with its occlusion tracking left on', () => {
  const c = body(read('held-paint.ps1'));
  const launch = c.match(/\$edge = Start-Process \$Browser -ArgumentList @\(([^\n]*)\) -PassThru/);
  assert.ok(launch, 'the launch');
  assert.ok(launch[1]!.includes('"--user-data-dir=`"$userData`""') && launch[1]!.includes("'--no-first-run'"));
  assert.ok(c.includes("$userData = Join-Path $tmp 'browser'"));
  for (const off of ['headless', 'disable-backgrounding-occluded-windows', 'disable-renderer-backgrounding', 'CalculateNativeWinOcclusion', 'disable-gpu']) assert.ok(!c.includes(off), off);
});

test('held-paint.ps1: only its own processes, stopped by their ids in a finally, and the button let go', () => {
  const c = code(read('held-paint.ps1'));
  const fin = c.slice(c.lastIndexOf('} finally {'), c.indexOf('\n}\n', c.lastIndexOf('} finally {')) + 2);
  assert.match(fin, /Tidy 'mouse' \{ if \(\$down\) \{ \[W\]::Mouse\(4\) \} \}/);
  assert.match(fin, /Tidy 'processes' \{ Stop-Own \}/);
  assert.ok(fin.indexOf("Tidy 'mouse'") < fin.indexOf("Tidy 'processes'"), 'the button goes up first');
  assert.ok(c.includes('($run -and $_.ProcessId -eq $run.Id) -or ($edge -and $_.ProcessId -eq $edge.Id) -or ($_.CommandLine -and $_.CommandLine.Contains($tmp))'));
  assert.ok(!/\$_\.Name -eq '(desktop-buddies|msedge)\.exe'/.test(c.replace("$_.Name -eq $name", '')), 'never every copy of the exe or every Edge');
  assert.ok(c.includes('Stop-Process -Id $_.ProcessId'), 'stopped by their own ids');
  /* the log goes before the launch, so an earlier run's lines can't count */
  assert.ok(c.indexOf('Remove-Item -LiteralPath $log -ErrorAction SilentlyContinue') < c.indexOf('$run = Start-Process $runExe'));
});

test('shell.yml: the held-buddy paint check runs after frame pacing, whatever came before', () => {
  const yml = fs.readFileSync(new URL('../../../.github/workflows/shell.yml', import.meta.url), 'utf8');
  const at = yml.indexOf('- name: Held buddy over a browser');
  assert.ok(at > yml.indexOf('- name: Frame pacing'), 'after pacing');
  assert.ok(at < yml.indexOf('\n  installer:\n'), 'in the build job');
  const step = yml.slice(at, yml.indexOf('\n\n', at));
  assert.match(step, /\n        if: success\(\) \|\| failure\(\)\n        shell: pwsh\n        run: apps\/desktop\/shell-check\/held-paint\.ps1 -Exe exe\/desktop-buddies\.exe -App apps\/desktop\/dist\/app -Out results$/);
});

test('store-package.ps1: every claim is a PASS or a FAIL, nothing is skipped, and the cleanup undoes the install and the trust', () => {
  const ps = read('store-package.ps1'), c = code(ps);
  assert.ok(!/skip/i.test(c), 'nothing is skipped');
  const claims = [...c.matchAll(/Expect '([\w.]+)'/g)].map(m => m[1]);
  for (const k of ['packaged.data_root', 'packaged.no_virtual_appdata', 'build.msix', 'build.signed', 'install.ok', 'install.family', 'install.alias', 'assoc.declared', 'startup.declared', 'start.alias', 'packaged.info',
    'packaged.data_in_package', 'packaged.log_in_package', 'packaged.real_appdata_untouched', 'startup.round_trip', 'assoc.exe_says_declared', 'assoc.exe_refuses_a_change',
    'mcp.app_up', 'mcp.driver', 'end.uninstalled', 'end.alias_gone', 'end.data_gone', 'end.certificate_gone']) assert.ok(claims.includes(k), k);
  /* the certificate's subject is the identity's Publisher, one value for both */
  assert.match(c, /"publisher`": `"\$publisher`"/);
  assert.match(c, /New-SelfSignedCertificate -Type Custom -Subject \$publisher /);
  /* the MCP server picks the exe and the data folder itself */
  const drive = c.match(/& \$Node \$drive ([^\n]*)/);
  assert.ok(drive && !/--exe|--data/.test(drive[1]!), drive?.[0]);
  assert.match(c, /Remove-Item Env:BUDDIES_EXE, Env:BUDDIES_DATA/);
  /* the alias, never the exe by its path inside the package */
  assert.deepStrictEqual([...c.matchAll(/Start-Process -FilePath (\$\w+)/g)].map(m => m[1]), ['$alias', '$alias']);
  const fin = c.slice(c.lastIndexOf('} finally {'));
  assert.match(fin, /Tidy 'uninstall' \{[\s\S]*?Remove-AppxPackage/);
  /* both stores, and the one holding the private key loses the key too, which the check looks for */
  const cert = fin.slice(fin.indexOf("Tidy 'certificate'"), fin.indexOf("Tidy 'temp'"));
  for (const bit of ["Join-Path 'Cert:\\LocalMachine\\TrustedPeople' $thumb", "Join-Path 'Cert:\\CurrentUser\\My' $thumb", 'Remove-Item -LiteralPath $mine -DeleteKey',
    '[System.Security.Cryptography.CngKey]::Exists($keyName)', '-not $keyLeft']) assert.ok(cert.includes(bit), bit);
  assert.ok(c.includes('$keyName = $rsa.Key.KeyName'), 'the key is named before anything can go wrong');
  assert.ok(fin.indexOf("Tidy 'processes'") < fin.indexOf("Tidy 'logs'") && fin.indexOf("Tidy 'logs'") < fin.indexOf("Tidy 'uninstall'"), 'stop, keep the log, then uninstall');
});

/* The installer check installs into the real profile, so it runs on the Actions runner only. */
test('installer-check.ps1: it runs only on the Actions runner, before anything else happens', () => {
  const ps = code(read('installer-check.ps1'));
  const guard = ps.indexOf("if ($env:GITHUB_ACTIONS -ne 'true') { throw");
  assert.ok(guard > 0, 'the guard');
  assert.ok(guard < ps.indexOf('New-Item -ItemType Directory'), 'before any folder is made');
  assert.ok(guard < ps.indexOf('if ($SetupOnly) {'), 'before the -SetupOnly gate');
});

test('installer-check.ps1: the setup is watched for windows and WebView2 while it runs, and /S has neither', () => {
  const ps = body(read('installer-check.ps1'));
  /* every look takes the setup and everything it started, from one read of the process table */
  assert.match(ps, /\$tree = Tree \$procs \$script:setupProc\.Id\n\s*\$windows \+= @\(\[OnScreen\]::Owners\(\) \| Where-Object \{ \$tree\.Contains\(\[uint32\]\$_\) \}\)\.Count\n\s*\$webviews \+= @\(\$procs \| Where-Object \{ \$_\.Name -eq 'msedgewebview2\.exe' -and \$tree\.Contains\(\[uint32\]\$_\.ProcessId\) \}\)\.Count/);
  assert.match(ps, /while \(-not \$script:setupProc\.WaitForExit\(100\)\)/);
  /* silent means looked at, and nothing seen; the window run means seen */
  for (const phase of ['fresh', 'upgrade']) {
    assert.match(ps, new RegExp(`Expect '${phase}\\.silent' \\(\\$ran\\.looks -gt 0 -and \\$ran\\.windows -eq 0 -and \\$ran\\.webviews -eq 0\\) \\$ran\\.seen`));
  }
  assert.match(ps, /Expect 'window\.shown' \(\$ran\.windows -gt 0 -and \$ran\.webviews -gt 0\) \$ran\.seen/);
  /* the C# that lists windows is in a here-string, read whole */
  assert.match(read('installer-check.ps1'), /Add-Type -TypeDefinition @"\r?\nusing System;[\s\S]*public static uint\[\] Owners\(\)[\s\S]*\r?\n"@/);
});

test('installer-check.ps1: each run of the setup is the outer setup with its switches: --check, /S /D=, /S, and none', () => {
  const ps = body(read('installer-check.ps1'));
  assert.match(ps, /\$code = Run-Waited \$Setup "--check `"\$report`"" 'the setup check'/);
  assert.match(ps, /\$ran = Run-Watched "\/S \/D=\$customDir" 'the fresh install'/);
  assert.match(ps, /\$ran = Run-Watched '\/S' 'the upgrade'/);
  assert.match(ps, /\$ran = Run-Watched '' 'the setup window'/);
  assert.match(ps, /\$psi\.FileName = \$Setup; \$psi\.Arguments = \$flags/, 'Run-Watched runs -Setup');
  assert.match(ps, /\$code = Run-Waited \$OldSetup '\/S' 'the old install'/);
  /* the /D= folder has a space in it, and nothing lands in the default one */
  assert.match(ps, /\$customDir = Join-Path \$env:LOCALAPPDATA \('Desktop Buddies elsewhere ' \+/);
  assert.match(ps, /Expect 'fresh\.nowhere_else' \(-not \(Test-Path -LiteralPath \$installDir\)\)/);
  /* and each leaves no Temp folder of its own */
  for (const phase of ['fresh', 'upgrade', 'window']) assert.match(ps, new RegExp(`Expect '${phase}\\.temp_gone' \\(Wait-For 'its Temp folder to go' \\{ \\(New-Temps \\$temps\\)\\.Count -eq 0 \\}`));
  assert.match(ps, /-Filter 'desktop-buddies-setup-\*'/);
});

test('installer-check.ps1: both uninstall lines are run as Windows and winget run them, keep the data, and are waited for', () => {
  const ps = body(read('installer-check.ps1'));
  /* Installed apps' line skips the delete-data box; winget's quiet line is /S */
  assert.match(ps, /\$arp\.UninstallString -eq \('"' \+ \$customUninstaller \+ '" \/P'\) -and \$arp\.QuietUninstallString -eq \('"' \+ \$customUninstaller \+ '" \/S'\)/);
  assert.match(ps, /\$arp\.UninstallString -eq \('"' \+ \$uninstaller \+ '" \/P'\) -and \$arp\.QuietUninstallString -eq \('"' \+ \$uninstaller \+ '" \/S'\)/);
  assert.match(ps, /\$code = Run-Line \$arp\.UninstallString 'the uninstall line Installed apps runs'/);
  assert.match(ps, /\$code = Run-Line \(Get-ItemProperty -LiteralPath \$arpKey\)\.QuietUninstallString 'the quiet uninstall line'/);
  assert.match(ps, /if \("\$line" -notmatch '\^"\(\[\^"\]\+\)" \(\/\\w\+\)\$'\) \{ throw /);
  assert.match(ps, /Expect 'fresh\.data_kept' \(\(Snapshot \$userData\) -eq \$kept\)/);
  /* the uninstaller copies itself away and returns at once: its files are what say it's done */
  assert.match(ps, /function Uninstall-Done\(\$from = \$uninstaller\) \{ return -not \(Test-Path -LiteralPath \$from\) -and -not \(Test-Path -LiteralPath \$arpKey\) \}/);
  assert.equal([...ps.matchAll(/Wait-For 'the uninstall' \{ Uninstall-Done( \$customUninstaller)? \}/g)].length, 3, 'the fresh one, the one by hand, the quiet one');
});

test("installer-check.ps1: an upgrade is the new setup run over the old install, as winget's UpgradeBehavior install runs it", () => {
  const ps = body(read('installer-check.ps1'));
  const old = ps.indexOf("Run-Waited $OldSetup '/S'");
  const seed = ps.indexOf('New-ItemProperty -LiteralPath $runKey -Name $product -Value $runValue -PropertyType String | Out-Null');
  const upgrade = ps.indexOf("Run-Watched '/S' 'the upgrade'");
  assert.ok(old > 0 && old < seed && seed < upgrade, `${old} ${seed} ${upgrade}`);
  /* nothing is uninstalled between them, and nothing reads the old uninstall command */
  assert.ok(!/UninstallString|oldUninstall|Run-Line/.test(ps.slice(old, upgrade)), 'no uninstall before the upgrade');
  const end = ps.slice(0, ps.lastIndexOf('} finally {'));
  assert.equal([...end.matchAll(/Run-Line /g)].length, 2, 'the fresh install\'s uninstall, and the one at the end');
  assert.ok(end.indexOf("Run-Line (Get-ItemProperty -LiteralPath $arpKey).QuietUninstallString") > ps.indexOf("Run-Watched '' 'the setup window'"), 'the end');
  assert.match(ps, /\$runValue = '"' \+ \$installedExe \+ '"'/);
  /* from the last release, at or below this one */
  assert.match(ps, /if \(\[version\]\$OldVersion -gt \[version\]\$Version\) \{ throw /);
  /* and the result says which it was */
  assert.match(ps, /\$upgradeKind = if \(\[version\]\$OldVersion -eq \[version\]\$Version\) \{ "a reinstall over \$OldVersion, the same version" \} else \{ "an upgrade from \$OldVersion to \$Version" \}/);
  assert.match(ps, /Expect 'install\.exit' \(\$ran\.code -eq 0\) "\$\(\$ran\.said\), \$upgradeKind"/);
  assert.match(ps, /Expect 'old\.arp_version' \(\$oldArp -and \$oldArp\.DisplayVersion -eq \$OldVersion\)/);
  assert.ok(!/OldOnly|old_file_gone|has_its_file/.test(ps), 'no stale-file check');
  assert.match(ps, /Expect 'upgrade\.run_value_kept' \(\(Run-Value\) -eq \$runValue\)/);
  assert.match(ps, /Expect 'window\.run_value_kept' \(\(Run-Value\) -eq \$runValue\)/);
  assert.match(ps, /function Run-Value \{ return \(Get-ItemProperty -LiteralPath \$runKey -Name \$product -ErrorAction SilentlyContinue\)\.\$product \}/);
});

test('installer-check.ps1: the data is kept whole, every file by its hash, through the upgrade and the uninstall', () => {
  const ps = body(read('installer-check.ps1'));
  assert.match(ps, /function Snapshot\(\$dir\) \{[^\n]*Get-ChildItem -LiteralPath \$dir -Recurse -File -Force[^\n]*Hash-Of \$_\.FullName/);
  assert.match(ps, /Expect 'upgrade\.data_kept' \(\(Snapshot \$userData\) -eq \$beforeUpgrade\)/);
  assert.match(ps, /Expect 'uninstall\.data_kept' \(\(Snapshot \$userData\) -eq \$beforeUninstall\)/);
  /* and the snapshot holds the settings and the library, so an empty one can't pass */
  assert.match(ps, /Expect 'run\.data_written' \(\$beforeUpgrade -match '\(\?m\)\^settings\\\.json ' -and \$beforeUpgrade -match '\(\?m\)\^library\\\\\[\^\\r\\n\]\*\\\\buddy\\\.json '\)/);
});

test('installer-check.ps1: the cleanup touches only what this run made, and only once it got past its checks', () => {
  const ps = body(read('installer-check.ps1'));
  const owned = ps.indexOf('$owned = $true');
  assert.ok(owned > ps.indexOf("is there already: this needs a runner that has never had the app"), 'after the clean-profile checks');
  assert.ok(owned > ps.indexOf('if ($SetupOnly) {'), 'never on a -SetupOnly run');
  const fin = ps.slice(ps.lastIndexOf('} finally {'));
  const tidies = fin.split('\n').filter(l => /^\s*Tidy /.test(l));
  assert.ok(tidies.length >= 8, tidies.join('\n'));
  /* the setup by its PID, and the /D= install by its own uninstaller, then its folder */
  assert.ok(fin.includes("Tidy 'setup' { if ($owned -and $setupProc -and -not $setupProc.HasExited) { Stop-Process -Id $setupProc.Id -Force;"));
  assert.ok(fin.includes("Tidy 'custom' { if ($owned -and $customInstalled -and (Test-Path -LiteralPath $customDir)) { if (Test-Path -LiteralPath $customUninstaller) { [void](Run-Waited $customUninstaller '/S'"));
  for (const t of tidies) assert.match(t, /^\s*Tidy '[\w-]+' \{ if \(\$owned -and /, t);
  /* a process is ours by a whole folder, not a name that starts the same */
  assert.match(ps, /function Under\(\$path, \$dir\) \{ return \[bool\]\$path -and \$path\.StartsWith\(\$dir\.TrimEnd\('\\'\) \+ '\\', \[StringComparison\]::OrdinalIgnoreCase\) \}/);
  assert.ok(!/ExecutablePath\.StartsWith\(/.test(ps), 'no bare prefix match');
  /* what a passing run leaves for the next: nothing */
  for (const gone of ["Tidy 'data' { if ($owned -and (Test-Path -LiteralPath $userData)) { Remove-Item -LiteralPath $userData -Recurse -Force } }",
    "Tidy 'webview-data' { if ($owned -and (Test-Path -LiteralPath $webData)) { Remove-Item -LiteralPath $webData -Recurse -Force } }",
    "Tidy 'registry' { if ($owned -and (Test-Path -LiteralPath $productKey)) { Remove-Item -LiteralPath $productKey -Recurse -Force } }",
    "Tidy 'run-value' { if ($owned -and $seededRun -and $null -ne (Run-Value)) { Remove-ItemProperty -LiteralPath $runKey -Name $product -Force } }"]) {
    assert.ok(fin.includes(gone), gone);
  }
  assert.match(ps, /foreach \(\$place in \$installDir, \$menuLink, \$deskLink, \$arpKey, \$productKey, \$userData, \$webData\)/);
  /* a Start with Windows value this run didn't seed is never touched, and stops the run first */
  assert.match(ps, /if \(\$null -ne \(Get-ItemProperty -LiteralPath \$runKey -Name \$product -ErrorAction SilentlyContinue\)\) \{ throw /);
  assert.ok(ps.indexOf('$seededRun = $true') > ps.indexOf('$owned = $true'));
});

test('installer-check.ps1: every check it promises is made, and none passes by being skipped', () => {
  const ps = body(read('installer-check.ps1'));
  for (const name of ['check.exit', 'check.page', 'check.art', 'check.payload', 'check.alone', 'check.tab', 'check.absolute', 'window.installed',
    'quoted.old_exit',
    'asked.app_open', 'asked.not_now_shown', 'asked.not_now_exit', 'asked.not_now_kept', 'asked.update_shown', 'asked.update_exit', 'asked.update_closed',
    'asked.update_installed', 'asked.update_opened', 'asked.app_stopped', 'asked.run_value_kept',
    'inner.found', 'inner.needs_quiet', 'inner.app_open', 'inner.app_stopped', 'inner.busy', 'inner.busy_first', 'busy.silent_exit', 'busy.window_says', 'busy.window_exit',
    'missing_uninstaller.exit', 'missing_uninstaller.arp', 'registry_denied.exit', 'registry_denied.after', 'same.exit', 'same.run_value_kept', 'same.not_opened',
    'folder.refused', 'two.installed', 'two.first_gone', 'two.arp_kept', 'two.run_value_kept', 'two.shortcuts_kept', 'two.second_gone', 'two.reinstalled',
    'quoted.tab_after_name_refused',
    'by_hand.no_box', 'by_hand.uninstalled', 'by_hand.files_gone', 'by_hand.data_kept', 'quoted.nothing_ran',
    'fallback.old_exit', 'fallback.exit', 'fallback.no_webview', 'fallback.no_uninstaller', 'fallback.installed', 'fallback.arp', 'fallback.app_opened', 'fallback.temp_gone',
    'fallback.app_stopped', 'fallback.buddies_kept', 'fallback.run_value_kept',
    'fresh.exit', 'fresh.silent', 'fresh.temp_gone', 'fresh.in_its_folder', 'fresh.nowhere_else', 'fresh.not_opened', 'fresh.start_menu', 'fresh.desktop', 'fresh.arp',
    'fresh.uninstall_exit', 'fresh.uninstalled', 'fresh.files_gone', 'fresh.data_kept',
    'upgrade.silent', 'upgrade.temp_gone',
    'window.exit', 'window.shown', 'window.app_opened', 'window.temp_gone', 'window.exe_same', 'window.app_stopped', 'window.run_value_kept',
    'old.exit', 'old.arp_version', 'upgrade.run_value_kept', 'upgrade.data_kept',
    'install.exit', 'install.exe_same', 'install.app_same', 'install.top_files', 'install.start_menu', 'install.arp',
    'run.exit', 'run.no_strays', 'run.log_no_errors', 'run.log_app_folder', 'run.log_hub_up', 'run.log_clean_quit', 'run.buddy_saved', 'run.data_written',
    'second.exit', 'second.no_strays', 'second.log_no_errors', 'second.log_app_folder',
    'uninstall.exit', 'uninstall.done', 'uninstall.files_gone', 'uninstall.start_menu_gone', 'uninstall.desktop_gone', 'uninstall.arp_gone',
    'uninstall.data_kept']) {
    assert.ok(ps.includes(`Expect '${name}'`), name);
  }
  assert.ok(!/skip/i.test(ps), 'nothing is skipped');
  assert.match(ps, /if \(\$fails\.Count -or \$passes -eq 0\) \{ exit 1 \}/);
});

test('installer-check.ps1: -Art holds the page to one mascot, and -CheckOnly runs that check alone', () => {
  const ps = body(read('installer-check.ps1'));
  assert.match(read('installer-check.ps1'), /\[ValidateSet\('rumi', 'pip', 'either'\)\]\[string\]\$Art = 'either'/);
  assert.match(ps, /Expect 'check\.art' \(\$page -and \(\$Art -eq 'either' -or \$page\.art -eq \$Art\)\)/);
  /* --check with anything else is refused, with this setup's own code */
  assert.match(ps, /\$code = Run-Waited \$Setup "--check `"\$report`" \/S" 'the setup check with \/S'\n\s*Expect 'check\.alone' \(\$code -eq 14\)/);
  assert.match(fs.readFileSync(new URL('../setup/src/outcome.rs', import.meta.url), 'utf8'), /pub const REFUSED: u32 = 14;/);
  /* -CheckOnly: the page and nothing else, before anything of the profile is looked at */
  const only = ps.indexOf('if ($CheckOnly) {\n    Check-Page\n  } else {');
  assert.ok(only > 0 && only < ps.indexOf("$product = 'Desktop Buddies'") && only < ps.indexOf('$owned = $true'), 'before the profile');
  assert.ok(ps.indexOf("if ($env:GITHUB_ACTIONS -ne 'true') { throw") < only);
});

test('installer-check.ps1: the window really installs, and with the app open it asks: Not now keeps it, Update replaces it', () => {
  const ps = body(read('installer-check.ps1'));
  /* NSIS gives a file its build's modified time: the change time says it was written by this run */
  assert.match(read('installer-check.ps1'), /public static DateTime Changed\(string path\)[\s\S]*GetFileInformationByHandleEx\(h, 0, out b,[\s\S]*FromFileTimeUtc\(b\.Change\)/);
  assert.match(ps, /\$started = \[DateTime\]::UtcNow\n\s*\$ran = Run-Watched '' 'the setup window'/);
  assert.match(ps, /Expect 'window\.installed' \(\$changed -gt \$started\)/);
  /* the app open, then the setup, and its buttons pressed through UI Automation */
  const open = ps.indexOf("$psi.FileName = $installedExe; $psi.UseShellExecute = $false; $psi.Arguments = \"--seconds 120 --no-manager\"");
  const notNow = ps.indexOf("Find-Control @($p.Id) $null 'Not now' $button 30");
  const update = ps.indexOf("Find-Control @($p.Id) $null 'Update' $button 30");
  assert.ok(open > ps.indexOf("Run-Watched '' 'the setup window'") && open < notNow && notNow < update, `${open} ${notNow} ${update}`);
  assert.match(ps, /Expect 'asked\.not_now_exit' \(\$p\.ExitCode -eq 1\)/);
  assert.match(ps, /Expect 'asked\.not_now_kept' \(-not \$script:appProc\.HasExited -and \[FileTimes\]::Changed\(\$installedExe\) -eq \$exeChanged\)/);
  assert.match(ps, /Expect 'asked\.update_closed' \(\$script:appProc\.HasExited\)/);
  assert.match(ps, /Expect 'asked\.update_installed' \(\[FileTimes\]::Changed\(\$installedExe\) -gt \$started\)/);
  assert.match(ps, /\$invoke\.Invoke\(\)/);
});

test('installer-check.ps1: the NSIS setup inside, on its own, gives its own codes: 20, 22, 21, 26, and keeps Start with Windows on /P', () => {
  const ps = body(read('installer-check.ps1'));
  const nsi = fs.readFileSync(new URL('../setup/installer.nsi', import.meta.url), 'utf8');
  const exits = Object.fromEntries([...nsi.matchAll(/!define EXIT_(\w+) (\d+)/g)].map(m => [m[1], Number(m[2])]));
  /* taken out of -Setup by the header the setup's own payload.rs reads */
  assert.match(ps, /\$magic = \[Text\.Encoding\]::ASCII\.GetBytes\('DBSETUP1'\)/);
  assert.match(fs.readFileSync(new URL('../setup/src/payload.rs', import.meta.url), 'utf8'), /pub const MAGIC: \[u8; 8\] = \*b"DBSETUP1";/);
  assert.match(ps, /\$code = Run-Waited \$inner '' 'the NSIS setup with no switches'\n\s*Expect 'inner\.needs_quiet' \(\$code -eq (\d+) /);
  assert.equal(Number(/Expect 'inner\.needs_quiet' \(\$code -eq (\d+)/.exec(ps)![1]), exits.NEEDS_QUIET);
  assert.match(ps, /\$code = Run-Waited \$inner '\/S \/NOCLOSE' 'the NSIS setup with the app open'\n\s*Expect 'inner\.app_open' \(\$code -eq (\d+) -and -not \$script:appProc\.HasExited -and \[FileTimes\]::Changed\(\$installedExe\) -eq \$exeChanged\)/);
  assert.equal(Number(/Expect 'inner\.app_open' \(\$code -eq (\d+)/.exec(ps)![1]), exits.APP_OPEN);
  /* two at once: the first seen holding the lock, then the second run */
  const lock = /\$lockName = 'Local\\([\w.-]+)\.setup'/.exec(ps)![1];
  const conf = JSON.parse(fs.readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  assert.equal(lock, conf.identifier);
  assert.ok(nsi.includes('w "Local\\${BUNDLEID}.setup"'), 'the template names the same lock');
  assert.match(ps, /\$held = Wait-For 'the first to take its lock' \{ Lock-Held \} 30\n\s*\$code = Run-Waited \$inner '\/S' 'a second NSIS setup at once'/);
  for (const [name, code] of [['inner.busy', 'BUSY'], ['busy.silent_exit', 'BUSY'], ['busy.window_exit', 'BUSY'], ['registry_denied.exit', 'REGISTRY'], ['folder.refused', 'FOLDER']] as const) {
    const m = new RegExp(`Expect '${name.replace('.', '\\.')}' \\([^\\n]*?-eq (\\d+)`).exec(ps);
    assert.equal(Number(m?.[1]), exits[code], name);
  }
  assert.match(ps, /\$mine = \[System\.Threading\.Mutex\]::new\(\$false, \$lockName\)/);
  /* the window says it in the words the page has for it */
  assert.match(fs.readFileSync(new URL('../setup/ui/words.ts', import.meta.url), 'utf8'), /case 'busy': return \{ title: 'Another setup is running'/);
  /* a missing registered uninstaller doesn't hold it up; the deny entry goes on, the setup runs, and it comes off */
  assert.match(ps, /\$ran = Run-Watched '\/S' 'the setup over a missing uninstaller' 90/);
  assert.match(ps, /Set-Deny \$true\n\s*\$code = Run-Waited \$Setup '\/S' 'the setup with Installed apps'' entry read-only'\n\s*Set-Deny \$false/);
  assert.match(ps, /RegistryAccessRule\(\[Security\.Principal\.WindowsIdentity\]::GetCurrent\(\)\.User, \[System\.Security\.AccessControl\.RegistryRights\]::SetValue, \[System\.Security\.AccessControl\.AccessControlType\]::Deny\)/);
  assert.match(ps, /Tidy 'registry-deny' \{ if \(\$owned -and \$denied\) \{ Set-Deny \$false;/);
  /* /P over itself: a PASS, not a note */
  assert.match(ps, /\$ran = Run-Watched '\/P' 'the setup with \/P over itself' 180\n[\s\S]*?Expect 'same\.run_value_kept' \(\(Run-Value\) -eq \$runValue\)/);
  assert.match(ps, /\} catch \{\n\s*Expect 'inner\.error' \$false \(Error-Line \$_\)\n\s*\} finally \{/);
  /* someone else's folder, with their own uninstall.exe: refused, its files untouched by hash */
  assert.match(ps, /\[IO\.File\]::WriteAllText\(\(Join-Path \$foreign 'uninstall\.exe'\), /);
  assert.match(ps, /\$code = Run-Waited \$Setup "\/S \/D=\$foreign" 'the setup into a folder with someone else''s files'\n\s*Expect 'folder\.refused' \(\$code -eq 29 -and \(Snapshot \$foreign\) -eq \$theirs\)/);
  /* two folders: the second installed, the first's uninstaller run, and the second's entries kept */
  const two = ps.indexOf(`$code = Run-Waited $Setup "/S /D=$twoDir" 'the setup into a second folder'`);
  const first = ps.indexOf(`$code = Run-Waited $uninstaller '/S' 'the first folder''s uninstaller'`);
  const kept = ps.indexOf("Expect 'two.shortcuts_kept'");
  assert.ok(two > 0 && two < first && first < kept, `${two} ${first} ${kept}`);
  assert.match(ps, /Tidy 'second-folder' \{ if \(\$owned -and \$twoInstalled/);
});

test('installer-check.ps1: by hand, the uninstaller shows no box, and keeps the buddies', () => {
  const ps = body(read('installer-check.ps1'));
  assert.match(ps, /\[void\]\(Run-Waited \$uninstaller '' 'the uninstaller as it starts'\)/);
  /* it reruns itself from %TEMP%: its window is any new process's dialog titled as the uninstaller, not the started PID's */
  assert.match(ps, /\[Dialogs\]::Tops\('#32770'\) \| Where-Object \{ \$unBefore -notcontains \[Dialogs\]::Pid\(\$_\) -and \[Dialogs\]::Text\(\$_\) -like "\*\$product\*Uninstall\*" \}/);
  /* the boxes are counted once its page is up */
  const wait = ps.indexOf("[void](Wait-For 'its Uninstall button'");
  const boxes = ps.indexOf("$boxes = @([Dialogs]::Kids($unTop) | Where-Object { [Dialogs]::IsBox($_) })");
  assert.ok(wait > 0 && wait < boxes, `${wait} ${boxes}`);
  assert.match(ps, /Expect 'by_hand\.no_box' \(\$boxes\.Count -eq 0\)/);
  assert.ok(!/\[Dialogs\]::Tick\(/.test(ps), 'nothing to tick');
  assert.match(ps, /if \(-not \[Dialogs\]::Command\(\$unTop, \$next\)\) \{ throw 'Uninstall could not be pressed' \}/);
  assert.match(read('installer-check.ps1'), /public static bool Command\(IntPtr top, IntPtr button\) \{ return PostMessageW\(top, 0x0111, \(IntPtr\)GetDlgCtrlID\(button\), button\); \}/);
  assert.match(ps, /\$beforeHand = Snapshot \$userData/);
  assert.match(ps, /Expect 'by_hand\.data_kept' \(\(Snapshot \$userData\) -eq \$beforeHand -and \$beforeHand\)/);
});

test('installer-check.ps1: lines the setup doesn\'t take are refused with 14, before anything runs', () => {
  const ps = body(read('installer-check.ps1'));
  for (const line of [`line = '/ARGS "C:/Pictures"'`, `line = '/ARGS "example /P"'`, `line = '/UPDATE'`, `line = '/S /UPDATE'`, `line = 'junk /S'`, `line = '/s'`, `line = '/S /P'`,
    'line = "/S $([char]0xD800)"']) assert.ok(ps.includes(line), line);
  assert.match(ps, /\$ran = Run-Watched \$case\.line "the setup with the \$\(\$case\.name\) line" 60\n\s*Expect "quoted\.\$\(\$case\.name\)_refused" \(\$ran\.code -eq 14 -and \$ran\.windows -eq 0 -and -not \$ran\.wizard\)/);
  /* a tab after an unquoted name, given to CreateProcess as it is */
  assert.match(ps, /\$tabbed = \[Raw\]::Run\(\$Setup, "setup\.exe`t\/S", 60000\)\n\s*Expect 'quoted\.tab_after_name_refused' \(\$tabbed -eq 14\)/);
  assert.match(ps, /Expect 'quoted\.nothing_ran' \(\[FileTimes\]::Changed\(\$installedExe\) -eq \$oldChanged -and \(New-Temps \$temps\)\.Count -eq 0/);
  /* a dialog of the setup's process tree with its wizard button enabled for 5 s is a page waiting for a click: stopped by PID and said */
  assert.match(ps, /if \(\$next -ne \[IntPtr\]::Zero -and \[Dialogs\]::Enabled\(\$next\)\)/);
  assert.match(ps, /elseif \(\$waiting\.Elapsed\.TotalSeconds -gt 5\) \{ \$wizard = \$dialog; Stop-Tree \$script:setupProc\.Id; break \}/);
  assert.match(ps, /foreach \(\$id in \(Tree \$procs \$root\)\) \{ Stop-Process -Id \$id -Force/);
  /* in its own try, between by hand and the fallback, and it leaves nothing installed */
  const quoted = ps.indexOf("$code = Run-Waited $OldSetup '/S' 'the old install, for the quoted lines'");
  assert.ok(quoted > ps.indexOf("Expect 'by_hand.error'") && quoted < ps.indexOf("$code = Run-Waited $OldSetup '/S' 'the old install, again'"));
  assert.match(ps.slice(quoted), /^[\s\S]*?\} catch \{\n\s*Expect 'quoted\.error' \$false \(Error-Line \$_\)\n\s*\} finally \{[\s\S]*?Run-Waited \$uninstaller '\/S' 'the uninstall after the quoted lines'/);
});

test('installer-check.ps1: by hand and the fallback each say their own failure, and the run goes on', () => {
  const ps = body(read('installer-check.ps1'));
  const hand = ps.indexOf("$unBefore = @(Get-Process | ForEach-Object Id)");
  const fallback = ps.indexOf("$code = Run-Waited $OldSetup '/S' 'the old install, again'");
  const quiet = ps.indexOf("$beforeUninstall = Snapshot $userData");
  assert.ok(hand > 0 && hand < fallback && fallback < quiet);
  const handPart = ps.slice(hand, fallback), fallbackPart = ps.slice(fallback, quiet);
  assert.match(ps.slice(0, hand), /\n\s*try \{\s*$/);
  assert.match(ps.slice(0, fallback), /\n\s*try \{\n\s*\$installed = \$true\s*$/);
  assert.match(handPart, /^[\s\S]*\} catch \{\n\s*Expect 'by_hand\.error' \$false \(Error-Line \$_\)\n\s*\} finally \{/);
  /* left installed, it's uninstalled so the fallback starts where it would have */
  assert.match(handPart, /if \(Test-Path -LiteralPath \$uninstaller\) \{ \[void\]\(Run-Waited \$uninstaller '\/S'/);
  assert.match(fallbackPart, /^[\s\S]*\} catch \{\n\s*Expect 'fallback\.error' \$false \(Error-Line \$_\)/);
});

test('installer-check.ps1: without WebView2, over the last release, the setup runs the NSIS setup passively and keeps the buddies', () => {
  const ps = body(read('installer-check.ps1'));
  const old = ps.indexOf("Run-Waited $OldSetup '/S' 'the old install, again'");
  const run = ps.indexOf("$ran = Run-Watched '' 'the setup without WebView2' 180 @{ WEBVIEW2_BROWSER_EXECUTABLE_FOLDER = $noWebView }");
  assert.ok(old > ps.indexOf("Expect 'by_hand.data_kept'") && old < run, `${old} ${run}`);
  assert.ok(run < ps.indexOf("Run-Line (Get-ItemProperty -LiteralPath $arpKey).QuietUninstallString"), 'before the quiet uninstall');
  assert.match(ps, /foreach \(\$k in \$envs\.Keys\) \{ \$psi\.EnvironmentVariables\[\$k\] = \$envs\[\$k\] \}/);
  assert.match(ps, /Expect 'fallback\.no_webview' \(\$ran\.webviews -eq 0 -and \$ran\.windows -gt 0\)/);
  /* an uninstaller's page left open stops the run, said as such */
  assert.match(ps, /elseif \(\$since\.Elapsed\.TotalSeconds -gt 20\) \{ throw "\$what left an uninstaller's window open for 20 s/);
  assert.match(ps, /Expect 'fallback\.buddies_kept' \(\(Buddies \(Snapshot \$userData\)\) -eq \(Buddies \$beforeFallback\) -and \(Buddies \$beforeFallback\)\)/);
  /* the same version or not: the NSIS setup never runs an uninstaller, so Start with Windows stays */
  assert.match(ps, /Expect 'fallback\.no_uninstaller' \(-not \$ran\.uninstaller\)/);
  assert.match(ps, /Expect 'fallback\.run_value_kept' \(\(Run-Value\) -eq \$runValue\)/);
  assert.ok(!/Note "fallback, the same version/.test(ps), 'a PASS, not a note');
});

test('installer-check.ps1: the exe is named only by -Exe, so no log line carries its name', () => {
  const ps = read('installer-check.ps1');
  assert.ok(!/desktop-buddies\.exe/i.test(code(ps)), 'no exe name in the code');
  assert.match(body(ps), /\$exeName = Split-Path -Leaf \$Exe/);
});

test("shell.yml: the installer job builds as the release does, on the build job's exe and app folder, then runs the check", () => {
  const yml = fs.readFileSync(new URL('../../../.github/workflows/shell.yml', import.meta.url), 'utf8');
  const release = fs.readFileSync(new URL('../../../.github/workflows/release.yml', import.meta.url), 'utf8');
  /* a job of its own, after the build, with its own time */
  const jobAt = yml.indexOf('\n  installer:\n');
  assert.ok(jobAt > yml.indexOf('\n  windows:\n'), 'the installer job, after the build job');
  const job = yml.slice(jobAt);
  assert.match(job, /^\n  installer:\n    needs: windows\n    if: \$\{\{ !cancelled\(\) \}\}\n    runs-on: windows-latest\n    timeout-minutes: \d+\n/);
  const build = yml.slice(yml.indexOf('\n  windows:\n'), jobAt);
  for (const moved of ['- name: Installer', '- name: winget validate']) assert.ok(!build.includes(moved), `${moved} isn't in the build job`);
  /* the build job hands over its exe, reused or not, and its app folder */
  const exeUp = build.slice(build.indexOf('name: desktop-buddies-windows') - 200, build.indexOf('name: desktop-buddies-windows'));
  assert.ok(!/if: env\.REUSE/.test(exeUp.slice(exeUp.lastIndexOf('- uses: actions/upload-artifact'))), 'the exe is uploaded on every run');
  assert.match(build, /- uses: actions\/upload-artifact@v4\n        with:\n          name: app-folder\n          path: apps\/desktop\/dist\/app\n/);
  assert.match(job, /- uses: actions\/download-artifact@v4\n        with:\n          name: desktop-buddies-windows\n          path: exe\n/);
  assert.match(job, /- uses: actions\/download-artifact@v4\n        with:\n          name: app-folder\n          path: apps\/desktop\/dist\/app\n/);
  /* tauri-cli pinned as the release pins it, cached by its version, and checked it's that version */
  const cli = (s: string) => s.match(/TAURI_CLI: ([\d.]+)/)?.[1];
  assert.ok(cli(job) && cli(job) === cli(release), 'the same tauri-cli as the release');
  assert.match(job, /- uses: actions\/cache@v4\n        with:\n          path: ~\/\.cargo\/bin\/cargo-tauri\.exe\n          key: tauri-cli-\$\{\{ runner\.os \}\}-\$\{\{ env\.TAURI_CLI \}\}\n/);
  assert.match(job, /if \(-not \(Test-Path ~\/\.cargo\/bin\/cargo-tauri\.exe\)\) \{ cargo install tauri-cli --version \$env:TAURI_CLI --locked; if \(\$LASTEXITCODE\) \{ throw /);
  assert.match(job, /if \(\$said -ne "tauri-cli \$env:TAURI_CLI"\) \{ throw /);
  const at = job.indexOf('- name: Installer');
  assert.ok(at > 0, 'the step');
  const step = job.slice(at, job.indexOf('\n\n', at));
  assert.match(step, /shell: pwsh/);
  /* the zip first, as the release packs it, then the installer from that zip */
  assert.match(step, /python -I apps\/desktop\/scripts\/preview\.py --release \$v --exe exe\/desktop-buddies\.exe --notices \S+ --out-dir installer\n/);
  assert.match(step, /python -I apps\/desktop\/scripts\/installer\.py --release \$v --zip installer\/desktop-buddies-\$v-windows-x64\.zip --out-dir installer\n/);
  /* no Rumi on CI: the setup window has Pip */
  assert.ok(!/--art/.test(step), 'no art');
  /* the old setup: the last release's own, by its pinned SHA-256, before the step that uses it */
  assert.match(job, /\n      OLD_VERSION: \d+\.\d+\.\d+\n      OLD_SETUP_SHA256: [0-9a-f]{64}\n/);
  assert.match(step, /\$old = \$env:OLD_VERSION\n/);
  const last = job.indexOf("- name: Last release's setup");
  assert.ok(last > 0 && last < at, 'downloaded first');
  const dl = job.slice(last, job.indexOf('\n\n', last));
  assert.match(dl, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(dl, /gh release download "v\$env:OLD_VERSION" --repo \$env:GITHUB_REPOSITORY --pattern \$name --dir installer-old\n\s*if \(\$LASTEXITCODE\) \{ throw /);
  assert.match(dl, /if \(\$sha -ne \$env:OLD_SETUP_SHA256\) \{ throw /);
  /* the setup window: its page from the build job, its tests on Windows */
  assert.match(build, /- uses: actions\/upload-artifact@v4\n        with:\n          name: setup-page\n          path: apps\/desktop\/dist\/setup\n/);
  assert.match(job, /- uses: actions\/download-artifact@v4\n        with:\n          name: setup-page\n          path: apps\/desktop\/dist\/setup\n/);
  assert.match(job, /run: cargo test --locked --manifest-path apps\/desktop\/setup\/Cargo\.toml\n/);
  assert.match(step, /apps\/desktop\/shell-check\/installer-check\.ps1 -Setup installer\/desktop-buddies-\$v-setup-x64\.exe -OldSetup installer-old\/desktop-buddies-\$old-setup-x64\.exe -OldVersion \$old -Exe exe\/desktop-buddies\.exe -App apps\/desktop\/dist\/app -Version \$v -Art pip -Out results/);
  for (const line of step.split('\n').filter(l => /^\s*python /.test(l))) {
    const next = step.split('\n')[step.split('\n').indexOf(line) + 1] ?? '';
    assert.match(next, /^\s*if \(\$LASTEXITCODE\) \{ throw /, `a failed ${line.trim()} stops the step`);
  }
  /* winget validate: on manifests for the installer just built, failing on any error */
  const at2 = job.indexOf('- name: winget validate');
  assert.ok(at2 > at, 'after the installer step');
  const wv = job.slice(at2, job.indexOf('\n\n', at2) < 0 ? job.length : job.indexOf('\n\n', at2));
  assert.match(wv, /if: success\(\) \|\| failure\(\)/);
  assert.match(wv, /packaging\/winget\/manifest\.py --version \$v --sha256 \(Get-FileHash \$setup -Algorithm SHA256\)\.Hash --out winget-manifests/);
  assert.match(wv, /winget validate --manifest winget-manifests/);
  assert.match(wv, /if \(\$LASTEXITCODE -and \$said -notmatch 'validation succeeded'\) \{ throw/);
  assert.match(wv, /::warning::winget isn't on this runner/);
  assert.match(job, /name: installer-results\n          path: results\n/);
});

test("release.yml: the finished setup's --check must show Rumi, so a release can't ship Pip", () => {
  const release = fs.readFileSync(new URL('../../../.github/workflows/release.yml', import.meta.url), 'utf8');
  const at = release.indexOf('- name: Setup check');
  assert.ok(at > release.indexOf('- name: Installer'), 'after the setup is built');
  const step = release.slice(at, release.indexOf('\n\n', at));
  assert.match(step, /shell: pwsh\n/);
  assert.match(step, /run: apps\/desktop\/shell-check\/installer-check\.ps1 -CheckOnly -Setup "out\/desktop-buddies-\$env:VERSION-setup-x64\.exe" -Art rumi -Out setup-check$/);
  assert.ok(at < release.indexOf('          name: release\n'), 'before the release is uploaded');
});

test("release.yml: the setup takes Rumi from rumi.json's URL, over https, and installer.py checks her bytes", () => {
  const release = fs.readFileSync(new URL('../../../.github/workflows/release.yml', import.meta.url), 'utf8');
  const at = release.indexOf('- name: Installer');
  const step = release.slice(at, release.indexOf('\n\n', at));
  assert.match(step, /PILLOW: 13\.0\.0\n/);
  assert.match(step, /"\$tmp\/setup-py\/Scripts\/python" -m pip install --quiet "pillow==\$PILLOW"\n/);
  assert.match(step, /url=\$\(python -I -c "import json; print\(json\.load\(open\('apps\/desktop\/setup\/rumi\.json'\)\)\['url'\]\)"\)\n/);
  assert.match(step, /curl -fsSL --proto '=https' --tlsv1\.2 --max-filesize \d+ -o "\$tmp\/rumi\/Rumi\.buddy" "\$url"\n/);
  /* installer.py with that Python, so setup-art.py has its Pillow, and the pin check is installer.py's */
  assert.match(step, /"\$tmp\/setup-py\/Scripts\/python" -I apps\/desktop\/scripts\/installer\.py --release "\$VERSION" [^\n]* --art "\$tmp\/rumi\/Rumi\.buddy"\n/);
});

test('smoke.ps1: five first saves are waited for long enough, and every stall the probe lists is judged from the log', () => {
  const ps = body(read('smoke.ps1')), probe = fs.readFileSync(new URL('maker-probe.ts', DIR), 'utf8');
  assert.match(ps, /Expect 'maker\.shaped_firsts' \(Wait-For 'her first saves' \{ Probed '\(PASS\|FAIL\) shaped_firsts' \} (\d+)\)/);
  const waited = Number(/Probed '\(PASS\|FAIL\) shaped_firsts' \} (\d+)\)/.exec(ps)![1]);
  assert.ok(waited >= 5 * 150, 'five first saves each waited for up to 150 s fit');
  const run = Number(/\$k = Start-Maker (\d+)\n(?:.*\n){0,3}.*second\.hub_up/.exec(ps)![1]);
  assert.ok(run >= waited + 300, `the second run's ${run} s outlasts that wait and the rest`);
  assert.match(ps, /'shaped_back', 'shaped_firsts', 'largest'/, 'and it has to have run');
  /* The judge runs once the Maker runs are over, over their whole log, and each line it prints is a result. */
  const judge = ps.indexOf("try { $judged = @(& node (Join-Path $PSScriptRoot 'save-judge.mjs') $mlog); $judgeExit = $LASTEXITCODE } catch {");
  assert.ok(judge > ps.indexOf("End-Run $k 'third'"), 'after the last Maker run');
  assert.ok(judge > 0, 'a missing node is caught, not the end of the run');
  assert.match(ps, /Expect 'maker\.stall_judge' \(\$judgeExit -eq 0 -and \$judged\.Count -gt 0\)/);
  assert.match(ps, /foreach \(\$line in \$judged\) \{\n\s*if \("\$line" -match '\^\(PASS\|FAIL\) \(\\S\+\) \?\(\.\*\)\$'\) \{ Expect \$Matches\[2\] \(\$Matches\[1\] -eq 'PASS'\) \$Matches\[3\] \}/);
  assert.ok(fs.existsSync(new URL('save-judge.mjs', DIR)), 'the judge is beside it');
  /* The probe lists stalls and fails only what never landed; the judge says what a stall was. */
  assert.match(probe, /check\('shaped_firsts', firsts\.every\(f => f\.ok\), \{ firstSaveMs: ms, median, stalls: stalled\.map\(i => \(\{ id: firsts\[i\]!\.id, kind: 'first', ms: firsts\[i\]!\.ms \}\)\)/);
  assert.match(probe, /const judged = stalls\(times\)\.stalled\.map\(i => \(\{ id: p\.character!, kind: kinds\[i\]!, ms: times\[i\]! \}\)\)/, 'her own saves are listed too');
  assert.match(probe, /check\('shaped', ok, \{ \.\.\.shape, stalls: judged,/);
  assert.match(probe, /until\(`first save \$\{i\}`, \(\) => client\.state\?\.buddies\.some\(b => b\.id === c\), 3000\)/, 'timed until the hub has her, past the Maker\'s own wait');
});
