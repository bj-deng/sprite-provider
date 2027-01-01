var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// node_modules/gifenc/dist/gifenc.js
var require_gifenc = __commonJS({
  "node_modules/gifenc/dist/gifenc.js"(exports) {
    var __defProp2 = Object.defineProperty;
    var __markAsModule = (target) => __defProp2(target, "__esModule", { value: true });
    var __export2 = (target, all) => {
      for (var name in all)
        __defProp2(target, name, { get: all[name], enumerable: true });
    };
    __markAsModule(exports);
    __export2(exports, {
      GIFEncoder: () => GIFEncoder2,
      applyPalette: () => applyPalette2,
      default: () => src_default,
      nearestColor: () => nearestColor,
      nearestColorIndex: () => nearestColorIndex,
      nearestColorIndexWithDistance: () => nearestColorIndexWithDistance,
      prequantize: () => prequantize,
      quantize: () => quantize2,
      snapColorsToPalette: () => snapColorsToPalette
    });
    var constants_default = {
      signature: "GIF",
      version: "89a",
      trailer: 59,
      extensionIntroducer: 33,
      applicationExtensionLabel: 255,
      graphicControlExtensionLabel: 249,
      imageSeparator: 44,
      signatureSize: 3,
      versionSize: 3,
      globalColorTableFlagMask: 128,
      colorResolutionMask: 112,
      sortFlagMask: 8,
      globalColorTableSizeMask: 7,
      applicationIdentifierSize: 8,
      applicationAuthCodeSize: 3,
      disposalMethodMask: 28,
      userInputFlagMask: 2,
      transparentColorFlagMask: 1,
      localColorTableFlagMask: 128,
      interlaceFlagMask: 64,
      idSortFlagMask: 32,
      localColorTableSizeMask: 7
    };
    function createStream(initialCapacity = 256) {
      let cursor = 0;
      let contents = new Uint8Array(initialCapacity);
      return {
        get buffer() {
          return contents.buffer;
        },
        reset() {
          cursor = 0;
        },
        bytesView() {
          return contents.subarray(0, cursor);
        },
        bytes() {
          return contents.slice(0, cursor);
        },
        writeByte(byte2) {
          expand(cursor + 1);
          contents[cursor] = byte2;
          cursor++;
        },
        writeBytes(data, offset = 0, byteLength = data.length) {
          expand(cursor + byteLength);
          for (let i = 0; i < byteLength; i++) {
            contents[cursor++] = data[i + offset];
          }
        },
        writeBytesView(data, offset = 0, byteLength = data.byteLength) {
          expand(cursor + byteLength);
          contents.set(data.subarray(offset, offset + byteLength), cursor);
          cursor += byteLength;
        }
      };
      function expand(newCapacity) {
        var prevCapacity = contents.length;
        if (prevCapacity >= newCapacity)
          return;
        var CAPACITY_DOUBLING_MAX = 1024 * 1024;
        newCapacity = Math.max(newCapacity, prevCapacity * (prevCapacity < CAPACITY_DOUBLING_MAX ? 2 : 1.125) >>> 0);
        if (prevCapacity != 0)
          newCapacity = Math.max(newCapacity, 256);
        const oldContents = contents;
        contents = new Uint8Array(newCapacity);
        if (cursor > 0)
          contents.set(oldContents.subarray(0, cursor), 0);
      }
    }
    var BITS = 12;
    var DEFAULT_HSIZE = 5003;
    var MASKS = [
      0,
      1,
      3,
      7,
      15,
      31,
      63,
      127,
      255,
      511,
      1023,
      2047,
      4095,
      8191,
      16383,
      32767,
      65535
    ];
    function lzwEncode(width, height, pixels, colorDepth, outStream = createStream(512), accum = new Uint8Array(256), htab = new Int32Array(DEFAULT_HSIZE), codetab = new Int32Array(DEFAULT_HSIZE)) {
      const hsize = htab.length;
      const initCodeSize = Math.max(2, colorDepth);
      accum.fill(0);
      codetab.fill(0);
      htab.fill(-1);
      let cur_accum = 0;
      let cur_bits = 0;
      const init_bits = initCodeSize + 1;
      const g_init_bits = init_bits;
      let clear_flg = false;
      let n_bits = g_init_bits;
      let maxcode = (1 << n_bits) - 1;
      const ClearCode = 1 << init_bits - 1;
      const EOFCode = ClearCode + 1;
      let free_ent = ClearCode + 2;
      let a_count = 0;
      let ent = pixels[0];
      let hshift = 0;
      for (let fcode = hsize; fcode < 65536; fcode *= 2) {
        ++hshift;
      }
      hshift = 8 - hshift;
      outStream.writeByte(initCodeSize);
      output(ClearCode);
      const length = pixels.length;
      for (let idx = 1; idx < length; idx++) {
        next_block: {
          const c = pixels[idx];
          const fcode = (c << BITS) + ent;
          let i = c << hshift ^ ent;
          if (htab[i] === fcode) {
            ent = codetab[i];
            break next_block;
          }
          const disp = i === 0 ? 1 : hsize - i;
          while (htab[i] >= 0) {
            i -= disp;
            if (i < 0)
              i += hsize;
            if (htab[i] === fcode) {
              ent = codetab[i];
              break next_block;
            }
          }
          output(ent);
          ent = c;
          if (free_ent < 1 << BITS) {
            codetab[i] = free_ent++;
            htab[i] = fcode;
          } else {
            htab.fill(-1);
            free_ent = ClearCode + 2;
            clear_flg = true;
            output(ClearCode);
          }
        }
      }
      output(ent);
      output(EOFCode);
      outStream.writeByte(0);
      return outStream.bytesView();
      function output(code) {
        cur_accum &= MASKS[cur_bits];
        if (cur_bits > 0)
          cur_accum |= code << cur_bits;
        else
          cur_accum = code;
        cur_bits += n_bits;
        while (cur_bits >= 8) {
          accum[a_count++] = cur_accum & 255;
          if (a_count >= 254) {
            outStream.writeByte(a_count);
            outStream.writeBytesView(accum, 0, a_count);
            a_count = 0;
          }
          cur_accum >>= 8;
          cur_bits -= 8;
        }
        if (free_ent > maxcode || clear_flg) {
          if (clear_flg) {
            n_bits = g_init_bits;
            maxcode = (1 << n_bits) - 1;
            clear_flg = false;
          } else {
            ++n_bits;
            maxcode = n_bits === BITS ? 1 << n_bits : (1 << n_bits) - 1;
          }
        }
        if (code == EOFCode) {
          while (cur_bits > 0) {
            accum[a_count++] = cur_accum & 255;
            if (a_count >= 254) {
              outStream.writeByte(a_count);
              outStream.writeBytesView(accum, 0, a_count);
              a_count = 0;
            }
            cur_accum >>= 8;
            cur_bits -= 8;
          }
          if (a_count > 0) {
            outStream.writeByte(a_count);
            outStream.writeBytesView(accum, 0, a_count);
            a_count = 0;
          }
        }
      }
    }
    var lzwEncode_default = lzwEncode;
    function rgb888_to_rgb565(r, g, b) {
      return r << 8 & 63488 | g << 2 & 992 | b >> 3;
    }
    function rgba8888_to_rgba4444(r, g, b, a) {
      return r >> 4 | g & 240 | (b & 240) << 4 | (a & 240) << 8;
    }
    function rgb888_to_rgb444(r, g, b) {
      return r >> 4 << 8 | g & 240 | b >> 4;
    }
    function clamp2(value, min, max) {
      return value < min ? min : value > max ? max : value;
    }
    function sqr(value) {
      return value * value;
    }
    function find_nn(bins, idx, hasAlpha) {
      var nn = 0;
      var err = 1e100;
      const bin1 = bins[idx];
      const n1 = bin1.cnt;
      const wa = bin1.ac;
      const wr = bin1.rc;
      const wg = bin1.gc;
      const wb = bin1.bc;
      for (var i = bin1.fw; i != 0; i = bins[i].fw) {
        const bin = bins[i];
        const n2 = bin.cnt;
        const nerr2 = n1 * n2 / (n1 + n2);
        if (nerr2 >= err)
          continue;
        var nerr = 0;
        if (hasAlpha) {
          nerr += nerr2 * sqr(bin.ac - wa);
          if (nerr >= err)
            continue;
        }
        nerr += nerr2 * sqr(bin.rc - wr);
        if (nerr >= err)
          continue;
        nerr += nerr2 * sqr(bin.gc - wg);
        if (nerr >= err)
          continue;
        nerr += nerr2 * sqr(bin.bc - wb);
        if (nerr >= err)
          continue;
        err = nerr;
        nn = i;
      }
      bin1.err = err;
      bin1.nn = nn;
    }
    function create_bin() {
      return {
        ac: 0,
        rc: 0,
        gc: 0,
        bc: 0,
        cnt: 0,
        nn: 0,
        fw: 0,
        bk: 0,
        tm: 0,
        mtm: 0,
        err: 0
      };
    }
    function create_bin_list(data, format) {
      const bincount = format === "rgb444" ? 4096 : 65536;
      const bins = new Array(bincount);
      const size = data.length;
      if (format === "rgba4444") {
        for (let i = 0; i < size; ++i) {
          const color = data[i];
          const a = color >> 24 & 255;
          const b = color >> 16 & 255;
          const g = color >> 8 & 255;
          const r = color & 255;
          const index = rgba8888_to_rgba4444(r, g, b, a);
          let bin = index in bins ? bins[index] : bins[index] = create_bin();
          bin.rc += r;
          bin.gc += g;
          bin.bc += b;
          bin.ac += a;
          bin.cnt++;
        }
      } else if (format === "rgb444") {
        for (let i = 0; i < size; ++i) {
          const color = data[i];
          const b = color >> 16 & 255;
          const g = color >> 8 & 255;
          const r = color & 255;
          const index = rgb888_to_rgb444(r, g, b);
          let bin = index in bins ? bins[index] : bins[index] = create_bin();
          bin.rc += r;
          bin.gc += g;
          bin.bc += b;
          bin.cnt++;
        }
      } else {
        for (let i = 0; i < size; ++i) {
          const color = data[i];
          const b = color >> 16 & 255;
          const g = color >> 8 & 255;
          const r = color & 255;
          const index = rgb888_to_rgb565(r, g, b);
          let bin = index in bins ? bins[index] : bins[index] = create_bin();
          bin.rc += r;
          bin.gc += g;
          bin.bc += b;
          bin.cnt++;
        }
      }
      return bins;
    }
    function quantize2(rgba, maxColors, opts = {}) {
      const {
        format = "rgb565",
        clearAlpha = true,
        clearAlphaColor = 0,
        clearAlphaThreshold = 0,
        oneBitAlpha = false
      } = opts;
      if (!rgba || !rgba.buffer) {
        throw new Error("quantize() expected RGBA Uint8Array data");
      }
      if (!(rgba instanceof Uint8Array) && !(rgba instanceof Uint8ClampedArray)) {
        throw new Error("quantize() expected RGBA Uint8Array data");
      }
      const data = new Uint32Array(rgba.buffer);
      let useSqrt = opts.useSqrt !== false;
      const hasAlpha = format === "rgba4444";
      const bins = create_bin_list(data, format);
      const bincount = bins.length;
      const bincountMinusOne = bincount - 1;
      const heap = new Uint32Array(bincount + 1);
      var maxbins = 0;
      for (var i = 0; i < bincount; ++i) {
        const bin = bins[i];
        if (bin != null) {
          var d = 1 / bin.cnt;
          if (hasAlpha)
            bin.ac *= d;
          bin.rc *= d;
          bin.gc *= d;
          bin.bc *= d;
          bins[maxbins++] = bin;
        }
      }
      if (sqr(maxColors) / maxbins < 0.022) {
        useSqrt = false;
      }
      var i = 0;
      for (; i < maxbins - 1; ++i) {
        bins[i].fw = i + 1;
        bins[i + 1].bk = i;
        if (useSqrt)
          bins[i].cnt = Math.sqrt(bins[i].cnt);
      }
      if (useSqrt)
        bins[i].cnt = Math.sqrt(bins[i].cnt);
      var h, l, l2;
      for (i = 0; i < maxbins; ++i) {
        find_nn(bins, i, false);
        var err = bins[i].err;
        for (l = ++heap[0]; l > 1; l = l2) {
          l2 = l >> 1;
          if (bins[h = heap[l2]].err <= err)
            break;
          heap[l] = h;
        }
        heap[l] = i;
      }
      var extbins = maxbins - maxColors;
      for (i = 0; i < extbins; ) {
        var tb;
        for (; ; ) {
          var b1 = heap[1];
          tb = bins[b1];
          if (tb.tm >= tb.mtm && bins[tb.nn].mtm <= tb.tm)
            break;
          if (tb.mtm == bincountMinusOne)
            b1 = heap[1] = heap[heap[0]--];
          else {
            find_nn(bins, b1, false);
            tb.tm = i;
          }
          var err = bins[b1].err;
          for (l = 1; (l2 = l + l) <= heap[0]; l = l2) {
            if (l2 < heap[0] && bins[heap[l2]].err > bins[heap[l2 + 1]].err)
              l2++;
            if (err <= bins[h = heap[l2]].err)
              break;
            heap[l] = h;
          }
          heap[l] = b1;
        }
        var nb = bins[tb.nn];
        var n1 = tb.cnt;
        var n2 = nb.cnt;
        var d = 1 / (n1 + n2);
        if (hasAlpha)
          tb.ac = d * (n1 * tb.ac + n2 * nb.ac);
        tb.rc = d * (n1 * tb.rc + n2 * nb.rc);
        tb.gc = d * (n1 * tb.gc + n2 * nb.gc);
        tb.bc = d * (n1 * tb.bc + n2 * nb.bc);
        tb.cnt += nb.cnt;
        tb.mtm = ++i;
        bins[nb.bk].fw = nb.fw;
        bins[nb.fw].bk = nb.bk;
        nb.mtm = bincountMinusOne;
      }
      let palette = [];
      var k = 0;
      for (i = 0; ; ++k) {
        let r = clamp2(Math.round(bins[i].rc), 0, 255);
        let g = clamp2(Math.round(bins[i].gc), 0, 255);
        let b = clamp2(Math.round(bins[i].bc), 0, 255);
        let a = 255;
        if (hasAlpha) {
          a = clamp2(Math.round(bins[i].ac), 0, 255);
          if (oneBitAlpha) {
            const threshold = typeof oneBitAlpha === "number" ? oneBitAlpha : 127;
            a = a <= threshold ? 0 : 255;
          }
          if (clearAlpha && a <= clearAlphaThreshold) {
            r = g = b = clearAlphaColor;
            a = 0;
          }
        }
        const color = hasAlpha ? [r, g, b, a] : [r, g, b];
        const exists = existsInPalette(palette, color);
        if (!exists)
          palette.push(color);
        if ((i = bins[i].fw) == 0)
          break;
      }
      return palette;
    }
    function existsInPalette(palette, color) {
      for (let i = 0; i < palette.length; i++) {
        const p = palette[i];
        let matchesRGB = p[0] === color[0] && p[1] === color[1] && p[2] === color[2];
        let matchesAlpha = p.length >= 4 && color.length >= 4 ? p[3] === color[3] : true;
        if (matchesRGB && matchesAlpha)
          return true;
      }
      return false;
    }
    function euclideanDistanceSquared(a, b) {
      var sum = 0;
      var n;
      for (n = 0; n < a.length; n++) {
        const dx = a[n] - b[n];
        sum += dx * dx;
      }
      return sum;
    }
    function roundStep(byte2, step) {
      return step > 1 ? Math.round(byte2 / step) * step : byte2;
    }
    function prequantize(rgba, { roundRGB = 5, roundAlpha = 10, oneBitAlpha = null } = {}) {
      const data = new Uint32Array(rgba.buffer);
      for (let i = 0; i < data.length; i++) {
        const color = data[i];
        let a = color >> 24 & 255;
        let b = color >> 16 & 255;
        let g = color >> 8 & 255;
        let r = color & 255;
        a = roundStep(a, roundAlpha);
        if (oneBitAlpha) {
          const threshold = typeof oneBitAlpha === "number" ? oneBitAlpha : 127;
          a = a <= threshold ? 0 : 255;
        }
        r = roundStep(r, roundRGB);
        g = roundStep(g, roundRGB);
        b = roundStep(b, roundRGB);
        data[i] = a << 24 | b << 16 | g << 8 | r << 0;
      }
    }
    function applyPalette2(rgba, palette, format = "rgb565") {
      if (!rgba || !rgba.buffer) {
        throw new Error("quantize() expected RGBA Uint8Array data");
      }
      if (!(rgba instanceof Uint8Array) && !(rgba instanceof Uint8ClampedArray)) {
        throw new Error("quantize() expected RGBA Uint8Array data");
      }
      if (palette.length > 256) {
        throw new Error("applyPalette() only works with 256 colors or less");
      }
      const data = new Uint32Array(rgba.buffer);
      const length = data.length;
      const bincount = format === "rgb444" ? 4096 : 65536;
      const index = new Uint8Array(length);
      const cache = new Array(bincount);
      const hasAlpha = format === "rgba4444";
      if (format === "rgba4444") {
        for (let i = 0; i < length; i++) {
          const color = data[i];
          const a = color >> 24 & 255;
          const b = color >> 16 & 255;
          const g = color >> 8 & 255;
          const r = color & 255;
          const key = rgba8888_to_rgba4444(r, g, b, a);
          const idx = key in cache ? cache[key] : cache[key] = nearestColorIndexRGBA(r, g, b, a, palette);
          index[i] = idx;
        }
      } else {
        const rgb888_to_key = format === "rgb444" ? rgb888_to_rgb444 : rgb888_to_rgb565;
        for (let i = 0; i < length; i++) {
          const color = data[i];
          const b = color >> 16 & 255;
          const g = color >> 8 & 255;
          const r = color & 255;
          const key = rgb888_to_key(r, g, b);
          const idx = key in cache ? cache[key] : cache[key] = nearestColorIndexRGB(r, g, b, palette);
          index[i] = idx;
        }
      }
      return index;
    }
    function nearestColorIndexRGBA(r, g, b, a, palette) {
      let k = 0;
      let mindist = 1e100;
      for (let i = 0; i < palette.length; i++) {
        const px2 = palette[i];
        const a2 = px2[3];
        let curdist = sqr2(a2 - a);
        if (curdist > mindist)
          continue;
        const r2 = px2[0];
        curdist += sqr2(r2 - r);
        if (curdist > mindist)
          continue;
        const g2 = px2[1];
        curdist += sqr2(g2 - g);
        if (curdist > mindist)
          continue;
        const b2 = px2[2];
        curdist += sqr2(b2 - b);
        if (curdist > mindist)
          continue;
        mindist = curdist;
        k = i;
      }
      return k;
    }
    function nearestColorIndexRGB(r, g, b, palette) {
      let k = 0;
      let mindist = 1e100;
      for (let i = 0; i < palette.length; i++) {
        const px2 = palette[i];
        const r2 = px2[0];
        let curdist = sqr2(r2 - r);
        if (curdist > mindist)
          continue;
        const g2 = px2[1];
        curdist += sqr2(g2 - g);
        if (curdist > mindist)
          continue;
        const b2 = px2[2];
        curdist += sqr2(b2 - b);
        if (curdist > mindist)
          continue;
        mindist = curdist;
        k = i;
      }
      return k;
    }
    function snapColorsToPalette(palette, knownColors, threshold = 5) {
      if (!palette.length || !knownColors.length)
        return;
      const paletteRGB = palette.map((p) => p.slice(0, 3));
      const thresholdSq = threshold * threshold;
      const dim = palette[0].length;
      for (let i = 0; i < knownColors.length; i++) {
        let color = knownColors[i];
        if (color.length < dim) {
          color = [color[0], color[1], color[2], 255];
        } else if (color.length > dim) {
          color = color.slice(0, 3);
        } else {
          color = color.slice();
        }
        const r = nearestColorIndexWithDistance(paletteRGB, color.slice(0, 3), euclideanDistanceSquared);
        const idx = r[0];
        const distanceSq = r[1];
        if (distanceSq > 0 && distanceSq <= thresholdSq) {
          palette[idx] = color;
        }
      }
    }
    function sqr2(a) {
      return a * a;
    }
    function nearestColorIndex(colors, pixel, distanceFn = euclideanDistanceSquared) {
      let minDist = Infinity;
      let minDistIndex = -1;
      for (let j = 0; j < colors.length; j++) {
        const paletteColor = colors[j];
        const dist = distanceFn(pixel, paletteColor);
        if (dist < minDist) {
          minDist = dist;
          minDistIndex = j;
        }
      }
      return minDistIndex;
    }
    function nearestColorIndexWithDistance(colors, pixel, distanceFn = euclideanDistanceSquared) {
      let minDist = Infinity;
      let minDistIndex = -1;
      for (let j = 0; j < colors.length; j++) {
        const paletteColor = colors[j];
        const dist = distanceFn(pixel, paletteColor);
        if (dist < minDist) {
          minDist = dist;
          minDistIndex = j;
        }
      }
      return [minDistIndex, minDist];
    }
    function nearestColor(colors, pixel, distanceFn = euclideanDistanceSquared) {
      return colors[nearestColorIndex(colors, pixel, distanceFn)];
    }
    function GIFEncoder2(opt = {}) {
      const { initialCapacity = 4096, auto = true } = opt;
      const stream = createStream(initialCapacity);
      const HSIZE = 5003;
      const accum = new Uint8Array(256);
      const htab = new Int32Array(HSIZE);
      const codetab = new Int32Array(HSIZE);
      let hasInit = false;
      return {
        reset() {
          stream.reset();
          hasInit = false;
        },
        finish() {
          stream.writeByte(constants_default.trailer);
        },
        bytes() {
          return stream.bytes();
        },
        bytesView() {
          return stream.bytesView();
        },
        get buffer() {
          return stream.buffer;
        },
        get stream() {
          return stream;
        },
        writeHeader,
        writeFrame(index, width, height, opts = {}) {
          const {
            transparent = false,
            transparentIndex = 0,
            delay = 0,
            palette = null,
            repeat = 0,
            colorDepth = 8,
            dispose = -1
          } = opts;
          let first = false;
          if (auto) {
            if (!hasInit) {
              first = true;
              writeHeader();
              hasInit = true;
            }
          } else {
            first = Boolean(opts.first);
          }
          width = Math.max(0, Math.floor(width));
          height = Math.max(0, Math.floor(height));
          if (first) {
            if (!palette) {
              throw new Error("First frame must include a { palette } option");
            }
            encodeLogicalScreenDescriptor(stream, width, height, palette, colorDepth);
            encodeColorTable(stream, palette);
            if (repeat >= 0) {
              encodeNetscapeExt(stream, repeat);
            }
          }
          const delayTime = Math.round(delay / 10);
          encodeGraphicControlExt(stream, dispose, delayTime, transparent, transparentIndex);
          const useLocalColorTable = Boolean(palette) && !first;
          encodeImageDescriptor(stream, width, height, useLocalColorTable ? palette : null);
          if (useLocalColorTable)
            encodeColorTable(stream, palette);
          encodePixels(stream, index, width, height, colorDepth, accum, htab, codetab);
        }
      };
      function writeHeader() {
        writeUTFBytes(stream, "GIF89a");
      }
    }
    function encodeGraphicControlExt(stream, dispose, delay, transparent, transparentIndex) {
      stream.writeByte(33);
      stream.writeByte(249);
      stream.writeByte(4);
      if (transparentIndex < 0) {
        transparentIndex = 0;
        transparent = false;
      }
      var transp, disp;
      if (!transparent) {
        transp = 0;
        disp = 0;
      } else {
        transp = 1;
        disp = 2;
      }
      if (dispose >= 0) {
        disp = dispose & 7;
      }
      disp <<= 2;
      const userInput = 0;
      stream.writeByte(0 | disp | userInput | transp);
      writeUInt16(stream, delay);
      stream.writeByte(transparentIndex || 0);
      stream.writeByte(0);
    }
    function encodeLogicalScreenDescriptor(stream, width, height, palette, colorDepth = 8) {
      const globalColorTableFlag = 1;
      const sortFlag = 0;
      const globalColorTableSize = colorTableSize(palette.length) - 1;
      const fields = globalColorTableFlag << 7 | colorDepth - 1 << 4 | sortFlag << 3 | globalColorTableSize;
      const backgroundColorIndex = 0;
      const pixelAspectRatio = 0;
      writeUInt16(stream, width);
      writeUInt16(stream, height);
      stream.writeBytes([fields, backgroundColorIndex, pixelAspectRatio]);
    }
    function encodeNetscapeExt(stream, repeat) {
      stream.writeByte(33);
      stream.writeByte(255);
      stream.writeByte(11);
      writeUTFBytes(stream, "NETSCAPE2.0");
      stream.writeByte(3);
      stream.writeByte(1);
      writeUInt16(stream, repeat);
      stream.writeByte(0);
    }
    function encodeColorTable(stream, palette) {
      const colorTableLength = 1 << colorTableSize(palette.length);
      for (let i = 0; i < colorTableLength; i++) {
        let color = [0, 0, 0];
        if (i < palette.length) {
          color = palette[i];
        }
        stream.writeByte(color[0]);
        stream.writeByte(color[1]);
        stream.writeByte(color[2]);
      }
    }
    function encodeImageDescriptor(stream, width, height, localPalette) {
      stream.writeByte(44);
      writeUInt16(stream, 0);
      writeUInt16(stream, 0);
      writeUInt16(stream, width);
      writeUInt16(stream, height);
      if (localPalette) {
        const interlace = 0;
        const sorted = 0;
        const palSize = colorTableSize(localPalette.length) - 1;
        stream.writeByte(128 | interlace | sorted | 0 | palSize);
      } else {
        stream.writeByte(0);
      }
    }
    function encodePixels(stream, index, width, height, colorDepth = 8, accum, htab, codetab) {
      lzwEncode_default(width, height, index, colorDepth, stream, accum, htab, codetab);
    }
    function writeUInt16(stream, short) {
      stream.writeByte(short & 255);
      stream.writeByte(short >> 8 & 255);
    }
    function writeUTFBytes(stream, text2) {
      for (var i = 0; i < text2.length; i++) {
        stream.writeByte(text2.charCodeAt(i));
      }
    }
    function colorTableSize(length) {
      return Math.max(Math.ceil(Math.log2(length)), 1);
    }
    var src_default = GIFEncoder2;
  }
});

