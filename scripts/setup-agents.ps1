#Requires -Version 5.1
<#
.SYNOPSIS
  Sincroniza e valida customizacoes Dual-Provider (.agents/ -> .claude/) no Windows sem exigir Node.js ou Admin.
.DESCRIPTION
  1. Remove junctions antigas em .claude/rules e .claude/skills de forma segura (sem apagar .agents/).
  2. Espelha .agents/rules e .agents/skills para .claude/rules e .claude/skills.
  3. Transpila .agents/agents/*.md -> .claude/agents/*.md (flash->haiku, pro->opus, tools Claude Code).
  4. Cria hardlinks NTFS de CLAUDE.md e GEMINI.md -> AGENTS.md (quando core.symlinks != true) com assume-unchanged.
  5. Com -Check: valida byte-a-byte (SHA-256) entre .agents/ e .claude/, checa regexes do secret-scan e integridade de Docs/audits/codex/.
#>
[CmdletBinding()]
param(
    [switch]$Check
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$AgentsRoot = Join-Path $RepoRoot ".agents"
$ClaudeRoot = Join-Path $RepoRoot ".claude"
$Utf8NoBom = [System.Text.UTF8Encoding]::new($false)

function Get-FileSha256 {
    param([string]$FilePath)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.IO.File]::ReadAllBytes($FilePath)
        $hash = $sha.ComputeHash($bytes)
        return ([System.BitConverter]::ToString($hash) -replace "-", "").ToLowerInvariant()
    } finally {
        $sha.Dispose()
    }
}

function Get-BytesSha256 {
    param([byte[]]$Bytes)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hash = $sha.ComputeHash($Bytes)
        return ([System.BitConverter]::ToString($hash) -replace "-", "").ToLowerInvariant()
    } finally {
        $sha.Dispose()
    }
}

function Get-RelativeFiles {
    param([string]$BaseDir)
    if (-not (Test-Path $BaseDir)) { return @() }
    $baseResolved = (Resolve-Path $BaseDir).Path.TrimEnd("\", "/")
    return @(Get-ChildItem -Path $baseResolved -File -Recurse | ForEach-Object {
        $_.FullName.Substring($baseResolved.Length + 1).Replace("\", "/")
    } | Sort-Object)
}

function Convert-AgentToClaudeBytes {
    param([string]$RawText)
    $norm = $RawText -replace "`r`n", "`n"
    $m = [regex]::Match($norm, "^---\n([\s\S]*?)\n---\n?([\s\S]*)$")
    if (-not $m.Success) {
        throw "Frontmatter YAML invalido no arquivo de subagente."
    }
    $fmLines = $m.Groups[1].Value -split "`n"
    $body = $m.Groups[2].Value

    $name = ""
    $model = "inherit"
    $descLines = New-Object System.Collections.Generic.List[string]
    $inDesc = $false
    $hasRunCommand = $false

    foreach ($line in $fmLines) {
        if ($line -match "^\s*-\s*run_command\s*$" -or $line -match "^tools:.*run_command") {
            $hasRunCommand = $true
        }
        if ($line -match "^name:\s*(.+)$") {
            $name = $Matches[1].Trim()
            $inDesc = $false
            continue
        }
        if ($line -match "^model:\s*(.+)$") {
            $rawModel = $Matches[1].Trim().ToLowerInvariant()
            $model = switch ($rawModel) {
                "flash" { "haiku" }
                "flash_lite" { "haiku" }
                "pro" { "opus" }
                default { if ($rawModel) { $rawModel } else { "inherit" } }
            }
            $inDesc = $false
            continue
        }
        if ($line -match "^description:\s*>-?\s*$") {
            $inDesc = $true
            continue
        }
        if ($line -match "^description:\s*(.+)$") {
            $descLines.Add(($Matches[1].Trim() -replace "^[`"']|[`"']$", ""))
            $inDesc = $false
            continue
        }
        if ($inDesc) {
            if ($line -match "^[A-Za-z0-9_-]+:") {
                $inDesc = $false
            } else {
                $trimmed = $line.Trim()
                if ($trimmed) { $descLines.Add($trimmed) }
            }
        }
    }

    $toolsStr = if ($hasRunCommand) { "Read, Grep, Glob, Bash" } else { "Read, Grep, Glob" }
    $header = New-Object System.Collections.Generic.List[string]
    $header.Add("---")
    $header.Add("name: $name")
    $header.Add("description: >-")
    foreach ($dl in $descLines) { $header.Add("  $dl") }
    $header.Add("model: $model")
    $header.Add("tools: $toolsStr")
    $header.Add("---")

    $joined = ($header -join "`n") + "`n" + $body
    $joined = ($joined -replace "\n*$", "") + "`n"
    return $Utf8NoBom.GetBytes($joined)
}

function Unlink-LegacyJunction {
    param([string]$TargetPath)
    if (Test-Path $TargetPath) {
        $item = Get-Item $TargetPath -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            cmd /c rmdir "$TargetPath" | Out-Null
            Write-Host "  [CLEAN] Junction legada desvinculada: $TargetPath" -ForegroundColor Yellow
        }
    }
}

function Sync-MirrorSubdir {
    param([string]$Subdir, [hashtable]$Report)
    $srcBase = Join-Path $AgentsRoot $Subdir
    $dstBase = Join-Path $ClaudeRoot $Subdir

    if (-not $Check) {
        Unlink-LegacyJunction -TargetPath $dstBase
        if (-not (Test-Path $dstBase)) { New-Item -ItemType Directory -Path $dstBase -Force | Out-Null }
    }

    $srcFiles = Get-RelativeFiles -BaseDir $srcBase
    $dstFiles = Get-RelativeFiles -BaseDir $dstBase
    $srcSet = [System.Collections.Generic.HashSet[string]]::new([string[]]$srcFiles)

    foreach ($rel in $srcFiles) {
        $srcPath = Join-Path $srcBase ($rel.Replace("/", "\"))
        $dstPath = Join-Path $dstBase ($rel.Replace("/", "\"))
        $srcHash = Get-FileSha256 -FilePath $srcPath

        if (-not (Test-Path $dstPath)) {
            if ($Check) {
                $Report.missing.Add("$Subdir/$rel")
            } else {
                $parent = Split-Path -Parent $dstPath
                if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
                [System.IO.File]::WriteAllBytes($dstPath, [System.IO.File]::ReadAllBytes($srcPath))
                $Report.synced.Add("$Subdir/$rel")
            }
            continue
        }

        $dstHash = Get-FileSha256 -FilePath $dstPath
        if ($srcHash -ne $dstHash) {
            if ($Check) {
                $Report.diverged.Add("$Subdir/$rel")
            } else {
                [System.IO.File]::WriteAllBytes($dstPath, [System.IO.File]::ReadAllBytes($srcPath))
                $Report.synced.Add("$Subdir/$rel")
            }
        }
    }

    foreach ($rel in $dstFiles) {
        if (-not $srcSet.Contains($rel)) {
            if ($Check) {
                $Report.extra.Add("$Subdir/$rel")
            } else {
                Remove-Item -Path (Join-Path $dstBase ($rel.Replace("/", "\"))) -Force
                $Report.removed.Add("$Subdir/$rel")
            }
        }
    }

    if (-not $Check -and (Test-Path $dstBase)) {
        Get-ChildItem -Path $dstBase -Directory -Recurse | Sort-Object { $_.FullName.Length } -Descending | ForEach-Object {
            if ((Get-ChildItem -Path $_.FullName -Force).Count -eq 0) {
                Remove-Item -Path $_.FullName -Force
            }
        }
    }
}

function Sync-AgentsDir {
    param([hashtable]$Report)
    $srcBase = Join-Path $AgentsRoot "agents"
    $dstBase = Join-Path $ClaudeRoot "agents"
    if (-not $Check -and -not (Test-Path $dstBase)) {
        New-Item -ItemType Directory -Path $dstBase -Force | Out-Null
    }

    $srcFiles = @(Get-RelativeFiles -BaseDir $srcBase | Where-Object { $_ -like "*.md" })
    $dstFiles = Get-RelativeFiles -BaseDir $dstBase
    $srcSet = [System.Collections.Generic.HashSet[string]]::new([string[]]$srcFiles)

    foreach ($rel in $srcFiles) {
        $srcPath = Join-Path $srcBase ($rel.Replace("/", "\"))
        $dstPath = Join-Path $dstBase ($rel.Replace("/", "\"))
        $rawText = [System.IO.File]::ReadAllText($srcPath, $Utf8NoBom)
        $expectedBytes = Convert-AgentToClaudeBytes -RawText $rawText
        $expectedHash = Get-BytesSha256 -Bytes $expectedBytes

        if (-not (Test-Path $dstPath)) {
            if ($Check) {
                $Report.missing.Add("agents/$rel")
            } else {
                [System.IO.File]::WriteAllBytes($dstPath, $expectedBytes)
                $Report.synced.Add("agents/$rel")
            }
            continue
        }

        $dstHash = Get-FileSha256 -FilePath $dstPath
        if ($expectedHash -ne $dstHash) {
            if ($Check) {
                $Report.diverged.Add("agents/$rel")
            } else {
                [System.IO.File]::WriteAllBytes($dstPath, $expectedBytes)
                $Report.synced.Add("agents/$rel")
            }
        }
    }

    foreach ($rel in $dstFiles) {
        if (-not $srcSet.Contains($rel)) {
            if ($Check) {
                $Report.extra.Add("agents/$rel")
            } else {
                Remove-Item -Path (Join-Path $dstBase ($rel.Replace("/", "\"))) -Force
                $Report.removed.Add("agents/$rel")
            }
        }
    }
}

function Sync-RootGuides {
    param([hashtable]$Report)
    $agentsMd = Join-Path $RepoRoot "AGENTS.md"
    $agentsHash = Get-FileSha256 -FilePath $agentsMd
    $symlinksCfg = (& git -C $RepoRoot config --get core.symlinks 2>$null)

    foreach ($doc in @("CLAUDE.md", "GEMINI.md")) {
        $docPath = Join-Path $RepoRoot $doc
        if ($Check) {
            if (-not (Test-Path $docPath)) {
                $Report.missing.Add($doc)
            } elseif ((Get-FileSha256 -FilePath $docPath) -ne $agentsHash) {
                $Report.diverged.Add($doc)
            }
        } else {
            if ($symlinksCfg -ne "true") {
                & git -C $RepoRoot update-index --no-assume-unchanged $doc 2>$null | Out-Null
                if (Test-Path $docPath) { Remove-Item -Path $docPath -Force }
                cmd /c mklink /H "`"$docPath`"" "`"$agentsMd`"" | Out-Null
                & git -C $RepoRoot update-index --assume-unchanged $doc 2>$null | Out-Null
                $Report.synced.Add($doc)
            }
        }
    }
}

function Invoke-ParitySecurityAndAuditChecks {
    $skipDirs = @("node_modules", ".git", "dist", ".next", "coverage", "docker\postgres-data")
    $patterns = @(
        @{ id = "pem"; re = "-----BEGIN (?:RSA )?PRIVATE KEY-----" },
        @{ id = "aws"; re = "AKIA[0-9A-Z]{16}" },
        @{ id = "generic-secret"; re = "(?i)(?:api[_-]?key|secret|password|token)\s*[:=]\s*['""][^'""]{12,}['""]" },
        @{ id = "sql-password"; re = "(?i)\bPASSWORD\s+'[^']+'" },
        @{ id = "pg-url-credentials"; re = "(?i)postgres(?:ql)?://[^/\s:]+:[^@\s/]+@" }
    )
    $hits = New-Object System.Collections.Generic.List[string]
    Get-ChildItem -Path $RepoRoot -File -Recurse | Where-Object {
        $rel = $_.FullName.Substring($RepoRoot.Length + 1)
        $skip = $false
        foreach ($sd in $skipDirs) {
            if ($rel.StartsWith($sd + "\") -or $rel -eq $sd) { $skip = $true; break }
        }
        (-not $skip) -and ($_.Extension -match "^\.(ts|tsx|js|cjs|mjs|json|yml|yaml|md|env|sql|sh|example)$" -or $_.Name -eq ".env.example")
    } | ForEach-Object {
        $raw = [System.IO.File]::ReadAllText($_.FullName, $Utf8NoBom)
        $cleaned = [regex]::Replace($raw, "SECRET_SCAN_ALLOW_SYNTHETIC_BEGIN[\s\S]*?SECRET_SCAN_ALLOW_SYNTHETIC_END", "")
        foreach ($p in $patterns) {
            if ([regex]::IsMatch($cleaned, $p.re)) {
                $rel = $_.FullName.Substring($RepoRoot.Length + 1).Replace("\", "/")
                $hits.Add("$($p.id) in $rel")
            }
        }
    }
    if ($hits.Count -gt 0) {
        throw "Secret-scan check falhou: $($hits -join '; ')"
    }

    $manifestPath = Join-Path $RepoRoot "Docs\audits\codex\MANIFEST.sha256.json"
    if (Test-Path $manifestPath) {
        $auditGitStatus = (& git -C $RepoRoot status --porcelain -- Docs/audits/codex/)
        if ($auditGitStatus) {
            throw "Arquivos em Docs/audits/codex/ foram modificados na arvore local!"
        }
        $manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
        $auditRoot = Join-Path $RepoRoot "Docs\audits\codex"
        foreach ($entry in $manifest.files) {
            $fPath = Join-Path $auditRoot ($entry.path.Replace("/", "\"))
            if (-not (Test-Path $fPath)) { throw "Arquivo de auditoria ausente: $($entry.path)" }
            $rawHash = Get-FileSha256 -FilePath $fPath
            if ($rawHash -ne $entry.sha256) {
                $rawStr = [System.IO.File]::ReadAllText($fPath, $Utf8NoBom)
                $lfBytes = $Utf8NoBom.GetBytes(($rawStr -replace "`r`n", "`n"))
                $lfHash = Get-BytesSha256 -Bytes $lfBytes
                if ($lfHash -ne $entry.sha256) {
                    throw "Arquivo de auditoria modificado: $($entry.path)"
                }
            }
        }
    }
}

$report = @{
    synced = New-Object System.Collections.Generic.List[string]
    removed = New-Object System.Collections.Generic.List[string]
    diverged = New-Object System.Collections.Generic.List[string]
    missing = New-Object System.Collections.Generic.List[string]
    extra = New-Object System.Collections.Generic.List[string]
}

Sync-MirrorSubdir -Subdir "rules" -Report $report
Sync-MirrorSubdir -Subdir "skills" -Report $report
Sync-AgentsDir -Report $report
Sync-RootGuides -Report $report

if ($Check) {
    Invoke-ParitySecurityAndAuditChecks
}

$ok = ($report.diverged.Count -eq 0 -and $report.missing.Count -eq 0 -and $report.extra.Count -eq 0)
$summary = @{
    ok = $ok
    checkOnly = [bool]$Check
    syncedCount = $report.synced.Count
    removedCount = $report.removed.Count
    diverged = @($report.diverged)
    missing = @($report.missing)
    extra = @($report.extra)
}
$summary | ConvertTo-Json -Depth 4

if (-not $ok) {
    Write-Error "Divergencia detectada entre .agents/ e .claude/. Execute ./scripts/setup-agents.ps1"
    exit 1
}

if ($Check) {
    Write-Host "OK: .agents/ e .claude/ estao sincronizados, secret-scan limpo e Docs/audits/codex intacto." -ForegroundColor Green
} else {
    Write-Host "OK: Ambiente Dual-Provider (.agents/ -> .claude/) sincronizado com sucesso." -ForegroundColor Green
}
