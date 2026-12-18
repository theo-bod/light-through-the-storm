// Copies the single-file build to the project root so index.html runs on a double click.
import fs from 'node:fs';
import path from 'node:path';

const from = path.resolve('dist/index.html');
const to = path.resolve('index.html');
let html = fs.readFileSync(from, 'utf8');
if (/<script[^>]+src=/i.test(html) || /<link[^>]+href="(?!data:)/i.test(html)) {
  throw new Error('build is not self-contained: found an external script or stylesheet reference');
}
// The script is nearly all of the file. In the head, where the bundler leaves it, it would hold the loading
// screen back until every byte had arrived. A module script runs after parsing wherever it stands.
const open = html.indexOf('<script type="module"');
const close = html.indexOf('</script>', open) + '</script>'.length;
if (open < 0 || close < open) throw new Error('build has no inline module script to move');
const script = html.slice(open, close);
const page = html.slice(0, open) + html.slice(close);
const end = page.lastIndexOf('</body>');
html = page.slice(0, end) + script + '\n' + page.slice(end);
html = html.replace('<!doctype html>', '<!doctype html>\n<!-- Built file. Edit src/ and run `pnpm build`. -->');
// Licences and credits travel with the built file.
if (fs.existsSync('NOTICE.txt')) html += '\n<!--\n' + fs.readFileSync('NOTICE.txt', 'utf8').replaceAll('--', '- -') + '\n-->\n';
fs.writeFileSync(to, html);
console.log(`[publish] index.html ${(fs.statSync(to).size / 1024 / 1024).toFixed(2)} MB`);