// src/core/providers/doubao.ts
import path3 from "node:path";

// src/core/errors.ts
var RETRYABLE = /* @__PURE__ */ new Set([
  "rate-limit",
  "server",
  "network",
  "timeout"
]);
var ProviderError = class extends Error {
  provider;
  code;
  status;
  retryable;
  detail;
  constructor(init) {
    super(init.message, init.cause === void 0 ? void 0 : { cause: init.cause });
    this.name = "ProviderError";
    this.provider = init.provider;
    this.code = init.code;
    this.status = init.status;
    this.retryable = init.retryable ?? RETRYABLE.has(init.code);
    this.detail = init.detail;
  }
  toJSON() {
    return {
      error: "ProviderError",
      provider: this.provider,
      code: this.code,
      message: this.message,
      status: this.status,
      retryable: this.retryable,
      detail: this.detail
    };
  }
};
function codeForStatus(status) {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate-limit";
  if (status >= 500) return "server";
  return "bad-request";
}
function vendorMessage(bodyText) {
  const text2 = bodyText.trim();
  if (!text2) return "(empty body)";
  try {
    const parsed = JSON.parse(text2);
    if (parsed && typeof parsed === "object") {
      const obj = parsed;
      const candidates2 = [
        obj["error"]?.["message"],
        obj["message"],
        obj["output"]?.["message"],
        obj["code"]
      ];
      for (const candidate of candidates2) {
        if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
      }
    }
  } catch {
  }
  return text2.length > 500 ? `${text2.slice(0, 500)}\u2026` : text2;
}
function httpError(provider, status, bodyText) {
  const code = codeForStatus(status);
  let detail = bodyText;
  try {
    detail = JSON.parse(bodyText);
  } catch {
  }
  return new ProviderError({
    provider,
    code,
    status,
    message: `${provider}: HTTP ${status} \u2014 ${vendorMessage(bodyText)}`,
    detail
  });
}

// src/core/userenv.ts
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
var USER_ENV_KEY = "HKCU\\Environment";
var TTL_MS = 1e3;
var seen = /* @__PURE__ */ new Map();
function regExe() {
  const root = process.env["SystemRoot"] ?? process.env["windir"] ?? "C:\\Windows";
  const full = path.join(root, "System32", "reg.exe");
  return existsSync(full) ? full : "reg";
}
function readUserRegistry(name) {
  if (process.platform !== "win32") return { value: "" };
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return { value: "" };
  try {
    const out = execFileSync(regExe(), ["query", USER_ENV_KEY, "/v", name], {
      encoding: "utf8",
      timeout: 3e3,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"]
    });
    const line = out.split(/\r?\n/).find((one) => /REG_(SZ|EXPAND_SZ)\b/i.test(one));
    if (!line) return { value: "" };
    const at2 = line.search(/REG_(SZ|EXPAND_SZ)\b/i);
    return {
      value: line.slice(at2).replace(/^REG_(SZ|EXPAND_SZ)\s+/i, "").replace(/\s+$/, "")
    };
  } catch (err) {
    const one = err;
    return { value: "", error: one.code ?? one.message ?? String(err) };
  }
}
function lookup(name, options = {}) {
  const env = options.env ?? process.env;
  const snapshot = (env[name] ?? "").trim();
  if (snapshot) return { value: snapshot, from: "process" };
  if (options.readUser) {
    const value = options.readUser(name).trim();
    return value ? { value, from: "user" } : { value: "", from: "none" };
  }
  const at2 = options.now ?? Date.now();
  const cached = seen.get(name);
  if (cached && at2 - cached.at < TTL_MS) {
    if (cached.value) return { value: cached.value, from: "user" };
    return cached.error ? { value: "", from: "none", error: cached.error } : { value: "", from: "none" };
  }
  const read = readUserRegistry(name);
  seen.set(name, { value: read.value, error: read.error, at: at2 });
  if (read.value) return { value: read.value, from: "user" };
  return read.error ? { value: "", from: "none", error: read.error } : { value: "", from: "none" };
}
function valueOf(name) {
  return lookup(name).value;
}

// src/core/config.ts
var QWEN_DEFAULT_BASE_URL = "https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1";
var QWEN_DEFAULT_MODEL = "qwen-image-3.5";
function pick(value, envValue, fallback) {
  const clean = (v) => {
    const t = v?.trim();
    return t ? t : void 0;
  };
  const fromOptions = clean(value);
  if (fromOptions) return [fromOptions, "options"];
  const fromEnv = clean(envValue);
  if (fromEnv) return [fromEnv, "env"];
  return [clean(fallback), "default"];
}
function keyFromEnv(env, name) {
  const snapshot = (env[name] ?? "").trim();
  if (snapshot) return snapshot;
  if (env !== process.env) return void 0;
  return valueOf(name) || void 0;
}
function loadQwenConfig(overrides = {}) {
  const env = overrides.env ?? process.env;
  const apiKeyEnv = overrides.apiKeyEnv ?? "DASHSCOPE_API_KEY";
  const baseUrlEnv = overrides.baseUrlEnv ?? "QWEN_IMAGE_BASE_URL";
  const modelEnv = overrides.modelEnv ?? "QWEN_IMAGE_MODEL";
  const [apiKey, keyFrom] = pick(overrides.apiKey, keyFromEnv(env, apiKeyEnv), void 0);
  const [baseUrl, urlFrom] = pick(
    overrides.baseUrl,
    env[baseUrlEnv],
    QWEN_DEFAULT_BASE_URL
  );
  const [model, modelFrom] = pick(overrides.model, env[modelEnv], QWEN_DEFAULT_MODEL);
  if (!apiKey) {
    throw new ProviderError({
      provider: "qwen",
      code: "missing-credential",
      message: `qwen: no API key. Set ${apiKeyEnv} in the environment, or pass apiKey in the provider options (a host's config panel does the same). Never hard-code it.`
    });
  }
  if (!baseUrl) {
    throw new ProviderError({
      provider: "qwen",
      code: "bad-request",
      message: `qwen: baseUrl is empty; set ${baseUrlEnv} or pass baseUrl.`
    });
  }
  if (!model) {
    throw new ProviderError({
      provider: "qwen",
      code: "bad-request",
      message: `qwen: model is empty; set ${modelEnv} or pass model.`
    });
  }
  return {
    apiKey,
    baseUrl: baseUrl.replace(/\/+$/, "").replace(/\/images\/generations$/, ""),
    model,
    timeoutMs: overrides.timeoutMs,
    retries: overrides.retries,
    source: {
      // `pick` can only say "default" when it was given a fallback; a key never has one.
      apiKey: keyFrom === "default" ? "missing" : keyFrom,
      baseUrl: urlFrom,
      model: modelFrom
    }
  };
}
var OPENAI_COMPAT_DEFAULT_BASE_URL = "https://api.openai.com/v1";
var COMPAT_TRANSPARENCY = /* @__PURE__ */ new Set(["native", "chroma", "unsupported"]);
var COMPAT_EDIT_MODES = /* @__PURE__ */ new Set(["inline", "multipart"]);
function truthy(value) {
  return /^(1|true|yes|on)$/i.test((value ?? "").trim());
}
function choice(value, allowed, variable, provider, fallback) {
  const text2 = (value ?? "").trim().toLowerCase();
  if (!text2) return fallback;
  if (!allowed.has(text2)) {
    throw new ProviderError({
      provider,
      code: "bad-request",
      message: `${provider}: ${variable}=${value} is not one of ${[...allowed].join(" / ")}`
    });
  }
  return text2;
}
function loadOpenAICompatibleConfig(overrides = {}) {
  const provider = "openai-compatible";
  const env = overrides.env ?? process.env;
  const apiKeyEnv = overrides.apiKeyEnv ?? "OPENAI_COMPAT_API_KEY";
  const baseUrlEnv = overrides.baseUrlEnv ?? "OPENAI_COMPAT_BASE_URL";
  const modelEnv = overrides.modelEnv ?? "OPENAI_COMPAT_MODEL";
  const [apiKey, keyFrom] = pick(overrides.apiKey, keyFromEnv(env, apiKeyEnv), void 0);
  const [baseUrl, urlFrom] = pick(overrides.baseUrl, env[baseUrlEnv], OPENAI_COMPAT_DEFAULT_BASE_URL);
  const [model, modelFrom] = pick(overrides.model, env[modelEnv], void 0);
  const allowNoKey = overrides.allowNoKey ?? truthy(env["OPENAI_COMPAT_ALLOW_NO_KEY"]);
  if (!apiKey && !allowNoKey) {
    throw new ProviderError({
      provider,
      code: "missing-credential",
      message: `${provider}: no API key. Set ${apiKeyEnv} in the environment, or pass apiKey in the provider options. For an endpoint that needs no key (a local server), set OPENAI_COMPAT_ALLOW_NO_KEY=1 or pass allowNoKey: true \u2014 never hard-code a key.`
    });
  }
  if (!baseUrl) {
    throw new ProviderError({
      provider,
      code: "bad-request",
      message: `${provider}: baseUrl is empty; set ${baseUrlEnv} or pass baseUrl.`
    });
  }
  return {
    ...apiKey === void 0 ? {} : { apiKey },
    baseUrl: baseUrl.replace(/\/+$/, "").replace(/\/images\/(generations|edits)$/, ""),
    ...model === void 0 ? {} : { model },
    transparent: choice(
      overrides.transparent ?? env["OPENAI_COMPAT_TRANSPARENT"],
      COMPAT_TRANSPARENCY,
      "OPENAI_COMPAT_TRANSPARENT",
      provider,
      "native"
    ),
    editMode: choice(
      overrides.editMode ?? env["OPENAI_COMPAT_EDIT_MODE"],
      COMPAT_EDIT_MODES,
      "OPENAI_COMPAT_EDIT_MODE",
      provider,
      "inline"
    ),
    sendSeed: overrides.sendSeed ?? truthy(env["OPENAI_COMPAT_SEND_SEED"]),
    ...overrides.outputFormat ?? env["OPENAI_COMPAT_OUTPUT_FORMAT"] ? { outputFormat: (overrides.outputFormat ?? env["OPENAI_COMPAT_OUTPUT_FORMAT"])?.trim() } : {},
    timeoutMs: overrides.timeoutMs,
    retries: overrides.retries,
    source: {
      apiKey: apiKey ? keyFrom === "default" ? "options" : keyFrom : "anonymous",
      baseUrl: urlFrom,
      model: model === void 0 ? "none" : modelFrom === "default" ? "none" : modelFrom
    }
  };
}
function openAICompatibleCapabilities(overrides = {}) {
  const env = overrides.env ?? process.env;
  const transparent = (overrides.transparent ?? env["OPENAI_COMPAT_TRANSPARENT"] ?? "").trim().toLowerCase();
  const editMode = (overrides.editMode ?? env["OPENAI_COMPAT_EDIT_MODE"] ?? "").trim().toLowerCase();
  return {
    transparent: COMPAT_TRANSPARENCY.has(transparent) ? transparent : "native",
    editMode: COMPAT_EDIT_MODES.has(editMode) ? editMode : "inline",
    sendSeed: overrides.sendSeed ?? truthy(env["OPENAI_COMPAT_SEND_SEED"])
  };
}
var DOUBAO_DEFAULT_BASE_URL = "https://ark.cn-beijing.volces.com/api/v3";
var DOUBAO_DEFAULT_MODEL = "doubao-seedream-5-5-261028";
function loadDoubaoConfig(overrides = {}) {
  const env = overrides.env ?? process.env;
  const apiKeyEnv = overrides.apiKeyEnv ?? "ARK_API_KEY";
  const baseUrlEnv = overrides.baseUrlEnv ?? "DOUBAO_IMAGE_BASE_URL";
  const modelEnv = overrides.modelEnv ?? "DOUBAO_IMAGE_MODEL";
  const [apiKey, keyFrom] = pick(overrides.apiKey, keyFromEnv(env, apiKeyEnv), void 0);
  const [baseUrl, urlFrom] = pick(overrides.baseUrl, env[baseUrlEnv], DOUBAO_DEFAULT_BASE_URL);
  const [model, modelFrom] = pick(overrides.model, env[modelEnv], DOUBAO_DEFAULT_MODEL);
  if (!baseUrl) {
    throw new ProviderError({
      provider: "doubao",
      code: "bad-request",
      message: `doubao: baseUrl is empty; set ${baseUrlEnv} or pass baseUrl.`
    });
  }
  if (!apiKey) {
    throw new ProviderError({
      provider: "doubao",
      code: "missing-credential",
      message: `doubao: no API key. Set ${apiKeyEnv} in the environment, or pass apiKey in the provider options (a host's config panel does the same). The key, the model and ${baseUrlEnv} must belong to the same region. Never hard-code it.`
    });
  }
  if (!model) {
    throw new ProviderError({
      provider: "doubao",
      code: "bad-request",
      message: `doubao: model is empty; set ${modelEnv} or pass model.`
    });
  }
  return {
    apiKey,
    baseUrl: baseUrl.replace(/\/+$/, "").replace(/\/images\/generations$/, ""),
    model,
    timeoutMs: overrides.timeoutMs,
    retries: overrides.retries,
    source: {
      apiKey: keyFrom === "default" ? "missing" : keyFrom,
      baseUrl: urlFrom,
      model: modelFrom
    }
  };
}

// src/core/http.ts
var DEFAULT_TIMEOUT_MS = 18e4;
var DEFAULT_RETRIES = 3;
var RETRY_DELAYS_MS = [1e3, 4e3, 12e3];
function sleep(ms) {
  return new Promise((resolve2) => setTimeout(resolve2, ms));
}
function timedOut(err) {
  return err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError");
}
async function requestOnce(url, makeInit, opts, timeoutMs) {
  let res;
  try {
    res = await fetch(url, { ...makeInit(), signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (timedOut(err)) {
      throw new ProviderError({
        provider: opts.provider,
        code: "timeout",
        message: `${opts.provider}: no answer within ${timeoutMs}ms from ${url}`,
        cause: err
      });
    }
    throw new ProviderError({
      provider: opts.provider,
      code: "network",
      message: `${opts.provider}: request to ${url} failed \u2014 ${err.message}`,
      cause: err
    });
  }
  const text2 = await res.text();
  if (!res.ok) throw httpError(opts.provider, res.status, text2);
  try {
    return JSON.parse(text2);
  } catch (err) {
    throw new ProviderError({
      provider: opts.provider,
      code: "bad-response",
      message: `${opts.provider}: answer was not JSON \u2014 ${vendorMessage(text2)}`,
      status: res.status,
      detail: text2.slice(0, 500),
      cause: err
    });
  }
}
async function postWithRetry(url, makeInit, opts) {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = opts.retries ?? DEFAULT_RETRIES;
  let last;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0) await sleep(RETRY_DELAYS_MS[attempt - 1] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1] ?? 12e3);
    try {
      return await requestOnce(url, makeInit, opts, timeoutMs);
    } catch (err) {
      if (!(err instanceof ProviderError)) throw err;
      last = err;
      if (!err.retryable || attempt === retries) throw err;
    }
  }
  throw last ?? new ProviderError({
    provider: opts.provider,
    code: "network",
    message: `${opts.provider}: request failed`
  });
}
async function postJson(url, body, opts) {
  return postWithRetry(
    url,
    () => ({
      method: "POST",
      headers: { "content-type": "application/json", ...opts.headers },
      body: JSON.stringify(body)
    }),
    opts
  );
}
async function postForm(url, form, opts) {
  const headers = { ...opts.headers };
  delete headers["content-type"];
  delete headers["Content-Type"];
  return postWithRetry(url, () => ({ method: "POST", headers, body: form }), opts);
}
async function fetchBytes(url, opts) {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (timedOut(err)) {
      throw new ProviderError({
        provider: opts.provider,
        code: "timeout",
        message: `${opts.provider}: downloading the result timed out after ${timeoutMs}ms`,
        cause: err
      });
    }
    throw new ProviderError({
      provider: opts.provider,
      code: "network",
      message: `${opts.provider}: downloading the result failed \u2014 ${err.message}`,
      cause: err
    });
  }
  if (!res.ok) {
    throw httpError(opts.provider, res.status, await res.text());
  }
  return Buffer.from(await res.arrayBuffer());
}

