# Plano: Mestre IA v4 — personagens vívidos, imersão e PWA

Orquestrado em 08/12/2026. Executor: Sonnet, fase por fase, nesta ordem.
Leia o `CLAUDE.md` antes. Cada fase termina com testes passando e um commit local.
Não pule a Fase 1: todas as outras dependem dela.

## Diagnóstico da v3 (o que limita a imersão hoje)

1. **Personagens rasos**: o mestre não tem ficha dos NPCs. Nome, jeito de falar, desejos e
   relação com o Adam dependem só do resumo e das últimas mensagens, então os NPCs esquecem quem são
   e soam iguais.
2. **Memória que incha**: o resumo de Glendor já tem 4.554 caracteres (meta era 400 palavras) e
   cresce a cada ciclo. Detalhes importantes se perdem e o prompt fica caro.
3. **Mundo invisível**: não há ficha do herói, inventário, ferimentos, missões nem cena atual.
   O jogador não vê o mundo mudar.
4. **Voz única**: no artefato, toda fala sai na mesma voz. No servidor, só existe a divisão entre
   narrador e "feminina sem nome".
5. **Dois códigos divergentes**: artefato e servidor duplicam prompt, dados e interface. Cada
   melhoria teria que ser feita duas vezes.
6. **Sem controle da narrativa**: não dá para pedir outra versão da resposta, editar a última
   jogada ou fixar um fato importante.

## Arquitetura alvo: um app, duas cascas

Um único código de jogo, com dois "adaptadores de plataforma":

```
mestre-ia/
  src/
    core/            lógica pura, sem DOM e sem rede (testável com node --test)
      dice.js        rolagens, CD, vantagem/desvantagem, faixas de resultado
      tags.js        parser de <fala>, <f> legado e [[ROLAR ...]]
      prompt.js      prompt do mestre, do diretor de cena, do resumo e da recapitulação
      state.js       elenco, ficha e fatos: padrões, merge de patch, relevância
      speech.js      texto -> trechos de voz (narrador / voz de cada personagem)
      backup.js      formato de export/import (v1 atual -> v2), validação
    ui/
      app.css        tema e componentes
      app.js         interface única (lista, mesa, ficha, elenco, diário, criação)
      ambience.js    som ambiente procedural (WebAudio), efeitos de dados, modo cinema
    platform/
      artifact.js    claude.use: sample, db, tts, dictation, downloads
      pwa.js         fetch /api/*, voz ElevenLabs via /api/tts, ditado do navegador
  server/server.js   servidor Node do PWA (evolução do server.js atual)
  build/build.mjs    gera dist/artifact.html (tudo inline) e dist/pwa/ (arquivos + sw)
  tests/             node --test (core) e smoke tests Playwright (dois alvos)
```

- Arquivos do `core` e `ui` são scripts clássicos que registram em `window.MI` (sem módulos ES),
  para o build poder colar tudo inline no artefato e o PWA carregar por `<script src>`.
- O build é um script Node sem dependências: lê os arquivos, concatena e grava.

### Contrato do adaptador de plataforma

```js
MI.platform = {
  name: 'artifact' | 'pwa',
  async init() -> { llm: bool, store: 'cloud'|'browser'|'server', tts: 'claude'|'eleven'|null,
                    stt: bool, files: bool },
  llm: {
    stream({ system, messages, task }, { onText, signal, tier }) -> { text, truncated },
    json({ system, messages, task }, { tier }) -> object   // usado pelo diretor de cena
  },
  store: { list, create, patch, remove, messages, add, trim },   // mesma assinatura da v3
  tts:   { speak(segments: [{ text, voice }]), stop(), onState(fn), voices() } | null,
  stt:   { start(), stop(), onPartial(fn), onFinal(fn), onState(fn) } | null,
  files: { save(filename, text) } | null
}
```

- O `core/prompt.js` devolve `{ system, messages, task }`. O adaptador do artefato junta tudo numa
  string (como hoje). O adaptador do PWA manda `system` como mensagem de sistema, o que funciona
  melhor com modelos de roleplay.
- O servidor deixa de montar o prompt: vira uma camada fina (LLM, armazenamento, voz).

