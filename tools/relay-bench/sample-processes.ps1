param(
  [Parameter(Mandatory=$true)][string]$ProcessIds,
  [int]$IntervalMs = 200
)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class RelayBenchCounters {
    [StructLayout(LayoutKind.Sequential)] public struct IoCounters {
        public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
    }
    [StructLayout(LayoutKind.Sequential)] public struct MemoryCounters {
        public uint Size, PageFaultCount;
        public UIntPtr PeakWorkingSetSize, WorkingSetSize, QuotaPeakPagedPoolUsage, QuotaPagedPoolUsage;
        public UIntPtr QuotaPeakNonPagedPoolUsage, QuotaNonPagedPoolUsage, PagefileUsage, PeakPagefileUsage, PrivateUsage;
    }
    [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint access, bool inherit, int id);
    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetProcessIoCounters(IntPtr handle, out IoCounters counters);
    [DllImport("psapi.dll", SetLastError=true)] public static extern bool GetProcessMemoryInfo(IntPtr handle, ref MemoryCounters counters, uint size);
}
'@
$benchIds = $ProcessIds.Split(',') | ForEach-Object { [int]$_ }
$benchHandles = @{}
foreach ($benchId in $benchIds) {
  $benchHandles[$benchId] = [RelayBenchCounters]::OpenProcess(0x410, $false, $benchId)
}
$benchClock = [Diagnostics.Stopwatch]::StartNew()
$benchDiskSampler = 0
$benchDiskAvailable = $true
try {
  while ($true) {
    foreach ($benchId in $benchIds) {
      try {
        $benchProcess = [Diagnostics.Process]::GetProcessById($benchId)
        $benchProcess.Refresh()
        $benchIo = New-Object RelayBenchCounters+IoCounters
        $benchMemory = New-Object RelayBenchCounters+MemoryCounters
        $benchMemory.Size = [Runtime.InteropServices.Marshal]::SizeOf($benchMemory)
        $benchIoValid = [RelayBenchCounters]::GetProcessIoCounters($benchHandles[$benchId], [ref]$benchIo)
        $benchMemoryValid = [RelayBenchCounters]::GetProcessMemoryInfo($benchHandles[$benchId], [ref]$benchMemory, $benchMemory.Size)
        [ordered]@{
          timestampMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
          samplerElapsedMs = $benchClock.Elapsed.TotalMilliseconds
          pid = $benchId
          cpuSeconds = $benchProcess.TotalProcessorTime.TotalSeconds
          workingSetBytes = $benchProcess.WorkingSet64
          privateBytes = $benchProcess.PrivateMemorySize64
          peakWorkingSetBytes = $benchProcess.PeakWorkingSet64
          pageFaultCount = $(if ($benchMemoryValid) { $benchMemory.PageFaultCount } else { $null })
          readBytes = $(if ($benchIoValid) { $benchIo.ReadBytes } else { $null })
          writeBytes = $(if ($benchIoValid) { $benchIo.WriteBytes } else { $null })
          otherBytes = $(if ($benchIoValid) { $benchIo.OtherBytes } else { $null })
          readOperations = $(if ($benchIoValid) { $benchIo.ReadOperations } else { $null })
          writeOperations = $(if ($benchIoValid) { $benchIo.WriteOperations } else { $null })
          threadCount = $benchProcess.Threads.Count
          handleCount = $benchProcess.HandleCount
          ioValid = $benchIoValid
          memoryValid = $benchMemoryValid
        } | ConvertTo-Json -Compress
      } catch {
        [ordered]@{ timestampMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); pid = $benchId; error = $_.Exception.Message } | ConvertTo-Json -Compress
      }
    }
    $benchDiskSampler++
    if ($benchDiskAvailable -and $benchDiskSampler % [Math]::Max(1, [int](1000 / $IntervalMs)) -eq 0) {
      try {
        $benchDisk = Get-CimInstance -ClassName Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'"
        [ordered]@{ kind = 'physical-disk'; timestampMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); readBytesPerSec = $benchDisk.DiskReadBytesPersec; writeBytesPerSec = $benchDisk.DiskWriteBytesPersec; readsPerSec = $benchDisk.DiskReadsPersec; writesPerSec = $benchDisk.DiskWritesPersec; queueLength = $benchDisk.CurrentDiskQueueLength } | ConvertTo-Json -Compress
      } catch {
        $benchDiskAvailable = $false
        [ordered]@{ kind = 'physical-disk'; timestampMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); error = $_.Exception.Message } | ConvertTo-Json -Compress
      }
    }
    Start-Sleep -Milliseconds $IntervalMs
  }
} finally {
  foreach ($benchHandle in $benchHandles.Values) { if ($benchHandle -ne [IntPtr]::Zero) { [void][RelayBenchCounters]::CloseHandle($benchHandle) } }
}
