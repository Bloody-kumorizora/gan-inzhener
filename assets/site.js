(function () {
  "use strict";
  document.documentElement.classList.add("js");
  var S = window.SITE || {};
  var CATS = { el: "Электрика", wa: "Вода и канализация", he: "Отопление" };
  var RV = "Отзыв клиента"; // раздел rv: первая строка подписи — кто оставил отзыв, дальше сам отзыв
  function label(w) { return w.cat === "rv" ? RV : CATS[w.cat] || ""; }
  var PAGE = 10; // кратно пяти: так ряды сетки всегда полные

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }

  // ——— Данные мастера ———
  $$("[data-site]").forEach(function (n) { var v = S[n.getAttribute("data-site")]; if (v) n.textContent = v; });
  $$("[data-tel]").forEach(function (a) { a.href = "tel:" + (S.phoneRaw || ""); });
  $("#year").textContent = new Date().getFullYear();
  if (S.legal) $("#legal").textContent = S.legal;

  // Район и факты одной фразой: «Москва и Московская область, 12 лет в монтаже…, гарантия…»
  var line = [S.area].concat(S.facts || []).filter(function (f) { return typeof f === "string" && f.trim(); });
  if (line.length) $("#facts").textContent = line.join(", ") + ".";

  // Единственный мессенджер — MAX. Ссылку берём только https, чтобы в неё нельзя было подставить javascript:
  var links = $("#links");
  var maxUrl = /^https:\/\//.test(S.max || "") ? S.max : "";
  if (maxUrl || S.draft) {
    var a = el("a", "btn", "Написать в MAX"); a.href = maxUrl || "#contact";
    if (maxUrl) { a.target = "_blank"; a.rel = "noopener"; }
    links.appendChild(a);
  }
  $$("[data-max]").forEach(function (b) {
    if (maxUrl) { b.href = maxUrl; b.target = "_blank"; b.rel = "noopener"; }
  });

  // ——— Шапка с линией при прокрутке ———
  var top = $(".top");
  function onScroll() { top.classList.toggle("is-scrolled", window.scrollY > 8); }
  window.addEventListener("scroll", onScroll, { passive: true }); onScroll();

  // ——— Появление разделов ———
  // Элемент получает data-rv и порядковый номер --i (для очерёдности), а класс is-in — когда виден.
  // Как именно появляется, задаёт CSS для каждого раздела. Без поддержки или при «уменьшить движение» всё видно сразу.
  // Проверяем по прокрутке, а не наблюдателем видимости: тот зависит от отрисовки кадров,
  // и в притормаженной вкладке раздел мог бы остаться невидимым. Так контент всегда появляется.
  var still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var pending = [];
  function check() {
    var line = window.innerHeight * 0.92;
    pending = pending.filter(function (n) {
      if (n.getBoundingClientRect().top < line) { n.classList.add("is-in"); return false; }
      return true;
    });
  }
  function reveal(nodes) {
    nodes.forEach(function (n, i) {
      if (!n) return;
      n.setAttribute("data-rv", ""); n.style.setProperty("--i", i);
      if (still) n.classList.add("is-in"); else pending.push(n);
    });
    // первый проход — со следующего такта, чтобы начальное скрытое состояние успело примениться
    setTimeout(check, 30);
  }
  window.addEventListener("scroll", check, { passive: true });
  window.addEventListener("resize", check);
  window.addEventListener("load", check);
  // страховка: если браузер притормаживает события прокрутки, раз в полсекунды проверяем сами, пока есть скрытое
  var guard = setInterval(function () { check(); if (!pending.length && grid.children.length) clearInterval(guard); }, 500);
  $$("main section:not(.hero):not([hidden]) h2").forEach(function (h) { reveal([h]); });
  reveal([$(".filter")]);
  $$(".sysc").forEach(function (c) { reveal([c]); reveal($$("li", c)); });
  reveal($$(".why__list > div"));
  reveal([$(".steps")]);       // линия трассы
  reveal($$(".steps .step"));  // узлы и шаги по очереди
  reveal($$(".faq details"));
  reveal([$(".contact__lead")]);
  reveal($$(".contact__card > *"));

  // ——— Работы ———
  var grid = $("#grid"), empty = $("#empty"), more = $("#more");
  var works = [], cat = "all", shown = PAGE;

  function load() {
    return fetch("data/works.json?t=" + Math.floor(Date.now() / 60000))
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (d) { if (!d || !Array.isArray(d.works)) throw 0; return d.works; })
      .catch(function () { return []; })
      .then(function (list) {
        if (list.length || !S.draft) return list;
        // Черновик без бота: карточки-примеры, чтобы было видно, как будет выглядеть раздел
        return fetch("data/sample-works.json").then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; });
      });
  }

  // Подпись в углу карточки: «До и после», «Видео», «5 фото», «3 фото и видео»
  function cardBadge(w) {
    var v = w.photos.filter(function (p) { return p.t === "v"; }).length, f = w.photos.length - v;
    if (w.ba) return "До и после";
    if (v && !f) return v > 1 ? v + " видео" : "Видео";
    if (v) return f + " фото и видео";
    return f > 1 ? f + " фото" : "";
  }
  // Что показывается в просмотре по очереди: сравнение (из двух первых фото), фото, видео
  function slidesOf(w) {
    if (!w.ba) return w.photos.map(function (p) { return p.t === "v" ? { k: "v", p: p } : { k: "i", p: p }; });
    return [{ k: "ba", a: w.photos[0], b: w.photos[1] }].concat(w.photos.slice(2).map(function (p) { return p.t === "v" ? { k: "v", p: p } : { k: "i", p: p }; }));
  }

  // Миниатюра работы или отзыва: «до и после» половинками, видео с кнопкой, иначе первое фото
  function thumb(w, sampleText) {
    var box = el("div", "card__img"), first = w.photos[0];
    function pic(src, cls) {
      var i = el("img", cls); i.alt = w.title || ""; i.loading = "lazy"; i.decoding = "async";
      // Хранилище иногда недоступно: вместо серой пустоты пишем, что фото не загрузилось
      i.onerror = function () { box.classList.add("is-broken"); box.setAttribute("data-msg", "Фото не загрузилось. Обновите страницу чуть позже"); };
      if (src) i.src = src; else i.hidden = true;
      return i;
    }
    if (w.ba) {
      // «До и после»: слева видно, как было, справа — как стало
      box.classList.add("card__img--ba");
      box.appendChild(pic(w.photos[1].s));
      var half = el("div", "card__before"); half.appendChild(pic(w.photos[0].s)); box.appendChild(half);
      box.appendChild(el("span", "card__split"));
    } else {
      box.appendChild(pic(first.s));
      if (first.t === "v") { box.classList.add("card__img--video"); box.appendChild(el("span", "card__play")); }
    }
    if (w.sample) box.appendChild(el("span", "card__sample", sampleText));
    var badge = cardBadge(w);
    if (badge) box.appendChild(el("span", "card__count", badge));
    return box;
  }

  function render(keep) { // keep — сколько карточек уже было на экране: их не открываем заново
    var list = works.filter(function (w) { return cat === "all" || w.cat === cat; });
    grid.textContent = "";
    list.slice(0, shown).forEach(function (w) {
      var li = el("li"), b = el("button", "card"); b.type = "button";
      b.setAttribute("aria-label", "Открыть работу: " + (w.title || CATS[w.cat]));
      b.appendChild(thumb(w, "Пример карточки"));
      var meta = el("div", "card__meta"); meta.appendChild(el("span", "card__cat cat-" + w.cat, CATS[w.cat] || ""));
      b.appendChild(meta);
      if (w.title) b.appendChild(el("h3", null, w.title));
      if (w.text) b.appendChild(el("p", null, w.text));
      b.addEventListener("click", function () { openViewer(w, b); });
      li.appendChild(b); grid.appendChild(li);
    });
    // Ряды идут по пять: большая и средняя карточки, затем три поменьше.
    // Неполный последний ряд растягиваем, чтобы карточка не висела одна с пустотой справа.
    var items = grid.children, n = items.length, r = n % 5;
    if (r === 1) items[n - 1].style.gridColumn = "span 12";
    if (r === 3) items[n - 1].style.gridColumn = "span 12";
    if (r === 4) { items[n - 2].style.gridColumn = "span 6"; items[n - 1].style.gridColumn = "span 6"; }
    empty.hidden = list.length > 0;
    more.hidden = list.length <= shown;
    var cards = $$("li", grid);
    cards.slice(0, keep || 0).forEach(function (li) { li.setAttribute("data-rv", ""); li.classList.add("is-in"); });
    reveal(cards.slice(keep || 0)); // новые фото открываются шторкой по очереди
  }

  $$(".chip").forEach(function (c) {
    c.addEventListener("click", function () {
      cat = c.getAttribute("data-cat"); shown = PAGE;
      $$(".chip").forEach(function (x) { var on = x === c; x.classList.toggle("is-on", on); x.setAttribute("aria-pressed", on ? "true" : "false"); });
      render(); // новая выборка открывается той же шторкой
    });
  });
  more.addEventListener("click", function () { var was = shown; shown += PAGE; render(was); });

  // ——— Отзывы ———
  // Раздел и пункт меню появляются, только когда есть хотя бы один отзыв
  var revSec = $("#reviews"), revList = $("#revs"), revMore = $("#rv-more"), reviews = [], revShown = 6;
  function renderReviews(keep) {
    revList.textContent = "";
    reviews.slice(0, revShown).forEach(function (w) {
      var li = el("li"), card = el("article", "rev");
      var open = el("button", "card rev__media"); open.type = "button";
      open.setAttribute("aria-label", "Фото к отзыву" + (w.title ? ": " + w.title : ""));
      open.appendChild(thumb(w, "Пример отзыва"));
      open.addEventListener("click", function () { openViewer(w, open); });
      card.appendChild(open);
      var q = el("blockquote", "rev__text"); q.appendChild(el("p", null, w.text || ""));
      card.appendChild(q);
      var foot = el("div", "rev__foot");
      foot.appendChild(el("p", "rev__who", w.title || "Заказчик"));
      if ((w.text || "").length > 260) {
        var all = el("button", "rev__all", "Читать целиком"); all.type = "button";
        all.addEventListener("click", function () { openViewer(w, open); });
        foot.appendChild(all);
      }
      card.appendChild(foot);
      li.appendChild(card); revList.appendChild(li);
    });
    revMore.hidden = reviews.length <= revShown;
    var items = $$("li", revList);
    items.slice(0, keep || 0).forEach(function (li) { li.setAttribute("data-rv", ""); li.classList.add("is-in"); });
    reveal(items.slice(keep || 0));
  }
  revMore.addEventListener("click", function () { var was = revShown; revShown += 6; renderReviews(was); });

  load().then(function (list) {
    var ok = (list || []).filter(function (w) { return w && w.photos && w.photos.length; });
    works = ok.filter(function (w) { return CATS[w.cat]; });
    reviews = ok.filter(function (w) { return w.cat === "rv"; });
    render();
    if (reviews.length) {
      revSec.hidden = false; $("#nav-reviews").hidden = false;
      reveal([$("#rv-h"), $(".reviews__lead")]);
      renderReviews();
    }
  });

  // ——— Просмотр работы ———
  // Окно раскрывается из карточки и сворачивается в неё же. Анимации прерываемые:
  // закрыли во время открытия — окно разворачивается назад с того места, где было.
  var viewer = $("#viewer"), box = $(".viewer__box", viewer), photo = $(".viewer__photo", viewer), vImg = $("#viewer-img");
  var stage = $("#viewer-stage"), vVid = $("#viewer-video"), baBox = $("#viewer-ba"), baRange = $("#ba-range");
  var cur = null, slides = [], idx = 0, opener = null, anim = null;
  var calm = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Положение линии сравнения в процентах: слева «до», справа «после»
  function setBA(v) {
    v = Math.max(0, Math.min(100, +v));
    baBox.style.setProperty("--pos", v + "%");
    baRange.value = v;
  }
  baRange.addEventListener("input", function () { setBA(baRange.value); });
  // Пальцем или мышью: линия сразу встаёт под палец и дальше идёт за ним 1:1.
  // Вертикальное движение остаётся прокруткой (touch-action: pan-y)
  var baDrag = null;
  function baAt(e) { var r = baBox.getBoundingClientRect(); setBA((e.clientX - r.left) / r.width * 100); }
  baBox.addEventListener("pointerdown", function (e) {
    if (e.button > 0 || e.target === baRange) return;
    baDrag = e.pointerId; baAt(e);
    try { baBox.setPointerCapture(e.pointerId); } catch (err) { /* указатель уже отпущен */ }
  });
  baBox.addEventListener("pointermove", function (e) { if (baDrag === e.pointerId) baAt(e); });
  function baUp(e) { if (baDrag === e.pointerId) baDrag = null; }
  baBox.addEventListener("pointerup", baUp);
  baBox.addEventListener("pointercancel", baUp);

  function show() {
    var s = slides[idx], name = cur.title || label(cur);
    vVid.pause(); vVid.hidden = true; vImg.hidden = true; baBox.hidden = true;
    if (s.k === "ba") {
      $("#ba-before").src = s.a.l || s.a.s; $("#ba-before").alt = name + ", до";
      $("#ba-after").src = s.b.l || s.b.s; $("#ba-after").alt = name + ", после";
      setBA(50); baBox.hidden = false;
    } else if (s.k === "v") {
      vVid.poster = s.p.s || ""; vVid.src = s.p.l; vVid.setAttribute("aria-label", name + ", видео"); vVid.hidden = false;
    } else {
      vImg.src = s.p.l || s.p.s; vImg.alt = name + ", фото " + (idx + 1); vImg.hidden = false;
    }
    $("#viewer-count").textContent = slides.length > 1 ? (idx + 1) + " из " + slides.length : "";
    $("#viewer-prev").hidden = $("#viewer-next").hidden = slides.length < 2;
  }
  // Откуда вылетает окно: сдвиг и масштаб от карточки к центру экрана
  function fromCard() {
    var a = opener && opener.querySelector(".card__img"), b = box.getBoundingClientRect();
    if (!a) return "translateY(24px) scale(.96)";
    var r = a.getBoundingClientRect();
    var k = Math.max(.2, Math.min(r.width / b.width, r.height / b.height));
    var dx = (r.left + r.width / 2) - (b.left + b.width / 2), dy = (r.top + r.height / 2) - (b.top + b.height / 2);
    return "translate(" + dx + "px," + dy + "px) scale(" + k + ")";
  }
  var EASE = "cubic-bezier(.2, .9, .25, 1)"; // близко к пружине без отскока
  function openViewer(w, from) {
    cur = w; slides = slidesOf(w); idx = 0; opener = from; resetDrag();
    var c = $("#viewer-cat"); c.textContent = label(w); c.className = "viewer__cat cat-" + w.cat;
    $("#viewer-title").textContent = w.title || "";
    $("#viewer-text").textContent = w.text || "";
    show(); viewer.hidden = false; document.body.style.overflow = "hidden";
    if (anim) anim.cancel();
    if (!calm.matches && box.animate) {
      viewer.animate([{ backgroundColor: "rgba(20,23,26,0)" }, { backgroundColor: "rgba(20,23,26,.86)" }], { duration: 300, easing: "ease-out" });
      anim = box.animate([{ transform: fromCard(), opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 420, easing: EASE });
    }
    $("#viewer-close").focus();
  }
  function closeViewer() {
    vVid.pause();
    var done = function () { viewer.hidden = true; document.body.style.overflow = ""; anim = null; vVid.removeAttribute("src"); vVid.load(); if (opener) opener.focus(); };
    if (calm.matches || !box.animate) return done();
    // Закрыли посреди открытия: стартуем с того места, где окно сейчас на экране, а не с конечного
    var cs = getComputedStyle(box), fromT = cs.transform === "none" ? "none" : cs.transform, fromO = cs.opacity;
    if (anim) anim.cancel();
    anim = box.animate([{ transform: fromT, opacity: fromO }, { transform: fromCard(), opacity: 0 }], { duration: 340, easing: EASE });
    viewer.animate([{ backgroundColor: "rgba(20,23,26,.86)" }, { backgroundColor: "rgba(20,23,26,0)" }], { duration: 300, easing: "ease-in" });
    anim.onfinish = done;
  }

  // ——— Листание: фото идёт за пальцем 1:1, отпускание решает скорость жеста ———
  var x = 0, spr = null;
  function place(v) { x = v; stage.style.transform = v ? "translate3d(" + v + "px,0,0)" : ""; }
  function resetDrag() { if (spr) spr(); spr = null; place(0); }
  // Пружина без отскока (как damping 1.0): стартует с текущего места и текущей скорости, её можно перехватить
  function spring(to, v0, done) {
    if (spr) spr();
    var w = 2 * Math.PI / 0.34, x0 = x - to, t0 = null, raf;
    function tick(t) {
      if (t0 === null) t0 = t;
      var s = (t - t0) / 1000, e = Math.exp(-w * s), pos = (x0 + (v0 + w * x0) * s) * e;
      var vel = (v0 - w * (v0 + w * x0) * s) * e;
      place(to + pos);
      if (Math.abs(pos) < .5 && Math.abs(vel) < 10) { place(to); spr = null; if (done) done(); return; }
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    spr = function () { cancelAnimationFrame(raf); spr = null; };
  }
  function project(v) { var d = 0.998; return (v / 1000) * d / (1 - d); } // куда долетит фото по инерции
  function rubber(o, dim) { var c = .55; return (o * dim * c) / (dim + c * Math.abs(o)); }

  function step(d, v) {
    if (!cur || slides.length < 2) return;
    var W = photo.clientWidth;
    if (calm.matches) { idx = (idx + d + slides.length) % slides.length; show(); return; }
    // старое фото улетает в сторону жеста, новое въезжает с другой стороны
    spring(-d * W, v || -d * 1200, function () {
      idx = (idx + d + slides.length) % slides.length; show();
      place(d * W * .35);
      spring(0, -d * 400);
    });
  }

  var drag = null;
  photo.addEventListener("pointerdown", function (e) {
    if (!cur || e.button > 0) return;
    // на ползунке сравнения и на видео палец управляет ими, а не листанием
    if (e.target.closest(".ba") || e.target === vVid) return;
    if (spr) spr(); // перехватываем фото на лету, с того места, где оно сейчас
    drag = { id: e.pointerId, sx: e.clientX - x, sy: e.clientY, hist: [[e.timeStamp, e.clientX]], dir: null };
  });
  photo.addEventListener("pointermove", function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.dir) { // небольшой порог, чтобы не путать с прокруткой
      if (Math.abs(dx - x) < 8 && Math.abs(dy) < 8) return;
      drag.dir = Math.abs(dx - x) > Math.abs(dy) ? "x" : "y";
      if (drag.dir === "x") { try { photo.setPointerCapture(e.pointerId); } catch (err) { /* указатель уже отпущен */ } }
    }
    if (drag.dir !== "x") return;
    e.preventDefault();
    drag.hist.push([e.timeStamp, e.clientX]); if (drag.hist.length > 6) drag.hist.shift();
    place(slides.length < 2 ? rubber(dx, photo.clientWidth) : dx); // у одного слайда — мягкий упор
  });
  function release(e) {
    if (!drag || e.pointerId !== drag.id) return;
    var h = drag.hist, dir = drag.dir; drag = null;
    if (dir !== "x") return;
    var a = h[0], b = h[h.length - 1], dt = Math.max(1, b[0] - a[0]), v = (b[1] - a[1]) / dt * 1000;
    var W = photo.clientWidth, end = x + project(v);
    if (slides.length > 1 && Math.abs(end) > W * .35) step(end < 0 ? 1 : -1, v);
    else spring(0, v);
  }
  photo.addEventListener("pointerup", release);
  photo.addEventListener("pointercancel", release);

  $("#viewer-close").addEventListener("click", closeViewer);
  $("#viewer-prev").addEventListener("click", function () { step(-1); });
  $("#viewer-next").addEventListener("click", function () { step(1); });
  viewer.addEventListener("click", function (e) { if (e.target === viewer) closeViewer(); });
  document.addEventListener("keydown", function (e) {
    if (viewer.hidden) return;
    if (e.key === "Escape") closeViewer();
    else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && document.activeElement === baRange) return; // стрелки двигают ползунок сравнения
    else if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "ArrowRight") step(1);
    else if (e.key === "Tab") { // фокус не уходит за окно просмотра
      var f = $$("button:not([hidden]), .ba:not([hidden]) input, video:not([hidden])", viewer), first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
})();
