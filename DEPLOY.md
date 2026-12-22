# urbeat — Deploy & Operações

> **Quem está aqui pela 1ª vez:** leia "Layout no servidor" em diante. Tudo vive em **`/opt/urbeat/`** no host `136.248.115.135` — **não** em `/opt/urbeat/docker/`.
>
> Este servidor é o ambiente **compartilhado de desenvolvimento/homologação**. O sistema ainda **não está em produção**: trate-o como ambiente de trabalho, não como produção de clientes.

---

## Infra atual

**Servidor:** Oracle Cloud Infrastructure `136.248.115.135` (aarch64, Ubuntu 24.04, Docker)
**Domínio:** `urbeat.com.br` (registro.br)
**SSL:** Let's Encrypt com o plugin nginx do **certbot do host**; renovação pelo `certbot.timer` do systemd
**Nginx:** roda **no host** (`systemctl reload nginx`), não em container
**Stack:** 9 containers definidos em `/opt/urbeat/docker-compose.yml`, gerado por `scripts/criarDeployOracleCloud/04-deploy-application.ps1`

| Serviço | Container | Imagem | Porta host | Função |
|---|---|---|---|---|
| `postgres` | `urbeat-postgres` | postgres:16-alpine | `127.0.0.1:5432` | `UrbeatDb` + `UrbeatLogs` + schema Hangfire |
| `redis` | `urbeat-redis` | redis:7.4.12-alpine | — (só na rede interna) | cache + backplane SignalR (`--appendonly yes`, `--save ""`: AOF sem snapshots RDB) |
| `backend` | `urbeat-backend` | urbeat/backend:latest | `127.0.0.1:5001`→`5000` | API réplica 1, `Hangfire:Role=Web` |
| `backend-replica-2` | `urbeat-backend-2` | urbeat/backend:latest | `127.0.0.1:5002`→`5000` | API réplica 2, `Hangfire:Role=Web` |
| `worker-business` | `urbeat-worker-business` | urbeat/backend:latest | — | Outbox/jobs `business` |
| `worker-communications` | `urbeat-worker-communications` | urbeat/backend:latest | — | Outbox `communications` (e-mail/WhatsApp) |
| `frontend` | `urbeat-frontend-build` | urbeat/frontend:latest | — | run-once: compila o Angular para `./frontend-dist` |
| `prometheus` | `urbeat-prometheus` | prom/prometheus | `127.0.0.1:9090` | scrape de métricas |
| `grafana` | `urbeat-grafana` | grafana/grafana | `127.0.0.1:3000` | dashboards |

O nginx do host publica `80/443`, serve a SPA e faz proxy de `/api`, `/hubs`, `/health*`, `/swagger`, `/hangfire`, `/metrics` e `/downloads` para o upstream `urbeat_api` (`127.0.0.1:5001` + `127.0.0.1:5002`, `least_conn`).

O `docker/docker-compose.yml` versionado no repositório é o stack de referência local/dev (13 serviços, containers com underscore, API em `8080` exposto em `5001/5002`). **Ele não é o que o pipeline OCI implanta** — o pipeline gera o próprio compose, listado acima, com `ASPNETCORE_URLS=http://+:5000` e nomes de container com hífen.

---

## SSH — acesso e port knocking (obrigatório)

O SSH do servidor usa **usuário `dexter`** (com sudo) na **porta `2208`** e chave `~/.ssh/id_ed25519` — não use `ubuntu` nem a porta 22.

A porta SSH é protegida por **port knocking**: envie a sequência fixa `1230/tcp`, `5688/udp`, `9112/tcp` (nessa ordem) **imediatamente antes de cada** conexão/SSH/SCP, pois a janela aberta é curta. Sem o knocking a conexão falha:

```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135
```

Nos trechos abaixo, quando um bloco começa com `ssh`, execute antes o `port-knock.ps1` acima. O pipeline automatizado (`deploy-all.ps1` e as etapas `0X-*.ps1`) já envia o knocking antes de cada SSH/SCP — inclusive o `00-prerequisites-check.ps1`, que dispara o knocking imediatamente antes de cada teste/conexão dependente de SSH (como o teste TCP da porta 2208).

---

