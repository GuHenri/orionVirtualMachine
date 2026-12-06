#Requires -Version 5.1
<#
.SYNOPSIS
  Motor deterministico de sincronizacao entre CAMPUSCEUB/orionJuridico e o GitHub Project #125.
.DESCRIPTION
  Executa operacoes em Issues, Milestones, Labels e no board ProjectV2 #125 sem depender de Node.js ou gh CLI.
  Uso:
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/github/project-sync.ps1 status
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/github/project-sync.ps1 create-issue -Title "..." -Labels "eap-1.5.4" -Milestone "OJ Sprint 5 - Cockpit" -Status "Todo"
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/github/project-sync.ps1 move -Issue 35 -Status "In Progress" -Assignee "igorr0cha"
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/github/project-sync.ps1 reconcile [-DryRun]
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet("status", "create-issue", "move", "reconcile")]
    [string]$Command = "status",

    [string]$Title,
    [string]$Body = "",
    [string]$BodyFile,
    [string]$Labels,
    [string]$Milestone,
    [string]$Assignees,
    [string]$Assignee,
    [int]$Issue,
    [string]$Status = "Todo",
    [string]$Comment,
    [switch]$Close,
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Owner = "CAMPUSCEUB"
$Repo = "orionJuridico"
$ProjectNumber = 125
$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$SchemaCachePath = Join-Path $RepoRoot ".dev-data\github-project-125-schema.json"

function Get-GitHubAuthHeader {
    $cred = $env:GH_PROJECT_TOKEN
    if ([string]::IsNullOrWhiteSpace($cred)) { $cred = $env:GITHUB_TOKEN }
    if ([string]::IsNullOrWhiteSpace($cred)) {
        $ghCmd = Get-Command gh -ErrorAction SilentlyContinue
        if ($ghCmd) {
            try {
                $ghOut = (& gh auth token 2>$null)
                if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($ghOut)) {
                    $cred = $ghOut.Trim()
                }
            } catch {}
        }
    }
    if ([string]::IsNullOrWhiteSpace($cred)) {
        try {
            $psi = New-Object System.Diagnostics.ProcessStartInfo
            $psi.FileName = "git"
            $psi.Arguments = "credential fill"
            $psi.RedirectStandardInput = $true
            $psi.RedirectStandardOutput = $true
            $psi.RedirectStandardError = $true
            $psi.UseShellExecute = $false
            $psi.CreateNoWindow = $true
            $proc = [System.Diagnostics.Process]::Start($psi)
            $proc.StandardInput.Write("protocol=https`nhost=github.com`n`n")
            $proc.StandardInput.Close()
            $outText = $proc.StandardOutput.ReadToEnd()
            $proc.WaitForExit()
            foreach ($line in ($outText -split "`r?`n")) {
                if ($line -match "^pass(?:word)=(.+)$") {
                    $cred = $Matches[1].Trim()
                    break
                }
            }
        } catch {}
    }
    if ([string]::IsNullOrWhiteSpace($cred)) {
        throw "Credencial GitHub nao encontrada. Defina GH_PROJECT_TOKEN/GITHUB_TOKEN ou autentique via git credential / gh auth login."
    }
    return @{
        Authorization = "Bearer $cred"
        Accept = "application/vnd.github+json"
        "User-Agent" = "OrionJuridico-BoardManager"
        "X-GitHub-Api-Version" = "2022-11-28"
    }
}

function Invoke-GitHubRest {
    param(
        [string]$Method = "GET",
        [string]$Path,
        [object]$Payload = $null,
        [hashtable]$Headers
    )
    $uri = "https://api.github.com$Path"
    $params = @{
        Uri = $uri
        Method = $Method
        Headers = $Headers
    }
    if ($null -ne $Payload) {
        $json = $Payload | ConvertTo-Json -Depth 10 -Compress
        $params["Body"] = [System.Text.Encoding]::UTF8.GetBytes($json)
        $params["ContentType"] = "application/json; charset=utf-8"
    }
    $res = Invoke-RestMethod @params
    if ($res -is [System.Array]) {
        foreach ($item in $res) { $item }
        return
    }
    return $res
}

