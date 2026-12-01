(() => {
  const DATA = window.QURAN_125_DATA;
  const WORDS = DATA.words;
  const CATEGORIES = DATA.categories;
  const TOTAL_OCCURS = DATA.meta.totalOccurs;

  const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
  const toBnNum = (n) => String(n).replace(/\d/g, (d) => BN_DIGITS[Number(d)]);

  const POS_LABELS = {
    noun: "ইসম (Noun)",
    verb: "ফে'ল (Verb)",
    particle: "হরফ (Particle)",
  };

  // State
  let selectedNum = 1;
  let currentFilter = "all";
  let currentSort = "book";
  let searchQuery = "";
  let playbackRate = 1.0;
  let currentAudio = null;
  let isAutoPlaying = false;
  let autoPlayTimer = null;
  let isLooping = false;

  let learnedSet = new Set(JSON.parse(localStorage.getItem("qw125_learned") || "[]"));
  let weakSet = new Set(JSON.parse(localStorage.getItem("qw125_weak") || "[]"));
  let masteryMap = JSON.parse(localStorage.getItem("qw125_mastery") || "{}");

  // Voice recorder state
  let mediaRecorder = null;
  let recordedChunks = [];
  let recordedAudioUrl = null;
  let isRecording = false;
  let recAudioCtx = null;
  let recRafId = null;
  let recMaxTimer = null;

  // Flashcard state
  let fcList = [...WORDS];
  let fcIndex = 0;

  // Quiz state
  let quizMode = "ar-bn";
  let quizScore = 0;
  let quizTotal = 0;
  let quizStreak = 0;
  let quizAnswered = false;
  let currentQuizWord = null;
  let timedBest = Number(localStorage.getItem("qw125_timed_best") || "0");
  let timedLeft = 60;
  let timedScore = 0;
  let timedTimerId = null;
  let timedRunning = false;

  function stripTashkeel(str) {
    return String(str || "")
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
      .replace(/[أإآ]/g, "ا")
      .trim();
  }

  function speakArabicText(text) {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "ar-SA";
      u.rate = playbackRate * 0.9;
      window.speechSynthesis.speak(u);
    }
  }

  function updateStreakUI(increment = false) {
    const d = new Date();
    const today = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    const y = new Date(Date.now() - 86400000);
    const yesterday = `${y.getFullYear()}-${y.getMonth() + 1}-${y.getDate()}`;
    let savedDate = localStorage.getItem("qw125_today_date");
    let todayCount = Number(localStorage.getItem("qw125_today_count") || "0");
    let streak = Number(localStorage.getItem("qw125_streak") || "1");

    if (savedDate !== today) {
      streak = savedDate === yesterday ? streak + 1 : 1;
      todayCount = 0;
      localStorage.setItem("qw125_today_date", today);
      localStorage.setItem("qw125_streak", String(streak));
    }
    if (increment) {
      todayCount += 1;
      localStorage.setItem("qw125_today_count", String(todayCount));
    }
    const sEl = document.getElementById("streakDaysText");
    const tEl = document.getElementById("todayCountText");
    if (sEl) sEl.textContent = toBnNum(streak);
    if (tEl) tEl.textContent = toBnNum(todayCount);
  }

  function saveProgress() {
    localStorage.setItem("qw125_learned", JSON.stringify([...learnedSet]));
    localStorage.setItem("qw125_weak", JSON.stringify([...weakSet]));
    localStorage.setItem("qw125_mastery", JSON.stringify(masteryMap));
    updateProgressUI();
    renderHeatmap();
  }

  function calcLearnedCoveragePct() {
    let sum = 0;
    for (const w of WORDS) {
      if (learnedSet.has(w.num)) sum += w.occurs;
    }
    return ((sum / TOTAL_OCCURS) * 50.0).toFixed(1);
  }

  function updateProgressUI() {
    const count = learnedSet.size;
    const pctBar = Math.round((count / 125) * 100);
    const covPct = calcLearnedCoveragePct();
    const pText = document.getElementById("progressText");
    const cText = document.getElementById("coveragePctText");
    const pBar = document.getElementById("progressBar");
    if (pText) pText.textContent = `${toBnNum(count)} / ১২৫`;
    if (cText) cText.textContent = `${toBnNum(covPct)}%`;
    if (pBar) pBar.style.width = `${pctBar}%`;
  }

  // Audio playback
  function stopCurrentAudio() {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.currentTime = 0;
      currentAudio = null;
    }
  }

  function playAudioFile(src, onEnded) {
    stopCurrentAudio();
    const audio = new Audio(src);
    audio.playbackRate = playbackRate;
    currentAudio = audio;
    audio.onended = () => { if (onEnded) onEnded(); };
    audio.onerror = () => { if (onEnded) onEnded(); };
    audio.play().catch(() => { if (onEnded) onEnded(); });
  }

  function playWord(word, cardEl) {
    if (!word) return;
    document.querySelectorAll(".word-card.playing").forEach((el) => el.classList.remove("playing"));
    if (cardEl) cardEl.classList.add("playing");
    playAudioFile(word.audio, () => {
      if (cardEl) cardEl.classList.remove("playing");
      if (isLooping && selectedNum === word.num && !isAutoPlaying) {
        setTimeout(() => {
          if (isLooping && selectedNum === word.num) playWord(word, cardEl);
        }, 450);
      }
    });
  }

  // Filtered & sorted words
  function getFilteredWords() {
    const q = searchQuery.trim().toLowerCase();
    const list = WORDS.filter((w) => {
      if (currentFilter === "noun" && w.pos !== "noun") return false;
      if (currentFilter === "verb" && w.pos !== "verb") return false;
      if (currentFilter === "particle" && w.pos !== "particle") return false;
      if (currentFilter === "unlearned" && learnedSet.has(w.num)) return false;
      if (currentFilter === "weak" && !weakSet.has(w.num)) return false;
      if (q) {
        const hay = `${w.ar} ${w.bn} ${w.en} ${w.translit} ${w.bnPron} ${w.root}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (currentSort === "freq-desc") list.sort((a, b) => b.occurs - a.occurs);
    else if (currentSort === "freq-asc") list.sort((a, b) => a.occurs - b.occurs);
    else if (currentSort === "unlearned") {
      list.sort((a, b) => Number(learnedSet.has(a.num)) - Number(learnedSet.has(b.num)) || a.num - b.num);
    } else {
      list.sort((a, b) => a.num - b.num);
    }
    return list;
  }

  function renderWordsGrid() {
    const grid = document.getElementById("wordsGrid");
    if (!grid) return;
    const list = getFilteredWords();
    if (!list.length) {
      grid.innerHTML = `<div class="glass-card" style="grid-column:1/-1; padding:24px; text-align:center; color:var(--text-muted);">কোনো শব্দ পাওয়া যায়নি।</div>`;
      return;
    }
    grid.innerHTML = list.map((w) => {
      const isLearned = learnedSet.has(w.num);
      const isWeak = weakSet.has(w.num);
      const isActive = selectedNum === w.num;
      return `
        <button type="button" class="word-card ${isActive ? "active" : ""} ${isLearned ? "learned" : ""} ${isWeak ? "weak" : ""}" data-num="${w.num}">
          ${isLearned ? `<span class="wc-status" title="শেখা হয়েছে">✓</span>` : isWeak ? `<span class="wc-status" style="background:var(--danger);" title="দুর্বল">!</span>` : ""}
          <div class="wc-top">
            <span class="wc-num">${toBnNum(w.num)}</span>
            <span class="wc-occurs">${toBnNum(w.occurs)}×</span>
          </div>
          <div class="wc-ar ${w.pos}">${w.ar}</div>
          <div class="wc-bn">${w.bn}</div>
        </button>
      `;
    }).join("");

    grid.querySelectorAll(".word-card").forEach((btn) => {
      btn.addEventListener("click", () => {
        const num = Number(btn.dataset.num);
        selectWord(num, true);
      });
    });
  }

  function selectWord(num, openSheet = false) {
    selectedNum = num;
    const word = WORDS.find((w) => w.num === num);
    if (!word) return;
    renderWordsGrid();
    renderInspector(word);
    const cardEl = document.querySelector(`.word-card[data-num="${num}"]`);
    playWord(word, cardEl);
    if (openSheet && window.innerWidth <= 920) {
      openMobileSheet();
    }
  }

  function renderInspector(word) {
    const box = document.getElementById("inspectorCard");
    if (!box || !word) return;
    const isLearned = learnedSet.has(word.num);
    const isWeak = weakSet.has(word.num);
    const catObj = CATEGORIES.find((c) => c.id === word.cat);

    box.innerHTML = `
      <div class="sheet-handle" aria-hidden="true"></div>
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;">
        <span class="pos-badge ${word.pos}">${POS_LABELS[word.pos]}</span>
        <div style="display:flex; align-items:center; gap:6px;">
          <span style="font-size:0.78rem; font-weight:700; color:var(--text-muted);">${toBnNum(word.num)} / ১২৫ • ${toBnNum(word.occurs)} বার</span>
          <button type="button" class="sheet-close-btn" id="inspCloseBtn" aria-label="বন্ধ করুন">✕</button>
        </div>
      </div>

      <div style="text-align:center; padding:8px 0 4px;">
        <div class="ar ${word.pos}" style="font-family:var(--font-ar-word); font-size:calc(3.2rem * var(--ar-scale, 1)); line-height:1.45; color:var(--pos-${word.pos});">${word.ar}</div>
        <div style="font-size:1.2rem; font-weight:800; color:var(--text); margin-top:2px;">${word.bn}</div>
        <div style="font-size:0.88rem; color:var(--text-muted);">${word.en} • <em>${word.translit}</em> (${word.bnPron})</div>
        ${word.root ? `<div style="margin-top:6px;"><span class="stat-pill" style="font-size:0.78rem;">মূল ধাতু: <span class="ar" style="font-size:1rem; font-weight:700;">${word.root}</span></span></div>` : ""}
      </div>

      <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:center; margin:12px 0;">
        <button type="button" class="btn btn-primary" id="inspPlayBtn">🔊 শুনুন</button>
        <button type="button" class="btn ${isLooping ? "btn-gold" : ""}" id="inspLoopBtn">${isLooping ? "🔁 লুপ চালু" : "🔁 লুপ"}</button>
        <button type="button" class="btn ${isLearned ? "btn-primary" : ""}" id="inspLearnBtn">${isLearned ? "✓ শেখা হয়েছে" : "✓ শিখেছি"}</button>
        <button type="button" class="btn ${isWeak ? "btn-danger" : ""}" id="inspWeakBtn">${isWeak ? "⚠️ দুর্বল" : "⚠️ কঠিন"}</button>
      </div>

      <!-- Voice Recorder -->
      <div class="info-block" style="margin-top:10px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <strong style="font-size:0.86rem;">🎙️ নিজ কণ্ঠ রেকর্ড ও তুলনা</strong>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-gold" id="recToggleBtn" style="padding:4px 10px; font-size:0.8rem;">${isRecording ? "⏹ থামান" : "🎙️ রেকর্ড"}</button>
            <button type="button" class="btn" id="recPlayBtn" style="padding:4px 10px; font-size:0.8rem;" ${recordedAudioUrl ? "" : "disabled"}>▶ শুনুন</button>
          </div>
        </div>
        <canvas id="recWaveCanvas" width="280" height="36" style="width:100%; height:36px; margin-top:6px; border-radius:8px; background:var(--glass-subtle); display:${isRecording ? "block" : "none"};"></canvas>
      </div>

      <!-- Ayah Example (Word-by-Word) -->
      <div class="ayah-box">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <strong style="font-size:0.84rem; color:var(--primary);">📖 কুরআনিক উদাহরণ (${word.ayahRef})</strong>
          <button type="button" class="btn" id="inspAyahPlayBtn" style="padding:3px 9px; font-size:0.76rem;">🔊 আয়াত শুনুন</button>
        </div>
        <div class="wbw-grid">
          ${(word.ayahWords || []).map((tok) => {
            const tPlain = stripTashkeel(tok.ar);
            const wPlain = stripTashkeel(word.ar);
            const isTarget = tPlain === wPlain || (wPlain.length >= 2 && tPlain.includes(wPlain));
            return `
              <div class="wbw-item ${isTarget ? "target" : ""}">
                <div class="wbw-ar">${tok.ar}</div>
                ${tok.bn ? `<div class="wbw-bn">${tok.bn}</div>` : ""}
                ${tok.en ? `<div class="wbw-en">${tok.en}</div>` : ""}
              </div>
            `;
          }).join("")}
        </div>
        <div style="font-size:0.86rem; font-weight:600; color:var(--text); margin-top:4px;">${word.ayahBn}</div>
        <div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">${word.ayahEn}</div>
      </div>

      ${word.combos && word.combos.length ? `
        <div style="margin-top:12px;">
          <strong style="font-size:0.84rem; color:var(--text-muted);">🔗 বিভিন্ন রূপ ও সংযুক্তি (ট্যাপ করে আরবি ও বাংলা অর্থ শুনুন):</strong>
          <div class="combo-list">
            ${word.combos.map((c) => {
              const ar = typeof c === "string" ? c : c.ar;
              const bn = typeof c === "string" ? "" : c.bn;
              const aAr = typeof c === "string" ? "" : c.audioAr;
              const aBn = typeof c === "string" ? "" : c.audioBn;
              return `<button type="button" class="combo-chip" data-ar="${ar}" data-bn="${bn}" data-audio-ar="${aAr}" data-audio-bn="${aBn}">${ar}</button>`;
            }).join("")}
          </div>
          <div class="combo-meaning-banner" id="comboMeaningBanner" aria-live="polite"></div>
        </div>
      ` : ""}

      <div style="display:flex; justify-content:space-between; align-items:center; margin-top:14px; padding-top:10px; border-top:1px solid var(--border);">
        <button type="button" class="btn" id="inspPrevBtn" ${word.num <= 1 ? "disabled" : ""}>⬅ আগের শব্দ</button>
        <span style="font-size:0.76rem; color:var(--text-muted);">${catObj ? `${catObj.icon} ${catObj.title}` : ""}</span>
        <button type="button" class="btn" id="inspNextBtn" ${word.num >= 125 ? "disabled" : ""}>পরের শব্দ ➡</button>
      </div>
    `;

    document.getElementById("inspCloseBtn")?.addEventListener("click", closeMobileSheet);
    document.getElementById("inspPlayBtn")?.addEventListener("click", () => {
      playWord(word, document.querySelector(`.word-card[data-num="${word.num}"]`));
    });
    document.getElementById("inspAyahPlayBtn")?.addEventListener("click", () => {
      playAudioFile(word.ayahAudio);
    });
    document.getElementById("inspLoopBtn")?.addEventListener("click", () => {
      isLooping = !isLooping;
      renderInspector(word);
      if (isLooping) playWord(word, document.querySelector(`.word-card[data-num="${word.num}"]`));
    });
    document.getElementById("inspLearnBtn")?.addEventListener("click", () => {
      if (learnedSet.has(word.num)) learnedSet.delete(word.num);
      else {
        learnedSet.add(word.num);
        weakSet.delete(word.num);
        updateStreakUI(true);
      }
      saveProgress();
      renderWordsGrid();
      renderInspector(word);
    });
    box.querySelectorAll(".combo-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        box.querySelectorAll(".combo-chip.playing").forEach((el) => el.classList.remove("playing"));
        chip.classList.add("playing");
        const ar = chip.dataset.ar || chip.textContent;
        const bn = chip.dataset.bn || "";
        const audioAr = chip.dataset.audioAr;
        const audioBn = chip.dataset.audioBn;
        const banner = document.getElementById("comboMeaningBanner");
        if (banner && bn) {
          banner.innerHTML = `<span class="ar" style="font-family:var(--font-ar-word); font-size:1.45rem; font-weight:700; color:var(--primary);">${ar}</span><span>— মানে হলো: <strong>"${bn}"</strong></span>`;
          banner.classList.add("show");
        }
        if (audioAr && audioBn) {
          playAudioFile(audioAr, () => {
            playAudioFile(audioBn, () => {
              chip.classList.remove("playing");
            });
          });
        } else if (audioAr) {
          playAudioFile(audioAr, () => chip.classList.remove("playing"));
        } else {
          speakArabicText(ar);
          setTimeout(() => chip.classList.remove("playing"), 900);
        }
      });
    });
    document.getElementById("inspWeakBtn")?.addEventListener("click", () => {
      if (weakSet.has(word.num)) weakSet.delete(word.num);
      else weakSet.add(word.num);
      saveProgress();
      renderWordsGrid();
      renderInspector(word);
    });
    document.getElementById("inspPrevBtn")?.addEventListener("click", () => {
      if (word.num > 1) selectWord(word.num - 1);
    });
    document.getElementById("inspNextBtn")?.addEventListener("click", () => {
      if (word.num < 125) selectWord(word.num + 1);
    });
    document.getElementById("recToggleBtn")?.addEventListener("click", toggleRecording);
    document.getElementById("recPlayBtn")?.addEventListener("click", () => {
      if (recordedAudioUrl) playAudioFile(recordedAudioUrl);
    });
  }

  // Mobile Bottom Sheet
  function openMobileSheet() {
    document.getElementById("inspectorCard")?.classList.add("open");
    document.getElementById("sheetBackdrop")?.classList.add("open");
  }
  function closeMobileSheet() {
    document.getElementById("inspectorCard")?.classList.remove("open");
    document.getElementById("sheetBackdrop")?.classList.remove("open");
  }

  // Voice Recorder with silence auto-stop
  async function toggleRecording() {
    if (isRecording) {
      stopRecording();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordedChunks = [];
      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) recordedChunks.push(e.data); };
      mediaRecorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordedAudioUrl) URL.revokeObjectURL(recordedAudioUrl);
        const blob = new Blob(recordedChunks, { type: "audio/webm" });
        recordedAudioUrl = URL.createObjectURL(blob);
        isRecording = false;
        if (recRafId) cancelAnimationFrame(recRafId);
        if (recAudioCtx) recAudioCtx.close().catch(() => {});
        clearTimeout(recMaxTimer);
        renderInspector(WORDS.find((w) => w.num === selectedNum));
      };
      mediaRecorder.start();
      isRecording = true;
      renderInspector(WORDS.find((w) => w.num === selectedNum));

      const canvas = document.getElementById("recWaveCanvas");
      if (canvas) {
        recAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const src = recAudioCtx.createMediaStreamSource(stream);
        const analyser = recAudioCtx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const ctx = canvas.getContext("2d");
        let silentFrames = 0;
        const draw = () => {
          if (!isRecording) return;
          analyser.getByteTimeDomainData(buf);
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.strokeStyle = "#198754";
          ctx.lineWidth = 2;
          ctx.beginPath();
          let maxDev = 0;
          for (let i = 0; i < buf.length; i++) {
            const v = buf[i] / 128.0;
            maxDev = Math.max(maxDev, Math.abs(v - 1));
            const y = (v * canvas.height) / 2;
            const x = (i / buf.length) * canvas.width;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
          if (maxDev < 0.03) silentFrames++;
          else silentFrames = 0;
          if (silentFrames > 90) {
            stopRecording();
            return;
          }
          recRafId = requestAnimationFrame(draw);
        };
        draw();
      }
      recMaxTimer = setTimeout(stopRecording, 6000);
    } catch {
      alert("মাইক্রোফোন অ্যাক্সেস পাওয়া যায়নি।");
    }
  }

  function stopRecording() {
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
    }
  }

  // Auto-play sequential
  function toggleAutoPlay() {
    const btn = document.getElementById("autoPlayBtn");
    if (isAutoPlaying) {
      isAutoPlaying = false;
      clearTimeout(autoPlayTimer);
      stopCurrentAudio();
      if (btn) btn.textContent = "▶ ধারাবাহিক শুনুন";
      return;
    }
    isAutoPlaying = true;
    if (btn) btn.textContent = "⏹ থামান";
    const list = getFilteredWords();
    let idx = Math.max(0, list.findIndex((w) => w.num === selectedNum));
    const step = () => {
      if (!isAutoPlaying || idx >= list.length) {
        isAutoPlaying = false;
        if (btn) btn.textContent = "▶ ধারাবাহিক শুনুন";
        return;
      }
      const w = list[idx++];
      selectedNum = w.num;
      renderWordsGrid();
      renderInspector(w);
      const cardEl = document.querySelector(`.word-card[data-num="${w.num}"]`);
      cardEl?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      playAudioFile(w.audio, () => {
        if (isAutoPlaying) autoPlayTimer = setTimeout(step, 550);
      });
    };
    step();
  }

  // Categories & Roots Tab
  function renderCategoriesTab() {
    const catGrid = document.getElementById("categoriesGrid");
    if (catGrid) {
      catGrid.innerHTML = CATEGORIES.map((c) => {
        const list = WORDS.filter((w) => w.cat === c.id);
        const occ = list.reduce((a, b) => a + b.occurs, 0);
        return `
          <div class="cat-card">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <h3 style="margin:0; font-size:1.05rem; color:var(--primary);">${c.icon} ${c.title}</h3>
              <span class="stat-pill" style="font-size:0.75rem;">${toBnNum(list.length)} শব্দ • ${toBnNum(occ)}×</span>
            </div>
            <p style="margin:4px 0 0; font-size:0.82rem; color:var(--text-muted);">${c.desc}</p>
            <div class="cat-word-pills">
              ${list.map((w) => `
                <button type="button" class="cat-word-pill" data-num="${w.num}">
                  <span class="ar-mini" style="color:var(--pos-${w.pos});">${w.ar}</span>
                  <span>${w.bn}</span>
                </button>
              `).join("")}
            </div>
          </div>
        `;
      }).join("");
    }

    const rootsMap = {};
    for (const w of WORDS) {
      if (!w.root) continue;
      if (!rootsMap[w.root]) rootsMap[w.root] = [];
      rootsMap[w.root].push(w);
    }
    const rootsSorted = Object.entries(rootsMap).sort((a, b) => b[1].length - a[1].length);
    const rootsGrid = document.getElementById("rootsGrid");
    if (rootsGrid) {
      rootsGrid.innerHTML = rootsSorted.map(([root, list]) => `
        <div class="cat-card">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span class="ar" style="font-size:1.5rem; font-weight:800; color:var(--primary);">${root}</span>
            <span class="stat-pill" style="font-size:0.75rem;">${toBnNum(list.length)}টি শব্দ</span>
          </div>
          <div class="cat-word-pills">
            ${list.map((w) => `
              <button type="button" class="cat-word-pill" data-num="${w.num}">
                <span class="ar-mini" style="color:var(--pos-${w.pos});">${w.ar}</span>
                <span>${w.bn}</span>
              </button>
            `).join("")}
          </div>
        </div>
      `).join("");
    }

    document.querySelectorAll(".cat-word-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        const num = Number(btn.dataset.num);
        switchTab("words");
        selectWord(num, true);
      });
    });
  }

  // Flashcards
  function updateFlashcardList() {
    const val = document.getElementById("fcFilterSelect")?.value || "all";
    fcList = WORDS.filter((w) => {
      if (val === "unlearned") return !learnedSet.has(w.num);
      if (val === "weak") return weakSet.has(w.num);
      if (val === "noun" || val === "verb" || val === "particle") return w.pos === val;
      if (val.startsWith("cat:")) return w.cat === val.slice(4);
      return true;
    });
    if (!fcList.length) fcList = [...WORDS];
    fcIndex = 0;
    renderFlashcard();
  }

  function renderFlashcard() {
    const w = fcList[fcIndex];
    const fcEl = document.getElementById("flashcardEl");
    const front = document.getElementById("fcFront");
    const back = document.getElementById("fcBack");
    const counter = document.getElementById("fcCounterText");
    if (!w || !front || !back) return;
    fcEl?.classList.remove("flipped");
    front.innerHTML = `
      <span class="pos-badge ${w.pos}" style="margin-bottom:10px;">${POS_LABELS[w.pos]} • ${toBnNum(w.occurs)}×</span>
      <div class="ar" style="font-family:var(--font-ar-word); font-size:3.6rem; color:var(--pos-${w.pos}); line-height:1.4;">${w.ar}</div>
      <div style="font-size:0.9rem; color:var(--text-muted); margin-top:6px;">${w.translit} (${w.bnPron})</div>
      <button type="button" class="btn btn-primary" id="fcAudioBtn" style="margin-top:14px;">🔊 উচ্চারণ শুনুন</button>
      <div style="font-size:0.75rem; color:var(--text-muted); margin-top:10px;">অর্থ দেখতে কার্ডে ট্যাপ করুন</div>
    `;
    back.innerHTML = `
      <div style="font-size:1.55rem; font-weight:800; color:var(--primary);">${w.bn}</div>
      <div style="font-size:1rem; color:var(--text-muted); margin-bottom:10px;">${w.en}</div>
      ${w.root ? `<div class="stat-pill" style="margin-bottom:10px;">মূল ধাতু: <span class="ar" style="font-weight:700;">${w.root}</span></div>` : ""}
      <div class="ayah-box" style="width:100%; text-align:right;">
        <div class="ayah-ar-line" style="font-size:1.2rem;">${w.ayahAr}</div>
        <div style="text-align:left; font-size:0.82rem; color:var(--text);">${w.ayahBn}</div>
      </div>
    `;
    if (counter) counter.textContent = `কার্ড: ${toBnNum(fcIndex + 1)} / ${toBnNum(fcList.length)}`;
    document.getElementById("fcAudioBtn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      playWord(w);
    });
  }

  // Quiz Engine
  function startQuizQuestion() {
    quizAnswered = false;
    const feedback = document.getElementById("quizFeedbackArea");
    const promptArea = document.getElementById("quizPromptArea");
    const optionsArea = document.getElementById("quizOptionsArea");
    if (!promptArea || !optionsArea) return;
    if (feedback) feedback.textContent = "";

    let pool = WORDS;
    if (quizMode === "weak") {
      if (weakSet.size > 0) {
        pool = WORDS.filter((w) => weakSet.has(w.num));
      } else if (feedback) {
        feedback.style.color = "var(--text-muted)";
        feedback.textContent = "এখনো কোনো দুর্বল শব্দ চিহ্নিত নেই — সব শব্দ থেকে প্রশ্ন করা হচ্ছে।";
      }
    }
    const target = pool[Math.floor(Math.random() * pool.length)];
    currentQuizWord = target;

    if (quizMode === "pos") {
      promptArea.innerHTML = `
        <div style="font-size:0.9rem; color:var(--text-muted); margin-bottom:6px;">এই শব্দটি কোন পদ (Part of Speech)?</div>
        <div class="ar" style="font-family:var(--font-ar-word); font-size:3rem; color:var(--primary);">${target.ar}</div>
        <div style="font-size:0.95rem; color:var(--text-muted);">${target.bn} (${target.en})</div>
      `;
      const posOpts = ["noun", "verb", "particle"];
      optionsArea.innerHTML = posOpts.map((p) => `<button type="button" class="quiz-opt" data-ans="${p}">${POS_LABELS[p]}</button>`).join("");
      optionsArea.querySelectorAll(".quiz-opt").forEach((btn) => {
        btn.addEventListener("click", () => handleQuizAnswer(btn, btn.dataset.ans === target.pos, POS_LABELS[target.pos]));
      });
      return;
    }

    const distractors = WORDS.filter((w) => w.num !== target.num).sort(() => Math.random() - 0.5).slice(0, 3);
    const options = [target, ...distractors].sort(() => Math.random() - 0.5);

    if (quizMode === "audio") {
      promptArea.innerHTML = `
        <div style="font-size:0.9rem; color:var(--text-muted); margin-bottom:10px;">উচ্চারণ শুনে সঠিক অর্থ বাছাই করুন:</div>
        <button type="button" class="btn btn-primary" id="quizPlayBtn" style="font-size:1.1rem; padding:10px 22px;">🔊 আবার শুনুন</button>
      `;
      playWord(target);
      document.getElementById("quizPlayBtn")?.addEventListener("click", () => playWord(target));
    } else if (quizMode === "bn-ar") {
      promptArea.innerHTML = `
        <div style="font-size:0.9rem; color:var(--text-muted); margin-bottom:6px;">নিচের অর্থের সঠিক আরবি শব্দ কোনটি?</div>
        <div style="font-size:1.5rem; font-weight:800; color:var(--primary);">${target.bn}</div>
        <div style="font-size:0.9rem; color:var(--text-muted);">${target.en}</div>
      `;
    } else {
      promptArea.innerHTML = `
        <div style="font-size:0.9rem; color:var(--text-muted); margin-bottom:6px;">এই কুরআনিক শব্দের অর্থ কী?</div>
        <div class="ar" style="font-family:var(--font-ar-word); font-size:3.1rem; color:var(--pos-${target.pos});">${target.ar}</div>
        <button type="button" class="btn" id="quizPlayBtn" style="margin-top:6px; padding:4px 12px;">🔊 শুনুন</button>
      `;
      document.getElementById("quizPlayBtn")?.addEventListener("click", () => playWord(target));
    }

    optionsArea.innerHTML = options.map((opt) => {
      const label = quizMode === "bn-ar"
        ? `<span class="ar" style="font-family:var(--font-ar-word); font-size:1.65rem;">${opt.ar}</span>`
        : `<span>${opt.bn} <small style="opacity:0.7;">(${opt.en})</small></span>`;
      return `<button type="button" class="quiz-opt" data-num="${opt.num}">${label}</button>`;
    }).join("");

    optionsArea.querySelectorAll(".quiz-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        const picked = Number(btn.dataset.num);
        handleQuizAnswer(btn, picked === target.num, `${target.ar} = ${target.bn}`);
      });
    });
  }

  function handleQuizAnswer(btn, isCorrect, correctLabel) {
    if (quizAnswered) return;
    quizAnswered = true;
    quizTotal++;
    const feedback = document.getElementById("quizFeedbackArea");

    if (isCorrect) {
      btn.classList.add("correct");
      quizScore++;
      quizStreak++;
      updateStreakUI(true);
      if (timedRunning) timedScore++;
      if (currentQuizWord) {
        masteryMap[currentQuizWord.num] = (masteryMap[currentQuizWord.num] || 0) + 1;
        if (masteryMap[currentQuizWord.num] >= 2) learnedSet.add(currentQuizWord.num);
        weakSet.delete(currentQuizWord.num);
      }
      if (feedback) {
        feedback.style.color = "var(--primary)";
        feedback.textContent = `✓ মাশাআল্লাহ! সঠিক উত্তর: ${correctLabel}`;
      }
    } else {
      btn.classList.add("wrong");
      quizStreak = 0;
      if (currentQuizWord) weakSet.add(currentQuizWord.num);
      if (feedback) {
        feedback.style.color = "var(--danger)";
        feedback.textContent = `✕ সঠিক উত্তর: ${correctLabel}`;
      }
    }
    saveProgress();
    updateQuizStatsUI();
    renderBadges();
    if (timedRunning) {
      document.getElementById("timedScoreText").textContent = toBnNum(timedScore);
      setTimeout(startQuizQuestion, 550);
    }
  }

  function updateQuizStatsUI() {
    document.getElementById("quizScoreText").textContent = toBnNum(quizScore);
    document.getElementById("quizTotalText").textContent = toBnNum(quizTotal);
    document.getElementById("quizStreakText").textContent = toBnNum(quizStreak);
    document.getElementById("timedBestText").textContent = toBnNum(timedBest);
  }

  function startTimedChallenge() {
    clearInterval(timedTimerId);
    timedRunning = true;
    timedLeft = 60;
    timedScore = 0;
    document.getElementById("timedBar").style.display = "block";
    document.getElementById("timedLeftText").textContent = toBnNum(timedLeft);
    document.getElementById("timedScoreText").textContent = toBnNum(timedScore);
    startQuizQuestion();
    timedTimerId = setInterval(() => {
      timedLeft--;
      document.getElementById("timedLeftText").textContent = toBnNum(timedLeft);
      if (timedLeft <= 0) {
        clearInterval(timedTimerId);
        timedRunning = false;
        if (timedScore > timedBest) {
          timedBest = timedScore;
          localStorage.setItem("qw125_timed_best", String(timedBest));
        }
        updateQuizStatsUI();
        alert(`⏱️ সময় শেষ! আপনি ৬০ সেকেন্ডে ${toBnNum(timedScore)}টি সঠিক উত্তর দিয়েছেন।`);
      }
    }, 1000);
  }

  function renderBadges() {
    const grid = document.getElementById("badgesGrid");
    if (!grid) return;
    const learned = learnedSet.size;
    const badges = [
      { id: "b1", title: "🌱 প্রথম ১০ শব্দ", ok: learned >= 10 },
      { id: "b2", title: "📘 ২৫% কুরআন বোঝা", ok: Number(calcLearnedCoveragePct()) >= 25 },
      { id: "b3", title: "🔥 ৫টি ধারাবাহিক সঠিক", ok: quizStreak >= 5 },
      { id: "b4", title: "⚡ স্পিড চ্যাম্পিয়ন (১০+)", ok: timedBest >= 10 },
      { id: "b5", title: "🏆 ১২৫ শব্দ সম্পূর্ণ (৫০%)", ok: learned >= 125 },
    ];
    grid.innerHTML = badges.map((b) => `
      <span class="stat-pill" style="opacity:${b.ok ? "1" : "0.42"}; border-color:${b.ok ? "var(--primary)" : "var(--border)"};">
        ${b.title} ${b.ok ? "✓" : "🔒"}
      </span>
    `).join("");
  }

  function renderHeatmap() {
    const hm = document.getElementById("heatmapGrid");
    if (!hm) return;
    hm.innerHTML = WORDS.map((w) => {
      const cls = learnedSet.has(w.num) ? "learned" : weakSet.has(w.num) ? "weak" : "";
      return `
        <button type="button" class="hm-cell ${cls}" data-num="${w.num}" title="${w.bn} (${toBnNum(w.occurs)}×)">
          <span class="hm-ar">${w.ar}</span>
          <span class="hm-num">${toBnNum(w.num)}</span>
        </button>
      `;
    }).join("");
    hm.querySelectorAll(".hm-cell").forEach((c) => {
      c.addEventListener("click", () => {
        const w = WORDS.find((x) => x.num === Number(c.dataset.num));
        if (w) playWord(w);
      });
    });
  }

  // Stats / 50% Milestone Tab
  function renderStatsTab() {
    const mGrid = document.getElementById("milestoneGrid");
    const posArea = document.getElementById("posBreakdownArea");
    const topList = document.getElementById("topWordsList");

    const covPct = calcLearnedCoveragePct();
    if (mGrid) {
      mGrid.innerHTML = `
        <div class="stat-card">
          <div style="font-size:0.84rem; color:var(--text-muted);">শেখা শব্দ</div>
          <div class="stat-big">${toBnNum(learnedSet.size)} / ১২৫</div>
        </div>
        <div class="stat-card">
          <div style="font-size:0.84rem; color:var(--text-muted);">আপনার কুরআন বোঝার হার</div>
          <div class="stat-big">${toBnNum(covPct)}% / ৫০%</div>
        </div>
        <div class="stat-card">
          <div style="font-size:0.84rem; color:var(--text-muted);">মোট পুনরাবৃত্তি (১২৫ শব্দ)</div>
          <div class="stat-big">${toBnNum(TOTAL_OCCURS)} বার</div>
        </div>
      `;
    }

    if (posArea) {
      const posStats = ["noun", "verb", "particle"].map((p) => {
        const list = WORDS.filter((w) => w.pos === p);
        const occ = list.reduce((a, b) => a + b.occurs, 0);
        const done = list.filter((w) => learnedSet.has(w.num)).length;
        return { p, count: list.length, occ, done };
      });
      posArea.innerHTML = posStats.map((s) => `
        <div style="margin-bottom:10px;">
          <div style="display:flex; justify-content:space-between; font-size:0.88rem; margin-bottom:4px;">
            <span class="pos-badge ${s.p}">${POS_LABELS[s.p]}</span>
            <span>শেখা: ${toBnNum(s.done)} / ${toBnNum(s.count)} • মোট ${toBnNum(s.occ)} বার</span>
          </div>
          <div class="progress-bar-wrap" style="width:100%;">
            <div class="progress-bar-fill" style="width:${Math.round((s.done / s.count) * 100)}%;"></div>
          </div>
        </div>
      `).join("");
    }

    if (topList) {
      const top10 = [...WORDS].sort((a, b) => b.occurs - a.occurs).slice(0, 10);
      topList.innerHTML = top10.map((w) => `
        <button type="button" class="cat-word-pill" data-num="${w.num}">
          <span class="ar-mini" style="color:var(--pos-${w.pos});">${w.ar}</span>
          <span>${w.bn} (${toBnNum(w.occurs)}×)</span>
        </button>
      `).join("");
      topList.querySelectorAll(".cat-word-pill").forEach((btn) => {
        btn.addEventListener("click", () => {
          const w = WORDS.find((x) => x.num === Number(btn.dataset.num));
          if (w) playWord(w);
        });
      });
    }
  }

  // Tab Switching
  function switchTab(tabName) {
    if (tabName !== "quiz" && timedRunning) {
      clearInterval(timedTimerId);
      timedRunning = false;
      const tb = document.getElementById("timedBar");
      if (tb) tb.style.display = "none";
    }
    document.querySelectorAll(".tab-btn, .m-nav-btn").forEach((b) => {
      const active = b.dataset.tab === tabName;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
    });
    document.querySelectorAll(".tab-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `panel-${tabName}`);
    });
    if (tabName === "stats") renderStatsTab();
    if (tabName === "flashcard") renderFlashcard();
  }

  // Settings & Theme
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("qw125_theme", theme);
    const btn = document.getElementById("themeBtn");
    const tog = document.getElementById("setDarkToggle");
    if (btn) btn.textContent = theme === "dark" ? "☀️" : "🌙";
    if (tog) tog.checked = theme === "dark";
  }

  function applyFocus(on) {
    document.body.classList.toggle("focus-mode", on);
    localStorage.setItem("qw125_focus", on ? "1" : "0");
    const tog = document.getElementById("setFocusToggle");
    if (tog) tog.checked = on;
  }

  function applyFont(fontName) {
    document.documentElement.style.setProperty("--font-ar-word", `'${fontName}', 'Amiri', serif`);
    localStorage.setItem("qw125_font", fontName);
    document.querySelectorAll(".font-pick-card").forEach((c) => {
      c.classList.toggle("active", c.dataset.font === fontName);
    });
  }

  function applyScale(scale) {
    document.documentElement.style.setProperty("--ar-scale", String(scale));
    localStorage.setItem("qw125_scale", String(scale));
    const lbl = document.getElementById("fontScaleVal");
    const rng = document.getElementById("fontScaleRange");
    if (lbl) lbl.textContent = `${toBnNum(Math.round(scale * 100))}%`;
    if (rng) rng.value = String(scale);
  }

  // Init
  function init() {
    applyTheme(localStorage.getItem("qw125_theme") || "light");
    applyFocus(localStorage.getItem("qw125_focus") === "1");
    applyFont(localStorage.getItem("qw125_font") || "Amiri");
    applyScale(Number(localStorage.getItem("qw125_scale") || "1"));

    updateProgressUI();
    updateStreakUI(false);
    renderWordsGrid();
    renderInspector(WORDS[0]);
    renderCategoriesTab();
    updateFlashcardList();
    updateQuizStatsUI();
    renderBadges();
    renderHeatmap();
    startQuizQuestion();

    // Tab clicks
    document.querySelectorAll(".tab-btn, .m-nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // Category subtabs
    document.querySelectorAll(".cat-subtab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".cat-subtab-btn").forEach((b) => b.classList.remove("active", "btn-primary"));
        btn.classList.add("active", "btn-primary");
        document.querySelectorAll(".cat-subview").forEach((v) => v.style.display = "none");
        document.getElementById(btn.dataset.cview).style.display = "block";
      });
    });

    // Search, Sort & Filters
    document.getElementById("wordSearchInput")?.addEventListener("input", (e) => {
      searchQuery = e.target.value;
      renderWordsGrid();
    });
    document.getElementById("wordsSortSelect")?.addEventListener("change", (e) => {
      currentSort = e.target.value;
      renderWordsGrid();
    });
    document.querySelectorAll(".pos-filter").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".pos-filter").forEach((b) => b.classList.remove("active", "btn-primary"));
        btn.classList.add("active", "btn-primary");
        currentFilter = btn.dataset.filter;
        renderWordsGrid();
      });
    });

    // Header buttons
    document.getElementById("playDuaBtn")?.addEventListener("click", () => playAudioFile("audio/dua.mp3"));
    document.getElementById("autoPlayBtn")?.addEventListener("click", toggleAutoPlay);
    document.getElementById("speedBtn")?.addEventListener("click", () => {
      playbackRate = playbackRate === 1.0 ? 0.75 : 1.0;
      document.getElementById("speedLabel").textContent = playbackRate === 1.0 ? "১.০x" : "০.৭৫x";
    });
    document.getElementById("themeBtn")?.addEventListener("click", () => {
      applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
    });
    document.getElementById("focusToggleBtn")?.addEventListener("click", () => {
      applyFocus(!document.body.classList.contains("focus-mode"));
    });
    document.getElementById("resetProgressBtn")?.addEventListener("click", () => {
      if (confirm("আপনার সব শেখার অগ্রগতি রিসেট করতে চান?")) {
        learnedSet.clear();
        weakSet.clear();
        masteryMap = {};
        saveProgress();
        renderWordsGrid();
        renderInspector(WORDS.find((w) => w.num === selectedNum));
      }
    });

    // Sheet backdrop & mobile swipe-to-dismiss
    document.getElementById("sheetBackdrop")?.addEventListener("click", closeMobileSheet);
    const inspEl = document.getElementById("inspectorCard");
    if (inspEl) {
      let touchStartY = 0;
      inspEl.addEventListener("touchstart", (e) => {
        if (inspEl.scrollTop <= 0) touchStartY = e.touches[0].clientY;
        else touchStartY = 0;
      }, { passive: true });
      inspEl.addEventListener("touchend", (e) => {
        if (touchStartY && e.changedTouches[0].clientY - touchStartY > 75) {
          closeMobileSheet();
        }
        touchStartY = 0;
      }, { passive: true });
    }

    // Show PWA install options when installable
    if (window.__pwaInstallPrompt) {
      document.getElementById("installAppRow")?.style && (document.getElementById("installAppRow").style.display = "flex");
    }
    window.addEventListener("beforeinstallprompt", () => {
      const row = document.getElementById("installAppRow");
      if (row) row.style.display = "flex";
      document.getElementById("installBanner")?.classList.add("show");
    });

    // Flashcard controls
    document.getElementById("flashcardEl")?.addEventListener("click", () => {
      document.getElementById("flashcardEl")?.classList.toggle("flipped");
    });
    document.getElementById("fcFilterSelect")?.addEventListener("change", updateFlashcardList);
    document.getElementById("fcShuffleBtn")?.addEventListener("click", () => {
      fcList.sort(() => Math.random() - 0.5);
      fcIndex = 0;
      renderFlashcard();
    });
    document.getElementById("fcPrevBtn")?.addEventListener("click", () => {
      fcIndex = (fcIndex - 1 + fcList.length) % fcList.length;
      renderFlashcard();
    });
    document.getElementById("fcNextBtn")?.addEventListener("click", () => {
      fcIndex = (fcIndex + 1) % fcList.length;
      renderFlashcard();
    });
    document.getElementById("fcMarkLearnedBtn")?.addEventListener("click", () => {
      const w = fcList[fcIndex];
      if (w) {
        learnedSet.add(w.num);
        weakSet.delete(w.num);
        saveProgress();
        renderWordsGrid();
      }
      fcIndex = (fcIndex + 1) % fcList.length;
      renderFlashcard();
    });
    document.getElementById("fcMarkWeakBtn")?.addEventListener("click", () => {
      const w = fcList[fcIndex];
      if (w) {
        weakSet.add(w.num);
        saveProgress();
        renderWordsGrid();
      }
      fcIndex = (fcIndex + 1) % fcList.length;
      renderFlashcard();
    });

    // Quiz controls
    document.querySelectorAll(".quiz-mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".quiz-mode-btn").forEach((b) => b.classList.remove("active", "btn-primary"));
        btn.classList.add("active", "btn-primary");
        quizMode = btn.dataset.mode;
        clearInterval(timedTimerId);
        timedRunning = false;
        document.getElementById("timedBar").style.display = "none";
        if (quizMode === "timed") startTimedChallenge();
        else startQuizQuestion();
      });
    });
    document.getElementById("quizNextBtn")?.addEventListener("click", startQuizQuestion);

    // Settings modal
    const openSettings = () => {
      document.getElementById("settingsModal")?.classList.add("open");
      document.getElementById("settingsBackdrop")?.classList.add("open");
    };
    const closeSettings = () => {
      document.getElementById("settingsModal")?.classList.remove("open");
      document.getElementById("settingsBackdrop")?.classList.remove("open");
    };
    document.getElementById("settingsBtn")?.addEventListener("click", openSettings);
    document.getElementById("settingsCloseBtn")?.addEventListener("click", closeSettings);
    document.getElementById("settingsBackdrop")?.addEventListener("click", closeSettings);

    document.getElementById("setDarkToggle")?.addEventListener("change", (e) => applyTheme(e.target.checked ? "dark" : "light"));
    document.getElementById("setFocusToggle")?.addEventListener("change", (e) => applyFocus(e.target.checked));
    document.getElementById("fontScaleRange")?.addEventListener("input", (e) => applyScale(Number(e.target.value)));
    document.querySelectorAll(".font-pick-card").forEach((c) => {
      c.addEventListener("click", () => applyFont(c.dataset.font));
    });

    // Backup / Restore
    document.getElementById("exportDataBtn")?.addEventListener("click", () => {
      const payload = {
        learned: [...learnedSet],
        weak: [...weakSet],
        mastery: masteryMap,
        timedBest,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "quranic-125-backup.json";
      a.click();
      URL.revokeObjectURL(url);
    });
    document.getElementById("importDataInput")?.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(String(reader.result));
          learnedSet = new Set(data.learned || []);
          weakSet = new Set(data.weak || []);
          masteryMap = data.mastery || {};
          timedBest = Number(data.timedBest || 0);
          localStorage.setItem("qw125_timed_best", String(timedBest));
          saveProgress();
          renderWordsGrid();
          updateQuizStatsUI();
          alert("ব্যাকআপ সফলভাবে রিস্টোর হয়েছে!");
        } catch {
          alert("ভুল ব্যাকআপ ফাইল।");
        }
      };
      reader.readAsText(file);
    });

    // PWA Install
    const triggerInstall = async () => {
      if (window.__pwaInstallPrompt) {
        window.__pwaInstallPrompt.prompt();
        await window.__pwaInstallPrompt.userChoice;
        window.__pwaInstallPrompt = null;
      } else {
        document.getElementById("pwaGuideModal")?.classList.add("open");
        const steps = document.getElementById("pwaGuideSteps");
        if (steps) {
          steps.innerHTML = `
            <div class="pwa-guide-step"><span class="pwa-guide-icon">1️⃣</span><span>ব্রাউজারের <strong>Share / মেনু (⋮)</strong> বাটনে ট্যাপ করুন</span></div>
            <div class="pwa-guide-step"><span class="pwa-guide-icon">2️⃣</span><span><strong>"Add to Home Screen"</strong> বা <strong>"Install App"</strong> সিলেক্ট করুন</span></div>
          `;
        }
      }
    };
    document.getElementById("headerInstallBtn")?.addEventListener("click", triggerInstall);
    document.getElementById("bannerInstallBtn")?.addEventListener("click", triggerInstall);
    document.getElementById("installAppBtn")?.addEventListener("click", triggerInstall);
    document.getElementById("bannerDismissBtn")?.addEventListener("click", () => {
      document.getElementById("installBanner")?.classList.remove("show");
    });
    document.getElementById("pwaGuideCloseBtn")?.addEventListener("click", () => {
      document.getElementById("pwaGuideModal")?.classList.remove("open");
    });

    // Service Worker
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
