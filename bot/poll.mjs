// Бот Григория для версии сайта на GitHub Pages (сайт на Cloudflare в России открывается не у всех).
// Запускается по расписанию в GitHub Actions (.github/workflows/site.yml), вебхука нет: забирает новые сообщения
// у Telegram (getUpdates), ведёт работы в bot/store.json, скачивает фото и видео опубликованных работ в media/
// и собирает data/works.json, который читает страница. Потом workflow коммитит изменения и выкладывает сайт.
//
// Секреты репозитория (Settings → Secrets and variables → Actions): TG_TOKEN, TG_OWNER_IDS.
// Логика сообщений и кнопок — та же, что у бота на Cloudflare (functions/api/tg.js), только вместо базы D1 — JSON.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CATS, parseCaption, catKeyboard, liveKeyboard, hiddenKeyboard, sniffImage, sniffVideo,
  MAX_PHOTOS, MAX_PHOTO_BYTES, MAX_VIDEO_BYTES } from "./lib.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STORE = join(ROOT, "bot", "store.json");
const MEDIA = join(ROOT, "media");
const PUBLIC = join(ROOT, "data", "works.json");

const TOKEN = process.env.TG_TOKEN || "";
const API = (process.env.TG_API || "https://api.telegram.org").replace(/\/$/, ""); // для проверки на подставном сервере
const OWNERS = String(process.env.TG_OWNER_IDS || "").split(",").map(s => s.trim()).filter(Boolean);
// Сколько ждать сообщений за один запуск: пока Григорий что-то шлёт, бот отвечает сразу,
// после IDLE секунд тишины запуск заканчивается, чтобы сайт обновился.
const MAX_RUN = +(process.env.BOT_MAX_SECONDS || 360) * 1000;
const IDLE = +(process.env.BOT_IDLE_SECONDS || 90) * 1000;
const POLL = +(process.env.BOT_POLL_SECONDS || 25);

const now = () => new Date().toISOString();
const log = (...a) => console.log(...a); // токен в логи не пишем нигде

// ——— хранилище ———
function load() {
  if (!existsSync(STORE)) return { offset: 0, nextId: 1, works: [] };
  return JSON.parse(readFileSync(STORE, "utf8"));
}
const db = load();
const save = () => writeFileSync(STORE, JSON.stringify(db, null, 1) + "\n");
const byId = id => db.works.find(w => w.id === id);

// ——— Telegram ———
async function tg(method, body, timeoutMs = 30000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${API}/bot${TOKEN}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}), signal: ctl.signal
    });
    const d = await r.json().catch(() => ({}));
    if (!d.ok) log("telegram", method, d.description || r.status);
    return d;
  } catch (e) {
    log("telegram", method, e.name === "AbortError" ? "timeout" : "network");
    return {};
  } finally { clearTimeout(t); }
}
const say = (chat, text, reply_markup) => tg("sendMessage", reply_markup ? { chat_id: chat, text, reply_markup } : { chat_id: chat, text });

// ——— то же, что у бота на Cloudflare ———
const HELP = [
  "Как добавить работу на сайт:",
  "",
  "1. Отправьте сюда фото или видео работы. Можно сразу несколько, одним альбомом.",
  "2. В подписи первой строкой напишите название, например «Котельная в доме 180 м²», ниже — пару слов о работе.",
  "3. Нажмите, в какой раздел её положить: электрика, вода, отопление или отзыв клиента.",
  "",
  "Быстрее всего — хештегом в подписи: #электрика, #вода, #отопление или #отзыв. Тогда кнопки не нужны.",
  "",
  "Бот отвечает не мгновенно: он проверяет сообщения раз в несколько минут. Работа появляется на сайте минут через 5–15.",
  "",
  "До и после: отправьте альбом, где первое фото — «до», второе — «после», и добавьте в подпись #доипосле.",
  "",
  "Видео отправляйте как обычное видео, не файлом, до 20 МБ. Обычно это 1–2 минуты.",
  "",
  "Отзыв клиента: в подписи первой строкой — кто оставил отзыв (например, «Ирина, Истра»), ниже — сам отзыв, и #отзыв. Имя клиента — только с его согласия, лучше без фамилии.",
  "",
  "Забыли подпись — напишите её следующим сообщением в течение получаса.",
  "",
  "/list — последние работы на сайте, их можно скрыть."
].join("\n");

