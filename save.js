// MapleStory DS save access. Offsets are explained in README.md.
const HALF = 0x1F04D;
const FILE_HEADERS = [0x1D, 0xF835];
const SECTIONS = [[0, 1], [3, 0x2D3], [0x2D5, 0x31D], [0x31F, 0x37F],
  [0x381, 0x789], [0x78B, 0x78F], [0x791, 0x792], [0x794, 0x814]];
const CLASSES = ["Warrior", "Thief", "Archer", "Wizard"];
const EQUIP_SLOTS = ["Weapon", "Armor", "Hat", "Shoes", "Ring", "Earrings"];
const HOTKEYS = ["L", "Up+L", "X", "Up+X", "Y", "Up+Y"];
const NAME_BYTES = 18, BLOCK_BYTES = 0x1800;
const SIGNATURE = { width: 144, height: 40, bytes: 0x2D0 };
// Growth per level is in hundredths, because the game drops the third decimal.
const GROWTH = [
  { str: [5, 259], int: [3, 50], hp: [18, 30] }, { str: [3, 100], int: [3, 109], hp: [40, 70] },
  { str: [2, 119], int: [3, 150], hp: [25, 5] }, { str: [2, 50], int: [7, 250], hp: [40, 40] }];
// Where each class begins: map, level, gear.
const STARTS = [["MP001111", 1, ["000101", "010101", "020101"]], ["MP002102", 1, ["000201", "010201", "020201"]],
  ["MP003101", 20, ["000304", "010304", "020305", "030304"]], ["MP004101", 1, ["000401", "010401", "020401"]]];