function Invoke-GitHubGraphQL {
    param(
        [string]$Query,
        [hashtable]$Variables = @{},
        [hashtable]$Headers
    )
    $bodyObj = @{ query = $Query; variables = $Variables }
    $json = $bodyObj | ConvertTo-Json -Depth 10 -Compress
    return Invoke-RestMethod -Uri "https://api.github.com/graphql" -Method Post -Headers $Headers -Body ([System.Text.Encoding]::UTF8.GetBytes($json)) -ContentType "application/json; charset=utf-8"
}

function Get-ProjectSchema {
    param([hashtable]$Headers)
    $q = 'query($org:String!, $num:Int!) { organization(login: $org) { projectV2(number: $num) { id title url fields(first: 30) { nodes { ... on ProjectV2Field { id name dataType } ... on ProjectV2SingleSelectField { id name dataType options { id name } } ... on ProjectV2IterationField { id name dataType configuration { iterations { id title startDate duration } } } } } items(first: 50) { totalCount nodes { id content { ... on Issue { number title state url nodeId: id } ... on PullRequest { number title state url } } fieldValues(first: 15) { nodes { ... on ProjectV2ItemFieldSingleSelectValue { name optionId field { ... on ProjectV2FieldCommon { name } } } ... on ProjectV2ItemFieldIterationValue { title field { ... on ProjectV2FieldCommon { name } } } } } } } } } }'
    $resp = Invoke-GitHubGraphQL -Query $q -Variables @{ org = $Owner; num = $ProjectNumber } -Headers $Headers
    if ($resp.errors -and $resp.errors.Count -gt 0) {
        $msg = $resp.errors[0].message
        return @{ available = $false; reason = $msg; project = $null }
    }
    $proj = $resp.data.organization.projectV2
    if (-not $proj) {
        return @{ available = $false; reason = "ProjectV2 #$ProjectNumber nao encontrado."; project = $null }
    }
    $statusField = $proj.fields.nodes | Where-Object { $_.name -eq "Status" -and $_.options } | Select-Object -First 1
    $cacheDir = Split-Path -Parent $SchemaCachePath
    if (-not (Test-Path $cacheDir)) { New-Item -ItemType Directory -Path $cacheDir -Force | Out-Null }
    $schemaSnapshot = @{
        updatedAt = (Get-Date).ToString("o")
        projectId = $proj.id
        title = $proj.title
        url = $proj.url
        statusFieldId = if ($statusField) { $statusField.id } else { $null }
        statusOptions = if ($statusField) { $statusField.options } else { @() }
    }
    [System.IO.File]::WriteAllText($SchemaCachePath, ($schemaSnapshot | ConvertTo-Json -Depth 6), [System.Text.UTF8Encoding]::new($false))
    return @{ available = $true; reason = $null; project = $proj; statusField = $statusField }
}

