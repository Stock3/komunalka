/* Tests for the ENTRY block of index.html: parsing typed values, building a month entry, the save mutators
   (also re-applied to fresh data after a conflict), live preview, drafts. Run: node tests/entry.test.js
   All fixtures are synthetic: round numbers, fake ids, no real addresses, readings, amounts or accounts. */
"use strict";
var vm = require("vm");
var assert = require("assert");
var blocks = require("../tools/blocks");
var fake = require("./fake-github");

var lib = blocks.load(), CALC = lib.CALC, DATA = lib.DATA, ENTRY = lib.ENTRY;

/* ---- tiny async runner ---- */
var tests = [], passed = 0, failed = 0;
function test(name, fn){tests.push({name:name, fn:fn});}
var eq = assert.strictEqual, deq = assert.deepStrictEqual;
function ok(v, msg){assert.ok(v, msg);}
function clone(o){return JSON.parse(JSON.stringify(o));}
var K = ENTRY.key;

/* ---- synthetic data ---- */
function fixture(){
  return {v:1, extra:{keep:"невідоме поле"}, addresses:[{
    id:"a1", name:"Тестова адреса", archived:false, note:"залишити",
    services:[
      {id:"rent", name:"Оренда", type:"fixed", from:"2024-01", tariffs:[{from:"2024-01", price:1000}]},
      {id:"el", name:"Світло", type:"meter", unit:"кВт·год", from:"2024-01",
        tariffs:[{from:"2024-01", price:{day:4, night:2}}],
        regs:[
          {id:"day", name:"День", from:"2024-01", starts:[{from:"2024-01", start:100}]},
          {id:"night", name:"Ніч", from:"2024-01", starts:[{from:"2024-01", start:50}]},
          {id:"old", name:"Старий", from:"2024-01", to:"2024-02", starts:[{from:"2024-01", start:0}]}
        ]},
      {id:"net", name:"Інтернет", type:"manual", from:"2024-01"},
      {id:"gas", name:"Газ", type:"fixed", from:"2024-01", to:"2024-02", tariffs:[{from:"2024-01", price:50}]}
    ],
    months:[
      {m:"2024-01", r:{el:{day:110, night:55, old:10}}, man:{net:200}, bill:{rent:1000, gas:50}, memo:"невідоме поле місяця"},
      {m:"2024-02", r:{el:{day:120, night:60}}, man:{net:200}}
    ]
  }]};
}
function addr(d){return d.addresses[0];}
function month(d, m){return addr(d).months.filter(function(x){return x.m === m;})[0];}
function mkStore(srv){return DATA.store({owner:"test-owner", repo:"test-repo", token:"TEST-TOKEN", fetch:srv.fetch});}
/* a localStorage-like object in memory; `broken` makes every call throw (private mode, quota) */
function memStorage(broken){
  var keys = [], vals = {};
  var s = {
    get length(){if(broken)throw new Error("denied");return keys.length;},
    key:function(i){if(broken)throw new Error("denied");return keys[i] === undefined ? null : keys[i];},
    getItem:function(k){if(broken)throw new Error("denied");return k in vals ? vals[k] : null;},
    setItem:function(k, v){if(broken)throw new Error("quota");if(!(k in vals))keys.push(k);vals[k] = String(v);},
    removeItem:function(k){if(broken)throw new Error("denied");if(!(k in vals))return;delete vals[k];keys.splice(keys.indexOf(k), 1);}
  };
  return s;
}

console.log("entry.test.js");

/* ---- parsing what was typed ---- */
test("parse: comma or dot, spaces, exact value, empty", function(){
  deq(ENTRY.parse("12,5", "r").value, 12.5);
  deq(ENTRY.parse(" 12.50 ", "r").value, 12.5);
  deq(ENTRY.parse("1 234,5", "man").value, 1234.5);
  deq(ENTRY.parse("007", "r").value, 7);
  deq(ENTRY.parse("0,1", "r").value, 0.1);
  eq(ENTRY.parse("0,1000000000000000000001", "r").value, "0.1000000000000000000001"); // would lose digits as a JS number
  ok(ENTRY.parse("", "r").empty);ok(ENTRY.parse("   ", "r").empty);ok(ENTRY.parse(undefined, "r").empty);
});
test("parse: not a number, negative readings and amounts; negative bills are allowed", function(){
  eq(ENTRY.parse("12a", "r").err, "не число");
  eq(ENTRY.parse("1,2,3", "r").err, "не число");
  eq(ENTRY.parse(",", "man").err, "не число");
  ok(/відʼємним/.test(ENTRY.parse("-5", "r").err));
  ok(/відʼємною/.test(ENTRY.parse("-5", "man").err));
  eq(ENTRY.parse("-12,5", "bill").value, -12.5);
});
test("toText: stored value to input text with a comma", function(){
  eq(ENTRY.toText(12.5), "12,5");eq(ENTRY.toText("12.50"), "12,5");eq(ENTRY.toText("7,25"), "7,25");
  eq(ENTRY.toText(undefined), "");eq(ENTRY.toText(""), "");eq(ENTRY.toText("x"), "x");
});

