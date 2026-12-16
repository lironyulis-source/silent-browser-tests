<#
 Read-only per-process audio-session peak meter (Windows Core Audio, IAudioMeterInformation).
 It never plays, opens or changes any audio stream: it only enumerates the audio sessions of the active render devices and reads their peak.

 Output: one JSON object per line on stdout.
   {"event":"ready"}                                                   after the C# helper compiled
   {"event":"hit","pid":N,"name":"...","peak":0.74,"tMs":N}            first time a watched process shows a new maximum above 0
   {"event":"summary","devices":N,"samples":N,"sessions":[{"pid","name","maxPeak","samples"}]}   at the end

 Which processes are watched (a session of any other process is ignored):
   -Pids 12,34   these pids
   -RootPid 56   this pid and all its descendants (re-read every second)
   -All          every session on the machine (diagnostics only)
 The run ends after -DurationMs (0 = no limit), or when the file -StopFile appears, or when the process -WatchPid is gone.
#>
param(
  [int[]]$Pids = @(),
  [int]$RootPid = 0,
  [switch]$All,
  [int]$IntervalMs = 50,
  [int]$DurationMs = 0,
  [string]$StopFile = '',
  [int]$WatchPid = 0
)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace SilentMeter {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom { }

  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
  }

  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection {
    [PreserveSig] int GetCount(out uint count);
    [PreserveSig] int Item(uint index, out IMMDevice device);
  }

  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
  }

  [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 {
    [PreserveSig] int GetAudioSessionControl(IntPtr groupId, int flags, out IntPtr control);
    [PreserveSig] int GetSimpleAudioVolume(IntPtr groupId, int flags, out IntPtr volume);
    [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator enumerator);
  }

  [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object session);
  }

  // The base interface (IAudioSessionControl) methods are repeated first: COM vtables are flat.
  [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    [PreserveSig] int GetState(out int state);
    [PreserveSig] int GetDisplayName(out IntPtr name);
    [PreserveSig] int SetDisplayName(IntPtr name, IntPtr context);
    [PreserveSig] int GetIconPath(out IntPtr path);
    [PreserveSig] int SetIconPath(IntPtr path, IntPtr context);
    [PreserveSig] int GetGroupingParam(out Guid param);
    [PreserveSig] int SetGroupingParam(ref Guid param, IntPtr context);
    [PreserveSig] int RegisterAudioSessionNotification(IntPtr events);
    [PreserveSig] int UnregisterAudioSessionNotification(IntPtr events);
    [PreserveSig] int GetSessionIdentifier(out IntPtr id);
    [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr id);
    [PreserveSig] int GetProcessId(out uint pid);
    [PreserveSig] int IsSystemSoundsSession();
    [PreserveSig] int SetDuckingPreference(int optOut);
  }

  [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioMeterInformation {
    [PreserveSig] int GetPeakValue(out float peak);
  }

  public class Reading { public int Pid; public float Peak; }

  public static class Meter {
    static readonly Guid IID_Manager2 = new Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");
    public static int DeviceCount;

    // Peak of every session on every ACTIVE render endpoint (dataFlow 0 = render, state mask 1 = active). Read-only.
    public static List<Reading> Sample() {
      List<Reading> list = new List<Reading>();
      IMMDeviceEnumerator en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
      IMMDeviceCollection devs;
      if (en.EnumAudioEndpoints(0, 1, out devs) != 0) { Marshal.ReleaseComObject(en); return list; }
      uint n; devs.GetCount(out n);
      if (n > (uint)DeviceCount) DeviceCount = (int)n;
      for (uint i = 0; i < n; i++) {
        IMMDevice dev; if (devs.Item(i, out dev) != 0) continue;
        Guid iid = IID_Manager2; object mgrObj;
        if (dev.Activate(ref iid, 23, IntPtr.Zero, out mgrObj) == 0) {
          IAudioSessionManager2 mgr = (IAudioSessionManager2)mgrObj;
          IAudioSessionEnumerator se;
          if (mgr.GetSessionEnumerator(out se) == 0) {
            int cnt; se.GetCount(out cnt);
            for (int k = 0; k < cnt; k++) {
              object s;
              if (se.GetSession(k, out s) != 0) continue;
              uint pid; float peak;
              IAudioSessionControl2 c2 = s as IAudioSessionControl2;
              IAudioMeterInformation mi = s as IAudioMeterInformation;
              if (c2 != null && mi != null && c2.GetProcessId(out pid) == 0 && mi.GetPeakValue(out peak) == 0) {
                Reading r = new Reading(); r.Pid = (int)pid; r.Peak = peak; list.Add(r);
              }
              Marshal.ReleaseComObject(s);
            }
            Marshal.ReleaseComObject(se);
          }
          Marshal.ReleaseComObject(mgr);
        }
        Marshal.ReleaseComObject(dev);
      }
      Marshal.ReleaseComObject(devs);
      Marshal.ReleaseComObject(en);
      return list;
    }
  }
}
'@

