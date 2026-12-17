// Пуска се при всяка промяна: node tools/bump-version.js
// Слага нов номер на версията в index.html, за да изтеглят браузърите новите файлове
// (GitHub Pages позволява да се пазят стари копия до 10 минути).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const v = Math.floor(Date.now() / 1000);
const mods = fs.readdirSync(path.join(root, 'js')).filter((f) => f.endsWith('.js')).sort();
const map = { imports: Object.fromEntries(mods.map((f) => [`./js/${f}`, `./js/${f}?v=${v}`])) };
const file = path.join(root, 'index.html');
let html = fs.readFileSync(file, 'utf8');
const block = `<!-- версия: генерира се от tools/bump-version.js -->
  <script>window.APP_VERSION = ${v};</script>
  <script type="importmap">${JSON.stringify(map)}</script>
  <link rel="stylesheet" href="css/style.css?v=${v}">
  <script src="vendor/peerjs.min.js"></script>
  <script src="vendor/qrcode.js"></script>
  <script type="module" src="js/main.js?v=${v}"></script>
  <!-- /версия -->`;
if (html.includes('<!-- версия:')) html = html.replace(/<!-- версия:[\s\S]*?<!-- \/версия -->/, block);
else html = html.replace(/  <link rel="stylesheet"[\s\S]*?<script type="module" src="js\/main\.js"><\/script>/, '  ' + block.trimStart());
fs.writeFileSync(file, html);
console.log('version', v);