const isOwner = from => from && OWNERS.includes(String(from.id));

// Фото: средний размер для сетки (от 640 px) и самый большой для просмотра. u — постоянный id файла, из него имя на сайте.
function pickSizes(photo) {
  const sizes = [...photo].sort((a, b) => a.width - b.width);
  const large = sizes[sizes.length - 1];
  const small = sizes.find(p => p.width >= 640) || large;
  return { s: small.file_id, su: small.file_unique_id, l: large.file_id, lu: large.file_unique_id };
}
function pickVideo(v) {
  const th = v.thumbnail || v.thumb || null;
  return { t: "v", s: th ? th.file_id : null, su: th ? th.file_unique_id : null, l: v.file_id, lu: v.file_unique_id };
}

async function onMessage(m) {
  const chat = m.chat.id;
  if (m.chat.type !== "private") return;
  if (!isOwner(m.from)) {
    if (m.text === "/start") await say(chat, `Этот бот работает только для владельца сайта.\nВаш ID в Telegram: ${m.from.id}`);
    return;
  }
  if (m.photo) return onMedia(m, pickSizes(m.photo));
  if (m.video) {
    if ((m.video.file_size || 0) > MAX_VIDEO_BYTES) {
      return say(chat, "Видео больше 20 МБ: Telegram не отдаёт ботам такие файлы. Отправьте покороче (обычно до 1–2 минут) или обрежьте его в галерее телефона.");
    }
    return onMedia(m, pickVideo(m.video));
  }
  const text = (m.text || "").trim();
  if (text === "/start" || text === "/help") return say(chat, HELP);
  if (text === "/list") return listWorks(chat);
  if (m.document && /^(image|video)\//.test(m.document.mime_type || "")) {
    return say(chat, "Пришло файлом. Отправьте как обычное фото или видео (не «файлом»), тогда оно встанет на сайт.");
  }
  if (m.video_note || m.animation) return say(chat, "Кружки и GIF на сайт не ставлю. Пришлите обычное видео или фото.");
  if (!text) return;

  // Обычный текст — подпись к последней работе за полчаса без подписи. Время — по сообщению, а не по запуску бота.
  const at = (m.date || 0) * 1000;
  const w = [...db.works].reverse().find(x => x.title === "" && x.status !== "hidden" && at - Date.parse(x.created_at) < 30 * 60 * 1000);
  if (!w) return say(chat, "Чтобы добавить работу, пришлите фото или видео. Подробнее: /help");
  const p = parseCaption(text);
  w.title = p.title; w.text = p.text; if (p.ba) w.ba = 1;
  await say(chat, `Подпись добавлена: «${p.title}».` + (w.status === "draft" ? "\nОсталось выбрать раздел кнопкой выше." : ""));
}

async function onMedia(m, item) {
  const chat = m.chat.id;
  const key = m.media_group_id ? "g" + m.media_group_id : "m" + m.message_id;
  const p = parseCaption(m.caption);
  let w = db.works.find(x => x.key === key), fresh = false;
  if (!w) {
    w = { id: db.nextId++, key, cat: null, title: "", text: "", photos: [], ba: 0, status: "draft",
      created_at: new Date((m.date || Date.now() / 1000) * 1000).toISOString(), published_at: null };
    db.works.push(w); fresh = true;
  }
  if (w.photos.length < MAX_PHOTOS) w.photos.push(item);
  if (p.title && !w.title) { w.title = p.title; w.text = p.text; }
  if (p.ba) w.ba = 1;

  if (p.cat && w.status === "draft") {
    publish(w, p.cat);
    const extra = w.ba ? "\nПервые два фото альбома покажу как «до и после»." : "";
    return say(chat, `Готово, работа будет на сайте в разделе «${CATS[p.cat]}» через несколько минут.${extra}`, liveKeyboard(w.id, !!w.ba, 0));
  }
  if (fresh) {
    const what = item.t === "v" ? "Видео получил." : "Фото получил.";
    const hint = p.title ? `«${p.title}»` : "Подписи пока нет: можно написать её следующим сообщением.";
    await say(chat, `${what} ${hint}\nВ какой раздел положить?`, catKeyboard(w.id));
  }
}

