// Som procedural (WebAudio, sem arquivos): ambiente por cena e efeitos dos dados.
// Nada toca nem é criado antes de um clique: enable() precisa ser chamado de um gesto do usuário.
(function (root) {
  const MI = (root.MI = root.MI || {});
  const AC = root.AudioContext || root.webkitAudioContext;
  const supported = !!AC;

  let ctx = null, master = null, enabled = false, volume = 0.5, ducked = false, current = '', bed = null, noiseBuf = null;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const safe = (fn) => { try { return fn(); } catch (e) { /* som é opcional: nunca derruba o jogo */ } };

  function level() { return volume * (ducked ? 0.3 : 1); }
  function applyLevel() { if (master) master.gain.setTargetAtTime(enabled ? level() : 0, ctx.currentTime, 0.25); }

  function noise() {   // 2 s de ruído branco, reaproveitado em tudo
    if (noiseBuf) return noiseBuf;
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }
  function loopNoise(out, type, freq, q = 0.7, gain = 1) {
    const src = ctx.createBufferSource(); src.buffer = noise(); src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.value = gain;
    src.connect(f); f.connect(g); g.connect(out); src.start();
    return { src, f, g };
  }
  function lfo(param, rate, depth) {   // variação lenta de um parâmetro
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = rate; g.gain.value = depth; o.connect(g); g.connect(param); o.start();
    return o;
  }
  function burst(out, { freq = 2000, q = 2, dur = 0.05, gain = 0.3, type = 'bandpass' } = {}) {   // estalo/gota curta
    const t = ctx.currentTime, src = ctx.createBufferSource(); src.buffer = noise();
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(out); src.start(t, Math.random(), dur + 0.02);
  }
  function tone(out, { freq = 800, to = null, dur = 0.2, gain = 0.15, type = 'sine', at = 0 } = {}) {
    const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.05);
  }
  // agenda `fn` em intervalos aleatórios até a cena parar
  function every(list, min, max, fn) {
    let stopped = false, id;
    const tick = () => { if (stopped) return; safe(fn); id = setTimeout(tick, rnd(min, max) * 1000); };
    id = setTimeout(tick, rnd(min, max) * 1000);
    list.push(() => { stopped = true; clearTimeout(id); });
  }
  function echoBus(out) {
    const d = ctx.createDelay(1); d.delayTime.value = 0.34;
    const fb = ctx.createGain(); fb.gain.value = 0.45; const wet = ctx.createGain(); wet.gain.value = 0.6;
    d.connect(fb); fb.connect(d); d.connect(wet); wet.connect(out);
    const dry = ctx.createGain(); dry.connect(out); dry.connect(d);
    return dry;
  }

  const BUILD = {
    chuva(out, stops) {
      loopNoise(out, 'highpass', 900, 0.5, 0.22); loopNoise(out, 'lowpass', 5200, 0.5, 0.22);
      every(stops, 0.03, 0.12, () => burst(out, { freq: rnd(2500, 5500), q: 3, dur: 0.03, gain: rnd(0.05, 0.16) }));
    },
    vento(out) {
      const n = loopNoise(out, 'bandpass', 420, 0.8, 0.55);
      lfo(n.f.frequency, 0.09, 220); lfo(n.g.gain, 0.13, 0.25);
    },
    fogueira(out, stops) {
      loopNoise(out, 'lowpass', 420, 0.5, 0.35);
      every(stops, 0.08, 0.6, () => burst(out, { freq: rnd(900, 2600), q: 4, dur: rnd(0.02, 0.07), gain: rnd(0.15, 0.4) }));
    },
    caverna(out, stops) {
      loopNoise(out, 'lowpass', 160, 0.7, 0.4);
      const bus = echoBus(out);
      every(stops, 1.5, 5, () => tone(bus, { freq: rnd(900, 1500), to: rnd(450, 700), dur: 0.14, gain: 0.18 }));
    },
    taverna(out, stops) {
      const n = loopNoise(out, 'bandpass', 320, 0.4, 0.45);
      lfo(n.g.gain, 0.2, 0.18);
      every(stops, 4, 12, () => { const f = rnd(2200, 3200); tone(out, { freq: f, dur: 0.35, gain: 0.07 }); tone(out, { freq: f * 1.5, dur: 0.25, gain: 0.04, at: 0.04 }); });
    },
    floresta(out, stops) {
      const n = loopNoise(out, 'lowpass', 650, 0.6, 0.18); lfo(n.g.gain, 0.11, 0.08);
      every(stops, 2, 7, () => {
        const base = rnd(2200, 3600), k = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < k; i++) tone(out, { freq: base, to: base * rnd(0.8, 1.3), dur: 0.09, gain: 0.07, at: i * 0.12 });
      });
    },
    cidade(out, stops) {
      const n = loopNoise(out, 'bandpass', 380, 0.4, 0.28); lfo(n.g.gain, 0.17, 0.1);
      every(stops, 6, 16, () => tone(out, { freq: rnd(180, 260), to: 90, dur: 0.5, gain: 0.05 }));
    },
    silencio() {},
  };

  function stopBed(b, fade = 1.2) {
    if (!b) return;
    b.stops.forEach((s) => safe(s));
    safe(() => { b.out.gain.setTargetAtTime(0, ctx.currentTime, fade / 3); });
    setTimeout(() => safe(() => b.out.disconnect()), fade * 1000 + 300);
  }
  function startBed(name) {
    const out = ctx.createGain(); out.gain.value = 0; out.connect(master);
    const stops = [];
    safe(() => BUILD[name](out, stops));
    out.gain.setTargetAtTime(1, ctx.currentTime, 0.5);
    return { name, out, stops };
  }

  const A = (MI.audio = {
    supported,
    state: () => (ctx ? ctx.state : null),     // null = nada foi criado ainda
    current: () => (bed ? bed.name : ''),
    isOn: () => enabled,
    // Chamar só de dentro de um clique.
    enable(on) {
      if (!supported) return false;
      if (on) {
        if (!ctx) { ctx = new AC(); master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination); }
        safe(() => ctx.resume());
        enabled = true; applyLevel();
        if (current && !bed) bed = startBed(current);
      } else {
        enabled = false; applyLevel();
        stopBed(bed); bed = null;
      }
      return enabled;
    },
    setAmbience(name) {
      name = BUILD[name] ? name : '';
      if (name === current) return;
      current = name;
      if (!enabled || !ctx) return;
      stopBed(bed); bed = name ? startBed(name) : null;
    },
    setVolume(v) { volume = Math.max(0, Math.min(1, +v || 0)); applyLevel(); },
    duck(on) { ducked = !!on; applyLevel(); },
    // 'roll' (rolando), 'crit', 'fumble'
    dice(kind) {
      if (!enabled || !ctx) return;
      safe(() => {
        if (kind === 'roll') for (let i = 0; i < 7; i++) setTimeout(() => safe(() => burst(master, { freq: rnd(1400, 2600), q: 5, dur: 0.04, gain: rnd(0.25, 0.5) })), i * 95 + rnd(0, 30));
        else if (kind === 'crit') [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(master, { freq: f, dur: 0.45, gain: 0.16, at: i * 0.09 }));
        else if (kind === 'fumble') { tone(master, { freq: 200, to: 60, dur: 0.6, gain: 0.3, type: 'sawtooth' }); tone(master, { freq: 110, to: 45, dur: 0.7, gain: 0.25, at: 0.05 }); }
      });
    },
  });
  if (typeof module !== 'undefined') module.exports = A;
})(typeof window !== 'undefined' ? window : globalThis);
