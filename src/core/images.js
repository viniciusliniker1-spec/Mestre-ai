// Ilustração de cenas importantes (Gemini). Só decide QUANDO e O QUE pedir; quem chama a API é a plataforma.
(function (root) {
  const MI = (root.MI = root.MI || {});
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
  const DEFAULTS = { gap: 6, cap: 3 };   // mínimo de respostas do mestre entre imagens; máximo por sessão

  // A cena do diretor: { important: boolean, image: 'descrição visual curta' }
  function cueFrom(patch) {
    const s = patch && typeof patch === 'object' ? patch.scene : null;
    if (!s || typeof s !== 'object') return null;
    return { important: s.important === true, image: clip(s.image, 300), why: clip(s.why, 120) };
  }

  // Termos sexuais ou de nudez: a cena não vira imagem de pessoas (vira só o ambiente, ou nada).
  const SENSITIVE = /\b(sexo|sexual|sexualmente|transa|transar|nu|nua|nus|nuas|nudez|despid[oa]s?|erotic[oa]s?|orgasmo|genitais?|seios|mamilos?|bunda|gemidos?|masturb\w*|banho|tina|beijos? apaixonad\w+)\b/;
  const sensitive = (text) => SENSITIVE.test(norm(text));

  // Importante = o diretor marcou, ou o dado acabou de dar crítico/falha crítica. Respeita o intervalo e o teto.
  function decide({ cue, msgs, manual, doneThisSession = 0, gap = DEFAULTS.gap, cap = DEFAULTS.cap }) {
    if (manual) return { go: true, reason: 'pedido' };
    const list = msgs || [];
    const lastRoll = [...list].reverse().slice(0, 3).find((m) => m.type === 'dice');
    const roll = lastRoll && lastRoll.dice && (lastRoll.dice.tier === 'crítico' ? 'crítico' : lastRoll.dice.tier === 'falha crítica' ? 'falha crítica' : '');
    const important = !!(cue && cue.important) || !!roll;
    if (!important) return { go: false, reason: 'cena comum' };
    if (doneThisSession >= cap) return { go: false, reason: 'limite da sessão' };
    let since = 0;
    for (let k = list.length - 1; k >= 0; k--) { if (list[k].img) break; if (list[k].type === 'narrator') since++; }
    if (list.some((m) => m.img) && since < gap) return { go: false, reason: 'imagem recente' };
    return { go: true, reason: roll ? 'dado ' + roll : (cue && cue.why) || 'cena importante' };
  }

  // Monta o pedido da imagem. Nunca pede nudez nem cena sexual. Em cena sensível, só o cenário.
  function buildPrompt(adv, cue, narration) {
    const st = (adv && adv.state) || {};
    const where = [st.location, st.time, st.weather].filter(Boolean).join(', ');
    const scene = clip(cue && cue.image, 300) || clip(narration, 300);
    const envOnly = sensitive(scene) || sensitive(narration);
    const present = envOnly ? [] : Object.values((adv && adv.cast) || {}).filter((c) => c.status === 'presente' && c.look).slice(0, 3);
    const hero = adv && adv.character && adv.character.description ? clip(adv.character.description, 160) : '';
    const people = envOnly ? 'Sem pessoas na imagem: só o ambiente, a luz e a atmosfera.' :
      ['Personagens (mantenha o mesmo visual):', hero ? `- ${adv.character.name || 'Herói'}: ${hero}` : '', ...present.map((c) => `- ${c.name}: ${clip(c.look, 120)}`)].filter(Boolean).join('\n');
    const prompt = [
      `Ilustração de uma cena de RPG de fantasia. Gênero: ${(adv && adv.genre) || 'fantasia'}.`,
      where ? `Lugar e momento: ${where}.` : '',
      `Cena: ${scene}`,
      people,
      'Estilo: pintura digital cinematográfica, luz dramática, cores ricas, composição em paisagem 16:9.',
      'Regras: sem texto, sem letras, sem legendas, sem marca d\'água. Sem nudez e sem conteúdo sexual ou erótico. Sem violência gráfica explícita.',
    ].filter(Boolean).join('\n');
    return { prompt, envOnly };
  }

  const api = { DEFAULTS, cueFrom, sensitive, decide, buildPrompt };
  MI.images = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
