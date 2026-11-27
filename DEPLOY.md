# Urbeat — Deploy & Operacoes

> **Quem esta aqui pela 1a vez:** leia da secao "Layout no servidor" em diante. Tudo esta em **`/opt/urbeat/`** no host `136.248.115.135`.

---

## Infra atual

**Servidor:** Oracle Cloud Infrastructure `136.248.115.135` (aarch64, Ubuntu 24.04, Docker)
**Dominio:** `urbeat.com.br` (registro.br)
**SSL:** Let's Encrypt, renovacao automatica a cada 12h via certbot sidecar
**Stack:** 9 containers definidos em `/opt/urbeat/docker/docker-compose.yml`

| Container | Imagem | Porta host | Funcao |
|---|---|---|---|
| `urbeat_nginx` | nginx:1.27-alpine | 80, 443 | gateway HTTPS + SPA + proxy `/api` e `/hubs` |
| `urbeat_webapi` | urbeat/webapi:latest (build local) | 5000→8080 | .NET 9 + EF Core + Hangfire + SignalR |
| `urbeat_db` | postgres:16-alpine | 5432 | `UrbeatDb` + `UrbeatLogs` + schema hangfire |
| `urbeat_redis` | redis:7-alpine | 6379 | cache |
| `urbeat_certbot` | certbot/certbot | — | renova SSL automaticamente (loop 12h) |
| `urbeat_prometheus` | prom/prometheus | 9090 | scrape de metricas |
| `urbeat_grafana` | grafana/grafana | 3000 | dashboards |
| `urbeat_nodeexporter` | prom/node-exporter | 9100 | metricas do host |
| `urbeat_postgres_exporter` | postgres-exporter | 9187 | metricas do Postgres |

---

## SSH — acesso e port knocking (obrigatorio)

O SSH do servidor usa **usuario `dexter`** (com sudo) na **porta `2208`** e chave `~/.ssh/id_ed25519` — nao use `ubuntu` nem a porta 22.

A porta SSH e protegida por **port knocking**: envie a sequencia fixa `1230/tcp`, `5688/udp`, `9112/tcp` (nessa ordem) **imediatamente antes de cada** conexao/SSH/SCP, pois a janela aberta e curta. Sem o knocking a conexao falha:

```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135
```

Nos trechos abaixo, quando um bloco comeca com `ssh`, execute antes o `port-knock.ps1` acima. O pipeline automatizado (`deploy-all.ps1` e as etapas `0X-*.ps1`) ja envia o knocking antes de cada SSH/SCP — inclusive o `00-prerequisites-check.ps1`, que dispara o knocking imediatamente antes de cada teste/conexao dependente de SSH (como o teste TCP da porta 2208).

---

## Layout no servidor

```
/opt/urbeat/
├── backend/                    # codigo .NET 9 (espelho do repo local)
│   └── src/
│       ├── Urbeat.Domain/
│       ├── Urbeat.Application/
│       ├── Urbeat.Infrastructure/   ← migrations EF Core aqui
│       └── Urbeat.WebApi/           ← Dockerfile multi-stage aqui
├── frontend/                   # codigo Angular 20 + Dockerfile
├── docker/                     # ⭐ ARQUIVOS DE INFRA (compose, configs)
│   ├── docker-compose.yml      ← orquestracao principal
│   ├── .env                    ← SEGREDOS (nao versionar!)
│   ├── .env.example            ← template
│   ├── init-db/
│   │   └── init.sql            ← cria UrbeatLogs + extensoes
│   ├── nginx/
│   │   ├── nginx.conf          ← config global do nginx
│   │   └── conf.d/
│   │       ├── 00-shared.conf  ← upstream webapi:8080
│   │       ├── 10-http.conf    ← redirect 80→443 + ACME challenge
│   │       └── 20-https.conf   ← vhost HTTPS urbeat.com.br
│   ├── prometheus/
│   │   ├── prometheus.yml
│   │   └── urbeat_custom_metrics.prom
│   └── grafana-urbeat-dashboard.json
└── scripts/
    └── criarDeployOracleCloud/  ← deploy automatizado (Windows)
```

### Volumes Docker (dados persistentes)

| Volume | Conteudo |
|---|---|
| `urbeat_pgdata` | Postgres `UrbeatDb` + `UrbeatLogs` + schema hangfire |
| `urbeat_redis-data` | Redis AOF |
| `urbeat_letsencrypt` | Certificados SSL |
| `urbeat_certbot-webroot` | ACME challenge |
| `urbeat_frontend-assets` | Build do Angular |
| `urbeat_grafana-data` | Dashboards e config Grafana |
| `urbeat_prometheus-data` | TSDB do Prometheus |

