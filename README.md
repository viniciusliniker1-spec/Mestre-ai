# Mestre IA (versão com servidor)

RPG de texto com narrador de IA: Falar, Agir, Perguntar ao Mestre e Dados.

## Rodar
1. Instale o Node 18+.
2. `cp .env.example .env` e preencha uma das opções.
3. `npm start` e abra http://localhost:3000

## Escolhendo o modelo
Quem decide o que o narrador escreve é o modelo, não o site. Para conteúdo adulto sem
recusas, use um modelo de roleplay no OpenRouter (procure por "roleplay" na lista de
modelos) ou rode um modelo local com Ollama ou LM Studio. Modelos locais não têm filtro
de empresa nenhuma e nada sai do seu computador.

O prompt do mestre já libera temas adultos quando a aventura é criada com "NSFW" marcado.
Regra fixa: personagens em cenas sexuais são sempre adultos (18+).

## Segurança
- Por padrão só abre em localhost.
- Se hospedar online, defina PASSWORD no .env, senão qualquer pessoa gasta sua chave.
- As aventuras ficam em `data/*.json`. Faça backup dessa pasta.

## Voz
- **Narração (ElevenLabs):** preencha `ELEVEN_API_KEY` no `.env`. O narrador usa `ELEVEN_NARRATOR_VOICE`
  e as falas de personagens femininas usam `ELEVEN_FEMALE_VOICE`. O mestre marca essas falas com
  `<f>…</f>` e o site alterna as vozes sozinho. Os áudios ficam em `data/tts-cache` para não gastar
  créditos ao reouvir.
- **Ditado:** o botão 🎤 usa o reconhecimento de voz do navegador (Chrome ou Edge). Escolha o modo
  (Falar, Agir, Perguntar, Dados), toque no 🎤 e fale. Marque "Enviar sozinho" para mandar ao parar.
- Nunca coloque a chave no código nem em arquivo compartilhado; ela fica só no `.env`.
