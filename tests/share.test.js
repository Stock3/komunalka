/* Tests for the SHARE block of index.html: the rows sent to the landlord (image and read-only link) and the
   link payload (encode/decode). Run: node tests/share.test.js
   All fixtures are synthetic: round numbers, fake ids, no real addresses, readings, amounts or accounts. */
"use strict";
var vm = require("vm");
var assert = require("assert");
var blocks = require("../tools/blocks");

var lib = blocks.load(), CALC = lib.CALC, SHARE = lib.SHARE;

/* ---- tiny async runner ---- */
var tests = [], passed = 0, failed = 0;
function test(name, fn){tests.push({name:name, fn:fn});}
var eq = assert.strictEqual, deq = assert.deepStrictEqual;
function ok(v, msg){assert.ok(v, msg);}
function clone(o){return JSON.parse(JSON.stringify(o));}
function rejects(p, kind, re){
  return p.then(function(){throw new Error("expected a rejection (" + kind + ")");}, function(e){
    eq(e.kind, kind, "kind: " + e.kind + " — " + e.message);
    if(re)ok(re.test(e.message), "message: " + e.message);
  });
}

/* ---- synthetic data ---- */
var ACC = "TEST-000", ACC2 = "TEST-111";
function fixture(){
  return {id:"a1", name:"Тестова адреса", archived:false, note:"не надсилати",
    services:[
      {id:"rent", name:"Оренда", type:"fixed", acc:ACC2, from:"2024-01", tariffs:[{from:"2024-01", price:1000}]},
      {id:"el", name:"Світло", type:"meter", unit:"кВт·год", acc:ACC, from:"2024-01",
        tariffs:[{from:"2024-01", price:{day:4.32, night:2.16}}],
        regs:[
          {id:"day", name:"День", from:"2024-01", starts:[{from:"2024-01", start:100}]},
          {id:"night", name:"Ніч", from:"2024-01", starts:[{from:"2024-01", start:50}]}
        ]},
      {id:"w", name:"Вода", type:"meter", unit:"м³", from:"2024-01", tariffs:[{from:"2024-01", price:30}],
        regs:[{id:"wr", name:"Лічильник", from:"2024-01", starts:[{from:"2024-01", start:0}, {from:"2024-03", start:0, oldEnd:25}]}]},
      {id:"net", name:"Інтернет", type:"manual", acc:ACC, from:"2024-01"}
    ],
    months:[
      {m:"2024-01", r:{el:{day:110, night:55}, w:{wr:10}}, man:{net:200}, bill:{rent:1000}},
      {m:"2024-02", r:{el:{day:120, night:60}, w:{wr:20}}, man:{net:200}},
      {m:"2024-03", r:{el:{day:130, night:65}, w:{wr:5}}, man:{net:"199,99"}},
      {m:"2024-04", r:{el:{day:140}}, man:{net:200}}
    ]};
}
function names(sh){return sh.rows.map(function(r){return r.name;});}
function rowsSum(sh){return sh.rows.reduce(function(a, r){return a + r.amount;}, 0);}

console.log("share.test.js");

/* ---- buildShare ---- */
test("buildShare: one row per register, fixed and manual rows carry only the amount", function(){
  var sh = SHARE.buildShare(fixture(), "2024-02");
  eq(sh.v, SHARE.V);
  eq(sh.address, "Тестова адреса");
  eq(sh.m, "2024-02");
  eq(sh.month, "лютий 2024");
  eq(SHARE.title(sh), "Тестова адреса · лютий 2024");
  deq(names(sh), ["Оренда", "Світло · День", "Світло · Ніч", "Вода", "Інтернет"]);
  deq(sh.rows[0], {name:"Оренда", prev:null, cur:null, diff:null, price:null, amount:100000});
  deq(sh.rows[4], {name:"Інтернет", prev:null, cur:null, diff:null, price:null, amount:20000});
  /* the single-register service is named without its register */
  deq(sh.rows[3], {name:"Вода", prev:"10", cur:"20", diff:"10", price:"30", amount:30000});
});

test("buildShare: per-register prices", function(){
  var sh = SHARE.buildShare(fixture(), "2024-02");
  deq(sh.rows[1], {name:"Світло · День", prev:"110", cur:"120", diff:"10", price:"4.32", amount:4320});
  deq(sh.rows[2], {name:"Світло · Ніч", prev:"55", cur:"60", diff:"5", price:"2.16", amount:1080});
});