// src/core/openai-shaped.ts
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path2 from "node:path";
var MIMES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp"
};
function mimeFor(filename) {
  return MIMES[path2.extname(filename).toLowerCase()] ?? "image/png";
}
function sniffExt(bytes) {
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(png)) return ".png";
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216) return ".jpg";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
    return ".webp";
  }
  return ".png";
}
async function readReferenceFile(ref, provider) {
  const abs = path2.resolve(ref);
  try {
    const bytes = await readFile(abs);
    return { bytes, mime: mimeFor(abs), filename: path2.basename(abs) };
  } catch (err) {
    throw new ProviderError({
      provider,
      code: "bad-request",
      message: `${provider}: cannot read referenceImage ${abs} \u2014 ${err.message}`,
      cause: err
    });
  }
}
async function toImageInput(ref, provider) {
  if (ref.startsWith("data:") || /^https?:\/\//i.test(ref)) return ref;
  const file = await readReferenceFile(ref, provider);
  return `data:${file.mime};base64,${file.bytes.toString("base64")}`;
}
function collectItems(res) {
  const items = [];
  for (const item of res.data ?? []) if (item.b64_json || item.url) items.push(item);
  for (const item of res.output?.results ?? []) if (item.b64_json || item.url) items.push(item);
  return items;
}
function whyEmpty(res) {
  return res.message ?? res.output?.message ?? res.code ?? "no data[] and no output.results[]";
}
async function saveItems(provider, items, outDir, opts = {}) {
  const dir = path2.resolve(outDir);
  await mkdir(dir, { recursive: true });
  const stem = opts.stem ?? `${provider}-${Date.now().toString(36)}`;
  const files = [];
  for (const [index, item] of items.entries()) {
    let bytes;
    if (item.b64_json) {
      bytes = Buffer.from(item.b64_json, "base64");
    } else if (item.url) {
      bytes = await fetchBytes(item.url, { provider, timeoutMs: opts.timeoutMs });
    } else {
      continue;
    }
    const file = path2.join(dir, `${stem}-${index + 1}${sniffExt(bytes)}`);
    await writeFile(file, bytes);
    files.push(file);
  }
  return files;
}
var TRANSPARENT_SENTENCE = "The subject sits on a fully transparent background: every pixel outside the subject has alpha 0, and there is no backdrop, no ground shadow and no frame.";
function namesTransparency(prompt) {
  return /transparen|alpha|no background|without background|no backdrop|透明|无背景|没有背景|去背景|抠图/i.test(
    prompt
  );
}

// src/core/providers/doubao.ts
var DOUBAO_NAME = "doubao";
var SIZE_TIERS = /* @__PURE__ */ new Set(["1K", "1.5K", "2K"]);
var SIZE_MIN_AREA = 921600;
var SIZE_MAX_AREA = 8294400;
var SIZE_MAX_EDGE = 2880;
var SIZE_MAX_ASPECT = 16;
var DEFAULT_SIZE = "1024x1024";
var SIZE_PATTERN = /^([0-9]+)\s*[x*]\s*([0-9]+)$/i;
function checkDoubaoSize(size) {
  const text2 = size.trim();
  if (SIZE_TIERS.has(text2.toUpperCase())) return text2.toUpperCase();
  const matched = SIZE_PATTERN.exec(text2);
  if (matched === null) {
    throw new ProviderError({
      provider: DOUBAO_NAME,
      code: "bad-request",
      message: `doubao: size ${JSON.stringify(size)} is neither WIDTHxHEIGHT in pixels nor one of ${[...SIZE_TIERS].join(", ")}`
    });
  }
  const width = Number(matched[1]);
  const height = Number(matched[2]);
  const area = width * height;
  if (area < SIZE_MIN_AREA) {
    throw new ProviderError({
      provider: DOUBAO_NAME,
      code: "bad-request",
      message: `doubao: size ${JSON.stringify(size)} is below Seedream's 921,600-pixel floor (1280x720)`
    });
  }
  if (area > SIZE_MAX_AREA || width > SIZE_MAX_EDGE || height > SIZE_MAX_EDGE) {
    throw new ProviderError({
      provider: DOUBAO_NAME,
      code: "bad-request",
      message: `doubao: size ${JSON.stringify(size)} is over Seedream's 8,294,400-pixel ceiling (2880x2880)`
    });
  }
  if (Math.max(width, height) > SIZE_MAX_ASPECT * Math.min(width, height)) {
    throw new ProviderError({
      provider: DOUBAO_NAME,
      code: "bad-request",
      message: `doubao: size ${JSON.stringify(size)} is wider than 16:1; Seedream takes a long side at most 16 times the short one`
    });
  }
  return `${width}x${height}`;
}
function buildBody(req, model, transparent, warnings) {
  const body = { ...req.extra ?? {} };
  body["model"] = model;
  let prompt = req.prompt;
  if (transparent && !namesTransparency(prompt)) {
    prompt = `${prompt.trimEnd()} ${TRANSPARENT_SENTENCE}`;
    warnings.push(
      "doubao: added the transparent-background sentence (background alone does not remove one)"
    );
  }
  body["prompt"] = prompt;
  body["n"] = 1;
  body["size"] = checkDoubaoSize(req.size ?? DEFAULT_SIZE);
  body["watermark"] = false;
  if (transparent) {
    body["background"] = "transparent";
    body["output_format"] = "png";
  }
  if (req.seed !== void 0) {
    warnings.push("doubao: seed not sent \u2014 this endpoint documents no seed field");
  }
  if (req.negativePrompt) {
    warnings.push(
      "doubao: negativePrompt not sent \u2014 this endpoint documents no negative prompt; say what to avoid in the prompt"
    );
  }
  return body;
}
var DoubaoProvider = class {
  name = DOUBAO_NAME;
  capabilities = {
    transparent: "native",
    imageToImage: true,
    seed: false,
    // One picture per request: `n` is pinned to 1, so a caller asking for more is told, not served.
    batch: false
  };
  options;
  constructor(options = {}) {
    this.options = options;
  }
  async generate(req) {
    const warnings = [];
    const config = loadDoubaoConfig({
      ...this.options,
      ...req.model === void 0 ? {} : { model: req.model }
    });
    if (req.n !== void 0 && req.n > 1) {
      warnings.push(`doubao: asked for ${req.n} images, this endpoint draws one per request \u2014 one was requested`);
    }
    const body = buildBody(req, config.model, req.transparent === true, warnings);
    if (req.referenceImage) body["image"] = await toImageInput(req.referenceImage, this.name);
    const answer = await postJson(
      `${config.baseUrl}/images/generations`,
      body,
      {
        provider: this.name,
        headers: { authorization: `Bearer ${config.apiKey}` },
        timeoutMs: config.timeoutMs,
        retries: config.retries
      }
    );
    const items = collectItems(answer);
    if (items.length === 0) {
      throw new ProviderError({
        provider: this.name,
        code: "bad-response",
        message: `doubao: the answer carried no image \u2014 ${whyEmpty(answer)}`,
        detail: answer
      });
    }
    const outDir = path3.resolve(req.outputDir ?? path3.join(process.cwd(), "output"));
    const files = await saveItems(this.name, items, outDir, { timeoutMs: config.timeoutMs });
    if (files.length === 0) {
      throw new ProviderError({
        provider: this.name,
        code: "bad-response",
        message: "doubao: every returned item was empty, nothing was written"
      });
    }
    return {
      files,
      provider: this.name,
      model: config.model,
      transparent: req.transparent === true,
      ...warnings.length > 0 ? { warnings } : {}
    };
  }
};

// src/core/providers/openai-compatible.ts
import path4 from "node:path";
import { readFile as readFile2 } from "node:fs/promises";

// src/core/png.ts
import { deflateSync, inflateSync } from "node:zlib";
var PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
var ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2]
];
function byte(bytes, at2) {
  return bytes[at2] ?? 0;
}
function u16(bytes, at2) {
  return byte(bytes, at2) << 8 | byte(bytes, at2 + 1);
}
function u32(bytes, at2) {
  return (byte(bytes, at2) << 24 | byte(bytes, at2 + 1) << 16 | byte(bytes, at2 + 2) << 8 | byte(bytes, at2 + 3)) >>> 0;
}
function tag(bytes, at2) {
  return String.fromCharCode(byte(bytes, at2), byte(bytes, at2 + 1), byte(bytes, at2 + 2), byte(bytes, at2 + 3));
}
function sniff(bytes) {
  if (bytes.length >= 8 && PNG_SIGNATURE.every((one, index) => byte(bytes, index) === one)) return "png";
  if (bytes.length >= 3 && byte(bytes, 0) === 255 && byte(bytes, 1) === 216 && byte(bytes, 2) === 255) return "jpeg";
  if (bytes.length >= 12 && tag(bytes, 0) === "RIFF" && tag(bytes, 8) === "WEBP") return "webp";
  if (bytes.length >= 6 && tag(bytes, 0) === "GIF8") return "gif";
  return "unknown";
}
function channelsOf(colorType) {
  switch (colorType) {
    case 0:
      return 1;
    // grey
    case 2:
      return 3;
    // RGB
    case 3:
      return 1;
    // palette index
    case 4:
      return 2;
    // grey + alpha
    case 6:
      return 4;
    // RGBA
    default:
      throw new Error(`png: unsupported colour type ${colorType}`);
  }
}
function readHeader(bytes) {
  let at2 = 8;
  while (at2 + 8 <= bytes.length) {
    const length = u32(bytes, at2);
    const type = tag(bytes, at2 + 4);
    if (type === "IHDR") {
      return {
        width: u32(bytes, at2 + 8),
        height: u32(bytes, at2 + 12),
        depth: byte(bytes, at2 + 16),
        colorType: byte(bytes, at2 + 17),
        interlace: byte(bytes, at2 + 20)
      };
    }
    at2 += 12 + length;
  }
  throw new Error("png: no IHDR chunk");
}
function jpegSize(bytes) {
  let at2 = 2;
  while (at2 + 4 <= bytes.length) {
    if (byte(bytes, at2) !== 255) {
      at2 += 1;
      continue;
    }
    const marker = byte(bytes, at2 + 1);
    if (marker === 216 || marker === 1 || marker >= 208 && marker <= 215) {
      at2 += 2;
      continue;
    }
    if (marker >= 192 && marker <= 207 && marker !== 196 && marker !== 200 && marker !== 204) {
      return { height: u16(bytes, at2 + 5), width: u16(bytes, at2 + 7) };
    }
    at2 += 2 + u16(bytes, at2 + 2);
  }
  return { width: 0, height: 0 };
}
function readMeta(bytes) {
  const format = sniff(bytes);
  if (format === "png") {
    const header = readHeader(bytes);
    let alpha = header.colorType === 4 || header.colorType === 6;
    if (!alpha && header.colorType === 3) {
      let at2 = 8;
      while (at2 + 8 <= bytes.length) {
        const length = u32(bytes, at2);
        if (tag(bytes, at2 + 4) === "tRNS") {
          alpha = length > 0;
          break;
        }
        at2 += 12 + length;
      }
    }
    return { format, width: header.width, height: header.height, hasAlpha: alpha };
  }
  if (format === "jpeg") {
    const size = jpegSize(bytes);
    return { format, width: size.width, height: size.height, hasAlpha: false };
  }
  return { format, width: 0, height: 0, hasAlpha: false };
}
function unfilter(type, line, prev, bpp) {
  const out = new Uint8Array(line.length);
  for (let i = 0; i < line.length; i++) {
    const raw = byte(line, i);
    const left = i >= bpp ? byte(out, i - bpp) : 0;
    const up = byte(prev, i);
    const upLeft = i >= bpp ? byte(prev, i - bpp) : 0;
    let value;
    switch (type) {
      case 0:
        value = raw;
        break;
      case 1:
        value = raw + left;
        break;
      case 2:
        value = raw + up;
        break;
      case 3:
        value = raw + (left + up >> 1);
        break;
      case 4: {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        const pick2 = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        value = raw + pick2;
        break;
      }
      default:
        throw new Error(`png: unsupported row filter ${type}`);
    }
    out[i] = value & 255;
  }
  return out;
}
function sample(packed, pixel, depth) {
  if (depth === 8) return byte(packed, pixel);
  if (depth === 16) return byte(packed, pixel * 2);
  const perByte = 8 / depth;
  const index = Math.floor(pixel / perByte);
  const shift = 8 - depth * (pixel % perByte + 1);
  const mask = (1 << depth) - 1;
  return byte(packed, index) >> shift & mask;
}
function decodePng(bytes) {
  const format = sniff(bytes);
  if (format !== "png") throw new Error(`png: expected a PNG, got ${format}`);
  const header = readHeader(bytes);
  const { width, height, depth, colorType, interlace } = header;
  const channels = channelsOf(colorType);
  let palette = null;
  let trns = null;
  const parts = [];
  let at2 = 8;
  while (at2 + 8 <= bytes.length) {
    const length = u32(bytes, at2);
    const type = tag(bytes, at2 + 4);
    const body = bytes.subarray(at2 + 8, at2 + 8 + length);
    if (type === "PLTE") palette = body;
    else if (type === "tRNS") trns = body;
    else if (type === "IDAT") parts.push(body);
    else if (type === "IEND") break;
    at2 += 12 + length;
  }
  if (parts.length === 0) throw new Error("png: no IDAT chunk");
  const total = parts.reduce((sum, one) => sum + one.length, 0);
  const compressed = new Uint8Array(total);
  let written = 0;
  for (const part of parts) {
    compressed.set(part, written);
    written += part.length;
  }
  const raw = inflateSync(compressed);
  let transparentGrey = -1;
  let transparentRgb = -1;
  if (trns && colorType === 0 && trns.length >= 2) transparentGrey = u16(trns, 0);
  if (trns && colorType === 2 && trns.length >= 6) {
    transparentRgb = u16(trns, 0) << 16 | u16(trns, 2) << 8 | u16(trns, 4);
  }
  const out = new Uint8Array(width * height * 4);
  const bitsPerPixel = channels * depth;
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  const passes = interlace === 1 ? ADAM7 : [[0, 0, 1, 1]];
  let offset = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const passWidth = Math.ceil((width - x0) / dx);
    const passHeight = Math.ceil((height - y0) / dy);
    if (passWidth <= 0 || passHeight <= 0) continue;
    const stride = Math.ceil(passWidth * bitsPerPixel / 8);
    let prev = new Uint8Array(stride);
    for (let row = 0; row < passHeight; row++) {
      const filter = byte(raw, offset);
      offset += 1;
      const line = raw.subarray(offset, offset + stride);
      offset += stride;
      const pixels = unfilter(filter, line, prev, bpp);
      prev = pixels;
      const y = y0 + dy * row;
      for (let column = 0; column < passWidth; column++) {
        const target = (y * width + x0 + dx * column) * 4;
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 255;
        switch (colorType) {
          case 0: {
            const value = sample(pixels, column, depth);
            const grey = depth === 8 || depth === 16 ? value : Math.round(value * 255 / ((1 << depth) - 1));
            r = grey;
            g = grey;
            b = grey;
            if (transparentGrey >= 0 && value === transparentGrey) a = 0;
            break;
          }
          case 2: {
            r = sample(pixels, column * 3, depth);
            g = sample(pixels, column * 3 + 1, depth);
            b = sample(pixels, column * 3 + 2, depth);
            if (transparentRgb >= 0 && (r << 16 | g << 8 | b) === transparentRgb) a = 0;
            break;
          }
          case 3: {
            const index = sample(pixels, column, depth);
            const source = palette ?? new Uint8Array(0);
            r = byte(source, index * 3);
            g = byte(source, index * 3 + 1);
            b = byte(source, index * 3 + 2);
            a = trns && index < trns.length ? byte(trns, index) : 255;
            break;
          }
          case 4: {
            const value = sample(pixels, column * 2, depth);
            const grey = depth === 16 ? value : value;
            r = grey;
            g = grey;
            b = grey;
            a = sample(pixels, column * 2 + 1, depth);
            break;
          }
          case 6: {
            r = sample(pixels, column * 4, depth);
            g = sample(pixels, column * 4 + 1, depth);
            b = sample(pixels, column * 4 + 2, depth);
            a = sample(pixels, column * 4 + 3, depth);
            break;
          }
          default:
            break;
        }
        out[target] = r;
        out[target + 1] = g;
        out[target + 2] = b;
        out[target + 3] = a;
      }
    }
  }
  return { data: out, width, height };
}
var CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? (3988292384 ^ c >>> 1) >>> 0 : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes) {
  let c = 4294967295;
  for (let i = 0; i < bytes.length; i++) c = (CRC_TABLE[(c ^ byte(bytes, i)) & 255] ?? 0) ^ c >>> 8;
  return (c ^ 4294967295) >>> 0;
}
function chunk(type, body) {
  const out = new Uint8Array(12 + body.length);
  const length = body.length;
  out[0] = length >>> 24 & 255;
  out[1] = length >>> 16 & 255;
  out[2] = length >>> 8 & 255;
  out[3] = length & 255;
  const name = Uint8Array.from(type, (one) => one.charCodeAt(0));
  out.set(name, 4);
  out.set(body, 8);
  const checksum = crc32(Uint8Array.from([...name, ...body]));
  out[8 + length] = checksum >>> 24 & 255;
  out[9 + length] = checksum >>> 16 & 255;
  out[10 + length] = checksum >>> 8 & 255;
  out[11 + length] = checksum & 255;
  return out;
}
function candidates(line, prev, bpp) {
  const none = new Uint8Array(line.length);
  const sub = new Uint8Array(line.length);
  const up = new Uint8Array(line.length);
  const avg = new Uint8Array(line.length);
  const paeth = new Uint8Array(line.length);
  for (let i = 0; i < line.length; i++) {
    const value = byte(line, i);
    const left = i >= bpp ? byte(line, i - bpp) : 0;
    const above = byte(prev, i);
    const aboveLeft = i >= bpp ? byte(prev, i - bpp) : 0;
    none[i] = value;
    sub[i] = value - left & 255;
    up[i] = value - above & 255;
    avg[i] = value - (left + above >> 1) & 255;
    const p = left + above - aboveLeft;
    const pa = Math.abs(p - left);
    const pb = Math.abs(p - above);
    const pc = Math.abs(p - aboveLeft);
    const pick2 = pa <= pb && pa <= pc ? left : pb <= pc ? above : aboveLeft;
    paeth[i] = value - pick2 & 255;
  }
  return [none, sub, up, avg, paeth];
}
function encodePng(image) {
  const { width, height, data } = image;
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const line = data.subarray(y * stride, y * stride + stride);
    const options = candidates(line, prev, 4);
    let best = 0;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let index = 0; index < options.length; index++) {
      const option = options[index] ?? new Uint8Array(0);
      let cost = 0;
      for (let i = 0; i < option.length; i++) {
        const value = byte(option, i);
        cost += value < 128 ? value : 256 - value;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = index;
      }
    }
    raw[y * (stride + 1)] = best;
    raw.set(options[best] ?? new Uint8Array(0), y * (stride + 1) + 1);
    prev = line;
  }
  const header = new Uint8Array(13);
  header[0] = width >>> 24 & 255;
  header[1] = width >>> 16 & 255;
  header[2] = width >>> 8 & 255;
  header[3] = width & 255;
  header[4] = height >>> 24 & 255;
  header[5] = height >>> 16 & 255;
  header[6] = height >>> 8 & 255;
  header[7] = height & 255;
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  const body = deflateSync(raw, { level: 9 });
  return Buffer.from(
    new Uint8Array([
      ...PNG_SIGNATURE,
      ...chunk("IHDR", header),
      ...chunk("IDAT", new Uint8Array(body)),
      ...chunk("IEND", new Uint8Array(0))
    ])
  );
}