## Modelo de dados v2 (só campos novos e opcionais)

Documento da aventura (`adventures/{id}` no artefato, `data/{id}.json` no servidor):

```js
{
  // campos da v3 continuam iguais
  schema: 2,
  character: { ..., age: 19 },           // idade passa a ser campo próprio
  cast: {                                 // elenco de NPCs, chave = id em minúsculas
    "lumi": {
      id, name, gender: 'f'|'m'|'n', ageBand: 'adulta'|'idosa'|'jovem adulta'|'criança'|...,
      look,          // uma frase marcante de aparência
      personality,   // 2 a 4 traços
      speech,        // jeito de falar: vocabulário, ritmo, tique verbal, sotaque
      want, fear,    // o que quer agora / o que teme
      secret,        // só o mestre sabe; a interface esconde até o jogador revelar
      relation: { afeto: -100..100, confianca: -100..100 },
      status: 'presente'|'ausente'|'morto',
      firstSeen, lastSeen,                // índice da mensagem
      voice: { claude?: 'airy', eleven?: '<voice_id>' }   // opcional, escolhido pelo usuário
    }
  },
  state: {
    location, time, weather, mood,
    ambience: 'chuva'|'vento'|'fogueira'|'taverna'|'caverna'|'floresta'|'cidade'|'silencio',
    hp, hpMax, conditions: [], coins,
    inventory: [{ name, qty, note }],
    quests: [{ title, status: 'ativa'|'concluída'|'falhou', note }]
  },
  facts: [{ text, i, pinned: true }],     // fatos fixados pelo jogador ou pelo diretor
  recap: '', recapAt: 0,                  // "Anteriormente em..." para quando reabrir
  prefs: {
    persona: 'bardo-sarcastico', length: 'media',
    tone: { humor: 0-3, horror: 0-3, romance: 0-3, violencia: 0-3 },
    lines: [],     // temas proibidos (nunca aparecem)
    veils: []      // temas que acontecem fora de cena (corte)
  }
}
```

- Limites: elenco com no máximo 60 NPCs (os mais antigos e ausentes vão para `castArchive`),
  inventário 50 itens, fatos 40. Documento sempre bem abaixo de 256 KB.
- Mensagens não mudam de formato. As novas falas usam tags dentro do texto (ver abaixo).
- `core/state.js` tem `withDefaults(adv)` que preenche tudo que faltar. Aventuras antigas ganham
  elenco e ficha aos poucos, pelo diretor de cena, sem migração.

### Tags que o mestre passa a escrever

- Fala de NPC: `<fala de="Lumi" g="f">— Você demorou.</fala>` (g = f, m ou n).
- Legado: `<f>…</f>` continua sendo lido como fala feminina sem nome.
- Rolagem: `[[ROLAR d20 Destreza CD 15 | escalar o muro]]` (CD opcional; sem CD vale a tabela atual).
- A interface nunca mostra as tags cruas, nem durante o streaming (cortar tag parcial no fim).

## Fase 1 — Refatorar sem mudar comportamento (paridade com a v3)

Objetivo: separar `core`, `ui` e `platform`, criar o build e os testes. Nenhuma função nova.

1. `git` já tem o commit base. Crie a estrutura de pastas acima.
2. Extraia do `artifact/index.html` para `src/core`: dados, montagem do prompt, parser de
   `[[ROLAR]]`, segmentação de voz, política de resumo, formato de backup.
3. Extraia a interface para `src/ui` e o acesso a `claude.use` para `src/platform/artifact.js`.
4. Escreva `src/platform/pwa.js` reaproveitando o que já existe em `public/index.html` (SSE,
   ElevenLabs via `/api/tts`, Web Speech API).
5. `build/build.mjs` gera:
   - `dist/artifact.html`: um único arquivo, com `<title>Mestre IA</title>`, CSS e JS inline.
   - `dist/pwa/`: `index.html` + arquivos estáticos que o `server/server.js` serve.
