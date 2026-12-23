// Trendificator public site. No dependency, no network request, nothing stored.
(() => {
  'use strict';
  const doc = document;
  const $ = (sel, el = doc) => el.querySelector(sel);
  const $$ = (sel, el = doc) => [...el.querySelectorAll(sel)];
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  // ---- The app's rhythm rule -------------------------------------------
  // Ported from packages/modules/recording/lib/src/domain/pacing.dart: each
  // word lasts in proportion to its syllables at `wpm` words per minute
  // (180–900 ms), plus a pause after a comma (250 ms) or a full stop
  // (450 ms). Caption blocks hold up to 3 words and break at punctuation.
  const WPM = { min: 110, max: 220, initial: 145 };
  const LEAD_IN_MS = 400;
  const TAIL_MS = 900;
  const MAX_WORDS_PER_BLOCK = 3;

  const syllables = (word) => (word.match(/[aeiouáéíóúâêôãõàü]+/gi) || [1]).length;

  function buildPacing(script, wpm) {
    const speed = Math.min(WPM.max, Math.max(WPM.min, wpm));
    const msPerSyllable = 60000 / speed / 2.2;
    const timings = [];
    let t = LEAD_IN_MS;
    let block = 0;
    let inBlock = 0;
    for (const word of script.split(/\s+/).filter(Boolean)) {
      const dur = Math.min(900, Math.max(180, syllables(word) * msPerSyllable));
      timings.push({ word, startMs: Math.round(t), endMs: Math.round(t + dur), block });
      t += dur;
      inBlock += 1;
      const comma = /[,;:]$/.test(word);
      const stop = /[.!?]$/.test(word);
      if (comma) t += 250;
      if (stop) t += 450;
      if (comma || stop || inBlock >= MAX_WORDS_PER_BLOCK) {
        block += 1;
        inBlock = 0;
      }
    }
    return timings;
  }

  const takeDuration = (timings) => (timings.length ? timings[timings.length - 1].endMs : LEAD_IN_MS) + TAIL_MS;

  function activeWordAt(timings, elapsedMs) {
    let active = -1;
    for (let i = 0; i < timings.length; i += 1) if (elapsedMs >= timings[i].startMs) active = i;
    return active;
  }

  // ---- Drawing words -----------------------------------------------------
  function drawWords(el, words, active) {
    el.textContent = '';
    words.forEach((word, i) => {
      const span = doc.createElement('span');
      span.className = i === active ? 'w on' : 'w';
      span.textContent = word;
      el.append(span, i < words.length - 1 ? ' ' : '');
    });
  }

  // Lights the teleprompter word by word.
  function drawPrompter(el, timings, active) {
    const words = timings.map((t) => t.word);
    if (el.dataset.words !== words.join(' ')) {
      drawWords(el, words, active);
      el.dataset.words = words.join(' ');
      return;
    }
    $$('.w', el).forEach((span, i) => span.classList.toggle('on', i === active));
  }

  // Shows the caption block of the active word, the active word highlighted.
  function drawCaption(el, timings, active) {
    if (active < 0) {
      el.textContent = '';
      el.dataset.block = '';
      return;
    }
    const block = timings[active].block;
    const first = timings.findIndex((t) => t.block === block);
    const words = timings.filter((t) => t.block === block).map((t) => t.word.replace(/[.,;:!?]+$/, ''));
    if (el.dataset.block !== String(block)) {
      drawWords(el, words, active - first);
      el.dataset.block = String(block);
    } else {
      $$('.w', el).forEach((span, i) => span.classList.toggle('on', i === active - first));
    }
  }

  // Plays `timings` on a clock; `draw(active)` runs on every change.
  function play(timings, draw, done) {
    const total = takeDuration(timings);
    const start = performance.now();
    let last = -2;
    let frame = 0;
    const tick = (now) => {
      const elapsed = now - start;
      const active = elapsed > total - TAIL_MS + 200 ? -1 : activeWordAt(timings, elapsed);
      if (active !== last) {
        last = active;
        draw(active);
      }
      if (elapsed >= total) {
        done?.();
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }

  const wait = (ms, signal) =>
    new Promise((resolve, reject) => {
      const id = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => {
        clearTimeout(id);
        reject(new DOMException('stopped', 'AbortError'));
      });
    });

  const playAsync = (timings, draw, signal) =>
    new Promise((resolve, reject) => {
      const cancel = play(timings, draw, resolve);
      signal?.addEventListener('abort', () => {
        cancel();
        reject(new DOMException('stopped', 'AbortError'));
      });
    });

  // Runs `loop(signal)` only while `el` is on screen and motion is allowed.
  function whileVisible(el, loop) {
    let controller = null;
    const stop = () => {
      controller?.abort();
      controller = null;
    };
    const start = () => {
      if (controller || calm.matches) return;
      controller = new AbortController();
      loop(controller.signal).catch(() => {});
    };
    let visible = false;
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      visible ? start() : stop();
    }).observe(el);
    calm.addEventListener('change', () => (calm.matches || !visible ? stop() : start()));
    doc.addEventListener('visibilitychange', () => (doc.hidden || !visible ? stop() : start()));
    return { start, stop, isVisible: () => visible };
  }

  // ---- Hero: the headline reads itself once, the phone loops the hooks ----
  const h1 = $('.hero h1');
  if (h1 && !calm.matches) {
    const label = h1.textContent.replace(/\s+/g, ' ').trim();
    const walker = doc.createTreeWalker(h1, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    const spans = [];
    for (const node of nodes) {
      const frag = doc.createDocumentFragment();
      for (const part of node.textContent.split(/(\s+)/)) {
        if (!part.trim()) {
          frag.append(part);
          continue;
        }
        const span = doc.createElement('span');
        span.className = 'w';
        span.textContent = part;
        spans.push(span);
        frag.append(span);
      }
      node.replaceWith(frag);
    }
    h1.setAttribute('aria-label', label);
    const timings = buildPacing(spans.map((s) => s.textContent).join(' '), 150);
    h1.classList.add('reading');
    play(
      timings,
      (active) => spans.forEach((s, i) => {
        s.classList.toggle('on', i === active);
        s.classList.toggle('said', active < 0 ? true : i < active);
      }),
      () => h1.classList.remove('reading'),
    );
    setTimeout(() => h1.classList.remove('reading'), takeDuration(timings) + 400);
  }

  const heroPhone = $('[data-hero-phone]');
  if (heroPhone) {
    const prompter = $('.prompter', heroPhone);
    const tag = $('.cam-tag b', heroPhone);
    const hooks = $$('[data-hook]', heroPhone.closest('.hero') || doc).map((el) => el.dataset.hook);
    const tagText = tag?.dataset.pattern;
    if (hooks.length) {
      whileVisible(heroPhone, async (signal) => {
        for (let i = 0; ; i = (i + 1) % hooks.length) {
          const timings = buildPacing(hooks[i], WPM.initial);
          if (tag && tagText) tag.textContent = tagText.replace('#', String(i + 1));
          drawPrompter(prompter, timings, -1);
          await wait(700, signal);
          heroPhone.classList.add('is-rec');
          await playAsync(timings, (active) => drawPrompter(prompter, timings, active), signal).finally(() =>
            heroPhone.classList.remove('is-rec'),
          );
          await wait(900, signal);
        }
      });
    }
  }

  // ---- Story: the sticky phone follows the step being read ---------------
  const story = $('[data-story]');
  if (story) {
    const steps = $$('.step', story);
    const screens = $$('.scr', story);
    const storyPrompter = $('.scr-cam .prompter', story);
    const storyCaption = $('.scr-video .caption', story);
    const storyCam = $('.scr-cam', story);
    const line = story.dataset.line || '';
    let current = -1;
    let loopStop = null;

    const loopScreen = (index) => {
      loopStop?.abort();
      loopStop = null;
      const timings = buildPacing(line, WPM.initial);
      const isCam = screens[index] === storyCam;
      const isVideo = screens[index]?.classList.contains('scr-video');
      if (!isCam && !isVideo) return;
      const target = isCam ? storyPrompter : storyCaption;
      const draw = isCam ? drawPrompter : drawCaption;
      if (calm.matches) {
        draw(target, timings, 1);
        return;
      }
      loopStop = new AbortController();
      const signal = loopStop.signal;
      (async () => {
        for (;;) {
          storyCam.classList.toggle('is-rec', isCam);
          await playAsync(timings, (active) => draw(target, timings, active), signal);
          await wait(500, signal);
        }
      })().catch(() => {});
    };

    const show = (index) => {
      if (index === current) return;
      current = index;
      steps.forEach((step, i) => step.classList.toggle('is-on', i === index));
      screens.forEach((screen, i) => screen.classList.toggle('is-on', i === index));
      loopScreen(index);
    };

    const pick = () => {
      const wide = matchMedia('(min-width: 900px)').matches;
      const y = innerHeight * (wide ? 0.5 : 0.74);
      let best = 0;
      let bestGap = Infinity;
      steps.forEach((step, i) => {
        const rect = step.getBoundingClientRect();
        const gap = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
        if (gap < bestGap) {
          bestGap = gap;
          best = i;
        }
      });
      show(best);
    };

    let queued = false;
    const onScroll = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        pick();
      });
    };
    new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        addEventListener('scroll', onScroll, { passive: true });
        addEventListener('resize', onScroll);
        pick();
      } else {
        removeEventListener('scroll', onScroll);
        removeEventListener('resize', onScroll);
        loopStop?.abort();
        current = -1;
      }
    }).observe(story);
    calm.addEventListener('change', () => {
      const index = current;
      current = -1;
      if (index >= 0) show(index);
    });
  }

  // ---- Demo: read at the app's rhythm, then see the caption ---------------
  const demo = $('[data-demo]');
  if (demo) {
    const phone = $('.phone', demo);
    const cam = $('.scr-cam', demo);
    const video = $('.scr-video', demo);
    const prompter = $('.prompter', demo);
    const caption = $('.caption', demo);
    const count = $('.count', demo);
    const status = $('[data-status]', demo);
    const text = $('textarea', demo);
    const speed = $('input[type="range"]', demo);
    const speedOut = $('output', demo);
    const startBtn = $('[data-start]', demo);
    const practiceBtn = $('[data-practice]', demo);
    const aha = $('[data-aha]', demo);
    const picks = $$('.pick[data-script]', demo);
    const msg = demo.dataset;
    let running = null;

    const script = () => text.value.replace(/\s+/g, ' ').trim() || text.defaultValue.trim();
    const timingsNow = () => buildPacing(script(), Number(speed.value));
    const say = (html) => {
      status.innerHTML = html;
    };
    const screen = (el) => {
      cam.classList.toggle('is-on', el === cam);
      video.classList.toggle('is-on', el === video);
    };
    const seconds = (timings) => (takeDuration(timings) / 1000).toFixed(1).replace('.', msg.decimal || '.');

    const idle = () => {
      const timings = timingsNow();
      screen(cam);
      phone.classList.remove('is-rec');
      prompter.classList.remove('practice');
      count.classList.remove('is-on');
      drawPrompter(prompter, timings, -1);
      speedOut.textContent = msg.speed.replace('#', speed.value).replace('@', seconds(timings));
    };

    const stop = () => {
      running?.abort();
      running = null;
      startBtn.textContent = startBtn.dataset.idle;
      practiceBtn.disabled = false;
    };

    async function run(practice) {
      stop();
      const controller = new AbortController();
      running = controller;
      const { signal } = controller;
      const timings = timingsNow();
      startBtn.textContent = startBtn.dataset.stop;
      practiceBtn.disabled = true;
      aha.hidden = true;
      try {
        idle();
        showPhone();
        prompter.classList.toggle('practice', practice);
        say(practice ? msg.practice : msg.ready);
        for (const n of [3, 2, 1]) {
          count.classList.add('is-on');
          count.replaceChildren(Object.assign(doc.createElement('span'), { textContent: String(n) }));
          await wait(750, signal);
        }
        count.classList.remove('is-on');
        if (!practice) phone.classList.add('is-rec');
        say(practice ? msg.practicing : msg.reading);
        await playAsync(timings, (active) => drawPrompter(prompter, timings, active), signal);
        phone.classList.remove('is-rec');
        if (practice) {
          say(msg.practiced);
        } else {
          say(msg.building);
          await wait(900, signal);
          screen(video);
          drawCaption(caption, timings, -1);
          say(msg.captions);
          await playAsync(timings, (active) => drawCaption(caption, timings, active), signal);
          await playAsync(timings, (active) => drawCaption(caption, timings, active), signal);
          drawCaption(caption, timings, Math.min(1, timings.length - 1));
          say(msg.done);
          aha.hidden = false;
        }
      } catch (error) {
        if (error.name !== 'AbortError') throw error;
        if (running === null || running === controller) {
          idle();
          say(msg.idle);
        }
      } finally {
        if (running === controller) {
          running = null;
          startBtn.textContent = practice ? startBtn.dataset.idle : startBtn.dataset.again;
          practiceBtn.disabled = false;
          prompter.classList.remove('practice');
        }
      }
    }

    startBtn.addEventListener('click', () => (running ? (stop(), idle(), say(msg.idle)) : run(false)));
    practiceBtn.addEventListener('click', () => run(true));
    speed.addEventListener('input', () => {
      if (!running) idle();
      else speedOut.textContent = msg.speed.replace('#', speed.value).replace('@', seconds(timingsNow()));
    });
    text.addEventListener('input', () => {
      picks.forEach((p) => p.setAttribute('aria-pressed', String(p.dataset.script === text.value)));
      if (!running) idle();
    });
    // Brings the phone back on screen when the controls below it were used.
    const showPhone = () => {
      const rect = phone.getBoundingClientRect();
      if (rect.top >= 60 && rect.bottom <= innerHeight) return;
      phone.parentElement.scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth', block: 'start' });
    };
    const load = (value) => {
      stop();
      text.value = value;
      picks.forEach((p) => p.setAttribute('aria-pressed', String(p.dataset.script === value)));
      idle();
      say(msg.idle);
    };
    picks.forEach((p) => p.addEventListener('click', () => (load(p.dataset.script), showPhone())));

    // "Testar" on a trend of the list loads its hook here.
    $$('[data-try]').forEach((button) =>
      button.addEventListener('click', () => {
        load(button.dataset.try);
        phone.parentElement.scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth', block: 'start' });
        startBtn.focus({ preventScroll: true });
      }),
    );

    idle();
    say(msg.idle);
  }

  // ---- Multiplier: pick a hook and a call to action ----------------------
  const mix = $('[data-mix]');
  if (mix) {
    const hooks = $$('[data-hook-pick]', mix);
    const calls = $$('[data-call-pick]', mix);
    const cells = $$('.grid9 i', mix);
    const out = $('[data-mix-script]', mix);
    const title = $('[data-mix-title]', mix);
    const body = mix.dataset.body;
    const state = { hook: 0, call: 0 };
    const render = () => {
      hooks.forEach((b, i) => b.setAttribute('aria-pressed', String(i === state.hook)));
      calls.forEach((b, i) => b.setAttribute('aria-pressed', String(i === state.call)));
      cells.forEach((cell, i) => cell.classList.toggle('is-on', i === state.hook * calls.length + state.call));
      title.textContent = mix.dataset.title
        .replace('#', String(state.hook * calls.length + state.call + 1))
        .replace('@', String(state.hook + 1))
        .replace('$', String(state.call + 1));
      out.replaceChildren(
        ...[hooks[state.hook].dataset.hookPick, body, calls[state.call].dataset.callPick].map((line, i) => {
          const span = doc.createElement('span');
          if (i === 1) span.textContent = line;
          else span.append(Object.assign(doc.createElement('b'), { textContent: line }));
          return span;
        }),
      );
    };
    hooks.forEach((b, i) => b.addEventListener('click', () => ((state.hook = i), render())));
    calls.forEach((b, i) => b.addEventListener('click', () => ((state.call = i), render())));
    render();
  }

  // ---- Share ---------------------------------------------------------------
  $$('[data-share]').forEach((button) => {
    const canShare = typeof navigator.share === 'function';
    const canCopy = Boolean(navigator.clipboard?.writeText);
    if (!canShare && !canCopy) return;
    const url = $('link[rel="canonical"]')?.href || location.href;
    const label = button.textContent;
    button.hidden = false;
    button.addEventListener('click', async () => {
      try {
        if (canShare) {
          await navigator.share({ title: doc.title, text: button.dataset.share, url });
        } else {
          await navigator.clipboard.writeText(url);
          button.textContent = button.dataset.copied;
          setTimeout(() => (button.textContent = label), 2200);
        }
      } catch {
        // The visitor closed the share sheet: nothing to do.
      }
    });
  });

  // ---- Reveal on scroll ------------------------------------------------------
  const reveals = $$('.reveal');
  if (reveals.length) {
    const seen = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('in');
          seen.unobserve(entry.target);
        }),
      { rootMargin: '0px 0px -8% 0px' },
    );
    reveals.forEach((el) => seen.observe(el));
  }
})();
