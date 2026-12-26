# Moves and clicks the real Windows mouse. Reads "x y" lines, answers "ok" to each.
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class Mouse {
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point point);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
}
"@
[void][Mouse]::SetProcessDPIAware()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $x, $y = $line.Split(' ') | ForEach-Object { [int]$_ }
  $from = New-Object Mouse+Point
  [void][Mouse]::GetCursorPos([ref]$from)
  $watch = [Diagnostics.Stopwatch]::StartNew()
  do {
    $t = [Math]::Min(1, $watch.ElapsedMilliseconds / 650)
    $eased = $t * $t * (3 - 2 * $t)
    [void][Mouse]::SetCursorPos([int]($from.X + ($x - $from.X) * $eased), [int]($from.Y + ($y - $from.Y) * $eased))
    Start-Sleep -Milliseconds 10
  } while ($t -lt 1)
  Start-Sleep -Milliseconds 180
  [Mouse]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 70
  [Mouse]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
  [Console]::Out.WriteLine('ok')
}
