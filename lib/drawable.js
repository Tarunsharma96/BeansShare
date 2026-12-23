import { html } from './html.js';

// Draws an Android adaptive icon as SVG, the way Android 8 and later show it: a background and a
// foreground layer, each a picture, a colour or a vector drawing. Anything it can't draw throws,
// and the caller falls back to the app's plain image icon.

const A = {
  src: 0x01010119, tint: 0x01010121, drawable: 0x01010199, startColor: 0x0101019d, endColor: 0x0101019e, type: 0x010101a1,
  centerX: 0x010101a2, centerY: 0x010101a3, gradientRadius: 0x010101a4, color: 0x010101a5, pivotX: 0x010101b5, pivotY: 0x010101b6,
  insetLeft: 0x010101b7, insetRight: 0x010101b8, insetTop: 0x010101b9, insetBottom: 0x010101ba, centerColor: 0x0101020b,
  alpha: 0x0101031f, scaleX: 0x01010324, scaleY: 0x01010325, rotation: 0x01010326, viewportWidth: 0x01010402,
  viewportHeight: 0x01010403, fillColor: 0x01010404, pathData: 0x01010405, strokeColor: 0x01010406, strokeWidth: 0x01010407,
  strokeLineCap: 0x0101040b, strokeLineJoin: 0x0101040c, strokeMiterLimit: 0x0101040d, translateX: 0x0101045a,
  translateY: 0x0101045b, inset: 0x010104b5, strokeAlpha: 0x010104cb, fillAlpha: 0x010104cc, startX: 0x01010510,
  startY: 0x01010511, endX: 0x01010512, endY: 0x01010513, offset: 0x01010514, fillType: 0x0101051e,
};
const REFERENCE = new Set([0x01, 0x07]);
const SYSTEM_COLORS = { 0x0106000b: 0xffffffff, 0x0106000c: 0xff000000, 0x0106000d: 0 };
const SIZE = 108; // both layers are 108 units wide, and phones show the middle 72
const MAX_LENGTH = 1024 * 1024;

const isColor = (v) => v.type >= 0x1c && v.type <= 0x1f;
const css = (argb) => `rgb(${(argb >>> 16) & 255} ${(argb >>> 8) & 255} ${argb & 255})`;
const opacity = (argb) => (argb >>> 24) / 255;
const float = (data) => new Float32Array(Uint32Array.of(data).buffer)[0];
const complex = (data) => ((data & 0xffffff00) >> 8) / 2 ** [0, 7, 15, 23][(data >> 4) & 3];