function publish(w, cat) {
  w.cat = cat; w.status = "live"; w.published_at = w.published_at || now();
}
const photoCount = w => w.photos.filter(p => !p.t).length;

async function onButton(q) {
  const done = text => tg("answerCallbackQuery", { callback_query_id: q.id, text }); // старые нажатия Telegram может не принять — не страшно
  if (!isOwner(q.from)) return done("Только для владельца сайта");
  if (!q.message || q.message.chat.type !== "private") return done("");
  const [act, idRaw, cat] = String(q.data || "").split(":");
  const w = byId(parseInt(idRaw, 10));
  if (!w) return done("Эта работа уже удалена");
  const edit = (text, reply_markup) => tg("editMessageText", { chat_id: q.message.chat.id, message_id: q.message.message_id, text, reply_markup });
  const name = w.title ? `«${w.title}»` : `Работа №${w.id}`;

  if (act === "c" && CATS[cat]) {
    publish(w, cat);
    await done("Опубликовано");
    return edit(`${name} — на сайте через несколько минут, раздел «${CATS[cat]}».` + (w.title ? "" : "\nПодпись можно дописать следующим сообщением."), liveKeyboard(w.id, !!w.ba, photoCount(w)));
  }
  if (act === "b") {
    if (photoCount(w) < 2) return done("Для «до и после» нужно два фото");
    w.ba = w.ba ? 0 : 1;
    await done(w.ba ? "Теперь «до и после»" : "Обычная галерея");
    return edit(w.ba ? `${name}: первое фото — «до», второе — «после», на сайте ползунок сравнения.` : `${name}: фото показываются обычной галереей.`, liveKeyboard(w.id, !!w.ba, photoCount(w)));
  }
  if (act === "x" || act === "h") {
    w.status = "hidden";
    await done(act === "x" ? "Не публикую" : "Скрыто");
    return edit(act === "x" ? `${name} не публикуется.` : `${name} скрыта с сайта.`, hiddenKeyboard(w.id));
  }
  if (act === "u") {
    if (!w.cat) { await done("Выберите раздел"); return edit(`${name}: в какой раздел положить?`, catKeyboard(w.id)); }
    publish(w, w.cat);
    await done("Вернул на сайт");
    return edit(`${name} снова будет на сайте через несколько минут, раздел «${CATS[w.cat]}».`, liveKeyboard(w.id, !!w.ba, photoCount(w)));
  }
  return done("");
}

async function listWorks(chat) {
  const live = db.works.filter(w => w.status === "live").sort((a, b) => b.published_at.localeCompare(a.published_at)).slice(0, 10);
  if (!live.length) return say(chat, "На сайте пока нет работ. Пришлите фото, чтобы добавить первую.");
  const inline_keyboard = live.map(w => [{ text: `Скрыть: ${(w.title || "Работа №" + w.id).slice(0, 40)} (${CATS[w.cat]})`, callback_data: `h:${w.id}` }]);
  return say(chat, "Последние работы на сайте. Кнопка скрывает работу, вернуть её можно в любой момент.", { inline_keyboard });
}

// ——— файлы для сайта ———
const SAFE = /^[A-Za-z0-9_-]{1,80}$/;
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4" };