// src/core/providers/openai-compatible.ts
var OPENAI_COMPATIBLE_NAME = "openai-compatible";
var SERVER_DEFAULT_MODEL = "(server default)";
async function measureAlpha(file) {
  const bytes = new Uint8Array(await readFile2(file));
  if (!readMeta(bytes).hasAlpha) return { hasAlpha: false, alphaZeroRatio: 0 };
  const image = decodePng(bytes);
  let transparent = 0;
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i] === 0) transparent += 1;
  const pixels = image.width * image.height;
  return { hasAlpha: true, alphaZeroRatio: pixels === 0 ? 0 : transparent / pixels };
}
function buildBody2(req, model, transparent, sendSeed, outputFormat, warnings) {
  const body = { ...req.extra ?? {} };
  if (model !== void 0) body["model"] = model;
  let prompt = req.prompt;
  if (req.transparent && transparent === "native" && !namesTransparency(prompt)) {
    prompt = `${prompt.trimEnd()} ${TRANSPARENT_SENTENCE}`;
    warnings.push(
      "openai-compatible: added the transparent-background sentence (a background switch alone does not remove one)"
    );
  }
  body["prompt"] = prompt;
  body["n"] = req.n ?? 1;
  if (req.size !== void 0) body["size"] = req.size;
  if (req.negativePrompt) {
    body["negative_prompt"] = req.negativePrompt;
    warnings.push(
      "openai-compatible: negativePrompt sent as `negative_prompt`; a strict OpenAI endpoint has no such field"
    );
  }
  if (req.seed !== void 0) {
    if (sendSeed) body["seed"] = req.seed;
    else
      warnings.push(
        "openai-compatible: seed not sent \u2014 declare the server takes one with OPENAI_COMPAT_SEND_SEED=1"
      );
  }
  if (req.transparent) {
    if (transparent === "native") {
      body["background"] = "transparent";
      if (outputFormat !== void 0) body["output_format"] = outputFormat;
    } else if (transparent === "chroma") {
      warnings.push(
        'openai-compatible: transparency is declared as "chroma" \u2014 no background field was sent, a key pass is required'
      );
    } else {
      warnings.push("openai-compatible: this endpoint is declared unable to return alpha; the image stays opaque");
    }
  }
  return body;
}
var OpenAICompatibleProvider = class {
  name = OPENAI_COMPATIBLE_NAME;
  capabilities;
  options;
  constructor(options = {}) {
    this.options = options;
    const declared = openAICompatibleCapabilities(options);
    this.capabilities = {
      transparent: declared.transparent,
      imageToImage: true,
      seed: declared.sendSeed,
      batch: true
    };
  }
  async generate(req) {
    const warnings = [];
    const config = loadOpenAICompatibleConfig({
      ...this.options,
      ...req.model === void 0 ? {} : { model: req.model }
    });
    const headers = {};
    if (config.apiKey !== void 0) headers["authorization"] = `Bearer ${config.apiKey}`;
    const body = buildBody2(
      req,
      config.model,
      config.transparent,
      config.sendSeed,
      config.outputFormat,
      warnings
    );
    const multipart = config.editMode === "multipart";
    let answer;
    if (multipart && req.referenceImage) {
      const reference = await readReferenceFile(req.referenceImage, this.name);
      const form = new FormData();
      for (const [key, value] of Object.entries(body)) {
        if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
          form.append(key, String(value));
        }
      }
      const bytes = new Uint8Array(reference.bytes);
      form.append("image", new Blob([bytes], { type: reference.mime }), reference.filename);
      answer = await postForm(`${config.baseUrl}/images/edits`, form, {
        provider: this.name,
        headers,
        timeoutMs: config.timeoutMs,
        retries: config.retries
      });
    } else {
      if (req.referenceImage) {
        body["image"] = await toImageInput(req.referenceImage, this.name);
      }
      answer = await postJson(`${config.baseUrl}/images/generations`, body, {
        provider: this.name,
        headers,
        timeoutMs: config.timeoutMs,
        retries: config.retries
      });
    }
    const items = collectItems(answer);
    if (items.length === 0) {
      throw new ProviderError({
        provider: this.name,
        code: "bad-response",
        message: `openai-compatible: the answer carried no image \u2014 ${whyEmpty(answer)}`,
        detail: answer
      });
    }
    const want = req.n ?? 1;
    if (items.length < want) {
      warnings.push(`openai-compatible: asked for ${want} image(s), the endpoint returned ${items.length}`);
    }
    const outDir = path4.resolve(req.outputDir ?? path4.join(process.cwd(), "output"));
    const files = await saveItems(this.name, items, outDir, { timeoutMs: config.timeoutMs });
    if (files.length === 0) {
      throw new ProviderError({
        provider: this.name,
        code: "bad-response",
        message: "openai-compatible: every returned item was empty, nothing was written"
      });
    }
    let transparent = req.transparent === true && config.transparent === "native";
    if (transparent) {
      const measured = await measureAlpha(files[0]);
      if (!measured.hasAlpha) {
        warnings.push(
          "openai-compatible: the endpoint returned an image with no alpha channel \u2014 this server ignored the transparent background (declare OPENAI_COMPAT_TRANSPARENT=chroma to key it instead)"
        );
        transparent = false;
      } else if (measured.alphaZeroRatio === 0) {
        warnings.push(
          "openai-compatible: alpha channel present but no fully transparent pixel \u2014 the background was not removed"
        );
        transparent = false;
      }
    }
    return {
      files,
      provider: this.name,
      model: config.model ?? SERVER_DEFAULT_MODEL,
      transparent,
      ...warnings.length > 0 ? { warnings } : {}
    };
  }
};

// src/core/providers/qwen.ts
import path5 from "node:path";
var QWEN_NAME = "qwen";
var DEFAULT_SIZE2 = "1024x1024";
function buildBody3(req, model, warnings) {
  const body = { ...req.extra ?? {} };
  body["model"] = model;
  let prompt = req.prompt;
  if (req.transparent && !namesTransparency(prompt)) {
    prompt = `${prompt.trimEnd()} ${TRANSPARENT_SENTENCE}`;
    warnings.push("qwen: added the transparent-background sentence (force_rgba alone does not remove one)");
  }
  body["prompt"] = prompt;
  if (req.n !== void 0) body["n"] = req.n;
  body["size"] = req.size ?? DEFAULT_SIZE2;
  if (req.negativePrompt) body["negative_prompt"] = req.negativePrompt;
  if (req.seed !== void 0) body["seed"] = req.seed;
  if ("consistent_edit" in body) {
    delete body["consistent_edit"];
    warnings.push("qwen: dropped consistent_edit (mutually exclusive with force_rgba)");
  }
  if (req.transparent) body["force_rgba"] = true;
  return body;
}
var QwenProvider = class {
  name = QWEN_NAME;
  capabilities = {
    transparent: "native",
    imageToImage: true,
    seed: true,
    batch: true
  };
  options;
  constructor(options = {}) {
    this.options = options;
  }
  async generate(req) {
    const warnings = [];
    const config = loadQwenConfig({
      ...this.options,
      ...req.model === void 0 ? {} : { model: req.model }
    });
    const body = buildBody3(req, config.model, warnings);
    if (req.referenceImage) body["image"] = await toImageInput(req.referenceImage, this.name);
    const url = `${config.baseUrl}/images/generations`;
    const answer = await postJson(url, body, {
      provider: this.name,
      headers: { authorization: `Bearer ${config.apiKey}` },
      timeoutMs: config.timeoutMs,
      retries: config.retries
    });
    const items = collectItems(answer);
    if (items.length === 0) {
      throw new ProviderError({
        provider: this.name,
        code: "bad-response",
        message: `qwen: the answer carried no image \u2014 ${whyEmpty(answer)}`,
        detail: answer
      });
    }
    const want = req.n ?? 1;
    if (items.length < want) {
      warnings.push(
        `qwen: asked for ${want} image(s), the endpoint returned ${items.length}`
      );
    }
    const outDir = path5.resolve(req.outputDir ?? path5.join(process.cwd(), "output"));
    const files = await saveItems(this.name, items, outDir, { timeoutMs: config.timeoutMs });
    if (files.length === 0) {
      throw new ProviderError({
        provider: this.name,
        code: "bad-response",
        message: "qwen: every returned item was empty, nothing was written"
      });
    }
    if (req.transparent && this.capabilities.transparent !== "native") {
      warnings.push(
        `qwen: transparency is "${this.capabilities.transparent}" \u2014 a chroma key pass is required`
      );
    }
    return {
      files,
      provider: this.name,
      model: config.model,
      transparent: req.transparent === true && this.capabilities.transparent === "native",
      ...warnings.length > 0 ? { warnings } : {}
    };
  }
};

// src/core/registry.ts
var registry_exports = {};
__export(registry_exports, {
  clear: () => clear,
  has: () => has,
  list: () => list,
  register: () => register,
  resolve: () => resolve,
  tryResolve: () => tryResolve
});
var providers = /* @__PURE__ */ new Map();
function register(provider) {
  const name = provider.name.trim();
  if (!name) throw new Error("register: provider.name must be a non-empty string");
  providers.set(name, provider);
}
function resolve(name) {
  const found = providers.get(name);
  if (found) return found;
  const known = list();
  throw new Error(
    known.length === 0 ? `Unknown provider "${name}": no provider is registered yet (call bootstrap() first).` : `Unknown provider "${name}". Registered: ${known.join(", ")}.`
  );
}
function tryResolve(name) {
  return providers.get(name);
}
function list() {
  return [...providers.keys()].sort();
}
function has(name) {
  return providers.has(name);
}
function clear() {
  providers.clear();
}

// src/core/settings.ts
import { chmod, mkdir as mkdir2, readFile as readFile3, rename, writeFile as writeFile2 } from "node:fs/promises";
import { homedir } from "node:os";
import path6 from "node:path";

// src/core/cli.ts
var DEFAULT_CLI_TIMEOUT_MS = 18e4;
function defaultCli() {
  return { command: "", python: "", root: "", timeoutMs: DEFAULT_CLI_TIMEOUT_MS };
}

// src/core/poses.ts
var ACTION_POSES = {
  walk: [
    "\u5DE6\u811A\u5728\u524D\u811A\u8DDF\u7740\u5730\uFF0C\u53F3\u811A\u5728\u540E\u811A\u5C16\u70B9\u5730\uFF0C\u53CC\u81C2\u524D\u540E\u53CD\u5411\u6446\u52A8\u5230\u6700\u5927",
    "\u91CD\u5FC3\u4E0B\u6C89\uFF0C\u524D\u817F\u627F\u91CD\u5F2F\u66F2\uFF0C\u540E\u817F\u8E6C\u8D77\u79BB\u5730",
    "\u540E\u817F\u6446\u5230\u8EAB\u4F53\u6B63\u4E0B\u65B9\uFF0C\u8EAB\u4F53\u5347\u5230\u6700\u9AD8\uFF0C\u53CC\u80A9\u5E73\u9F50",
    "\u6446\u52A8\u817F\u5411\u524D\u9001\u51FA\uFF0C\u540E\u811A\u811A\u5C16\u521A\u79BB\u5730\uFF0C\u8EAB\u4F53\u7EE7\u7EED\u4E0A\u5347",
    "\u53F3\u811A\u5728\u524D\u811A\u8DDF\u7740\u5730\uFF0C\u5DE6\u811A\u5728\u540E\u811A\u5C16\u70B9\u5730\uFF0C\u53CC\u81C2\u53CD\u5411\u6446\u52A8\u5230\u6700\u5927\uFF08\u4E0E\u7B2C 1 \u683C\u7684\u5DE6\u53F3\u76F8\u53CD\uFF09",
    "\u91CD\u5FC3\u4E0B\u6C89\uFF0C\u53F3\u817F\u627F\u91CD\u5F2F\u66F2\uFF0C\u5DE6\u817F\u8E6C\u8D77\u79BB\u5730",
    "\u5DE6\u817F\u6446\u5230\u8EAB\u4F53\u6B63\u4E0B\u65B9\uFF0C\u8EAB\u4F53\u5347\u5230\u6700\u9AD8\uFF0C\u53CC\u80A9\u5E73\u9F50",
    "\u5DE6\u817F\u5411\u524D\u9001\u51FA\uFF0C\u540E\u811A\u811A\u5C16\u521A\u79BB\u5730\uFF0C\u8EAB\u4F53\u7EE7\u7EED\u4E0A\u5347"
  ],
  run: [
    "\u5DE6\u811A\u524D\u811A\u638C\u7740\u5730\uFF0C\u53F3\u817F\u540E\u6446\uFF0C\u8EAB\u4F53\u524D\u503E",
    "\u5DE6\u811A\u53D1\u529B\u8E6C\u5730\uFF0C\u8EAB\u4F53\u5347\u5230\u6700\u9AD8\uFF0C\u53F3\u819D\u5411\u524D\u9876",
    "\u817E\u7A7A\uFF0C\u53CC\u817F\u4E00\u524D\u4E00\u540E\u6536\u5728\u8EAB\u4F53\u4E0B\u65B9",
    "\u53F3\u811A\u524D\u811A\u638C\u7740\u5730\uFF0C\u5DE6\u817F\u540E\u6446\uFF0C\u8EAB\u4F53\u524D\u503E\uFF08\u4E0E\u7B2C 1 \u683C\u76F8\u53CD\uFF09",
    "\u53F3\u811A\u53D1\u529B\u8E6C\u5730\uFF0C\u8EAB\u4F53\u5347\u5230\u6700\u9AD8\uFF0C\u5DE6\u819D\u5411\u524D\u9876",
    "\u817E\u7A7A\uFF0C\u53CC\u817F\u4E00\u524D\u4E00\u540E\u6536\u5728\u8EAB\u4F53\u4E0B\u65B9"
  ],
  idle: [
    "\u7AD9\u7ACB\uFF0C\u53CC\u81C2\u81EA\u7136\u4E0B\u5782\uFF0C\u80F8\u53E3\u5FAE\u5FAE\u8D77\u4F0F\uFF08\u5438\u6C14\uFF09",
    "\u7AD9\u7ACB\uFF0C\u80A9\u8180\u7565\u5FAE\u4E0B\u6C89\uFF08\u547C\u6C14\uFF09",
    "\u7AD9\u7ACB\uFF0C\u5934\u5FAE\u5FAE\u524D\u503E",
    "\u7AD9\u7ACB\uFF0C\u624B\u81C2\u8F7B\u5FAE\u6643\u52A8\uFF0C\u91CD\u5FC3\u7565\u504F\u4E00\u4FA7"
  ],
  attack: [
    "\u84C4\u529B\uFF1A\u91CD\u5FC3\u540E\u5750\uFF0C\u6B66\u5668\u6536\u5230\u8EAB\u4FA7\uFF0C\u8EAB\u4F53\u8F6C\u5411\u540E",
    "\u8D77\u624B\uFF1A\u6B66\u5668\u62AC\u8D77\u8FC7\u5934\uFF0C\u524D\u811A\u8FC8\u51FA",
    "\u6325\u51FA\uFF1A\u6B66\u5668\u5411\u524D\u4E0B\u65B9\u5212\u51FA\uFF0C\u8EAB\u4F53\u524D\u503E\uFF0C\u524D\u811A\u627F\u91CD",
    "\u547D\u4E2D\uFF1A\u6B66\u5668\u5230\u6700\u524D\uFF0C\u624B\u81C2\u4F38\u76F4\uFF0C\u540E\u811A\u79BB\u5730",
    "\u6536\u52BF\uFF1A\u6B66\u5668\u56DE\u6536\u5230\u8EAB\u4FA7\uFF0C\u91CD\u5FC3\u56DE\u5230\u4E2D\u95F4"
  ],
  jump: [
    "\u4E0B\u8E72\u84C4\u529B\uFF0C\u53CC\u81C2\u540E\u6446",
    "\u8D77\u8DF3\uFF0C\u53CC\u817F\u4F38\u76F4\uFF0C\u53CC\u81C2\u4E0A\u6446",
    "\u817E\u7A7A\u6700\u9AD8\u70B9\uFF0C\u53CC\u817F\u6536\u5728\u8EAB\u4E0B",
    "\u4E0B\u843D\uFF0C\u53CC\u817F\u5411\u4E0B\u4F38\u5C55\u51C6\u5907\u843D\u5730",
    "\u843D\u5730\u7F13\u51B2\uFF0C\u5C48\u819D\uFF0C\u53CC\u81C2\u524D\u4F38\u4FDD\u6301\u5E73\u8861"
  ],
  cast: [
    "\u8D77\u624B\uFF1A\u53CC\u624B\u5728\u80F8\u524D\u5408\u62E2\uFF0C\u8EAB\u4F53\u76F4\u7ACB",
    "\u805A\u6C14\uFF1A\u53CC\u624B\u524D\u63A8\uFF0C\u80A9\u90E8\u524D\u503E",
    "\u91CA\u653E\uFF1A\u53CC\u81C2\u5B8C\u5168\u524D\u4F38\uFF0C\u4E0A\u8EAB\u968F\u4E4B\u524D\u503E",
    "\u56DE\u6536\uFF1A\u53CC\u624B\u843D\u56DE\u8EAB\u4FA7\uFF0C\u91CD\u5FC3\u56DE\u6B63"
  ]
};
function posesFor(action, frames) {
  const script = ACTION_POSES[action];
  if (frames === script.length) return [...script];
  if (frames === 1) return [script[0] ?? ""];
  const out = [];
  for (let i = 0; i < frames; i++) {
    const index = Math.round(i * (script.length - 1) / (frames - 1));
    out.push(script[index] ?? script[script.length - 1] ?? "");
  }
  return out;
}