---

## Endpoints publicos

| Recurso | URL |
|---|---|
| Site | https://urbeat.com.br |
| Lojas demo | /burguer_do_rafa · /pizza_do_rafa · /sushi_rafa |
| Cadastro vendedor | /cadastro |
| Configurar loja | /configurar-loja |
| Confirmacao email | /confirmacao-email · /confirmar-email |
| API | https://api.urbeat.com.br |
| Health (compatível, verifica dependências) | https://api.urbeat.com.br/health |
| Health liveness (sem PostgreSQL/Redis) | https://api.urbeat.com.br/health/live |
| Health readiness (verifica dependências) | https://api.urbeat.com.br/health/ready |
| Swagger | https://api.urbeat.com.br/swagger |
| Hangfire | https://api.urbeat.com.br/hangfire (Basic Auth — ver `.env`) |
| Grafana | http://136.248.115.135:3000 (SSH tunnel) |
| Prometheus | http://136.248.115.135:9090 (SSH tunnel) |

`/health` mantém o contrato usado pelo healthcheck dos containers e pelos scripts de deploy:
responde `200` quando o processo está saudável ou degradado e `503` quando uma dependência está
indisponível. `/health/live` responde sem consultar PostgreSQL/Redis (probe barato de liveness) e
`/health/ready` executa as mesmas verificações de dependência de `/health`.

---

## Preflight OCI Vault

O pipeline usa o compartimento informado por `OCI_COMPARTMENT_OCID` para localizar o Vault e a chave de criptografia. Para não perder esses valores entre sessões, copie `scripts/criarDeployOracleCloud/configs/oci.local.json.example` para `oci.local.json` no mesmo diretório e preencha o arquivo local. Ele é ignorado pelo Git e carregado automaticamente pelo pipeline; variáveis já definidas na sessão têm precedência:

```powershell
Copy-Item .\scripts\criarDeployOracleCloud\configs\oci.local.json.example .\scripts\criarDeployOracleCloud\configs\oci.local.json
# Edite o arquivo local; não cole os valores neste documento.
.\scripts\criarDeployOracleCloud\validate-pipeline.ps1
```

Para armazenar o contexto fora do repositório, defina `URBEAT_OCI_CONTEXT_FILE` com o caminho de um JSON equivalente.

O nome exibido do Vault pode ser `urbeat`, `Urbeat` ou `UrBeat`; o pipeline compara esses nomes sem diferenciar maiúsculas e minúsculas. O Vault precisa conter uma chave de criptografia habilitada. O pipeline interrompe no `prerequisites` quando o compartimento não está definido, o Vault não é encontrado ou nenhuma chave habilitada é listada.

---

## Dados seed (DemoDataSeeder)

3 lojas × 10 produtos cada, criadas automaticamente no 1o startup se `Stores` estiver vazia.

| Loja | StorePath | Categorias |
|---|---|---|
| Burguer do Rafa | `burguer_do_rafa` | Hamburgueres (4), Porcoes (3), Bebidas (3) |
| Pizza do Rafa | `pizza_do_rafa` | Pizzas Salgadas (6), Pizzas Doces (2), Bebidas (2) |
| Sushi Rafa | `sushi_rafa` | Combinados (3), Sushis e Sashimis (4), Bebidas (3) |

**Sellers de teste:** `rafa@burguer.com` · `rafa@pizza.com` · `rafa@sushi.com` (senha `Teste1234`)
**Customers de teste:** `joao@cliente.com` · `maria@cliente.com` · `carlos@cliente.com` (senha `Teste1234`)
**Admin:** ver `.env` do servidor (`ADMIN_EMAIL` / `ADMIN_PASSWORD`).

---

## Comandos do dia-a-dia

**Importante:** todos os comandos `docker compose ...` devem rodar **com `sudo` dentro de `/opt/urbeat/docker/`** no servidor.

### Status / logs
```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135
cd /opt/urbeat/docker

sudo docker compose ps                              # status de todos
sudo docker compose ps --format "table {{.Service}}\t{{.Status}}"  # formato curto

sudo docker compose logs -f webapi                  # tail backend
sudo docker compose logs -f nginx                   # tail nginx
sudo docker compose logs --since=10m                # ultimos 10min de tudo
sudo docker logs urbeat_webapi --tail 100           # alternativa direta
```

