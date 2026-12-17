export function words(n, prefix = 'слово') {
  return Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(' ');
}

export const PAGE_HTML = `<!DOCTYPE html>
<html lang="ru">
<head><title>Тестовая страница</title><style>.hidden{display:none}</style></head>
<body>
  <h1>Главный заголовок</h1>
  <p>${words(398)}</p>
  <h2>Второй</h2>
  <h3>Третий</h3>
  <h4>Четвёртый не считается</h4>
  <p style="display:none">${words(500, 'скрыто')}</p>
  <script>var x = "не считается скрипт слова слова слова";</script>
  <a href="/local">локальная</a>
  <a href="#anchor">якорь</a>
  <a href="https://example.com/inner">тот же домен</a>
  <a href="https://other.org/page">внешняя</a>
  <a href="http://third.net">ещё внешняя</a>
  <a href="mailto:me@x.ru">почта</a>
  <a>без href</a>
  <img src="a.png" alt="описание">
  <img src="b.png">
  <img src="c.png" alt="">
  <img src="d.png" alt="   ">
  <button id="site-button" style="padding:7px">Кнопка сайта</button>
</body>
</html>`;
