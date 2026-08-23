const fs = require('fs');
const path = require('path');

const missionsDir = path.join(__dirname, '../public/js/missions/missions');
const manifestPath = path.join(__dirname, '../public/js/missions/manifest.json');

function generateManifest() {
  if (!fs.existsSync(missionsDir)) {
    console.log('No missions directory found, creating empty manifest...');
    const manifest = {
      version: "1.0",
      generated: new Date().toISOString(),
      missions: []
    };
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    return;
  }

  const files = fs.readdirSync(missionsDir)
    .filter(f => f.endsWith('.js') && f !== 'index.js');

  // El id sale de `static type`, NO del nombre del fichero: nfctask.js declaraba
  // NFC_TASK y el manifiesto generado ponia NFCTASK, con lo que la mision se
  // degradaba en silencio a un boton de "confia en mi".
  const manifest = {
    version: "1.0",
    generated: new Date().toISOString(),
    missions: files.map(file => {
      const src = fs.readFileSync(path.join(missionsDir, file), 'utf8');
      const match = src.match(/static\s+type\s*=\s*["']([A-Z0-9_]+)["']/);
      if (!match) {
        console.warn(`Sin "static type" en ${file}, se usa el nombre del fichero.`);
      }
      return {
        id: match ? match[1] : file.replace('.js', '').toUpperCase(),
        path: `./missions/${file}`
      };
    })
  };
  
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(`Generated manifest with ${manifest.missions.length} missions`);
  return manifest;
}

if (require.main === module) {
  try {
    generateManifest();
  } catch (e) {
    console.error('Manifest generation failed:', e.message);
    process.exit(0); // Don't fail the build
  }
}

module.exports = { generateManifest };