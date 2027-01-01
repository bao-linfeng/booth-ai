[CmdletBinding()]
param(
    [string]$Version = (Get-Date -Format 'yyyyMMdd-HHmmss'),
    [ValidateSet('linux/amd64', 'linux/arm64')]
    [string]$Platform = 'linux/amd64',
    [string]$OutputDirectory = (Join-Path (Split-Path -Parent $PSScriptRoot) 'release')
)

$ErrorActionPreference = 'Stop'
if ($Version -notmatch '^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$') { throw 'Invalid image version.' }
$repoRoot = Split-Path -Parent $PSScriptRoot
$contextPath = Join-Path $repoRoot 'apps/server'
if (-not [IO.Path]::IsPathFullyQualified($OutputDirectory)) { throw 'OutputDirectory must be an absolute path.' }
if (-not (Test-Path -LiteralPath $OutputDirectory -PathType Container)) {
    New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
}
$image = "booth-ai-server:$Version"
$archive = Join-Path $OutputDirectory "booth-server-$Version.tar"
& docker buildx build --platform $Platform --target runtime -t $image --load $contextPath
if ($LASTEXITCODE -ne 0) { throw 'Server image build failed.' }
& docker save -o $archive $image
if ($LASTEXITCODE -ne 0) { throw 'Server image export failed.' }
Write-Host "Image: $image"
Write-Host "Archive: $archive"
Write-Host 'Set SMTP and CLIENT_PUBLIC_URL at runtime on both API and Worker to enable email.'
