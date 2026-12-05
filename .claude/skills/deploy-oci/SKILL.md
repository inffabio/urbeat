---
name: deploy-oci
description: Deploys Urbeat to OCI through the local PowerShell pipeline. Use for OCI deployment, release, or production shipping requests.
license: proprietary
metadata:
  author: urbeat
  version: '2.0.0'
---

# OCI Deployment

This skill describes `scripts/criarDeployOracleCloud/`. It does not authorize a remote deployment by itself. Never execute a deployment without an explicit user request.

## Connection Defaults

- Server: configurable with `-ServerIP`; documented value is `136.248.115.135` (the shared development/homologation host — the system is not in production)
- SSH user: `dexter`
- SSH port: `2208`
- SSH key: configurable with `-SSHKeyPath` (default `~/.ssh/id_ed25519`, with an `id_rsa` fallback)
- Every `ssh` call uses `-p $SSHPort`; every `scp` call uses the equivalent `-P $SSHPort` required by OpenSSH.
- Before any SSH or SCP connection, run `scripts/criarDeployOracleCloud/port-knock.ps1` with the fixed sequence `1230/tcp`, `5688/udp`, `9112/tcp` in that order. The prerequisites step invokes the helper; standalone connections must invoke it explicitly first.

## Secrets

`configs/secrets-map.json` contains OCIDs only. Never add passwords, tokens, API keys, connection strings, or secret values to the repository.

Existing OCI Vault secrets are protected configuration. Do not rotate, delete, replace, or rewrite them unless the user explicitly requests that exact change. The normal deployment path reads existing values through their OCIDs; the local secrets file is only needed when the user explicitly chooses to create a missing Vault entry.

The Vault setup script requires `OCI_COMPARTMENT_OCID`, loaded automatically from the ignored `configs/oci.local.json` when present. Copy `configs/oci.local.json.example` once and fill the local file; `URBEAT_OCI_CONTEXT_FILE` can point to a file outside the repository. Session environment variables take precedence. The optional local secrets JSON is supplied with `-SecretsFile` or `URBEAT_VAULT_SECRETS_FILE` only when mapped secrets are missing. Vault display names `urbeat`, `Urbeat`, and `UrBeat` are matched case-insensitively, and the management endpoint is derived from the matched Vault when available. Values are never printed. Do not use `01-cleanup-secrets.ps1` during normal deployment because it schedules secrets for deletion.

Mercado Pago sandbox credentials: the environment step prefers dedicated `MercadoPago__SandboxAccessToken` / `__SandboxPublicKey` / `__SandboxWebhooksSecret` display names. When a dedicated name is absent it reuses the already-provisioned credential (`MercadoPago__AccessToken`, `MercadoPago__WebhooksSecret`) with a warning and never prints the value. The public key may reuse `MercadoPago__PublicKey` only when the access token was also reused, so token and key always come from the same application; with a dedicated `SandboxAccessToken` the key must be dedicated too, because the browser Brick cannot tell test and production keys apart. Do not create or overwrite Vault secrets to satisfy the sandbox — the operator decides that.

Example local invocation with a path outside version control:

```powershell
$env:URBEAT_VAULT_SECRETS_FILE = "C:\secure\urbeat-vault-secrets.local.json"
$env:OCI_COMPARTMENT_OCID = "<compartment-ocid>"
$env:OCI_VAULT_MANAGEMENT_ENDPOINT = "<vault-management-endpoint>"
./deploy-all.ps1 -Step vault -ServerIP "136.248.115.135" -SSHUser dexter -SSHPort 2208 -SSHKeyPath "$env:USERPROFILE\.ssh\id_ed25519"
```

## Safe Order

Run local preflight first:

```powershell
Set-Location -LiteralPath "C:\Projetos\urbeat\scripts\criarDeployOracleCloud"
./validate-pipeline.ps1
```

The master pipeline then runs:

1. `prerequisites`: validates tools, port 80, port 2208, OCI, architecture, Nginx, and sudo.
2. `vault`: creates missing Vault secrets from the ignored local file and writes only OCIDs to `configs/secrets-map.json`.
3. `docker`: installs Docker for aarch64 and adds the configured SSH user to the Docker group.
4. `environment`: retrieves secrets from Vault, creates `/opt/urbeat/downloads/`, and uploads the protected `.env`.
5. `application`: uploads generated configuration and source from the repository root resolved from `$PSScriptRoot`, then builds and starts Compose.
6. `nginx`: installs HTTP-only configuration, creates the downloads location, runs `nginx -t`, and reloads only after a successful test.
7. `ssl`: runs Certbot after HTTP is working, then tests Nginx and reloads it after HTTPS is enabled.
8. `verify`: performs remote health and service checks.

Run all steps with explicit connection parameters:

```powershell
./deploy-all.ps1 -Step all -ServerIP "136.248.115.135" -SSHUser dexter -SSHPort 2208 -SSHKeyPath "$env:USERPROFILE\.ssh\id_ed25519"
```

The master script propagates `SSHUser`, `SSHPort`, and `SSHKeyPath` to every step and resolves child scripts relative to `$PSScriptRoot`, not the current directory.

## Validation And Risks

Run `./validate-pipeline.ps1` before deployment. It parses every PowerShell script, checks that the JSON map contains only Vault secret OCIDs, and rejects fixed repository paths or an `ubuntu` SSH default. It is local and non-destructive.

The pipeline still performs destructive remote operations when invoked: Docker rebuilds, container replacement, Nginx configuration changes, and Vault secret creation. Certificate issuance depends on DNS and HTTP reachability. Secret rotation is intentionally not automated. Review the local secret file and OCI permissions before any remote step.

## Protected Rules For Future Agents

- Do not alter the SSH defaults, deployment order, HTTP-before-SSL sequence, or preflight requirement without explicit user authorization.
- Do not add secret values to tracked files or print them in command output.
- Do not rotate or modify existing Vault secrets as part of a normal deployment or maintenance task.
- Neighborhood CSV snapshots may retain neighborhoods without geolocation with empty Latitude/Longitude fields. Coordinates approximate the first street/CEP found, using e-DNE/CEP first and real sources such as Nominatim only as fallback, never a municipality centroid. Reject partial or invalid pairs; pending neighborhoods are not a fatal publication failure, and CSV restoration preserves empty fields without inventing coordinates.

## Post-Deployment

- Frontend: `https://www.urbeat.com.br` (nginx do host serve a SPA e faz proxy de `/api/`, `/hubs/` e `/downloads/`)
- API: `https://api.urbeat.com.br`
- Health: `https://api.urbeat.com.br/health` (também `/health/live` e `/health/ready`); o vhost do site não publica `/health`, então `https://www.urbeat.com.br/health` cai no `try_files` e devolve o `index.html` da SPA
- Swagger: `https://api.urbeat.com.br/swagger`
