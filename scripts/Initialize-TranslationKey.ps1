# Optional one-time setup for the OpenAI translation key on Windows.
# Takes no API key on the command line. Does not send a network request.
[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Windows is required.' }

$root = 'D:\ZoteroResearch\Private'
$path = Join-Path -Path $root -ChildPath 'openai.dpapi'
if (Test-Path -LiteralPath $path) {
    throw 'An existing key file was found. No changes made.'
}
foreach ($directory in @('D:\ZoteroResearch', $root)) {
    if (Test-Path -LiteralPath $directory) {
        $item = Get-Item -LiteralPath $directory -Force
        if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Expected a regular local directory. No changes made.'
        }
    }
}
Add-Type -AssemblyName System.Security
$secret = Read-Host -AsSecureString -Prompt 'Paste your OpenAI API key (hidden)'
$ptr = [IntPtr]::Zero
$plain = $null
try {
    if ($secret.Length -lt 19 -or $secret.Length -gt 1027) { throw 'Check the OpenAI key length.' }
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $plain = New-Object byte[] $secret.Length
    for ($i = 0; $i -lt $plain.Length; $i++) {
        $c = [Runtime.InteropServices.Marshal]::ReadInt16($ptr, $i * 2)
        if (($i -lt 3 -and $c -ne [int][char]('sk-'[$i])) -or
            ($i -ge 3 -and ($c -lt 0 -or [char]$c -cnotmatch '^[A-Za-z0-9_.-]$'))) {
            throw 'Check the OpenAI key format. Do not include spaces or quotes.'
        }
        $plain[$i] = $c
    }
    $sealed = [System.Security.Cryptography.ProtectedData]::Protect(
        $plain, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
}
finally {
    if ($null -ne $plain) { [Array]::Clear($plain, 0, $plain.Length) }
    if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    $secret.Dispose()
}
[void][IO.Directory]::CreateDirectory($root)
$stream = [IO.File]::Open($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
try {
    $stream.Write($sealed, 0, $sealed.Length)
    $stream.Flush($true)
}
finally {
    $stream.Dispose()
}
Write-Output 'Saved for the current Windows account. No API request was made.'
