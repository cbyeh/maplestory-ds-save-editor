// MapleStory DS save access. Offsets are explained in README.md.
const HALF = 0x1F04D;
const FILE_HEADERS = [0x1D, 0xF835];
const SECTIONS = [[0, 1], [3, 0x2D3], [0x2D5, 0x31D], [0x31F, 0x37F],
  [0x381, 0x789], [0x78B, 0x78F], [0x791, 0x792], [0x794, 0x814]];
const CLASSES = ["Warrior", "Thief", "Archer", "Wizard"];
const EQUIP_SLOTS = ["Weapon", "Armor", "Hat", "Shoes", "Ring", "Earrings"];
const HOTKEYS = ["L", "Up+L", "X", "Up+X", "Y", "Up+Y"];
const NAME_BYTES = 18;

const blockStart = n => (n < 10 ? 0x835 : 0x1004D - 10 * 0x1800) + n * 0x1800;

function checksum(bytes, start, end) {
  let total = 0;
  for (let i = start; i < end; i += 2) total += bytes[i] | (i + 1 < end ? bytes[i + 1] << 8 : 0);
  while (total > 0xFFFF) total = (total & 0xFFFF) + (total >>> 16);
  return ~total & 0xFFFF;
}

class Save {
  constructor(buffer) {
    this.bytes = new Uint8Array(buffer).slice();
    this.view = new DataView(this.bytes.buffer);
    if (this.bytes.length < 0x40000) throw new Error("This file is too small to be a MapleStory DS save.");
    for (let i = 0; i < HALF; i++)
      if (this.bytes[i] !== this.bytes[HALF + i]) throw new Error("The save's backup copy doesn't match, so this file is damaged or isn't a MapleStory DS save.");
    for (const [start, end] of this.sections())
      if (checksum(this.bytes, start, end) !== this.u16(end)) throw new Error(`Bad checksum at 0x${start.toString(16)}. This file is damaged or isn't a MapleStory DS save.`);
  }
  u16(o) { return this.view.getUint16(o, true); }
  u32(o) { return this.view.getUint32(o, true); }
  set16(o, v) { this.view.setUint16(o, v, true); }
  set32(o, v) { this.view.setUint32(o, v, true); }

  *sections() {
    yield [0, 0x1B];
    for (const h of FILE_HEADERS) for (const [s, e] of SECTIONS) yield [h + s, h + e];
    for (let n = 0; n < 20; n++) {
      const b = blockStart(n);
      if (this.bytes[b] !== 0xFF) yield [b, b + 0x17FE];
    }
  }

  characters() {
    const list = [];
    for (let table = 0; table < 4; table++) for (let cls = 0; cls < 4; cls++) {
      const base = blockStart(table * 5 + this.bytes[2 + table * 5 + cls]);
      if (this.bytes[base] !== 0xFF) list.push(new Character(this, table, cls, base));
    }
    return list;
  }

  // Bitmaps in the monster book, shared by every character in a file.
  bookBit(file, offset, n, on) { return this.bit(FILE_HEADERS[file] + 0x31F + offset, n, on); }

  bit(start, n, on) {
    const o = start + (n >> 3), mask = 1 << (n & 7);
    if (on !== undefined) this.bytes[o] = on ? this.bytes[o] | mask : this.bytes[o] & ~mask;
    return (this.bytes[o] & mask) !== 0;
  }

  export() {
    for (const [start, end] of this.sections()) this.set16(end, checksum(this.bytes, start, end));
    this.bytes.copyWithin(HALF, 0, HALF);
    return this.bytes.slice();
  }
}

