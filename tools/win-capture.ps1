# Lists top-level windows of a process and captures each visible one to PNG (read-only observation).
param([int]$ProcessId, [string]$OutDir)
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public class W {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public static List<IntPtr> ForPid(uint pid) {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid) list.Add(h); return true; }, IntPtr.Zero);
    return list;
  }
}
"@
New-Item -ItemType Directory -Force $OutDir | Out-Null
$i = 0
foreach ($h in [W]::ForPid($ProcessId)) {
  $t = New-Object System.Text.StringBuilder 256; [void][W]::GetWindowText($h, $t, 256)
  $c = New-Object System.Text.StringBuilder 256; [void][W]::GetClassName($h, $c, 256)
  $r = New-Object W+RECT; [void][W]::GetWindowRect($h, [ref]$r)
  $vis = [W]::IsWindowVisible($h); $min = [W]::IsIconic($h)
  "{0} vis={1} min={2} class={3} title='{4}' rect={5},{6},{7},{8}" -f $h, $vis, $min, $c, $t, $r.L, $r.T, $r.R, $r.B
  $w = $r.R - $r.L; $hh = $r.B - $r.T
  if ($vis -and -not $min -and $w -gt 50 -and $hh -gt 50) {
    $bmp = New-Object System.Drawing.Bitmap $w, $hh
    $g = [System.Drawing.Graphics]::FromImage($bmp); $hdc = $g.GetHdc()
    [void][W]::PrintWindow($h, $hdc, 2); $g.ReleaseHdc($hdc); $g.Dispose()
    $p = Join-Path $OutDir ("win{0}.png" -f $i); $bmp.Save($p, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
    "  -> $p"; $i++
  }
}