function Write-Json($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 5)); [Console]::Out.Flush() }

# pid -> name, and the descendants of $RootPid (including itself)
$names = @{}
function Update-Tree {
  $all = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name)
  $kids = @{}
  foreach ($p in $all) {
    $names[[int]$p.ProcessId] = $p.Name
    $k = [int]$p.ParentProcessId
    if (-not $kids.ContainsKey($k)) { $kids[$k] = New-Object System.Collections.Generic.List[int] }
    $kids[$k].Add([int]$p.ProcessId)
  }
  $set = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($p in $Pids) { [void]$set.Add($p) }
  if ($RootPid -gt 0) {
    $queue = New-Object System.Collections.Generic.Queue[int]
    $queue.Enqueue($RootPid); [void]$set.Add($RootPid)
    while ($queue.Count -gt 0) {
      $cur = $queue.Dequeue()
      if ($kids.ContainsKey($cur)) { foreach ($c in $kids[$cur]) { if ($set.Add($c)) { $queue.Enqueue($c) } } }
    }
  }
  return ,$set
}

if (-not $All -and $RootPid -le 0 -and $Pids.Count -eq 0) { throw 'give -Pids, -RootPid or -All' }

$watch = Update-Tree
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$lastTree = 0L
$samples = 0
$agg = @{}   # pid -> @{ name; max; n }
Write-Json ([ordered]@{ event = 'ready' })

while ($true) {
  $now = $sw.ElapsedMilliseconds
  if ($DurationMs -gt 0 -and $now -ge $DurationMs) { break }
  if ($StopFile -ne '' -and (Test-Path -LiteralPath $StopFile)) { break }
  if ($now - $lastTree -ge 1000) {
    $lastTree = $now
    $watch = Update-Tree
    if ($WatchPid -gt 0 -and -not (Get-Process -Id $WatchPid -ErrorAction SilentlyContinue)) { break }
  }
  foreach ($r in [SilentMeter.Meter]::Sample()) {
    $procId = [int]$r.Pid
    if (-not $All -and -not $watch.Contains($procId)) { continue }
    if (-not $agg.ContainsKey($procId)) {
      $nm = if ($names.ContainsKey($procId)) { $names[$procId] } else { '' }
      $agg[$procId] = @{ name = $nm; max = [double]0; n = 0 }
    }
    $a = $agg[$procId]
    $a.n++
    if ($r.Peak -gt $a.max) {
      $a.max = [double]$r.Peak
      Write-Json ([ordered]@{ event = 'hit'; pid = $procId; name = $a.name; peak = [math]::Round($a.max, 4); tMs = $now })
    }
  }
  $samples++
  Start-Sleep -Milliseconds $IntervalMs
}

$sessions = @(foreach ($k in $agg.Keys) { [ordered]@{ pid = $k; name = $agg[$k].name; maxPeak = [math]::Round($agg[$k].max, 4); samples = $agg[$k].n } })
Write-Json ([ordered]@{ event = 'summary'; devices = [SilentMeter.Meter]::DeviceCount; samples = $samples; sessions = $sessions })
