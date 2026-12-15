<#
.SYNOPSIS
  Local Foundry VTT v14 release script for GRAFTED using GitHub CLI (gh).

.DESCRIPTION
  Computes the next semantic version from Conventional Commits (or uses -Version / -Bump),
  prepends release notes to CHANGELOG.md, updates module.json and .release-please-manifest.json,
  commits & tags vX.Y.Z, builds a cross-platform module.zip (POSIX '/' paths) + pinned module.json,
  and publishes the GitHub Release via `gh release create`.

.EXAMPLE
  .\release.ps1 -DryRun
  Preview the release version, changelog entry, and packaged files without making any changes.

.EXAMPLE
  .\release.ps1
  Auto-detect the version (uses module.json's 1.1.0 for the first release, then Conventional Commits)
  and publish to GitHub Releases.

.EXAMPLE
  .\release.ps1 -Bump patch
  Force a patch bump (e.g. 1.1.0 -> 1.1.1) and publish.

.EXAMPLE
  .\release.ps1 -Version 1.2.0
  Publish an explicit version 1.2.0.
#>
[CmdletBinding()]
param(
  [ValidateSet("auto", "patch", "minor", "major")]
  [string]$Bump = "auto",

  [string]$Version = "",

  [switch]$DryRun,

  [switch]$AllowDirty
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$RepoRoot = $PSScriptRoot
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-Step([string]$Message) {
  Write-Host "`n==> $Message" -ForegroundColor Cyan
}

function Invoke-Git {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$GitArgs)
  $output = & git -C $RepoRoot @GitArgs 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "git $($GitArgs -join ' ') failed (exit $LASTEXITCODE):`n$($output -join "`n")"
  }
  return $output
}

function Resolve-GhExe {
  $cmd = Get-Command gh -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }

  $fallback = Join-Path $env:ProgramFiles "GitHub CLI\gh.exe"
  if (Test-Path $fallback) { return $fallback }

  throw "GitHub CLI (gh) was not found. Install it with: winget install --id GitHub.cli -e"
}

function Get-RepoSlug {
  $remoteUrl = (Invoke-Git remote get-url origin | Select-Object -First 1).Trim()
  if ($remoteUrl -match 'github\.com[:/](?<owner>[^/]+)/(?<repo>[^/.]+?)(?:\.git)?$') {
    return "$($Matches.owner)/$($Matches.repo)"
  }
  throw "Could not parse GitHub owner/repo from origin remote: $remoteUrl"
}

function Format-JsonTwoSpace([object]$Object) {
  $raw = $Object | ConvertTo-Json -Depth 20
  # Normalize PowerShell's 4-space indentation to 2 spaces & LF line endings
  $lines = $raw -split "`r?`n"
  $formatted = foreach ($line in $lines) {
    if ($line -match '^(\s+)(.*)$') {
      $spaces = $Matches[1].Length
      (' ' * [int]($spaces / 2)) + $Matches[2]
    } else {
      $line
    }
  }
  return ($formatted -join "`n") + "`n"
}

function Write-Utf8NoBom([string]$Path, [string]$Content) {
  [System.IO.File]::WriteAllText($Path, $Content, $Utf8NoBom)
}

function Get-CommitsSince([string]$LastTag) {
  $range = if ($LastTag) { "$LastTag..HEAD" } else { "HEAD" }
  $sep = "---GRAFTED-COMMIT-END---"
  $fieldSep = "---GRAFTED-FIELD---"
  $raw = (& git -C $RepoRoot log $range "--format=%H$fieldSep%h$fieldSep%s$fieldSep%b$sep") -join "`n"
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to read git log for range $range"
  }

  $commits = @()
  foreach ($entry in ($raw -split [regex]::Escape($sep))) {
    $trimmed = $entry.Trim()
    if (-not $trimmed) { continue }
    $parts = $trimmed -split [regex]::Escape($fieldSep), 4
    if ($parts.Count -lt 3) { continue }
    $commits += [PSCustomObject]@{
      FullSha  = $parts[0].Trim()
      ShortSha = $parts[1].Trim()
      Subject  = $parts[2].Trim()
      Body     = if ($parts.Count -ge 4) { $parts[3].Trim() } else { "" }
    }
  }
  return $commits
}

