#requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$OldDir = (Join-Path (Split-Path $PSScriptRoot -Parent) "release\Glimmer\old"),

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
    if ($File.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        continue
    }
    $Platform = switch -Regex ($File.Extension) {
        '^\.(exe|msi|msix)$' { "Windows" }
        '^\.(apk|idsig)$' { "Android" }
        '^\.ipa$' { "iOS" }
        '^\.(dmg|pkg)$' { "macOS" }
        '^\.(deb|rpm|AppImage)$' { "Linux" }
        '^\.zip$' { "Archive" }
    }
    if (-not $Platform) {
        continue
    }
    if ($File.BaseName -match 'v(?<Version>[0-9]+\.[0-9]+\.[0-9]+)(?!\.[0-9])(?=$|[-_. ])') {
        $Version = $null
        if ([version]::TryParse($Matches.Version, [ref]$Version)) {
            # Archives shared by several apps (mobile-releases\old) must count versions per app.
            $Product = $File.BaseName.Substring(0, $File.BaseName.IndexOf($Matches[0])).TrimEnd('-', '_', ' ')
            [pscustomobject]@{ Group = "$Product $Platform"; Version = $Version; File = $File }
        }
    }
}

if (-not $Installers) {
    Write-Host "没有找到带版本号的安装包：$($Archive.FullName)"
    return
}

foreach ($ProductGroup in $Installers | Group-Object -Property Group) {
    $Versions = $ProductGroup.Group | Group-Object -Property Version |
        Sort-Object { [version]$_.Name } -Descending
    $Retained = @($Versions | Select-Object -First $KeepVersions | ForEach-Object { "v$($_.Name)" })
    if ($Retained.Count -gt 0) {
        Write-Host "$($ProductGroup.Name) 保留版本：$($Retained -join '、')"
    }
    foreach ($Group in $Versions | Select-Object -Skip $KeepVersions) {
        foreach ($Entry in $Group.Group) {
            $Path = $Entry.File.FullName
            if ($PSCmdlet.ShouldProcess($Path, "删除 $($ProductGroup.Name) 旧版安装包 v$($Group.Name)")) {
                Remove-Item -LiteralPath $Path -Force -Confirm:$false
            }
        }
    }
}