const blockStart = n => (n < 10 ? 0x835 : 0x1004D - 10 * 0x1800) + n * BLOCK_BYTES;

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

  character(table, cls) { return new Character(this, table, cls, blockStart(table * 5 + this.bytes[2 + table * 5 + cls])); }
  characters() {
    const list = [];
    for (let table = 0; table < 4; table++) for (let cls = 0; cls < 4; cls++) {
      const c = this.character(table, cls);
      if (this.bytes[c.base] !== 0xFF) list.push(c);
    }
    return list;
  }

  // Empties the character's main save and Quick Save.
  remove(file, cls) {
    for (const c of [this.character(file * 2, cls), this.character(file * 2 + 1, cls)]) {
      this.bytes.fill(0xFF, c.base, c.base + BLOCK_BYTES);
      this.bytes.fill(0, c.summary, c.summary + 16);
    }
    const { nameOffset } = this.character(file * 2, cls);
    this.bytes.fill(0, nameOffset, nameOffset + NAME_BYTES);
  }

  // Puts a copy of `from`, which can come from another save, in the main save of its class.
  copy(from, file) {
    const block = from.save.bytes.slice(from.base, from.base + BLOCK_BYTES), { name } = from;
    if (from.save !== this || from.file !== file) this.remove(file, from.cls);
    const to = this.character(file * 2, from.cls);
    this.bytes.set(block, to.base);
    to.writeName(name);
    to.writeSummary();
    return to;
  }

  create(file, cls, name, data) {
    const [map, level, gear] = STARTS[cls], c = this.character(file * 2, cls);
    if (this.bytes[c.base] !== 0xFF) throw new Error("There is already a character here.");
    c.name = name;
    this.bytes.fill(0, c.base, c.base + BLOCK_BYTES);
    // Fixed values the game writes in every new character.
    for (const [o, v] of [[0, 0x10], [0x14, 1], [0x15, 5], [0x519, 0x17], [0x51D, cls], [0x535, 4], [0x938, 0x48], [0x984, 2], [0x985, 10], [0x13F6, 0x66]]) this.bytes[c.base + o] = v;
    [..."AR000001:01"].forEach((ch, i) => this.bytes[c.base + 0x13C6 + i] = ch.charCodeAt(0));
    const maps = [0, 1, 2, ...Object.keys(data.maps).map(id => +id.slice(2))];
    this.set16(c.base + 0x988, maps.length);
    maps.forEach((n, i) => this.set32(c.base + 0x98A + 4 * i, n));
    Object.assign(c, { level, exp: data.exp[level - 1] });
    gear.forEach((id, slot) => c.equip(slot, id));
    [c.hp, c.mp] = c.maximums(data);
    c.moveTo(map, "", 0xFFFF, 0xFFFF);
    return c;
  }

  // A 1 bit is ink. Pixels run left to right, then down.
  ink(file, x, y, on) { return this.bit(FILE_HEADERS[file] + 3, y * SIGNATURE.width + x, on); }
  clearSignature(file) { this.bytes.fill(0, FILE_HEADERS[file] + 3, FILE_HEADERS[file] + 3 + SIGNATURE.bytes); }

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
  // The file-select entry: map ID, then fixed bytes. It is empty once a Quick Save has been loaded.
  get summary() { return FILE_HEADERS[this.file] + 0x794 + 16 * (this.cls + (this.quick ? 4 : 0)); }
  get used() { return this.quick && !this.save.bytes[this.summary]; }
  writeSummary() {
    this.save.bytes.fill(0, this.summary, this.summary + 16);
    this.save.bytes.set(this.save.bytes.subarray(this.base + 4, this.base + 12), this.summary);
    this.save.bytes.set([0xFF, 1], this.summary + 10);
  }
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
    this.writeName(s);
  }
  writeName(s) {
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
  // Highest HP and MP, from level, worn gear and complete monster book pages.
  maximums({ items }) {
    const { str, int, hp: [times, minus] } = GROWTH[this.cls];
    const page = p => [...Array(24).keys()].every(i => this.save.bookBit(this.file, 0, p * 24 + i + 1));
    const gear = i => EQUIP_SLOTS.reduce((sum, _, slot) => sum + (items[this.equipped(slot)]?.[i] ?? 0), 0);
    const tenths = ([base, gain], extra) => 10 * (base + extra) + Math.floor(gain * (this.level - 1) / 10);
    return [Math.floor((times * tenths(str, gear(4) + 30 * page(3)) - 10 * minus) / 10) + 350 * page(0),
      tenths(int, gear(5) + 30 * page(4)) + 350 * page(1)];
  }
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
    if (!this.used) this.writeSummary();
  }

  flag(n, on) { return this.save.bit(this.base + 0x18, n, on); }

  // Puts the class's story in the state a finished character has. Chests and gear stay as they are.
  finishStory({ endings, items }) {
    const [flags, quest, visited] = endings[this.cls], k = this.cls + 1;
    for (const [start, length] of [[100 * k, 100], [1000 * k, 1000]])
      for (let n = start; n < start + length; n++) this.flag(n, false);
    flags.forEach(n => this.flag(n, true));
    // Food (090061, 090066 to 090069) isn't part of the story.
    Object.keys(items).filter(id => id.startsWith("09") && !/09006[16-9]/.test(id)).forEach(id => this.setCount(id, quest[id] ?? 0));
    // The game only offers maps for travel once they have been visited.
    const seen = new Map(visited);
    for (let i = 0; i < this.save.u16(this.base + 0x988); i++) {
      const o = this.base + 0x98A + 4 * i;
      this.save.bytes[o + 3] ||= seen.get(this.save.u32(o)) ?? 0;
    }
    // With no skill on any button, opening the menu in a finished story sometimes crashes the game.
    if (!HOTKEYS.some((_, i) => this.hotkey(i))) {
      this.skill(2, 1, true);
      this.setHotkey(0, k * 10000 + 201);
    }
    this.moveTo("MP210601", "", 670, 200);
  }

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

if (typeof module !== "undefined") module.exports = { Save, CLASSES, EQUIP_SLOTS, HOTKEYS, SIGNATURE };
