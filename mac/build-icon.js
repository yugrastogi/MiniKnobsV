// Package already-resized PNGs into a modern ICNS container without iconutil.
const fs = require('fs');
const path = require('path');
const [iconset, output] = process.argv.slice(2);
if (!iconset || !output) throw new Error('Usage: node build-icon.js iconset output.icns');
const images = [
  ['icp4', 'icon_16x16.png'], ['icp5', 'icon_16x16@2x.png'], ['icp6', 'icon_32x32@2x.png'],
  ['ic07', 'icon_128x128.png'], ['ic08', 'icon_256x256.png'],
  ['ic09', 'icon_512x512.png'], ['ic10', 'icon_512x512@2x.png']
];
const chunks = images.map(([type, name]) => {
  const png = fs.readFileSync(path.join(iconset, name));
  if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('Expected PNG: ' + name);
  const header = Buffer.alloc(8); header.write(type); header.writeUInt32BE(png.length + 8, 4);
  return Buffer.concat([header, png]);
});
const header = Buffer.alloc(8); header.write('icns'); header.writeUInt32BE(8 + chunks.reduce((n, b) => n + b.length, 0), 4);
fs.writeFileSync(output, Buffer.concat([header, ...chunks]));
