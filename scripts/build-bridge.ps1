$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$SourceFile = Join-Path $RepoRoot 'native\LiveCaptionsBridge.cs'
$OutputExe = Join-Path $RepoRoot 'native\LiveCaptionsBridge.exe'

$Csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$WpfDir = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\WPF'
$FxDir = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'

if (-not (Test-Path $Csc)) {
  throw "C# compiler not found at $Csc"
}

$Refs = @(
  (Join-Path $WpfDir 'UIAutomationClient.dll'),
  (Join-Path $WpfDir 'UIAutomationTypes.dll'),
  (Join-Path $WpfDir 'WindowsBase.dll'),
  (Join-Path $FxDir 'System.Web.Extensions.dll')
)

foreach ($r in $Refs) {
  if (-not (Test-Path $r)) {
    throw "Required .NET assembly not found: $r"
  }
}

Write-Host "Compiling $SourceFile -> $OutputExe"
& $Csc /nologo /optimize+ /target:exe /platform:x64 /out:$OutputExe `
  /reference:$($Refs[0]) `
  /reference:$($Refs[1]) `
  /reference:$($Refs[2]) `
  /reference:$($Refs[3]) `
  $SourceFile

if ($LASTEXITCODE -ne 0) {
  throw "csc.exe failed with exit code $LASTEXITCODE"
}

Write-Host "Built $OutputExe successfully."
