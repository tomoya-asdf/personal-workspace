param([string]$Target = 'x86_64-pc-windows-msvc')

$ErrorActionPreference = 'Stop'
$manifest = Join-Path $PSScriptRoot 'Cargo.toml'
$metadata = cargo metadata --manifest-path $manifest --format-version 1 --no-deps --locked
if ($LASTEXITCODE -ne 0) { throw 'Cargo metadata failed.' }
$project = $metadata | ConvertFrom-Json
$version = ($project.packages | Where-Object name -EQ 'workspace-cli').version
if (-not $version) { throw 'Workspace CLI version is missing.' }

cargo build --manifest-path $manifest --release --locked --target $Target
if ($LASTEXITCODE -ne 0) { throw 'Cargo build failed.' }

$release = Join-Path $project.target_directory "$Target/release"
$output = Join-Path $release "PersonalWorkspace-Ver.$version.exe"
Copy-Item -LiteralPath (Join-Path $release 'workspace.exe') -Destination $output -Force
Write-Output $output
