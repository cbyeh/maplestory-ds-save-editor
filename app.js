"use strict";
let save, original, fileName, current, tab = "Character", bookPage = 0, dirty = false;
let chestFilter = "", unopenedOnly = false, others = [], erasing = false;
const $ = id => document.getElementById(id);
const ROMAN = ["", "I", "II", "III"];
const PAGE_BONUS = ["Max HP +350", "Max MP +350", "DEX +50", "STR +30", "INT +30", "Attack +50", "Attack +50", "LUK +77"];

// Text always goes in as text nodes, never HTML, because names come from the file.
function el(tag, props = {}, ...children) {
  const { style, ...rest } = props, e = Object.assign(document.createElement(tag), rest);
  if (style) e.style.cssText = style;
  e.append(...children);
  return e;
}
const say = (text, error) => { $("message").textContent = text; $("message").className = error ? "error" : ""; };
const icon = n => el("span", { className: "icon", style: `--x:${n % 24};--y:${Math.floor(n / 24)}`, ariaHidden: "true" });
const portrait = cls => el("span", { className: "portrait", style: `--i:${cls}`, ariaHidden: "true" });
const button = (text, onclick, className = "") => el("button", { type: "button", onclick, className }, text);
const field = (text, input) => el("label", { className: "field" }, text, input);
const section = (title, ...children) => el("section", {}, ...(title ? [el("h2", {}, title)] : []), ...children);
const hint = text => el("p", { className: "hint" }, text);
const warn = text => el("p", { className: "warn" }, text);
const bar = (...children) => el("div", { className: "bar" }, ...children);
const mapName = id => { const m = DATA.maps[id]; return m && m[0] ? m[0] : "Unnamed map"; };
const mapLabel = id => `${mapName(id)} [${id}]`;

// Every edit goes through here, so the page always shows what the save holds.
function edit(action) {
  try { action(); dirty = true; say(""); } catch (err) { say(err.message, true); }
  render();
}
function toggle(content, on, action, className = "") {
  const b = el("button", { type: "button", className: `toggle ${className}`, onclick: () => edit(() => action(!on)) }, ...[content].flat());
  b.ariaPressed = on;
  return b;
}
const number = (value, max, action) => el("input", { type: "number", min: 0, max, value,
  onchange: e => edit(() => action(Math.max(0, Math.min(max, Math.floor(+e.target.value) || 0)))) });
function select(options, value, action) {
  const s = el("select", { onchange: e => edit(() => action(e.target.value)) });
  if (!options.some(o => String(o[0]) === String(value))) options = [[value, `Current: ${value || "custom spot"}`], ...options];
  const groups = {};
  for (const [v, text, group] of options)
    (group ? groups[group] ??= s.appendChild(el("optgroup", { label: group })) : s)
      .append(el("option", { value: v, selected: String(v) === String(value) }, text));
  return s;
}

const usableItems = (c, type) => Object.keys(DATA.items).filter(id => id.startsWith(type) && c.canUse(id));
const learnAll = c => DATA.skills[c.cls].forEach(([, , tiers], i) => i && tiers.forEach(t => c.skill(i + 1, t, true)));
const setLevel = (c, level) => { c.level = level; c.exp = DATA.exp[level - 1]; };
// Card states match the game's book: 0 never met ("?"), 1 met (faded), 2 card collected.
const CARD_STATES = ["Never met", "Met, no card", "Card collected"], BOSS_STATES = ["Never met", "", "Met"];
const metBits = n => [DATA.encounter[n - 1]].flat(); // some monsters have several variants
const cardState = (c, n) => save.bookBit(c.file, 0, n) ? 2 : +metBits(n).some(b => save.bookBit(c.file, 0x20, b));
const setCard = (c, n, state) => {
  save.bookBit(c.file, 0, n, state === 2);
  metBits(n).forEach(b => save.bookBit(c.file, 0x20, b, state > 0));
};
function completeBook(c) {
  DATA.cards.forEach((_, i) => setCard(c, i + 1, 2));
  DATA.bosses.forEach((_, i) => save.bookBit(c.file, 0x19, i, true));
}

