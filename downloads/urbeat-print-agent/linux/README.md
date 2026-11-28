# Urbeat Print Agent para Linux

## Conteúdo esperado do pacote

- `Urbeat.PrintAgent`
- `appsettings.json`
- `install-local-agent.sh`
- `urbeat-print-agent.service`

O binário Linux é publicado framework-dependent (`--self-contained false`) com
`Microsoft.NET.Sdk.Web`, então o host precisa do **ASP.NET Core Runtime 9 (x64)** instalado.
O pacote Windows MSI é o único self-contained.

## Instalação rápida

O pacote não tem diretório raiz, então extraia em uma pasta vazia:

```bash
mkdir Urbeat.PrintAgent-linux-x64 && cd Urbeat.PrintAgent-linux-x64
tar -xzf ../Urbeat.PrintAgent-linux-x64.tar.gz
chmod +x Urbeat.PrintAgent install-local-agent.sh
sudo ./install-local-agent.sh
```

## Comportamento esperado

- o agent sobe em `127.0.0.1:43111`
- o serviço roda em background via `systemd`
- a loja usa o modo `local-agent` no dashboard para impressão automática sem popup
- o cupom impresso é o completo (cliente, telefone, entregador, pagamento, entrega/retirada,
  endereço, observações, itens, total e rodapé), com `copies`, `printKitchenCopy`,
  `printCounterCopy` e `printCustomerReceipt` respeitados — um documento por papel e por cópia,
  em uma única chamada ao spooler
- o texto é ASCII puro (acentos removidos) porque o spooler recebe texto RAW; payload antigo sem
  itens cai na etiqueta reduzida (`PEDIDO`, `ENTREGADOR`, `TOTAL`, `UTC`)
- o job persistido guarda esse texto (inclusive para jobs que falharam antes do spooler), então o
  arquivo de jobs contém nome, telefone e endereço dos últimos pedidos; é o que permite o reenvio
  explícito de um job `ambiguous`

## Padrão Linux do Urbeat

- O padrão oficial em Linux é usar o `local-agent` com a impressora cadastrada no `CUPS`.
- Se a impressora estiver em USB ou rede, configure primeiro a fila no sistema.
- O agent então usa a impressora já conhecida pelo Linux.
- `raw ESC/POS` por rede fica como opção avançada futura, não como padrão inicial.
