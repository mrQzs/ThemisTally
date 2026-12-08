param(
  [Parameter(Mandatory=$true)][string]$Runner,
  [Parameter(Mandatory=$true)][string]$Node,
  [Parameter(Mandatory=$true)][string]$ChildScript,
  [Parameter(Mandatory=$true)][string]$Cwd,
  [int]$DeadlineMs = 6000
)
# B-03 nested-Job containment host: launches worktree-runner.exe suspended inside an
# outer host Job, assigns and resumes it there, so the runner's own Job becomes nested.
# The child tree must be alive mid-run (positive control) and dead after the runner
# deadline fires, with the runner exiting on its own.
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class B03NestedHost {
  const uint CREATE_SUSPENDED=0x00000004, CREATE_NO_WINDOW=0x08000000, WAIT_OBJECT_0=0, WAIT_TIMEOUT=0x102;
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct STARTUPINFO { public int cb; public string lpReserved; public string lpDesktop; public string lpTitle; public int dwX; public int dwY; public int dwXSize; public int dwYSize; public int dwFillAttribute; public int dwFlags; public short wShowWindow; public short cbReserved2; public IntPtr lpReserved2; public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError; }
  [StructLayout(LayoutKind.Sequential)] public struct PROCESS_INFORMATION { public IntPtr hProcess; public IntPtr hThread; public uint dwProcessId; public uint dwThreadId; }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern IntPtr CreateJobObjectW(IntPtr a, string n);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern uint ResumeThread(IntPtr t);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetExitCodeProcess(IntPtr h, out uint c);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool TerminateProcess(IntPtr h, uint c);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr h);
  public const uint WaitObject0=WAIT_OBJECT_0, WaitTimeout=WAIT_TIMEOUT;
}
"@

function Alive([int]$ProcessId) {
  if ($ProcessId -le 0) { return $false }
  $p = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  return ($null -ne $p)
}
function ReadPid([string]$File) {
  if (-not (Test-Path -LiteralPath $File)) { return 0 }
  $t = Get-Content -LiteralPath $File -Raw
  $v = 0
  if ([int]::TryParse($t.Trim(), [ref]$v)) { return $v }
  return 0
}

$childPidFile = Join-Path $Cwd 'child.pid'
$grandPidFile = Join-Path $Cwd 'grandchild.pid'
$inner = '"' + $Node + '" "' + $ChildScript + '" "' + $Cwd + '"'
$escaped = $inner -replace '"','\"'
$runnerArgs = '--application "' + $Node + '" --cwd "' + $Cwd + '" --command-line "' + $escaped + '" --deadline-ms ' + $DeadlineMs + ' --job-active-process-limit 16 --job-memory-limit-bytes 536870912 --job-limits-basis q3-b03-nested'
$cmd = New-Object System.Text.StringBuilder ('"' + $Runner + '" ' + $runnerArgs)

$job = [B03NestedHost]::CreateJobObjectW([IntPtr]::Zero, $null)
if ($job -eq [IntPtr]::Zero) { Write-Output (ConvertTo-Json -Compress @{stage='create_job';error=[System.Runtime.InteropServices.Marshal]::GetLastWin32Error()}); exit 1 }
$si = New-Object 'B03NestedHost+STARTUPINFO'
$si.cb = [System.Runtime.InteropServices.Marshal]::SizeOf($si)
$pi = New-Object 'B03NestedHost+PROCESS_INFORMATION'
$created = [B03NestedHost]::CreateProcessW($Runner, $cmd, [IntPtr]::Zero, [IntPtr]::Zero, $false, [uint32](0x00000004 -bor 0x08000000), [IntPtr]::Zero, $Cwd, [ref]$si, [ref]$pi)
if (-not $created) {
  $e = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
  [B03NestedHost]::CloseHandle($job) | Out-Null
  Write-Output (ConvertTo-Json -Compress @{stage='create_runner';error=$e}); exit 1
}
$assigned = [B03NestedHost]::AssignProcessToJobObject($job, $pi.hProcess)
$assignError = if ($assigned) { 0 } else { [System.Runtime.InteropServices.Marshal]::GetLastWin32Error() }
$resumed = $false; $resumeError = 0
if ($assigned) {
  $r = [B03NestedHost]::ResumeThread($pi.hThread)
  $resumed = ($r -ne [uint32]::MaxValue)
  if (-not $resumed) { $resumeError = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error() }
}
$startedAt = Get-Date
# Positive control: both tree generations must be alive inside the nested Job before the deadline.
$deadlinePoll = $startedAt.AddMilliseconds($DeadlineMs - 1500)
$childPid = 0; $grandPid = 0
while ((Get-Date) -lt $deadlinePoll -and ($childPid -eq 0 -or $grandPid -eq 0)) {
  if ($childPid -eq 0) { $childPid = ReadPid $childPidFile }
  if ($grandPid -eq 0) { $grandPid = ReadPid $grandPidFile }
  if ($childPid -eq 0 -or $grandPid -eq 0) { Start-Sleep -Milliseconds 100 }
}
$controlChildAlive = Alive $childPid
$controlGrandAlive = Alive $grandPid
$wait = [B03NestedHost]::WaitForSingleObject($pi.hProcess, [uint32]($DeadlineMs + 15000))
$exit = [uint32]0
if ($wait -eq [B03NestedHost]::WaitTimeout) { [B03NestedHost]::TerminateProcess($pi.hProcess, 124) | Out-Null; $wait = [B03NestedHost]::WaitForSingleObject($pi.hProcess, 2000) }
[B03NestedHost]::GetExitCodeProcess($pi.hProcess, [ref]$exit) | Out-Null
$elapsedMs = [int]((Get-Date) - $startedAt).TotalMilliseconds
Start-Sleep -Milliseconds 750
$childDead = -not (Alive $childPid)
$grandDead = -not (Alive $grandPid)
[B03NestedHost]::CloseHandle($pi.hThread) | Out-Null
[B03NestedHost]::CloseHandle($pi.hProcess) | Out-Null
[B03NestedHost]::CloseHandle($job) | Out-Null
$result = [ordered]@{
  stage = 'complete'
  runner_pid = $pi.dwProcessId
  assigned = [bool]$assigned
  assign_error = $assignError
  resumed = [bool]$resumed
  resume_error = $resumeError
  control_child_alive = [bool]$controlChildAlive
  control_grandchild_alive = [bool]$controlGrandAlive
  wait_result = $wait
  exit_code = $exit
  elapsed_ms = $elapsedMs
  child_pid = $childPid
  grandchild_pid = $grandPid
  child_dead_after_deadline = [bool]$childDead
  grandchild_dead_after_deadline = [bool]$grandDead
}
$result.verdict = if ($assigned -and $resumed -and $controlChildAlive -and $controlGrandAlive -and $wait -eq 0 -and $childDead -and $grandDead) { 'PASS' } else { 'FAIL' }
Write-Output (ConvertTo-Json -Compress $result)
if ($result.verdict -eq 'PASS') { exit 0 } else { exit 1 }