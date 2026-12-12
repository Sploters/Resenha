# Mede uma árvore de processos (a raiz e todos os filhos) por N segundos: CPU (% do PC todo, como o Gerenciador de
# Tarefas), memória privada no fim (MB) e GPU (soma dos motores, média) por processo. Só lê contadores; não muda nada.
param([int]$Root, [int]$Secs = 60)
$cores = [Environment]::ProcessorCount
function Tree($root) {
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CommandLine
  $ids = New-Object System.Collections.Generic.List[int]; $ids.Add($root)
  $i = 0; while ($i -lt $ids.Count) { foreach ($p in $all) { if ($p.ParentProcessId -eq $ids[$i] -and -not $ids.Contains([int]$p.ProcessId)) { $ids.Add([int]$p.ProcessId) } }; $i++ }
  $all | Where-Object { $ids.Contains([int]$_.ProcessId) }
}
$procs = Tree $Root
$t0 = @{}; foreach ($p in $procs) { $g = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue; if ($g) { $t0[[int]$p.ProcessId] = $g.TotalProcessorTime.TotalSeconds } }
$sw = [Diagnostics.Stopwatch]::StartNew()  # a CPU divide pelo tempo real (ler os contadores da GPU atrasa cada amostra)
$n = [math]::Max(1, [int]($Secs / 2))
$gpu = @{}
$samples = Get-Counter '\GPU Engine(*)\Utilization Percentage' -SampleInterval 2 -MaxSamples $n -ErrorAction SilentlyContinue
foreach ($s in $samples) { foreach ($c in $s.CounterSamples) { if ($c.InstanceName -match 'pid_(\d+)_') { $id = [int]$matches[1]; if ($t0.ContainsKey($id)) { $gpu[$id] = $gpu[$id] + $c.CookedValue } } } }
$el = $sw.Elapsed.TotalSeconds
$rows = foreach ($p in $procs) {
  $g = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue; if (-not $g -or -not $t0.ContainsKey([int]$p.ProcessId)) { continue }
  $cl = [string]$p.CommandLine
  $tipo = if ($cl -match '--type=([\w-]+)') { $matches[1] + $(if ($cl -match '--utility-sub-type=[\w.]*\.(\w+)') { ':' + $matches[1] } else { '' }) } else { $p.Name -replace '\.exe$', '' }
  [pscustomobject]@{ tipo = $tipo; cpu = [math]::Round(($g.TotalProcessorTime.TotalSeconds - $t0[[int]$p.ProcessId]) / $el / $cores * 100, 3); mb = [math]::Round($g.PrivateMemorySize64 / 1MB); gpu = [math]::Round($gpu[[int]$p.ProcessId] / $n, 2) }
}
$rows | ConvertTo-Json -Compress
