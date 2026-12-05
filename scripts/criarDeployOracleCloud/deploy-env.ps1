<#
.SYNOPSIS
    Helpers that translate Vault environment secrets into backend configuration.
#>

# JwtOptions binds Jwt:ExpirationMinutes. The Vault secret keeps its historical
# "expiry hours" semantics, so convert hours to minutes exactly once here instead
# of emitting the unmatched Jwt__ExpiryHours key.
function ConvertTo-JwtExpirationMinutes {
    param(
        [Parameter(Mandatory = $false)]
        [AllowNull()]
        [object]$Hours
    )

    $parsedHours = 0
    if ([int]::TryParse(([string]$Hours).Trim(), [ref]$parsedHours) -and $parsedHours -gt 0) {
        return $parsedHours * 60
    }

    return 24 * 60
}

# Sandbox do Mercado Pago: quando o Vault não tem o segredo de display Sandbox*, reaproveita a
# credencial já cadastrada — ambientes cujo único jogo de credenciais é o de teste continuam
# funcionando sem duplicar segredo no Vault. O valor apenas é lido: nunca é impresso, e vazio
# continua "não resolvido" para que o deploy falhe fechado.
function ConvertTo-SandboxSecretValue {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $false)]
        [AllowNull()]
        [AllowEmptyString()]
        [object]$Value,

        [Parameter(Mandatory = $true)]
        [string]$ConsumedBy
    )

    $trimmed = ([string]$Value).Trim()
    if ([string]::IsNullOrWhiteSpace($trimmed)) {
        return $null
    }

    Write-Warning "Sandbox do Mercado Pago sem segredo dedicado: $ConsumedBy usará a credencial de produção já cadastrada no Vault."
    return $trimmed
}

# Reuso da Public Key só é seguro quando o Access Token veio da mesma origem: o Payment Brick no
# navegador precisa da chave do MESMO ambiente do token, e as chaves de teste e produção têm o mesmo
# prefixo APP_USR — a origem não é verificável por código. Access Token e segredo de webhook não têm
# essa restrição (o webhook aceita a assinatura dos dois ambientes).
function Test-SandboxSecretReuseAllowed {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ConfigKey,

        [Parameter(Mandatory = $false)]
        [bool]$AccessTokenReused = $false
    )

    if ($ConfigKey -eq "MercadoPago__SandboxPublicKey") {
        return $AccessTokenReused
    }

    return $true
}

# AdminRecovery:Enabled binds to a boolean switch that is disabled by default. The Vault display
# name AdminRecovery__Enabled may hold "true"/"false"; anything else (missing, empty, unrelated
# text) keeps the break-glass endpoint disabled instead of failing the deployment.
function ConvertTo-AdminRecoveryEnabledValue {
    param(
        [Parameter(Mandatory = $false)]
        [AllowNull()]
        [object]$Value
    )

    $parsed = $false
    if ([bool]::TryParse(([string]$Value).Trim(), [ref]$parsed)) {
        return $(if ($parsed) { 'true' } else { 'false' })
    }

    return 'false'
}