/* ---- form fields ---- */
test("fields: active registers and manual services; fixed has no input", function(){
  var a = addr(fixture());
  /* 2024-01 is the meters' first month: «Попередній» (st) is typed there too */
  deq(ENTRY.fields(a, "2024-01", "month").map(function(f){return f.k;}),
    [K("r", "el", "day"), K("st", "el", "day"), K("r", "el", "night"), K("st", "el", "night"), K("r", "el", "old"), K("st", "el", "old"), K("man", "net")]);
  deq(ENTRY.fields(a, "2024-02", "month").map(function(f){return f.k;}), // "old" register ended
    [K("r", "el", "day"), K("r", "el", "night"), K("man", "net")]);
});
test("fields: reconciliation has a bill per active service plus already billed ones", function(){
  var a = addr(fixture());
  deq(ENTRY.fields(a, "2024-01", "recon").map(function(f){return f.s;}), ["rent", "el", "net", "gas"]);
  var d = fixture();month(d, "2024-02").bill = {gas:5, other:1};
  var f = ENTRY.fields(addr(d), "2024-02", "recon");
  deq(f.map(function(x){return x.s;}), ["rent", "el", "net", "gas", "other"]);
  eq(f[3].svc.name, "Газ");eq(f[4].svc, null);
});

/* ---- building the month entry from inputs ---- */
test("new month from inputs: comma decimals stored as numbers, empty fields not stored", function(){
  var d = fixture(), vals = {};
  vals[K("r", "el", "day")] = "125,5";vals[K("r", "el", "night")] = "";vals[K("man", "net")] = " 200,50 ";
  var ch = ENTRY.changes(addr(d), "2024-03", vals);
  deq(ch.errors, {});eq(ch.keys.length, 2);
  ENTRY.apply(d, "a1", "2024-03", ch);
  deq(month(d, "2024-03"), {m:"2024-03", r:{el:{day:125.5}}, man:{net:200.5}});
  deq(addr(d).months.map(function(x){return x.m;}), ["2024-01", "2024-02", "2024-03"]);
});
test("a month between others is inserted in order", function(){
  var d = fixture();addr(d).months[1].m = "2024-04";
  var vals = {};vals[K("man", "net")] = "1";
  ENTRY.apply(d, "a1", "2024-03", ENTRY.changes(addr(d), "2024-03", vals));
  deq(addr(d).months.map(function(x){return x.m;}), ["2024-01", "2024-03", "2024-04"]);
});
test("editing a past month: only typed fields change, other and unknown fields stay", function(){
  var d = fixture(), vals = {};
  vals[K("r", "el", "day")] = "111";vals[K("r", "el", "night")] = "55"; // night unchanged
  var ch = ENTRY.changes(addr(d), "2024-01", vals);
  deq(ch.keys, [K("r", "el", "day")]);
  ENTRY.apply(d, "a1", "2024-01", ch);
  deq(month(d, "2024-01"), {m:"2024-01", r:{el:{day:111, night:55, old:10}}, man:{net:200}, bill:{rent:1000, gas:50}, memo:"невідоме поле місяця"});
  eq(addr(d).note, "залишити");deq(d.extra, {keep:"невідоме поле"});
});
test("text equal to the saved value is no change (12,50 = 12.5 = \"12,5\")", function(){
  var d = fixture();month(d, "2024-02").man.net = "12,5";
  var vals = {};vals[K("man", "net")] = "12,50";vals[K("r", "el", "day")] = "120";
  var ch = ENTRY.changes(addr(d), "2024-02", vals);
  deq(ch.keys, []);deq(ENTRY.prune(addr(d), "2024-02", vals), {});
});
test("clearing a field removes the value; empty objects and an empty month are dropped", function(){
  var d = fixture(), vals = {};
  vals[K("r", "el", "day")] = "";vals[K("r", "el", "night")] = " ";vals[K("man", "net")] = "";
  var ch = ENTRY.changes(addr(d), "2024-02", vals);
  eq(ch.del.length, 3);
  ENTRY.apply(d, "a1", "2024-02", ch);
  eq(month(d, "2024-02"), undefined);
  // a month that still has something (bill) stays
  d = fixture();vals = {};vals[K("r", "el", "day")] = "";vals[K("r", "el", "night")] = "";vals[K("r", "el", "old")] = "";vals[K("man", "net")] = "";
  ENTRY.apply(d, "a1", "2024-01", ENTRY.changes(addr(d), "2024-01", vals));
  deq(month(d, "2024-01"), {m:"2024-01", bill:{rent:1000, gas:50}, memo:"невідоме поле місяця"});
});
test("invalid text: an error per field, never stored by the mutator", function(){
  var d = fixture(), vals = {};
  vals[K("r", "el", "day")] = "12a";vals[K("man", "net")] = "-1";
  var ch = ENTRY.changes(addr(d), "2024-03", vals);
  eq(ch.errors[K("r", "el", "day")], "не число");ok(/відʼємною/.test(ch.errors[K("man", "net")]));
  eq(ch.set.length, 0);eq(ch.bad.length, 2);
  ENTRY.apply(d, "a1", "2024-03", ch);
  eq(month(d, "2024-03"), undefined);
});
test("bills: comma decimals, negatives, clearing", function(){
  var d = fixture(), vals = {};
  vals[K("bill", "el")] = "45,5";vals[K("bill", "net")] = "-10";vals[K("bill", "rent")] = "1000";vals[K("bill", "gas")] = "";
  var ch = ENTRY.changes(addr(d), "2024-01", vals);
  deq(ch.keys, [K("bill", "el"), K("bill", "net"), K("bill", "gas")]);
  ENTRY.apply(d, "a1", "2024-01", ch);
  deq(month(d, "2024-01").bill, {rent:1000, el:45.5, net:-10});
  deq(month(d, "2024-01").r, {el:{day:110, night:55, old:10}});
});
test("apply: unknown address or broken month data is refused", function(){
  var d = fixture();
  assert.throws(function(){ENTRY.apply(d, "nope", "2024-01", {set:[], del:[]});}, /Адресу не знайдено/);
  month(d, "2024-01").man = [1];
  assert.throws(function(){ENTRY.apply(d, "a1", "2024-01", {set:[{f:"man", s:"net", value:1}], del:[]});}, /пошкоджені/);
  assert.throws(function(){ENTRY.apply(d, "a1", "2024-13", {set:[], del:[]});}, /Некоректний місяць/);
});