function pickGear(c, slot) {
  const choose = id => { $("picker").close(); edit(() => c.equip(slot, id)); };
  $("picker").replaceChildren(
    bar(el("h2", {}, `Choose: ${EQUIP_SLOTS[slot]}`), button("Cancel", () => $("picker").close())),
    el("div", { className: "tiles" },
      el("button", { type: "button", className: "tile", onclick: () => choose("") }, el("div", {}, "Nothing")),
      ...usableItems(c, `0${slot}`).map(id => {
        const [en, jp, level, n] = DATA.items[id];
        return el("button", { type: "button", className: "tile", onclick: () => choose(id) }, icon(n),
          el("div", {}, en, el("small", {}, `Level ${level}, ${jp}`)));
      })));
  $("picker").showModal();
}

const slotLabel = c => `File ${c.file + 1} ${c.quick ? c.used ? "used Quick Save" : "Quick Save" : "main save"}, ${c.name || "no name"}, level ${c.level}`;
const chapterName = i => i ? `Chapter ${i}: ${DATA.chapters[current.cls][i][1]}.` : "Prologue.";
// Starts, copies or replaces the main save of one class in one file.
function pickSlot(file, cls) {
  const target = save.characters().find(c => c.table === file * 2 && c.cls === cls);
  const finish = action => {
    if (target && !confirm(`Replace ${slotLabel(target)}? Undo all changes brings it back.`)) return;
    $("picker").close();
    edit(() => current = action());
  };
  const sources = [["", save], ...others].flatMap(([from, s]) => s.characters()
    .filter(c => c.cls === cls && !(s === save && c.base === target?.base)).map(c => [`${from}${slotLabel(c)}`, c]));
  const name = el("input", { value: "New", maxLength: 6 });
  const other = el("input", { type: "file", accept: ".sav,.dsv", onchange: async e => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const s = new Save(await f.arrayBuffer());
      if (!s.characters().some(c => c.cls === cls)) throw new Error(`${f.name} has no ${CLASSES[cls]}.`);
      others.push([`${f.name}: `, s]);
      say("");
    } catch (err) { say(err.message, true); }
    $("picker").close();
    pickSlot(file, cls);
  } });
  $("picker").replaceChildren(
    bar(el("h2", {}, `File ${file + 1} ${CLASSES[cls]}`), button("Cancel", () => $("picker").close())),
    ...($("message").className ? [warn($("message").textContent)] : []),
    ...(target ? [] : [section("Start a new character", el("div", { className: "fields" }, field("Name (up to 6 letters)", name)),
      bar(button("Start", () => finish(() => save.create(file, cls, name.value, DATA)))),
      ...(cls === 2 ? [hint("Archers begin at level 20 in the game.")] : []))]),
    section(`Copy an existing ${CLASSES[cls]} here`, ...sources.map(([label, c]) => bar(button(label, () => finish(() => save.copy(c, file))))),
      field("From another save file", other),
      hint("Copies everything except the monster book, which belongs to the file. A copy from another file also clears this character's Quick Save.")));
  if (!$("picker").open) $("picker").showModal();
}