class Character {
  constructor(save, table, cls, base) {
    Object.assign(this, { save, table, cls, base, file: table >> 1, quick: (table & 1) === 1 });
  }
  get nameOffset() { return FILE_HEADERS[this.file] + 0x2D5 + NAME_BYTES * this.cls; }
  get name() {
    let s = "";
    for (let i = 0; i < NAME_BYTES; i += 2) {
      const c = this.save.u16(this.nameOffset + i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  }
  set name(s) {
    // The game freezes at file select if a name is 7 characters or longer.
    if (!/^[A-Za-z0-9\u3041-\u3093\u30A1-\u30F6\u30FC]{1,6}$/.test(s)) throw new Error("Names must be 1 to 6 letters, digits or kana.");
    for (let i = 0; i < NAME_BYTES / 2; i++) this.save.set16(this.nameOffset + 2 * i, s.charCodeAt(i) || 0);
  }

  get level() { return this.save.bytes[this.base + 0x521]; }
  set level(v) { this.save.bytes[this.base + 0x521] = v; }
  get exp() { return this.save.u32(this.base + 0x522); }
  set exp(v) { this.save.set32(this.base + 0x522, v); }
  get hp() { return this.save.u32(this.base + 0x526); }
  set hp(v) { this.save.set32(this.base + 0x526, v); }
  get mp() { return this.save.u16(this.base + 0x52A); }
  set mp(v) { this.save.set16(this.base + 0x52A, v); }
  get mesos() { return this.save.u32(this.base + 0x52C); }
  set mesos(v) { this.save.set32(this.base + 0x52C, v); }
  get playSeconds() { return this.save.u32(this.base + 0x530); }
  set playSeconds(v) { this.save.set32(this.base + 0x530, v); }

  ascii(offset, length) {
    let s = "";
    for (let i = 0; i < length && this.save.bytes[offset + i]; i++) s += String.fromCharCode(this.save.bytes[offset + i]);
    return s;
  }
  get map() { return this.ascii(this.base + 4, 8); }
  get portal() { return this.ascii(this.base + 0x13DE, 20); }
  moveTo(map, portal, x, y) {
    const put = (o, s, n) => { for (let i = 0; i < n; i++) this.save.bytes[o + i] = s.charCodeAt(i) || 0; };
    put(this.base + 4, map, 8);
    this.save.set16(this.base + 0x13DA, x);
    this.save.set16(this.base + 0x13DC, y);
    put(this.base + 0x13DE, portal, 20);
    this.save.set32(this.base + 0x13F2, 0xFFFFFFFF);
    // The file-select summary holds the map of the normal save only.
    if (!this.quick) put(FILE_HEADERS[this.file] + 0x794 + 16 * this.cls, map, 8);
  }

  flag(n, on) { return this.save.bit(this.base + 0x18, n, on); }

  skill(family, tier, on) { return this.save.bit(this.base + 0x93B + 12 * this.cls + family, tier - 1, on); }
  hotkey(i) { return this.save.u32(this.base + 0x96C + 4 * i); }
  setHotkey(i, id) { this.save.set32(this.base + 0x96C + 4 * i, id); }

  // Equipment IDs hold the class in digits 3-4 (00 = everyone). Counts only exist for this class's items.
  canUse(id) { return id.slice(2, 4) === "00" || id[1] > "3" || +id.slice(2, 4) === this.cls + 1; }
  itemOffset(id) { return this.base + 0x550 + 100 * +id[1] + +id.slice(4); }
  count(id) { return this.save.bytes[this.itemOffset(id)]; }
  setCount(id, n) {
    // An equipped item is part of the count, so it can't drop to zero.
    const min = this.isEquipped(id) ? 1 : 0;
    this.save.bytes[this.itemOffset(id)] = Math.max(min, Math.min(9, n));
  }
  equipped(slot) {
    const v = this.save.u32(this.base + 0x538 + 4 * slot);
    return v ? String(v).padStart(6, "0") : "";
  }
  equip(slot, id) {
    this.save.set32(this.base + 0x538 + 4 * slot, +id);
    if (id && !this.count(id)) this.setCount(id, 1);
  }
  isEquipped(id) { return +id[1] < 6 && this.equipped(+id[1]) === id; }
}

if (typeof module !== "undefined") module.exports = { Save, CLASSES, EQUIP_SLOTS, HOTKEYS };