6. Testes:
   - `tests/core.test.js` (`node --test`): dados, faixas do d20, parser de rolagem, segmentação.
   - `tests/smoke-artifact.mjs` (Playwright): abre `dist/artifact.html` com um `window.claude`
     falso (sample com respostas prontas, db em memória). Cria aventura, joga Falar, Agir com
     dado, Perguntar e Dados. Testa desfazer, exportar e importar. Zero erros no console.
     Repete em viewport de 390 px e confere que não há rolagem horizontal.
   - **Teste com dados reais**: importa `backup/mestre-ia-backup-2026-12-08.json` no db falso,
     abre Glendor (367 mensagens) e confere que carrega em menos de 2 s e que o prompt montado
     fica abaixo de 200 KB.
   - `tests/smoke-pwa.mjs`: sobe o servidor com `PROVIDER=mock` e sem ElevenLabs e repete o fluxo.
7. **Portão da fase**: todos os testes passam. Não publique no link real ainda.
   Commit: "Fase 1: core/ui/platform + build + testes (paridade v3)".

## Fase 2 — Personagens vívidos

1. **Elenco** (`core/state.js`): `castUpsert`, `relevantCast(adv, recentMsgs)`, que escolhe até
   8 NPCs: os presentes na cena, os citados nas últimas 6 mensagens e os de relação mais forte.
2. **Diretor de cena** (`core/prompt.js` + `llm.json`): depois de cada resposta do mestre, uma
   chamada rápida (`tier: 'quick'`, sem cache) recebe o elenco relevante, a ficha e as últimas
   4 mensagens, e devolve só o que mudou:
   ```json
   { "cast": [{ "id": "lumi", "name": "Lumi", "gender": "f", "speech": "...",
                "relation_delta": { "afeto": 5, "confianca": -10 }, "status": "presente" }],
     "state": { "location": "...", "hp_delta": -3, "inventory_add": [], "inventory_remove": [],
                "conditions_add": [], "conditions_remove": [], "coins_delta": 0,
                "quests_upsert": [], "ambience": "chuva", "time": "noite", "weather": "chuva fina" },
     "facts_add": ["Lumi deve um favor ao Adam"] }
   ```
   `core/state.js` aplica o patch com limites (afeto e confiança entre -100 e 100, HP entre 0 e
   hpMax, listas com teto). Se a chamada falhar ou o JSON vier inválido, o jogo segue sem patch.
   Interruptor "Atualizar ficha e elenco automaticamente" (padrão: ligado).
   O prompt do diretor também segue a regra de idade: NPC envolvido em cena sexual é adulto.
3. **Regras de narração vívida** no prompt do mestre:
   - Cada NPC tem voz própria, tirada do campo `speech`: vocabulário, ritmo, tiques, sotaque.
     Dois NPCs nunca falam igual.
   - NPCs querem coisas e agem por isso: interrompem, mentem, brincam, se irritam. A reação segue
     afeto e confiança.
   - Emoção mostrada pelo corpo e pela fala, não por rótulos ("ela estava triste").
   - Em cada mudança de cena, pelo menos dois sentidos além da visão, com detalhes concretos.
   - Ritmo variado: frases curtas na ação, diálogo farto em cena social.
   - O mundo anda: consequências, eventos fora de cena, o tempo passa.
   - Anti-repetição: o prompt recebe as frases de abertura das últimas 3 respostas com a ordem
     "não repita estas aberturas nem imagens".
   - NPC novo entra com nome (quando natural), um detalhe marcante e um desejo.
   - Termine com um gancho ou com um NPC se dirigindo diretamente ao jogador.
4. **Falas com nome**: o mestre usa `<fala de="Nome" g="f|m|n">`. A interface mostra o nome do
   falante em versalete, com cor própria de cada personagem (cor derivada do nome).
5. **Painel Elenco**: cartões com inicial colorida, nome, aparência em uma linha, medidores de
   afeto e confiança, status e botão "🔊 Ouvir voz". O segredo fica oculto ("Segredo: ???") com
   botão para revelar. O jogador pode editar nome, aparência, jeito de falar e voz.