function Set-ProjectItemStatus {
    param(
        [hashtable]$Headers,
        [object]$ProjectSchema,
        [string]$IssueNodeId,
        [string]$TargetStatus
    )
    if (-not $ProjectSchema.available) {
        return @{ synced = $false; note = $ProjectSchema.reason }
    }
    $proj = $ProjectSchema.project
    $statusField = $ProjectSchema.statusField
    if (-not $statusField) {
        return @{ synced = $false; note = "Campo 'Status' nao encontrado no Project #$ProjectNumber." }
    }
    $opt = $statusField.options | Where-Object { $_.name -ieq $TargetStatus } | Select-Object -First 1
    if (-not $opt) {
        $aliasCandidates = switch -Regex ($TargetStatus.ToLowerInvariant()) {
            "^(todo|new|backlog)$" { @("New", "Todo", "Backlog") }
            "^(in progress|in_progress|doing)$" { @("In progress", "In Progress") }
            "^(in review|in_review|review)$" { @("In review", "In Review", "In progress", "In Progress") }
            "^(done|closed|completed)$" { @("Done", "Completed") }
            default { @() }
        }
        foreach ($cand in $aliasCandidates) {
            $opt = $statusField.options | Where-Object { $_.name -ieq $cand } | Select-Object -First 1
            if ($opt) { break }
        }
    }
    if (-not $opt) {
        $avail = ($statusField.options | ForEach-Object { $_.name }) -join ", "
        return @{ synced = $false; note = "Opcao '$TargetStatus' nao existe no Project #$ProjectNumber. Disponiveis: $avail" }
    }

    $existingItem = $proj.items.nodes | Where-Object { $_.content -and $_.content.nodeId -eq $IssueNodeId } | Select-Object -First 1
    $itemId = if ($existingItem) { $existingItem.id } else { $null }
    if (-not $itemId) {
        $addMut = 'mutation($pid:ID!, $cid:ID!) { addProjectV2ItemById(input: { projectId: $pid, contentId: $cid }) { item { id } } }'
        $addResp = Invoke-GitHubGraphQL -Query $addMut -Variables @{ pid = $proj.id; cid = $IssueNodeId } -Headers $Headers
        if ($addResp.errors) {
            return @{ synced = $false; note = ($addResp.errors | ForEach-Object { $_.message }) -join " | " }
        }
        $itemId = $addResp.data.addProjectV2ItemById.item.id
    }

    $updMut = 'mutation($pid:ID!, $iid:ID!, $fid:ID!, $oid:String!) { updateProjectV2ItemFieldValue(input: { projectId: $pid, itemId: $iid, fieldId: $fid, value: { singleSelectOptionId: $oid } }) { projectV2Item { id } } }'
    $updResp = Invoke-GitHubGraphQL -Query $updMut -Variables @{ pid = $proj.id; iid = $itemId; fid = $statusField.id; oid = $opt.id } -Headers $Headers
    if ($updResp.errors) {
        return @{ synced = $false; note = ($updResp.errors | ForEach-Object { $_.message }) -join " | " }
    }
    return @{ synced = $true; itemId = $itemId; status = $opt.name }
}

function Resolve-MilestoneNumber {
    param([hashtable]$Headers, [string]$MilestoneInput)
    if ([string]::IsNullOrWhiteSpace($MilestoneInput)) { return $null }
    if ($MilestoneInput -match "^\d+$") { return [int]$MilestoneInput }
    $milestones = @(Invoke-GitHubRest -Path "/repos/$Owner/$Repo/milestones?state=open&per_page=50" -Headers $Headers)
    $match = $milestones | Where-Object { $_.title -ieq $MilestoneInput -or $_.title -like "*$MilestoneInput*" } | Select-Object -First 1
    if (-not $match) { throw "Milestone nao encontrada: $MilestoneInput" }
    return [int]$match.number
}

function Normalize-StatusLabels {
    param([string[]]$CurrentLabels, [string]$TargetStatus)
    $filtered = $CurrentLabels | Where-Object { $_ -ne "status:todo" -and $_ -ne "status:done" }
    $set = New-Object System.Collections.Generic.List[string]
    foreach ($l in $filtered) { if (-not $set.Contains($l)) { $set.Add($l) } }
    switch -Regex ($TargetStatus.ToLowerInvariant()) {
        "^todo$" {
            if (-not $set.Contains("status:todo")) { $set.Add("status:todo") }
        }
        "^(in progress|in review)$" {
            $set.Remove("backlog") | Out-Null
            if (-not $set.Contains("sprint:active")) { $set.Add("sprint:active") }
        }
        "^done$" {
            if (-not $set.Contains("status:done")) { $set.Add("status:done") }
        }
    }
    return @($set)
}

$headers = Get-GitHubAuthHeader