const TABS = {
  Character(c) {
    const start = DATA.exp[c.level - 1], next = DATA.exp[c.level] ?? Infinity;
    const maps = Object.entries(DATA.maps).filter(([, m]) => Object.keys(m[2]).length)
      .map(([id, m]) => [id, mapLabel(id), m[0].replace(/ \d+$/, "") || "Unnamed maps"])
      .sort((a, b) => (a[2] === "Unnamed maps") - (b[2] === "Unnamed maps") || a[1].localeCompare(b[1], "en", { numeric: true }));
    const portals = Object.keys(DATA.maps[c.map]?.[2] ?? {});
    const go = (map, portal) => c.moveTo(map, portal, ...DATA.maps[map][2][portal]);
    const [maxHp, maxMp] = c.maximums(DATA);
    return [
      ...(c.used ? [warn("The game has already loaded this Quick Save and won't offer it again, so edits here do nothing. You can still copy it over the main save.")] : []),
      section("Quick boosts", bar(
        button("Level 99", () => edit(() => setLevel(c, 99))),
        button("Learn all skills", () => edit(() => learnAll(c))),
        button("9 of every potion", () => edit(() => usableItems(c, "07").forEach(id => c.setCount(id, 9)))),
        button("One of every gear", () => edit(() => [0, 1, 2, 3, 4, 5].forEach(t => usableItems(c, `0${t}`).forEach(id => c.setCount(id, Math.max(1, c.count(id))))))),
        button("Complete monster book", () => edit(() => completeBook(c))))),
      section("Basics",
        el("div", { className: "fields" },
          field("Name (up to 6 letters)", el("input", { value: c.name, maxLength: 6, onchange: e => edit(() => c.name = e.target.value) })),
          field("Level", select(DATA.exp.map((_, i) => [i + 1, i + 1]), c.level, v => setLevel(c, +v))),
          field("EXP", number(c.exp, 0x7FFFFFFF, v => c.exp = v)),
          field("Mesos", number(c.mesos, 99999999, v => c.mesos = v)),
          ...(c.quick && !c.used ? [
            field(`Current HP (maximum ${maxHp})`, number(c.hp, maxHp, v => c.hp = Math.max(1, v))),
            field(`Current MP (maximum ${maxMp})`, number(c.mp, maxMp, v => c.mp = v))] : []),
          field("Play time (seconds)", number(c.playSeconds, 0xFFFFFFFF, v => c.playSeconds = v))),
        ...(c.exp < start || c.exp >= next ? [warn("EXP doesn't match this level. Choose the level again to fix it.")] : []),
        hint(`Choosing a level sets the matching EXP. Maximum HP is ${maxHp} and maximum MP ${maxMp}. They follow from level, gear and the monster book.${c.quick ? "" : " The game fills both when it loads a main save."}`)),
      section("Gear", el("div", { className: "tiles" }, ...EQUIP_SLOTS.map((name, slot) => {
        const item = DATA.items[c.equipped(slot)];
        return el("button", { type: "button", className: "tile", onclick: () => pickGear(c, slot) },
          item ? icon(item[3]) : el("span", { className: "icon", style: "background:none" }),
          el("div", {}, item ? item[0] : "Nothing", el("small", {}, item ? `${name}, level ${item[2]}` : name)));
      }))),
      section("Location",
        el("div", { className: "fields" },
          field("Map", select(maps, c.map, v => go(v, Object.keys(DATA.maps[v][2])[0]))),
          ...(portals.length ? [field("Entrance", select(portals.map((p, i) => [p, `Entrance ${i + 1}`]), c.portal, p => go(c.map, p)))] : [])),
        warn("Some maps start a story scene or a boss fight as soon as you arrive. Towns are the safest choice.")),
      section("Copy or delete", bar(
        button(c.quick ? "Copy over the main save" : "Replace with a copy", () => pickSlot(c.file, c.cls)),
        ...(c.quick ? [] : [button("Delete character", () => {
          if (confirm(`Delete ${c.name} and any Quick Save? Undo all changes brings them back.`)) edit(() => save.remove(c.file, c.cls));
        }, "danger")]))),
    ];
  },

  Skills(c) {
    const known = [["0", "Empty"]];
    const tiles = DATA.skills[c.cls].map(([en, jp, tiers, n], i) => {
      const family = i + 1, has = tiers.filter(t => c.skill(family, t));
      if (!i) return null; // every character starts with the first skill
      has.forEach(t => known.push([(c.cls + 1) * 10000 + family * 100 + t, `${en} ${ROMAN[t]}`]));
      return el("div", { className: `tile ${has.length ? "" : "off"}` }, icon(n), el("div", {}, en, el("small", {}, jp)),
        el("div", { className: "step" }, ...tiers.map(t => {
          const b = toggle(ROMAN[t], c.skill(family, t), on => c.skill(family, t, on), `tier t${t}`);
          b.ariaLabel = `${en} ${ROMAN[t]}`;
          return b;
        })));
    }).filter(Boolean);
    return [
      section("Learned skills", bar(button("Learn all", () => edit(() => learnAll(c)))), el("div", { className: "tiles" }, ...tiles),
        hint("Skills still have level requirements in the game.")),
      section("Skill buttons", el("div", { className: "fields" }, ...HOTKEYS.map((k, i) =>
        field(k, select(known, c.hotkey(i), v => c.setHotkey(i, +v)))))),
    ];
  },

  Items(c) {
    const groups = [["Potions", "07"], ...EQUIP_SLOTS.map((n, i) => [n, `0${i}`]), ["Quest items", "09"]];
    return groups.map(([name, type]) => {
      const ids = usableItems(c, type), potion = type === "07", quest = type === "09";
      const step = (id, by, sign) => {
        const b = button(sign, () => edit(() => c.setCount(id, c.count(id) + by)));
        b.ariaLabel = `${by > 0 ? "Add" : "Remove"} ${DATA.items[id][0]}`;
        return b;
      };
      return section(name,
        quest ? warn("Changing quest items can block or skip story steps.") : bar(button(potion ? "9 of each" : "At least one of each",
          () => edit(() => ids.forEach(id => c.setCount(id, potion ? 9 : Math.max(1, c.count(id))))))),
        el("div", { className: "tiles" }, ...ids.map(id => {
          const [en, jp, level, n] = DATA.items[id], count = c.count(id);
          return el("div", { className: `tile ${count ? "" : "off"}` }, icon(n),
            el("div", {}, en, el("small", {}, [c.isEquipped(id) ? "Equipped" : level ? `Level ${level}` : "", jp].filter(Boolean).join(", "))),
            el("div", { className: "step" }, step(id, -1, "−"), el("output", {}, count), step(id, 1, "+")));
        })));
    });
  },

  "Monster book"(c) {
    const boss = bookPage >= 6;
    const entries = !boss
      ? DATA.cards.slice(bookPage * 24, bookPage * 24 + 24).map(([name, n], i) => {
          const card = bookPage * 24 + i + 1;
          return [name, n, cardState(c, card), state => setCard(c, card, state)];
        })
      : DATA.bosses.slice((bookPage - 6) * 24, (bookPage - 5) * 24).map(([name, n], i) => {
          const bit = (bookPage - 6) * 24 + i;
          return [name, n, save.bookBit(c.file, 0x19, bit) ? 2 : 0, state => save.bookBit(c.file, 0x19, bit, state > 0)];
        });
    return [section(`Page ${bookPage + 1} of 8: ${PAGE_BONUS[bookPage]}`,
      hint(`Shared by everyone in file ${c.file + 1}. Completing a page gives them all its bonus. ${boss ? "Click a boss to switch between never met (?) and met." : "Click a monster to step through never met (?), met without its card (faded) and card collected."}`),
      bar(...PAGE_BONUS.map((_, i) => {
        const b = button(i + 1, () => { bookPage = i; render(); }, "toggle");
        b.ariaPressed = i === bookPage;
        b.ariaLabel = `Page ${i + 1}`;
        return b;
      }), button("Complete this page", () => edit(() => entries.forEach(e => e[3](2)))),
      button("Complete the book", () => edit(() => completeBook(c)))),
      el("div", { className: "book" }, ...entries.map(([name, n, state, action]) => {
        const b = button("", () => edit(() => action(boss ? 2 - state : (state + 1) % 3)), `card s${state}`);
        b.append(icon(n), name);
        b.title = (boss ? BOSS_STATES : CARD_STATES)[state];
        b.ariaLabel = `${name}: ${b.title}`;
        return b;
      })))];
  },

  Chests(c) {
    const loot = id => {
      if (!id.startsWith("06")) return [DATA.items[id][3], DATA.items[id][0]];
      return [DATA.books[id[5] - 1], `${DATA.skills[id[2] - 1][+id.slice(3, 5) - 1][0]} ${ROMAN[id[5]]} skill book`];
    };
    const mine = id => id.startsWith("06") ? +id[2] === c.cls + 1 : c.canUse(id);
    const opened = DATA.chests.filter(x => c.flag(x[2])).length;
    const search = el("input", { type: "search", placeholder: "Search map or item", value: chestFilter, ariaLabel: "Search chests",
      oninput: e => { chestFilter = e.target.value; list.replaceChildren(...rows()); } });
    const rows = () => DATA.chests.map(([map, n, flag, mesos, items]) => ({ map, n, flag, mesos, loot: items.filter(mine).map(loot) }))
      .filter(x => !(unopenedOnly && c.flag(x.flag)) && `${mapLabel(x.map)} ${x.loot.map(l => l[1]).join(" ")}`.toLowerCase().includes(chestFilter.trim().toLowerCase()))
      .map(x => el("label", { className: "tile" },
        el("input", { type: "checkbox", checked: c.flag(x.flag), onchange: e => edit(() => c.flag(x.flag, e.target.checked)) }),
        el("div", {}, `${mapName(x.map)}, chest ${x.n}`, el("small", {}, x.map),
          el("div", { className: "loot" }, ...(x.mesos ? [el("span", {}, `${x.mesos} mesos`)] : []), ...x.loot.map(([n, name]) => el("span", {}, icon(n), name)),
            ...(x.mesos || x.loot.length ? [] : ["Nothing for this class"])))));
    const list = el("div", { className: "tiles", style: "grid-template-columns:repeat(auto-fill,minmax(20rem,1fr))" }, ...rows());
    return [section(`${opened} of ${DATA.chests.length} chests opened`,
      hint("Untick a chest to open it again in the game. Some only appear for certain classes or after a story scene."),
      bar(search, toggle("Unopened only", unopenedOnly, on => unopenedOnly = on),
        button("Reset all chests", () => edit(() => DATA.chests.forEach(x => c.flag(x[2], false)))),
        button("Mark all opened", () => edit(() => DATA.chests.forEach(x => c.flag(x[2], true))))), list)];
  },

  Signature(c) {
    const { width, height } = SIGNATURE;
    const canvas = el("canvas", { width, height, className: "signature", ariaLabel: `Signature of file ${c.file + 1}` });
    const pen = canvas.getContext("2d");
    const paint = () => {
      const image = pen.createImageData(width, height);
      for (let i = 0; i < width * height; i++) image.data.fill(save.ink(c.file, i % width, Math.floor(i / width)) ? 0 : 255, 4 * i, 4 * i + 3).fill(255, 4 * i + 3, 4 * i + 4);
      pen.putImageData(image, 0, 0);
    };
    let last;
    const at = e => { const b = canvas.getBoundingClientRect(); return [(e.clientX - b.left) * width / b.width, (e.clientY - b.top) * height / b.height]; };
    const line = e => {
      const [x, y] = at(e), steps = Math.ceil(Math.max(Math.abs(x - last[0]), Math.abs(y - last[1]), 1));
      for (let i = 0; i <= steps; i++) for (const dx of [0, 1]) for (const dy of [0, 1]) {
        const px = Math.floor(last[0] + (x - last[0]) * i / steps) + dx, py = Math.floor(last[1] + (y - last[1]) * i / steps) + dy;
        if (px >= 0 && py >= 0 && px < width && py < height) save.ink(c.file, px, py, !erasing);
      }
      last = [x, y];
      dirty = true;
      paint();
    };
    canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); last = at(e); line(e); };
    canvas.onpointermove = e => { if (last) line(e); };
    canvas.onpointerup = canvas.onpointercancel = () => last = undefined;
    paint();
    return [section(`Signature of file ${c.file + 1}`, hint("Draw with the mouse or a finger. Everyone in the file shares it."), canvas,
      bar(toggle("Eraser", erasing, on => erasing = on), button("Clear", () => edit(() => save.clearSignature(c.file)))))];
  },

  Story(c) {
    const chapter = n => DATA.chapters[c.cls].findLastIndex(([start]) => n >= start);
    const mine = n => [100, 1000].some(size => Math.floor(n / size) === c.cls + 1);
    const out = el("div");
    const search = el("input", { type: "search", placeholder: "Flag number, map or text", ariaLabel: "Search flags", oninput: () => list() });
    const where = ids => ids.slice(0, 4).map(mapLabel).join(", ") + (ids.length > 4 ? ` and ${ids.length - 4} more` : "");
    const list = () => {
      const q = search.value.trim().toLowerCase();
      const hits = Object.entries(DATA.flags).filter(([n, [set, used, note = ""]]) =>
        q ? n === q || note.toLowerCase().includes(q) || [...set, ...used].some(m => mapLabel(m).toLowerCase().includes(q)) : c.flag(+n)).slice(0, 200);
      out.replaceChildren(el("table", {}, el("tr", {}, ...["On", "Flag", "What happens", "Changed in", "Checked in"].map(t => el("th", {}, t))),
        ...hits.map(([n, [set, used, note = ""]]) => el("tr", {},
          el("td", {}, el("input", { type: "checkbox", checked: c.flag(+n), ariaLabel: `Flag ${n}`, onchange: e => { c.flag(+n, e.target.checked); dirty = true; } })),
          el("td", {}, n), el("td", {}, ...(mine(+n) ? [el("small", {}, `${chapterName(chapter(+n))} `)] : []), note), el("td", {}, where(set)), el("td", {}, where(used))))));
    };
    list();
    return [
      section("Shortcuts", bar(
        button("Finish the story", () => {
          if (confirm(`Mark ${c.name}'s whole story as finished and move them to the ending in the Clock Tower? This also sets their quest items.`)) edit(() => c.finishStory(DATA));
        }),
        toggle("Saw the true ending (unlocks the Gallery)", c.flag(9999), on => c.flag(9999, on)),
        ...(c.cls === 3 ? [toggle("Knows the Toy Factory password", c.flag(4905), on => c.flag(4905, on))] : [])),
        hint("Finishing the story also unlocks its movies. Level, gear and chests stay as they are. A character with no skill on any button gets one on L, because the game's menu can crash without it.")),
      section("Story flags (advanced)", warn("These can leave a character stuck. Change them only if you know what they do."),
        bar(search), hint("Shows flags that are on until you search, up to 200 rows."), out)];
  },
};

