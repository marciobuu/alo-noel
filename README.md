# Alô, Noel!

Aplicação Node.js para apresentar a experiência, receber pedidos de chamadas personalizadas e administrar a produção e entrega dos vídeos.

## Requisitos

- Node.js 22.5 ou mais recente.
- O projeto usa módulos nativos do Node.js; não há dependências npm externas.

## Desenvolvimento local

```powershell
Copy-Item .env.example .env
node server.js
```

O site abre em `http://localhost:8787`. O painel fica em `/painel` e o formulário em `/pedido`.

O servidor gera valores aleatórios para o `.env` se o arquivo ainda não existir. Para um ambiente real, configure credenciais e segredos próprios fora do controle de versão. Nunca publique `.env`.

## Configuração

`.env.example` lista as variáveis aceitas. O modo de pagamento de teste deve ficar desligado em produção (`PAGAMENTO_TESTE=0`). O pagamento online exige credenciais válidas do provedor configurado.

O banco local e os vídeos enviados ficam em `dados/` por padrão. Essa pasta e os arquivos de log/demonstração são ignorados pelo Git e não devem ser publicados.

## Verificação

```powershell
node --test scripts/teste.js
```

Para preencher um ambiente local com exemplos sintéticos:

```powershell
npm run demo
```

O comando de demonstração usa dados fictícios e grava os links locais em `LINKS-DEMO.md`, que também é ignorado pelo Git.