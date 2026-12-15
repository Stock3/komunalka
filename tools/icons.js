/* Draws the home-screen icons (no dependencies): a white house with three rising bars on the app's blue.
   Writes icons/apple-touch-icon.png (180), icons/icon-192.png and icons/icon-512.png. Run: node tools/icons.js
   Opaque, full-bleed squares: iOS rounds the corners itself; the shape stays inside the central 80 % circle,
   so the 512 icon also works as a maskable one. */
"use strict";
var fs = require("fs");
var path = require("path");
var zlib = require("zlib");

var TOP = [0x2a, 0x7d, 0xe1], BOTTOM = [0x1a, 0x5c, 0xb6], WHITE = [0xff, 0xff, 0xff];
/* shapes in a unit square, painted in order */
var HOUSE = [[0.5, 0.19], [0.845, 0.485], [0.755, 0.485], [0.755, 0.8], [0.245, 0.8], [0.245, 0.485], [0.155, 0.485]];
function rect(x0, y0, x1, y1){return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];}
var BARS = [rect(0.325, 0.635, 0.415, 0.73), rect(0.455, 0.575, 0.545, 0.73), rect(0.585, 0.515, 0.675, 0.73)];

function inside(poly, x, y){
  var c = false;
  for(var i = 0, j = poly.length - 1;i < poly.length;j = i++){
    var xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi)c = !c;
  }
  return c;
}
function mix(a, b, t){return [0, 1, 2].map(function(i){return a[i] + (b[i] - a[i]) * t;});}

function render(size){
  var SS = 4, px = Buffer.alloc((size * 3 + 1) * size);
  for(var y = 0;y < size;y++){
    px[y * (size * 3 + 1)] = 0; // filter: none
    var bg = mix(TOP, BOTTOM, y / (size - 1));
    for(var x = 0;x < size;x++){
      var acc = [0, 0, 0];
      for(var sy = 0;sy < SS;sy++)for(var sx = 0;sx < SS;sx++){
        var u = (x + (sx + 0.5) / SS) / size, v = (y + (sy + 0.5) / SS) / size;
        var c = bg;
        if(inside(HOUSE, u, v))c = BARS.some(function(b){return inside(b, u, v);}) ? bg : WHITE;
        acc[0] += c[0];acc[1] += c[1];acc[2] += c[2];
      }
      var o = y * (size * 3 + 1) + 1 + x * 3;
      for(var k = 0;k < 3;k++)px[o + k] = Math.round(acc[k] / (SS * SS));
    }
  }
  return png(size, size, px);
}

var CRC = [];
for(var n = 0;n < 256;n++){var c = n;for(var k = 0;k < 8;k++)c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;CRC[n] = c >>> 0;}
function crc32(buf){var c = 0xffffffff;for(var i = 0;i < buf.length;i++)c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8);return (c ^ 0xffffffff) >>> 0;}
function chunk(type, data){
  var len = Buffer.alloc(4), crc = Buffer.alloc(4), td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  len.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, raw){
  var ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;ihdr[9] = 2;ihdr[10] = 0;ihdr[11] = 0;ihdr[12] = 0; // 8-bit RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, {level:9})), chunk("IEND", Buffer.alloc(0))]);
}

var dir = path.join(__dirname, "..", "icons");
if(!fs.existsSync(dir))fs.mkdirSync(dir);
[["apple-touch-icon.png", 180], ["icon-192.png", 192], ["icon-512.png", 512]].forEach(function(f){
  var buf = render(f[1]);
  fs.writeFileSync(path.join(dir, f[0]), buf);
  console.log(f[0] + "  " + f[1] + "×" + f[1] + "  " + buf.length + " B");
});