/** `tools` are the readers in apk.js, passed in because the two files need each other. */
export async function drawIcon(zip, elements, lookup, { readXml, resolve, isBitmap }) {
  let ids = 0;
  let left = MAX_LENGTH; // how much path data may still be used
  const unsupported = (what) => new Error(`Can't draw ${what}`);

  const get = (element, name) => {
    const value = element.attrs.get(A[name]);
    if (!value) return null;
    if (REFERENCE.has(value.type) && value.data in SYSTEM_COLORS) return { type: 0x1c, data: SYSTEM_COLORS[value.data], string: null };
    const found = resolve(value, lookup);
    if (!found.length) throw unsupported(name);
    return found.find((v) => v.defaultLocale) ?? found[0];
  };
  const number = (element, name, fallback) => {
    const value = get(element, name);
    if (!value) return fallback;
    if (value.type === 0x04) return float(value.data);
    if (value.type === 0x05 || value.type === 0x06) return complex(value.data);
    if (value.type === 0x10 || value.type === 0x11) return value.data | 0;
    throw unsupported(name);
  };
  const text = (element, name) => {
    const string = get(element, name)?.string ?? '';
    left -= string.length;
    if (left < 0) throw unsupported('an icon this large');
    return string;
  };

  function gradient(element, defs) {
    const id = `g${ids++}`;
    const kind = number(element, 'type', 0);
    let stops = element.children.filter((c) => c.name === 'item').map((c) => [number(c, 'offset', 0), get(c, 'color')]);
    if (!stops.length) {
      stops = [[0, get(element, 'startColor')], [0.5, get(element, 'centerColor')], [1, get(element, 'endColor')]].filter(([, color]) => color);
    }
    if (!stops.every(([, color]) => color && isColor(color))) throw unsupported('gradient colours');
    const body = stops.map(([at, { data }]) => html`<stop offset="${at}" stop-color="${css(data)}" stop-opacity="${opacity(data)}"/>`);
    const at = (name) => number(element, name, 0);
    if (kind === 0) {
      defs.push(html`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${at('startX')}" y1="${at('startY')}" x2="${at('endX')}" y2="${at('endY')}">${body}</linearGradient>`);
    } else if (kind === 1) {
      defs.push(html`<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${at('centerX')}" cy="${at('centerY')}" r="${at('gradientRadius')}">${body}</radialGradient>`);
    } else throw unsupported('sweep gradient');
    return { paint: `url(#${id})`, alpha: 1 };
  }

  async function paint(element, name, defs, depth = 0) {
    if (depth > 5) throw unsupported('nested colours');
    const value = get(element, name);
    if (!value) return { paint: 'none', alpha: 1 };
    if (isColor(value)) return { paint: css(value.data), alpha: opacity(value.data) };
    const file = value.string && (await zip.read(value.string));
    const root = file && readXml(file)[0];
    if (root?.name === 'gradient') return gradient(root, defs);
    const item = root?.name === 'selector' && root.children.at(-1); // the last colour applies in the normal state
    if (item) return paint(item, 'color', defs, depth + 1);
    throw unsupported(name);
  }

  async function shapes(parent, defs) {
    let out = [];
    const clips = [];
    for (const element of parent.children) {
      if (element.name === 'clip-path') {
        // Applies to everything after it in the same group.
        const id = `c${ids++}`;
        defs.push(html`<clipPath id="${id}"><path d="${text(element, 'pathData')}"/></clipPath>`);
        clips.push({ id, before: out });
        out = [];
      } else if (element.name === 'group') {
        const n = (name, fallback = 0) => number(element, name, fallback);
        const [px, py] = [n('pivotX'), n('pivotY')];
        const transform = `translate(${n('translateX') + px} ${n('translateY') + py}) rotate(${n('rotation')}) scale(${n('scaleX', 1)} ${n('scaleY', 1)}) translate(${-px} ${-py})`;
        out.push(html`<g transform="${transform}">${await shapes(element, defs)}</g>`);
      } else if (element.name === 'path') {
        const fill = await paint(element, 'fillColor', defs);
        const stroke = await paint(element, 'strokeColor', defs);
        const cap = ['butt', 'round', 'square'][number(element, 'strokeLineCap', 0)];
        const join = ['miter', 'round', 'bevel'][number(element, 'strokeLineJoin', 0)];
        out.push(html`<path d="${text(element, 'pathData')}" fill="${fill.paint}" fill-opacity="${fill.alpha * number(element, 'fillAlpha', 1)}" fill-rule="${number(element, 'fillType', 0) ? 'evenodd' : 'nonzero'}" stroke="${stroke.paint}" stroke-opacity="${stroke.alpha * number(element, 'strokeAlpha', 1)}" stroke-width="${number(element, 'strokeWidth', 0)}" stroke-linecap="${cap}" stroke-linejoin="${join}" stroke-miterlimit="${number(element, 'strokeMiterLimit', 4)}"/>`);
      }
    }
    for (const { id, before } of clips.reverse()) out = [...before, html`<g clip-path="url(#${id})">${out}</g>`];
    return out;
  }

  async function vector(element) {
    const tint = get(element, 'tint');
    if (tint && !isColor(tint)) throw unsupported('tint');
    const defs = [];
    let body = html`<g opacity="${number(element, 'alpha', 1)}">${await shapes(element, defs)}</g>`;
    if (tint) {
      const id = `t${ids++}`;
      defs.push(html`<filter id="${id}"><feFlood flood-color="${css(tint.data)}" flood-opacity="${opacity(tint.data)}"/><feComposite in2="SourceAlpha" operator="in"/></filter>`);
      body = html`<g filter="url(#${id})">${body}</g>`;
    }
    const box = `0 0 ${number(element, 'viewportWidth', SIZE)} ${number(element, 'viewportHeight', SIZE)}`;
    return html`<svg width="${SIZE}" height="${SIZE}" viewBox="${box}" preserveAspectRatio="none"><defs>${defs}</defs>${body}</svg>`;
  }

  const picture = (file) => {
    const type = file[0] === 0x89 ? 'png' : file[0] === 0xff ? 'jpeg' : 'webp';
    return html`<image width="${SIZE}" height="${SIZE}" href="data:image/${type};base64,${file.toString('base64')}"/>`;
  };

  /** Draws what `element` points to, or what is written inside it. */
  async function drawable(element, name = 'drawable', depth = 0) {
    if (depth > 5) throw unsupported('nested drawables');
    if (!element.attrs.has(A[name])) {
      if (element.children.length !== 1) throw unsupported(element.name);
      return shape(element.children[0], depth);
    }
    const single = get(element, name);
    if (isColor(single)) return html`<rect width="${SIZE}" height="${SIZE}" fill="${css(single.data)}" fill-opacity="${opacity(single.data)}"/>`;
    // Drawings come before images, and larger images before smaller ones.
    const paths = resolve(element.attrs.get(A[name]), lookup).filter((v) => v.string).sort((a, b) => b.density % 0xfffe - a.density % 0xfffe);
    const files = (await Promise.all(paths.map((v) => zip.read(v.string)))).filter(Boolean);
    const drawing = files.find((file) => !isBitmap(file));
    if (drawing) return shape(readXml(drawing)[0], depth + 1);
    if (files.length) return picture(files[0]);
    throw unsupported(name);
  }

  async function shape(element, depth) {
    if (element.name === 'vector') return vector(element);
    if (element.name === 'bitmap') return drawable(element, 'src', depth + 1);
    if (element.name === 'color') return drawable(element, 'color', depth + 1);
    if (element.name !== 'inset') throw unsupported(element.name);
    const side = (name) => {
      const which = element.attrs.has(A[name]) ? name : 'inset';
      const value = number(element, which, 0);
      return get(element, which)?.type === 0x06 ? value * SIZE : value;
    };
    const [left, top] = [side('insetLeft'), side('insetTop')];
    const scale = [(SIZE - left - side('insetRight')) / SIZE, (SIZE - top - side('insetBottom')) / SIZE];
    return html`<g transform="translate(${left} ${top}) scale(${scale[0]} ${scale[1]})">${await drawable(element, 'drawable', depth + 1)}</g>`;
  }

  const root = elements[0];
  if (root?.name !== 'adaptive-icon') throw unsupported(root?.name);
  const layers = [];
  for (const name of ['background', 'foreground']) {
    const layer = root.children.find((c) => c.name === name);
    if (!layer) throw unsupported(`an icon without a ${name}`);
    layers.push(await drawable(layer));
  }
  const svg = Buffer.from(String(html`<svg xmlns="http://www.w3.org/2000/svg" width="288" height="288" viewBox="18 18 72 72">${layers}</svg>`));
  if (svg.length > MAX_LENGTH) throw unsupported('an icon this large');
  return svg;
}
