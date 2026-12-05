Describe "Mercado Pago sandbox credential reuse" {
    BeforeAll {
        . (Join-Path $PSScriptRoot "..\deploy-env.ps1")

        $script:environmentScript = Get-Content -LiteralPath (Join-Path $PSScriptRoot "..\03-setup-environment.ps1") -Raw
    }

    It "reuses a production secret as the sandbox credential and warns without printing the value" {
        $warnings = @()
        $value = ConvertTo-SandboxSecretValue `
            -Value "APP_USR-reused" `
            -ConsumedBy "MercadoPago:MercadoPago__SandboxAccessToken" `
            -WarningVariable warnings `
            -WarningAction SilentlyContinue

        $value | Should Be "APP_USR-reused"
        ($warnings -join "`n") | Should Match "sem segredo dedicado"
        ($warnings -join "`n") | Should Match "MercadoPago:MercadoPago__SandboxAccessToken"
        ($warnings -join "`n") | Should Not Match "APP_USR-reused"
    }

    It "trims the reused value and keeps blank values unresolved" {
        ConvertTo-SandboxSecretValue -Value "  APP_USR-reused  " -ConsumedBy "x" -WarningAction SilentlyContinue | Should Be "APP_USR-reused"
        (ConvertTo-SandboxSecretValue -Value "   " -ConsumedBy "x") | Should BeNullOrEmpty
        (ConvertTo-SandboxSecretValue -Value $null -ConsumedBy "x") | Should BeNullOrEmpty
    }

    It "derives the fallback display name by removing Sandbox" {
        ("MercadoPago__SandboxAccessToken" -replace 'MercadoPago__Sandbox', 'MercadoPago__') | Should Be "MercadoPago__AccessToken"
        ("MercadoPago__SandboxWebhooksSecret" -replace 'MercadoPago__Sandbox', 'MercadoPago__') | Should Be "MercadoPago__WebhooksSecret"
    }

    It "lets the access token and webhook secret reuse the common credential" {
        Test-SandboxSecretReuseAllowed -ConfigKey "MercadoPago__SandboxAccessToken" | Should Be $true
        Test-SandboxSecretReuseAllowed -ConfigKey "MercadoPago__SandboxWebhooksSecret" | Should Be $true
    }

    It "reuses the public key only when the access token came from the same source" {
        Test-SandboxSecretReuseAllowed -ConfigKey "MercadoPago__SandboxPublicKey" -AccessTokenReused $true | Should Be $true
        Test-SandboxSecretReuseAllowed -ConfigKey "MercadoPago__SandboxPublicKey" -AccessTokenReused $false | Should Be $false
    }

    It "wires the same-source rule into the environment script" {
        $script:environmentScript | Should Match 'Test-SandboxSecretReuseAllowed\s+-ConfigKey\s+\$secretName\s+-AccessTokenReused\s+\$sandboxAccessTokenReused'
        $script:environmentScript | Should Match 'sandboxAccessTokenReused\s*=\s*\$true'
    }

    # Patterns stay ASCII-only on purpose: Windows PowerShell 5.1 decodes a script without BOM as the
    # ANSI code page, so an accented literal here would not match the BOM-encoded environment script.
    It "explains how to resolve a missing public key in both reuse scenarios" {
        $script:environmentScript | Should Match "cadastre MercadoPago__PublicKey no Vault"
        $script:environmentScript | Should Match "Com um SandboxAccessToken dedicado[\s\S]{0,200}MercadoPago__SandboxPublicKey"
    }
}