## Layout no servidor

```
/opt/urbeat/
├── docker-compose.yml            # gerado e enviado por 04-deploy-application.ps1
├── .env                          # SEGREDOS, gerado por 03-setup-environment.ps1 a partir do Vault
├── deployment-manifest.json      # commit, branch, dirty, generatedAtUtc, projectRoot, SHA256 dos artefatos
├── configs/
│   ├── postgres/init.sql         # cria UrbeatLogs + extensões
│   ├── prometheus/prometheus.yml
│   └── grafana/provisioning/datasources/
├── backend/                      # código .NET 9 extraído do pacote do deploy
├── frontend/                     # código Angular 20 + Dockerfile
├── frontend-dist/                # assets do Angular (bind mount ./frontend-dist:/shared)
├── downloads/                    # servido pelo nginx em /downloads/ (print agent)
└── backups/                      # deploy-<UTC>/ e database-rebuild-<timestamp>/
```

O nginx do host fica fora dessa árvore, em `/etc/nginx/sites-available/`: `urbeat-frontend.conf`, `urbeat-api.conf` e `urbeat-monitoring.conf` (criados por `05-configure-nginx.ps1`).

### Volumes Docker (dados persistentes)

| Volume | Conteúdo |
|---|---|
| `postgres-data` | Postgres `UrbeatDb` + `UrbeatLogs` + schema Hangfire |
| `redis-data` | Redis AOF (snapshots RDB desabilitados) |
| `grafana-data` | Dashboards e config Grafana |
| `prometheus-data` | TSDB do Prometheus |

Não existem volumes de certificado/ACME nem de assets do frontend: os certificados ficam no `/etc/letsencrypt` do host (certbot do sistema) e o Angular é um bind mount (`./frontend-dist`).

---

## Endpoints públicos

| Recurso | URL |
|---|---|
| Site | https://urbeat.com.br |
| Lojas demo | /burguer_do_rafa · /pizza_do_rafa · /sushi_rafa |
| Cadastro vendedor | /cadastro |
| Configurar loja | /configurar-loja |
| Confirmação email | /confirmacao-email · /confirmar-email |
| API | https://api.urbeat.com.br |
| Health (compatível, verifica dependências) | https://api.urbeat.com.br/health |
| Health liveness (sem PostgreSQL/Redis) | https://api.urbeat.com.br/health/live |
| Health readiness (verifica dependências) | https://api.urbeat.com.br/health/ready |
| Swagger | https://api.urbeat.com.br/swagger |
| Métricas Prometheus | https://api.urbeat.com.br/metrics |
| Hangfire | https://api.urbeat.com.br/hangfire (Basic Auth — ver aviso abaixo) |
| Grafana | túnel SSH para `localhost:3000` (o compose só publica em `127.0.0.1`) |
| Prometheus | túnel SSH para `localhost:9090` (idem) |

A vhost `api.urbeat.com.br` do nginx do host faz proxy de tudo para o upstream `urbeat_api`, com
blocos `location =` próprios só para `/health`, `/health/ready`, `/health/live` e `/swagger` (um
prefixo `/health` reescreveria `/health/ready` e `/health/live`). `/metrics` e `/hangfire` caem no
`location /` e por isso ficam alcançáveis pela URL pública da API: trate-os como superfície
administrativa, não como endpoints públicos de propósito.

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

3 lojas × 10 produtos cada, criadas automaticamente no 1º startup se `Stores` estiver vazia.

| Loja | StorePath | Categorias |
|---|---|---|
| Burguer do Rafa | `burguer_do_rafa` | Hambúrgueres (4), Porções (3), Bebidas (3) |
| Pizza do Rafa | `pizza_do_rafa` | Pizzas Salgadas (6), Pizzas Doces (2), Bebidas (2) |
| Sushi Rafa | `sushi_rafa` | Combinados (3), Sushis e Sashimis (4), Bebidas (3) |

**Sellers de teste:** `rafa@burguer.com` · `rafa@pizza.com` · `rafa@sushi.com` (senha `Teste1234`)
**Customers de teste:** `joao@cliente.com` · `maria@cliente.com` · `carlos@cliente.com` (senha `Teste1234`)
**Admin:** criado pelo `AdminUserSeeder` a partir da configuração `AdminSeed` (ver aviso abaixo).