### Restart de um servico
```bash
sudo docker compose restart webapi
sudo docker compose restart nginx
sudo docker compose restart db redis
```

### Recriar 1 container (apos edicao de `.env` ou rebuild de imagem)
```bash
sudo docker compose up -d --force-recreate webapi
```

### Atualizar o codigo a partir da maquina local
```powershell
# Na maquina Windows, do repo root
Set-Location -LiteralPath "scripts\criarDeployOracleCloud"
.\deploy-all.ps1 -Step application -ServerIP "136.248.115.135" -SSHUser "dexter"
```

### Acessar Postgres direto
```bash
sudo docker compose exec db psql -U postgres -d UrbeatDb

# dentro do psql:
\dt                                            # listar tabelas
\d "Stores"                                    # descrever uma tabela
SELECT "Name", "StorePath" FROM "Stores";
SELECT COUNT(*) FROM "Products";
```

### Acessar Redis
```bash
sudo docker compose exec redis redis-cli
KEYS *
```

### Pool de conexoes PostgreSQL
O backend aplica limites explicitos de pool na `ConnectionStrings:DefaultConnection`
antes de entrega-la ao EF Core e ao Hangfire. Cada processo (API e cada worker) tem o
seu proprio pool, portanto o valor nao e global.

| Configuracao | Default | Efeito |
| --- | --- | --- |
| `DB_MAX_POOL_SIZE` / `Database:Pool:MaximumSize` | `10` | maximo de conexoes fisicas por pool/processo |
| `DB_MIN_POOL_SIZE` / `Database:Pool:MinimumSize` | `0` | minimo mantido aberto (0 nao reserva backends ociosos) |

Precedencia: valor explicito de `Maximum Pool Size`/`Minimum Pool Size` na propria
connection string > secao `Database:Pool:*` > variavel `DB_*_POOL_SIZE` > default.
O sink Serilog do banco `UrbeatLogs` usa `DB_LOGS_MAX_POOL_SIZE` (default `4`) e o mesmo
servidor PostgreSQL.

Orcamento com `max_connections=100` (default do PostgreSQL 16, sendo 3 reservadas para
superuser): 3 processos x (10 EF + 10 Hangfire no pior caso) + 3 x 4 (Serilog) + ~2
(exporter) = 74 conexoes no pior caso, deixando ~23 de margem. Nao aumente o pool sem
revisar `max_connections`, o numero de processos e o numero de pools por processo.

```bash
sudo docker compose exec db psql -U postgres -d UrbeatDb -c "SHOW max_connections;"
sudo docker compose exec db psql -U postgres -d UrbeatDb -c \
  "SELECT usename, application_name, state, count(*) FROM pg_stat_activity GROUP BY 1,2,3 ORDER BY 4 DESC;"
```

### Verificar o certificado SSL
```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'echo | openssl s_client -servername urbeat.com.br -connect urbeat.com.br:443 2>/dev/null | openssl x509 -noout -subject -issuer -dates -ext subjectAltName'
```

---

## Backup do Postgres

### Backup manual (recomendado antes de migrations/destrutivas)
```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135
cd /opt/urbeat
mkdir -p backups
TS=$(date +%Y%m%d_%H%M%S)
sudo docker compose --env-file .env -f docker-compose.yml exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  | gzip > backups/UrbeatDb_${TS}.sql.gz
sudo docker compose --env-file .env -f docker-compose.yml exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d UrbeatLogs' \
  | gzip > backups/UrbeatLogs_${TS}.sql.gz
ls -lh backups/
```

## Recriar o banco usando migrations

O banco OCI atual e o ambiente remoto compartilhado de desenvolvimento/homologacao (o sistema ainda nao esta em producao). O WebApi aplica automaticamente as migrations versionadas no startup (`backend/src/Urbeat.WebApi/Program.cs`). Nao use `dotnet ef database update` no servidor.

O procedimento automatizado esta em `scripts/criarDeployOracleCloud/08-rebuild-database.ps1` e sempre cria backup antes de qualquer alteracao:

```powershell
Set-Location -LiteralPath "scripts\criarDeployOracleCloud"

# Somente backup e verificacao, sem recriar o banco
./08-rebuild-database.ps1 -SSHUser dexter -SSHPort 2208 -SSHKeyPath "$env:USERPROFILE\.ssh\id_ed25519"

# Recriacao destrutiva, somente apos validar os arquivos de backup
./08-rebuild-database.ps1 -ResetDatabase -ConfirmReset "RESET URBEAT DATABASE" `
  -SSHUser dexter -SSHPort 2208 -SSHKeyPath "$env:USERPROFILE\.ssh\id_ed25519"
