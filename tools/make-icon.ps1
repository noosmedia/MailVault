# Render the shared MailVault vector artwork using the project's Electron installation.
$old = $env:ELECTRON_RUN_AS_NODE
try {
    $env:ELECTRON_RUN_AS_NODE = $null
    & "$PSScriptRoot\..\node_modules\.bin\electron.cmd" "$PSScriptRoot\make-icon.cjs"
    if ($LASTEXITCODE -ne 0) { throw 'MailVault icon generation failed' }
} finally {
    $env:ELECTRON_RUN_AS_NODE = $old
}