/* ---- live preview ---- */
test("preview: live totals; incomplete month has no total; invalid text is an error", function(){
  var d = fixture(), a = addr(d), before = clone(a), vals = {};
  vals[K("r", "el", "day")] = "130";
  var c = CALC.calcMonth(ENTRY.preview(a, "2024-03", ENTRY.changes(a, "2024-03", vals)), "2024-03");
  eq(c.status, CALC.STATUS.MISSING);eq(c.total, null); // night and net missing: never a partial total
  vals[K("r", "el", "night")] = "62,5";vals[K("man", "net")] = "200";
  c = CALC.calcMonth(ENTRY.preview(a, "2024-03", ENTRY.changes(a, "2024-03", vals)), "2024-03");
  eq(c.status, CALC.STATUS.OK);eq(c.total, 100000 + 4000 + 500 + 20000); // rent + 10×4 + 2,5×2 + 200
  vals[K("r", "el", "night")] = "5x";
  c = CALC.calcMonth(ENTRY.preview(a, "2024-03", ENTRY.changes(a, "2024-03", vals)), "2024-03");
  eq(c.status, CALC.STATUS.ERROR);eq(c.total, null);
  vals[K("r", "el", "night")] = "59"; // lower than the previous 60
  c = CALC.calcMonth(ENTRY.preview(a, "2024-03", ENTRY.changes(a, "2024-03", vals)), "2024-03");
  eq(c.status, CALC.STATUS.ERROR);ok(c.issues.some(function(x){return x.reg === "night" && /менший за попередній 60/.test(x.msg);}));
  deq(a, before); // the address itself is untouched
});
test("optional manual service: the field is marked, empty is a complete month, clearing removes the amount", function(){
  var d = fixture(), a = addr(d);
  a.services[2].optional = true;
  var net = ENTRY.fields(a, "2024-03", "month").filter(function(f){return f.f === "man";})[0];
  eq(net.opt, true);
  eq(ENTRY.fields(addr(fixture()), "2024-03", "month").filter(function(f){return f.f === "man";})[0].opt, false);
  var vals = {};
  vals[K("r", "el", "day")] = "130";vals[K("r", "el", "night")] = "65";
  var c = CALC.calcMonth(ENTRY.preview(a, "2024-03", ENTRY.changes(a, "2024-03", vals)), "2024-03");
  eq(c.status, CALC.STATUS.OK);eq(c.total, 100000 + 4000 + 1000); // rent + 10×4 + 5×2, the internet not charged
  eq(c.services.filter(function(s){return s.id === "net";})[0].none, true);
  vals[K("man", "net")] = "1 200";
  c = CALC.calcMonth(ENTRY.preview(a, "2024-03", ENTRY.changes(a, "2024-03", vals)), "2024-03");
  eq(c.total, 100000 + 4000 + 1000 + 120000);
  /* clearing a saved amount of an optional service: removed, the month stays complete */
  var v2 = {};v2[K("man", "net")] = "";
  var ch = ENTRY.changes(a, "2024-02", v2);
  deq(ch.del, [{f:"man", s:"net", g:undefined}]);
  ENTRY.apply(d, "a1", "2024-02", ch);
  eq(month(d, "2024-02").man, undefined);
  eq(CALC.calcMonth(a, "2024-02").status, CALC.STATUS.OK);
});
test("preview: reconciliation with typed bills", function(){
  var a = addr(fixture()), vals = {};
  vals[K("bill", "el")] = "70";vals[K("bill", "net")] = "200";
  var r = CALC.reconcile(ENTRY.preview(a, "2024-02", ENTRY.changes(a, "2024-02", vals)), "2024-02");
  var el = r.rows.filter(function(x){return x.id === "el";})[0];
  eq(el.calc, 5000);eq(el.bill, 7000);eq(el.diff, 2000); // 10×4 + 5×2 = 50, billed 70
  eq(r.complete, false); // rent has no bill
});
test("prevReading: previous month, start of the meter, replaced meter", function(){
  var a = addr(fixture());
  deq(CALC.prevReading(a, "el", "day", "2024-03"), {value:"120", m:"2024-02"});
  deq(CALC.prevReading(a, "el", "day", "2024-01"), {value:"100", m:null, newMeter:false});
  a.services[1].regs[0].starts.push({from:"2024-03", start:5, oldEnd:125});
  deq(CALC.prevReading(a, "el", "day", "2024-03"), {value:"5", m:null, newMeter:true});
  eq(CALC.prevReading(a, "el", "nope", "2024-03"), null);
});