```

Regras:

- A recriacao nao altera, apaga ou rotaciona secrets do OCI Vault.
- O script salva backups em `/opt/urbeat/backups/database-rebuild-<timestamp>/`.
- O reset recria somente o banco da aplicacao; depois reinicia o backend.
- O startup do backend aplica o schema pela cadeia de migrations commitada e executa os seeders previstos.
- O banco de logs e apenas salvo em backup quando existir; nao e apagado automaticamente.
- Depois da migracao, valide `/health`, logs de migration e o total de tabelas antes de importar bairros.

Este servidor e o ambiente compartilhado de desenvolvimento/homologacao, e qualquer reset exige backup validado. O procedimento continua o mesmo quando existir um ambiente de producao real, mas ele deve usar um servidor/banco separado.

### Estado da reconstrução em 2026-08-14

- Backup validado em `/opt/urbeat/backups/database-rebuild-20260814_130826/urbeatdb.sql.gz`.
- Banco da aplicação recriado e WebApi saudável após o startup.
- `__EFMigrationsHistory`: 58 migrations aplicadas.
- `Cities`: 0 registros após o reset.
- `DeliveryNeighborhoods`: 0 registros após o reset.
- A base de bairros de referência está no banco PostgreSQL do ambiente OCI. Antes de um reset, exporte os estados existentes para snapshots CSV e versione-os em `backend/scripts/import/snapshots/bairros_<uf>.csv`; a reconstrução deve restaurar esses CSVs sem consultar a API externa. O CSV pode conter bairros sem geolocalização, mantendo `Latitude` e `Longitude` vazios; valide o total, os geolocalizados e os pendentes. Coordenadas são aproximadas pela primeira rua/CEP encontrada: o e-DNE escolhe a rua alfabeticamente menor dentro do bairro e município, cujo CEP é convertido pela API Brasil Aberto com origem `brasil_aberto_first_street`; quando o Brasil Aberto não retorna um par válido, o Cep Aberto é usado como fallback (se `CEP_ABERTO_API_TOKEN` estiver configurado) com origem `cep_aberto`; o reparador `neighborhood_regeocode.py` ainda tenta o Mapbox Geocoding (se `MAPBOX_API_TOKEN` estiver configurado) com origem `mapbox_geocoding`, e Nominatim é usado apenas como fallback com origem `osm_nominatim`, nunca por centroide municipal. O snapshot é exportado ao final de cada importação ou reparo, após o commit, com escrita atômica. A restauração via CSV preserva vazios e nunca inventa coordenadas.

### Exportar bairros do banco do ambiente OCI

O exportador não consulta Brasil Aberto nem outro serviço externo: ele lê a tabela `DeliveryNeighborhoods` e gera um snapshot por UF. Execute em uma máquina com Python, `psycopg2` e acesso ao PostgreSQL do ambiente OCI. Nunca coloque a senha no repositório ou na documentação.

```bash
cd /opt/urbeat/backend/scripts/import
export URBEAT_DB_HOST=localhost
export URBEAT_DB_PORT=5432
export URBEAT_DB_NAME=UrbeatDb
export URBEAT_DB_USER=postgres
export URBEAT_DB_PASSWORD='use-a-senha-do-ambiente-sem-registrar-em-arquivo-versionado'