// Скачивает файл Telegram в media/<постоянный id>.<расширение>. Тип — только по содержимому.
async function fetchFile(fileId, uid, video) {
  if (!fileId || !uid || !SAFE.test(uid)) return null;
  const have = existsSync(MEDIA) && readdirSync(MEDIA).find(f => f.startsWith(uid + "."));
  if (have) return have;
  const meta = await tg("getFile", { file_id: fileId });
  const path = meta.result && meta.result.file_path;
  const limit = video ? MAX_VIDEO_BYTES : MAX_PHOTO_BYTES;
  if (!path || (meta.result.file_size || 0) > limit) return null;
  try {
    const r = await fetch(`${API}/file/bot${TOKEN}/${path}`, { signal: AbortSignal.timeout(120000) });
    if (!r.ok) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.length > limit) return null;
    const type = video ? sniffVideo(bytes) : sniffImage(bytes);
    if (!type) return null;
    mkdirSync(MEDIA, { recursive: true });
    const name = `${uid}.${EXT[type]}`;
    writeFileSync(join(MEDIA, name), bytes);
    return name;
  } catch { log("download failed", uid); return null; }
}

// Собирает data/works.json из опубликованных работ; файлы скрытых работ убирает из media/.
async function build() {
  const live = db.works.filter(w => w.status === "live" && w.cat)
    .sort((a, b) => b.published_at.localeCompare(a.published_at)).slice(0, 300);
  const keep = new Set(), out = [];
  for (const w of live) {
    const photos = [];
    for (const p of w.photos) {
      if (p.t === "v") {
        const l = await fetchFile(p.l, p.lu, true); if (!l) continue;
        const s = p.s ? await fetchFile(p.s, p.su, false) : null;
        keep.add(l); if (s) keep.add(s);
        photos.push({ t: "v", s: s ? "media/" + s : null, l: "media/" + l });
      } else {
        const l = await fetchFile(p.l, p.lu, false); if (!l) continue;
        const s = (p.su === p.lu ? l : await fetchFile(p.s, p.su, false)) || l;
        keep.add(l); keep.add(s);
        photos.push({ s: "media/" + s, l: "media/" + l });
      }
    }
    if (!photos.length) continue;
    const ba = !!w.ba && photos.length >= 2 && !photos[0].t && !photos[1].t;
    out.push({ id: w.id, cat: w.cat, title: w.title, text: w.text, date: w.published_at, ba, photos });
  }
  if (existsSync(MEDIA)) for (const f of readdirSync(MEDIA)) if (!keep.has(f) && f !== ".gitkeep") unlinkSync(join(MEDIA, f));
  mkdirSync(dirname(PUBLIC), { recursive: true });
  writeFileSync(PUBLIC, JSON.stringify({ works: out }) + "\n");
  log("на сайте работ:", out.length);
}

// ——— запуск ———
async function main() {
  if (!TOKEN) { log("TG_TOKEN не задан: только пересобираю сайт"); await build(); save(); return; }
  if (!OWNERS.length) log("TG_OWNER_IDS не задан: бот всем отвечает, что он только для владельца, и показывает их ID");
  // getUpdates не работает, пока у бота есть вебхук (старый, на Cloudflare). Сообщения, которые ждут, не теряем.
  await tg("deleteWebhook", { drop_pending_updates: false });

  const start = Date.now();
  let last = Date.now();
  while (Date.now() - start < MAX_RUN && Date.now() - last < IDLE) {
    const d = await tg("getUpdates", { offset: db.offset, timeout: POLL, allowed_updates: ["message", "callback_query"] }, (POLL + 10) * 1000);
    if (!d.ok) { if (d.error_code === 409) { log("у бота другой получатель сообщений"); break; } await new Promise(r => setTimeout(r, 5000)); continue; }
    for (const u of d.result) {
      db.offset = u.update_id + 1;
      try {
        if (u.callback_query) await onButton(u.callback_query);
        else if (u.message) await onMessage(u.message);
      } catch (e) { log("update", u.update_id, e && e.message); }
      save(); // после каждого сообщения: если запуск прервётся, повторно ничего не опубликуется
    }
    if (d.result.length) last = Date.now();
  }
  await build();
  save();
}

main().catch(e => { log(e && e.message); process.exit(1); });