/* ---- the mutators on fresh data after a conflict ---- */
test("readings: after a conflict the same change is applied to fresh data, the other change is kept", function(){
  var srv = fake.server(fixture()), s = mkStore(srv), vals = {};
  return s.load().then(function(d){
    vals[K("r", "el", "day")] = "130,5";vals[K("r", "el", "night")] = "65";vals[K("man", "net")] = "";
    var ch = ENTRY.changes(addr(d), "2024-02", vals);
    // meanwhile on another device: a bill for the same month, a new later month, the old night reading fixed
    srv.edit(function(x){month(x, "2024-02").bill = {rent:1000};month(x, "2024-02").r.el.night = 61;addr(x).months.push({m:"2024-03", man:{net:300}});});
    return s.save(function(x){ENTRY.apply(x, "a1", "2024-02", ch);}, ENTRY.message("month", "2024-02", addr(d)));
  }).then(function(){
    eq(fake.methods(srv), "GET PUT GET PUT");
    eq(srv.log[3].body.message, "Показники 2024-02 · Тестова адреса");
    var saved = srv.json();
    deq(month(saved, "2024-02"), {m:"2024-02", r:{el:{day:130.5, night:65}}, bill:{rent:1000}});
    deq(month(saved, "2024-03"), {m:"2024-03", man:{net:300}});
    deq(saved.extra, {keep:"невідоме поле"});
  });
});
test("bills: after a conflict the same change is applied to fresh data, readings saved elsewhere are kept", function(){
  var srv = fake.server(fixture()), s = mkStore(srv), vals = {};
  return s.load().then(function(d){
    vals[K("bill", "rent")] = "1000";vals[K("bill", "el")] = "50,25";
    var ch = ENTRY.changes(addr(d), "2024-03", vals); // a month that does not exist yet here
    srv.edit(function(x){addr(x).months.push({m:"2024-03", r:{el:{day:130, night:65}}, man:{net:200}});});
    return s.save(function(x){ENTRY.apply(x, "a1", "2024-03", ch);}, ENTRY.message("recon", "2024-03", addr(d)));
  }).then(function(){
    eq(fake.methods(srv), "GET PUT GET PUT");
    eq(srv.log[3].body.message, "Звірка 2024-03 · Тестова адреса");
    var saved = srv.json();
    eq(addr(saved).months.filter(function(x){return x.m === "2024-03";}).length, 1); // no duplicate month
    deq(month(saved, "2024-03"), {m:"2024-03", r:{el:{day:130, night:65}}, man:{net:200}, bill:{rent:1000, el:50.25}});
  });
});
test("a mutator whose address disappeared meanwhile fails without writing", function(){
  var srv = fake.server(fixture()), s = mkStore(srv), vals = {};
  return s.load().then(function(d){
    vals[K("man", "net")] = "1";
    var ch = ENTRY.changes(addr(d), "2024-03", vals);
    srv.edit(function(x){addr(x).id = "renamed";});
    return s.save(function(x){ENTRY.apply(x, "a1", "2024-03", ch);}, "x").then(function(){throw new Error("expected a rejection");}, function(e){return e;});
  }).then(function(e){
    ok(/Адресу не знайдено/.test(e.message));
    eq(fake.methods(srv), "GET PUT GET");
    eq(month(srv.json(), "2024-03"), undefined);
  });
});