6. **Voz por personagem**:
   - Artefato (`tts`): o usuário escolhe nas configurações a voz do narrador, a voz feminina
     padrão e a voz masculina padrão (`buttery`, `airy`, `glassy`, `rounded`). Cada NPC pode ter a
     própria. Cada trecho vira uma `Line` com a sua voz numa única leitura.
     **Risco conhecido**: com `language: 'pt-BR'` a plataforma pode ler tudo numa voz só. Teste
     com o usuário. Se as vozes soarem iguais, teste sem `language` nas falas.
   - PWA (ElevenLabs): narrador `ELEVEN_NARRATOR_VOICE`, mulheres `ELEVEN_FEMALE_VOICE` (Lumi),
     homens `ELEVEN_MALE_VOICE` (opcional; sem ela, usa a do narrador). Um NPC pode ter um
     `voice_id` próprio no elenco. Mantém o cache em `data/tts-cache`.
7. **Memória que não incha**: o resumo passa a ser reescrito (não acrescentado), com teto de
   2.500 caracteres e seções fixas (Situação, Relações, Pendências). Detalhes de pessoas vão para
   o elenco e fatos vão para `facts`. A cada resumo, gerar também `recap` (3 a 5 frases).
8. **Portão**: testes de `state.js` (merge, limites, relevância), de `tags.js` (fala com nome e
   legado) e smoke com o db falso mostrando NPC no painel após um turno. Commit.

## Fase 3 — Imersão na mesa

1. **Barra de cena** no topo da história: 📍 local · 🕯 hora · ☁ clima, vindos de `state`.
   O fundo muda suavemente conforme hora e clima (variáveis CSS com transição; respeitar
   `prefers-reduced-motion`).
2. **Ficha do herói** (aba Herói): barra de HP, condições, inventário, moedas, atributos.
   Edição manual permitida (o jogador manda na ficha).
3. **Diário** (aba Diário): missões, fatos fixados (com remover) e "Anteriormente em…".
   Ao reabrir uma aventura com 10 mensagens ou mais, mostrar o cartão de recapitulação com 🔊.
4. **Controle da narrativa**: na última resposta do mestre, "↻ Outra versão" (gera de novo);
   na última jogada, "✎ Editar" (corrige e reenvia); em qualquer mensagem, "📌 Fixar como fato".
5. **Dados com suspense**: dado animado (embaralha números por ~700 ms), brilho dourado no
   crítico, tremor vermelho na falha crítica. Vantagem e desvantagem (2d20, fica o maior ou o
   menor). Quando houver CD, o resultado é julgado pela CD e mostrado ("17 vs CD 15: sucesso").
6. **Sessão zero na criação**:
   - Campo **Idade** obrigatório do personagem. Se for menor de 18, o interruptor de conteúdo
     adulto fica desligado e travado, com a explicação na tela.
   - Persona do narrador: Bardo sarcástico, Cronista sombrio, Contador caloroso, Cru e direto, ou
     texto livre. Tamanho da resposta: curta, média ou longa.
   - Controles de tom (humor, horror, romance, violência de 0 a 3), linhas (temas proibidos) e
     véus (temas que acontecem fora de cena).
   - "✨ Completar com IA": expande a descrição do personagem e sugere inventário inicial e HP.
   - Tudo isso também editável depois em "Configurações da aventura".
   - Aventuras antigas: mostrar a idade como "não informada" e pedir para preencher ao abrir.
     Não alterar a idade já registrada em Fiore.
7. **💡 Inspiração** (opcional): pede ao mestre 3 ideias de ação curtas. Viram chips que só
   preenchem a caixa de texto, sem enviar.
8. **Layout**: três colunas no computador (aventuras, mesa, painel com abas Herói / Elenco /
   Diário). No celular, uma barra inferior com Mesa / Ficha / Elenco / Diário.
9. **Desempenho**: renderizar só as últimas 60 mensagens, com "Carregar anteriores".
10. **Portão**: smoke cobrindo outra versão, editar, fixar, dados com CD e vantagem, idade < 18
    travando o adulto e celular a 390 px. Commit.

## Fase 4 — Som e modo cinema