# Substitui os snapshots de TODAS as 27 UFs com o estado atual do banco
python3 neighborhood_snapshot.py export-all
```

O `export-all` lê o banco e substitui `snapshots/bairros_<uf>.csv` para todas as
27 UFs (sem append/merge), preservando a escrita atômica: um temporário é
validado antes de substituir o destino. Estados sem registros geram um CSV
válido só com o cabeçalho. Para exportar apenas uma UF, use
`python3 neighborhood_snapshot.py export --uf "<UF>" --file "snapshots/bairros_<uf>.csv"`.

Os CSVs gerados devem ser copiados para `backend/scripts/import/snapshots/` no repositório e revisados antes de qualquer reset. Em 2026-08-14, todas as 27 UFs foram importadas no ambiente OCI e exportadas: 56.580 bairros no total, sendo 53.015 geolocalizados e 3.565 pendentes sem par completo de coordenadas. Estados sem registros produzem um snapshot vazio e devem ser confirmados antes de versionar. Depois do reset, restaure somente os arquivos disponíveis e valide a contagem de `Cities` e `DeliveryNeighborhoods`.

### Substituicao controlada de bairros na importacao

O importador (`brasil_aberto_import.py`) substitui os bairros oficiais de cada
municipio pela lista atual da API Brasil Aberto, preservando os bairros
manuais/customizados (`Source` e `CityId` nulos). Um registro e oficial quando
`Source` tem uma origem conhecida (`brasil_aberto`, `brasil_aberto_cep`,
`brasil_aberto_first_street`, `osm_nominatim`, `openstreetmap`) ou `CityId` esta
preenchido. Oficiais obsoletos (fora da resposta atual) sao removidos; se a API
retornar lista vazia ou a consulta de um municipio falhar, nada e removido. A
substituicao roda em transacao por municipio. Bairros manuais nunca sao apagados
e nomes que conflitam com um manual nao geram duplicata. Apos o processamento,
a geocodificacao e o `export-all` das 27 UFs continuam rodando.

### Restore
```bash
gunzip -c backups/UrbeatDb_20260528_180000.sql.gz \
  | sudo docker compose --env-file /opt/urbeat/.env -f /opt/urbeat/docker-compose.yml exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

---

## SSL — gestao do certificado

### Renovacao manual
```bash
cd /opt/urbeat/docker
sudo docker compose run --rm --entrypoint "" certbot \
  certbot renew --webroot -w /var/www/certbot
sudo docker compose exec nginx nginx -s reload
```

> Renovacao **automatica** ja roda a cada 12h dentro do container `urbeat_certbot`.

### Emitir certificado inicial (se precisar recriar)
```bash
cd /opt/urbeat/docker
sudo docker compose run --rm --entrypoint "" certbot \
  certbot certonly --webroot -w /var/www/certbot \
  --email admin@urbeat.com.br --agree-tos --no-eff-email \
  -d urbeat.com.br -d www.urbeat.com.br -d api.urbeat.com.br
sudo docker compose exec nginx nginx -s reload
```

> Importante: se for recriar o cert, o nginx precisa estar rodando em HTTP (sem HTTPS). Desabilite temporariamente `20-https.conf` antes.

### Inspecionar
```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'sudo ls -la /var/lib/docker/volumes/urbeat_letsencrypt/_data/live/urbeat.com.br/'
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'sudo docker compose -f /opt/urbeat/docker/docker-compose.yml run --rm --entrypoint "" certbot certbot certificates'
```

---

## Rotacionar segredos (`.env`)

```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135
cd /opt/urbeat/docker
sudo nano .env                                  # editar valores
sudo docker compose up -d --force-recreate webapi   # aplicar
```

**Impacto:**
- `JWT_SECRET` → invalida todos os tokens JWT ativos (usuarios precisam logar de novo)
- `ENCRYPTION_KEY` → invalida campos criptografados
- `ROLE_PROMOTION_SIGNING_KEY` → invalida links de promocao de papel ainda pendentes (o dono precisa solicitar novamente). Nao tem valor padrao: API e workers falham ao iniciar se estiver ausente, vazia ou for placeholder.
- `POSTGRES_PASSWORD` → exige restart do container `db` E atualizar a string no `.env`
- `HANGFIRE_PASSWORD` → muda so o basic auth do `/hangfire`
- `ADMIN_PASSWORD` → **NAO altera** o admin ja criado no banco; so vale na 1a seed

Geracao de segredos novos:
```bash
openssl rand -hex 32      # JWT_SECRET, ENCRYPTION_KEY, ROLE_PROMOTION_SIGNING_KEY
openssl rand -hex 12      # HANGFIRE_PASSWORD
```

---

### .env — CUIDADO

- **Apos qualquer reset, restore ou redeploy, verifique se `/opt/urbeat/docker/.env` existe.** Sem ele, Docker Compose usa defaults vazios: SMTP desligado (`LogOnly=true`), JWT fraco, emails nao enviados.
- **Template seguro:** `sudo cp /opt/urbeat/docker/.env.production /opt/urbeat/docker/.env` restaura as configs reais (SMTP OCI, Cloudinary, secrets).

- **Secrets nunca versionados** — `.env` esta no `.gitignore`. O `.env.production` no servidor e a unica copia autoritativa.

### Email (OCI Email Delivery)