> ⚠️ **Lacuna conhecida no compose gerado:** `04-deploy-application.ps1` não encaminha
> `AdminSeed__*`, `Hangfire__Dashboard*` nem `Encryption__Key`. No OCI, portanto, valem os
> defaults de código, não o Vault: o admin vem de `AdminSeed` em
> `backend/src/Urbeat.WebApi/appsettings.json` e o Basic Auth do Hangfire cai no fallback
> `Hangfire:DashboardUser`/`Hangfire:DashboardPassword` de `backend/src/Urbeat.WebApi/Program.cs`
> (que não está definido em lugar nenhum). Trate o admin e o dashboard como credenciais de
> homologação e não reutilize essas senhas em nenhum ambiente real. Corrigir isso é uma mudança de
> pipeline, não de documentação.

---

## Comandos do dia-a-dia

**Importante:** todos os comandos `docker compose ...` devem rodar **com `sudo` dentro de `/opt/urbeat/`** no servidor.

### Status / logs
```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135
cd /opt/urbeat

sudo docker compose ps                              # status de todos
sudo docker compose ps --format "table {{.Service}}\t{{.Status}}"  # formato curto

sudo docker compose logs -f backend                 # tail da API réplica 1
sudo docker compose logs -f backend-replica-2       # tail da réplica 2
sudo docker compose logs -f worker-business         # jobs/outbox business
sudo docker compose logs --since=10m                # últimos 10min de tudo
sudo docker logs urbeat-backend --tail 100          # alternativa direta
sudo tail -f /var/log/nginx/error.log               # nginx do host
```

### Restart de um serviço
```bash
sudo docker compose restart backend backend-replica-2
sudo systemctl reload nginx                         # nginx roda no host
sudo docker compose restart postgres redis
```

### Recriar 1 container (após edição de `.env` ou rebuild de imagem)
```bash
sudo docker compose up -d --force-recreate backend backend-replica-2
```

### Atualizar o código a partir da máquina local
```powershell
# Na máquina Windows, do repo root
Set-Location -LiteralPath "scripts\criarDeployOracleCloud"
.\deploy-all.ps1 -Step application -ServerIP "136.248.115.135" -SSHUser "dexter"
```

### Acessar Postgres direto
```bash
sudo docker compose exec postgres psql -U postgres -d UrbeatDb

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

### Pool de conexões PostgreSQL
O backend aplica limites explícitos de pool na `ConnectionStrings:DefaultConnection`
antes de entregá-la ao EF Core e ao Hangfire. Cada processo (API e cada worker) tem o
seu próprio pool, portanto o valor não é global.

| Configuração | Default | Efeito |
| --- | --- | --- |
| `DB_MAX_POOL_SIZE` / `Database:Pool:MaximumSize` | `10` | máximo de conexões físicas por pool/processo |
| `DB_MIN_POOL_SIZE` / `Database:Pool:MinimumSize` | `0` | mínimo mantido aberto (0 não reserva backends ociosos) |
| `DB_LOGS_MAX_POOL_SIZE` | `1` | pool do sink Serilog para `UrbeatLogs`, por processo |

Precedência: valor explícito de `Maximum Pool Size`/`Minimum Pool Size` na própria
connection string > seção `Database:Pool:*` > variável `DB_*_POOL_SIZE` > default.

Orçamento da topologia real (2 APIs + 2 workers): `4 × 2 pools × 10 = 80` no banco principal,
`4 × 1 = 4` no banco de logs, mais ~6 reservadas para observação/manutenção → **90**.
O orçamento detalhado e o cálculo estão em `docs/operacoes/api-replicas-load-test.md`.
Não aumente o pool sem revisar `max_connections`, o número de processos e o número de pools por processo.

```bash
sudo docker compose exec postgres psql -U postgres -d UrbeatDb -c "SHOW max_connections;"
sudo docker compose exec postgres psql -U postgres -d UrbeatDb -c \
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

