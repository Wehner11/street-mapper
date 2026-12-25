// Gives every script of the app and of the label pages the same ?v=<build> tag, so a phone never runs an old file beside a new one.
//   node tools/stamp.js        (before every push; the tag is made from the files themselves)
const fs = require('fs'), path = require('path'), crypto = require('crypto'), R = path.join(__dirname, '..');
const files = [...fs.readdirSync(R).filter(f => f.endsWith('.js')), ...fs.readdirSync(path.join(R, 'ai')).map(f => 'ai/' + f)].sort(), h = crypto.createHash('sha1');
for (const f of files) h.update(f).update(fs.readFileSync(path.join(R, f)));
const v = h.digest('hex').slice(0, 8);
for (const page of ['index.html', 'label.html', 'trainer.html']){ const p = path.join(R, page), s = fs.readFileSync(p, 'utf8');
  const t = s.replace(/(<script src=")((?!lib\/)[\w./-]+\.js)(\?v=\w+)?(")/g, (_, a, f, __, z) => a + f + '?v=' + v + z); if (t !== s) fs.writeFileSync(p, t); console.log('build', v, page, (t.match(/\?v=/g) || []).length, 'scripts'); }
