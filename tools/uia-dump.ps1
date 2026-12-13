# Dumps the UI Automation tree of a running process's windows (read-only observation).
param([int]$ProcessId, [int]$MaxDepth = 12, [string]$Out)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $ProcessId)
$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
$walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
$sb = New-Object System.Text.StringBuilder
function Walk($el, $depth) {
  if ($depth -gt $MaxDepth) { return }
  try {
    $c = $el.Current
    $type = $c.ControlType.ProgrammaticName -replace 'ControlType\.', ''
    $name = $c.Name; if ($name.Length -gt 120) { $name = $name.Substring(0,120) + '...' }
    $line = ('  ' * $depth) + "[$type] '$name'"
    if ($c.AutomationId) { $line += " id=$($c.AutomationId)" }
    if (-not $c.IsEnabled) { $line += ' (disabled)' }
    [void]$sb.AppendLine($line)
  } catch { return }
  $child = $walker.GetFirstChild($el)
  while ($child -ne $null) { Walk $child ($depth + 1); $child = $walker.GetNextSibling($child) }
}
foreach ($w in $wins) { Walk $w 0 }
[System.IO.File]::WriteAllText($Out, $sb.ToString())
"windows: $($wins.Count); lines: $(($sb.ToString() -split "`n").Count)"