/* ---- new month, commit message ---- */
test("newMonth: after the latest month; first service month or today without data", function(){
  eq(ENTRY.newMonth(addr(fixture()), "2026-12"), "2024-03");
  var a = addr(fixture());a.months.push({m:"2024-12"});
  eq(ENTRY.newMonth(a, "2026-12"), "2025-01");
  a.months = [];
  eq(ENTRY.newMonth(a, "2026-12"), "2024-01");
  eq(ENTRY.newMonth({services:[], months:[]}, "2026-12"), "2026-12");
  eq(ENTRY.newMonth({services:[{from:"2027-03"}], months:[]}, "2026-12"), "2026-12");
});
test("message: Ukrainian commit message with month and address", function(){
  eq(ENTRY.message("month", "2026-12", {name:"Тестова адреса"}), "Показники 2026-12 · Тестова адреса");
  eq(ENTRY.message("recon", "2026-12", {id:"a1"}), "Звірка 2026-12 · a1");
});

/* ---- drafts ---- */
test("drafts: save, restore, clear; per form, address and month", function(){
  var ls = memStorage(), dr = ENTRY.drafts(ls, "test-owner/test-repo"), v = {};
  v[K("r", "el", "day")] = "130,5";
  ok(dr.put("month", "a1", "2024-03", v));
  // a reload: a new drafts object over the same storage sees it
  var again = ENTRY.drafts(ls, "test-owner/test-repo");
  deq(again.get("month", "a1", "2024-03"), v);
  deq(again.get("recon", "a1", "2024-03"), {});
  deq(again.get("month", "a2", "2024-03"), {});
  deq(again.get("month", "a1", "2024-04"), {});
  dr.put("recon", "a1", "2024-01", {x:"1"});dr.put("month", "a2", "2024-05", {x:"1"});
  deq(again.months("a1"), ["2024-01", "2024-03"]);
  deq(again.months("a1", "month"), ["2024-03"]);
  eq(again.list().length, 3);
  again.clear("month", "a1", "2024-03");
  deq(dr.get("month", "a1", "2024-03"), {});
  deq(dr.months("a1"), ["2024-01"]);
});
test("drafts: an empty draft is removed; other scopes are separate; clearAll wipes every draft only", function(){
  var ls = memStorage(), dr = ENTRY.drafts(ls, "o/r"), other = ENTRY.drafts(ls, "o/other");
  ls.setItem("komunalka.theme", "dark");
  dr.put("month", "a1", "2024-03", {x:"1"});
  dr.put("month", "a1", "2024-03", {});
  eq(ls.length, 1);
  dr.put("month", "a1", "2024-03", {x:"1"});other.put("month", "a1", "2024-04", {y:"2"});
  deq(dr.months("a1"), ["2024-03"]);deq(other.months("a1"), ["2024-04"]);
  ls.setItem("komunalka.draft.garbage", "{");
  deq(dr.get("month", "a1", "2024-03"), {x:"1"});
  dr.clearAll();
  eq(ls.length, 1);eq(ls.getItem("komunalka.theme"), "dark");
});
test("drafts: a broken or refusing storage never throws", function(){
  var dr = ENTRY.drafts(memStorage(true), "o/r");
  eq(dr.put("month", "a1", "2024-03", {x:"1"}), false);
  deq(dr.get("month", "a1", "2024-03"), {});deq(dr.months("a1"), []);deq(dr.list(), []);
  dr.clear("month", "a1", "2024-03");dr.clearAll();
  var ls = memStorage();ls.setItem("komunalka.draft." + JSON.stringify(["o/r", "month", "a1", "2024-03"]), "not json");
  deq(ENTRY.drafts(ls, "o/r").get("month", "a1", "2024-03"), {});
});
test("drafts: typed values survive a round-trip and rebuild the same change", function(){
  var d = fixture(), ls = memStorage(), dr = ENTRY.drafts(ls, "o/r"), vals = {};
  vals[K("r", "el", "day")] = "130,5";vals[K("r", "el", "night")] = "60"; // night equals saved: pruned
  dr.put("month", "a1", "2024-02", ENTRY.prune(addr(d), "2024-02", vals));
  var back = ENTRY.drafts(ls, "o/r").get("month", "a1", "2024-02");
  deq(back, {"[\"r\",\"el\",\"day\"]":"130,5"});
  deq(ENTRY.changes(addr(d), "2024-02", back).set, [{f:"r", s:"el", g:"day", value:130.5}]);
});