- **Remetente:** `contato@urbeat.com.br`
- **Servico:** OCI Email Delivery via SMTP (MailKit `SmtpEmailService` em `Urbeat.Infrastructure/Services/Email/`)
- Porta 587 com STARTTLS (MailKit usa `SecureSocketOptions.StartTls` quando `UseStartTls=true`)
- Credenciais SMTP armazenadas no **OCI Vault** (display name `urbeat`, `Urbeat` ou `UrBeat`, regiao `sa-saopaulo-1`)
- Script de deploy `03-setup-environment.ps1` busca os secrets do vault e gera o `.env`

| Config | Valor |
|---|---|
| `EMAIL_LOGONLY` | `false` |
| `SMTP_HOST` | `smtp.email.sa-saopaulo-1.oci.oraclecloud.com` |
| `SMTP_PORT` | `587` (STARTTLS) |
| `SMTP_USESTARTTLS` | `true` |
| `SMTP_USER` | OCI SMTP username (do vault: `URBEAT_SMTP_USER`) |
| `SMTP_PASS` | OCI SMTP password (do vault: `URBEAT_SMTP_PASSWORD`) |
| `SMTP_FROM` | `contato@urbeat.com.br` |

Mapeamento vault → `.env` em `scripts/criarDeployOracleCloud/configs/secrets-map.json`:

| Secret Vault | Variavel .env |
|---|---|
| `URBEAT_SMTP_HOST` | `SMTP_HOST` |
| `URBEAT_SMTP_PORT` | `SMTP_PORT` |
| `URBEAT_SMTP_USER` | `SMTP_USER` |
| `URBEAT_SMTP_PASSWORD` | `SMTP_PASS` |
| `URBEAT_SMTP_SSL` | convertido para `SMTP_USESTARTTLS` |
| `URBEAT_SMTP_FROM` | `SMTP_FROM` |

### Gerar/atualizar credenciais SMTP

Se o envio falhar com `535 Authentication credentials invalid`:

```bash
# 1. OCI Console → Email Delivery → urbeat.com.br → SMTP Credentials → Generate
# 2. Copiar Username e Password gerados
# 3. Atualizar no vault (via OCI Console ou CLI):
oci vault secret update-base64 --secret-id <ocid> --secret-bundle-content "{""content"":""<base64-da-credencial>""}"
# 4. Rodar deploy para gerar novo .env a partir do vault (o pipeline envia o knocking):
cd scripts/criarDeployOracleCloud
./deploy-all.ps1 -Step environment -ServerIP "136.248.115.135" -SSHUser "dexter"
# 5. Recriar webapi:
pwsh ./port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'sudo docker compose -f /opt/urbeat/docker/docker-compose.yml up -d --force-recreate webapi'
```

### Testar envio de email

Sempre teste enviando para `intfabio@gmail.com`:

```bash
# 1. Verificar configuracao atual
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'sudo docker exec urbeat_webapi printenv | grep -iE "SMTP|EMAIL_LOGONLY"'

# 2. Registrar usuario de teste e disparar email de confirmacao
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'printf '"'"'{"fullName":"Teste","email":"intfabio@gmail.com","password":"Teste1234","phoneNumber":"11999999999"}'"'"' > /tmp/reg.json && curl -sk -X POST https://localhost/api/auth/register/customer -H "Content-Type: application/json" -d @/tmp/reg.json'

# 3. Verificar logs (deve mostrar EMAIL_SENT)
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'sudo docker logs urbeat_webapi --tail 20 2>&1 | grep -iE "EMAIL|email"'

# 4. Se mostrar EMAIL_LOG_ONLY, o .env esta ausente ou EMAIL_LOGONLY=true
# 5. Se mostrar EMAIL_FAILED com 535, as credenciais SMTP do vault estao invalidas — regerar no OCI Console
```

### Recuperacao administrativa (break-glass)

`POST /api/auth/admin/recover-password` vem **desativado por padrao** e nao possui chave padrao.
Ele so responde quando as duas configuracoes abaixo chegam a API; o `docker-compose` as encaminha
pelo anchor compartilhado (`x-backend-environment`), portanto valem para as duas replicas da API e
para os dois workers.

| Secret no OCI Vault (display name exato) | Variavel `.env` | Efeito |
|---|---|---|
| `AdminRecovery__Enabled` | `AdminRecovery__Enabled` | `false` (default) mantem a feature desativada; `true` habilita |
| `AdminRecovery__Key` | `AdminRecovery__Key` | chave de uso unico (32-512 chars); sem fallback funcional |

- `03-setup-environment.ps1` resolve os dois secrets **pelo display name exato**
  (`Resolve-VaultSecretByName`) sem exigir OCID em `configs/secrets-map.json`, e escreve as duas
  linhas no `.env`. O log mostra apenas o nome do secret e se ele foi resolvido — nunca o valor.
