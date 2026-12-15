// Utilitaire de développement : écrit la configuration générée depuis la fixture dans un dossier (validation sur un vrai Asterisk).
import fs from 'node:fs';
import path from 'node:path';
import { generateAll } from '../src/index.js';
import { fixture } from './fixture.js';
const out = process.argv[2] ?? './out';
const r = generateAll(fixture());
for (const [f, c] of Object.entries(r.files)) { fs.mkdirSync(path.join(out, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(out, f), c); }
console.log(JSON.stringify(r.issues));