O banco OCI atual é o ambiente remoto compartilhado de desenvolvimento/homologação (o sistema ainda não está em produção). O WebApi aplica automaticamente as migrations versionadas no startup (`backend/src/Urbeat.WebApi/Program.cs`). Não use `dotnet ef database update` no servidor.

O procedimento automatizado está em `scripts/criarDeployOracleCloud/08-rebuild-database.ps1` e sempre cria backup antes de qualquer alteração:

```powershell
Set-Location -LiteralPath "scripts\criarDeployOracleCloud"

# Somente backup e verificação, sem recriar o banco
./08-rebuild-database.ps1 -SSHUser dexter -SSHPort 2208 -SSHKeyPath "$env:USERPROFILE\.ssh\id_ed25519"

# Recriação destrutiva, somente após validar os arquivos de backup
./08-rebuild-database.ps1 -ResetDatabase -ConfirmReset "RESET URBEAT DATABASE" `
  -SSHUser dexter -SSHPort 2208 -SSHKeyPath "$env:USERPROFILE\.ssh\id_ed25519"
```

Regras:

- A recriação não altera, apaga ou rotaciona secrets do OCI Vault.
- O script salva backups em `/opt/urbeat/backups/database-rebuild-<timestamp>/`.
- O reset recria somente o banco da aplicação; depois reinicia `backend`, `backend-replica-2` e os workers.
- O startup do backend aplica o schema pela cadeia de migrations commitada e executa os seeders previstos.
- O banco de logs é apenas salvo em backup quando existir; não é apagado automaticamente.
- Depois da migração, valide `/health`, logs de migration e o total de tabelas antes de importar bairros.

Este servidor é o ambiente compartilhado de desenvolvimento/homologação, e qualquer reset exige backup validado. O procedimento continua o mesmo quando existir um ambiente de produção real, mas ele deve usar um servidor/banco separado.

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

### Substituição controlada de bairros na importação

O importador (`brasil_aberto_import.py`) substitui os bairros oficiais de cada
município pela lista atual da API Brasil Aberto, preservando os bairros
manuais/customizados (`Source` e `CityId` nulos). Um registro é oficial quando
`Source` tem uma origem conhecida (`brasil_aberto`, `brasil_aberto_cep`,
`brasil_aberto_first_street`, `osm_nominatim`, `openstreetmap`) ou `CityId` está
preenchido. Oficiais obsoletos (fora da resposta atual) são removidos; se a API
retornar lista vazia ou a consulta de um município falhar, nada é removido. A
substituição roda em transação por município. Bairros manuais nunca são apagados
e nomes que conflitam com um manual não geram duplicata. Após o processamento,
a geocodificação e o `export-all` das 27 UFs continuam rodando.

### Restore
```bash
gunzip -c backups/UrbeatDb_20260528_180000.sql.gz \
  | sudo docker compose --env-file /opt/urbeat/.env -f /opt/urbeat/docker-compose.yml exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

---

## SSL — gestão do certificado

O TLS é feito pelo **certbot do sistema** com o plugin nginx (sem webroot, sem container) e renovado pelo `certbot.timer`. O nginx do host usa os arquivos em `/etc/letsencrypt/live/urbeat.com.br/`.

### Renovação manual
```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135
sudo certbot renew
sudo systemctl reload nginx
```

> A renovação **automática** roda pelo `certbot.timer` (`systemctl status certbot.timer`). O `06-setup-ssl.ps1` habilita e inicia o timer e valida com `certbot renew --dry-run`.

### Emitir certificado inicial (se precisar recriar)
```bash
sudo certbot --nginx \
  --email admin@urbeat.com.br --agree-tos --no-eff-email \
  -d urbeat.com.br -d www.urbeat.com.br -d api.urbeat.com.br
sudo nginx -t && sudo systemctl reload nginx
```

### Inspecionar
```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'sudo ls -la /etc/letsencrypt/live/urbeat.com.br/'
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'sudo certbot certificates'
```

---

## Rotacionar segredos (`.env`)

O `/opt/urbeat/.env` é **regenerado a partir do Vault** por `03-setup-environment.ps1`. A forma correta de rotacionar é publicar o novo valor no Vault e rodar `deploy-all.ps1 -Step environment`; editar o `.env` à mão funciona até o próximo `-Step environment`, que sobrescreve o arquivo.