function Parse-ConventionalCommit($Commit) {
  $pattern = '^(?<type>[a-zA-Z]+)(?:\((?<scope>[^)]+)\))?(?<bang>!)?:\s*(?<desc>.+)$'
  $isBreaking = $Commit.Body -match '(?m)^BREAKING[ -]CHANGE:'
  if ($Commit.Subject -match $pattern) {
    $type = $Matches['type'].ToLowerInvariant()
    $scope = if ($Matches.ContainsKey('scope')) { $Matches['scope'] } else { "" }
    $bang = $Matches.ContainsKey('bang') -and [bool]$Matches['bang']
    $desc = $Matches['desc'].Trim()
    return [PSCustomObject]@{
      IsConventional = $true
      Type           = $type
      Scope          = $scope
      Description    = $desc
      IsBreaking     = ($bang -or $isBreaking)
      FullSha        = $Commit.FullSha
      ShortSha       = $Commit.ShortSha
      Subject        = $Commit.Subject
    }
  }
  return [PSCustomObject]@{
    IsConventional = $false
    Type           = ""
    Scope          = ""
    Description    = $Commit.Subject
    IsBreaking     = $isBreaking
    FullSha        = $Commit.FullSha
    ShortSha       = $Commit.ShortSha
    Subject        = $Commit.Subject
  }
}

function Get-NextSemver([string]$CurrentVersion, [string]$Mode, $ParsedCommits, [bool]$HasPreviousTag) {
  if ($CurrentVersion -notmatch '^(?<maj>\d+)\.(?<min>\d+)\.(?<pat>\d+)$') {
    throw "Current module.json version '$CurrentVersion' is not valid MAJOR.MINOR.PATCH semver."
  }
  $maj = [int]$Matches.maj
  $min = [int]$Matches.min
  $pat = [int]$Matches.pat

  if (-not $HasPreviousTag -and $Mode -eq "auto") {
    # Initial GitHub release publishes the current module.json version directly
    return $CurrentVersion
  }

  $effectiveBump = $Mode
  if ($Mode -eq "auto") {
    if ($ParsedCommits | Where-Object { $_.IsBreaking }) {
      $effectiveBump = "major"
    } elseif ($ParsedCommits | Where-Object { $_.IsConventional -and $_.Type -eq "feat" }) {
      $effectiveBump = "minor"
    } else {
      $effectiveBump = "patch"
    }
  }

  switch ($effectiveBump) {
    "major" { return "$($maj + 1).0.0" }
    "minor" { return "$maj.$($min + 1).0" }
    "patch" { return "$maj.$min.$($pat + 1)" }
  }
}

function Build-ReleaseNotes([string]$NewVersion, [string]$LastTag, [string]$RepoSlug, $ParsedCommits) {
  $date = (Get-Date).ToString("yyyy-MM-dd")
  $heading = if ($LastTag) {
    "## [$NewVersion](https://github.com/$RepoSlug/compare/$LastTag...v$NewVersion) ($date)"
  } else {
    "## [$NewVersion](https://github.com/$RepoSlug/releases/tag/v$NewVersion) ($date)"
  }

  $formatItem = {
    param($c)
    $scopePrefix = if ($c.Scope) { "**$($c.Scope):** " } else { "" }
    $link = "([$($c.ShortSha)](https://github.com/$RepoSlug/commit/$($c.FullSha)))"
    "- $scopePrefix$($c.Description) $link"
  }

  $breaking = @($ParsedCommits | Where-Object { $_.IsBreaking })
  $features = @($ParsedCommits | Where-Object { $_.IsConventional -and $_.Type -eq "feat" -and -not $_.IsBreaking })
  $fixes    = @($ParsedCommits | Where-Object { $_.IsConventional -and $_.Type -eq "fix" -and -not $_.IsBreaking })
  $perf     = @($ParsedCommits | Where-Object { $_.IsConventional -and $_.Type -eq "perf" -and -not $_.IsBreaking })

  $bodyLines = New-Object System.Collections.Generic.List[string]

  if ($breaking.Count -gt 0) {
    $bodyLines.Add("### ⚠ BREAKING CHANGES")
    $bodyLines.Add("")
    foreach ($c in $breaking) { $bodyLines.Add((& $formatItem $c)) }
    $bodyLines.Add("")
  }
  if ($features.Count -gt 0) {
    $bodyLines.Add("### Features")
    $bodyLines.Add("")
    foreach ($c in $features) { $bodyLines.Add((& $formatItem $c)) }
    $bodyLines.Add("")
  }
  if ($fixes.Count -gt 0) {
    $bodyLines.Add("### Bug Fixes")
    $bodyLines.Add("")
    foreach ($c in $fixes) { $bodyLines.Add((& $formatItem $c)) }
    $bodyLines.Add("")
  }
  if ($perf.Count -gt 0) {
    $bodyLines.Add("### Performance Improvements")
    $bodyLines.Add("")
    foreach ($c in $perf) { $bodyLines.Add((& $formatItem $c)) }
    $bodyLines.Add("")
  }

  if ($bodyLines.Count -eq 0) {
    $nonConventional = @($ParsedCommits | Where-Object { -not $_.IsConventional })
    $bodyLines.Add("### Changes")
    $bodyLines.Add("")
    if ($nonConventional.Count -gt 0) {
      foreach ($c in $nonConventional) { $bodyLines.Add((& $formatItem $c)) }
    } else {
      $bodyLines.Add("- Maintenance release.")
    }
    $bodyLines.Add("")
  }

  $bodyText = ($bodyLines -join "`n").TrimEnd()
  return [PSCustomObject]@{
    ChangelogSection = "$heading`n`n$bodyText"
    ReleaseBody      = $bodyText
  }
}