/* ---- block hygiene ---- */
test("ENTRY block needs no DOM, window or storage globals", function(){
  var sandbox = {};
  var api = vm.runInNewContext("(" + lib.src.ENTRY + ")", sandbox)(CALC);
  eq(typeof api.apply, "function");
  deq(Object.keys(sandbox), []);
});

/* ---- the month picker and ‹ › ---- */
var NOW = "2026-12";
function pickFixture(){
  return {id:"p1", name:"Тестова адреса", services:[
    {id:"rent", name:"Оренда", type:"fixed", from:"2026-03", tariffs:[{from:"2026-03", price:100}]}
  ], months:[{m:"2026-03", bill:{rent:1}}, {m:"2026-05", bill:{rent:1}}]};
}
test("picker: earlier than the first month, gaps and up to the next calendar month open; later months do not", function(){
  var a = pickFixture();
  ok(ENTRY.canOpen(a, "2020-01", NOW, []));   // long before the first month (back-filling)
  ok(ENTRY.canOpen(a, "2026-04", NOW, []));   // a gap
  ok(ENTRY.canOpen(a, "2026-12", NOW, []));   // this month
  ok(ENTRY.canOpen(a, "2027-01", NOW, []));   // the next calendar month
  ok(!ENTRY.canOpen(a, "2027-02", NOW, []));  // later: closed
  ok(!ENTRY.canOpen(a, "2026-13", NOW, []));ok(!ENTRY.canOpen(a, null, NOW, []));
  ok(ENTRY.canOpen(a, "2027-03", NOW, ["2027-03"]));                  // a draft always opens
  a.months.push({m:"2027-06", bill:{rent:1}});ok(ENTRY.canOpen(a, "2027-06", NOW, [])); // so does a month with data
});
test("picker: a year's 12 months with data, drafts, open and «Наступний місяць» marked", function(){
  var a = pickFixture(), y = ENTRY.pickYear(a, "2026", NOW, ["2026-07"]);
  eq(y.length, 12);
  deq(y.filter(function(x){return x.data;}).map(function(x){return x.m;}), ["2026-03", "2026-05"]);
  deq(y.filter(function(x){return x.draft;}).map(function(x){return x.m;}), ["2026-07"]);
  ok(y.every(function(x){return x.ok;}));
  deq(y.filter(function(x){return x.next;}).map(function(x){return x.m;}), ["2026-06"]); // after the latest data, gaps aside
  var n = ENTRY.pickYear(a, 2027, NOW, []);
  deq(n.filter(function(x){return x.ok;}).map(function(x){return x.m;}), ["2027-01"]);
  eq(ENTRY.nextToFill(a, NOW), "2026-06");
  a.months.push({m:"2027-01", bill:{rent:1}});
  eq(ENTRY.nextToFill(a, NOW), null); // 2027-02 is not open yet
});
test("picker: ‹ › step calendar months across gaps, within the known span and up to the next month", function(){
  var a = pickFixture();
  eq(ENTRY.step(a, "2026-05", -1, NOW, []), "2026-04");  // into the gap
  eq(ENTRY.step(a, "2026-04", -1, NOW, []), "2026-03");
  eq(ENTRY.step(a, "2026-03", -1, NOW, []), null);       // the first month with data or a service start
  eq(ENTRY.step(a, "2026-05", 1, NOW, []), "2026-06");
  eq(ENTRY.step(a, "2026-12", 1, NOW, []), "2027-01");
  eq(ENTRY.step(a, "2027-01", 1, NOW, []), null);
  eq(ENTRY.step(a, "2025-06", -1, NOW, []), null);       // picked before everything: only forward
  eq(ENTRY.step(a, "2025-06", 1, NOW, []), "2025-07");
  eq(ENTRY.step(a, "2026-03", -1, NOW, ["2025-11"]), "2026-02"); // a draft further back extends the span
  a.services[0].from = "2026-01";
  eq(ENTRY.step(a, "2026-02", -1, NOW, []), "2026-01");  // so does a service start
});
test("picker: the screen opens on the latest month with data or a draft, else on the first to fill", function(){
  var a = pickFixture();
  eq(ENTRY.defaultMonth(a, NOW, []), "2026-05");
  eq(ENTRY.defaultMonth(a, NOW, ["2026-08"]), "2026-08");
  a.months = [];
  eq(ENTRY.defaultMonth(a, NOW, []), "2026-03"); // the first service month
  deq(ENTRY.dataMonths(pickFixture()), ["2026-03", "2026-05"]);
});