```bash
# 1. Publicar o novo valor no Vault (ver docs/operacoes/ ou a política do projeto)
# 2. Regenerar o .env:
cd scripts/criarDeployOracleCloud
./deploy-all.ps1 -Step environment -ServerIP "136.248.115.135" -SSHUser "dexter"

# 3. Recriar a API e os workers para receberem o novo valor:
pwsh ./port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'cd /opt/urbeat && sudo docker compose up -d --force-recreate backend backend-replica-2 worker-business worker-communications'
```

**Impacto:**
- `JWT_SECRET` → invalida todos os tokens JWT ativos (usuários precisam logar de novo)
- `ROLE_PROMOTION_SIGNING_KEY` → invalida links de promoção de papel ainda pendentes (o dono precisa solicitar novamente). Não tem valor padrão: API e workers falham ao iniciar se estiver ausente, vazia ou for placeholder.
- `POSTGRES_PASSWORD` → exige recriar o container `postgres` E atualizar `URBEAT_DB_CONNECTION` no `.env`
- `AdminRecovery__Enabled` / `AdminRecovery__Key` → controlam a recuperação break-glass (ver abaixo)

Chaves sem efeito no compose gerado hoje (ver o aviso em "Dados seed"): `ENCRYPTION_KEY`, `ADMIN_EMAIL`/`ADMIN_PASSWORD`, `HANGFIRE_USER`/`HANGFIRE_PASSWORD`. Rotacioná-las no `.env` **não muda** a aplicação no OCI enquanto `04-deploy-application.ps1` não as encaminhar ao container.

Geração de segredos novos:
```bash
openssl rand -hex 32      # JWT_SECRET, ROLE_PROMOTION_SIGNING_KEY
```

---

### .env — CUIDADO

- **A única cópia autoritativa dos segredos é o OCI Vault.** O `/opt/urbeat/.env` é derivado dele.
- **Após qualquer reset, restore ou redeploy, verifique se `/opt/urbeat/.env` existe.** Sem ele o compose interpola valores vazios: `URBEAT_DB_CONNECTION` vazio, SMTP sem host, JWT fraco, e a API não fica saudável.
- **Restaure regenerando a partir do Vault:** `./deploy-all.ps1 -Step environment`. Não existe `.env.production` no fluxo OCI (esse arquivo só é usado por `scripts/deploy-internal.ps1`, no servidor interno `192.168.1.15`).
- **Secrets nunca versionados** — `.env` está no `.gitignore`.

### Email (OCI Email Delivery)

- **Remetente:** `contato@urbeat.com.br`
- **Serviço:** OCI Email Delivery via SMTP (MailKit `SmtpEmailService` em `Urbeat.Infrastructure/Services/Email/`)
- Porta 587 com STARTTLS (`Email__Smtp__UseStartTls` recebe o valor de `SMTP_SSL`)
- Credenciais SMTP armazenadas no **OCI Vault** (display name `urbeat`, `Urbeat` ou `UrBeat`, região `sa-saopaulo-1`)
- `03-setup-environment.ps1` busca os secrets do vault e gera o `.env`; o compose gerado encaminha `Email__LogOnly: "false"` fixo

| Config no `.env` | Valor |
|---|---|
| `SMTP_HOST` | `smtp.email.sa-saopaulo-1.oci.oraclecloud.com` |
| `SMTP_PORT` | `587` (STARTTLS) |
| `SMTP_SSL` | `true` |
| `SMTP_USER` | OCI SMTP username (do vault: `URBEAT_SMTP_USER`) |
| `SMTP_PASSWORD` | OCI SMTP password (do vault: `URBEAT_SMTP_PASSWORD`) |
| `SMTP_FROM` | `contato@urbeat.com.br` |

Mapeamento vault → `.env` em `scripts/criarDeployOracleCloud/configs/secrets-map.json`:

