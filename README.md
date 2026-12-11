# Mestre IA

RPG de texto com mestre de IA, em português do Brasil. Duas versões do mesmo código:

- **Artefato** (claude.ai): `dist/artifact.html`. Sem servidor, usa o Claude.
- **App PWA** (este servidor): `dist/pwa/` + `server/server.js`. Instalável no celular/PC, voz ElevenLabs, qualquer modelo de IA.

## Rodar no seu computador

```bash
cp .env.example .env      # edite o .env (veja abaixo)
npm run build
npm start                 # abre em http://127.0.0.1:3000
```

Sem `PASSWORD`, o servidor só atende o próprio computador (`HOST=127.0.0.1`). Ele **se recusa a iniciar**
com `HOST` aberto para a rede sem senha.

## O `.env`

| Variável | Para quê |
|---|---|
| `PASSWORD` | Senha de entrada (cookie de 30 dias). Obrigatória fora do seu computador. |
| `PROVIDER` | `anthropic`, `openai` (qualquer API compatível) ou `mock` (teste). |
| `ANTHROPIC_API_KEY`, `MODEL`, `QUICK_MODEL` | Chave e modelos (principal e rápido, usado pelo diretor de cena e resumo). |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | OpenRouter (`https://openrouter.ai/api/v1`), Ollama (`http://localhost:11434/v1`) ou LM Studio. |
| `ELEVEN_API_KEY` | Chave da ElevenLabs. Sem ela, a voz cai para a do navegador. |
| `ELEVEN_NARRATOR_VOICE`, `ELEVEN_FEMALE_VOICE`, `ELEVEN_MALE_VOICE` | IDs das vozes do narrador e das personagens. |
| `ELEVEN_CAST_VOICES` | Uma voz por personagem: `isabela=ID,lumi=ID`. |
| `DATA_DIR` | Onde ficam as aventuras (padrão `data/`). |

**Chaves nunca vão para o código nem para o git.** Só no `.env`.

Plano gratuito da ElevenLabs: a API não aceita vozes da biblioteca (erro 402 ou 404). Use vozes
pré-prontas ou um plano pago. Se a voz falhar, o app usa a voz do navegador sozinho.

## Acessar de fora de casa

**Cloudflare Tunnel** (PC ligado): defina `PASSWORD`, rode `npm start` e `cloudflared tunnel --url http://127.0.0.1:3000`.
Abra o endereço https gerado. O login funciona por cookie, então o app instalado também entra.

**Nuvem** (Railway, Render, Fly): publique a pasta, defina as variáveis do `.env` no painel,
`HOST=0.0.0.0`, `PASSWORD` forte e um **disco persistente** montado em `DATA_DIR`. Sem disco, as aventuras somem a cada deploy.

## Versão GitHub Pages (sem servidor)

O `npm run build` também gera `docs/app/`, uma versão que roda só no navegador:
as aventuras ficam no aparelho (IndexedDB) e a IA é chamada direto do navegador.

1. No GitHub: Settings > Pages > Source: **Deploy from a branch**, escolha a branch e a pasta **/docs**.
2. Abra `https://<seu-usuario>.github.io/Mestre-ai/app/`.
3. Toque em **Conectar IA** e coloque a chave (Claude, OpenRouter ou outra API compatível). A chave fica só naquele aparelho.
4. Instale pelo botão **Instalar app** (Chrome/Edge) ou Compartilhar > Adicionar à Tela de Início (iPhone).

Limites: sem voz da ElevenLabs (usa a voz do navegador), sem senha de acesso e cada aparelho tem as suas aventuras.
Para levar as aventuras de um aparelho para outro, use Exportar backup e Importar.
Depois de mudar o código, rode `npm run build` e faça commit da pasta `docs/`.

## Imagens das cenas (Gemini)

Só no PWA e no GitHub Pages (o artefato do claude.ai não acessa APIs externas).

- **Pages:** em **Conectar IA**, preencha "Chave do Gemini". A chave fica só no aparelho.
- **Servidor:** `GEMINI_API_KEY` (e, se quiser, `GEMINI_MODEL`) no `.env`.
- O diretor de cena marca a cena como importante (chegada a lugar marcante, revelação, combate decisivo, morte, crítico ou falha crítica nos dados). Só então o app pede a imagem.
- Limites: no mínimo 6 respostas do mestre entre uma imagem e outra e no máximo 3 por sessão (ajustável no painel Elenco). O botão **🖼 Ilustrar** pede a imagem da cena atual na hora, ignorando os limites.
- Só gera imagem quando há personagem na cena. Cena sem personagens, íntima ou sensível não vira imagem.
- A aparência dos personagens se mantém: o pedido repete a descrição fixa de cada um, manda o Gemini não mudar rosto, cabelo, pele, idade aparente e roupas, e anexa as imagens anteriores dos mesmos personagens como referência.
- O pedido sempre proíbe nudez e conteúdo sexual.
- As imagens ficam salvas com a aventura (no aparelho ou na pasta `data/`). O backup `.json` não leva as imagens.
- Se o narrador também for o Gemini (serviço **Gemini (Google)** em Conectar IA), a mesma chave serve para as imagens. No servidor, use o `.env` como na "Opção 2b" do `.env.example`.
- A geração de imagem do Gemini pode ser paga. Confira o preço atual na sua conta.

## Instalar como app

Chrome/Edge: botão **Instalar app** na barra lateral. iPhone: Compartilhar > Adicionar à Tela de Início.
O app precisa de https (ou localhost).

## Backup

Barra lateral: **Exportar backup** / **Importar**. O arquivo `.json` é o mesmo formato do artefato,
então as aventuras vão e voltam entre as duas versões. Também há `GET/POST /api/backup`.
Aventuras da versão antiga (`data/<id>.json`) são importadas sozinhas ao iniciar, sem apagar os originais.

## Testes

`npm test` (núcleo, fumaça do artefato e do PWA).

## Regra fixa

Nenhum conteúdo sexual envolvendo menores de 18 anos, em nenhuma versão.