function render() {
  // Rebuilding the page would drop keyboard focus, so put it back on the same control.
  const controls = () => [...document.querySelectorAll("nav button, main button, main input, main select")];
  const focus = controls().indexOf(document.activeElement);
  const card = c => {
    const b = el("button", { type: "button", onclick: () => { current = c; render(); } }, portrait(c.cls),
      el("span", {}, c.name || "?", el("small", {}, `Level ${c.level} ${CLASSES[c.cls]}`), el("small", {}, c.used ? "Used Quick Save" : c.quick ? "Quick Save" : "Main save")));
    b.ariaPressed = c.base === current.base;
    b.classList.toggle("used", c.used);
    return b;
  };
  const empty = (f, cls) => el("button", { type: "button", className: "used", onclick: () => pickSlot(f, cls) }, portrait(cls),
    el("span", {}, `Add ${CLASSES[cls]}`, el("small", {}, "Empty")));
  const list = save.characters();
  current = list.find(c => c.base === current?.base) ?? list[0];
  $("characters").replaceChildren(...[0, 1].map(f => el("div", { className: "file" }, el("h2", {}, `File ${f + 1}`),
    ...list.filter(c => c.file === f).map(card),
    ...[0, 1, 2, 3].filter(cls => !list.some(c => c.table === f * 2 && c.cls === cls)).map(cls => empty(f, cls)))));
  $("tabs").replaceChildren(...Object.keys(TABS).map(t => {
    const b = button(t, () => { tab = t; render(); });
    b.ariaPressed = t === tab;
    return b;
  }));
  $("view").replaceChildren(...(current ? TABS[tab](current) : [hint("This save has no characters. Add one above.")]));
  if (focus >= 0) controls()[focus]?.focus({ preventScroll: true });
}

