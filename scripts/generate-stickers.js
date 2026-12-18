'use strict';
/**
 * Generates the bundled sticker packs.
 *
 * Every sticker is original vector artwork drawn for this repository with
 * the primitives below — no Pinterest/third-party artwork is copied. The
 * generated SVGs are committed so production needs no build step; rerun
 * `node scripts/generate-stickers.js` after editing a definition.
 * Artwork is transparent, die-cut (white alpha halo), and kept inside a
 * padded 256×256 viewBox so the full subject is never clipped.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'public', 'stickers');
const O = '#25232d'; // shared ink outline
const sw = 'stroke="' + O + '" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"';
function strokeAttrs(extra = '') {
  if (/(^|\s)stroke=/.test(extra)) return '';
  if (/(^|\s)stroke-width=/.test(extra)) {
    return 'stroke="' + O + '" stroke-linejoin="round" stroke-linecap="round"';
  }
  return sw;
}
const P = (d, fill, extra = '') => `<path d="${d}" fill="${fill}" ${strokeAttrs(extra)} ${extra}/>`;
const C = (cx, cy, r, fill, extra = '') => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" ${strokeAttrs(extra)} ${extra}/>`;
const E = (cx, cy, rx, ry, fill, extra = '') => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" ${strokeAttrs(extra)} ${extra}/>`;
const R = (x, y, w, h, rx, fill, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" ${strokeAttrs(extra)} ${extra}/>`;
const L = (d, color = O, width = 7, extra = '') => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
const G = (body, transform = '') => `<g${transform ? ` transform="${transform}"` : ''}>${body}</g>`;
const T = (x, y, text, size, fill, extra = '') =>
  `<text x="${x}" y="${y}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="${size}" font-weight="900" fill="${fill}" ${extra}>${text}</text>`;
function star(cx, cy, r, fill, points = 5, inner = 0.48, rot = -90) {
  const pts = [];
  for (let i = 0; i < points * 2; i++) {
    const rad = i % 2 ? r * inner : r;
    const a = (rot + i * 180 / points) * Math.PI / 180;
    pts.push(`${(cx + rad * Math.cos(a)).toFixed(1)},${(cy + rad * Math.sin(a)).toFixed(1)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="${fill}" ${sw}/>`;
}
const sparkle = (cx, cy, r, fill) =>
  P(`M${cx} ${cy-r} Q${cx+r*.16} ${cy-r*.16} ${cx+r} ${cy} Q${cx+r*.16} ${cy+r*.16} ${cx} ${cy+r} Q${cx-r*.16} ${cy+r*.16} ${cx-r} ${cy} Q${cx-r*.16} ${cy-r*.16} ${cx} ${cy-r}Z`, fill);
const heart = (cx, cy, s, fill) =>
  P(`M${cx} ${cy+s*.78} C${cx-s*1.25} ${cy+s*.05} ${cx-s*.92} ${cy-s*.82} ${cx-s*.38} ${cy-s*.82} C${cx-s*.12} ${cy-s*.82} ${cx} ${cy-s*.62} ${cx} ${cy-s*.42} C${cx} ${cy-s*.62} ${cx+s*.12} ${cy-s*.82} ${cx+s*.38} ${cy-s*.82} C${cx+s*.92} ${cy-s*.82} ${cx+s*1.25} ${cy+s*.05} ${cx} ${cy+s*.78}Z`, fill);
const shine = (cx, cy, rx, ry, rot = -24) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#fff" opacity=".55" transform="rotate(${rot} ${cx} ${cy})"/>`;
const face = (cx, cy, s = 1, mouth = 'smile') =>
  C(cx - 24*s, cy, 5*s, O, 'stroke="none"') + C(cx + 24*s, cy, 5*s, O, 'stroke="none"') +
  (mouth === 'smile' ? L(`M${cx-17*s} ${cy+17*s} Q${cx} ${cy+32*s} ${cx+17*s} ${cy+17*s}`, O, 6*s)
    : mouth === 'o' ? E(cx, cy + 22*s, 10*s, 13*s, '#7f1d1d')
    : L(`M${cx-14*s} ${cy+24*s} H${cx+14*s}`, O, 6*s)) +
  E(cx - 43*s, cy + 18*s, 12*s, 7*s, '#fda4af', 'stroke="none" opacity=".75"') +
  E(cx + 43*s, cy + 18*s, 12*s, 7*s, '#fda4af', 'stroke="none" opacity=".75"');
const gift = (body, ribbon, lid) =>
  R(58, 112, 140, 104, 12, body) + R(46, 82, 164, 42, 12, lid) +
  R(116, 82, 24, 134, 4, ribbon) +
  P('M128 82 C92 82 78 48 98 38 C116 29 128 54 128 82 C128 54 140 29 158 38 C178 48 164 82 128 82Z', ribbon) +
  shine(82, 142, 18, 8);
const balloon = (fill, knot) =>
  E(128, 104, 66, 76, fill) + P(`M116 176 h24 l-12 20Z`, knot) +
  L('M128 196 C112 210 146 218 128 234', O, 5) + shine(98, 76, 18, 30) + face(128, 104, .82);
const flower = (cx, cy, petal, center, r = 34) =>
  [0, 60, 120, 180, 240, 300].map((a) => {
    const rad = a * Math.PI / 180;
    return E(cx + Math.cos(rad)*r*.72, cy + Math.sin(rad)*r*.72, r*.58, r*.42, petal,
      `transform="rotate(${a} ${cx + Math.cos(rad)*r*.72} ${cy + Math.sin(rad)*r*.72})"`);
  }).join('') + C(cx, cy, r*.48, center) + face(cx, cy - 2, .42);
const leaf = (cx, cy, s, fill, rot = 0) => G(
  P(`M${cx} ${cy-s} C${cx+s*.85} ${cy-s*.35} ${cx+s*.72} ${cy+s*.72} ${cx} ${cy+s} C${cx-s*.72} ${cy+s*.72} ${cx-s*.85} ${cy-s*.35} ${cx} ${cy-s}Z`, fill) +
  L(`M${cx} ${cy-s*.72} V${cy+s*.82}`, '#14532d', 5), `rotate(${rot} ${cx} ${cy})`);
const musicNote = (cx, cy, s, fill) =>
  P(`M${cx+s*.35} ${cy-s} V${cy+s*.45} M${cx+s*.35} ${cy-s} C${cx+s*.95} ${cy-s*.82} ${cx+s*1.05} ${cy-s*.25} ${cx+s*.55} ${cy+s*.05}`, 'none') +
  L(`M${cx+s*.35} ${cy-s} V${cy+s*.5} C${cx+s*.9} ${cy-s*.9} ${cx+s*1.05} ${cy-s*.2} ${cx+s*.5} ${cy+s*.08}`, fill, 13*s/50) +
  E(cx, cy + s*.58, s*.48, s*.36, fill, `transform="rotate(-18 ${cx} ${cy+s*.58})"`);

const PACKS = [];
const pack = (id, name, blurb, stickers) => PACKS.push({ id, name, blurb, stickers });
const s = (slug, name, body, keywords = '') => ({ slug, name, body, keywords });

pack('christmas', 'Christmas', 'Trees, snow and cosy holiday sparkle', [
  s('tree', 'Christmas tree',
    star(128, 42, 24, '#facc15') +
    P('M128 48 L178 116 H146 L194 176 H62 L110 116 H78Z', '#16a34a') +
    R(112, 176, 32, 38, 6, '#92400e') +
    C(104, 126, 10, '#ef4444') + C(152, 142, 10, '#38bdf8') + C(126, 164, 10, '#facc15') +
    L('M84 104 Q128 132 174 102 M70 154 Q128 186 188 152', '#fef3c7', 6), 'holiday pine'),
  s('snowman', 'Snowman',
    C(128, 82, 48, '#fff') + C(128, 168, 64, '#f8fafc') +
    R(88, 28, 80, 18, 8, '#25232d') + R(98, 4 + 24, 60, 42, 8, '#374151') +
    P('M128 88 L174 98 L128 108Z', '#f97316') + face(128, 72, .72, 'o') +
    L('M72 150 L34 118 M184 150 L222 116', '#92400e', 9) +
    C(128, 150, 7, O, 'stroke="none"') + C(128, 178, 7, O, 'stroke="none"') +
    P('M82 116 Q128 140 174 116 L174 140 Q128 164 82 140Z', '#dc2626'), 'winter snow'),
  s('gift', 'Holiday gift', gift('#dc2626', '#facc15', '#b91c1c') + sparkle(48, 58, 18, '#fde68a') + sparkle(212, 66, 14, '#fde68a'), 'present'),
  s('stocking', 'Stocking',
    P('M82 38 h82 v82 c0 28 48 34 48 68 c0 30-28 44-58 44 H96 c-24 0-38-16-38-38 V58 c0-12 10-20 24-20Z', '#dc2626') +
    R(68, 30, 110, 38, 16, '#fff') + star(116, 112, 24, '#facc15') +
    P('M58 188 q34 28 72 10 l8 34 H96 c-24 0-38-16-38-38Z', '#fff'), 'sock holiday'),
  s('ornament', 'Bauble',
    R(112, 30, 32, 24, 6, '#f59e0b') + L('M128 30 V14', O, 6) +
    C(128, 140, 82, '#dc2626') + L('M58 112 Q128 148 198 112 M58 168 Q128 202 198 168', '#fecaca', 10) +
    star(128, 140, 28, '#facc15') + shine(94, 94, 20, 34), 'decoration ball'),
  s('gingerbread', 'Gingerbread friend',
    C(128, 66, 42, '#b45309') + P('M92 104 h72 l34 54-30 18-18-28 v72 h-42 v-72 l-18 28-30-18Z', '#d97706') +
    face(128, 62, .72) + C(128, 132, 8, '#fff') + C(128, 158, 8, '#ef4444') +
    L('M94 104 Q128 124 162 104', '#fff', 7), 'cookie'),
  s('wreath', 'Wreath',
    C(128, 128, 82, '#15803d') + C(128, 128, 48, 'none', 'fill-opacity="0"') +
    [0,45,90,135,180,225,270,315].map((a) => {
      const r = a*Math.PI/180; return leaf(128+Math.cos(r)*76, 128+Math.sin(r)*76, 34, a%90 ? '#22c55e' : '#16a34a', a+90);
    }).join('') + C(72, 92, 11, '#ef4444') + C(184, 96, 11, '#ef4444') + C(128, 204, 11, '#ef4444') +
    P('M128 190 C96 190 84 160 104 150 C122 141 128 166 128 190 C128 166 134 141 152 150 C172 160 160 190 128 190Z', '#dc2626'), 'holly door'),
  s('santa-hat', 'Santa hat',
    P('M54 176 C66 92 118 44 176 42 C150 72 158 96 184 112 C204 124 202 154 184 168 C150 194 88 196 54 176Z', '#dc2626') +
    R(42, 168, 172, 42, 21, '#fff') + C(188, 52, 28, '#fff') + shine(96, 104, 24, 12), 'hat'),
]);

pack('y2k', '2000s / Y2K', 'Chrome stars, flip phones and bubble-pop colour', [
  s('flip-phone', 'Flip phone',
    G(R(78, 30, 100, 104, 24, '#f9a8d4') + R(96, 52, 64, 48, 10, '#bae6fd') +
      star(128, 76, 17, '#fff') + R(72, 132, 112, 96, 24, '#ec4899') +
      [0,1,2].map((r) => [0,1,2].map((c) => C(102+c*26, 162+r*24, 8, '#fff')).join('')).join('') +
      R(104, 140, 48, 12, 6, '#831843'), 'rotate(-8 128 128)'), 'mobile phone'),
  s('cd', 'Shiny CD',
    C(128, 128, 92, '#e0f2fe') + C(128, 128, 34, '#fff') + C(128, 128, 15, '#cbd5e1') +
    P('M128 36 A92 92 0 0 1 204 82 L158 112 A34 34 0 0 0 128 94Z', '#f9a8d4', 'stroke="none" opacity=".75"') +
    P('M52 174 A92 92 0 0 0 128 220 L128 162 A34 34 0 0 1 98 145Z', '#67e8f9', 'stroke="none" opacity=".75"') +
    sparkle(188, 58, 20, '#facc15'), 'disc music'),
  s('chrome-star', 'Chrome star',
    star(128, 128, 96, '#c4b5fd', 5, .5) + star(128, 128, 70, '#f0abfc', 5, .5) +
    sparkle(82, 76, 24, '#fff') + face(128, 126, .9), 'y2k sparkle'),
  s('handheld', 'Pocket game',
    R(48, 58, 160, 140, 28, '#a78bfa') + R(76, 82, 104, 72, 12, '#bbf7d0') +
    P('M92 138 l22-30 18 20 14-14 18 24Z', '#22c55e') + C(176, 96, 10, '#facc15') +
    L('M82 176 h36 M100 158 v36', O, 10) + C(164, 176, 13, '#ef4444') + C(190, 158, 13, '#38bdf8'), 'game console'),
  s('butterfly-clip', 'Butterfly clip',
    E(82, 92, 52, 38, '#f9a8d4', 'transform="rotate(-28 82 92)"') +
    E(174, 92, 52, 38, '#67e8f9', 'transform="rotate(28 174 92)"') +
    E(88, 160, 44, 34, '#c4b5fd', 'transform="rotate(24 88 160)"') +
    E(168, 160, 44, 34, '#fde68a', 'transform="rotate(-24 168 160)"') +
    E(128, 128, 18, 62, '#ec4899') + C(128, 62, 20, '#ec4899') +
    L('M116 48 Q92 18 70 30 M140 48 Q164 18 186 30', O, 6) + face(128, 62, .42), 'butterfly hair'),
  s('bubble-player', 'Bubble MP3 player',
    R(70, 42, 116, 172, 34, '#67e8f9') + R(90, 66, 76, 54, 14, '#ecfeff') +
    musicNote(122, 94, 34, '#ec4899') + C(128, 164, 34, '#fff') +
    P('M118 148 l28 16-28 16Z', '#ec4899') + sparkle(202, 54, 18, '#facc15'), 'mp3 music'),
  s('platform-shoe', 'Platform shoe',
    P('M42 164 C78 164 104 128 132 92 L158 118 C176 140 198 148 216 150 L216 184 H42Z', '#f472b6') +
    R(38, 184, 184, 34, 12, '#fff') + L('M118 112 l28 20 M132 94 l28 22', '#fff', 8) +
    star(82, 150, 20, '#facc15'), 'sneaker fashion'),
  s('smiley', 'Bubble smiley',
    C(128, 128, 92, '#fde047') + C(92, 104, 11, O, 'stroke="none"') + C(164, 104, 11, O, 'stroke="none"') +
    P('M76 146 Q128 196 180 146 Q160 178 128 178 Q96 178 76 146Z', '#fff') +
    E(66, 140, 18, 11, '#f9a8d4', 'stroke="none"') + E(190, 140, 18, 11, '#f9a8d4', 'stroke="none"') +
    sparkle(198, 52, 20, '#67e8f9'), 'face happy'),
]);

pack('scrapbook', 'Scrapbook', 'Paper, tape, tickets and pressed keepsakes', [
  s('washi-tape', 'Washi tape',
    G(P('M34 92 h188 l-14 18 14 18-14 18 14 18H34l14-18-14-18 14-18Z', '#f9a8d4') +
      [62,102,142,182].map((x) => heart(x, 128, 17, '#fff')).join(''), 'rotate(-8 128 128)'), 'tape paper'),
  s('polaroid', 'Polaroid photo',
    G(R(58, 34, 140, 188, 8, '#fff') + R(76, 54, 104, 104, 4, '#bae6fd') +
      C(104, 84, 17, '#facc15') + P('M76 158 l38-42 28 28 18-18 20 32Z', '#22c55e') +
      heart(128, 196, 18, '#ef4444'), 'rotate(-5 128 128)'), 'photo memory'),
  s('ticket', 'Keepsake ticket',
    G(P('M34 82 h188 v34 a18 18 0 0 0 0 36 v34 H34 v-34 a18 18 0 0 0 0-36Z', '#fde68a') +
      L('M164 86 v96', '#b45309', 5, 'stroke-dasharray="8 8"') +
      star(86, 134, 34, '#f97316') + T(128, 112, 'ADMIT', 22, '#92400e') +
      T(128, 176, 'ONE DAY', 18, '#92400e') + T(194, 144, '★', 30, '#dc2626'), 'rotate(-6 128 128)'), 'ticket stub'),
  s('stamp', 'Postage stamp',
    P('M58 34 h140 v188 H58Z', '#fff', 'stroke-dasharray="2 10" stroke-width="10"') +
    R(74, 50, 108, 156, 4, '#bae6fd') + flower(128, 112, '#f9a8d4', '#facc15', 42) +
    T(128, 190, '25', 28, '#0369a1'), 'post mail'),
  s('pressed-flower', 'Pressed flower',
    L('M128 226 C124 176 126 142 128 104', '#15803d', 8) +
    leaf(96, 176, 38, '#86efac', -42) + leaf(162, 190, 34, '#4ade80', 42) +
    flower(128, 76, '#c4b5fd', '#facc15', 52), 'flower keepsake'),
  s('bow', 'Ribbon bow',
    P('M128 128 C82 76 34 76 38 118 C42 158 88 158 128 128 C168 158 214 158 218 118 C222 76 174 76 128 128Z', '#f472b6') +
    P('M112 140 L82 218 l34-16 18 24 10-76 M144 140 l30 78-34-16-18 24-10-76', '#ec4899') +
    C(128, 128, 24, '#be185d') + shine(76, 104, 22, 10), 'ribbon'),
  s('paperclip-heart', 'Heart paperclip',
    L('M104 210 V82 a34 34 0 0 1 68 0 v96 a48 48 0 0 1-96 0 V96', '#94a3b8', 13) +
    heart(158, 176, 42, '#ef4444') + shine(142, 154, 13, 7), 'clip love'),
  s('label', 'Handwritten label',
    G(R(42, 76, 172, 104, 18, '#fff7ed') + C(66, 128, 12, '#fed7aa') +
      L('M92 112 h86 M92 140 h64', '#9a3412', 7) + heart(190, 152, 17, '#ef4444'), 'rotate(-4 128 128)'), 'tag note'),
]);

pack('anime', 'Anime-inspired', 'Original chibi, café and magical-girl motifs', [
  s('cat-hood', 'Cat-ear hood',
    P('M62 92 L48 38 L104 62 Q128 50 152 62 L208 38 L194 92 C214 150 188 216 128 216 C68 216 42 150 62 92Z', '#f9a8d4') +
    P('M66 78 L58 52 L92 68 M190 78 L198 52 L164 68', '#fbcfe8') +
    C(128, 140, 58, '#ffe4c7') + P('M72 126 Q84 78 128 76 Q172 78 184 126 Q158 96 128 112 Q98 96 72 126Z', '#7c3aed') +
    face(128, 140, .9), 'chibi cat original'),
  s('ramen', 'Ramen bowl',
    P('M38 118 h180 c-8 62-42 96-90 96 s-82-34-90-96Z', '#ef4444') +
    E(128, 118, 90, 28, '#fff7ed') + L('M66 112 q18-18 36 0 q18 18 36 0 q18-18 36 0', '#facc15', 9) +
    C(96, 106, 20, '#fff') + C(96, 106, 10, '#f59e0b') + leaf(164, 104, 24, '#22c55e', 35) +
    L('M168 92 L220 34 M188 104 L234 52', '#92400e', 8) + face(128, 160, .8), 'noodles food'),
  s('magic-wand', 'Magic wand',
    L('M92 216 L164 92', '#ec4899', 16) + star(172, 72, 54, '#facc15') +
    heart(172, 72, 24, '#f472b6') + sparkle(72, 72, 22, '#67e8f9') + sparkle(216, 142, 18, '#c4b5fd') +
    P('M104 184 l-34 28 40 2 8 34 18-42Z', '#67e8f9'), 'magical sparkle'),
  s('onigiri', 'Onigiri',
    P('M128 36 C138 36 146 44 154 58 L214 176 C224 198 208 220 184 220 H72 C48 220 32 198 42 176 L102 58 C110 44 118 36 128 36Z', '#fff') +
    R(92, 154, 72, 66, 10, '#14532d') + face(128, 116, .9) + sparkle(204, 58, 18, '#f9a8d4'), 'rice food'),
  s('sakura', 'Sakura blossom',
    [0,72,144,216,288].map((a) => {
      const r=a*Math.PI/180, x=128+Math.cos(r)*48, y=128+Math.sin(r)*48;
      return P(`M${x} ${y-48} C${x+34} ${y-28} ${x+30} ${y+28} ${x} ${y+42} C${x-30} ${y+28} ${x-34} ${y-28} ${x} ${y-48}Z`,
        '#f9a8d4', `transform="rotate(${a+90} ${x} ${y})"`);
    }).join('') + C(128, 128, 28, '#fde68a') + face(128, 126, .55), 'cherry blossom'),
  s('bubble-tea', 'Bubble tea',
    P('M72 72 h112 l-12 142 c-1 14-12 22-26 22 H110 c-14 0-25-8-26-22Z', '#fde68a') +
    P('M72 72 h112 l-4 48 H76Z', '#f9a8d4') + L('M150 70 L188 24', '#38bdf8', 18) +
    [96,128,160].map((x) => C(x, 202, 15, '#3f2d20')).join('') + face(128, 146, .85), 'boba drink'),
  s('mecha-helmet', 'Mecha helmet',
    P('M52 150 C52 76 88 40 128 40 C168 40 204 76 204 150 L188 206 H68Z', '#e2e8f0') +
    P('M128 40 L104 8 h48Z', '#ef4444') + R(76, 112, 104, 38, 18, '#164e63') +
    C(104, 131, 10, '#67e8f9', 'stroke="none"') + C(152, 131, 10, '#67e8f9', 'stroke="none"') +
    P('M52 126 L24 170 h36 M204 126 l28 44 h-36', '#38bdf8') + R(104, 172, 48, 18, 8, '#94a3b8'), 'robot helmet'),
  s('speech-star', 'Speech bubble star',
    P('M48 52 h160 a24 24 0 0 1 24 24 v82 a24 24 0 0 1-24 24 h-82 l-42 42 v-42 H48 a24 24 0 0 1-24-24 V76 a24 24 0 0 1 24-24Z', '#fff') +
    star(104, 116, 42, '#facc15') + L('M158 92 h38 M158 122 h28', '#c4b5fd', 11) + face(104, 114, .5), 'chat manga'),
]);

pack('gaming', 'Gaming', 'Controllers, loot and pixel power-ups', [
  s('controller', 'Game controller',
    P('M58 86 h140 c30 0 48 28 54 70 c4 30-16 48-38 38 l-28-18 H70 l-28 18 c-22 10-42-8-38-38 c6-42 24-70 54-70Z', '#7c3aed') +
    L('M76 124 h42 M97 103 v42', '#fff', 13) + C(172, 112, 14, '#ef4444') + C(202, 140, 14, '#facc15') +
    C(142, 140, 14, '#38bdf8') + C(172, 168, 14, '#22c55e') + R(116, 96, 24, 10, 5, '#ddd6fe'), 'gamepad'),
  s('pixel-heart', 'Pixel heart',
    P('M62 58 h44 v22 h44 V58 h44 v66 h-22 v22 h-22 v22 h-44 v-22 H84 v-22 H62Z', '#ef4444') +
    R(82, 76, 24, 24, 3, '#fda4af', 'stroke="none"'), 'pixel love life'),
  s('joystick', 'Arcade joystick',
    P('M48 190 h160 l18 34 H30Z', '#312e81') + R(62, 160, 132, 42, 14, '#7c3aed') +
    L('M128 166 V82', '#cbd5e1', 16) + C(128, 62, 36, '#ef4444') + shine(112, 48, 14, 8) +
    C(88, 182, 11, '#facc15') + C(168, 182, 11, '#38bdf8'), 'arcade'),
  s('headset', 'Gaming headset',
    P('M54 154 v-34 a74 74 0 0 1 148 0 v34', 'none') + L('M54 156 v-36 a74 74 0 0 1 148 0 v36', '#312e81', 24) +
    R(34, 132, 48, 82, 20, '#7c3aed') + R(174, 132, 48, 82, 20, '#7c3aed') +
    C(58, 173, 15, '#67e8f9') + C(198, 173, 15, '#f472b6') +
    L('M198 210 q-6 28-54 28', O, 10) + C(138, 238, 12, '#ef4444'), 'headphones mic'),
  s('trophy', 'Winner trophy',
    P('M76 42 h104 v58 c0 42-24 68-52 68 s-52-26-52-68Z', '#facc15') +
    P('M76 62 H44 c0 44 18 66 48 72 M180 62 h32 c0 44-18 66-48 72', 'none') +
    L('M76 62 H44 c0 44 18 66 48 72 M180 62 h32 c0 44-18 66-48 72', '#eab308', 16) +
    R(116, 166, 24, 34, 5, '#eab308') + R(82, 198, 92, 28, 8, '#92400e') + star(128, 96, 30, '#fff7ed'), 'winner cup'),
  s('potion', 'Health potion',
    R(108, 34, 40, 34, 8, '#a16207') + P('M104 68 h48 v34 c34 18 50 44 50 76 a74 74 0 1 1-148 0 c0-32 16-58 50-76Z', '#bae6fd') +
    P('M66 154 q30-22 62 0 q32 22 62 0 a64 64 0 0 1-124 0Z', '#ef4444') +
    heart(128, 178, 28, '#fff') + shine(92, 132, 14, 28), 'health bottle'),
  s('coin', 'Gold coin',
    C(128, 128, 90, '#facc15') + C(128, 128, 68, '#fde047') + star(128, 128, 42, '#f59e0b') +
    shine(92, 82, 22, 12), 'gold money'),
  s('cartridge', 'Game cartridge',
    R(62, 34, 132, 188, 14, '#374151') + R(82, 58, 92, 92, 10, '#67e8f9') +
    P('M92 138 l28-42 24 28 14-16 16 30Z', '#7c3aed') + C(150, 82, 13, '#facc15') +
    [92,116,140,164].map((x) => R(x, 176, 14, 30, 4, '#facc15')).join(''), 'retro game'),
]);

pack('retro-tech', 'Retro Tech', 'Chunky gadgets from the analogue-digital crossover', [
  s('crt-tv', 'CRT television',
    L('M92 62 L52 24 M164 62 L204 24', O, 8) + C(48, 22, 10, '#ef4444') + C(208, 22, 10, '#38bdf8') +
    R(38, 62, 180, 140, 24, '#f59e0b') + R(60, 84, 112, 96, 18, '#164e63') +
    P('M104 104 l48 28-48 28Z', '#67e8f9') + C(194, 102, 11, '#fff') + C(194, 138, 11, '#fff') +
    L('M84 202 l-18 28 M172 202 l18 28', O, 10), 'television'),
  s('floppy', 'Floppy disk',
    P('M54 34 h116 l34 34 v154 H54Z', '#2563eb') + R(82, 34, 92, 72, 6, '#e0f2fe') +
    R(142, 48, 18, 44, 4, '#64748b') + R(78, 132, 100, 74, 8, '#fff') +
    L('M94 156 h68 M94 182 h48', '#93c5fd', 9) + heart(164, 184, 16, '#ef4444'), 'save disk'),
  s('rotary-phone', 'Rotary phone',
    P('M48 178 q80-42 160 0 l14 44 H34Z', '#ef4444') + C(128, 166, 48, '#fff') + C(128, 166, 18, '#fecaca') +
    [0,45,90,135,180,225,270,315].map((a) => { const r=a*Math.PI/180; return C(128+Math.cos(r)*34,166+Math.sin(r)*34,7,'#374151','stroke="none"'); }).join('') +
    P('M48 104 q80-54 160 0 l-18 34 q-62-34-124 0Z', '#dc2626') + R(38, 92, 42, 54, 18, '#b91c1c') + R(176, 92, 42, 54, 18, '#b91c1c'), 'telephone'),
  s('boombox', 'Boombox',
    L('M70 74 q58-52 116 0', O, 10) + R(34, 74, 188, 128, 18, '#7c3aed') +
    C(78, 146, 36, '#312e81') + C(78, 146, 18, '#67e8f9') + C(178, 146, 36, '#312e81') + C(178, 146, 18, '#f472b6') +
    R(104, 96, 48, 28, 6, '#fde68a') + musicNote(124, 160, 42, '#fff'), 'radio music'),
  s('camera', 'Film camera',
    R(42, 82, 172, 116, 22, '#374151') + R(92, 58, 72, 34, 12, '#6b7280') +
    C(128, 140, 46, '#111827') + C(128, 140, 30, '#38bdf8') + C(116, 128, 11, '#fff', 'stroke="none"') +
    R(58, 102, 34, 22, 6, '#facc15') + C(190, 104, 11, '#ef4444') + sparkle(214, 58, 18, '#fde68a'), 'photo'),
  s('keyboard', 'Chunky keyboard',
    G(R(30, 78, 196, 104, 18, '#e2e8f0') +
      [0,1,2].map((r) => [0,1,2,3,4,5].map((c) => R(48+c*28, 96+r*24, 20, 16, 4,
        ['#f9a8d4','#67e8f9','#fde68a','#c4b5fd'][(r+c)%4])).join('')).join('') +
      R(82, 168, 92, 14, 7, '#fff'), 'rotate(-4 128 128)'), 'keys computer'),
  s('mouse', 'Ball mouse',
    E(128, 140, 70, 88, '#f8fafc') + L('M128 52 v76 M58 128 h140', '#cbd5e1', 7) +
    R(114, 76, 28, 44, 14, '#ef4444') + L('M128 54 C128 22 176 28 196 8', O, 7) + face(128, 166, .72), 'computer mouse'),
  s('pager', 'Pager',
    R(52, 72, 152, 112, 24, '#111827') + R(76, 96, 104, 42, 10, '#bbf7d0') +
    T(128, 126, '143', 30, '#166534') + C(88, 164, 11, '#ef4444') + C(128, 164, 11, '#facc15') + C(168, 164, 11, '#38bdf8') +
    L('M178 72 l34-42', O, 8) + sparkle(216, 34, 16, '#facc15'), 'beeper'),
]);

pack('space', 'Space', 'Rockets, planets and friendly cosmic explorers', [
  s('rocket', 'Rocket',
    P('M128 24 C166 58 178 112 164 168 H92 C78 112 90 58 128 24Z', '#f8fafc') +
    P('M92 142 C64 158 48 190 52 222 L96 198 M164 142 C192 158 208 190 204 222 L160 198', '#ef4444') +
    C(128, 104, 28, '#38bdf8') + C(118, 94, 9, '#fff', 'stroke="none"') +
    P('M104 176 h48 l-24 58Z', '#f97316') + P('M116 190 h24 l-12 30Z', '#facc15'), 'spaceship launch'),
  s('planet', 'Ringed planet',
    E(128, 140, 104, 34, 'none', 'stroke="#f59e0b" stroke-width="18" transform="rotate(-14 128 140)"') +
    C(128, 128, 72, '#a78bfa') + P('M70 104 q58 34 116 0 M66 154 q62 36 124 0', 'none') +
    L('M70 104 q58 34 116 0 M66 154 q62 36 124 0', '#ddd6fe', 13) + face(128, 126, .8) +
    E(128, 140, 104, 34, 'none', 'stroke="#fbbf24" stroke-width="10" stroke-dasharray="150 520" transform="rotate(-14 128 140)"'), 'saturn'),
  s('astronaut', 'Astronaut helmet',
    C(128, 126, 88, '#f8fafc') + P('M62 126 a66 66 0 0 1 132 0 a66 54 0 0 1-132 0Z', '#164e63') +
    face(128, 126, .9) + shine(92, 88, 24, 13) + R(88, 202, 80, 28, 12, '#cbd5e1') +
    C(52, 92, 18, '#ef4444') + C(204, 92, 18, '#38bdf8'), 'space helmet'),
  s('ufo', 'Friendly UFO',
    E(128, 96, 58, 48, '#bae6fd') + face(128, 94, .72) +
    E(128, 154, 104, 42, '#94a3b8') + E(128, 142, 104, 34, '#cbd5e1') +
    [62,96,128,160,194].map((x,i) => C(x, 162 + (i===2?10:0), 11, ['#ef4444','#facc15','#22c55e','#38bdf8','#ec4899'][i])).join('') +
    P('M92 190 h72 l24 44 H68Z', '#fde68a', 'opacity=".75"'), 'alien ship'),
  s('moon', 'Sleepy moon',
    P('M174 34 A96 96 0 1 0 222 174 A76 76 0 0 1 174 34Z', '#fde047') +
    L('M82 112 q14 12 28 0 M76 158 q18 14 36 0', O, 7) + E(92, 140, 16, 10, '#f9a8d4', 'stroke="none"') +
    star(196, 70, 24, '#facc15') + sparkle(222, 142, 18, '#67e8f9'), 'crescent night'),
  s('star', 'Happy star', star(128, 128, 98, '#facc15') + face(128, 126, 1) + sparkle(210, 52, 18, '#67e8f9'), 'star sparkle'),
  s('satellite', 'Satellite',
    G(R(102, 88, 52, 80, 12, '#e2e8f0') + R(28, 96, 64, 64, 8, '#2563eb') + R(164, 96, 64, 64, 8, '#2563eb') +
      L('M60 96 v64 M196 96 v64 M28 128 h64 M164 128 h64', '#93c5fd', 5) +
      C(128, 122, 18, '#facc15') + L('M128 168 v38 M104 222 q24-22 48 0', O, 8), 'rotate(-14 128 128)'), 'orbit'),
  s('alien', 'Friendly alien',
    P('M128 34 C182 34 208 78 196 128 C186 174 158 216 128 216 C98 216 70 174 60 128 C48 78 74 34 128 34Z', '#4ade80') +
    E(94, 116, 24, 34, '#14532d', 'transform="rotate(-24 94 116)"') +
    E(162, 116, 24, 34, '#14532d', 'transform="rotate(24 162 116)"') +
    C(88, 104, 7, '#fff', 'stroke="none"') + C(168, 104, 7, '#fff', 'stroke="none"') +
    L('M108 178 q20 14 40 0', '#14532d', 7) + L('M104 42 q-18-26-42-24 M152 42 q18-26 42-24', '#16a34a', 8) +
    C(58, 18, 12, '#facc15') + C(198, 18, 12, '#facc15'), 'ufo creature'),
]);

pack('food', 'Food', 'Snacks with faces and extra sprinkles', [
  s('burger', 'Burger',
    P('M48 104 a80 58 0 0 1 160 0Z', '#f59e0b') + P('M42 112 q22 24 42 0 q22 24 44 0 q22 24 44 0 q22 24 42 0 l-8 28 H50Z', '#22c55e') +
    P('M52 140 h152 l-24 30 H76Z', '#facc15') + R(52, 166, 152, 28, 14, '#92400e') +
    P('M48 196 h160 a18 34 0 0 1-18 34 H66 a18 34 0 0 1-18-34Z', '#d97706') +
    [88,128,168].map((x) => E(x, 76, 10, 5, '#fff7ed', 'stroke="none"')).join('') + face(128, 86, .62), 'fast food'),
  s('pizza', 'Pizza slice',
    P('M42 58 h172 L128 232Z', '#fde68a') + P('M38 58 q90-34 180 0 l-8 34 H46Z', '#d97706') +
    C(96, 104, 20, '#ef4444') + C(156, 104, 20, '#ef4444') + C(128, 158, 20, '#ef4444') +
    leaf(128, 112, 20, '#22c55e', 30) + face(128, 142, .55), 'cheese slice'),
  s('sushi', 'Sushi roll',
    C(128, 128, 88, '#14532d') + C(128, 128, 68, '#fff') + C(128, 128, 38, '#fb7185') +
    C(128, 128, 18, '#fda4af') + [0,60,120,180,240,300].map((a)=>{const r=a*Math.PI/180;return C(128+Math.cos(r)*54,128+Math.sin(r)*54,7,'#fde68a','stroke="none"');}).join('') +
    face(128, 126, .55), 'japanese roll'),
  s('donut', 'Sprinkle donut',
    C(128, 128, 90, '#d97706') + P('M48 112 a84 84 0 0 1 160 0 q-24 28-42 6 q-20-24-38 2 q-20 28-40 2 q-20-24-40-10Z', '#ec4899') +
    C(128, 128, 34, '#fff7ed') + [[82,82],[118,62],[164,82],[78,142],[184,142],[128,190]].map(([x,y],i)=>
      R(x-12,y-4,24,8,4,['#38bdf8','#facc15','#22c55e','#fff'][i%4],`stroke="none" transform="rotate(${i*37} ${x} ${y})"`)).join('') +
    face(128, 126, .55), 'dessert'),
  s('fries', 'Fries',
    [-58,-30,0,30,58].map((dx,i)=>R(112+dx, 34+(i%2)*18, 30, 118, 10, '#facc15', `transform="rotate(${dx/5} 128 150)"`)).join('') +
    P('M58 118 h140 l-16 104 H74Z', '#ef4444') + heart(128, 174, 34, '#fff') + face(128, 168, .55), 'fast food'),
  s('taco', 'Taco',
    P('M34 190 a96 96 0 0 1 188 0Z', '#f59e0b') +
    [62,96,128,160,194].map((x,i)=>C(x, 104-(i%2)*18, 24, ['#22c55e','#ef4444','#facc15'][i%3])).join('') +
    P('M34 190 a96 96 0 0 1 188 0Z', '#fbbf24') + face(128, 160, .85) +
    L('M62 190 a76 76 0 0 1 132 0', '#d97706', 8), 'mexican'),
  s('cupcake', 'Cupcake',
    P('M70 126 h116 l-14 96 H84Z', '#38bdf8') + L('M96 132 l8 84 M128 132 v84 M160 132 l-8 84', '#0369a1', 6) +
    P('M54 126 a42 42 0 0 1 28-76 a48 48 0 0 1 92 0 a42 42 0 0 1 28 76Z', '#f9a8d4') +
    C(128, 42, 22, '#ef4444') + face(128, 104, .72), 'cake dessert'),
  s('avocado', 'Avocado',
    P('M128 28 C150 28 164 58 178 92 C202 146 196 214 128 228 C60 214 54 146 78 92 C92 58 106 28 128 28Z', '#15803d') +
    P('M128 52 C144 52 154 76 166 104 C184 148 178 198 128 208 C78 198 72 148 90 104 C102 76 112 52 128 52Z', '#bbf7d0') +
    C(128, 164, 34, '#92400e') + face(128, 116, .78), 'fruit healthy'),
]);

pack('nature', 'Nature', 'Leaves, blooms and tiny outdoor friends', [
  s('leaf', 'Leaf', leaf(128, 122, 92, '#22c55e', 18) + face(128, 122, .8) + sparkle(202, 58, 18, '#facc15'), 'plant green'),
  s('mushroom', 'Mushroom',
    P('M36 126 a92 76 0 0 1 184 0Z', '#ef4444') + C(88, 92, 18, '#fff') + C(154, 76, 14, '#fff') + C(184, 112, 12, '#fff') +
    P('M92 126 h72 l14 82 a18 18 0 0 1-18 22 H96 a18 18 0 0 1-18-22Z', '#fff7ed') + face(128, 166, .8), 'forest fungus'),
  s('butterfly', 'Butterfly',
    E(80, 88, 54, 42, '#f472b6', 'transform="rotate(-28 80 88)"') + E(176, 88, 54, 42, '#38bdf8', 'transform="rotate(28 176 88)"') +
    E(88, 164, 46, 36, '#c4b5fd', 'transform="rotate(24 88 164)"') + E(168, 164, 46, 36, '#fde68a', 'transform="rotate(-24 168 164)"') +
    E(128, 132, 18, 68, '#374151') + C(128, 58, 22, '#374151') + face(128, 58, .45) +
    L('M116 42 Q92 14 68 26 M140 42 Q164 14 188 26', O, 6), 'insect wings'),
  s('sunflower', 'Sunflower',
    [0,30,60,90,120,150,180,210,240,270,300,330].map((a)=>{const r=a*Math.PI/180,x=128+Math.cos(r)*58,y=112+Math.sin(r)*58;
      return E(x,y,34,20,'#facc15',`transform="rotate(${a} ${x} ${y})"`);}).join('') +
    C(128, 112, 48, '#92400e') + face(128, 110, .72) + L('M128 160 v66', '#15803d', 10) + leaf(96, 202, 34, '#22c55e', -42), 'flower sun'),
  s('mountain', 'Mountain',
    P('M28 218 L104 74 L146 142 L178 92 L230 218Z', '#64748b') +
    P('M104 74 L128 118 L112 132 L96 116 L82 130Z', '#fff') + P('M178 92 L196 124 L184 134 L170 120 L158 132Z', '#fff') +
    C(202, 52, 28, '#facc15') + P('M28 218 q50-28 100 0 q50 28 102 0 v14 H28Z', '#22c55e'), 'peak landscape'),
  s('rain-cloud', 'Rain cloud',
    P('M66 148 a42 42 0 0 1 8-83 a58 58 0 0 1 108 12 a40 40 0 0 1 8 71Z', '#e0f2fe') + face(128, 116, .85) +
    [78,128,178].map((x)=>P(`M${x} 166 q-18 28 0 44 q18-16 0-44Z`, '#38bdf8')).join(''), 'weather rain'),
  s('bee', 'Bee',
    E(92, 76, 42, 28, '#e0f2fe', 'transform="rotate(-28 92 76)"') + E(164, 76, 42, 28, '#e0f2fe', 'transform="rotate(28 164 76)"') +
    E(128, 146, 76, 64, '#facc15') + P('M96 88 q18 58 0 116 M142 84 q20 62 0 124', 'none') +
    L('M98 90 q16 56 0 112 M144 86 q18 60 0 120', O, 18) + face(82, 140, .62) +
    P('M202 146 l34 12-34 14Z', '#374151'), 'honey insect'),
  s('tree', 'Happy tree',
    R(112, 158, 32, 66, 10, '#92400e') + C(128, 104, 70, '#22c55e') + C(76, 132, 42, '#4ade80') + C(180, 132, 42, '#16a34a') +
    face(128, 108, .85) + C(88, 82, 10, '#ef4444') + C(170, 92, 10, '#facc15') + C(150, 148, 10, '#ef4444'), 'forest plant'),
]);

pack('music', 'Music', 'Instruments, vinyl and stage sparkle', [
  s('guitar', 'Electric guitar',
    G(P('M72 150 C38 150 28 196 54 220 C82 246 132 232 142 196 L214 64 L182 42 L104 132 C94 140 84 150 72 150Z', '#ef4444') +
      C(96, 184, 30, '#7f1d1d') + L('M104 176 L198 58', '#fde68a', 7) +
      R(190, 28, 42, 34, 10, '#374151', 'transform="rotate(38 211 45)"') + star(70, 210, 18, '#fff'), 'rotate(-8 128 128)'), 'instrument rock'),
  s('headphones', 'Headphones',
    L('M54 158 v-36 a74 74 0 0 1 148 0 v36', '#111827', 24) +
    R(34, 132, 50, 86, 22, '#ec4899') + R(172, 132, 50, 86, 22, '#38bdf8') +
    musicNote(54, 176, 42, '#fff') + musicNote(192, 176, 42, '#fff'), 'audio listen'),
  s('vinyl', 'Vinyl record',
    C(128, 128, 94, '#18181b') + C(128, 128, 72, 'none', 'stroke="#3f3f46" stroke-width="5"') +
    C(128, 128, 52, 'none', 'stroke="#3f3f46" stroke-width="5"') + C(128, 128, 34, '#ec4899') +
    C(128, 128, 9, '#fff') + shine(88, 76, 28, 12), 'record album'),
  s('microphone', 'Microphone',
    R(92, 28, 72, 112, 36, '#64748b') + L('M92 66 h72 M92 92 h72 M92 118 h72', '#cbd5e1', 7) +
    P('M64 104 a64 64 0 0 0 128 0', 'none') + L('M64 104 a64 64 0 0 0 128 0', O, 10) +
    L('M128 168 v42 M84 226 h88', O, 12) + sparkle(202, 58, 20, '#facc15'), 'sing stage'),
  s('piano', 'Piano keys',
    G(R(38, 66, 180, 124, 16, '#fff') +
      [0,1,2,3,4,5,6].map((i)=>L(`M${64+i*26} 66 v124`, '#cbd5e1', 5)).join('') +
      [0,1,3,4,5].map((i)=>R(58+i*26, 66, 18, 72, 5, '#18181b')).join('') +
      musicNote(176, 156, 42, '#ec4899'), 'rotate(-4 128 128)'), 'keys instrument'),
  s('drum', 'Drum',
    E(128, 82, 82, 34, '#fff') + P('M46 82 v92 a82 34 0 0 0 164 0 V82 a82 34 0 0 1-164 0Z', '#ef4444') +
    L('M52 112 l38 34 38-34 38 34 38-34', '#fde68a', 9) +
    L('M82 66 L42 24 M174 66 L214 24', '#92400e', 10) + C(38, 22, 14, '#facc15') + C(218, 22, 14, '#facc15') +
    face(128, 150, .72), 'percussion'),
  s('music-note', 'Music note', musicNote(112, 126, 104, '#7c3aed') + sparkle(202, 62, 24, '#facc15') + sparkle(52, 190, 18, '#38bdf8'), 'song melody'),
  s('speaker', 'Speaker',
    R(62, 42, 132, 172, 22, '#374151') + C(128, 158, 44, '#111827') + C(128, 158, 24, '#38bdf8') +
    C(128, 82, 24, '#111827') + C(128, 82, 11, '#f472b6') +
    L('M206 92 q28 36 0 72 M224 72 q42 56 0 112', '#f59e0b', 10), 'audio sound'),
]);

pack('school', 'School', 'Backpacks, pencils and classroom wins', [
  s('backpack', 'Backpack',
    P('M70 76 a58 58 0 0 1 116 0 v126 a24 24 0 0 1-24 24 H94 a24 24 0 0 1-24-24Z', '#38bdf8') +
    P('M70 104 a58 58 0 0 1 116 0Z', '#2563eb') + R(94, 146, 68, 58, 16, '#facc15') +
    L('M104 52 a24 24 0 0 1 48 0', O, 10) + star(128, 176, 20, '#fff') + face(128, 104, .62), 'bag student'),
  s('pencil', 'Pencil',
    G(R(96, 54, 64, 142, 8, '#facc15') + P('M96 196 h64 l-32 42Z', '#fde68a') +
      P('M116 224 h24 l-12 14Z', '#374151') + R(96, 34, 64, 28, 10, '#f9a8d4') +
      L('M116 62 v134 M140 62 v134', '#eab308', 6), 'rotate(24 128 128)'), 'write draw'),
  s('notebook', 'Notebook',
    R(62, 34, 132, 188, 14, '#c4b5fd') + R(62, 34, 34, 188, 14, '#7c3aed') +
    [62,96,130,164,198].map((y)=>C(79,y,9,'#fff')).join('') +
    R(112, 74, 58, 44, 8, '#fff') + heart(141, 96, 20, '#ef4444') +
    L('M112 146 h58 M112 174 h42', '#fff', 8), 'book notes'),
  s('ruler', 'Ruler',
    G(R(34, 96, 188, 64, 10, '#fde68a') +
      [0,1,2,3,4,5,6,7].map((i)=>L(`M${56+i*22} 96 v${i%2?22:34}`, '#92400e', 5)).join('') +
      T(128, 146, 'cm', 24, '#92400e'), 'rotate(-12 128 128)'), 'measure maths'),
  s('apple', 'Teacher apple',
    P('M128 92 C104 62 52 76 46 126 C40 178 82 228 112 218 C122 214 134 214 144 218 C174 228 216 178 210 126 C204 76 152 62 128 92Z', '#ef4444') +
    L('M128 88 q4-34 34-48', '#92400e', 10) + leaf(176, 52, 34, '#22c55e', 42) + face(128, 146, .9) + shine(82, 112, 18, 30), 'fruit teacher'),
  s('calculator', 'Calculator',
    R(66, 34, 124, 188, 20, '#374151') + R(86, 58, 84, 42, 10, '#bbf7d0') + T(128, 90, '42', 30, '#166534') +
    [0,1,2].map((r)=>[0,1,2].map((c)=>C(96+c*32,132+r*30,12,['#f9a8d4','#67e8f9','#fde68a'][(r+c)%3])).join('')).join(''), 'maths numbers'),
  s('globe', 'Globe',
    C(128, 116, 80, '#38bdf8') + P('M72 82 q34-24 58 4 q-28 28-58 22Z M142 62 q42 10 44 48 q-34 8-52-18Z M82 158 q38-18 66 8 q-30 30-66 12Z', '#22c55e') +
    L('M128 196 v24 M82 232 h92', O, 11) + P('M54 196 a84 84 0 0 0 148 0', 'none') + L('M54 196 a84 84 0 0 0 148 0', '#92400e', 9), 'earth geography'),
  s('grad-cap', 'Graduation cap',
    P('M128 62 L238 112 L128 162 L18 112Z', '#18181b') + P('M74 136 v52 c0 24 108 24 108 0 v-52 l-54 24Z', '#374151') +
    L('M238 112 v66', '#facc15', 10) + C(238, 190, 15, '#facc15') + star(128, 112, 20, '#facc15'), 'graduate degree'),
]);

pack('birthday', 'Birthday', 'Cake, balloons and party confetti', [
  s('cake', 'Birthday cake',
    R(48, 142, 160, 78, 14, '#f9a8d4') + R(66, 100, 124, 58, 14, '#c4b5fd') +
    P('M66 104 q16 28 32 0 q16 28 32 0 q16 28 32 0 q14 24 28 0 v-8 H66Z', '#fff') +
    [88,128,168].map((x)=>R(x-7,58,14,44,6,'#38bdf8')+P(`M${x} 34 q16 18 0 30 q-16-12 0-30Z`,'#facc15')).join('') +
    face(128, 178, .78), 'party candles'),
  s('balloon', 'Party balloon', balloon('#ec4899', '#be185d') + sparkle(48, 62, 18, '#facc15') + sparkle(212, 82, 14, '#38bdf8'), 'party float'),
  s('gift', 'Birthday gift', gift('#38bdf8', '#f472b6', '#0284c7') + confetti(), 'present'),
  s('party-hat', 'Party hat',
    P('M128 28 L196 198 a72 28 0 0 1-136 0Z', '#7c3aed') +
    L('M92 112 q36 24 72 0 M76 156 q52 30 104 0', '#facc15', 13) +
    C(128, 28, 24, '#f472b6') + star(128, 132, 24, '#fff'), 'hat celebrate'),
  s('candle', 'Birthday candle',
    R(96, 92, 64, 128, 14, '#38bdf8') + L('M96 126 l64-24 M96 166 l64-24 M96 206 l64-24', '#fff', 12) +
    P('M128 24 q34 38 0 66 q-34-28 0-66Z', '#f97316') + P('M128 48 q18 20 0 36 q-18-16 0-36Z', '#facc15') +
    face(128, 164, .72), 'flame wish'),
  s('confetti-popper', 'Confetti popper',
    P('M82 226 L112 116 h52 l-18 110Z', '#f59e0b') + L('M112 116 h52', '#dc2626', 14) +
    [54,88,128,168,202].map((x,i)=>star(x, 52+(i%2)*28, 20, ['#ef4444','#38bdf8','#22c55e','#ec4899','#facc15'][i])).join('') +
    L('M96 96 q-34-34-58-28 M160 96 q34-34 58-28 M128 92 V34', '#7c3aed', 7), 'party celebrate'),
  s('cupcake', 'Party cupcake',
    P('M70 132 h116 l-14 90 H84Z', '#ec4899') + L('M96 138 l8 78 M128 138 v78 M160 138 l-8 78', '#be185d', 6) +
    P('M52 132 a44 44 0 0 1 30-80 a50 50 0 0 1 92 0 a44 44 0 0 1 30 80Z', '#67e8f9') +
    [88,128,168].map((x,i)=>star(x,88+(i%2)*22,15,['#facc15','#ef4444','#fff'][i])).join('') + face(128, 112, .62), 'dessert party'),
  s('banner', 'Party banner',
    L('M28 58 Q128 104 228 58', O, 7) +
    [0,1,2,3,4].map((i)=>{const x=48+i*40,y=72+Math.sin(i/4*Math.PI)*18;
      return P(`M${x-20} ${y} h40 l-20 58Z`, ['#ef4444','#f59e0b','#22c55e','#38bdf8','#ec4899'][i]);}).join('') +
    sparkle(128, 196, 24, '#facc15'), 'bunting party'),
]);
function confetti() {
  return [[44,54],[212,48],[36,196],[220,190]].map(([x,y],i) =>
    R(x-14,y-4,28,8,4,['#ef4444','#22c55e','#facc15','#7c3aed'][i],
      `stroke="none" transform="rotate(${i*41} ${x} ${y})"`)).join('');
}

pack('halloween', 'Halloween', 'Spooky-cute pumpkins, ghosts and candy', [
  s('pumpkin', 'Pumpkin',
    E(128, 146, 88, 76, '#f97316') + L('M92 82 q-24 64 0 128 M164 82 q24 64 0 128', '#c2410c', 7) +
    P('M118 76 q2-34 34-44 q-4 30-16 48Z', '#16a34a') +
    P('M82 132 l28-18 4 34Z M174 132 l-28-18-4 34Z', '#431407') +
    P('M78 178 q50 38 100 0 l-16 28-18-18-16 22-18-22-16 18Z', '#431407'), 'jack lantern'),
  s('ghost', 'Friendly ghost',
    P('M58 222 V118 a70 70 0 0 1 140 0 v104 l-28-24-28 24-28-24-28 24Z', '#fff') +
    face(128, 122, 1, 'o') + sparkle(204, 58, 18, '#c4b5fd'), 'spooky cute'),
  s('bat', 'Bat',
    P('M128 104 C96 62 54 54 28 78 C44 96 42 116 30 132 C58 132 72 148 82 168 C96 146 112 140 128 146 C144 140 160 146 174 168 C184 148 198 132 226 132 C214 116 212 96 228 78 C202 54 160 62 128 104Z', '#4c1d95') +
    C(128, 128, 42, '#6d28d9') + P('M98 96 L88 58 l34 24 M158 96 l10-38-34 24', '#6d28d9') + face(128, 126, .72) +
    P('M116 154 l8 18 8-18 M132 154 l8 18 8-18', '#fff'), 'vampire wings'),
  s('witch-hat', 'Witch hat',
    P('M128 24 C112 82 92 126 58 168 h140 C164 126 146 78 128 24Z', '#312e81') +
    E(128, 182, 104, 34, '#4c1d95') + R(82, 142, 92, 28, 10, '#f59e0b') + R(114, 146, 28, 20, 5, '#fde68a') +
    star(128, 92, 22, '#facc15'), 'magic hat'),
  s('candy', 'Wrapped candy',
    P('M76 96 L28 62 v132 l48-34 M180 96 l48-34 v132 l-48-34', '#38bdf8') +
    C(128, 128, 62, '#ec4899') + L('M88 86 q40 42 80 84 M168 86 q-40 42-80 84', '#fbcfe8', 12) + face(128, 126, .72), 'sweet treat'),
  s('spider', 'Cute spider',
    L('M78 104 L34 66 M72 140 H28 M82 176 L42 216 M178 104 l44-38 M184 140 h44 M174 176 l40 40', O, 10) +
    C(128, 142, 62, '#374151') + C(128, 82, 42, '#4b5563') + face(128, 82, .72) +
    C(102, 64, 7, '#fff', 'stroke="none"') + C(154, 64, 7, '#fff', 'stroke="none"') + heart(128, 150, 24, '#ef4444'), 'web bug'),
  s('potion', 'Magic potion',
    R(108, 34, 40, 34, 8, '#92400e') + P('M104 68 h48 v34 c34 18 50 44 50 76 a74 74 0 1 1-148 0 c0-32 16-58 50-76Z', '#ddd6fe') +
    P('M66 154 q30-22 62 0 q32 22 62 0 a64 64 0 0 1-124 0Z', '#22c55e') +
    C(104, 184, 12, '#bbf7d0', 'stroke="none"') + C(148, 164, 9, '#bbf7d0', 'stroke="none"') +
    sparkle(198, 58, 20, '#a78bfa'), 'brew bottle'),
  s('moon-cat', 'Moon cat',
    P('M174 34 A96 96 0 1 0 222 174 A76 76 0 0 1 174 34Z', '#fde047') +
    P('M104 148 q-8-48 34-58 l8-24 20 18 q28 4 34 34 q4 34-24 50 q-42 20-72-20Z', '#18181b') +
    C(142, 112, 7, '#facc15', 'stroke="none"') + C(172, 112, 7, '#facc15', 'stroke="none"') +
    L('M104 164 q-42 18-58-12', '#18181b', 13), 'cat night'),
]);

pack('animals', 'Animals', 'Cats, dogs and other very good friends', [
  s('cat', 'Cat face',
    P('M64 92 L48 38 L104 62 Q128 50 152 62 L208 38 L194 92 C214 150 188 216 128 216 C68 216 42 150 64 92Z', '#fb923c') +
    P('M66 78 L58 52 L92 68 M190 78 L198 52 L164 68', '#fbcfe8') + face(128, 138, 1) +
    L('M42 142 h42 M48 166 l38-8 M214 142 h-42 M208 166 l-38-8', O, 5) + P('M118 150 h20 l-10 12Z', '#ec4899'), 'kitten pet'),
  s('dog', 'Dog face',
    E(62, 116, 34, 66, '#92400e', 'transform="rotate(18 62 116)"') + E(194, 116, 34, 66, '#92400e', 'transform="rotate(-18 194 116)"') +
    C(128, 132, 78, '#fbbf24') + E(128, 164, 42, 32, '#fff7ed') + face(128, 116, .9) +
    E(128, 150, 18, 13, '#374151') + P('M112 178 q16 28 32 0 v24 a16 16 0 0 1-32 0Z', '#f472b6'), 'puppy pet'),
  s('panda', 'Panda',
    C(66, 66, 38, '#18181b') + C(190, 66, 38, '#18181b') + C(128, 136, 86, '#fff') +
    E(94, 122, 24, 34, '#18181b', 'transform="rotate(-24 94 122)"') + E(162, 122, 24, 34, '#18181b', 'transform="rotate(24 162 122)"') +
    C(98, 116, 8, '#fff', 'stroke="none"') + C(158, 116, 8, '#fff', 'stroke="none"') +
    E(128, 154, 16, 11, '#18181b') + L('M104 184 q24 18 48 0', O, 7) +
    E(70, 164, 17, 10, '#f9a8d4', 'stroke="none"') + E(186, 164, 17, 10, '#f9a8d4', 'stroke="none"'), 'bear cute'),
  s('frog', 'Frog',
    C(82, 76, 34, '#22c55e') + C(174, 76, 34, '#22c55e') + C(82, 76, 20, '#fff') + C(174, 76, 20, '#fff') +
    C(82, 76, 9, O, 'stroke="none"') + C(174, 76, 9, O, 'stroke="none"') +
    E(128, 156, 88, 70, '#4ade80') + L('M76 158 q52 42 104 0', '#14532d', 8) +
    E(70, 168, 18, 11, '#f9a8d4', 'stroke="none"') + E(186, 168, 18, 11, '#f9a8d4', 'stroke="none"'), 'pond animal'),
  s('owl', 'Owl',
    E(128, 134, 78, 94, '#92400e') + P('M66 74 L48 34 l48 24 M190 74 l18-40-48 24', '#92400e') +
    C(96, 112, 32, '#fff7ed') + C(160, 112, 32, '#fff7ed') + C(96, 112, 13, O, 'stroke="none"') + C(160, 112, 13, O, 'stroke="none"') +
    P('M116 142 h24 l-12 18Z', '#f59e0b') + E(128, 190, 42, 34, '#fde68a') +
    L('M58 142 q-28 34 8 62 M198 142 q28 34-8 62', '#78350f', 16), 'bird night'),
  s('penguin', 'Penguin',
    E(128, 132, 76, 98, '#1f2937') + E(128, 158, 50, 68, '#fff') + face(128, 104, .82) +
    P('M112 126 h32 l-16 20Z', '#f59e0b') + P('M56 140 q-34 34-12 70 q28-16 34-48 M200 140 q34 34 12 70 q-28-16-34-48', '#111827') +
    E(94, 232, 28, 12, '#f59e0b') + E(162, 232, 28, 12, '#f59e0b'), 'bird snow'),
  s('fox', 'Fox',
    P('M58 96 L42 32 L104 62 Q128 52 152 62 L214 32 L198 96 C214 154 176 218 128 232 C80 218 42 154 58 96Z', '#f97316') +
    P('M66 78 L58 52 L92 68 M190 78 L198 52 L164 68', '#431407') +
    P('M70 150 q58 34 116 0 q-12 62-58 82 q-46-20-58-82Z', '#fff7ed') + face(128, 126, .9) +
    E(128, 178, 17, 12, '#374151'), 'wild animal'),
  s('whale', 'Whale',
    P('M42 154 C42 96 92 62 146 72 C196 82 222 116 214 154 L238 116 q10 58-28 86 C160 238 64 226 42 176Z', '#38bdf8') +
    P('M58 184 q70 34 142 0 q-24 42-78 42 q-46 0-64-42Z', '#e0f2fe') + face(104, 140, .78) +
    L('M128 66 q-4-34-34-42 M140 66 q10-34 42-40', '#0284c7', 9) +
    C(88, 22, 12, '#bae6fd') + C(188, 24, 14, '#bae6fd'), 'ocean animal'),
]);

pack('travel', 'Travel', 'Maps, cameras and holiday energy', [
  s('suitcase', 'Suitcase',
    R(52, 76, 152, 142, 24, '#f59e0b') + L('M96 76 V52 a32 32 0 0 1 64 0 v24', O, 12) +
    L('M88 76 v142 M168 76 v142', '#b45309', 9) + star(128, 142, 30, '#fff') +
    C(76, 226, 14, '#374151') + C(180, 226, 14, '#374151') + R(156, 104, 34, 24, 6, '#38bdf8'), 'luggage holiday'),
  s('passport', 'Passport',
    R(66, 34, 124, 188, 16, '#1e3a8a') + C(128, 112, 42, 'none', 'stroke="#facc15" stroke-width="7"') +
    L('M86 112 h84 M128 70 q24 42 0 84 q-24-42 0-84', '#facc15', 5) +
    T(128, 190, 'PASS', 24, '#facc15') + sparkle(202, 58, 18, '#67e8f9'), 'travel document'),
  s('camera', 'Travel camera',
    R(42, 82, 172, 116, 22, '#38bdf8') + R(92, 58, 72, 34, 12, '#0284c7') +
    C(128, 140, 46, '#164e63') + C(128, 140, 30, '#bae6fd') + C(116, 128, 11, '#fff', 'stroke="none"') +
    R(58, 102, 34, 22, 6, '#facc15') + C(190, 104, 11, '#ef4444'), 'photo holiday'),
  s('map-pin', 'Map pin',
    P('M128 232 C92 184 52 150 52 104 a76 76 0 1 1 152 0 c0 46-40 80-76 128Z', '#ef4444') +
    C(128, 104, 40, '#fff') + star(128, 104, 26, '#facc15') + shine(88, 70, 18, 30), 'location place'),
  s('plane', 'Airplane',
    P('M24 140 L232 52 L170 210 L138 158 L82 190 L92 132Z', '#e0f2fe') +
    P('M92 132 L232 52 L138 158Z', '#38bdf8') + L('M92 132 L170 210', O, 6) +
    sparkle(52, 66, 20, '#facc15') + sparkle(206, 196, 16, '#f9a8d4'), 'flight holiday'),
  s('train', 'Train',
    R(58, 42, 140, 150, 28, '#ef4444') + R(80, 66, 96, 58, 14, '#bae6fd') +
    C(92, 158, 16, '#facc15') + C(164, 158, 16, '#facc15') + R(104, 146, 48, 24, 8, '#7f1d1d') +
    L('M76 222 L104 192 M180 222 L152 192 M58 232 h140', O, 10) + face(128, 96, .62), 'rail journey'),
  s('beach-umbrella', 'Beach umbrella',
    P('M28 126 a100 82 0 0 1 200 0 q-25-24-50 0 q-25-24-50 0 q-25-24-50 0 q-25-24-50 0Z', '#f472b6') +
    P('M128 44 a100 82 0 0 1 50 82 q-25-24-50 0Z M128 44 a100 82 0 0 0-50 82 q25-24 50 0Z', '#fde68a') +
    L('M128 126 v82 q0 24-28 24', '#92400e', 10) + C(128, 38, 14, '#ef4444'), 'beach summer'),
  s('compass', 'Compass',
    C(128, 128, 92, '#f59e0b') + C(128, 128, 74, '#fff7ed') +
    P('M128 62 L150 128 L128 194 L106 128Z', '#ef4444') + P('M62 128 L128 106 L194 128 L128 150Z', '#38bdf8') +
    C(128, 128, 16, '#374151') + T(128, 52, 'N', 24, '#92400e'), 'direction explore'),
]);

pack('sports', 'Sports', 'Balls, medals and game-day energy', [
  s('football', 'Football',
    C(128, 128, 92, '#fff') + P('M128 82 l42 30-16 50 h-52 l-16-50Z', '#18181b') +
    L('M128 82 V40 M170 112 l42-14 M154 162 l26 36 M102 162 l-26 36 M86 112 L44 98', O, 7) +
    P('M104 34 h48 l-10 28 h-28Z M202 82 l18 44-34-8 M196 196 l-42 18 8-34 M60 196 l42 18-8-34 M54 82 L36 126 l34-8', '#18181b'), 'soccer ball'),
  s('basketball', 'Basketball',
    C(128, 128, 92, '#f97316') + L('M36 128 h184 M128 36 v184 M62 62 q66 66 0 132 M194 62 q-66 66 0 132', '#7c2d12', 8) +
    shine(88, 78, 24, 12), 'ball hoop'),
  s('tennis', 'Tennis racket',
    E(112, 104, 72, 86, '#e0f2fe') + L('M76 44 v120 M112 24 v160 M148 44 v120 M48 76 h128 M42 112 h140 M52 148 h120', '#94a3b8', 5) +
    E(112, 104, 72, 86, 'none', 'stroke="#16a34a" stroke-width="14"') +
    L('M150 176 L214 240', '#92400e', 20) + C(202, 66, 34, '#a3e635') +
    L('M178 44 q28 22 0 44 M226 44 q-28 22 0 44', '#fff', 6), 'racket ball'),
  s('medal', 'Gold medal',
    P('M92 34 h28 l18 62-30 18Z M164 34 h-28 l-18 62 30 18Z', '#2563eb') +
    P('M120 34 h16 l8 62 h-32Z', '#ef4444') + C(128, 158, 66, '#facc15') + C(128, 158, 48, '#fde047') +
    star(128, 158, 34, '#f59e0b'), 'winner award'),
  s('skateboard', 'Skateboard',
    G(P('M34 142 q94-28 188 0 q-6 34-42 34 H76 q-36 0-42-34Z', '#ec4899') +
      L('M54 146 q74-20 148 0', '#fbcfe8', 8) + C(82, 196, 20, '#374151') + C(174, 196, 20, '#374151') +
      C(82, 196, 8, '#fff') + C(174, 196, 8, '#fff') + star(128, 146, 22, '#facc15'), 'rotate(-8 128 160)'), 'skate trick'),
  s('boxing-glove', 'Boxing glove',
    P('M74 210 V104 a54 54 0 0 1 108 0 v28 c24 4 34 24 28 48 c-6 28-32 38-58 32 v18 a16 16 0 0 1-16 16 H90 a16 16 0 0 1-16-16Z', '#ef4444') +
    P('M74 176 h78 v34 H74Z', '#fff') + shine(104, 92, 20, 34) + star(128, 132, 24, '#facc15'), 'boxing fight'),
  s('trophy', 'Sports trophy',
    P('M76 42 h104 v58 c0 42-24 68-52 68 s-52-26-52-68Z', '#facc15') +
    L('M76 62 H44 c0 44 18 66 48 72 M180 62 h32 c0 44-18 66-48 72', '#eab308', 16) +
    R(116, 166, 24, 34, 5, '#eab308') + R(82, 198, 92, 28, 8, '#2563eb') + T(128, 112, '1', 52, '#92400e'), 'winner champion'),
  s('dumbbell', 'Dumbbell',
    L('M62 128 h132', '#374151', 22) +
    R(38, 82, 34, 92, 12, '#7c3aed') + R(72, 98, 28, 60, 10, '#a78bfa') +
    R(184, 82, 34, 92, 12, '#7c3aed') + R(156, 98, 28, 60, 10, '#a78bfa') +
    sparkle(128, 62, 22, '#facc15'), 'gym weights'),
]);

function svgFor(packDef, sticker) {
  const title = `${sticker.name} sticker`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 256 256" role="img" aria-label="${title}">
<title>${title}</title>
<defs><filter id="diecut" x="-12%" y="-12%" width="124%" height="124%">
<feMorphology in="SourceAlpha" operator="dilate" radius="5" result="halo"/>
<feFlood flood-color="#ffffff" result="white"/>
<feComposite in="white" in2="halo" operator="in" result="outline"/>
<feMerge><feMergeNode in="outline"/><feMergeNode in="SourceGraphic"/></feMerge>
</filter></defs>
<g filter="url(#diecut)">${sticker.body}</g>
</svg>
`;
}

function main() {
  fs.mkdirSync(ROOT, { recursive: true });
  const catalog = PACKS.map((p) => ({
    id: p.id, name: p.name, blurb: p.blurb,
    stickers: p.stickers.map((st) => ({
      id: `${p.id}-${st.slug}`, slug: st.slug, packId: p.id,
      name: st.name, alt: `${st.name} sticker`,
      src: `/stickers/${p.id}/${st.slug}.svg`,
      keywords: st.keywords, aspect: 1,
    })),
  }));
  for (const p of PACKS) {
    const dir = path.join(ROOT, p.id);
    fs.mkdirSync(dir, { recursive: true });
    for (const st of p.stickers) {
      fs.writeFileSync(path.join(dir, `${st.slug}.svg`), svgFor(p, st));
    }
  }
  const banner = `'use strict';\n/* Generated by scripts/generate-stickers.js — original artwork, MIT licensed with this repo. */\n`;
  const body = `const STICKER_PACKS = ${JSON.stringify(catalog, null, 2)};\n` +
    `if (typeof module !== 'undefined' && module.exports) module.exports = { STICKER_PACKS };\n` +
    `if (typeof window !== 'undefined') window.STICKER_PACKS = STICKER_PACKS;\n`;
  fs.writeFileSync(path.join(ROOT, 'catalog.js'), banner + body);
  const count = catalog.reduce((n, p) => n + p.stickers.length, 0);
  console.log(`generated ${catalog.length} packs, ${count} stickers`);
}
if (require.main === module) main();
module.exports = { PACKS, svgFor };
