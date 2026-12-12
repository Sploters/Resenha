# Espera um jogo ficar em tela cheia, na frente, no monitor principal (por 30 s seguidos) e então roda medir.mjs
# (1 minuto por fase). Enquanto mede, confere a cada 5 s se o jogo segue na frente e grava isso no resultado.
# Uso (em segundo plano, sem janela): powershell -NoProfile -ExecutionPolicy Bypass -File esperar-jogo.ps1 -Out saida.json
param([string]$Out, [int]$Horas = 6)
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Fg {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Ri, B; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
}
'@
$skip = 'explorer|OpenBot|Resenha|electron|ApplicationFrameHost|ShellExperienceHost|SearchHost|StartMenuExperienceHost|LockApp|steamwebhelper|EpicGamesLauncher'
function Jogo {
  $h = [Fg]::GetForegroundWindow(); if ($h -eq [IntPtr]::Zero) { return $null }
  $r = New-Object Fg+R; [void][Fg]::GetWindowRect($h, [ref]$r)
  if ($r.L -gt 0 -or $r.T -gt 0 -or $r.Ri -lt [Fg]::GetSystemMetrics(0) -or $r.B -lt [Fg]::GetSystemMetrics(1)) { return $null }
  $id = 0; [void][Fg]::GetWindowThreadProcessId($h, [ref]$id)
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue; if (-not $p -or $p.ProcessName -match $skip) { return $null }
  $p.ProcessName
}
$fim = (Get-Date).AddHours($Horas); $nome = $null; $seguidos = 0
while ((Get-Date) -lt $fim) {
  $j = Jogo
  if ($j -and $j -eq $nome) { $seguidos++ } else { $nome = $j; $seguidos = [int][bool]$j }
  if ($seguidos -ge 6) { break }
  Start-Sleep -Seconds 5
}
if ($seguidos -lt 6) { 'nenhum jogo em tela cheia apareceu'; exit 4 }
"jogo na frente: $nome; medindo"
$env:CENA = "$nome em tela cheia"; $env:SECS = '60'
$medir = Join-Path $PSScriptRoot 'medir.mjs'
$p = Start-Process node -ArgumentList "`"$medir`" `"$Out`"" -WindowStyle Hidden -PassThru
$sim = 0; $tot = 0
while (-not $p.HasExited) { Start-Sleep -Seconds 5; $tot++; if ((Jogo) -eq $nome) { $sim++ } }
if (Test-Path $Out) {
  $o = Get-Content $Out -Raw -Encoding UTF8 | ConvertFrom-Json
  $o | Add-Member -NotePropertyName jogo_na_frente -NotePropertyValue "$sim de $tot checagens"
  $o | ConvertTo-Json -Depth 6 | Set-Content $Out -Encoding UTF8
  "pronto: jogo na frente em $sim de $tot checagens"
} else { 'medir.mjs não gravou o resultado'; exit 5 }