test("buildShare: meter replacement with oldEnd gets its own row, before the new meter", function(){
  var sh = SHARE.buildShare(fixture(), "2024-03");
  deq(names(sh), ["Оренда", "Світло · День", "Світло · Ніч", "Вода (старий лічильник)", "Вода (новий лічильник)", "Інтернет"]);
  deq(sh.rows[3], {name:"Вода (старий лічильник)", prev:"20", cur:"25", diff:"5", price:"30", amount:15000});
  deq(sh.rows[4], {name:"Вода (новий лічильник)", prev:"0", cur:"5", diff:"5", price:"30", amount:15000});
  eq(sh.rows[5].amount, 19999);
});

test("buildShare: replacement of one register of several keeps the register's name", function(){
  var a = fixture();
  a.services[1].regs[0].starts.push({from:"2024-03", start:0, oldEnd:125});
  a.months[2].r.el.day = 8;
  var sh = SHARE.buildShare(a, "2024-03");
  deq(names(sh).slice(1, 4), ["Світло · День (старий лічильник)", "Світло · День (новий лічильник)", "Світло · Ніч"]);
  deq(sh.rows[1], {name:"Світло · День (старий лічильник)", prev:"120", cur:"125", diff:"5", price:"4.32", amount:2160});
  deq(sh.rows[2], {name:"Світло · День (новий лічильник)", prev:"0", cur:"8", diff:"8", price:"4.32", amount:3456});
});

test("buildShare: replacement without oldEnd — no row for the old meter", function(){
  var a = fixture();
  delete a.services[2].regs[0].starts[1].oldEnd;
  var sh = SHARE.buildShare(a, "2024-03");
  deq(names(sh), ["Оренда", "Світло · День", "Світло · Ніч", "Вода", "Інтернет"]);
  deq(sh.rows[3], {name:"Вода", prev:"0", cur:"5", diff:"5", price:"30", amount:15000});
});

test("buildShare: rows add up to the CALC total in every complete month", function(){
  var a = fixture();
  ["2024-01", "2024-02", "2024-03"].forEach(function(m){
    var sh = SHARE.buildShare(a, m), c = CALC.calcMonth(a, m);
    eq(c.status, CALC.STATUS.OK);
    eq(sh.total, c.total, m);
    eq(rowsSum(sh), c.total, m);
  });
  eq(SHARE.buildShare(a, "2024-03").total, 100000 + 4320 + 1080 + 15000 + 15000 + 19999);
});

test("buildShare: account numbers and unrelated fields never get in", function(){
  var a = fixture();
  ["2024-01", "2024-02", "2024-03"].forEach(function(m){
    var sh = SHARE.buildShare(a, m), text = JSON.stringify(sh) + JSON.stringify(SHARE.toWire(sh));
    ok(text.indexOf(ACC) < 0 && text.indexOf(ACC2) < 0, "acc leaked in " + m);
    ok(text.indexOf("acc") < 0, "acc key in " + m);
    ok(text.indexOf("не надсилати") < 0, "address note leaked");
    ok(text.indexOf("bill") < 0 && text.indexOf("kWh") < 0, "unrelated data");
    deq(Object.keys(sh).sort(), ["address", "m", "month", "rows", "total", "v"]);
    deq(Object.keys(SHARE.toWire(sh)).sort(), ["a", "m", "r", "t", "v"]);
  });
});

test("buildShare: incomplete month is rejected with the reason", function(){
  var a = fixture();
  ["2024-04", "2024-05"].forEach(function(m){
    assert.throws(function(){SHARE.buildShare(a, m);}, function(e){return e.kind === "notready" && /заповнений/.test(e.message);});
    ok(/заповнений/.test(SHARE.reason(a, m)));
  });
  delete a.months[1].man.net;
  ok(/заповнений/.test(SHARE.reason(a, "2024-02")));
  eq(SHARE.reason(a, "2024-01"), null);
});

test("buildShare: month with an error is rejected, even if nothing is missing", function(){
  var a = fixture();
  a.months[1].r.el.day = 105; // less than the previous reading
  assert.throws(function(){SHARE.buildShare(a, "2024-02");}, function(e){return e.kind === "notready" && /без помилок/.test(e.message);});
  var b = fixture();
  b.months[1].man.net = "abc";
  ok(/без помилок/.test(SHARE.reason(b, "2024-02")));
  var c = fixture();
  c.services[2].tariffs = [];
  ok(/без помилок/.test(SHARE.reason(c, "2024-01")));
});

