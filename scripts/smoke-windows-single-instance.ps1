# Run on a clean Windows test machine with a packaged Nalu executable.
param(
    [Parameter(Mandatory = $true)]
    [string]$ExePath
)
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path $ExePath).Path
$name = [IO.Path]::GetFileNameWithoutExtension($exe)
if (Get-Process -Name $name -ErrorAction SilentlyContinue) {
    throw 'Close existing Nalu instances before running this test.'
}

Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class NaluSmokeWindow {
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int maxCount);

    // Process.MainWindowHandle can return the single-instance plugin's
    // transparent IPC window: it is WS_VISIBLE despite being a tool window.
    // Explicitly resolve Nalu's user-facing window by title and owning PID.
    public static IntPtr FindMainWindow(int processId) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((hwnd, _) => {
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            if (pid != (uint)processId || !IsWindowVisible(hwnd)) return true;
            var title = new StringBuilder(256);
            GetWindowText(hwnd, title, title.Capacity);
            if (title.ToString() != "Nalu") return true;
            found = hwnd;
            return false;
        }, IntPtr.Zero);
        return found;
    }
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
}
'@

$started = [System.Collections.Generic.List[System.Diagnostics.Process]]::new()

function Start-Nalu {
    $p = Start-Process -FilePath $exe -PassThru
    $started.Add($p)
    return $p
}

function Wait-Until([scriptblock]$Condition, [string]$Failure, [int]$Timeout = 60) {
    $deadline = [DateTime]::UtcNow.AddSeconds($Timeout)
    do {
        if (& $Condition) { return }
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::UtcNow -lt $deadline)
    throw $Failure
}

function Assert-Reopen($primary, [IntPtr]$hwnd) {
    $secondary = Start-Nalu
    if (-not $secondary.WaitForExit(30000) -or $secondary.ExitCode -ne 0) {
        throw 'The second Nalu process did not exit successfully.'
    }
    try {
        Wait-Until {
            -not $primary.HasExited -and
            [NaluSmokeWindow]::IsWindowVisible($hwnd) -and
            -not [NaluSmokeWindow]::IsIconic($hwnd)
        } "The original Nalu window was not restored (PID=$($primary.Id), HWND=$hwnd)."
    } catch {
        Write-Host "Primary exited=$($primary.HasExited), visible=$([NaluSmokeWindow]::IsWindowVisible($hwnd)), minimized=$([NaluSmokeWindow]::IsIconic($hwnd))"
        throw
    }
    if (@(Get-Process -Name $name).Count -ne 1) {
        throw 'Expected exactly one Nalu process after reopening.'
    }
}

$oldLogDir = $env:NALU_SMOKE_LOG_DIR
$logDir = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))
$env:NALU_SMOKE_LOG_DIR = $logDir.FullName
try {
    # Concurrent cold launch must leave exactly one process.
    $first = Start-Nalu
    $second = Start-Nalu
    Wait-Until {
        $first.Refresh()
        $second.Refresh()
        $first.HasExited -xor $second.HasExited
    } 'Concurrent launches did not converge to a single instance.'
    $primary = if ($first.HasExited) { $second } else { $first }
    $exited = if ($first.HasExited) { $first } else { $second }
    if ($exited.ExitCode -ne 0) { throw 'The duplicate launch exited with an error.' }
    Wait-Until {
        $primary.Refresh()
        -not $primary.HasExited -and [NaluSmokeWindow]::FindMainWindow($primary.Id) -ne [IntPtr]::Zero
    } 'The original instance did not create a main window.'
    $hwnd = [NaluSmokeWindow]::FindMainWindow($primary.Id)
    if ($hwnd -eq [IntPtr]::Zero) { throw "Could not identify Nalu main window." }
    Write-Host "Resolved user-facing Nalu window: PID=$($primary.Id), HWND=$hwnd"
    Assert-Reopen $primary $hwnd
    Write-Host 'PASS: concurrent launch and normal reopen'

    # WM_SYSCOMMAND / SC_MINIMIZE follows the native minimize-button path,
    # including Tao's window-state tracking.
    if (-not [NaluSmokeWindow]::PostMessage($hwnd, 0x0112, [IntPtr]0xF020, [IntPtr]::Zero)) {
        throw 'Could not request minimization.'
    }
    Wait-Until { [NaluSmokeWindow]::IsIconic($hwnd) } 'Could not minimize the test window.'
    Assert-Reopen $primary $hwnd
    Write-Host 'PASS: minimized window restored'

    # An early reopen may have been queued while WebView2 was starting.
    # Also exercise the steady-state path without relying on a fixed sleep.
    $primaryLog = Join-Path $logDir.FullName "$($primary.Id).log"
    Wait-Until {
        (Test-Path $primaryLog) -and
        (Select-String -Quiet -Path $primaryLog -SimpleMatch '[single_instance] main webview ready')
    } 'The main webview never reported readiness.'
    if (-not [NaluSmokeWindow]::PostMessage($hwnd, 0x0112, [IntPtr]0xF020, [IntPtr]::Zero)) {
        throw 'Could not minimize the ready window.'
    }
    Wait-Until { [NaluSmokeWindow]::IsIconic($hwnd) } 'Ready window did not minimize.'
    Assert-Reopen $primary $hwnd
    Write-Host 'PASS: minimized window restored after WebView2 initialization'

    # WM_CLOSE exercises Nalu's normal close-to-tray handler.
    if (-not [NaluSmokeWindow]::PostMessage($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) {
        throw 'Could not request the window to close.'
    }
    Wait-Until {
        -not $primary.HasExited -and -not [NaluSmokeWindow]::IsWindowVisible($hwnd)
    } 'Closing the window did not hide it to the tray.'
    Assert-Reopen $primary $hwnd
    Write-Host 'PASS: hidden tray window restored'
} finally {
    foreach ($p in $started) {
        if (-not $p.HasExited) {
            $p.Kill()
            $p.WaitForExit()
        }
        $log = Join-Path $logDir.FullName "$($p.Id).log"
        if (Test-Path $log) {
            Select-String -Path $log -Pattern 'single_instance|show_main_window|MainWindow.*close intercepted' |
                ForEach-Object { Write-Host "PID=$($p.Id) $($_.Line)" }
        }
        $p.Dispose()
    }
    $env:NALU_SMOKE_LOG_DIR = $oldLogDir
    Remove-Item $logDir.FullName -Recurse -Force
}
