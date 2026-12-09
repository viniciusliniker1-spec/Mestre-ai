// Voz do navegador (speechSynthesis): grátis e sem chave. No Chrome inclui "Google português do Brasil";
// no Edge, as vozes naturais da Microsoft. Serve de reserva quando não há ElevenLabs nem voz do Claude.
(function (root) {
  const MI = (root.MI = root.MI || {});

  MI.browserTTS = {
    create() {
      const ss = root.speechSynthesis;
      if (!ss || typeof root.SpeechSynthesisUtterance !== 'function') return null;
      let list = [], handlers = [], gen = 0, rate = 1, picks = MI.speech.pickVoices([]);
      const load = () => {
        try { list = ss.getVoices().filter((v) => /^pt/i.test(v.lang)).map((v) => ({ id: v.voiceURI, label: `${v.name} (${v.lang})`, name: v.name, lang: v.lang, _v: v })); } catch (e) { list = []; }
        picks = MI.speech.pickVoices(list);
      };
      load();
      if (ss.addEventListener) ss.addEventListener('voiceschanged', load);
      const emit = (state) => handlers.forEach((h) => h({ state }));
      const find = (id) => list.find((v) => v.id === id);

      const api = {
        kind: 'browser', maxChars: 220, merge: false, rate: true,   // trechos curtos: o Chrome corta falas longas
        get voices() { return list; },
        get defaults() { return { narrator: picks.narrator.id, female: picks.female.id, male: picks.male.id }; },
        unlock() {},
        async speak(segments, o = {}) {
          if (!segments.length) return;
          const me = ++gen; ss.cancel(); emit('speaking');
          try {
            for (const seg of segments) {
              if (me !== gen) return;
              await new Promise((ok) => {
                const u = new root.SpeechSynthesisUtterance(seg.text);
                u.lang = 'pt-BR';
                const want = (seg.pick && seg.pick.browser) || (o.voices && o.voices[seg.voice]) || picks[seg.voice].id;
                const v = find(want);
                if (v) u._voice = v;
                if (v) u.voice = v._v;
                const base = picks[seg.voice];
                u.pitch = !v || v.id === base.id ? base.pitch : 1;   // sem voz própria do gênero, o tom faz a diferença
                u.rate = (o.rate || rate) * (base.rate || 1);
                u.onend = u.onerror = () => ok();
                ss.speak(u);
              });
            }
          } finally { if (me === gen) emit('idle'); }
        },
        async stop() { gen++; try { ss.cancel(); } catch (e) { /* já parado */ } emit('idle'); },
        setRate(r) { rate = r; },
        onState(h) { handlers.push(h); return () => { handlers = handlers.filter((x) => x !== h); }; },
      };
      return api;
    },
  };
  if (typeof module !== 'undefined') module.exports = MI.browserTTS;
})(typeof window !== 'undefined' ? window : globalThis);