test("buildShare: an optional service with no amount is left out; with an amount it is a row", function(){
  var a = fixture();
  a.services[3].optional = true;
  delete a.months[1].man;
  var sh = SHARE.buildShare(a, "2024-02");
  deq(names(sh), ["Оренда", "Світло · День", "Світло · Ніч", "Вода"]);
  eq(sh.total, CALC.calcMonth(a, "2024-02").total);eq(rowsSum(sh), sh.total);
  eq(SHARE.reason(a, "2024-02"), null);
  deq(names(SHARE.buildShare(a, "2024-01")).slice(-1), ["Інтернет"]);
  /* the link carries the same rows */
  return SHARE.encode(sh).then(SHARE.decode).then(function(back){
    deq(names(back), names(sh));eq(back.total, sh.total);
    /* a month where only an optional, not charged service is active has nothing to send */
    var b = {id:"b", name:"Т", services:[{id:"net", name:"Інтернет", type:"manual", optional:true, from:"2024-01"}], months:[{m:"2024-01", bill:{net:1}}]};
    eq(CALC.calcMonth(b, "2024-01").status, CALC.STATUS.OK);
    ok(/нічого не нараховано/.test(SHARE.reason(b, "2024-01")));
  });
});

test("buildShare: months with no active service and bad input are rejected", function(){
  ok(/жодна послуга/.test(SHARE.reason(fixture(), "2023-12")));
  ok(SHARE.reason(fixture(), "2024-13"));
  ok(SHARE.reason(null, "2024-01"));
});

test("buildShare: a warning (2x consumption) does not block sending", function(){
  var a = fixture();
  a.months[2].r.el.day = 200; // 80 against an average of 10
  ok(CALC.calcMonth(a, "2024-03").issues.some(function(i){return i.level === "warning";}));
  eq(SHARE.buildShare(a, "2024-03").rows[1].diff, "80");
});

/* ---- formatting ---- */
test("cells: thousands, comma, prices to the kopeck, money", function(){
  eq(SHARE.num("12345.5"), "12\u202f345,5");
  eq(SHARE.num("0"), "0");
  eq(SHARE.num(null), "");
  eq(SHARE.price("4.3"), "4,30");
  eq(SHARE.price("30"), "30,00");
  eq(SHARE.price("2.6406"), "2,6406");
  deq(SHARE.cells({name:"Вода", prev:"12000", cur:"12010.5", diff:"10.5", price:"30", amount:31500}),
    ["Вода", "12\u202f000", "12\u202f010,5", "10,5", "30,00", "315,00"]);
  deq(SHARE.cells({name:"Оренда", prev:null, cur:null, diff:null, price:null, amount:123456}),
    ["Оренда", "", "", "", "", "1\u202f234,56"]);
  eq(SHARE.HEAD.length, 6);
});

/* ---- link payload ---- */
function ukr(){
  var a = fixture();
  a.name = "Квартира «Ґанок» — їжак, Євген’є";
  a.services[0].name = "Утримання будинку і прибудинкової території";
  return SHARE.buildShare(a, "2024-03");
}

test("encode/decode: compressed round trip with Ukrainian text", function(){
  var sh = ukr();
  return SHARE.encode(sh).then(function(p){
    ok(/^1z\.[A-Za-z0-9_-]+$/.test(p), p);
    return SHARE.decode(p);
  }).then(function(back){deq(back, sh);});
});

test("encode/decode: plain base64url JSON when compression is off", function(){
  var sh = ukr();
  return SHARE.encode(sh, {plain:true}).then(function(p){
    ok(/^1j\.[A-Za-z0-9_-]+$/.test(p), p);
    eq(JSON.parse(Buffer.from(p.slice(3), "base64url").toString("utf8")).a, sh.address);
    return SHARE.decode(p);
  }).then(function(back){deq(back, sh);});
});

test("encode: the payload carries no account numbers; a usual month stays a short link", function(){
  var sh = SHARE.buildShare(fixture(), "2024-03");
  return Promise.all([SHARE.encode(sh), SHARE.encode(sh, {plain:true})]).then(function(ps){
    var text = Buffer.from(ps[1].slice(3), "base64url").toString("utf8");
    ok(text.indexOf(ACC) < 0 && text.indexOf("acc") < 0, text);
    var url = SHARE.link(ps[0]);
    eq(url.indexOf(SHARE.HOME + "#v=1z."), 0);
    ok(url.length < 2000, "length " + url.length);
    ok(ps[0].length < ps[1].length, "compression helps");
  });
});

test("link and fromHash", function(){
  eq(SHARE.link("1j.abc", "http://localhost:8000/"), "http://localhost:8000/#v=1j.abc");
  eq(SHARE.fromHash("#v=1z.abc-_"), "1z.abc-_");
  eq(SHARE.fromHash("#v="), "");
  eq(SHARE.fromHash("#month"), null);
  eq(SHARE.fromHash(""), null);
  eq(SHARE.fromHash("#vv=1"), null);
});

