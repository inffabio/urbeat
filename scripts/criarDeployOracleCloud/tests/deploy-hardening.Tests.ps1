Describe "deploy source helpers" {
    BeforeAll {
        . (Join-Path $PSScriptRoot "..\deploy-manifest.ps1")
    }

    It "computes a stable SHA256 for a file" {
        $tmp = [System.IO.Path]::GetTempFileName()
        try {
            [System.IO.File]::WriteAllText($tmp, "urbeat", [System.Text.UTF8Encoding]::new($false))
            (Get-FileSha256 -Path $tmp) | Should Match '^[0-9a-f]{64}$'
        } finally {
            Remove-Item -LiteralPath $tmp -Force
        }
    }

    It "builds a manifest without file contents or secrets" {
        $state = [pscustomobject]@{
            ProjectRoot = "C:\repo"
            Commit      = "abc123"
            Branch      = "main"
            Dirty       = $false
        }

        $manifest = New-DeploymentManifest `
            -SourceState $state `
            -Artifacts @{ backendArchiveSha256 = "deadbeef" } `
            -GeneratedAtUtc "2026-01-01T00:00:00Z"

        $manifest.commit | Should Be "abc123"
        $manifest.branch | Should Be "main"
        $manifest.dirty | Should Be $false
        $manifest.generatedAtUtc | Should Be "2026-01-01T00:00:00Z"
        $manifest.projectRoot | Should Be "C:\repo"
        $manifest.artifacts.backendArchiveSha256 | Should Be "deadbeef"
        ($manifest.PSObject.Properties.Name -contains "content") | Should Be $false
        ($manifest.PSObject.Properties.Name -contains "secret") | Should Be $false
    }

    It "serializes a manifest to disk as UTF-8 without BOM" {
        $state = [pscustomobject]@{
            ProjectRoot = "C:\repo"
            Commit      = "abc123"
            Branch      = "main"
            Dirty       = $true
        }
        $manifest = New-DeploymentManifest -SourceState $state -GeneratedAtUtc "2026-01-01T00:00:00Z"
        $target = Join-Path ([System.IO.Path]::GetTempPath()) ("manifest-" + [guid]::NewGuid() + ".json")
        try {
            Write-DeploymentManifest -Manifest $manifest -Path $target
            $bytes = [System.IO.File]::ReadAllBytes($target)
            $bytes[0] | Should Be ([byte][char]'{')
            (Get-Content -LiteralPath $target -Raw | ConvertFrom-Json).commit | Should Be "abc123"
        } finally {
            Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue
        }
    }
}

Describe "Assert-DeploySource" {
    BeforeAll {
        . (Join-Path $PSScriptRoot "..\deploy-manifest.ps1")
        $script:repo = Join-Path ([System.IO.Path]::GetTempPath()) ("urbeat-git-" + [guid]::NewGuid())
        New-Item -ItemType Directory -Path $script:repo | Out-Null
        & git -C $script:repo init -q
        & git -C $script:repo config user.email "test@example.com"
        & git -C $script:repo config user.name "Urbeat Test"
        Set-Content -LiteralPath (Join-Path $script:repo "a.txt") -Value "hello"
        & git -C $script:repo add -A
        & git -C $script:repo commit -q -m "init"
        $script:head = (& git -C $script:repo rev-parse HEAD).Trim()
    }

    AfterAll {
        Remove-Item -LiteralPath $script:repo -Recurse -Force -ErrorAction SilentlyContinue
    }

    It "blocks a dirty working tree by default" {
        $dirtyFile = Join-Path $script:repo "b.txt"
        Set-Content -LiteralPath $dirtyFile -Value "dirty"
        try {
            { Assert-DeploySource -ProjectRoot $script:repo } | Should Throw "Working tree is dirty"
        } finally {
            Remove-Item -LiteralPath $dirtyFile -Force
        }
    }

    It "allows a dirty working tree with -AllowDirty" {
        $dirtyFile = Join-Path $script:repo "b.txt"
        Set-Content -LiteralPath $dirtyFile -Value "dirty"
        try {
            $state = Assert-DeploySource -ProjectRoot $script:repo -AllowDirty
            $state.Dirty | Should Be $true
            $state.Commit | Should Be $script:head
        } finally {
            Remove-Item -LiteralPath $dirtyFile -Force
        }
    }

    It "rejects a mismatched ExpectedCommit" {
        {
            Assert-DeploySource -ProjectRoot $script:repo -AllowDirty -ExpectedCommit "0000000000000000000000000000000000000000"
        } | Should Throw "does not match git HEAD"
    }

    It "accepts a matching ExpectedCommit" {
        $state = Assert-DeploySource -ProjectRoot $script:repo -ExpectedCommit $script:head
        $state.Commit | Should Be $script:head
        $state.Dirty | Should Be $false
    }
}

Describe "deploy hardening invariants" {
    It "NGINX configuration aborts on upload, remote execution, and reload failures" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\05-configure-nginx.ps1") -Raw
        $content | Should Match 'Failed to upload'
        $content | Should Match 'Failed to install'
        $content | Should Match 'Remote nginx configuration failed'
        $content | Should Match 'systemctl reload nginx'
        $content | Should Match 'nginx -t'
    }

    It "deployment verification treats infrastructure failures as blockers and Grafana as optional" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\07-verify-deployment.ps1") -Raw
        $content | Should Match 'Docker Compose plugin is unavailable'
        $content | Should Match 'NGINX config test: INVALID'
        $content | Should Match 'Redis: Not ready'
        $content | Should Match 'Workers: cannot inspect without Docker'
        $content | Should Match 'optional; not a verification blocker'
    }

    It "requires an exact HTTPS 200 for the public API and inspects worker restart state" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\07-verify-deployment.ps1") -Raw
        $content | Should Match 'check_exact_200 "api\.urbeat\.com\.br \(HTTPS health\)" "https://api\.urbeat\.com\.br/health"'
        $content | Should Match 'expected HTTP 200'
        $content | Should Match '\{\.RestartCount\}'
        $content | Should Match '\{\.State\.Restarting\}'
        $content | Should Match 'crash-looping'
        $content | Should Match 'health.*none.*healthy'
    }

    It "makes the remote Redis PING a deployment gate" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\04-deploy-application.ps1") -Raw
        $content | Should Match 'redis-cli PING'
        $content | Should Match "grep -q '\^PONG\$'"
        $content | Should Match 'Redis indispon.*abortando deploy'
        $content | Should Match 'exit 1'
    }

    It "does not report relational startup green after mandatory seeding failure" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\..\..\backend\src\Urbeat.WebApi\Program.cs") -Raw
        $content | Should Match 'if \(dbContext\.Database\.IsRelational\(\)\)'
        $content | Should Match 'LogError\(exception, "Mandatory relational startup seeding failed; aborting startup\."\)'
        $content | Should Match 'catch \(Exception exception\)[\s\S]*?LogError\(exception, "Mandatory relational startup seeding failed; aborting startup\."\)[\s\S]*?throw;'
        ($content -match 'LogWarning\(exception, "Seeding skipped') | Should Be $false
    }

    It "deployment verification checks PostgreSQL with dynamic pg_isready credentials only" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\07-verify-deployment.ps1") -Raw

        $content | Should Match 'docker exec urbeat-postgres sh -c ''pg_isready -U "\$POSTGRES_USER" -d "\$POSTGRES_DB"'''
        ($content -match 'pg_isready\s+-U\s+postgres\s+-d\s+UrbeatDb') | Should Be $false
    }

    It "does not count PostgreSQL tables or use nested quoting in the readiness check" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\07-verify-deployment.ps1") -Raw
        $postgresqlSection = [regex]::Match($content, '(?s)# PostgreSQL\r?\n(.*?)(?=\r?\n# Redis and workers)').Groups[1].Value

        $postgresqlSection | Should Not Match 'TABLE_COUNT'
        $postgresqlSection | Should Not Match '\bpsql\b'
        $postgresqlSection | Should Not Match ([string][char]39 + [string][char]34 + [string][char]39 + [string][char]34 + [string][char]39)
    }

    It "uploads a syntactically valid verification shell script without nested single-quote escaping" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\07-verify-deployment.ps1") -Raw
        $match = [regex]::Match($content, '(?s)\$verifyScript = @''\r?\n(.*?)\r?\n''@')
        $match.Success | Should Be $true

        $verifyScript = $match.Groups[1].Value
        $nestedQuote = [string][char]39 + [string][char]34 + [string][char]39 + [string][char]34 + [string][char]39
        $verifyScript | Should Not Match $nestedQuote
        ($verifyScript -match "sh -c '[^\r\n]*tr -d ' '") | Should Be $false

        $bash = Get-Command bash -ErrorAction SilentlyContinue
        if ($null -eq $bash) {
            return
        }
        & $bash.Source --version 2>$null | Out-Null
        if ($LASTEXITCODE -ne 0) {
            return
        }

        $tempScript = Join-Path ([System.IO.Path]::GetTempPath()) ("verify-" + [guid]::NewGuid() + ".sh")
        try {
            [System.IO.File]::WriteAllText($tempScript, ($verifyScript -replace "`r`n", "`n"), [System.Text.UTF8Encoding]::new($false))
            & $bash.Source -n $tempScript 2>$null
            $LASTEXITCODE | Should Be 0
        } finally {
            Remove-Item -LiteralPath $tempScript -Force -ErrorAction SilentlyContinue
        }
    }

    It "does not leak PowerShell escape backticks into the final bash status checks" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\07-verify-deployment.ps1") -Raw

        $content | Should Match '(?m)^if \[ "\$verification_failed" -ne 0 \]; then$'
        $content | Should Match '(?m)^exit "\$verification_failed"$'
        $content | Should Not Match '(?m)^if \[ "`\$verification_failed" -ne 0 \]; then$'
        $content | Should Not Match '(?m)^exit "`\$verification_failed"$'
        $content | Should Match 'status=`\$\?; rm -f /tmp/verify\.sh; exit `\$status'
    }

    It "pipeline validation fails when no YAML validator is available" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\validate-pipeline.ps1") -Raw
        $content | Should Match 'No YAML validator available'
        $content | Should Match 'Ruby/Psych'
    }

    It "OCI application step accepts AllowDirty and ExpectedCommit" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\04-deploy-application.ps1") -Raw

        $content | Should Match '\[switch\]\$AllowDirty'
        $content | Should Match '\[string\]\$ExpectedCommit'
    }

    It "OCI application step validates the source and writes a manifest" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\04-deploy-application.ps1") -Raw

        $content | Should Match 'Assert-DeploySource'
        $content | Should Match 'Get-FileSha256'
        $content | Should Match 'deployment-manifest\.json'
        $content | Should Match 'New-DeploymentManifest'
    }

    It "OCI application compose splits the API from Hangfire workers on a shared image" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\04-deploy-application.ps1") -Raw
        $match = [regex]::Match($content, '(?s)\$dockerCompose = @''\r?\n(.*?)\r?\n''@')
        $match.Success | Should Be $true

        $compose = $match.Groups[1].Value
        $compose | Should Match 'image:\s*urbeat/backend:latest'
        $compose | Should Match '(?m)^  worker-business:'
        $compose | Should Match '(?m)^  worker-communications:'

        $backendBlock = [regex]::Match($compose, '(?ms)^  backend:\r?\n(.*?)(?=^  \S|\z)').Groups[1].Value
        $businessBlock = [regex]::Match($compose, '(?ms)^  worker-business:\r?\n(.*?)(?=^  \S|\z)').Groups[1].Value
        $communicationsBlock = [regex]::Match($compose, '(?ms)^  worker-communications:\r?\n(.*?)(?=^  \S|\z)').Groups[1].Value

        $backendBlock | Should Match 'Hangfire__Role:\s*"Web"'
        $backendBlock | Should Match 'Outbox__WorkerEnabled:\s*"false"'
        $businessBlock | Should Match 'image:\s*urbeat/backend:latest'
        $businessBlock | Should Match 'Hangfire__Role:\s*"Business"'
        $businessBlock | Should Match 'Outbox__WorkerEnabled:\s*"true"'
        $communicationsBlock | Should Match 'image:\s*urbeat/backend:latest'
        $communicationsBlock | Should Match 'Hangfire__Role:\s*"Communications"'
        $communicationsBlock | Should Match 'Outbox__WorkerEnabled:\s*"true"'
        $businessBlock | Should Match 'entrypoint:\s*\["dotnet",\s*"/app/worker/Urbeat\.Worker\.dll"\]'
        $communicationsBlock | Should Match 'entrypoint:\s*\["dotnet",\s*"/app/worker/Urbeat\.Worker\.dll"\]'
        ($businessBlock -match '(?m)^\s+ports:') | Should Be $false
        ($communicationsBlock -match '(?m)^\s+ports:') | Should Be $false
    }

    It "OCI application compose pins the Redis image and disables RDB snapshots" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\04-deploy-application.ps1") -Raw
        $match = [regex]::Match($content, '(?s)\$dockerCompose = @''\r?\n(.*?)\r?\n''@')
        $match.Success | Should Be $true

        $compose = $match.Groups[1].Value
        $redisBlock = [regex]::Match($compose, '(?ms)^  redis:\r?\n(.*?)(?=^  \S|\z)').Groups[1].Value

        $redisBlock | Should Match 'image:\s*redis:7\.4\.12-alpine'
        ($redisBlock -match 'image:\s*redis:7-alpine') | Should Be $false
        $redisBlock | Should Match '"--appendonly",\s*"yes"'
        $redisBlock | Should Match '"--save",\s*""'
    }

    It "OCI application compose forwards the role promotion signing key to every backend service" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\04-deploy-application.ps1") -Raw
        $match = [regex]::Match($content, '(?s)\$dockerCompose = @''\r?\n(.*?)\r?\n''@')
        $match.Success | Should Be $true

        $compose = $match.Groups[1].Value
        $anchor = [regex]::Match($compose, '(?ms)^x-backend-environment: &backend-environment[ \t]*\r?\n(.*?)(?=^\S)')

        $anchor.Success | Should Be $true
        $anchor.Groups[1].Value | Should Match 'RolePromotionChallenge__SigningKey:\s*\$\{ROLE_PROMOTION_SIGNING_KEY\}'
        ($anchor.Groups[1].Value -match '\$\{ROLE_PROMOTION_SIGNING_KEY:-') | Should Be $false
        ([regex]::Matches($compose, '(?m)^[ \t]*<<:[ \t]*\*backend-environment[ \t]*\r?$')).Count | Should Be 4
    }

    It "OCI application compose forwards the frontend base URL to every backend service" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\04-deploy-application.ps1") -Raw
        $match = [regex]::Match($content, '(?s)\$dockerCompose = @''\r?\n(.*?)\r?\n''@')
        $match.Success | Should Be $true

        $compose = $match.Groups[1].Value
        $anchor = [regex]::Match($compose, '(?ms)^x-backend-environment: &backend-environment[ \t]*\r?\n(.*?)(?=^\S)')

        $anchor.Success | Should Be $true
        $anchor.Groups[1].Value | Should Match 'EmailConfirmation__FrontendBaseUrl:\s*\$\{FRONTEND_BASE_URL'
        ($anchor.Groups[1].Value -match 'EmailConfirmation__FrontendBaseUrl:[^\r\n]*localhost') | Should Be $false
    }

    It "OCI environment step writes the role promotion signing key to the generated .env" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\03-setup-environment.ps1") -Raw

        $content | Should Match '(?m)^ROLE_PROMOTION_SIGNING_KEY=\$\(\$envVars\[''ROLE_PROMOTION_SIGNING_KEY''\]\)\r?$'
        $content | Should Match '(?ms)if \(\[string\]::IsNullOrWhiteSpace\(\$envVars\[''ROLE_PROMOTION_SIGNING_KEY''\]\)\)[\s\S]*?exit 1'
    }

    It "internal deploy accepts AllowDirty and ExpectedCommit" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\..\deploy-internal.ps1") -Raw

        $content | Should Match '\[switch\]\$AllowDirty'
        $content | Should Match '\[string\]\$ExpectedCommit'
        $content | Should Match 'Assert-DeploySource'
        $content | Should Match 'deployment-manifest\.json'
    }

    It "internal deploy no longer commits or pushes git" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\..\deploy-internal.ps1") -Raw

        ($content -match 'git push origin master') | Should Be $false
        ($content -match 'git commit') | Should Be $false
    }

    It "OCI application step aborts when a configuration upload fails" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\04-deploy-application.ps1") -Raw

        $content | Should Match 'Failed to upload \$FileName'
        $content | Should Match 'Failed to install \$FileName'
        $content | Should Match 'Remove-Item -LiteralPath \$tempFile -Force'
    }

    It "deploy-all exposes and forwards the hardening parameters to the application step" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\deploy-all.ps1") -Raw

        $content | Should Match '\[switch\]\$AllowDirty'
        $content | Should Match '\[string\]\$ExpectedCommit'
        $content | Should Match '\$applicationParams'
        $content | Should Match '-ExtraParams'
        $content | Should Match '-eq\s+["'']application["'']'
    }

    It "internal deploy validates the source before the first remote command" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\..\deploy-internal.ps1") -Raw

        $validateIndex = $content.IndexOf("Assert-DeploySource")
        $firstCall = [regex]::Match($content, '(?m)^\s*Invoke-Ssh\s+')
        $mkdirIndex = $content.IndexOf("mkdir -p `$RemoteRoot")

        ($validateIndex -ge 0) | Should Be $true
        ($firstCall.Success) | Should Be $true
        ($validateIndex -lt $firstCall.Index) | Should Be $true
        ($validateIndex -lt $mkdirIndex) | Should Be $true
    }

    It "internal deploy does not bump or rewrite version files" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\..\deploy-internal.ps1") -Raw

        ($content -match 'package\.json') | Should Be $false
        ($content -match 'landing-page\.component\.ts') | Should Be $false
        ($content -match 'Set-Content') | Should Be $false
        ($content -match 'ConvertTo-Json') | Should Be $false
        ($content -match 'newVersion') | Should Be $false
    }

    It "internal deploy requires a deployment manifest (no skip-upload escape hatch)" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\..\deploy-internal.ps1") -Raw

        ($content -match '\$SkipUpload') | Should Be $false
        $content | Should Match 'New-DeploymentManifest'
        $content | Should Match 'Write-DeploymentManifest'
        $content | Should Match 'scp[^\r\n]*deployment-manifest\.json'
        $content | Should Match 'Get-FileSha256 -Path \$tarball'
        ($content.IndexOf("tar -czf") -lt $content.IndexOf("New-DeploymentManifest")) | Should Be $true
    }

    It "internal deploy fails when the remote manifest cannot be installed" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\..\deploy-internal.ps1") -Raw

        $content | Should Match 'mv _incoming/deployment-manifest\.json \./deployment-manifest\.json'
        $content | Should Match 'test -s \./deployment-manifest\.json'
        ($content.IndexOf("mv _incoming/deployment-manifest.json ./deployment-manifest.json") -lt $content.IndexOf("test -s ./deployment-manifest.json")) | Should Be $true
        ($content -match 'deployment-manifest\.json\s+\./deployment-manifest\.json\s+2>/dev/null\s*\|\|\s*true') | Should Be $false
    }

    It "internal deploy verifies the .env.production upload" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\..\deploy-internal.ps1") -Raw

        $content | Should Match 'scp[^\r\n]*\.env\.production'
        $content | Should Match 'scp do \.env\.production falhou'
    }

    It "internal deploy does not disable SSH host key checking" {
        $content = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\..\deploy-internal.ps1") -Raw

        ($content -match 'StrictHostKeyChecking=no') | Should Be $false
        $content | Should Match 'StrictHostKeyChecking=accept-new'
    }
}
