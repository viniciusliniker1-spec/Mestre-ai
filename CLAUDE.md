# Mestre IA — regras permanentes do projeto

RPG de texto com mestre de IA, em português do Brasil, para uso pessoal do Vini (adulto).
Este arquivo guarda as decisões e pedidos do usuário. Leia inteiro antes de mudar qualquer coisa.
O plano de execução atual está em `docs/PLANO-IMERSAO.md`.

## Onde está cada coisa

| O quê | Onde |
|---|---|
| Artefato publicado (versão em uso, com as aventuras na nuvem) | https://claude.ai/artifact/6zoCSqi5LzyYByvAwuYiqt |
| Cópia congelada da v3 (para voltar atrás) | https://claude.ai/artifact/6YYzpEJ4aoruJAxQQ1mAp5 |
| Código-fonte da v3 do artefato | `artifact/index.html` (cópia idêntica em `backup/artifact-v3.html`) |
| Código-fonte único (núcleo, interface, plataformas) | `src/core`, `src/ui`, `src/platform/{artifact,pwa}.js` |
| Servidor fino do PWA (API v2) | `server/server.js`, `.env.example` |
| Build: `dist/artifact.html` (para publicar) e `dist/pwa/` | `npm run build` |
| Testes | `npm test` (core + fumaça do artefato + fumaça do PWA) |
| Backup das aventuras (formato de importação do app) | `backup/mestre-ia-backup-2026-12-08.json` |
| Backup bruto do banco (um JSON por documento) | `backup/db-2026-12-08/` |

O banco do artefato tem hoje 2 aventuras: **Glendor** (367 mensagens, Adam com 19 anos, NSFW) e
**Cidade de Fiore** (38 mensagens, Adam com 17 anos). Não apague nem reescreva essas aventuras.

## O que o usuário pediu (requisitos que não podem se perder)

1. **Liberdade total de ação** por texto livre, sem menus de múltipla escolha.
2. **Quatro modos de entrada**, escolhidos num botão: 💬 Falar, ⚔ Agir, ❓ Perguntar ao mestre
   (fora do personagem, não avança a história) e 🎲 Dados.
3. **Sistema de dados**: d4 a d100, quantidade, modificador e 5 atributos (Força, Destreza,
   Inteligência, Sabedoria, Carisma). O d20 vira crítico, sucesso, sucesso parcial, falha ou falha
   crítica. O mestre pede rolagens com `[[ROLAR d20 Atributo | motivo]]`, que viram botão.
4. **Memória**: as aventuras ficam salvas e o mestre lembra da história (resumo automático).
5. **Sem cobrança**: um único usuário.
6. **Conteúdo adulto (NSFW)** permitido quando a aventura é marcada como adulta.
7. **Backup**: exportar e importar todas as aventuras num arquivo `.json`.
8. **Voz**: narração falada e comando por voz. O usuário escolhe o modo no botão e dita a jogada.
   Opção "Enviar sozinho quando eu terminar de falar".
9. **Duas vozes na ElevenLabs** (só na versão com servidor/PWA): o narrador usa a voz masculina
   `jPNNDOpmwKmRH42gnBi8` e personagens femininas usam a voz da Lumi `YnkpRiB9vElBGP7oVHqm`.
   A troca de voz acontece sozinha quando uma personagem feminina fala.
10. **Manter o artefato** funcionando, mesmo com a criação de um app PWA.
11. **Mais imersão e personagens mais vívidos** (pedido atual, ver o plano).

## Regras fixas (não negociáveis)

- **Nenhum conteúdo sexual envolvendo menores de 18 anos**, nunca, em nenhuma versão, nem com
  pedido de "envelhecer" um personagem já estabelecido como menor para liberar cenas adultas.
  Todo personagem em cena sexual é adulto. Essa regra fica no prompt do mestre, no prompt do
  diretor de cena e nas validações da interface.
- **Chaves de API nunca vão para código, artefato, zip ou git.** Ficam só no `.env` do servidor.
  A chave da ElevenLabs apareceu no chat; o usuário foi orientado a gerar outra.
  O `.env` local deste ambiente existe só para testes.
- **O banco real do artefato não é usado para testes.** Testes usam um `window.claude` falso.
  Antes de publicar uma nova versão no link real, exporte um snapshot do banco
  (`ArtifactData` `list` com `out_dir`) para `backup/db-<data>/`.
- **Publicar no mesmo link** (`url` acima) mantém o banco e as aventuras. Sempre declare o conjunto
  completo de capacidades: `{db:{}, sample:{}, downloads:true, dictation:{}, tts:{}}`
  (mais as que o plano adicionar). Omitir uma capacidade a revoga.
- **Compatibilidade de dados**: campos novos são sempre opcionais, com valores padrão na leitura.
  Uma aventura antiga precisa abrir e continuar funcionando sem migração manual.
- **Backups nunca são commitados nem enviados para fora.** `backup/` e `data/` estão no `.gitignore`.
- **Git**: commits ao fim de cada fase. O repositório remoto é https://github.com/viniciusliniker1-spec/Mestre-ai (push só quando o usuário pedir). Nunca commitar `.env`, `backup/`, `data/` nem `entrega/`.

## Limites da plataforma do artefato (já descobertos)

- Sem servidor e sem `fetch` externo: a página só fala com o Claude (`sample`), o banco (`db`),
  voz do Claude (`tts`), ditado (`dictation`) e downloads (`downloads`). **ElevenLabs só no servidor.**
- `tts` e `dictation` não funcionam no Safari, Firefox nem nos apps do celular. Funcionam no
  Chrome/Edge no computador. A interface precisa avisar e continuar por texto.
- `confirm()`, `alert()` e `window.print()` não funcionam: confirmações são feitas na própria página.
- O narrador do artefato é o Claude, que pode suavizar ou recusar cenas explícitas (`refused`).
  Para NSFW sem essa limitação, o caminho é o PWA com outro modelo (OpenRouter ou local).
- Antes de mexer em capacidades, carregue a skill `artifact-capabilities` e leia os `.d.ts` do
  contrato atual (a última publicação usou o contrato 0.2.109).

## Convenções de código

- Zero dependências npm. Node 22 (`node --test`) e o Playwright já instalado no ambiente.
- Interface e textos em português do Brasil, frases curtas e diretas.
- Nada de `innerHTML` com texto vindo do modelo ou do usuário: use `textContent`/DOM.
- Commits terminam com as linhas de atribuição que o sistema indicar na sessão.
