const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOTS = ['src', 'public/js', 'scripts', 'test'];
let checked = 0;

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (full.endsWith('.js')) {
      const code = fs.readFileSync(full, 'utf8');
      new vm.Script(code, { filename: full });
      checked += 1;
    }
  }
}

for (const root of ROOTS) {
  walk(path.resolve(__dirname, '..', root));
}

console.log(`Syntax check passed for ${checked} JavaScript files.`);