/* ---- area services: a row with the area and the price per m² (format version 2) ---- */
function areaFixture(){
  var a = fixture();a.area = "62,5";
  a.services.push({id:"kv", name:"Квартплата", type:"area", from:"2024-01", tariffs:[{from:"2024-01", price:12.34}]});
  return a;
}
test("area: a row with the area and the price per m²; the payload says version 2", function(){
  var a = areaFixture(), sh = SHARE.buildShare(a, "2024-02"), r = sh.rows[sh.rows.length - 1];
  deq(r, {name:"Квартплата", prev:null, cur:null, diff:null, price:"12.34", amount:77125, area:"62.5"});
  eq(sh.v, 2);eq(sh.total, CALC.calcMonth(a, "2024-02").total);eq(rowsSum(sh), sh.total);
  deq(SHARE.cells(r), ["Квартплата · 62,5 м²", "", "", "", "12,34", "771,25"]);
  eq(SHARE.buildShare(fixture(), "2024-02").v, 1); // without area rows nothing changes
  eq(SHARE.toWire(sh).v, 2);
  deq(SHARE.toWire(sh).r[sh.rows.length - 1], ["Квартплата", "62.5", "12.34", 77125]);
  delete a.area;
  assert.throws(function(){SHARE.buildShare(a, "2024-02");}, function(e){return e.kind === "notready";});
});
test("area: encode/decode keep the row; ordinary months keep version 1 links; v1 cannot carry area rows", function(){
  var sh = SHARE.buildShare(areaFixture(), "2024-02");
  return Promise.all([SHARE.encode(sh), SHARE.encode(sh, {plain:true}), SHARE.encode(SHARE.buildShare(fixture(), "2024-02"))]).then(function(p){
    ok(/^2z\./.test(p[0]), p[0]);ok(/^2j\./.test(p[1]), p[1]);ok(/^1z\./.test(p[2]), p[2]);
    var w = SHARE.toWire(sh);w.v = 1;
    var v1 = "1j." + Buffer.from(JSON.stringify(w)).toString("base64url");
    return Promise.all([SHARE.decode(p[0]), SHARE.decode(p[1]), rejects(SHARE.decode(v1), "broken", /пошкоджене/)]);
  }).then(function(x){
    deq(x[0], sh);deq(x[1], sh);
  });
});
test("decode: version check", function(){
  var sh = SHARE.buildShare(fixture(), "2024-01");
  var newer = SHARE.toWire(sh);newer.v = 2;
  var inner = "1j." + Buffer.from(JSON.stringify(newer)).toString("base64url");
  return SHARE.encode(sh).then(function(p){
    return Promise.all([
      rejects(SHARE.decode("3" + p.slice(1)), "version", /новішою версією/),
      rejects(SHARE.decode("2" + p.slice(1)), "version", /Невідома версія/), // the prefix and the JSON must name the same version
      rejects(SHARE.decode("0" + p.slice(1)), "version", /Невідома версія/),
      rejects(SHARE.decode(inner), "version", /Невідома версія/)
    ]);
  });
});

test("decode: corrupted, truncated or tampered payloads give a friendly error", function(){
  var sh = SHARE.buildShare(fixture(), "2024-03");
  function wire(fn){var w = SHARE.toWire(sh);fn(w);return "1j." + Buffer.from(JSON.stringify(w)).toString("base64url");}
  return Promise.all([SHARE.encode(sh), SHARE.encode(sh, {plain:true})]).then(function(ps){
    var z = ps[0], j = ps[1], mid = 3 + Math.floor((z.length - 3) / 2);
    var flipped = z.slice(0, mid) + (z.charAt(mid) === "A" ? "B" : "A") + z.slice(mid + 1);
    var bad = [
      "", "abc", "1z.", "1j.", "1x." + z.slice(3), "1j.@@@", "1j.a",
      z.slice(0, Math.floor(z.length / 2)), j.slice(0, j.length - 5), flipped,
      "1j." + Buffer.from("не json").toString("base64url"),
      "1j." + Buffer.from([0xff, 0xfe, 0xfd]).toString("base64url"),
      wire(function(w){w.t += 1;}),                       // rows do not add up
      wire(function(w){w.r[1][1] = "<b>1</b>";}),           // not a number
      wire(function(w){w.r[0] = [123, 100000];}),            // name not text
      wire(function(w){w.r[0].push("x");}),                  // wrong row length
      wire(function(w){w.m = "2024-13";}),
      wire(function(w){w.r = [];w.t = 0;}),
      wire(function(w){w.r[0][1] = 0.5;w.t += 0.5 - 100000;}) // kopecks must be whole
    ];
    return Promise.all(bad.map(function(p, i){
      return SHARE.decode(p).then(function(x){
        /* a flipped bit can still inflate to valid data; then it must at least be a consistent share */
        if(p === flipped && rowsSum(x) === x.total)return;
        throw new Error("accepted bad payload #" + i);
      }, function(e){
        ok(e.kind === "broken" || e.kind === "version", "#" + i + " kind " + e.kind);
        ok(/Посилання|версія/.test(e.message), e.message);
      });
    }));
  });
});