function open(bytes, name) {
  [save, original, fileName, current, dirty] = [new Save(bytes), bytes, name, undefined, false];
  $("actions").hidden = false;
  $("drop").className = "small";
  $("drop").firstElementChild.textContent = `Editing ${name}. Drop or choose another save to switch.`;
  render();
}
async function load(file) {
  if (!file || dirty && !confirm("Discard your changes to the current save?")) return;
  try { open(await file.arrayBuffer(), file.name); say("Save opened. Pick a character below."); } catch (err) { say(err.message, true); }
}

$("file").onchange = e => { load(e.target.files[0]); e.target.value = ""; };
document.ondragover = e => { e.preventDefault(); $("drop").classList.add("over"); };
document.ondragleave = () => $("drop").classList.remove("over");
document.ondrop = e => { e.preventDefault(); $("drop").classList.remove("over"); load(e.dataTransfer.files[0]); };
$("undo").onclick = () => { if (!dirty || confirm("Undo every change since you opened this save?")) { open(original, fileName); say("All changes undone."); } };
$("download").onclick = () => {
  const url = URL.createObjectURL(new Blob([save.export()])), dot = fileName.lastIndexOf(".");
  el("a", { href: url, download: `${fileName.slice(0, dot)} (edited)${fileName.slice(dot)}` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  dirty = false;
  say("Downloaded. Start the game fresh with this file. An emulator save state would still hold the old data.");
};
window.onbeforeunload = e => { if (dirty) e.preventDefault(); };