// src/core/settings.ts
var PROVIDER_NAMES = ["qwen", "doubao", "openai-compatible"];
var PROVIDER_DEFAULTS = {
  qwen: { baseUrl: QWEN_DEFAULT_BASE_URL, model: QWEN_DEFAULT_MODEL },
  doubao: { baseUrl: DOUBAO_DEFAULT_BASE_URL, model: DOUBAO_DEFAULT_MODEL },
  // An OpenAI-shaped endpoint is whoever's server it is: the documented root is only a starting point,
  // and a model name is the server's choice, so there is no default worth filling into that box.
  "openai-compatible": { baseUrl: OPENAI_COMPAT_DEFAULT_BASE_URL, model: "" }
};
function defaultSettings() {
  return {
    providers: ["qwen", "openai-compatible"],
    qwen: { apiKey: "", baseUrl: "", model: "" },
    doubao: { apiKey: "", baseUrl: "", model: "" },
    openaiCompatible: { apiKey: "", baseUrl: "", model: "" },
    outputDir: "",
    timeoutMs: 0,
    cli: defaultCli(),
    sheet: {
      frames: 8,
      frameSize: 128,
      // Empty: a call without an action stays free-form. Only an explicit choice in the panel scripts poses.
      action: "",
      anchor: false,
      alphaFloor: 16,
      defringe: false,
      align: "bottom-centroid",
      normalize: "height",
      // Off by default: a cap changes every pixel of every frame, so it is a choice, not a default.
      palette: 0
    }
  };
}
function settingsPath() {
  const declared = (process.env["SPRITE_PROVIDER_CONFIG"] ?? "").trim();
  if (declared) return path6.resolve(declared);
  return path6.join(homedir(), ".dsh", "sprite-provider.config.json");
}
function text(value) {
  return typeof value === "string" ? value.trim() : "";
}
function num(value, fallback) {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}
function bool(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}
function oneOf(value, allowed, fallback) {
  const candidate = text(value);
  return allowed.includes(candidate) ? candidate : fallback;
}
function present(value) {
  return value !== void 0 && value !== null;
}
function resolveSettings(loaderConfig, stored) {
  const out = defaultSettings();
  const apply = (raw) => {
    if (!raw || typeof raw !== "object") return;
    const src = raw;
    if (Array.isArray(src["providers"])) {
      const wanted = src["providers"].map((one) => text(one)).filter((one) => PROVIDER_NAMES.includes(one));
      if (wanted.length > 0) out.providers = wanted;
    }
    const qwen = src["qwen"] ?? {};
    out.qwen.apiKey = present(qwen["apiKey"]) ? text(qwen["apiKey"]) : present(src["dashscopeApiKey"]) ? text(src["dashscopeApiKey"]) : out.qwen.apiKey;
    out.qwen.baseUrl = present(qwen["baseUrl"]) ? text(qwen["baseUrl"]) : present(src["dashscopeBaseUrl"]) ? text(src["dashscopeBaseUrl"]) : out.qwen.baseUrl;
    out.qwen.model = present(qwen["model"]) ? text(qwen["model"]) : present(src["qwenModel"]) ? text(src["qwenModel"]) : out.qwen.model;
    const doubao = src["doubao"] ?? {};
    out.doubao.apiKey = present(doubao["apiKey"]) ? text(doubao["apiKey"]) : present(src["doubaoApiKey"]) ? text(src["doubaoApiKey"]) : out.doubao.apiKey;
    out.doubao.baseUrl = present(doubao["baseUrl"]) ? text(doubao["baseUrl"]) : present(src["doubaoBaseUrl"]) ? text(src["doubaoBaseUrl"]) : out.doubao.baseUrl;
    out.doubao.model = present(doubao["model"]) ? text(doubao["model"]) : present(src["doubaoModel"]) ? text(src["doubaoModel"]) : out.doubao.model;
    const compat = src["openaiCompatible"] ?? {};
    out.openaiCompatible.apiKey = present(compat["apiKey"]) ? text(compat["apiKey"]) : present(src["openaiCompatibleApiKey"]) ? text(src["openaiCompatibleApiKey"]) : out.openaiCompatible.apiKey;
    out.openaiCompatible.baseUrl = present(compat["baseUrl"]) ? text(compat["baseUrl"]) : present(src["openaiCompatibleBaseUrl"]) ? text(src["openaiCompatibleBaseUrl"]) : out.openaiCompatible.baseUrl;
    out.openaiCompatible.model = present(compat["model"]) ? text(compat["model"]) : present(src["openaiCompatibleModel"]) ? text(src["openaiCompatibleModel"]) : out.openaiCompatible.model;
    if (present(src["outputDir"])) out.outputDir = text(src["outputDir"]);
    if (present(src["timeoutMs"])) out.timeoutMs = Math.max(0, num(src["timeoutMs"], out.timeoutMs));
    const cli = src["cli"] ?? {};
    if (present(cli["command"])) out.cli.command = text(cli["command"]);
    if (present(cli["python"])) out.cli.python = text(cli["python"]);
    if (present(cli["root"])) out.cli.root = text(cli["root"]);
    if (present(cli["timeoutMs"])) out.cli.timeoutMs = Math.max(0, Math.round(num(cli["timeoutMs"], out.cli.timeoutMs)));
    const sheet = src["sheet"] ?? {};
    if (present(sheet["frames"])) out.sheet.frames = Math.max(1, Math.round(num(sheet["frames"], out.sheet.frames)));
    if (present(sheet["frameSize"])) out.sheet.frameSize = Math.max(8, Math.round(num(sheet["frameSize"], out.sheet.frameSize)));
    if (present(sheet["action"])) {
      const action = text(sheet["action"]);
      out.sheet.action = action === "" ? "" : oneOf(action, Object.keys(ACTION_POSES), out.sheet.action);
    }
    if (present(sheet["anchor"])) out.sheet.anchor = bool(sheet["anchor"], out.sheet.anchor);
    if (present(sheet["alphaFloor"])) out.sheet.alphaFloor = Math.max(0, Math.round(num(sheet["alphaFloor"], out.sheet.alphaFloor)));
    if (present(sheet["defringe"])) out.sheet.defringe = bool(sheet["defringe"], out.sheet.defringe);
    if (present(sheet["align"])) {
      out.sheet.align = oneOf(sheet["align"], ["bottom-centroid", "bbox-center", "none"], out.sheet.align);
    }
    if (present(sheet["normalize"])) {
      out.sheet.normalize = oneOf(sheet["normalize"], ["height", "none"], out.sheet.normalize);
    }
    if (present(sheet["palette"])) {
      const wanted = Math.round(num(sheet["palette"], out.sheet.palette));
      out.sheet.palette = wanted < 2 ? 0 : Math.min(256, wanted);
    }
  };
  apply(loaderConfig);
  apply(stored);
  return out;
}
async function readStoredSettings() {
  try {
    const body = await readFile3(settingsPath(), "utf8");
    return JSON.parse(body);
  } catch {
    return {};
  }
}
async function loadSettings(loaderConfig) {
  return resolveSettings(loaderConfig, await readStoredSettings());
}
async function saveSettings(patch) {
  const current = await readStoredSettings();
  const next = { ...current };
  const merge = (target, source) => {
    for (const [key, value] of Object.entries(source)) {
      if (value === void 0 || value === null) continue;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const existing = target[key] ?? {};
        const merged = { ...existing };
        merge(merged, value);
        target[key] = merged;
        continue;
      }
      target[key] = value;
    }
  };
  merge(next, patch ?? {});
  const file = settingsPath();
  await mkdir2(path6.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile2(temp, `${JSON.stringify(next, null, 2)}
`, "utf8");
  try {
    await chmod(temp, 384);
  } catch {
  }
  await rename(temp, file);
  return resolveSettings(void 0, next);
}
function maskKey(key) {
  const trimmed = (key ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "\u2022\u2022\u2022\u2022";
  return `${trimmed.slice(0, 6)}\u2026${trimmed.slice(-4)}`;
}
function providerFingerprint(settings) {
  return JSON.stringify([
    settings.providers,
    settings.qwen,
    settings.doubao,
    settings.openaiCompatible,
    settings.outputDir,
    settings.timeoutMs
  ]);
}
function rawKey(raw, provider) {
  if (!raw || typeof raw !== "object") return "";
  const src = raw;
  const block = src[provider === "openai-compatible" ? "openaiCompatible" : provider] ?? {};
  if (present(block["apiKey"])) return text(block["apiKey"]);
  const flat = provider === "qwen" ? "dashscopeApiKey" : provider === "doubao" ? "doubaoApiKey" : "openaiCompatibleApiKey";
  return text(src[flat]);
}
function keySource(settings, stored, provider) {
  if (rawKey(stored, provider)) return "file";
  const inline = provider === "qwen" ? settings.qwen.apiKey : provider === "doubao" ? settings.doubao.apiKey : settings.openaiCompatible.apiKey;
  if (inline) return "patch";
  const envName = provider === "qwen" ? "DASHSCOPE_API_KEY" : provider === "doubao" ? "ARK_API_KEY" : "OPENAI_COMPAT_API_KEY";
  return lookup(envName).from === "none" ? "none" : "environment";
}
function effectiveKey(settings, stored, provider) {
  const fromFile = rawKey(stored, provider);
  if (fromFile) return fromFile;
  const inline = provider === "qwen" ? settings.qwen.apiKey : provider === "doubao" ? settings.doubao.apiKey : settings.openaiCompatible.apiKey;
  if (inline) return inline;
  const envName = provider === "qwen" ? "DASHSCOPE_API_KEY" : provider === "doubao" ? "ARK_API_KEY" : "OPENAI_COMPAT_API_KEY";
  return lookup(envName).value;
}
function publicProvider(settings, stored, provider, slot) {
  const fallback = PROVIDER_DEFAULTS[provider];
  const key = effectiveKey(settings, stored, provider);
  return {
    apiKey: maskKey(key),
    apiKeySet: key !== "",
    apiKeySource: keySource(settings, stored, provider),
    baseUrl: slot.baseUrl || fallback.baseUrl,
    model: slot.model || fallback.model,
    baseUrlDefault: fallback.baseUrl,
    modelDefault: fallback.model,
    baseUrlInherited: slot.baseUrl === "",
    modelInherited: slot.model === ""
  };
}
function publicSettings(settings, stored) {
  return {
    providers: [...settings.providers],
    qwen: publicProvider(settings, stored, "qwen", settings.qwen),
    doubao: publicProvider(settings, stored, "doubao", settings.doubao),
    openaiCompatible: publicProvider(settings, stored, "openai-compatible", settings.openaiCompatible),
    outputDir: settings.outputDir,
    timeoutMs: settings.timeoutMs,
    sheet: { ...settings.sheet },
    cli: { ...settings.cli },
    keySource: {
      qwen: keySource(settings, stored, "qwen"),
      doubao: keySource(settings, stored, "doubao"),
      "openai-compatible": keySource(settings, stored, "openai-compatible")
    },
    path: settingsPath()
  };
}

// src/core/probe.ts
async function probeModels(url, apiKey, provider, model, allowNoKey = false) {
  if (!apiKey && !allowNoKey) {
    return { ok: false, provider, status: 0, detail: "\u6CA1\u6709 Key\u3002\u586B\u4E00\u4E2A\uFF0C\u6216\u8BBE\u7F6E\u5BF9\u5E94\u7684\u73AF\u5883\u53D8\u91CF\u3002" };
  }
  try {
    const answer = await fetch(url, { headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {} });
    const where = model ? `\u6A21\u578B ${model}` : "\u8BE5\u7AEF\u70B9\u81EA\u9009\u6A21\u578B";
    if (!apiKey) {
      return {
        ok: answer.ok,
        provider,
        status: answer.status,
        detail: answer.ok ? `\u7AEF\u70B9\u53EF\u7528\uFF0C\u672A\u7528 Key\uFF08${where}\uFF09\u3002` : `\u7AEF\u70B9\u53EF\u8FBE\uFF0C\u4F46\u88AB\u62D2\uFF1AHTTP ${answer.status}\u3002`
      };
    }
    return {
      ok: answer.ok,
      provider,
      status: answer.status,
      detail: answer.ok ? `\u7AEF\u70B9\u4E0E Key \u90FD\u80FD\u7528\uFF08${where}\uFF09\u3002` : `\u7AEF\u70B9\u53EF\u8FBE\uFF0C\u4F46 Key \u6216\u6743\u9650\u88AB\u62D2\uFF1AHTTP ${answer.status}\u3002`
    };
  } catch (err) {
    return {
      ok: false,
      provider,
      status: 0,
      detail: `\u8FDE\u4E0D\u4E0A ${url}\uFF1A${err instanceof Error ? err.message : String(err)}`
    };
  }
}

// src/core/sheet.ts
var at = (data, index) => data[index] ?? 0;
var put = (data, index, value) => {
  data[index] = value;
};
function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}
async function decodePng2(bytes) {
  const image = decodePng(new Uint8Array(bytes));
  if (image.data.length !== image.width * image.height * 4) {
    throw new Error(`sheet: decoded ${image.width}x${image.height} into ${image.data.length} bytes, expected RGBA`);
  }
  return { data: image.data, width: image.width, height: image.height };
}
async function encodePng2(image) {
  return encodePng(image);
}
function buildSheetPrompt(ask, grid, poses, facing) {
  const total = grid.frames;
  const lines = [
    ask.trim(),
    "",
    `\u6309\u6E38\u620F\u7CBE\u7075\u56FE\u96C6\uFF08sprite sheet\uFF09\u7684\u673A\u68B0\u8981\u6C42\u7ED8\u5236\uFF0C\u4EE5\u4E0B\u6BCF\u4E00\u6761\u90FD\u5FC5\u987B\u6EE1\u8DB3\uFF1A`,
    `1. \u753B\u5E03\u4E25\u683C\u7B49\u5206\u4E3A ${grid.cols} \u5217 \xD7 ${grid.rows} \u884C\uFF0C\u5171 ${total} \u683C\uFF0C\u6BCF\u683C\u8FB9\u957F\u5B8C\u5168\u76F8\u7B49\uFF0C\u4E0D\u7559\u7A7A\u9699\uFF1B`,
    `2. ${total} \u683C\u753B\u7684\u662F\u540C\u4E00\u4E2A\u89D2\u8272\u7684\u540C\u4E00\u89C6\u89D2\u3001\u540C\u4E00\u6BD4\u4F8B\u3001\u540C\u4E00\u914D\u8272\u3001\u540C\u4E00\u5957\u5149\u7167\uFF0C\u53EA\u6709\u56DB\u80A2\u7684\u59FF\u52BF\u6309\u5FAA\u73AF\u987A\u5E8F\u53D8\u5316\uFF1B`,
    `3. \u89D2\u8272\u5728\u6BCF\u683C\u5185\u6C34\u5E73\u5C45\u4E2D\u3001\u811A\u5E95\uFF08\u63A5\u89E6\u5730\u9762\u7684\u90E8\u4F4D\uFF09\u8D34\u7740\u8BE5\u683C\u7684\u4E0B\u6CBF\uFF1B\u89D2\u8272\u9AD8\u5EA6\u7EA6\u4E3A\u683C\u9AD8\u7684 65%\uFF0C\u4E0D\u8981\u9876\u5230\u683C\u5B50\u8FB9\u7F18\uFF1B${total} \u683C\u7684\u89D2\u8272\u5927\u5C0F\u4E00\u81F4\uFF0C\u4E0D\u5F97\u9010\u683C\u653E\u5927\u6216\u7F29\u5C0F\uFF1B`,
    `4. \u80CC\u666F\u662F\u5B8C\u5168\u900F\u660E\u7684\uFF08alpha 0\uFF09\uFF0C\u9664\u89D2\u8272\u5916\u6CA1\u6709\u4EFB\u4F55\u50CF\u7D20\uFF1B`,
    `5. \u4E0D\u8981\u753B\u4EFB\u4F55\u5206\u9694\u7EBF\u3001\u7F51\u683C\u7EBF\u3001\u8FB9\u6846\u3001\u7F16\u53F7\u3001\u6587\u5B57\u3001\u5E95\u8272\u3001\u5730\u9762\u3001\u6295\u5F71\u6216\u88C5\u9970\uFF1B`,
    `6. \u50CF\u7D20\u98CE\uFF0C\u786C\u8FB9\uFF0C\u65E0\u6297\u952F\u9F7F\uFF0C\u65E0\u989D\u5916\u63CF\u8FB9\u3002`
  ];
  if (facing !== void 0 && facing.trim() !== "") {
    lines.push(
      `7. \u89C6\u89D2\uFF1A${facing.trim()}\uFF1B${total} \u683C\u5FC5\u987B\u662F\u8FD9\u540C\u4E00\u4E2A\u671D\u5411\uFF0C\u4EFB\u4F55\u4E00\u683C\u90FD\u4E0D\u5F97\u8F6C\u8EAB\u3001\u4E0D\u5F97\u6362\u89C6\u89D2\u3002`
    );
  }
  if (poses !== void 0 && poses.length > 0) {
    lines.push("", `\u6309\u683C\u5185\u987A\u5E8F\u9010\u683C\u7684\u52A8\u4F5C\uFF08\u7B2C 1 \u683C\u5728\u5DE6\u4E0A\uFF0C\u4ECE\u5DE6\u5230\u53F3\u3001\u4ECE\u4E0A\u5230\u4E0B\uFF09\uFF1A`);
    for (const [i, pose] of poses.slice(0, total).entries()) {
      lines.push(`${i + 1}. \u7B2C ${i + 1} \u683C\uFF1A${pose}`);
    }
  }
  return lines.join("\n");
}
function gridFor(frames, opts = {}) {
  if (!Number.isInteger(frames) || frames < 1) {
    throw new Error(`sheet: frames must be a positive integer, got ${frames}`);
  }
  const cols = opts.cols;
  const rows = opts.rows;
  if (cols !== void 0 && rows !== void 0) {
    if (cols * rows < frames) {
      throw new Error(`sheet: ${cols}x${rows} holds ${cols * rows} cells, fewer than the ${frames} frames asked for`);
    }
    return { cols, rows, frames };
  }
  if (cols !== void 0) {
    return { cols, rows: Math.ceil(frames / cols), frames };
  }
  if (rows !== void 0) {
    return { cols: Math.ceil(frames / rows), rows, frames };
  }
  if (opts.layout === "strip") return { cols: frames, rows: 1, frames };
  let best = { cols: frames, rows: 1, score: Infinity };
  for (let cols2 = 1; cols2 <= frames; cols2++) {
    const rows2 = Math.ceil(frames / cols2);
    const waste = cols2 * rows2 - frames;
    const shape = Math.abs(Math.log(cols2 / rows2)) - (cols2 >= rows2 ? 0.05 : 0);
    const score = waste * 1e3 + shape;
    if (score < best.score) best = { cols: cols2, rows: rows2, score };
  }
  return { cols: best.cols, rows: best.rows, frames };
}
function planSheetSize(grid, frameSize, provider) {
  const qwen = provider === "qwen";
  const maxSide = qwen ? 2048 : 1024;
  const minSide = qwen ? 512 : 512;
  const longest = Math.max(grid.cols, grid.rows);
  let cell = Math.floor(Math.floor(maxSide / longest) / 32) * 32;
  const floor = Math.ceil(Math.max(frameSize * 2, 256) / 32) * 32;
  if (cell < floor && cell * longest < maxSide) cell = Math.min(floor, Math.floor(maxSide / longest));
  while (cell * grid.rows < minSide || cell * grid.cols < minSide) cell += 32;
  const width = cell * grid.cols;
  const height = cell * grid.rows;
  const note = `${grid.cols}x${grid.rows} cells of ${cell}px -> ${width}x${height}` + (width > maxSide || height > maxSide ? ` (over the ${maxSide}px limit; the endpoint may resize)` : "");
  return { size: `${width}x${height}`, width, height, cell, note };
}
function measureAlpha2(image, floor) {
  const { data, width, height } = image;
  const total = width * height;
  let zero = 0;
  let veil = 0;
  let fringe = 0;
  const low = [];
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const a = at(data, i + 3);
    if (a === 0) zero++;
    else if (a < floor) {
      veil++;
      low.push(a);
      if (low.length > 65536) low.shift();
    } else if (a < 200) {
      const r = at(data, i);
      const g = at(data, i + 1);
      const b = at(data, i + 2);
      if (Math.min(r, g, b) > 235) fringe++;
    }
  }
  low.sort((a, b) => a - b);
  const median2 = low.length === 0 ? 0 : low[Math.floor(low.length / 2)] ?? 0;
  return {
    backgroundFraction: (zero + veil) / total,
    zeroFraction: zero / total,
    veilMedian: median2,
    veilFraction: veil / total,
    fringeFraction: fringe / total
  };
}
function cleanAlpha(image, opts) {
  const { data, width, height } = image;
  const out = new Uint8Array(data);
  const stats = measureAlpha2(image, opts.floor);
  let floored = 0;
  let defringed = 0;
  for (let p = 0; p < width * height; p++) {
    const i = p * 4;
    const a = at(out, i + 3);
    if (a < opts.floor) {
      if (a > 0) floored++;
      put(out, i, 0);
      put(out, i + 1, 0);
      put(out, i + 2, 0);
      put(out, i + 3, 0);
      continue;
    }
    if (opts.defringe && a < 200) {
      const r = at(out, i);
      const g = at(out, i + 1);
      const b = at(out, i + 2);
      if (Math.min(r, g, b) > 235) {
        put(out, i + 3, 0);
        defringed++;
      }
    }
  }
  return { image: { data: out, width, height }, stats, floored, defringed };
}
function sliceSheet(image, grid) {
  const cellWidth = Math.floor(image.width / grid.cols);
  const cellHeight = Math.floor(image.height / grid.rows);
  const frames = [];
  const empty = [];
  const clipped = [];
  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      const index = row * grid.cols + col + 1;
      if (index > grid.frames) continue;
      const cell = { x: col * cellWidth, y: row * cellHeight, width: cellWidth, height: cellHeight };
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -1;
      let maxY = -1;
      let ink = 0;
      for (let y = cell.y; y < cell.y + cell.height; y++) {
        for (let x = cell.x; x < cell.x + cell.width; x++) {
          if (at(image.data, (y * image.width + x) * 4 + 3) === 0) continue;
          ink++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      const box = ink === 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
      if (box === null) empty.push(index);
      const touches = box !== null && (box.x === cell.x || box.y === cell.y || box.x + box.width === cell.x + cell.width || box.y + box.height === cell.y + cell.height);
      if (touches) clipped.push(index);
      frames.push({ index, row, col, cell, box, coverage: ink / (cellWidth * cellHeight), clipped: touches });
    }
  }
  return { width: image.width, height: image.height, cellWidth, cellHeight, frames, empty, clipped };
}
function detectColumns(image, rows) {
  const bandHeight = Math.floor(image.height / Math.max(1, rows));
  const minGap = Math.max(2, Math.round(image.width * 8e-3));
  const minRun = Math.max(2, Math.round(image.width * 0.01));
  const perRow = [];
  for (let row = 0; row < Math.max(1, rows); row++) {
    const top = row * bandHeight;
    const bottom = row === rows - 1 ? image.height : top + bandHeight;
    const ink = [];
    for (let x = 0; x < image.width; x++) {
      let painted = false;
      for (let y = top; y < bottom && !painted; y++) {
        if (at(image.data, (y * image.width + x) * 4 + 3) !== 0) painted = true;
      }
      ink.push(painted);
    }
    let count = 0;
    let run = 0;
    let gap = 0;
    for (const painted of ink) {
      if (painted) {
        if (gap >= minGap && run >= minRun) count++;
        if (gap >= minGap) run = 0;
        run++;
        gap = 0;
      } else {
        gap++;
      }
    }
    if (run >= minRun) count++;
    perRow.push(count);
  }
  const sorted = [...perRow].sort((a, b) => a - b);
  return { count: sorted[Math.floor(sorted.length / 2)] ?? 0, perRow };
}
function frameSpreadFacts(slice) {
  const bottoms = slice.frames.filter((one) => one.box !== null).map((one) => one.cell.y + one.cell.height - (one.box.y + one.box.height));
  const heights = slice.frames.filter((one) => one.box !== null).map((one) => one.box.height);
  const widths = slice.frames.filter((one) => one.box !== null).map((one) => one.box.width);
  const span = (values) => values.length === 0 ? 0 : Math.max(...values) - Math.min(...values);
  return { baselineSpread: span(bottoms), heightSpread: span(heights), widthSpread: span(widths) };
}
function crop(image, box) {
  const out = new Uint8Array(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) {
    const from = ((box.y + y) * image.width + box.x) * 4;
    out.set(image.data.subarray(from, from + box.width * 4), y * box.width * 4);
  }
  return { data: out, width: box.width, height: box.height };
}
function resampleNearest(image, width, height) {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(image.height - 1, Math.floor((y + 0.5) * image.height / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(image.width - 1, Math.floor((x + 0.5) * image.width / width));
      const from = (sy * image.width + sx) * 4;
      const to = (y * width + x) * 4;
      out[to] = at(image.data, from);
      out[to + 1] = at(image.data, from + 1);
      out[to + 2] = at(image.data, from + 2);
      out[to + 3] = at(image.data, from + 3);
    }
  }
  return { data: out, width, height };
}
function snapScale(raw) {
  if (raw >= 1) return 1;
  for (const candidate of [0.75, 2 / 3, 0.5, 0.4, 1 / 3, 0.3, 0.25]) {
    if (candidate <= raw) return candidate;
  }
  return 1 / Math.ceil(1 / raw);
}
function composeFrames(image, slice, opts) {
  const { frameSize, margin } = opts;
  const usable = slice.frames.filter((one) => one.box !== null);
  const maxWidth = Math.max(...usable.map((one) => one.box.width));
  const maxHeight = Math.max(...usable.map((one) => one.box.height));
  const heights = usable.map((one) => one.box.height).sort((a, b) => a - b);
  const widths = usable.map((one) => one.box.width).sort((a, b) => a - b);
  const medianHeight = heights.length === 0 ? 0 : heights[Math.floor(heights.length / 2)] ?? 0;
  const medianWidth = widths.length === 0 ? 0 : widths[Math.floor(widths.length / 2)] ?? 0;
  const target = opts.targetHeight !== void 0 && opts.targetHeight > 0 ? opts.targetHeight : 0;
  const normalize = opts.normalize === "height" && medianHeight > 0;
  const base = normalize ? Math.max(1, Math.max(medianHeight, medianWidth) * 1.15) : Math.max(1, Math.max(maxWidth, maxHeight));
  const raw = Math.min(1, (frameSize - 2 * margin) / base);
  const scale = target > 0 && normalize ? Number((target / Math.max(1, medianHeight)).toFixed(4)) : snapScale(raw);
  const frames = [];
  const overflow = [];
  const scales = [];
  for (const frame of slice.frames) {
    const canvas = { data: new Uint8Array(frameSize * frameSize * 4), width: frameSize, height: frameSize };
    if (frame.box === null) {
      frames.push({ index: frame.index, image: canvas, box: null, bottom: -1, anchor: -1, scaled: false });
      continue;
    }
    const fit = (frameSize - 2 * margin) / Math.max(1, frame.box.width, frame.box.height);
    const factor = Math.min(
      normalize ? scale * clamp(medianHeight / frame.box.height, 0.85, 1.15) : scale,
      fit
    );
    scales.push(Number(factor.toFixed(4)));
    const cropped = crop(image, frame.box);
    const width = Math.max(1, Math.round(frame.box.width * factor));
    const height = Math.max(1, Math.round(frame.box.height * factor));
    const scaled = resampleNearest(cropped, width, height);
    const anchorX = opts.align === "none" ? Math.round((frame.box.x - frame.cell.x) * factor) : opts.align === "bbox-center" ? frame.box.width / 2 : feetCentroid(frame.box, image);
    const targetCenter = frameSize / 2;
    const top = frameSize - margin - height;
    const left = clamp(Math.round(targetCenter - anchorX * factor), 0, Math.max(0, frameSize - width));
    if (width > frameSize) overflow.push(frame.index);
    for (let y = 0; y < height; y++) {
      canvas.data.set(scaled.data.subarray(y * width * 4, (y + 1) * width * 4), ((top + y) * frameSize + left) * 4);
    }
    let bottom = -1;
    let sum = 0;
    let count = 0;
    for (let y = frameSize - 1; y >= 0 && bottom === -1; y--) {
      for (let x = 0; x < frameSize; x++) {
        if (at(canvas.data, (y * frameSize + x) * 4 + 3) !== 0) {
          bottom = y;
          break;
        }
      }
    }
    for (let y = bottom; y >= Math.max(0, bottom - 3); y--) {
      for (let x = 0; x < frameSize; x++) {
        if (at(canvas.data, (y * frameSize + x) * 4 + 3) !== 0) {
          sum += x;
          count++;
        }
      }
    }
    frames.push({
      index: frame.index,
      image: canvas,
      box: { x: left, y: top, width, height },
      bottom,
      anchor: count === 0 ? -1 : sum / count,
      scaled: factor !== 1
    });
  }
  return { scale, targetHeight: target > 0 && normalize ? target : null, scales, frameSize, margin, frames, overflow };
}
function feetCentroid(box, image) {
  const rows = Math.max(2, Math.round(box.height * 0.12));
  const from = box.y + box.height - rows;
  let sum = 0;
  let count = 0;
  for (let y = from; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      if (at(image.data, (y * image.width + x) * 4 + 3) !== 0) {
        sum += x - box.x;
        count++;
      }
    }
  }
  return count === 0 ? box.width / 2 : sum / count;
}
function packAtlas(frames, frameSize) {
  const width = frameSize * Math.max(1, frames.length);
  const out = { data: new Uint8Array(width * frameSize * 4), width, height: frameSize };
  for (const [i, frame] of frames.entries()) {
    for (let y = 0; y < frameSize; y++) {
      const from = y * frameSize * 4;
      out.data.set(frame.image.data.subarray(from, from + frameSize * 4), (y * width + i * frameSize) * 4);
    }
  }
  return out;
}
function compositeOver(dst, src, x, y) {
  for (let sy = 0; sy < src.height; sy++) {
    const dy = y + sy;
    if (dy < 0 || dy >= dst.height) continue;
    for (let sx = 0; sx < src.width; sx++) {
      const dx = x + sx;
      if (dx < 0 || dx >= dst.width) continue;
      const si = (sy * src.width + sx) * 4;
      const di = (dy * dst.width + dx) * 4;
      const sa = at(src.data, si + 3);
      if (sa === 0) continue;
      const da = at(dst.data, di + 3);
      const alpha = sa / 255;
      const outAlpha = alpha + da / 255 * (1 - alpha);
      if (outAlpha === 0) continue;
      for (let k = 0; k < 3; k++) {
        const value = (at(src.data, si + k) * alpha + at(dst.data, di + k) * (da / 255) * (1 - alpha)) / outAlpha;
        put(dst.data, di + k, Math.round(clamp(value, 0, 255)));
      }
      put(dst.data, di + 3, Math.round(outAlpha * 255));
    }
  }
}
function contactSheet(frames, frameSize, opts = {}) {
  const tile = opts.tile ?? 8;
  const gap = opts.gap ?? 6;
  const columns = Math.max(1, opts.columns ?? Math.min(6, frames.length));
  const rows = Math.ceil(frames.length / columns);
  const width = columns * frameSize + (columns + 1) * gap;
  const height = rows * frameSize + (rows + 1) * gap;
  const out = { data: new Uint8Array(width * height * 4), width, height };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dark = (Math.floor(x / tile) + Math.floor(y / tile)) % 2 === 0;
      const shade = dark ? 210 : 240;
      const i = (y * width + x) * 4;
      put(out.data, i, shade);
      put(out.data, i + 1, shade);
      put(out.data, i + 2, shade);
      put(out.data, i + 3, 255);
    }
  }
  for (const [i, frame] of frames.entries()) {
    const col = i % columns;
    const row = Math.floor(i / columns);
    compositeOver(out, frame.image, gap + col * (frameSize + gap), gap + row * (frameSize + gap));
  }
  return out;
}
function alphaIoU(a, b, fromRow = 0, toRow = Infinity) {
  let intersection = 0;
  let union = 0;
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height, toRow);
  for (let y = Math.max(0, fromRow); y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ia = (y * a.width + x) * 4 + 3;
      const ib = (y * b.width + x) * 4 + 3;
      const inA = at(a.data, ia) !== 0;
      const inB = at(b.data, ib) !== 0;
      if (inA && inB) intersection++;
      if (inA || inB) union++;
    }
  }
  return union === 0 ? 0 : intersection / union;
}
function frameConsistency(frames) {
  let min = 1;
  let total = 0;
  let bodyMin = 1;
  let bodyTotal = 0;
  let pairs = 0;
  let worst = null;
  for (let i = 0; i < frames.length; i++) {
    for (let j = i + 1; j < frames.length; j++) {
      const a = frames[i];
      const b = frames[j];
      if (a === void 0 || b === void 0) continue;
      const score = alphaIoU(a, b);
      const body = alphaIoU(a, b, 0, Math.floor(a.height * 0.55));
      total += score;
      bodyTotal += body;
      pairs++;
      if (score < min) {
        min = score;
        worst = [i + 1, j + 1];
      }
      if (body < bodyMin) bodyMin = body;
    }
  }
  return pairs === 0 ? { min: 1, mean: 1, worst: null, bodyMin: 1, bodyMean: 1 } : { min, mean: total / pairs, worst, bodyMin, bodyMean: bodyTotal / pairs };
}
function stemFor(name, fallback) {
  const text2 = (name ?? "").trim();
  const cleaned = text2.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 48) : fallback;
}
function flipHorizontal(image) {
  const { width, height, data } = image;
  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = (y * width + (width - 1 - x)) * 4;
      out[to] = at(data, from);
      out[to + 1] = at(data, from + 1);
      out[to + 2] = at(data, from + 2);
      out[to + 3] = at(data, from + 3);
    }
  }
  return { data: out, width, height };
}
function packAtlasRows(rows, frameSize) {
  const columns = Math.max(1, ...rows.map((row) => row.frames.length));
  const width = frameSize * columns;
  const height = frameSize * Math.max(1, rows.length);
  const out = { data: new Uint8Array(width * height * 4), width, height };
  const placed = [];
  for (const [rowIndex, row] of rows.entries()) {
    const y = rowIndex * frameSize;
    for (const [colIndex, frame] of row.frames.entries()) {
      if (frame.image.width !== frameSize || frame.image.height !== frameSize) {
        throw new Error(`atlas: ${row.name} frame ${colIndex + 1} is not ${frameSize}px; compose it first`);
      }
      for (let y2 = 0; y2 < frameSize; y2++) {
        const from = y2 * frameSize * 4;
        out.data.set(
          frame.image.data.subarray(from, from + frameSize * 4),
          ((y + y2) * width + colIndex * frameSize) * 4
        );
      }
    }
    placed.push({ name: row.name, y, frames: row.frames.length });
  }
  return { image: out, rows: placed, columns };
}
function inkMetrics(frame) {
  const { width, height, data } = frame;
  let top = -1;
  let bottom = -1;
  let left = width;
  let right = -1;
  let ink = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (at(data, (y * width + x) * 4 + 3) === 0) continue;
      ink++;
      if (top === -1) top = y;
      bottom = y;
      if (x < left) left = x;
      if (x > right) right = x;
    }
  }
  if (ink === 0) return { height: 0, width: 0, bottom: -1, foot: -1, coverage: 0 };
  let sum = 0;
  let count = 0;
  for (let y = Math.max(0, bottom - 3); y <= bottom; y++) {
    for (let x = 0; x < width; x++) {
      if (at(data, (y * width + x) * 4 + 3) === 0) continue;
      sum += x;
      count++;
    }
  }
  return {
    height: bottom - top + 1,
    width: right - left + 1,
    bottom,
    foot: count === 0 ? -1 : Number((sum / count).toFixed(2)),
    coverage: Number((ink / (width * height)).toFixed(4))
  };
}
function frameOutliers(frames, opts = {}) {
  const widthTolerance = opts.widthTolerance ?? 0.22;
  const heightTolerance = opts.heightTolerance ?? 0.12;
  const minWidth = opts.minWidth ?? 8;
  const drawn = frames.filter((frame) => frame.box !== null);
  if (drawn.length < 3) return [];
  const median2 = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] ?? 0;
  };
  const medianHeight = median2(drawn.map((frame) => frame.box.height));
  const medianWidth = median2(drawn.map((frame) => frame.box.width));
  if (medianHeight === 0 || medianWidth === 0) return [];
  const out = [];
  for (const frame of drawn) {
    const { width, height } = frame.box;
    const narrow = width < medianWidth * (1 - widthTolerance) && width >= minWidth;
    const tall = height > medianHeight * (1 + heightTolerance);
    const short = height < medianHeight * (1 - heightTolerance);
    if (!narrow && !tall && !short) continue;
    const kind = narrow && (tall || short) ? "both" : narrow ? "narrow" : tall ? "tall" : "short";
    out.push({ index: frame.index, kind, height, width, medianHeight, medianWidth });
  }
  return out;
}
function loopFacts(frames, opts = {}) {
  const repeatAbove = opts.repeatAbove ?? 0.97;
  if (frames.length === 0) return { closure: 0, steps: [], minStep: 0, maxStep: 0, repeats: [] };
  const steps = [];
  const repeats = [];
  for (let i = 0; i < frames.length; i++) {
    const a = frames[i];
    const b = frames[(i + 1) % frames.length];
    if (a === void 0 || b === void 0) continue;
    const score = alphaIoU(a, b);
    if (i + 1 < frames.length) {
      steps.push(Number(score.toFixed(3)));
      if (score >= repeatAbove) repeats.push([i + 1, i + 2]);
    }
  }
  const closurePair = frames.length > 1 && frames[0] !== void 0 && frames[frames.length - 1] !== void 0 ? [frames[frames.length - 1], frames[0]] : null;
  const closure = closurePair === null ? 1 : alphaIoU(closurePair[0], closurePair[1]);
  return {
    closure: Number(closure.toFixed(3)),
    steps,
    minStep: steps.length === 0 ? 0 : Math.min(...steps),
    maxStep: steps.length === 0 ? 0 : Math.max(...steps),
    repeats
  };
}