/* ---- «Попередній» in a meter's first month: the starting reading ---- */
function startFixture(){
  return {v:1, addresses:[{id:"a1", name:"Тестова адреса", services:[
    {id:"w", name:"Вода", type:"meter", unit:"м³", from:"2026-03", tariffs:[{from:"2026-03", price:10}],
      regs:[{id:"c", name:"Холодна", from:"2026-03", starts:[{from:"2026-03", start:100}, {from:"2026-06", start:0, oldEnd:150}], note:"залишити"}]}
  ], months:[
    {m:"2026-03", r:{w:{c:110}}}, {m:"2026-04", r:{w:{c:120}}}, {m:"2026-05", r:{w:{c:130}}}, {m:"2026-06", r:{w:{c:5}}}
  ]}]};
}
var STK = K("st", "w", "c");
test("start: typed only in the meter's first month (or before it), never in a month counted from a replacement", function(){
  var a = addr(startFixture());
  deq(ENTRY.fields(a, "2026-03", "month").map(function(f){return f.k;}), [K("r", "w", "c"), STK]);
  deq(ENTRY.fields(a, "2026-04", "month").map(function(f){return f.k;}), [K("r", "w", "c")]);
  deq(ENTRY.fields(a, "2026-06", "month").map(function(f){return f.k;}), [K("r", "w", "c")]); // replacement month
  var reg = a.services[0].regs[0];
  eq(ENTRY.startEditable(a, a.services[0], reg, "2026-02"), true);
  a.months.unshift({m:"2026-01", r:{w:{c:90}}});
  eq(ENTRY.startEditable(a, a.services[0], reg, "2026-02"), false); // a reading before it to count from
  var f = {f:"st", s:"w", g:"c"};
  eq(ENTRY.saved(addr(startFixture()), "2026-03", f), 100);
  eq(ENTRY.saved(addr(startFixture()), "2026-02", f), undefined); // belongs to 2026-03, not shown in an earlier month
});
test("start: corrected in its own month; replacements untouched; only that month's total changes", function(){
  var d = startFixture(), a = addr(d), vals = {};
  vals[STK] = "95";
  var ch = ENTRY.changes(a, "2026-03", vals);
  deq(ch.set, [{f:"st", s:"w", g:"c", value:95}]);
  eq(CALC.calcMonth(ENTRY.preview(a, "2026-03", ch), "2026-03").total, 15 * 1000);
  ENTRY.apply(d, "a1", "2026-03", ch);
  var reg = a.services[0].regs[0];
  deq(reg.starts, [{from:"2026-03", start:95}, {from:"2026-06", start:0, oldEnd:150}]);
  eq(reg.from, "2026-03");eq(reg.note, "залишити");
  eq(CALC.calcMonth(a, "2026-04").total, 10000);
  eq(CALC.calcMonth(a, "2026-06").total, (20 + 5) * 1000); // old meter 130 → 150, new 0 → 5
  eq(ENTRY.message("month", "2026-03", a, ch), "Показники 2026-03 і початковий показник · Тестова адреса");
  eq(ENTRY.message("month", "2026-03", a, {set:[], del:[]}), "Показники 2026-03 · Тестова адреса");
});
test("start: back-filling before the install moves the initial entry (and the meter's start) back; later months stay continuous", function(){
  var d = startFixture(), a = addr(d);
  a.services[0].from = "2026-01";a.services[0].tariffs[0].from = "2026-01"; // the service already starts earlier, the meter does not yet
  var vals = {};
  vals[K("r", "w", "c")] = "104";vals[STK] = "100";
  var ch = ENTRY.changes(a, "2026-02", vals);
  ENTRY.apply(d, "a1", "2026-02", ch);
  var reg = a.services[0].regs[0];
  eq(reg.from, "2026-02");
  deq(reg.starts, [{from:"2026-02", start:100}, {from:"2026-06", start:0, oldEnd:150}]); // replacement untouched
  deq(DATA.validate(d), []);
  eq(CALC.calcMonth(a, "2026-02").total, 4 * 1000);
  eq(CALC.calcMonth(a, "2026-03").total, 6 * 1000);  // counted from February's reading now
  eq(CALC.calcMonth(a, "2026-06").total, 25 * 1000);
});
test("start: no meter install yet -> created; a later month or a missing meter refused; empty -> error", function(){
  var d = startFixture(), a = addr(d), reg = a.services[0].regs[0];
  delete reg.starts;
  ENTRY.setStart(a, "w", "c", "2026-03", 7);
  deq(reg.starts, [{from:"2026-03", start:7}]);
  assert.throws(function(){ENTRY.setStart(a, "w", "c", "2026-04", 1);}, /першому місяці/);
  assert.throws(function(){ENTRY.setStart(a, "w", "x", "2026-03", 1);}, /не знайдено/);
  var vals = {};vals[STK] = " ";
  var ch = ENTRY.changes(addr(startFixture()), "2026-03", vals);
  eq(ch.errors[STK], "вкажіть показник");deq(ch.set, []);deq(ch.del, []);
  vals[STK] = "-1";
  eq(ENTRY.changes(addr(startFixture()), "2026-03", vals).errors[STK], "показник не може бути відʼємним");
});
test("start: the save mutator re-applies cleanly to fresh data after a conflict", function(){
  var srv = fake.server(startFixture()), s = mkStore(srv);
  return s.load().then(function(){
    srv.edit(function(fresh){addr(fresh).months.push({m:"2026-07", r:{w:{c:9}}});}); // another device
    var vals = {};vals[STK] = "90";
    var ch = ENTRY.changes(addr(s.data()), "2026-03", vals);
    return s.save(function(dd){ENTRY.apply(dd, "a1", "2026-03", ch);}, ENTRY.message("month", "2026-03", addr(s.data()), ch));
  }).then(function(saved){
    eq(addr(saved).services[0].regs[0].starts[0].start, 90);
    eq(addr(saved).months.length, 5);
  });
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
