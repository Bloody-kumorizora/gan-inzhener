// Общий код Telegram-бота и сайта. Лежит вне functions/, чтобы Cloudflare не сделал из него адрес.
//
// Настройки проекта Pages (секреты: wrangler pages secret put ИМЯ):
//   TG_TOKEN      токен бота от @BotFather
//   TG_SECRET     любая длинная случайная строка: ей Telegram подписывает запросы к /api/tg
//   TG_OWNER_IDS  числовой ID владельца в Telegram, можно несколько через запятую
// База D1 подключается как DB (см. wrangler.toml), таблица — schema.sql.

// rv — отзыв клиента: первая строка подписи — кто оставил (имя, город), дальше сам отзыв
export const CATS = { el: "Электрика", wa: "Вода и канализация", he: "Отопление", rv: "Отзывы" };

// Хештеги в подписи сразу выбирают раздел, без кнопок
const TAGS = {
  el: ["электрика", "электро", "щит", "электрощит"],
  wa: ["вода", "водоснабжение", "канализация", "сантехника", "водопровод"],
  he: ["отопление", "котельная", "котел", "котёл", "теплыйпол", "тёплыйпол"],
  rv: ["отзыв", "отзывы"]
};
// Хештег «до и после»: первые два фото альбома показываются ползунком сравнения
const BA_TAGS = ["доипосле", "допосле", "до_после", "до_и_после"];

export const MAX_PHOTOS = 20;                      // больше файлов в одной работе бот не принимает
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;   // фото из Telegram обычно до 1–2 МБ
export const MAX_VIDEO_BYTES = 20 * 1024 * 1024;   // больше Telegram не даёт ботам скачивать

export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff", ...headers }
});

export const now = () => new Date().toISOString();

// Сравнение секретов за одинаковое время: по скорости ответа нельзя подобрать секрет посимвольно
export function sameSecret(a, b) {
  a = String(a || ""); b = String(b || "");
  if (!a || !b) return false;
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

// Тип картинки по содержимому (первым байтам), а не по имени файла
export function sniffImage(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

// Видео — по содержимому: у MP4 и MOV на 4–7 байтах стоит «ftyp»
export function sniffVideo(b) {
  if (!b || b.length < 12) return null;
  return (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) ? "video/mp4" : null;
}

export function owners(env) {
  return String(env.TG_OWNER_IDS || "").split(",").map(s => s.trim()).filter(Boolean);
}

export async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.TG_TOKEN}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  }).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : {};
  if (!d.ok) console.error("telegram", method, d.description || (r ? r.status : "network"));
  return d;
}

// Подпись → заголовок (первая строка) и описание (остальное). Хештеги убираем, из них берём раздел и «до и после».
export function parseCaption(raw) {
  let cat = null, ba = false;
  const text = String(raw || "").replace(/#([\p{L}\p{N}_]+)/gu, (_, tag) => {
    const t = tag.toLowerCase();
    for (const [k, list] of Object.entries(TAGS)) if (list.includes(t)) cat = cat || k;
    if (BA_TAGS.includes(t)) ba = true;
    return "";
  }).replace(/[ \t]+/g, " ").trim();
  const lines = text.split(/\n+/).map(s => s.trim()).filter(Boolean);
  const title = (lines.shift() || "").slice(0, 90);
  const body = lines.join(" ").slice(0, 1500); // отзыв бывает длиннее описания работы
  return { cat, title, text: body, ba };
}

// Из размеров фото Telegram берём среднее для сетки (около 800 px) и самое большое для просмотра
export function pickSizes(photo) {
  const sizes = [...photo].sort((a, b) => a.width - b.width);
  const large = sizes[sizes.length - 1];
  const small = sizes.find(p => p.width >= 640) || large;
  return { s: small.file_id, l: large.file_id };
}

// Видео: сам файл и превью для карточки (в разных версиях Bot API поле называется thumbnail или thumb)
export function pickVideo(v) {
  const th = v.thumbnail || v.thumb || null;
  return { t: "v", s: th ? th.file_id : null, l: v.file_id };
}

export const catKeyboard = id => ({
  inline_keyboard: [
    [{ text: "Электрика", callback_data: `c:${id}:el` }, { text: "Вода", callback_data: `c:${id}:wa` }],
    [{ text: "Отопление", callback_data: `c:${id}:he` }, { text: "Отзыв клиента", callback_data: `c:${id}:rv` }],
    [{ text: "Не публиковать", callback_data: `x:${id}` }]
  ]
});
// После публикации: скрыть и, если фото два и больше, включить или выключить «до и после»
export const liveKeyboard = (id, ba = false, n = 0) => {
  const rows = [[{ text: "Скрыть с сайта", callback_data: `h:${id}` }]];
  if (n >= 2) rows.unshift([{ text: ba ? "Убрать «до и после»" : "Сделать «до и после»", callback_data: `b:${id}` }]);
  return { inline_keyboard: rows };
};
export const hiddenKeyboard = id => ({ inline_keyboard: [[{ text: "Вернуть на сайт", callback_data: `u:${id}` }]] });
