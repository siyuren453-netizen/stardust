#requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$OldDir = "D:\ai\releases\Glimmer\old",

    [ValidateRange(0, 2147483647)]
    [int]$KeepVersions = 3
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $OldDir)) {
    Write-Host "归档目录不存在：$OldDir"
    return
}
$Archive = Get-Item -LiteralPath $OldDir -Force
if (-not $Archive.PSIsContainer -or ($Archive.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw "归档路径必须是普通目录：$OldDir"
}

$Installers = foreach ($File in Get-ChildItem -LiteralPath $Archive.FullName -File -Force) {
    if (
        $File.Attributes -band [IO.FileAttributes]::ReparsePoint -or
        $File.Extension -notin @(".exe", ".msi", ".msix", ".apk", ".ipa", ".dmg", ".pkg", ".deb", ".rpm", ".AppImage")
    ) {
        continue
    }
    if ($File.BaseName -match 'v(?<Version>[0-9]+\.[0-9]+\.[0-9]+)(?!\.[0-9])(?=$|[-_. ])') {
        $Version = $null
        if ([version]::TryParse($Matches.Version, [ref]$Version)) {
            [pscustomobject]@{ Version = $Version; File = $File }
        }
    }
}

$Versions = @($Installers | Group-Object -Property Version | Sort-Object { [version]$_.Name } -Descending)
if ($Versions.Count -eq 0) {
    Write-Host "没有找到带版本号的安装包：$($Archive.FullName)"
    return
}

$Retained = @($Versions | Select-Object -First $KeepVersions | ForEach-Object { "v$($_.Name)" })
if ($Retained.Count -gt 0) {
    Write-Host "保留版本：$($Retained -join '、')"
}
foreach ($Group in $Versions | Select-Object -Skip $KeepVersions) {
    foreach ($Entry in $Group.Group) {
        $Path = $Entry.File.FullName
        if ($PSCmdlet.ShouldProcess($Path, "删除旧版安装包 v$($Group.Name)")) {
            Remove-Item -LiteralPath $Path -Force -Confirm:$false
        }
    }
}
