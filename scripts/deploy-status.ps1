#Requires -Version 7.3
[CmdletBinding()]
param(
    [ValidateSet('aliyun')][string]$Target = 'aliyun'
)
$ErrorActionPreference = 'Stop'
& node "$PSScriptRoot/deploy-aliyun.mjs" status
if ($LASTEXITCODE) { throw 'Status query failed.' }