// src/core/directions.ts
var DIRECTIONS = {
  down: {
    name: "down",
    label: "\u671D\u4E0B\uFF08\u9762\u5411\u955C\u5934\uFF09",
    facing: "\u4ECE\u6B63\u524D\u65B9\u5E73\u89C6\u89D2\u8272\uFF1A\u89D2\u8272\u9762\u671D\u753B\u9762\u4E0B\u65B9\uFF08\u671D\u5411\u955C\u5934\uFF09\uFF0C\u80FD\u770B\u5230\u6B63\u8138\u3001\u80F8\u53E3\u4E0E\u4E24\u53EA\u811A\u7684\u524D\u4FA7"
  },
  up: {
    name: "up",
    label: "\u671D\u4E0A\uFF08\u80CC\u5BF9\u955C\u5934\uFF09",
    facing: "\u4ECE\u6B63\u540E\u65B9\u5E73\u89C6\u89D2\u8272\uFF1A\u89D2\u8272\u9762\u671D\u753B\u9762\u4E0A\u65B9\uFF08\u80CC\u5BF9\u955C\u5934\uFF09\uFF0C\u53EA\u80FD\u770B\u5230\u540E\u8111\u3001\u540E\u80CC\u4E0E\u811A\u540E\u8DDF"
  },
  left: {
    name: "left",
    label: "\u671D\u5DE6\uFF08\u6B63\u4FA7\u9762\uFF09",
    facing: "\u4ECE\u89D2\u8272\u6B63\u5DE6\u4FA7\u5E73\u89C6\uFF1A\u89D2\u8272\u9762\u671D\u753B\u9762\u5DE6\u65B9\uFF0C\u6B63\u4FA7\u9762\u526A\u5F71\uFF0C\u624B\u81C2\u4E0E\u817F\u4E00\u524D\u4E00\u540E\uFF0C\u9F3B\u5C16\u671D\u5DE6"
  },
  right: {
    name: "right",
    label: "\u671D\u53F3\uFF08\u6B63\u4FA7\u9762\uFF09",
    facing: "\u4ECE\u89D2\u8272\u6B63\u53F3\u4FA7\u5E73\u89C6\uFF1A\u89D2\u8272\u9762\u671D\u753B\u9762\u53F3\u65B9\uFF0C\u6B63\u4FA7\u9762\u526A\u5F71\uFF0C\u624B\u81C2\u4E0E\u817F\u4E00\u524D\u4E00\u540E\uFF0C\u9F3B\u5C16\u671D\u53F3"
  }
};
var ALL_DIRECTIONS = ["down", "left", "right", "up"];
var DIRECTION_SETS = {
  "4": ALL_DIRECTIONS
};
function isDirection(value) {
  return value === "down" || value === "up" || value === "left" || value === "right";
}
function parseDirections(input) {
  if (input === void 0) return [];
  const names = typeof input === "string" ? [input] : input;
  if (names.length === 0) return [];
  const wanted = /* @__PURE__ */ new Set();
  for (const raw of names) {
    const name = String(raw).trim().toLowerCase();
    const set = DIRECTION_SETS[name];
    if (set !== void 0) {
      for (const one of set) wanted.add(one);
      continue;
    }
    if (!isDirection(name)) {
      throw new Error(
        `directions: ${JSON.stringify(raw)} is not a facing (use down, up, left, right, or "4" for all four)`
      );
    }
    wanted.add(name);
  }
  return ALL_DIRECTIONS.filter((one) => wanted.has(one));
}
function planDirectionWork(directions, opts = {}) {
  const mirrorRight = opts.mirrorRight !== false;
  if (directions.length === 0) return { draw: [], mirror: [] };
  const draw = [];
  const mirror = [];
  const mirrorsRight = mirrorRight && directions.includes("left") && directions.includes("right");
  for (const one of directions) {
    if (mirrorsRight && one === "right") mirror.push({ from: "left", to: "right" });
    else draw.push(one);
  }
  return { draw, mirror };
}

// src/core/gif.ts
var import_gifenc = __toESM(require_gifenc(), 1);
var { GIFEncoder, applyPalette, quantize } = import_gifenc.default;
function gifDelayMs(fps) {
  const rate = Number.isFinite(fps) && fps > 0 ? fps : 12;
  return Math.max(20, Math.round(1e3 / rate));
}
function encodeGif(frames, opts = {}) {
  if (frames.length === 0) throw new Error("gif: no frames to animate");
  const first = frames[0];
  if (first === void 0) throw new Error("gif: no frames to animate");
  const width = first.width;
  const height = first.height;
  for (const [i, frame] of frames.entries()) {
    if (frame.width !== width || frame.height !== height) {
      throw new Error(
        `gif: frame ${i + 1} is ${frame.width}x${frame.height}, but frame 1 is ${width}x${height}; a GIF needs one canvas`
      );
    }
  }
  const delay = opts.delayMs ?? gifDelayMs(12);
  const maxColors = Math.max(2, Math.min(opts.maxColors ?? 255, 255));
  const stride = width * height * 4;
  const all = new Uint8Array(stride * frames.length);
  for (const [i, frame] of frames.entries()) all.set(frame.data.subarray(0, stride), i * stride);
  const palette = quantize(all, maxColors, { format: "rgba4444", oneBitAlpha: 1 });
  const transparentIndex = palette.findIndex((entry) => (entry[3] ?? 255) === 0);
  const transparent = transparentIndex >= 0;
  const gif = GIFEncoder();
  for (const [i, frame] of frames.entries()) {
    const index = applyPalette(frame.data.subarray(0, stride), palette, "rgba4444");
    gif.writeFrame(index, width, height, {
      ...i === 0 ? { palette } : {},
      delay,
      repeat: 0,
      ...transparent ? { transparent: true, transparentIndex } : {}
    });
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}

// src/core/engine.ts
function frameLabel(prefix, index, frames) {
  const width = Math.max(2, String(frames).length);
  return `${prefix}_${String(index).padStart(width, "0")}`;
}
function buildEngineAtlas(input) {
  const frames = {};
  const tags = [];
  let flat = 0;
  for (const [rowIndex, row] of input.rows.entries()) {
    const y = rowIndex * input.frameSize;
    tags.push({ name: row.tag, from: flat, to: flat + Math.max(0, row.frames - 1), direction: "forward" });
    for (let col = 0; col < row.frames; col++) {
      const name = frameLabel(row.tag, col + 1, Math.max(1, row.frames));
      frames[name] = {
        frame: { x: col * input.frameSize, y, w: input.frameSize, h: input.frameSize },
        rotated: false,
        trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w: input.frameSize, h: input.frameSize },
        sourceSize: { w: input.frameSize, h: input.frameSize },
        pivot: { x: 0.5, y: 1 }
      };
      flat++;
    }
  }
  return {
    frames,
    meta: {
      app: input.app,
      version: input.version,
      image: input.image,
      format: "RGBA8888",
      size: { w: input.width, h: input.height },
      scale: "1",
      frameTags: tags
    }
  };
}
function engineRowsFor(action, rows) {
  const name = action.trim() === "" ? "frame" : action.trim();
  return rows.map((row) => ({ tag: `${name}_${row.name}`, frames: row.frames }));
}

// src/core/report.ts
var percent = (value) => `${(value * 100).toFixed(value < 0.01 ? 2 : 1)}%`;
var gridText = (grid) => `${grid.cols}\xD7${grid.rows}\uFF08${grid.frames} \u5E27\uFF09`;
var median = (values) => {
  const sorted = values.filter((value) => value > 0).sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};