| Secret Vault | Variável .env |
|---|---|
| `URBEAT_SMTP_HOST` | `SMTP_HOST` |
| `URBEAT_SMTP_PORT` | `SMTP_PORT` |
| `URBEAT_SMTP_USER` | `SMTP_USER` |
| `URBEAT_SMTP_PASSWORD` | `SMTP_PASSWORD` |
| `URBEAT_SMTP_SSL` | `SMTP_SSL` |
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
# 5. Recriar a API:
pwsh ./port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'cd /opt/urbeat && sudo docker compose up -d --force-recreate backend backend-replica-2'
```

### Testar envio de email

Sempre teste enviando para `intfabio@gmail.com`:

```bash
# 1. Verificar configuração atual
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'sudo docker exec urbeat-backend printenv | grep -iE "SMTP|Email__"'

# 2. Registrar usuário de teste e disparar email de confirmação
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'printf '"'"'{"fullName":"Teste","email":"intfabio@gmail.com","password":"Teste1234","phoneNumber":"11999999999"}'"'"' > /tmp/reg.json && curl -sk -X POST https://localhost/api/auth/register/customer -H "Content-Type: application/json" -d @/tmp/reg.json'

# 3. Verificar logs (deve mostrar EMAIL_SENT)
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135 'sudo docker logs urbeat-backend --tail 20 2>&1 | grep -iE "EMAIL|email"'

# 4. Se mostrar EMAIL_LOG_ONLY, a API está com Email__LogOnly=true (o compose gera "false"; verifique se o .env/compose não foi editado)
# 5. Se mostrar EMAIL_FAILED com 535, as credenciais SMTP do vault estão inválidas — regerar no OCI Console
```

### Recuperação administrativa (break-glass)

`POST /api/auth/admin/recover-password` vem **desativado por padrão** e não possui chave padrão.
Ele só responde quando as duas configurações abaixo chegam à API; o compose gerado as encaminha
pelo anchor compartilhado (`x-backend-environment`), portanto valem para as duas réplicas da API e
para os dois workers.

| Secret no OCI Vault (display name exato) | Variável `.env` | Efeito |
|---|---|---|
| `AdminRecovery__Enabled` | `AdminRecovery__Enabled` | `false` (default) mantém a feature desativada; `true` habilita |
| `AdminRecovery__Key` | `AdminRecovery__Key` | chave de uso único (32-512 chars); sem fallback funcional |

- `03-setup-environment.ps1` resolve os dois secrets **pelo display name exato**
  (`Resolve-VaultSecretByName`) sem exigir OCID em `configs/secrets-map.json`, e escreve as duas
  linhas no `.env`. O log mostra apenas o nome do secret e se ele foi resolvido — nunca o valor.
- Se um dos dois não resolver, o pipeline grava `AdminRecovery__Enabled=false` e
  `AdminRecovery__Key=` vazio: o deploy continua e a feature fica desativada/indisponível.
- Após uma recuperação bem-sucedida, publique `AdminRecovery__Enabled=false` no Vault, remova ou
  rotacione `AdminRecovery__Key`, rode `deploy-all.ps1 -Step environment` e recrie a API. Não
  versione nem cole esses valores em documentos.

### Variáveis geradas em `/opt/urbeat/.env`

O conteúdo exato é definido por `03-setup-environment.ps1` (bloco `$mainEnv`). Grupos:

| Grupo | Variáveis |
|---|---|
| App/URLs | `APP_NAME`, `APP_ENV`, `APP_VERSION`, `FRONTEND_BASE_URL`, `FRONTEND_URL`, `API_URL`, `CORS_ORIGINS` |
| PostgreSQL | `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `URBEAT_DB_CONNECTION`, `DATABASE_URL`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` |
| SMTP | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SSL`, `SMTP_FROM` |
| JWT | `JWT_SECRET`, `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_EXPIRY_HOURS`, `JWT_EXPIRY_MINUTES` |
| Promoção de papel | `ROLE_PROMOTION_SIGNING_KEY` |
| Break-glass | `AdminRecovery__Enabled`, `AdminRecovery__Key` |
| Grafana | `GF_SECURITY_ADMIN_USER`, `GF_SECURITY_ADMIN_PASSWORD`, `GF_SERVER_ROOT_URL` |
| Prometheus | `PROMETHEUS_URL` |
| Runtime .NET | `ASPNETCORE_ENVIRONMENT`, `ASPNETCORE_URLS`, `DOTNET_RUNNING_IN_CONTAINER` |
| Cloudinary | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `Cloudinary__*` |
| WhatsApp | bloco `$whatsAppEnvBlock` (só secrets resolvidos) |
| SMS | `CUSTOMER_VERIFICATION_CHANNEL`, `CUSTOMER_VERIFICATION_SMS_PROVIDER`, `INFOBIP_BASE_URL`, `INFOBIP_API_KEY`, `INFOBIP_SENDER` |