function New-CrossPlatformZip([string]$SourceDir, [string]$ZipPath) {
  if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
  $zip = [System.IO.Compression.ZipFile]::Open($ZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    $basePath = (Resolve-Path $SourceDir).Path.TrimEnd('\', '/')
    $files = Get-ChildItem -Path $SourceDir -Recurse -File -Force
    foreach ($file in $files) {
      $relPath = $file.FullName.Substring($basePath.Length + 1).Replace('\', '/')
      [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
        $zip,
        $file.FullName,
        $relPath,
        [System.IO.Compression.CompressionLevel]::Optimal
      ) | Out-Null
    }
  } finally {
    $zip.Dispose()
  }
}

# --- Main Flow ---
$ghExe = Resolve-GhExe
$repoSlug = Get-RepoSlug
$moduleJsonPath = Join-Path $RepoRoot "module.json"
$changelogPath = Join-Path $RepoRoot "CHANGELOG.md"
$manifestStatePath = Join-Path $RepoRoot ".release-please-manifest.json"

if (-not (Test-Path $moduleJsonPath)) {
  throw "module.json not found at $moduleJsonPath"
}

Write-Step "Pre-flight checks ($repoSlug)"
$branch = (Invoke-Git rev-parse --abbrev-ref HEAD | Select-Object -First 1).Trim()
if ($branch -ne "main" -and -not $DryRun) {
  throw "Expected branch 'main', currently on '$branch'. Switch to main before releasing."
}

$porcelain = Invoke-Git status --porcelain
if ($porcelain -and -not $DryRun -and -not $AllowDirty) {
  throw "Working tree has uncommitted changes. Commit or stash them first (or pass -AllowDirty):`n$($porcelain -join "`n")"
}

if (-not $DryRun) {
  & $ghExe auth status 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "GitHub CLI is not authenticated. Run:`n  & `"$ghExe`" auth login"
  }
}

$moduleObj = Get-Content $moduleJsonPath -Raw | ConvertFrom-Json
$currentVersion = [string]$moduleObj.version

$tags = @(Invoke-Git tag --list "v*" --sort=-v:refname | Where-Object { $_ -and $_.Trim() -ne "" })
$lastTag = if ($tags.Count -gt 0) { $tags[0].Trim() } else { "" }

$commits = @(Get-CommitsSince $lastTag)
$parsedCommits = @($commits | ForEach-Object { Parse-ConventionalCommit $_ })

$nextVersion = if ($Version) {
  $cleanVer = $Version.TrimStart('v')
  if ($cleanVer -notmatch '^\d+\.\d+\.\d+$') {
    throw "Invalid -Version '$Version'. Expected MAJOR.MINOR.PATCH (e.g. 1.2.0)."
  }
  $cleanVer
} else {
  Get-NextSemver -CurrentVersion $currentVersion -Mode $Bump -ParsedCommits $parsedCommits -HasPreviousTag ([bool]$lastTag)
}

$tagName = "v$nextVersion"

if ($tags -contains $tagName) {
  throw "Tag '$tagName' already exists locally. Pass a higher -Version or -Bump."
}

Write-Host "  Current module.json version : $currentVersion"
Write-Host "  Latest git tag              : $(if ($lastTag) { $lastTag } else { '(none - initial release)' })"
Write-Host "  Commits since last tag      : $($commits.Count)"
Write-Host "  Target release version      : $nextVersion ($tagName)"

$notes = Build-ReleaseNotes -NewVersion $nextVersion -LastTag $lastTag -RepoSlug $repoSlug -ParsedCommits $parsedCommits

Write-Step "Generated Changelog Entry"
Write-Host $notes.ChangelogSection

# Prepare staged package in temp directory (works identically for -DryRun and real release)
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("grafted-release-" + [guid]::NewGuid().ToString("N"))
$stageDir = Join-Path $tempRoot "stage"
$distDir  = Join-Path $tempRoot "dist"
New-Item -ItemType Directory -Path $stageDir, $distDir -Force | Out-Null

$excludedTopLevel = @(
  ".git",
  ".github",
  ".gitignore",
  ".gitattributes",
  ".vscode",
  ".idea",
  ".DS_Store",
  "Thumbs.db",
  "node_modules",
  "release-please-config.json",
  ".release-please-manifest.json",
  "version.txt",
  "release.ps1"
)

try {
  Write-Step "Building Foundry VTT release assets"
  $topItems = Get-ChildItem -Path $RepoRoot -Force
  foreach ($item in $topItems) {
    if ($excludedTopLevel -contains $item.Name) { continue }
    Copy-Item -Path $item.FullName -Destination (Join-Path $stageDir $item.Name) -Recurse -Force
  }

  # Preview / stage updated CHANGELOG.md inside the archive too
  $existingChangelog = if (Test-Path $changelogPath) { Get-Content $changelogPath -Raw } else { "" }
  $newChangelogContent = if ($existingChangelog -match '(?m)^# Changelog\r?\n?') {
    $afterHeader = $existingChangelog -replace '(?s)^# Changelog\r?\n+', ''
    "# Changelog`n`n$($notes.ChangelogSection)`n`n$($afterHeader.TrimStart())"
  } elseif ($existingChangelog.Trim()) {
    "# Changelog`n`n$($notes.ChangelogSection)`n`n$($existingChangelog.TrimStart())"
  } else {
    "# Changelog`n`n$($notes.ChangelogSection)`n"
  }
  Write-Utf8NoBom (Join-Path $stageDir "CHANGELOG.md") $newChangelogContent

  # Pin module.json download URL for this exact release tag
  $releaseModuleObj = Get-Content $moduleJsonPath -Raw | ConvertFrom-Json
  $releaseModuleObj.version  = $nextVersion
  $releaseModuleObj.manifest = "https://github.com/$repoSlug/releases/latest/download/module.json"
  $releaseModuleObj.download = "https://github.com/$repoSlug/releases/download/$tagName/module.zip"
  $releaseModuleJson = Format-JsonTwoSpace $releaseModuleObj

  $distModuleJsonPath = Join-Path $distDir "module.json"
  $distZipPath = Join-Path $distDir "module.zip"
  Write-Utf8NoBom $distModuleJsonPath $releaseModuleJson
  Write-Utf8NoBom (Join-Path $stageDir "module.json") $releaseModuleJson

  New-CrossPlatformZip -SourceDir $stageDir -ZipPath $distZipPath

  Write-Host "`nPackaged module.zip contents:" -ForegroundColor DarkGray
  $archive = [System.IO.Compression.ZipFile]::OpenRead($distZipPath)
  try {
    foreach ($entry in $archive.Entries) {
      Write-Host ("  {0,-35} {1,8} bytes" -f $entry.FullName, $entry.Length)
    }
  } finally {
    $archive.Dispose()
  }

  if ($DryRun) {
    Write-Step "Dry run complete — no files modified, nothing pushed, no release created."
    return
  }

  Write-Step "Updating repository files (module.json, CHANGELOG.md, .release-please-manifest.json)"
  $repoModuleObj = Get-Content $moduleJsonPath -Raw | ConvertFrom-Json
  $repoModuleObj.version  = $nextVersion
  $repoModuleObj.manifest = "https://github.com/$repoSlug/releases/latest/download/module.json"
  $repoModuleObj.download = "https://github.com/$repoSlug/releases/latest/download/module.zip"
  Write-Utf8NoBom $moduleJsonPath (Format-JsonTwoSpace $repoModuleObj)
  Write-Utf8NoBom $changelogPath $newChangelogContent

  if (Test-Path $manifestStatePath) {
    $rpManifest = [ordered]@{ "." = $nextVersion }
    Write-Utf8NoBom $manifestStatePath (Format-JsonTwoSpace $rpManifest)
  }

  Write-Step "Committing release, tagging $tagName, and pushing to origin"
  $filesToStage = @("module.json", "CHANGELOG.md")
  if (Test-Path $manifestStatePath) { $filesToStage += ".release-please-manifest.json" }
  Invoke-Git add -- @filesToStage | Out-Null

  $stagedDiff = Invoke-Git diff --cached --name-only
  if ($stagedDiff) {
    Invoke-Git commit -m "chore(main): release $nextVersion" | Out-Null
  }

  Invoke-Git tag -a $tagName -m "Release $tagName" | Out-Null
  Invoke-Git push origin main --follow-tags | Out-Null

  Write-Step "Publishing GitHub Release $tagName via gh"
  $notesFile = Join-Path $distDir "release-notes.md"
  Write-Utf8NoBom $notesFile $notes.ReleaseBody

  & $ghExe release create $tagName $distModuleJsonPath $distZipPath `
    --repo $repoSlug `
    --title $tagName `
    --notes-file $notesFile
  if ($LASTEXITCODE -ne 0) {
    throw "gh release create failed (exit $LASTEXITCODE)."
  }

  Write-Step "Release $tagName published successfully!"
  Write-Host "  Release URL  : https://github.com/$repoSlug/releases/tag/$tagName" -ForegroundColor Green
  Write-Host "  Manifest URL : https://github.com/$repoSlug/releases/latest/download/module.json" -ForegroundColor Green
} finally {
  if (Test-Path $tempRoot) {
    Remove-Item $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