function facingRow(direction) {
  const frames = direction.frames.map((frame) => frame.metrics);
  const height = median(frames.map((one) => one.height));
  const width = median(frames.map((one) => one.width));
  const coverage = median(frames.map((one) => Math.round(one.coverage * 1e3)));
  const outliers = direction.outliers.length === 0 ? "\u2014" : direction.outliers.map((one) => `\u7B2C ${one.index} \u5E27`).join("\u3001");
  return `| ${direction.direction} | ${height === 0 ? "\u2014" : String(height)} | ${width === 0 ? "\u2014" : String(width)} | ${(coverage / 10).toFixed(1)}% | ${percent(direction.loop.closure)} | ${outliers} |`;
}
function frameTable(direction) {
  const lines = [
    "| \u5E27 | \u5E95\u8FB9 y | \u811A\u4F4D x | \u9AD8 | \u5BBD | \u8986\u76D6 |",
    "| --- | --- | --- | --- | --- | --- |"
  ];
  for (const frame of direction.frames) {
    const m = frame.metrics;
    lines.push(
      `| ${frame.index} | ${m.bottom < 0 ? "\u2014" : String(m.bottom)} | ${m.foot < 0 ? "\u2014" : m.foot.toFixed(1)} | ${m.height === 0 ? "\u2014" : String(m.height)} | ${m.width === 0 ? "\u2014" : String(m.width)} | ${percent(m.coverage)} |`
    );
  }
  return lines;
}
function buildSheetReport(input) {
  const lines = [];
  lines.push(`# \u7CBE\u7075\u56FE\u96C6\u62A5\u544A \u2014 ${input.name}`, "");
  lines.push(
    `- \u6A21\u578B\uFF1A\`${input.provider}\` / \`${input.model}\``,
    `- \u52A8\u4F5C\u811A\u672C\uFF1A${input.action === null ? "\u65E0\uFF08\u81EA\u7531\u53D1\u6325\uFF09" : `\`${input.action}\``}`,
    `- \u6BCF\u5E27\u753B\u5E03\uFF1A${input.frameSize}px\uFF0C\u5BF9\u9F50 \`${input.align}\`\uFF0C\u7F29\u653E\u5F52\u4E00 \`${input.normalize}\`\uFF0C\u900F\u660E\u9608\u503C ${input.alphaFloor}`,
    `- \u65B9\u5411\uFF1A${input.directions.length === 0 ? "\u5355\u4E2A" : input.directions.map((one) => one.direction).join(" / ")}`,
    `- \u8BA1\u8D39\u8C03\u7528\uFF1A${input.calls} \u6B21\uFF08\u955C\u50CF\u5F97\u5230\u7684\u65B9\u5411\u4E0D\u989D\u5916\u8C03\u7528\uFF09`,
    ""
  );
  for (const direction of input.directions) {
    const title = direction.direction === "single" ? "## \u56FE\u96C6" : `## \u65B9\u5411 ${direction.direction} \u2014 ${direction.label}`;
    lines.push(title, "");
    const how = direction.mirrored ? `\u7531\u53E6\u4E00\u65B9\u5411\u6C34\u5E73\u955C\u50CF\u5F97\u5230\uFF0C\u6CA1\u6709\u989D\u5916\u8C03\u7528${direction.source === null ? "" : `\uFF08\u6E90\u6587\u4EF6 \`${direction.source}\`\uFF09`}` : direction.source === null ? "\u7531\u6A21\u578B\u76F4\u63A5\u7ED8\u5236" : `\u7531\u6A21\u578B\u76F4\u63A5\u7ED8\u5236\uFF08\u539F\u59CB\u7B54\u6848 \`${direction.source}\`\uFF09`;
    lines.push(`- \u7F51\u683C\uFF1A${gridText(direction.grid)}\uFF1B${how}`);
    lines.push(
      `- \u6296\u52A8\uFF08\u5408\u6210\u524D\uFF0Csheet \u50CF\u7D20\uFF09\uFF1A\u57FA\u7EBF ${direction.spreads.baseline}px / \u8EAB\u9AD8 ${direction.spreads.height}px / \u5BBD\u5EA6 ${direction.spreads.width}px`
    );
    lines.push(
      `- \u5E27\u95F4\u91CD\u53E0\uFF1A\u6700\u5DEE ${percent(direction.consistency.min)}` + (direction.consistency.worst === null ? "" : `\uFF08\u7B2C ${direction.consistency.worst.join("\u3001")} \u5E27\uFF09`) + `\uFF0C\u5E73\u5747 ${percent(direction.consistency.mean)}\uFF1B\u4E0A\u534A\u8EAB\u6700\u5DEE ${percent(direction.consistency.bodyMin)}`
    );
    lines.push(
      `- \u5FAA\u73AF\uFF1A\u9996\u5C3E\u95ED\u5408 ${percent(direction.loop.closure)}\uFF0C\u76F8\u90BB\u6B65\u8FDB ${direction.loop.minStep.toFixed(2)}\u2013${direction.loop.maxStep.toFixed(2)}` + (direction.loop.repeats.length === 0 ? "\uFF0C\u6CA1\u6709\u51E0\u4E4E\u91CD\u590D\u7684\u76F8\u90BB\u5E27" : `\uFF0C\u51E0\u4E4E\u91CD\u590D\u7684\u76F8\u90BB\u5E27\uFF1A${direction.loop.repeats.map((pair) => pair.join("-")).join("\u3001")}`)
    );
    if (direction.outliers.length > 0) {
      lines.push(
        "- \u79BB\u7FA4\u5E27\uFF1A" + direction.outliers.map(
          (one) => `\u7B2C ${one.index} \u5E27 ${one.width}\xD7${one.height}\uFF08\u672C\u65B9\u5411\u4E2D\u4F4D ${one.medianWidth}\xD7${one.medianHeight}\uFF0C${one.kind}\uFF09`
        ).join("\uFF1B")
      );
    }
    for (const fix of direction.fixes) lines.push(`- \u5DF2\u4FEE\u8865\uFF1A${fix}`);
    lines.push("", ...frameTable(direction), "");
    if (direction.warnings.length > 0) {
      lines.push("\u8FD9\u4E00\u65B9\u5411\u7684\u95EE\u9898\uFF1A", "");
      for (const warning of direction.warnings) lines.push(`- ${warning}`);
      lines.push("");
    }
  }
  if (input.palette !== null) {
    const one = input.palette;
    lines.push("## \u8272\u677F", "");
    lines.push(
      `- \u6574\u6279 ${one.frames} \u5E27\u5171\u7528\u4E00\u5957 ${one.colors} \u8272\u8272\u677F\uFF08\u8981\u6C42 ${one.requested} \u8272\u4EE5\u5185\uFF09\u3002`,
      `- \u539F\u56FE\u6709 ${one.before} \u79CD\u989C\u8272\uFF1B${percent(one.movedFraction)} \u7684\u4E0D\u900F\u660E\u50CF\u7D20\u88AB\u6539\u5230\u6700\u8FD1\u90BB\u8272\uFF0C\u5355\u901A\u9053\u6700\u5927\u4F4D\u79FB ${one.maxShift}/255\u3002`,
      "- \u900F\u660E\u5EA6\u4E0D\u53D8\uFF1Aalpha \u4E3A 0 \u7684\u50CF\u7D20\u4E00\u4E2A\u6CA1\u52A8\uFF0C\u6240\u4EE5\u5E27\u7684\u8F6E\u5ED3\u4E0E\u5BF9\u9F50\u4E0D\u53D7\u5F71\u54CD\u3002",
      ""
    );
  }
  if (input.directions.length > 1) {
    lines.push("## \u8DE8\u65B9\u5411\u4E00\u81F4\u6027", "");
    if (input.harmonize !== null) {
      lines.push(
        `- \u56DB\u4E2A\u65B9\u5411\u7EDF\u4E00\u5F52\u4E00\u8EAB\u9AD8\uFF1A**${input.harmonize.targetHeight}px**\uFF08\u53D6\u81EA ${input.harmonize.source} \u65B9\u5411\uFF09\uFF0C\u6240\u4EE5\u56DB\u884C\u662F\u540C\u4E00\u4E2A\u89D2\u8272\u540C\u4E00\u4E2A\u5927\u5C0F\uFF1B\u5173\u6389 harmonize \u65F6\u6BCF\u4E2A\u65B9\u5411\u53EA\u4F1A\u6309\u81EA\u5DF1\u7684\u753B\u5E03\u7F29\u653E\u3002`
      );
    } else {
      lines.push("- \u6CA1\u6709\u7EDF\u4E00\u8EAB\u9AD8\uFF08harmonize \u5173\u6389\u4E86\u6216\u53EA\u6709\u4E00\u4E2A\u65B9\u5411\uFF09\uFF0C\u6BCF\u884C\u6309\u81EA\u5DF1\u7684\u753B\u5E03\u7F29\u653E\uFF0C\u884C\u4E0E\u884C\u4E4B\u95F4\u53EF\u80FD\u5927\u5C0F\u4E0D\u4E00\u3002");
    }
    lines.push("", "| \u65B9\u5411 | \u5E27\u9AD8\u4E2D\u4F4D | \u5E27\u5BBD\u4E2D\u4F4D | \u8986\u76D6\u7387\u4E2D\u4F4D | \u9996\u5C3E\u95ED\u5408 | \u79BB\u7FA4\u5E27 |", "| --- | --- | --- | --- | --- | --- |");
    for (const direction of input.directions) lines.push(facingRow(direction));
    lines.push("");
  }
  if (input.warnings.length > 0) {
    lines.push("## \u6574\u6279\u7684\u95EE\u9898", "");
    for (const warning of input.warnings) lines.push(`- ${warning}`);
    lines.push("");
  }
  lines.push("## \u6587\u4EF6", "");
  for (const file of input.files) lines.push(`- \`${file}\``);
  lines.push("");
  lines.push(
    "## \u600E\u4E48\u7528",
    "",
    "- \u56FE\u96C6 PNG + `-atlas.json`\uFF1A\u4E00\u884C\u52A8\u4F5C\u5373\u4E00\u5F20\u7EB9\u7406\uFF0C\u6309 JSON \u91CC\u7684 `x/width` \u5207\u5E27\uFF1B\u56DB\u65B9\u5411\u65F6\u6BCF\u884C\u4E00\u4E2A\u65B9\u5411\u3002",
    "- `-phaser.json`\uFF1ATexturePacker\uFF08JSON Hash\uFF09\u683C\u5F0F\uFF0CPhaser / PixiJS / TexturePacker \u76F4\u63A5\u8BFB\uFF1B`frameTags` \u6BCF\u6BB5\u662F\u4E00\u4E2A\u65B9\u5411\u7684\u52A8\u4F5C\u3002",
    "- `-anim-*.gif`\uFF1A\u53EA\u662F\u7ED9\u4EBA\u770B\u7684\u5FAA\u73AF\u9884\u89C8\uFF0C\u522B\u76F4\u63A5\u585E\u8FDB\u6E38\u620F\uFF08GIF \u53EA\u6709 1 \u4F4D\u900F\u660E\uFF09\u3002",
    "- `frames/` \u4E0B\u7684\u5355\u5E27\uFF1A\u9700\u8981\u9010\u5E27\u4FEE\u67D0\u4E00\u5F20\u65F6\u6539\u8FD9\u91CC\uFF0C\u518D\u6309\u540C\u540D atlas.json \u91CD\u65B0\u6253\u5305\u3002",
    ""
  );
  return `${lines.join("\n")}
`;
}

// src/core/sheet-run.ts
import { mkdir as mkdir3, readFile as readFile4, writeFile as writeFile3 } from "node:fs/promises";
import path7 from "node:path";

// src/core/palette.ts
var import_gifenc2 = __toESM(require_gifenc(), 1);
function distance(r, g, b, colour) {
  const dr = r - (colour[0] ?? 0);
  const dg = g - (colour[1] ?? 0);
  const db = b - (colour[2] ?? 0);
  return dr * dr + dg * dg + db * db;
}
function sharePalette(frames, maxColors) {
  if (!Number.isFinite(maxColors) || maxColors < 2) {
    throw new Error(`palette: maxColors must be at least 2, got ${String(maxColors)}`);
  }
  if (frames.length === 0) throw new Error("palette: nothing to quantize");
  const seen2 = [];
  for (const frame of frames) {
    const data = frame.data;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3] ?? 0;
      if (alpha === 0) continue;
      seen2.push(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0, 255);
    }
  }
  if (seen2.length === 0) {
    return {
      frames: frames.map((frame) => ({ ...frame, data: new Uint8Array(frame.data) })),
      palette: [],
      facts: { requested: maxColors, colors: 0, before: 0, movedFraction: 0, maxShift: 0, frames: frames.length }
    };
  }
  const sample2 = Uint8Array.from(seen2);
  const palette = import_gifenc2.default.quantize(sample2, Math.min(256, maxColors), { format: "rgba4444", oneBitAlpha: false });
  let moved = 0;
  let maxShift = 0;
  let opaque = 0;
  const out = frames.map((frame) => {
    const data = new Uint8Array(frame.data);
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3] ?? 0;
      if (alpha === 0) continue;
      opaque++;
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      let best = 0;
      let bestDistance = Infinity;
      for (let k = 0; k < palette.length; k++) {
        const d = distance(r, g, b, palette[k] ?? []);
        if (d < bestDistance) {
          bestDistance = d;
          best = k;
        }
      }
      const target = palette[best] ?? [r, g, b];
      const nr = target[0] ?? r;
      const ng = target[1] ?? g;
      const nb = target[2] ?? b;
      if (nr === r && ng === g && nb === b) continue;
      moved++;
      maxShift = Math.max(maxShift, Math.abs(nr - r), Math.abs(ng - g), Math.abs(nb - b));
      data[i] = nr;
      data[i + 1] = ng;
      data[i + 2] = nb;
    }
    return { ...frame, data };
  });
  const before = /* @__PURE__ */ new Set();
  for (let i = 0; i < sample2.length; i += 4) {
    before.add((sample2[i] ?? 0) << 16 | (sample2[i + 1] ?? 0) << 8 | (sample2[i + 2] ?? 0));
  }
  return {
    frames: out,
    palette,
    facts: {
      requested: maxColors,
      colors: palette.length,
      before: before.size,
      movedFraction: opaque === 0 ? 0 : Number((moved / opaque).toFixed(4)),
      maxShift,
      frames: frames.length
    }
  };
}