1. **Som ambiente procedural** (WebAudio, sem arquivos): chuva (ruído filtrado + gotas), vento
   (ruído em banda com variação lenta), fogueira (estalos), caverna (gotas com eco), taverna
   (murmúrio grave + tilintar ocasional), floresta (vento leve + pássaros sintéticos simples).
   Escolhido por `state.ambience`. Desligado por padrão, com volume e botão de ligar.
   Só começa depois de um clique. Abaixa sozinho durante a narração falada.
2. **Efeitos dos dados**: som de rolagem e de crítico/falha crítica (WebAudio).
3. **Modo cinema**: tela cheia (tolerar recusa), texto maior, interface escondida, narração
   ligada e um parágrafo por vez.
4. **Portão**: nenhum som toca antes de interação; nenhum erro no console sem WebAudio. Commit.

## Fase 5 — App PWA (versão com servidor)

1. **API v2 do servidor** (`server/server.js`, sem dependências):
   - `/api/store/*`: CRUD com a mesma assinatura do `store` do artefato.
   - `/api/llm/stream` (SSE) e `/api/llm/json`: recebem `{ system, messages, task }`.
   - `/api/tts`: ElevenLabs com voz por personagem e cache.
   - `/api/backup` (GET exporta, POST importa) no **mesmo formato JSON do artefato**, para levar
     aventuras do artefato para o PWA e de volta.
   - Leitura dos `data/*.json` antigos com `withDefaults`.
2. **Login**: página de senha com cookie HttpOnly assinado (HMAC), no lugar do Basic Auth, que
   funciona mal em PWA instalado no iPhone. O servidor recusa iniciar com `HOST` público sem
   `PASSWORD`.
3. **PWA**: `manifest.webmanifest` (nome, `display: standalone`, cores do tema, ícones 192 e 512
   e um maskable), `sw.js` com cache do app (rede primeiro para o HTML, nunca cachear `/api`),
   botão "Instalar app" (`beforeinstallprompt`) e instruções para iPhone (Compartilhar >
   Adicionar à Tela de Início). Ícones gerados por script a partir de um SVG.
4. **Guia de hospedagem** no `README.md`:
   - Em casa: PC ligado + Cloudflare Tunnel (HTTPS grátis), com `PASSWORD`.
   - Na nuvem: Railway, Render ou Fly com disco persistente para `data/`.
   - Modelo: OpenRouter (modelo de roleplay escolhido pelo usuário) ou local (Ollama/LM Studio).
5. **Portão**: smoke do PWA (instalável no Chrome: manifest válido e service worker ativo),
   import do backup real no servidor, voz desligada sem chave sem quebrar nada. Commit.

## Fase 6 — Publicação e entrega

1. Exportar snapshot novo do banco real para `backup/db-<data>/` e converter para o formato de
   importação (mesmo script usado em 08/12).
2. Publicar `dist/artifact.html` no link real (`url` do artefato) com todas as capacidades.
   Depois, um `ArtifactData list` de `adventures` (só leitura) para confirmar que as duas
   aventuras continuam lá.
3. Gerar o zip do PWA sem `.env`, sem `data/` e sem `backup/`, e enviar ao usuário.
4. Entregar ao usuário: o que mudou, como testar a voz por personagem, o que não foi testado.

## Fora de escopo (por enquanto)

- Ilustração das cenas por IA (o artefato não acessa APIs de imagem).
- Multiplayer/co-op (o usuário pediu para deixar de fora).
- Cobrança e contas de outros usuários.

## Riscos e como lidar

| Risco | Tratamento |
|---|---|
| Refatoração quebra o artefato em uso | Só publicar depois da Fase 1 passar nos testes com o backup real; cópia v3 congelada no ar |
| Diretor de cena erra ou inventa | Patch só com campos permitidos e limites; o jogador edita a ficha; interruptor para desligar |
| Custo extra por turno | Diretor usa `tier: 'quick'`; resumo reescrito com teto; elenco limitado a 8 no prompt |
| Vozes iguais em pt-BR no artefato | Testar com o usuário; alternativa sem `language`; vozes distintas de verdade ficam no PWA |
| Claude recusar cenas adultas no artefato | Mensagem clara; o caminho sem essa limitação é o PWA com outro modelo |