- Se um dos dois nao resolver, o pipeline grava `AdminRecovery__Enabled=false` e
  `AdminRecovery__Key=` vazio: o deploy continua e a feature fica desativada/indisponivel.
- Apos uma recuperacao bem-sucedida, publique `AdminRecovery__Enabled=false` no Vault, remova ou
  rotacione `AdminRecovery__Key`, rode `deploy-all.ps1 -Step environment` e recrie a API. Nao
  versione nem cole esses valores em documentos.

### Todas as variaveis (`/opt/urbeat/docker/.env`)

```
POSTGRES_PASSWORD=postgres
JWT_SECRET=…                  # 64 hex chars
ADMIN_EMAIL=admin@urbeat.local
ADMIN_PASSWORD=…              # senha do admin (so no 1o seed)
HANGFIRE_USER=admin
HANGFIRE_PASSWORD=…           # 24 hex chars
ENCRYPTION_KEY=…              # 64 hex chars
ROLE_PROMOTION_SIGNING_KEY=…  # 64 hex chars, dedicada a promocao de papel (sem default)
AdminRecovery__Enabled=false  # break-glass: true apenas durante uma recuperacao manual
AdminRecovery__Key=           # vazio por padrao; preenchido pelo Vault sob demanda
FRONTEND_BASE_URL=https://urbeat.com.br
LETSENCRYPT_EMAIL=admin@urbeat.com.br
GRAFANA_USER=admin
GRAFANA_PASSWORD=admin        # TROCAR!
SMTP_HOST=smtp.email.sa-saopaulo-1.oci.oraclecloud.com
SMTP_PORT=587
SMTP_USER=<oci-smtp-username>
SMTP_PASS=<oci-smtp-password>
SMTP_FROM=contato@urbeat.com.br
EMAIL_LOGONLY=false
```

---

## DNS (registro.br)

Configurar em **registro.br → Painel → DNS → Editar Zona**:

| Tipo | Nome | Valor |
|---|---|---|
| A | `@` (ou vazio) | 136.248.115.135 |
| A | `www` | 136.248.115.135 |
| A | `api` | 136.248.115.135 |

Verificar propagacao:
```bash
dig +short urbeat.com.br @1.1.1.1
dig +short www.urbeat.com.br @1.1.1.1
dig +short api.urbeat.com.br @1.1.1.1
```

---

## Troubleshooting

### "relation X does not exist" (HTTP 500 nas APIs)
Migration EF Core nao rodou no startup. Diagnostico:
```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135
sudo docker logs urbeat_webapi 2>&1 | grep -iE "PendingModel|migration|seed|FATAL" | head -20
```
Se aparecer `PendingModelChangesWarning`, ha mudanca no modelo sem migration. Solucao: gerar nova migration localmente (`dotnet ef migrations add NomeDaMudanca` no `backend/`), commitar, redeploy.

Se for so migration nao aplicada:
```bash
cd /opt/urbeat/docker
sudo docker compose up -d --force-recreate webapi
```

### Certbot nao renova
```bash
sudo docker logs urbeat_certbot --tail 100
# Forcar tentativa imediata:
sudo docker compose run --rm --entrypoint "" certbot \
  certbot renew --webroot -w /var/www/certbot --force-renewal
sudo docker compose exec nginx nginx -s reload
```

### Nginx erro 502 Bad Gateway
```bash
sudo docker compose ps                             # webapi deve estar healthy
sudo docker compose logs --tail 50 webapi
sudo docker compose exec nginx wget -qO- http://webapi:8080/health
```

### Frontend 404 em rotas como `/burguer_do_rafa`
```bash
sudo docker compose exec nginx grep -nA2 try_files /etc/nginx/conf.d/20-https.conf
```
Deve mostrar `try_files $uri $uri/ /index.html;`.

### Porta 80 ocupada (nginx do host)
O Ubuntu pode vir com nginx pre-instalado ocupando a porta 80:
```bash
sudo systemctl stop nginx && sudo systemctl disable nginx
sudo docker compose restart nginx
```

### Reset completo do banco (⚠️ destrutivo)
```bash
cd /opt/urbeat/docker
sudo docker compose down -v                        # apaga TODOS os volumes!
sudo docker compose up -d --build                 # recria do zero (seed roda de novo)
# ⚠️ APOS O RESET, RESTAURE O .ENV:
sudo cp /opt/urbeat/docker/.env.production /opt/urbeat/docker/.env
sudo docker compose up -d --force-recreate webapi  # recriar webapi com as configs corretas
```