test("decode: a decompression bomb is refused", function(){
  var cs = new CompressionStream("deflate-raw"), w = cs.writable.getWriter();
  w.write(new Uint8Array(4 * 1024 * 1024));w.close();
  return new Response(cs.readable).arrayBuffer().then(function(buf){
    var p = "1z." + Buffer.from(buf).toString("base64url");
    ok(p.length < 10000);
    return rejects(SHARE.decode(p), "broken");
  });
});

/* ---- without CompressionStream (older browsers) ---- */
function bare(withCompression){
  var sandbox = {TextEncoder:TextEncoder, TextDecoder:TextDecoder};
  if(withCompression){sandbox.CompressionStream = CompressionStream;sandbox.DecompressionStream = DecompressionStream;}
  var api = vm.runInNewContext("(" + lib.src.SHARE + ")", sandbox)(CALC, lib.DATA);
  return {api:api, sandbox:sandbox};
}

test("no CompressionStream: plain payload that any browser can open", function(){
  var old = bare(false).api, sh = clone(SHARE.buildShare(fixture(), "2024-03"));
  return old.encode(sh).then(function(p){
    ok(/^1j\./.test(p), p);
    return SHARE.decode(p);
  }).then(function(back){deq(back, sh);});
});

test("no DecompressionStream: a compressed link gives a clear error", function(){
  var old = bare(false).api, sh = SHARE.buildShare(fixture(), "2024-03");
  return SHARE.encode(sh).then(function(p){return rejects(old.decode(p), "unsupported", /браузер/);});
});

/* ---- block hygiene ---- */
test("SHARE block needs no DOM, window or storage globals", function(){
  var b = bare(true);
  eq(typeof b.api.buildShare, "function");
  deq(Object.keys(b.sandbox).sort(), ["CompressionStream", "DecompressionStream", "TextDecoder", "TextEncoder"]);
  var sh = clone(b.api.buildShare(fixture(), "2024-02"));
  return b.api.encode(sh).then(function(p){return b.api.decode(p);}).then(function(back){deq(clone(back), sh);});
});

/* ---- header: the street address, not the internal name ---- */
test("header: full address without the name or emoji; the link carries the same", function(){
  var a = fixture();
  a.emoji = "🏡";a.street = "Тестова";a.house = "1";a.flat = "2";
  var sh = SHARE.buildShare(a, "2024-02");
  eq(sh.address, "вул. Тестова, буд. 1, кв. 2");
  eq(SHARE.title(sh), "вул. Тестова, буд. 1, кв. 2 · лютий 2024");
  var all = JSON.stringify(sh) + JSON.stringify(SHARE.toWire(sh));
  ok(all.indexOf("Тестова адреса") < 0, "name leaked");
  ok(all.indexOf("🏡") < 0, "emoji leaked");
  return SHARE.encode(sh).then(SHARE.decode).then(function(x){eq(SHARE.title(x), SHARE.title(sh));});
});

test("header: one part is enough; with none the name stands in (never the emoji)", function(){
  var a = fixture();
  a.emoji = "🏡";a.flat = "7";
  eq(SHARE.buildShare(a, "2024-02").address, "кв. 7");
  a.flat = "";
  eq(SHARE.buildShare(a, "2024-02").address, "Тестова адреса");
});

test("header: overlong parts from a hand-edited file are cut, so the link still works", function(){
  var a = fixture();
  a.street = new Array(400).join("а");
  var sh = SHARE.buildShare(a, "2024-02");
  eq(sh.address.length, 200);
  return SHARE.encode(sh);
});

/* ---- run ---- */
tests.reduce(function(p, t){
  return p.then(function(){return t.fn();}).then(function(){passed++;console.log("  ok   " + t.name);}, function(e){
    failed++;console.log("  FAIL " + t.name + "\n       " + String(e && e.message || e).split("\n").join("\n       "));
  });
}, Promise.resolve()).then(function(){
  console.log("\n" + passed + " passed, " + failed + " failed");
  process.exit(failed ? 1 : 0);
});