// src/core/sheet-run.ts
var percent2 = (value) => `${(value * 100).toFixed(value < 0.01 ? 2 : 1)}%`;
async function generateSpriteSheet(req) {
  const frameSize = req.frameSize ?? 128;
  const margin = req.margin ?? 0;
  const alphaFloor = req.alphaFloor ?? 16;
  const align = req.align ?? "bottom-centroid";
  const normalize = req.normalize ?? "height";
  const grid = gridFor(req.frames ?? 8, {
    ...req.layout === void 0 ? {} : { layout: req.layout },
    ...req.cols === void 0 ? {} : { cols: req.cols },
    ...req.rows === void 0 ? {} : { rows: req.rows }
  });
  if (frameSize < 16) throw new Error(`sprite-sheet: frameSize ${frameSize} is too small to be a frame`);
  if (margin * 2 >= frameSize) throw new Error(`sprite-sheet: margin ${margin} leaves no room in a ${frameSize}px frame`);
  const provider = resolve(req.provider);
  const directions = parseDirections(req.directions);
  const work = planDirectionWork(directions, { mirrorRight: req.mirrorRight });
  const poses = req.poses !== void 0 && req.poses.length > 0 ? req.poses : req.action === void 0 ? [] : posesFor(req.action, grid.frames);
  const outDir = path7.resolve(req.outputDir ?? path7.join(process.cwd(), "output"));
  const stem = stemFor(req.name, `sheet-${Date.now().toString(36)}`);
  const dir = path7.join(outDir, stem);
  const framesRoot = path7.join(dir, "frames");
  await mkdir3(framesRoot, { recursive: true });
  const warnings = [];
  let calls = 0;
  let anchor = null;
  let referenceImage = req.referenceImage;
  if (req.anchor === true && referenceImage === void 0) {
    const reference = await provider.generate({
      provider: req.provider,
      prompt: `\u89D2\u8272\u8BBE\u5B9A\u56FE\uFF1A${req.prompt.trim()}\u3002\u5355\u4E2A\u89D2\u8272\uFF0C\u6B63\u4FA7\u9762\u7AD9\u59FF\uFF0C\u5168\u8EAB\u5165\u753B\uFF0C\u5C45\u4E2D\u7B49\u5927\uFF0C\u7EAF\u900F\u660E\u80CC\u666F\uFF0C\u50CF\u7D20\u98CE\u3002`,
      size: "1024x1024",
      transparent: true,
      ...req.model === void 0 ? {} : { model: req.model },
      outputDir: dir
    });
    calls++;
    anchor = reference.files[0] ?? null;
    if (anchor === null) warnings.push("anchor: the character reference call answered no file; the sheet was drawn from text alone");
    else {
      referenceImage = anchor;
      warnings.push(`anchor: the sheet was drawn from ${path7.basename(anchor)} (this is the second billed call)`);
    }
  }
  const plan = req.size === void 0 ? planSheetSize(grid, frameSize, req.provider) : { size: req.size, width: 0, height: 0, cell: 0, note: `requested ${req.size}` };
  const drawRaw = async (one) => {
    const direction = one ?? "single";
    const label = one === null ? "\u56FE\u96C6" : DIRECTIONS[one].label;
    const facing = one === null ? void 0 : DIRECTIONS[one].facing;
    const prompt = buildSheetPrompt(req.prompt, grid, poses, facing);
    const generated = await provider.generate({
      provider: req.provider,
      prompt,
      size: plan.size,
      transparent: true,
      ...req.model === void 0 ? {} : { model: req.model },
      ...referenceImage === void 0 ? {} : { referenceImage },
      outputDir: dir
    });
    calls++;
    const own = [];
    for (const warning of generated.warnings ?? []) own.push(warning);
    const source = generated.files[0];
    if (source === void 0) {
      throw new ProviderError({
        provider: req.provider,
        code: "bad-response",
        message: `${req.provider}: the sheet request answered no file`
      });
    }
    const decoded = await decodePng2(await readFile4(source));
    const cleaned = cleanAlpha(decoded, {
      floor: alphaFloor,
      ...req.defringe === void 0 ? {} : { defringe: req.defringe }
    });
    const found = detectColumns(cleaned.image, grid.rows);
    let used = grid;
    let regrid = null;
    if (found.count >= 2 && found.count !== grid.cols && found.count <= grid.frames) {
      used = { cols: found.count, rows: grid.rows, frames: found.count * grid.rows };
      regrid = { requested: grid.cols, detected: found.perRow };
      own.push(
        `grid: the sheet holds ${found.count} figures per row (${found.perRow.join("/")}), not the ${grid.cols} asked for \u2014 sliced by what is drawn, so ${used.frames} frames rather than ${grid.frames}`
      );
    }
    const slice = sliceSheet(cleaned.image, used);
    return {
      direction,
      label,
      provider: generated.provider,
      model: generated.model,
      source,
      prompt,
      cleaned,
      slice,
      spread: frameSpreadFacts(slice),
      regrid,
      warnings: own
    };
  };
  const finish = async (raw, opts) => {
    const composed = composeFrames(raw.cleaned.image, raw.slice, {
      frameSize,
      margin,
      align,
      normalize,
      ...opts.targetHeight === void 0 ? {} : { targetHeight: opts.targetHeight }
    });
    const outliers = frameOutliers(composed.frames);
    const fixLines = repairOutliers(composed.frames, outliers, opts.repair === true);
    const framesDir = raw.direction === "single" ? framesRoot : path7.join(framesRoot, raw.direction);
    await mkdir3(framesDir, { recursive: true });
    const frameFiles = [];
    const drawnFrames = composed.frames.filter((frame) => frame.box !== null);
    return {
      direction: raw.direction,
      label: raw.label,
      provider: raw.provider,
      model: raw.model,
      mirrored: false,
      source: raw.source,
      prompt: raw.prompt,
      cleaned: raw.cleaned,
      slice: raw.slice,
      spread: raw.spread,
      regrid: raw.regrid,
      composed,
      frames: composed.frames,
      consistency: frameConsistency(drawnFrames.map((frame) => frame.image)),
      loop: loopFacts(drawnFrames.map((frame) => frame.image)),
      outliers,
      fixes: fixLines,
      warnings: raw.warnings,
      gif: null,
      framesDir,
      frameFiles
    };
  };
  const raws = [];
  for (const one of work.draw) raws.push(await drawRaw(one));
  if (directions.length === 0) raws.push(await drawRaw(null));
  const firstRaw = raws[0];
  if (firstRaw === void 0) throw new Error("sprite-sheet: nothing was drawn");
  const natural = composeFrames(firstRaw.cleaned.image, firstRaw.slice, { frameSize, margin, align, normalize });
  const heightsOfFirst = natural.frames.filter((frame) => frame.box !== null).map((frame) => frame.box.height).sort((a, b) => a - b);
  const naturalHeight = heightsOfFirst[Math.floor(heightsOfFirst.length / 2)] ?? 0;
  const harmonize = raws.length > 1 && req.harmonize !== false && naturalHeight > 0;
  const targetHeight = harmonize ? naturalHeight : void 0;
  const sheets = /* @__PURE__ */ new Map();
  for (const raw of raws) {
    sheets.set(raw.direction, await finish(raw, { ...targetHeight === void 0 ? {} : { targetHeight }, repair: req.repairOutliers === true }));
  }
  for (const pair of work.mirror) {
    const from = sheets.get(pair.from);
    if (from === void 0) continue;
    const mirroredFrames = from.frames.map((frame) => ({
      ...frame,
      image: flipHorizontal(frame.image),
      ...frame.box === null ? {} : { box: { ...frame.box, x: frameSize - frame.box.x - frame.box.width } }
    }));
    const framesDir = path7.join(framesRoot, pair.to);
    await mkdir3(framesDir, { recursive: true });
    const frameFiles = [];
    const loop = loopFacts(mirroredFrames.filter((frame) => frame.box !== null).map((frame) => frame.image));
    const mirroredOutliers = frameOutliers(mirroredFrames);
    sheets.set(pair.to, {
      direction: pair.to,
      label: DIRECTIONS[pair.to].label,
      provider: from.provider,
      model: from.model,
      mirrored: true,
      source: from.source,
      prompt: from.prompt,
      cleaned: from.cleaned,
      slice: from.slice,
      spread: from.spread,
      regrid: from.regrid,
      composed: from.composed,
      frames: mirroredFrames,
      consistency: from.consistency,
      loop,
      outliers: mirroredOutliers,
      fixes: from.fixes,
      warnings: [],
      gif: null,
      framesDir,
      frameFiles
    });
  }
  const order = directions.length === 0 ? ["single"] : directions;
  const ordered = order.map((one) => sheets.get(one)).filter((one) => one !== void 0);
  const paletteColors = Number(req.palette ?? 0);
  let shared = null;
  if (paletteColors >= 2) {
    const drawn = ordered.flatMap((one) => one.frames.filter((frame) => frame.box !== null));
    const mapped = sharePalette(drawn.map((frame) => frame.image), paletteColors);
    drawn.forEach((frame, i) => {
      const next = mapped.frames[i];
      if (next !== void 0) frame.image = next;
    });
    shared = mapped.facts;
  }
  for (const one of ordered) {
    for (const frame of one.frames) {
      const prefix = one.direction === "single" ? "" : `${one.direction}-`;
      const name = `${stem}-${prefix}f${String(frame.index).padStart(2, "0")}.png`;
      const file = path7.join(one.framesDir, name);
      await writeFile3(file, await encodePng2(frame.image));
      one.frameFiles.push(file);
    }
  }
  const sheetFiles = [];
  for (const one of ordered) {
    const file = path7.join(dir, `${stem}${one.direction === "single" ? "" : `-${one.direction}`}-clean.png`);
    await writeFile3(file, await encodePng2(one.cleaned.image));
    sheetFiles.push(file);
  }
  const first = ordered[0];
  if (first === void 0) throw new Error("sprite-sheet: nothing was drawn");
  let atlasImage;
  let atlasRows;
  if (ordered.length === 1) {
    atlasImage = packAtlas(first.frames, frameSize);
  } else {
    const packed = packAtlasRows(ordered.map((one) => ({ name: one.direction, frames: one.frames })), frameSize);
    atlasImage = packed.image;
    atlasRows = packed.rows;
  }
  const atlasFile = path7.join(dir, `${stem}-atlas.png`);
  await writeFile3(atlasFile, await encodePng2(atlasImage));
  const atlas = {
    image: path7.basename(atlasFile),
    sheet: {
      width: atlasImage.width,
      height: atlasImage.height,
      cols: grid.cols,
      rows: grid.rows,
      frames: grid.frames,
      source: { file: first.source === null ? "" : path7.basename(first.source), width: first.slice.width, height: first.slice.height },
      ...ordered.length > 1 ? { directions: ordered.map((one) => one.direction) } : {}
    },
    frame: { width: frameSize, height: frameSize, margin, scale: first.composed.scale, align, alphaFloor },
    ...atlasRows === void 0 ? {} : { rows: atlasRows },
    frames: ordered.flatMap(
      (one, rowIndex) => one.frames.map((frame, i) => {
        const sliced = one.slice.frames[i];
        const prefix = one.direction === "single" ? "" : `${one.direction}/`;
        return {
          name: `${prefix}f${String(frame.index).padStart(2, "0")}`,
          index: frame.index,
          x: i * frameSize,
          y: (ordered.length === 1 ? 0 : rowIndex) * frameSize,
          width: frameSize,
          height: frameSize,
          cell: { row: sliced?.row ?? 0, col: sliced?.col ?? 0 },
          ok: frame.box !== null,
          clipped: sliced?.clipped ?? false,
          coverage: Number((sliced?.coverage ?? 0).toFixed(4)),
          ...one.direction === "single" ? {} : { direction: one.direction }
        };
      })
    ),
    generator: { provider: first.provider, model: first.model, prompt: first.prompt }
  };
  const atlasJsonFile = path7.join(dir, `${stem}-atlas.json`);
  await writeFile3(atlasJsonFile, `${JSON.stringify(atlas, null, 2)}
`);
  let contactFile = null;
  if (req.contact !== false) {
    contactFile = path7.join(dir, `${stem}-contact.png`);
    await writeFile3(contactFile, await encodePng2(contactSheet(ordered.flatMap((one) => one.frames), frameSize)));
  }
  const gifs = [];
  if (req.gif !== false) {
    const delay = gifDelayMs(req.fps ?? 12);
    for (const one of ordered) {
      const drawn = one.frames.filter((frame) => frame.box !== null).map((frame) => frame.image);
      if (drawn.length < 2) continue;
      const file = path7.join(dir, `${stem}${one.direction === "single" ? "" : `-${one.direction}`}-anim.gif`);
      await writeFile3(file, encodeGif(drawn, { delayMs: delay }));
      one.gif = file;
      gifs.push(file);
    }
  }
  let engineJsonFile = null;
  if (req.engineJson !== false) {
    const tags = atlasRows === void 0 ? [{ tag: (req.action ?? "frame").replace(/[^\w-]+/g, "_"), frames: first.frames.length }] : engineRowsFor(req.action ?? "frame", atlasRows);
    const engine = buildEngineAtlas({
      image: path7.basename(atlasFile),
      width: atlasImage.width,
      height: atlasImage.height,
      frameSize,
      rows: tags,
      app: "sprite-provider",
      version: "0.6.0"
    });
    engineJsonFile = path7.join(dir, `${stem}-phaser.json`);
    await writeFile3(engineJsonFile, `${JSON.stringify(engine, null, 2)}
`);
  }
  const loopSummary = ordered.map((one) => ({
    direction: one.direction,
    closure: one.loop.closure,
    minStep: one.loop.minStep,
    maxStep: one.loop.maxStep,
    repeats: one.loop.repeats.map((pair) => pair.join("-"))
  }));
  for (const one of ordered) {
    const tag2 = one.direction === "single" ? "" : `${one.direction}: `;
    if (one.mirrored) {
      warnings.push(
        `${tag2}mirrored from the ${work.mirror.find((pair) => pair.to === one.direction)?.from ?? "other"} facing instead of drawn: no extra call, and the silhouette matches by construction`
      );
      if (one.outliers.length > 0) {
        warnings.push(`${tag2}outliers: ${one.outliers.map((root) => `#${root.index} ${root.kind}`).join(", ")} \u2014 inherited from the facing it was mirrored from`);
      }
      for (const [i, step] of one.loop.steps.entries()) {
        if (step < 0.25) {
          warnings.push(
            `${tag2}loop: frames ${i + 1}-${i + 2} share only ${percent2(step)} of their silhouette \u2014 the pose jumps there`
          );
        }
      }
      continue;
    }
    if (one !== first && one.source !== null && ordered.length > 1) {
      warnings.push(`${tag2}this facing was its own billed call (${path7.basename(one.source)})`);
    }
    const drawn = one.frames.filter((frame) => frame.box !== null);
    if (drawn.length > 1 && one.consistency.min < 0.32) {
      warnings.push(
        `${tag2}the worst pair (${one.consistency.worst?.join("-") ?? "?"}) overlaps only ${percent2(one.consistency.min)} (head-and-torso ${percent2(one.consistency.bodyMin)}) \u2014 these read as separate drawings rather than one character's frames; judge by eye on the contact sheet, and set anchor or pass a referenceImage to lock the character`
      );
    }
    if (one.cleaned.stats.veilFraction > 0.02) {
      warnings.push(
        `${tag2}background: ${percent2(one.cleaned.stats.veilFraction)} of the sheet sat at alpha 1-${alphaFloor - 1} (median ${one.cleaned.stats.veilMedian}), not at alpha 0 \u2014 a game engine would draw that veil; ${one.cleaned.floored} px floored to 0`
      );
    }
    if (one.cleaned.stats.zeroFraction < 0.02 && one.cleaned.stats.veilFraction <= 0.02) {
      warnings.push(`${tag2}background: no pixel was fully transparent, and none was caught by the alpha floor \u2014 check the sheet by eye`);
    }
    if (one.cleaned.stats.fringeFraction > 5e-3) {
      warnings.push(
        `${tag2}edges: ${percent2(one.cleaned.stats.fringeFraction)} of pixels are light pixels on a low-alpha edge (the model mixed the subject with white); set defringe to drop them, or leave them if the subject is light`
      );
    }
    if (one.slice.empty.length > 0) {
      warnings.push(`${tag2}cells ${one.slice.empty.join(", ")} came back empty \u2014 the sheet is missing frames`);
    }
    if (one.slice.clipped.length > 0) {
      warnings.push(
        `${tag2}cells ${one.slice.clipped.join(", ")} touch their cell border: the grid cut them, or the character is wider than one cell \u2014 those frames may be incomplete`
      );
    }
    if (one.spread.baselineSpread > 0) {
      warnings.push(
        `${tag2}frames drifted: baseline spread ${one.spread.baselineSpread}px over a ${one.slice.cellHeight}px cell (height spread ${one.spread.heightSpread}px) \u2014 every frame was bottom-aligned to one line`
      );
    }
    const uneven = one.composed.scales.filter((value) => Math.abs(value - one.composed.scale) > 1e-3).length;
    if (normalize === "height" && uneven > 0) {
      warnings.push(
        `${tag2}size: ${uneven} of ${one.composed.scales.length} frames were drawn at another height and scaled toward the sheet's median (${one.composed.scales.map((value) => value.toFixed(2)).join(", ")})`
      );
    }
    if (one.outliers.length > 0) {
      warnings.push(
        `${tag2}outliers: frame ${one.outliers.map((root) => root.index).join(", ")} did not measure like the rest of this facing (` + one.outliers.map((root) => `#${root.index} ${root.width}x${root.height} vs ${root.medianWidth}x${root.medianHeight} ${root.kind}`).join("; ") + `) \u2014 a sliver or another size reads as a different drawing mid-cycle; set repairOutliers to hold a neighbour frame instead`
      );
    }
    for (const fix of one.fixes) warnings.push(`${tag2}repaired: ${fix}`);
    if (one.composed.scale !== 1) {
      warnings.push(`${tag2}scale: every frame scaled by ${one.composed.scale.toFixed(3)} (nearest neighbour, kept on a pixel grid) to fit ${frameSize}px`);
    }
    if (one.composed.overflow.length > 0) {
      warnings.push(`${tag2}frames ${one.composed.overflow.join(", ")} are wider than the ${frameSize}px canvas even after scaling and were clipped`);
    }
    for (const own of one.warnings) warnings.push(`${tag2}${own}`);
    if (drawn.length > 2) {
      if (one.loop.closure < 0.25) {
        warnings.push(
          `${tag2}loop: the last frame overlaps the first by only ${percent2(one.loop.closure)} \u2014 the animation will pop every time it wraps; reorder the poses or reroll this direction`
        );
      }
      if (one.loop.repeats.length > 0) {
        warnings.push(
          `${tag2}loop: cells ${one.loop.repeats.map((pair) => pair.join("-")).join(", ")} are the same drawing (overlap \u2265 97%) \u2014 that limb freezes for a frame`
        );
      }
      if (one.loop.maxStep > 0 && one.loop.minStep > 0 && one.loop.maxStep / one.loop.minStep > 4) {
        warnings.push(
          `${tag2}loop: steps range ${one.loop.minStep.toFixed(2)}\u2013${one.loop.maxStep.toFixed(2)} \u2014 the motion is uneven, one gap is much bigger than the others`
        );
      }
    }
  }
  if (grid.frames < grid.cols * grid.rows) {
    warnings.push(`grid: ${grid.cols}x${grid.rows} was cut to the ${grid.frames} frames asked for; ${grid.cols * grid.rows - grid.frames} cells ignored`);
  }
  const reportDirections = ordered.map((one) => ({
    direction: one.direction,
    label: one.label,
    mirrored: one.mirrored,
    source: one.source === null ? null : path7.basename(one.source),
    grid,
    frames: one.frames.map((frame) => ({ index: frame.index, metrics: inkMetrics(frame.image) })),
    spreads: { baseline: one.spread.baselineSpread, height: one.spread.heightSpread, width: one.spread.widthSpread },
    consistency: one.consistency,
    loop: one.loop,
    outliers: one.outliers,
    fixes: one.fixes,
    warnings: one.warnings
  }));
  const allFrameFiles = ordered.flatMap((one) => one.frameFiles);
  const files = [
    ...sheetFiles,
    atlasFile,
    atlasJsonFile,
    ...engineJsonFile === null ? [] : [engineJsonFile],
    ...contactFile === null ? [] : [contactFile],
    ...gifs,
    ...anchor === null ? [] : [anchor],
    ...allFrameFiles
  ];
  let reportFile = null;
  if (req.report !== false) {
    reportFile = path7.join(dir, `${stem}-report.md`);
    await writeFile3(
      reportFile,
      buildSheetReport({
        name: stem,
        provider: first.provider,
        model: first.model,
        action: req.action ?? null,
        frameSize,
        alphaFloor,
        align,
        normalize,
        directions: reportDirections,
        calls,
        files: [...files, reportFile],
        warnings,
        harmonize: targetHeight === void 0 || first === void 0 ? null : { targetHeight, source: first.direction },
        palette: shared
      })
    );
    files.push(reportFile);
  }
  const firstLoop = loopSummary[0];
  return {
    provider: first.provider,
    model: first.model,
    anchor,
    poses,
    source: first.source ?? "",
    sheet: sheetFiles[0] ?? "",
    frames: allFrameFiles,
    atlas: atlasFile,
    atlasJson: atlasJsonFile,
    engineJson: engineJsonFile,
    report: reportFile,
    contact: contactFile,
    frameSize,
    prompt: first.prompt,
    directions: ordered.map((one) => ({
      direction: one.direction,
      label: one.label,
      mirrored: one.mirrored,
      source: one.source === null ? null : path7.basename(one.source),
      frames: one.frameFiles,
      gif: one.gif,
      loop: {
        closure: one.loop.closure,
        minStep: one.loop.minStep,
        maxStep: one.loop.maxStep,
        repeats: one.loop.repeats.map((pair) => pair.join("-"))
      }
    })),
    gifs,
    measurements: {
      grid,
      sheetSize: { width: first.slice.width, height: first.slice.height },
      cellSize: { width: first.slice.cellWidth, height: first.slice.cellHeight },
      baselineSpread: first.spread.baselineSpread,
      heightSpread: first.spread.heightSpread,
      widthSpread: first.spread.widthSpread,
      bottoms: first.frames.filter((frame) => frame.box !== null).map((frame) => frame.bottom),
      bottomSpread: (() => {
        const bottoms = first.frames.filter((frame) => frame.box !== null).map((frame) => frame.bottom);
        return bottoms.length === 0 ? 0 : Math.max(...bottoms) - Math.min(...bottoms);
      })(),
      scale: first.composed.scale,
      scales: first.composed.scales,
      coverage: first.slice.frames.map((one) => Number(one.coverage.toFixed(4))),
      empty: first.slice.empty,
      clipped: first.slice.clipped,
      veil: {
        median: first.cleaned.stats.veilMedian,
        fraction: Number(first.cleaned.stats.veilFraction.toFixed(4)),
        zeroFraction: Number(first.cleaned.stats.zeroFraction.toFixed(4)),
        floored: first.cleaned.floored
      },
      fringeFraction: Number(first.cleaned.stats.fringeFraction.toFixed(4)),
      consistency: {
        min: Number(first.consistency.min.toFixed(3)),
        mean: Number(first.consistency.mean.toFixed(3)),
        worst: first.consistency.worst,
        bodyMin: Number(first.consistency.bodyMin.toFixed(3)),
        bodyMean: Number(first.consistency.bodyMean.toFixed(3))
      },
      loops: loopSummary,
      outliers: ordered.flatMap(
        (one) => one.outliers.map((root) => ({ direction: one.direction, index: root.index, kind: root.kind }))
      ),
      repairs: ordered.flatMap((one) => one.fixes),
      batch: {
        harmonize: targetHeight !== void 0,
        targetHeight: targetHeight ?? null,
        source: targetHeight === void 0 ? null : first.direction
      },
      regrid: ordered.filter((one) => one.regrid !== null).map((one) => ({ direction: one.direction, requested: one.regrid.requested, detected: one.regrid.detected })),
      palette: shared,
      calls
    },
    warnings,
    files
  };
}
function repairOutliers(frames, outliers, enabled) {
  if (!enabled || outliers.length === 0) return [];
  const flagged = new Set(outliers.map((one) => one.index));
  const candidates2 = frames.filter((frame) => frame.box !== null && !flagged.has(frame.index));
  if (candidates2.length === 0) return [];
  const out = [];
  for (const bad of outliers) {
    const target = frames.find((frame) => frame.index === bad.index);
    if (target === void 0 || target.box === null) continue;
    let best = null;
    let bestCost = Number.POSITIVE_INFINITY;
    for (const candidate of candidates2) {
      const box = candidate.box;
      const cost = Math.abs(box.height - bad.medianHeight) / Math.max(1, bad.medianHeight) + Math.abs(box.width - bad.medianWidth) / Math.max(1, bad.medianWidth);
      if (cost < bestCost) {
        best = candidate;
        bestCost = cost;
      }
    }
    if (best === null) continue;
    out.push(
      `frame ${bad.index} was ${bad.width}x${bad.height} against the sheet's ${bad.medianWidth}x${bad.medianHeight} median (${bad.kind}) \u2014 held frame ${best.index} instead`
    );
    target.image = best.image;
    target.box = { ...best.box };
    target.bottom = best.bottom;
    target.anchor = best.anchor;
    target.scaled = best.scaled;
  }
  return out;
}

// src/core/index.ts
function bootstrap(options = {}) {
  const wanted = options.providers ?? ["qwen", "doubao", "openai-compatible"];
  if (wanted.includes("qwen")) register(new QwenProvider(options.qwen));
  if (wanted.includes("doubao")) register(new DoubaoProvider(options.doubao));
  if (wanted.includes("openai-compatible")) {
    register(new OpenAICompatibleProvider(options.openaiCompatible));
  }
}
export {
  ACTION_POSES,
  ALL_DIRECTIONS,
  DIRECTIONS,
  DIRECTION_SETS,
  DOUBAO_DEFAULT_BASE_URL,
  DOUBAO_DEFAULT_MODEL,
  DOUBAO_NAME,
  DoubaoProvider,
  OPENAI_COMPATIBLE_NAME,
  OPENAI_COMPAT_DEFAULT_BASE_URL,
  OpenAICompatibleProvider,
  PROVIDER_DEFAULTS,
  PROVIDER_NAMES,
  ProviderError,
  QWEN_DEFAULT_BASE_URL,
  QWEN_DEFAULT_MODEL,
  QwenProvider,
  SERVER_DEFAULT_MODEL,
  TRANSPARENT_SENTENCE,
  alphaIoU,
  bootstrap,
  buildEngineAtlas,
  buildSheetPrompt,
  buildSheetReport,
  checkDoubaoSize,
  cleanAlpha,
  clear,
  collectItems,
  composeFrames,
  contactSheet,
  decodePng2 as decodePng,
  defaultSettings,
  detectColumns,
  encodeGif,
  encodePng2 as encodePng,
  engineRowsFor,
  flipHorizontal,
  frameConsistency,
  frameLabel,
  frameOutliers,
  frameSpreadFacts,
  generateSpriteSheet,
  gifDelayMs,
  gridFor,
  has,
  httpError,
  inkMetrics,
  isDirection,
  keySource,
  list,
  loadDoubaoConfig,
  loadOpenAICompatibleConfig,
  loadQwenConfig,
  loadSettings,
  loopFacts,
  maskKey,
  measureAlpha2 as measureAlpha,
  namesTransparency,
  openAICompatibleCapabilities,
  packAtlas,
  packAtlasRows,
  parseDirections,
  planDirectionWork,
  planSheetSize,
  posesFor,
  probeModels,
  providerFingerprint,
  publicSettings,
  readReferenceFile,
  readStoredSettings,
  register,
  registry_exports as registry,
  resampleNearest,
  resolve,
  resolveSettings,
  saveItems,
  saveSettings,
  settingsPath,
  sliceSheet,
  snapScale,
  sniffExt,
  stemFor,
  toImageInput,
  tryResolve,
  vendorMessage,
  whyEmpty
};