### .env ausente ou resetado
Se o `.env` foi perdido (reset, restore, redeploy), os defaults do Docker Compose assumem:
- `EMAIL_LOGONLY=true` → emails nao sao enviados
- `SMTP_HOST=""` → servidor SMTP vazio
- `SMTP_USER=""`, `SMTP_PASS=""` → sem autenticacao
- `JWT_SECRET` fraco → tokens inseguros

```bash
# Diagnosticar
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135
sudo docker exec urbeat_webapi printenv | grep -iE 'EMAIL|SMTP|JWT_SECRET'

# Corrigir
sudo cp /opt/urbeat/docker/.env.production /opt/urbeat/docker/.env
sudo docker compose -f /opt/urbeat/docker/docker-compose.yml up -d --force-recreate webapi
```

### Emails nao estao sendo enviados
Verificar configuracao:
```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135
# 1. Checar se .env existe e tem as variaveis
sudo cat /opt/urbeat/docker/.env | grep -iE 'SMTP|EMAIL_LOGONLY'

# 2. Checar o que o container recebeu
sudo docker exec urbeat_webapi printenv | grep -iE 'EMAIL|SMTP'

# 3. Checar logs de erro de email
sudo docker logs urbeat_webapi 2>&1 | grep -iE 'email|smtp|mail'
```
**Valores esperados:** `Email__LogOnly=false`, `Email__Smtp__Host` configurado (OCI SMTP), `Email__Smtp__Port=587`.

### Limpar imagens antigas (libera disco)
```bash
sudo docker image prune -a -f
sudo docker builder prune -a -f
```

### Espaco em disco
```bash
df -h /
sudo docker system df
```

---

## Acessos rapidos

- **SSH:** rode antes `pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135` e conecte com `ssh -p 2208 dexter@136.248.115.135`
- **App dir:** `/opt/urbeat/docker/`
- **Site:** https://urbeat.com.br
- **Swagger:** https://api.urbeat.com.br/swagger
- **Hangfire:** https://api.urbeat.com.br/hangfire — `admin / <ver .env>`
- **Grafana:** http://136.248.115.135:3000 (SSH tunnel — enviar port knocking antes do tunnel)
- **Prometheus:** http://136.248.115.135:9090 (SSH tunnel — enviar port knocking antes do tunnel)

---

## Hash de senhas (Argon2id)

As senhas de Customer/Seller/Admin usam **Argon2id** (versao 19). Nao existe **pepper** e nenhum
segredo novo deve ser criado no OCI Vault ou no `.env`: o salt e aleatorio por hash e vai gravado
junto do proprio hash, no formato versionado `$urbeat-argon2id$v=1$m=...,t=...,p=...$salt$subkey`.

Parametros iniciais (nao secretos), em `appsettings.json`:

```json
"PasswordHashing": {
  "Argon2id": {
    "MemorySizeKb": 65536,
    "Iterations": 3,
    "DegreeOfParallelism": 2,
    "SaltSizeBytes": 16,
    "HashSizeBytes": 32
  }
}
```

- **Custo esperado:** ~64 MiB de memoria e algumas dezenas de milissegundos por login/registro. O
  custo e por requisicao; mantenha o rate limiting e o lockout existentes.
- **Calibracao:** meca o tempo de login e a memoria livre do `urbeat_webapi`. Se o ambiente nao
  sustentar o custo, reduza primeiro `Iterations` e depois `MemorySizeKb`, respeitando os limites
  validados no startup (memoria minima 8 MiB / maxima 256 MiB, iteracoes 1-10, paralelismo 1-8).
  A aplicacao falha no startup se um valor estiver fora desses limites.
- **Compatibilidade:** hashes PBKDF2/ASP.NET Identity antigos continuam validos e sao regravados em
  Argon2id no primeiro login bem-sucedido. Nao e necessario resetar senhas.
- **Rollback:** os parametros e o algoritmo ficam gravados em cada hash, entao voltar a configuracao
  anterior nao invalida senhas ja migradas; apenas novos hashes passam a usar os parametros
  anteriores. Nao ha migration de banco nem secret a remover.
- **Tokens e PINs:** tokens de confirmacao/promocao/reset usam SHA-256 versionado (`ITokenHasher`) e
  PINs de entrega usam seu hasher dedicado. Nenhum deles passa por Argon2id.