switch ($Command) {
    "status" {
        $rawIssues = @(Invoke-GitHubRest -Path "/repos/$Owner/$Repo/issues?state=open&per_page=100" -Headers $headers)
        $issues = @($rawIssues | Where-Object { $null -eq $_.pull_request })
        $milestones = @(Invoke-GitHubRest -Path "/repos/$Owner/$Repo/milestones?state=open&per_page=50" -Headers $headers)
        $schema = Get-ProjectSchema -Headers $headers

        $boardSummary = if ($schema.available) {
            @{
                accessible = $true
                title = $schema.project.title
                url = $schema.project.url
                statusOptions = @($schema.statusField.options | ForEach-Object { $_.name })
                totalItems = $schema.project.items.totalCount
                items = @($schema.project.items.nodes | ForEach-Object {
                    $stVal = ($_.fieldValues.nodes | Where-Object { $_.field.name -eq "Status" } | Select-Object -First 1).name
                    @{ number = $_.content.number; title = $_.content.title; state = $_.content.state; boardStatus = $stVal }
                })
            }
        } else {
            @{
                accessible = $false
                url = "https://github.com/orgs/$Owner/projects/$ProjectNumber/views/2"
                note = "Escopo 'read:project'/'project' ausente no token atual para ler o ProjectV2 via GraphQL; REST API de Issues/Labels/Milestones operacional. ($($schema.reason))"
            }
        }

        $out = [PSCustomObject]@{
            repository = "$Owner/$Repo"
            project125 = $boardSummary
            openIssuesCount = @($issues).Count
            openIssues = @($issues | ForEach-Object {
                [PSCustomObject]@{
                    number = $_.number
                    title = $_.title
                    milestone = if ($_.milestone) { $_.milestone.title } else { $null }
                    labels = @($_.labels | ForEach-Object { $_.name })
                    assignees = @($_.assignees | ForEach-Object { $_.login })
                }
            })
            openMilestones = @($milestones | ForEach-Object {
                [PSCustomObject]@{
                    number = $_.number
                    title = $_.title
                    open_issues = $_.open_issues
                    closed_issues = $_.closed_issues
                    due_on = $_.due_on
                }
            })
        }
        $out | ConvertTo-Json -Depth 6
    }

    "create-issue" {
        if ([string]::IsNullOrWhiteSpace($Title)) { throw "-Title e obrigatorio para create-issue." }
        $bodyText = $Body
        if (-not [string]::IsNullOrWhiteSpace($BodyFile)) {
            $bodyText = [System.IO.File]::ReadAllText((Resolve-Path $BodyFile), [System.Text.Encoding]::UTF8)
        }
        $labelList = @()
        if (-not [string]::IsNullOrWhiteSpace($Labels)) {
            $labelList = @($Labels -split "," | ForEach-Object { $_.Trim() } | Where-Object { $_ })
        }
        $labelList = Normalize-StatusLabels -CurrentLabels $labelList -TargetStatus $Status
        $assigneeList = @()
        if (-not [string]::IsNullOrWhiteSpace($Assignees)) {
            $assigneeList = @($Assignees -split "," | ForEach-Object { $_.Trim() } | Where-Object { $_ })
        }
        $payload = @{ title = $Title; body = $bodyText; labels = $labelList }
        if ($assigneeList.Count -gt 0) { $payload["assignees"] = $assigneeList }
        $msNum = Resolve-MilestoneNumber -Headers $headers -MilestoneInput $Milestone
        if ($msNum) { $payload["milestone"] = $msNum }

        $created = Invoke-GitHubRest -Method "POST" -Path "/repos/$Owner/$Repo/issues" -Payload $payload -Headers $headers
        $schema = Get-ProjectSchema -Headers $headers
        $boardRes = Set-ProjectItemStatus -Headers $headers -ProjectSchema $schema -IssueNodeId $created.node_id -TargetStatus $Status

        @{
            ok = $true
            number = $created.number
            url = $created.html_url
            title = $created.title
            labels = @($created.labels.name)
            milestone = if ($created.milestone) { $created.milestone.title } else { $null }
            projectBoard = $boardRes
        } | ConvertTo-Json -Depth 6
    }

    "move" {
        if ($Issue -le 0) { throw "-Issue <numero> e obrigatorio para move." }
        $current = Invoke-GitHubRest -Path "/repos/$Owner/$Repo/issues/$Issue" -Headers $headers
        $newLabels = Normalize-StatusLabels -CurrentLabels @($current.labels.name) -TargetStatus $Status
        $patchPayload = @{ labels = $newLabels }
        if (-not [string]::IsNullOrWhiteSpace($Assignee)) {
            $curAssignees = @($current.assignees.login)
            if ($curAssignees -notcontains $Assignee) { $curAssignees += $Assignee }
            $patchPayload["assignees"] = $curAssignees
        }
        if ($Close) {
            $patchPayload["state"] = "closed"
        }

        $updated = Invoke-GitHubRest -Method "PATCH" -Path "/repos/$Owner/$Repo/issues/$Issue" -Payload $patchPayload -Headers $headers
        if (-not [string]::IsNullOrWhiteSpace($Comment)) {
            Invoke-GitHubRest -Method "POST" -Path "/repos/$Owner/$Repo/issues/$Issue/comments" -Payload @{ body = $Comment } -Headers $headers | Out-Null
        }

        $schema = Get-ProjectSchema -Headers $headers
        $boardRes = Set-ProjectItemStatus -Headers $headers -ProjectSchema $schema -IssueNodeId $updated.node_id -TargetStatus $Status

        @{
            ok = $true
            number = $updated.number
            state = $updated.state
            url = $updated.html_url
            labels = @($updated.labels.name)
            projectBoard = $boardRes
        } | ConvertTo-Json -Depth 6
    }

    "reconcile" {
        $branch = (& git rev-parse --abbrev-ref HEAD 2>$null).Trim()
        $pulls = @(Invoke-GitHubRest -Path "/repos/$Owner/$Repo/pulls?state=open&per_page=50" -Headers $headers)
        $rawClosed = @(Invoke-GitHubRest -Path "/repos/$Owner/$Repo/issues?state=closed&per_page=30" -Headers $headers)
        $closedIssues = @($rawClosed | Where-Object { $null -eq $_.pull_request })
        $schema = Get-ProjectSchema -Headers $headers
        $actions = New-Object System.Collections.Generic.List[object]

        if ($branch -match "^(?:feature|fix|docs|chore)/(\d+)-") {
            $branchIssue = [int]$Matches[1]
            try {
                $cur = Invoke-GitHubRest -Path "/repos/$Owner/$Repo/issues/$branchIssue" -Headers $headers
                if ($cur -and ($null -eq $cur.pull_request)) {
                    $prForIssue = $pulls | Where-Object { $_.head.ref -eq $branch -or $_.body -match "#$branchIssue\b" -or $_.title -match "#$branchIssue\b" } | Select-Object -First 1
                    $target = if ($prForIssue) { "In Review" } else { "In Progress" }
                    if ($DryRun) {
                        $actions.Add(@{ issue = $branchIssue; branch = $branch; plannedStatus = $target; dryRun = $true })
                    } else {
                        $lbls = Normalize-StatusLabels -CurrentLabels @($cur.labels | ForEach-Object { $_.name }) -TargetStatus $target
                        Invoke-GitHubRest -Method "PATCH" -Path "/repos/$Owner/$Repo/issues/$branchIssue" -Payload @{ labels = $lbls } -Headers $headers | Out-Null
                        $boardRes = Set-ProjectItemStatus -Headers $headers -ProjectSchema $schema -IssueNodeId $cur.node_id -TargetStatus $target
                        $actions.Add(@{ issue = $branchIssue; branch = $branch; appliedStatus = $target; projectBoard = $boardRes })
                    }
                }
            } catch {}
        }

        foreach ($ci in $closedIssues) {
            $cLabels = @($ci.labels.name)
            if ($cLabels -contains "status:todo") {
                if ($DryRun) {
                    $actions.Add(@{ issue = $ci.number; reason = "closed_with_status_todo"; plannedStatus = "Done"; dryRun = $true })
                } else {
                    $lbls = Normalize-StatusLabels -CurrentLabels $cLabels -TargetStatus "Done"
                    Invoke-GitHubRest -Method "PATCH" -Path "/repos/$Owner/$Repo/issues/$($ci.number)" -Payload @{ labels = $lbls } -Headers $headers | Out-Null
                    $boardRes = Set-ProjectItemStatus -Headers $headers -ProjectSchema $schema -IssueNodeId $ci.node_id -TargetStatus "Done"
                    $actions.Add(@{ issue = $ci.number; reason = "closed_with_status_todo"; appliedStatus = "Done"; projectBoard = $boardRes })
                }
            }
        }

        @{
            ok = $true
            branch = $branch
            openPullRequests = @($pulls | ForEach-Object { [PSCustomObject]@{ number = $_.number; title = $_.title; head = $_.head.ref } })
            projectAccessible = $schema.available
            actions = $actions.ToArray()
        } | ConvertTo-Json -Depth 6
    }
}
