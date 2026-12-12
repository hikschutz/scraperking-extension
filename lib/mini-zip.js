(() => {
  const encoder = new TextEncoder();

  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function decodeDataUrlToBytes(dataUrl) {
    if (!dataUrl || !dataUrl.startsWith('data:')) return null;
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const header = dataUrl.slice(5, commaIdx);
    const payload = dataUrl.slice(commaIdx + 1);
    if (header.includes(';base64')) {
      const bin = atob(payload);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return encoder.encode(decodeURIComponent(payload));
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function writeUint16(view, offset, value) {
    view.setUint16(offset, value & 0xffff, true);
  }

  function writeUint32(view, offset, value) {
    view.setUint32(offset, value >>> 0, true);
  }

  function dosDateTime(date = new Date()) {
    const year = Math.max(1980, date.getFullYear());
    const dosTime =
      ((date.getHours() & 0x1f) << 11) |
      ((date.getMinutes() & 0x3f) << 5) |
      ((date.getSeconds() >> 1) & 0x1f);
    const dosDate =
      (((year - 1980) & 0x7f) << 9) |
      (((date.getMonth() + 1) & 0x0f) << 5) |
      (date.getDate() & 0x1f);
    return { dosTime, dosDate };
  }

  class MiniZip {
    constructor() {
      this.entries = [];
      this.usedNames = new Set();
    }

    _uniqueName(name) {
      let clean = String(name || 'arquivo').replace(/^\/+/, '').replace(/\\/g, '/');
      if (!this.usedNames.has(clean)) {
        this.usedNames.add(clean);
        return clean;
      }
      const dot = clean.lastIndexOf('.');
      const base = dot > 0 ? clean.slice(0, dot) : clean;
      const ext = dot > 0 ? clean.slice(dot) : '';
      let counter = 2;
      while (this.usedNames.has(`${base}-${counter}${ext}`)) counter++;
      const finalName = `${base}-${counter}${ext}`;
      this.usedNames.add(finalName);
      return finalName;
    }

    addText(name, text) {
      this.addBytes(name, encoder.encode(text || ''));
    }

    addBytes(name, bytes) {
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const safeName = this._uniqueName(name);
      const nameBytes = encoder.encode(safeName);
      this.entries.push({
        nameBytes,
        data,
        crc: crc32(data),
        size: data.length
      });
    }

    addBase64(name, b64) {
      if (!b64) return false;
      this.addBytes(name, base64ToBytes(b64));
      return true;
    }

    addDataUrl(name, dataUrl) {
      const bytes = decodeDataUrlToBytes(dataUrl);
      if (!bytes) return false;
      this.addBytes(name, bytes);
      return true;
    }

    generateBlob() {
      const { dosTime, dosDate } = dosDateTime();
      const localParts = [];
      const centralParts = [];
      let offset = 0;

      for (const entry of this.entries) {
        const localHeader = new Uint8Array(30 + entry.nameBytes.length);
        const lv = new DataView(localHeader.buffer);
        writeUint32(lv, 0, 0x04034b50);
        writeUint16(lv, 4, 20);
        writeUint16(lv, 6, 0x0800); // UTF-8
        writeUint16(lv, 8, 0); // Store (no compression)
        writeUint16(lv, 10, dosTime);
        writeUint16(lv, 12, dosDate);
        writeUint32(lv, 14, entry.crc);
        writeUint32(lv, 18, entry.size);
        writeUint32(lv, 22, entry.size);
        writeUint16(lv, 26, entry.nameBytes.length);
        writeUint16(lv, 28, 0);
        localHeader.set(entry.nameBytes, 30);

        localParts.push(localHeader, entry.data);

        const centralHeader = new Uint8Array(46 + entry.nameBytes.length);
        const cv = new DataView(centralHeader.buffer);
        writeUint32(cv, 0, 0x02014b50);
        writeUint16(cv, 4, 20);
        writeUint16(cv, 6, 20);
        writeUint16(cv, 8, 0x0800);
        writeUint16(cv, 10, 0);
        writeUint16(cv, 12, dosTime);
        writeUint16(cv, 14, dosDate);
        writeUint32(cv, 16, entry.crc);
        writeUint32(cv, 20, entry.size);
        writeUint32(cv, 24, entry.size);
        writeUint16(cv, 28, entry.nameBytes.length);
        writeUint16(cv, 30, 0);
        writeUint16(cv, 32, 0);
        writeUint16(cv, 34, 0);
        writeUint16(cv, 36, 0);
        writeUint32(cv, 38, 0);
        writeUint32(cv, 42, offset);
        centralHeader.set(entry.nameBytes, 46);

        centralParts.push(centralHeader);
        offset += localHeader.length + entry.size;
      }

      const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);
      const eocd = new Uint8Array(22);
      const ev = new DataView(eocd.buffer);
      writeUint32(ev, 0, 0x06054b50);
      writeUint16(ev, 4, 0);
      writeUint16(ev, 6, 0);
      writeUint16(ev, 8, this.entries.length);
      writeUint16(ev, 10, this.entries.length);
      writeUint32(ev, 12, centralSize);
      writeUint32(ev, 16, offset);
      writeUint16(ev, 20, 0);

      return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
    }
  }

  window.MiniZip = MiniZip;
})();