Os nomes de secret que alimentam cada linha estão em `configs/secrets-map.json`; os defaults de
`GOOGLE_PLACES_API_KEY`, `DB_MAX_POOL_SIZE`, `DB_MIN_POOL_SIZE` e `DB_LOGS_MAX_POOL_SIZE` são
aplicados pelo próprio compose ([`${VAR:-default}`]).

---

## DNS (registro.br)

Configurar em **registro.br → Painel → DNS → Editar Zona**:

| Tipo | Nome | Valor |
|---|---|---|
| A | `@` (ou vazio) | 136.248.115.135 |
| A | `www` | 136.248.115.135 |
| A | `api` | 136.248.115.135 |

Verificar propagação:
```bash
dig +short urbeat.com.br @1.1.1.1
dig +short www.urbeat.com.br @1.1.1.1
dig +short api.urbeat.com.br @1.1.1.1
```

---

## Troubleshooting

### "relation X does not exist" (HTTP 500 nas APIs)
Migration EF Core não rodou no startup. Diagnóstico:
```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135
sudo docker logs urbeat-backend 2>&1 | grep -iE "PendingModel|migration|seed|FATAL" | head -20
```
Se aparecer `PendingModelChangesWarning`, há mudança no modelo sem migration. Solução: gerar nova migration localmente (`dotnet ef migrations add NomeDaMudanca` no `backend/`), commitar, redeploy.

Se for só migration não aplicada:
```bash
cd /opt/urbeat
sudo docker compose up -d --force-recreate backend backend-replica-2
```

### Certbot não renova
```bash
sudo systemctl status certbot.timer
sudo journalctl -u certbot --since "24 hours ago" --no-pager | tail -50
# Forçar tentativa imediata:
sudo certbot renew --force-renewal
sudo systemctl reload nginx
```

### Nginx erro 502 Bad Gateway
```bash
ln -sf /tmp 2>/dev/null || true   # ignora
sudo docker compose ps                             # backend e backend-replica-2 devem estar healthy
sudo docker compose logs --tail 50 backend
curl -fsS http://127.0.0.1:5001/health; curl -fsS http://127.0.0.1:5002/health
sudo tail -50 /var/log/nginx/error.log
```

### Frontend 404 em rotas como `/burguer_do_rafa`
```bash
grep -nA2 try_files /etc/nginx/sites-available/urbeat-frontend.conf
```
Deve mostrar `try_files $uri $uri/ /index.html;`.

### Grafana/Prometheus inacessíveis de fora
É o comportamento esperado: o compose publica só em `127.0.0.1`. Use túnel:
```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 -L 3000:localhost:3000 -L 9090:localhost:9090 dexter@136.248.115.135
# HTTP preparado; abra http://localhost:3000 e http://localhost:9090
```

### Porta 80/443 ocupada por outro nginx
O nginx do host **é** o gateway — não pare o `nginx` do sistema. Se houver outro processo na 80:
```bash
sudo ss -lptn 'sport = :80'
```
Encerre o processo conflitante, não o nginx do gateway.

### Reset completo do banco (⚠️ destrutivo)
Prefira o procedimento controlado (`08-rebuild-database.ps1`, acima). O `down -v` apaga todos os volumes, incluindo Redis e dashboards:
```bash
cd /opt/urbeat
sudo docker compose down -v                        # apaga TODOS os volumes!
./deploy-all.ps1 -Step environment                 # regenera o .env a partir do Vault (rodar na máquina local)
sudo docker compose up -d --build                  # recria do zero (seed roda de novo)
```

### .env ausente ou resetado
Sintomas: `URBEAT_DB_CONNECTION` vazio (a API não sobe), `Email__Smtp__Host` vazio, `JWT_SECRET` fraco.

```bash
# Diagnosticar
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135
sudo ls -l /opt/urbeat/.env
sudo docker exec urbeat-backend printenv | grep -iE 'Email__|JWT_SECRET'

# Corrigir: regenerar a partir do Vault (na máquina local) e recriar a API
cd scripts/criarDeployOracleCloud
./deploy-all.ps1 -Step environment -ServerIP "136.248.115.135" -SSHUser "dexter"
ssh -p 2208 dexter@136.248.115.135 'cd /opt/urbeat && sudo docker compose up -d --force-recreate backend backend-replica-2 worker-business worker-communications'
```

### Emails não estão sendo enviados
Verificar configuração:
```bash
pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135
ssh -p 2208 dexter@136.248.115.135
# 1. Checar se .env existe e tem as variáveis
sudo grep -iE 'SMTP_' /opt/urbeat/.env

# 2. Checar o que o container recebeu
sudo docker exec urbeat-backend printenv | grep -iE 'Email__'

# 3. Checar logs de erro de email
sudo docker logs urbeat-backend 2>&1 | grep -iE 'email|smtp|mail'
```
**Valores esperados:** `Email__LogOnly=false`, `Email__Smtp__Host` configurado (OCI SMTP), `Email__Smtp__Port=587`.

### Limpar imagens antigas (libera disco)
```bash
sudo docker image prune -a -f
sudo docker builder prune -a -f
```

### Espaço em disco
```bash
df -h /
sudo docker system df
```

---

## Acessos rápidos

- **SSH:** rode antes `pwsh ./scripts/criarDeployOracleCloud/port-knock.ps1 -ServerIP 136.248.115.135` e conecte com `ssh -p 2208 dexter@136.248.115.135`
- **App dir:** `/opt/urbeat/`
- **Site:** https://urbeat.com.br
- **Swagger:** https://api.urbeat.com.br/swagger
- **Hangfire:** https://api.urbeat.com.br/hangfire — Basic Auth só existe pelo fallback de `Hangfire:DashboardUser`/`Hangfire:DashboardPassword` em `Program.cs` (nada no `.env`/Vault hoje)
- **Grafana:** `ssh -p 2208 -L 3000:localhost:3000 dexter@136.248.115.135` (knocking antes) → http://localhost:3000
- **Prometheus:** `ssh -p 2208 -L 9090:localhost:9090 dexter@136.248.115.135` (knocking antes) → http://localhost:9090

---

## Hash de senhas (Argon2id)

As senhas de Customer/Seller/Admin usam **Argon2id** (versão 19). Não existe **pepper** e nenhum
segredo novo deve ser criado no OCI Vault ou no `.env`: o salt é aleatório por hash e vai gravado
junto do próprio hash, no formato versionado `$urbeat-argon2id$v=1$m=...,t=...,p=...$salt$subkey`.

Parâmetros iniciais (não secretos), em `appsettings.json`:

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

- **Custo esperado:** ~64 MiB de memória e algumas dezenas de milissegundos por login/registro. O
  custo é por requisição; mantenha o rate limiting e o lockout existentes.
- **Calibração:** meça o tempo de login e a memória livre do container `urbeat-backend`. Se o ambiente não
  sustentar o custo, reduza primeiro `Iterations` e depois `MemorySizeKb`, respeitando os limites
  validados no startup (memória mínima 8 MiB / máxima 256 MiB, iterações 1-10, paralelismo 1-8).
  A aplicação falha no startup se um valor estiver fora desses limites.
- **Compatibilidade:** hashes PBKDF2/ASP.NET Identity antigos continuam válidos e são regravados em
  Argon2id no primeiro login bem-sucedido. Não é necessário resetar senhas.
- **Rollback:** os parâmetros e o algoritmo ficam gravados em cada hash, então voltar à configuração
  anterior não invalida senhas já migradas; apenas novos hashes passam a usar os parâmetros
  anteriores. Não há migration de banco nem secret a remover.
- **Tokens e PINs:** tokens de confirmação/promoção/reset usam SHA-256 versionado (`ITokenHasher`) e
  PINs de entrega usam seu hasher dedicado. Nenhum deles passa por Argon2id.
